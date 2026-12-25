CREATE TABLE "opening_imports" (
	"company_id" integer PRIMARY KEY NOT NULL,
	"source_system" text NOT NULL,
	"source_id" text NOT NULL,
	"opening_date" date NOT NULL,
	"digest" text NOT NULL,
	"report" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opening_source_once" UNIQUE("source_system","source_id")
);
--> statement-breakpoint
ALTER TABLE "intercompany_transactions" DROP CONSTRAINT "ic_transaction_valid";--> statement-breakpoint
ALTER TABLE "opening_imports" ADD CONSTRAINT "opening_imports_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_transactions" ADD CONSTRAINT "ic_transaction_valid" CHECK ("intercompany_transactions"."seller_id" <> "intercompany_transactions"."buyer_id" and "intercompany_transactions"."amount_cents">0 and "intercompany_transactions"."seller_entry"<>"intercompany_transactions"."buyer_entry"
    and btrim("intercompany_transactions"."request_key")<>'' and btrim("intercompany_transactions"."reason")<>'' and btrim("intercompany_transactions"."reference")<>''
    and "intercompany_transactions"."kind" in ('fee','cost','interest','loan','payment','reversal','vat','vpb','opening')
    and ("intercompany_transactions"."kind"='payment')=("intercompany_transactions"."parent_id" is not null)
    and ("intercompany_transactions"."kind"='reversal')=("intercompany_transactions"."reversal_of" is not null)
    and ("intercompany_transactions"."kind" in ('payment','loan'))=("intercompany_transactions"."seller_bank" is not null) and ("intercompany_transactions"."seller_bank" is null)=("intercompany_transactions"."buyer_bank" is null)
    and ("intercompany_transactions"."kind" in ('fee','cost','interest'))=("intercompany_transactions"."vat_evidence" is not null));
--> statement-breakpoint
REVOKE ALL ON opening_imports FROM PUBLIC, freebird_company;
--> statement-breakpoint
ALTER POLICY ic_access ON intercompany_transactions
 WITH CHECK (kind NOT IN ('vat','vpb','opening') AND public.freebird_ic_allowed(seller_id,buyer_id)
   AND current_setting('freebird.permission',true)='book' AND seller_id=current_setting('freebird.company_id')::int
   AND actor=current_setting('freebird.actor'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.freebird_ic_validate() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 original public.intercompany_transactions%ROWTYPE;
 contract public.intercompany_agreements%ROWTYPE;
 first_day date := NEW.service_date;
BEGIN
 -- Een beginsaldo mag uitsluitend via de eigenaar van het importregister worden aangelegd.
 IF NEW.kind='opening' THEN
   IF (NEW.origin='migration' AND current_setting('freebird.origin',true)='migration'
     AND pg_has_role(session_user,(SELECT relowner FROM pg_class WHERE oid='public.opening_imports'::regclass),'USAGE')
     AND NEW.agreement_id IS NULL AND NEW.booking_date=NEW.service_date
     AND EXISTS(SELECT FROM public.companies s JOIN public.companies b USING(organization_id)
       WHERE s.id=NEW.seller_id AND b.id=NEW.buyer_id AND s.active AND b.active)
     AND NOT EXISTS(SELECT FROM public.opening_imports WHERE company_id IN (NEW.seller_id,NEW.buyer_id))
     AND (SELECT count(*)=4 AND count(DISTINCT (l.entry_id,a.code))=4
          FROM public.journal_lines l JOIN public.accounts a ON a.id=l.account_id
          WHERE (l.entry_id=NEW.seller_entry AND ((a.code='1200' AND l.amount_cents=NEW.amount_cents)
            OR (a.code='1998' AND l.amount_cents=-NEW.amount_cents)))
          OR (l.entry_id=NEW.buyer_entry AND ((a.code='1610' AND l.amount_cents=-NEW.amount_cents)
            OR (a.code='1998' AND l.amount_cents=NEW.amount_cents))))) IS NOT TRUE THEN
     RAISE EXCEPTION 'Ongeldige openingspositie';
   END IF;
 ELSIF public.freebird_ic_allowed(NEW.seller_id, NEW.buyer_id) IS NOT TRUE THEN RAISE EXCEPTION 'Geen paarrechten'; END IF;
 IF NEW.origin='group_vpb' AND (current_setting('freebird.year_close',true)='on' AND
   (NEW.kind='vpb' OR (NEW.kind='reversal' AND EXISTS (SELECT FROM public.intercompany_transactions p
     WHERE p.id=NEW.reversal_of AND p.kind='vpb')))) IS NOT TRUE THEN RAISE EXCEPTION 'Ongeldige VPB-verrekening'; END IF;
 IF NEW.origin<>'group_vpb' AND EXISTS(SELECT 1 FROM public.periods WHERE company_id IN (NEW.seller_id,NEW.buyer_id)
   AND year=extract(year from NEW.booking_date) AND quarter=extract(quarter from NEW.booking_date)
   AND status='filed') THEN RAISE EXCEPTION 'Periode al vergrendeld'; END IF;
 IF NEW.agreement_id IS NOT NULL THEN
   SELECT * INTO STRICT contract FROM public.intercompany_agreements WHERE id=NEW.agreement_id;
   first_day:=date_trunc('month',NEW.service_date)::date;
   IF contract.amount_cents<>NEW.amount_cents OR contract.kind<>NEW.kind OR contract.valid_from>first_day
     OR contract.valid_until<=NEW.service_date OR NEW.service_date<>(first_day+interval '1 month - 1 day')::date THEN
     RAISE EXCEPTION 'Afspraak wijkt af';
   END IF;
 END IF;
 IF NEW.kind IN ('fee','interest','cost') AND NEW.vat_evidence IS DISTINCT FROM
   public.freebird_ic_evidence(NEW.seller_id,NEW.buyer_id,first_day,NEW.service_date) THEN
   RAISE EXCEPTION 'Btw-deelname niet bevestigd';
 END IF;
 IF NEW.reversal_of IS NOT NULL THEN
   SELECT * INTO STRICT original FROM public.intercompany_transactions WHERE id=NEW.reversal_of;
   IF original.kind IN ('reversal','opening') OR original.amount_cents<>NEW.amount_cents OR original.booking_date>NEW.booking_date THEN
     RAISE EXCEPTION 'Ongeldige tegenboeking';
   END IF;
 END IF;
 IF (SELECT count(*) FROM public.journal_entries e WHERE e.id IN (NEW.seller_entry,NEW.buyer_entry)
     AND e.source_type=CASE WHEN NEW.origin='group_vpb' THEN 'group_vpb' ELSE 'intercompany' END AND e.source_id=NEW.request_key AND e.date=NEW.booking_date
     AND e.reversal_of IS NOT DISTINCT FROM CASE WHEN e.id=NEW.seller_entry THEN original.seller_entry ELSE original.buyer_entry END
     AND NOT EXISTS(SELECT 1 FROM public.vat_entries v WHERE v.entry_id=e.id)
     AND (SELECT count(*)=2 AND sum(l.amount_cents)=0 AND max(l.amount_cents)=NEW.amount_cents
          FROM public.journal_lines l WHERE l.entry_id=e.id))<>2 THEN
   RAISE EXCEPTION 'Beide journaalposten moeten afzonderlijk sluiten';
 END IF;
 RETURN NEW;
END $$;
