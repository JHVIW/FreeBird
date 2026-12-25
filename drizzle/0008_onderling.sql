CREATE TABLE "intercompany_agreements" (
	"id" serial PRIMARY KEY NOT NULL,
	"seller_id" integer NOT NULL,
	"buyer_id" integer NOT NULL,
	"reference" text NOT NULL,
	"kind" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	"actor" text DEFAULT current_setting('freebird.actor',true) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"valid_from" date NOT NULL,
	"valid_until" date,
	"total_cents" bigint NOT NULL,
	"weight_bp" integer NOT NULL,
	"basis" text NOT NULL,
	"revenue_code" text NOT NULL,
	"expense_code" text NOT NULL,
	CONSTRAINT "ic_contract_key" UNIQUE("seller_id","buyer_id","reference"),
	CONSTRAINT "ic_contract_pair" UNIQUE("seller_id","buyer_id","id"),
	CONSTRAINT "ic_contract_valid" CHECK ("intercompany_agreements"."seller_id" <> "intercompany_agreements"."buyer_id" and "intercompany_agreements"."amount_cents" > 0 and "intercompany_agreements"."amount_cents" <= "intercompany_agreements"."total_cents"
    and "intercompany_agreements"."weight_bp" between 1 and 10000 and "intercompany_agreements"."kind" in ('fee','cost','interest')
    and extract(day from "intercompany_agreements"."valid_from")=1 and ("intercompany_agreements"."valid_until" is null or ("intercompany_agreements"."valid_until" > "intercompany_agreements"."valid_from" and extract(day from "intercompany_agreements"."valid_until")=1))
    and btrim("intercompany_agreements"."basis")<>'' and btrim("intercompany_agreements"."reference")<>'')
);
--> statement-breakpoint
CREATE TABLE "intercompany_transactions" (
	"id" serial PRIMARY KEY NOT NULL,
	"seller_id" integer NOT NULL,
	"buyer_id" integer NOT NULL,
	"reference" text NOT NULL,
	"kind" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	"actor" text DEFAULT current_setting('freebird.actor',true) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"service_date" date NOT NULL,
	"booking_date" date NOT NULL,
	"origin" text NOT NULL,
	"request_key" text NOT NULL,
	"agreement_id" integer,
	"parent_id" integer,
	"reversal_of" integer,
	"reason" text NOT NULL,
	"vat_evidence" jsonb,
	"seller_entry" integer NOT NULL,
	"buyer_entry" integer NOT NULL,
	"seller_bank" integer,
	"buyer_bank" integer,
	CONSTRAINT "intercompany_transactions_seller_entry_unique" UNIQUE("seller_entry"),
	CONSTRAINT "intercompany_transactions_buyer_entry_unique" UNIQUE("buyer_entry"),
	CONSTRAINT "ic_once" UNIQUE("seller_id","buyer_id","request_key"),
	CONSTRAINT "ic_pair" UNIQUE("seller_id","buyer_id","id"),
	CONSTRAINT "ic_reverse_once" UNIQUE("reversal_of"),
	CONSTRAINT "ic_contract_month" UNIQUE("agreement_id","service_date"),
	CONSTRAINT "ic_transaction_valid" CHECK ("intercompany_transactions"."seller_id" <> "intercompany_transactions"."buyer_id" and "intercompany_transactions"."amount_cents">0 and "intercompany_transactions"."seller_entry"<>"intercompany_transactions"."buyer_entry"
    and btrim("intercompany_transactions"."request_key")<>'' and btrim("intercompany_transactions"."reason")<>'' and btrim("intercompany_transactions"."reference")<>''
    and "intercompany_transactions"."kind" in ('fee','cost','interest','loan','payment','reversal')
    and ("intercompany_transactions"."kind"='payment')=("intercompany_transactions"."parent_id" is not null)
    and ("intercompany_transactions"."kind"='reversal')=("intercompany_transactions"."reversal_of" is not null)
    and ("intercompany_transactions"."kind" in ('payment','loan'))=("intercompany_transactions"."seller_bank" is not null) and ("intercompany_transactions"."seller_bank" is null)=("intercompany_transactions"."buyer_bank" is null)
    and ("intercompany_transactions"."kind" in ('fee','cost','interest'))=("intercompany_transactions"."vat_evidence" is not null))
);
--> statement-breakpoint
ALTER TABLE "intercompany_agreements" ADD CONSTRAINT "intercompany_agreements_seller_id_companies_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_agreements" ADD CONSTRAINT "intercompany_agreements_buyer_id_companies_id_fk" FOREIGN KEY ("buyer_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_transactions" ADD CONSTRAINT "intercompany_transactions_seller_id_companies_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_transactions" ADD CONSTRAINT "intercompany_transactions_buyer_id_companies_id_fk" FOREIGN KEY ("buyer_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_transactions" ADD CONSTRAINT "ic_seller_entry" FOREIGN KEY ("seller_id","seller_entry") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_transactions" ADD CONSTRAINT "ic_buyer_entry" FOREIGN KEY ("buyer_id","buyer_entry") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_transactions" ADD CONSTRAINT "ic_seller_bank" FOREIGN KEY ("seller_id","seller_bank") REFERENCES "public"."bank_transactions"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_transactions" ADD CONSTRAINT "ic_buyer_bank" FOREIGN KEY ("buyer_id","buyer_bank") REFERENCES "public"."bank_transactions"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_transactions" ADD CONSTRAINT "ic_agreement" FOREIGN KEY ("seller_id","buyer_id","agreement_id") REFERENCES "public"."intercompany_agreements"("seller_id","buyer_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_transactions" ADD CONSTRAINT "ic_parent" FOREIGN KEY ("seller_id","buyer_id","parent_id") REFERENCES "public"."intercompany_transactions"("seller_id","buyer_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_transactions" ADD CONSTRAINT "ic_reversal" FOREIGN KEY ("seller_id","buyer_id","reversal_of") REFERENCES "public"."intercompany_transactions"("seller_id","buyer_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- De boekhoudrol krijgt geen leesrecht op gebruikers of de deelnamelijsten.
CREATE FUNCTION public.freebird_ic_allowed(s int,b int) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT s<>b AND current_setting('freebird.origin',true)='web'
   AND nullif(current_setting('freebird.company_id',true),'')::int IN (s,b)
   AND EXISTS (
     SELECT 1 FROM public.users u
     JOIN public.company_members sm ON sm.user_id=u.id AND sm.company_id=s AND sm.can_book
     JOIN public.company_members bm ON bm.user_id=u.id AND bm.company_id=b AND bm.can_book
     JOIN public.companies a ON a.id=s AND a.active
     JOIN public.companies c ON c.id=b AND c.active AND c.organization_id=a.organization_id
     JOIN public.organization_members g ON g.organization_id=a.organization_id AND g.user_id=u.id AND g.can_pair
     WHERE u.active AND 'user:'||u.id=current_setting('freebird.actor',true)
       AND u.session_version::text=current_setting('freebird.session_version',true))
$$;
--> statement-breakpoint
CREATE FUNCTION public.freebird_ic_evidence(s int,b int,d1 date,d2 date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('unitId',a.unit_id,'from',d1,'through',d2,
   'sellerMembership',a.id,'buyerMembership',c.id,'sellerEvidence',a.evidence,'buyerEvidence',c.evidence)
 FROM public.fiscal_unit_members a JOIN public.fiscal_unit_members c
   ON c.unit_id=a.unit_id AND c.tax=a.tax AND a.organization_id=c.organization_id
 JOIN public.settings x ON x.company_id=s AND x.key='company'
 JOIN public.settings y ON y.company_id=b AND y.key='company'
 WHERE public.freebird_ic_allowed(s,b) AND d1<=d2 AND a.company_id=s AND c.company_id=b AND a.tax='BTW'
   AND upper(x.value->>'country')='NL' AND upper(y.value->>'country')='NL'
   AND a.valid_from<=d1 AND c.valid_from<=d1 AND (a.valid_until IS NULL OR a.valid_until>d2)
   AND (c.valid_until IS NULL OR c.valid_until>d2)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.freebird_ic_allowed(int,int), public.freebird_ic_evidence(int,int,date,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.freebird_ic_allowed(int,int), public.freebird_ic_evidence(int,int,date,date) TO freebird_company;
--> statement-breakpoint
ALTER TABLE intercompany_agreements ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE intercompany_transactions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY ic_access ON intercompany_agreements
 USING (public.freebird_ic_allowed(seller_id,buyer_id))
 WITH CHECK (public.freebird_ic_allowed(seller_id,buyer_id) AND current_setting('freebird.permission',true)='book'
   AND seller_id=current_setting('freebird.company_id')::int AND actor=current_setting('freebird.actor'));
--> statement-breakpoint
CREATE POLICY ic_access ON intercompany_transactions
 USING (public.freebird_ic_allowed(seller_id,buyer_id))
 WITH CHECK (public.freebird_ic_allowed(seller_id,buyer_id) AND current_setting('freebird.permission',true)='book'
   AND seller_id=current_setting('freebird.company_id')::int AND actor=current_setting('freebird.actor'));
--> statement-breakpoint
GRANT SELECT, INSERT ON intercompany_agreements, intercompany_transactions TO freebird_company;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE intercompany_agreements_id_seq, intercompany_transactions_id_seq TO freebird_company;
--> statement-breakpoint
-- Controleer beide boeken onafhankelijk, ook als een nieuwe schrijfroute de applicatiecontrole overslaat.
CREATE FUNCTION public.freebird_ic_validate() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 original public.intercompany_transactions%ROWTYPE;
 contract public.intercompany_agreements%ROWTYPE;
 first_day date := NEW.service_date;
BEGIN
 IF public.freebird_ic_allowed(NEW.seller_id, NEW.buyer_id) IS NOT TRUE THEN RAISE EXCEPTION 'Geen paarrechten'; END IF;
 IF EXISTS(SELECT 1 FROM public.periods WHERE company_id IN (NEW.seller_id,NEW.buyer_id)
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
   IF original.kind='reversal' OR original.amount_cents<>NEW.amount_cents OR original.booking_date>NEW.booking_date THEN
     RAISE EXCEPTION 'Ongeldige tegenboeking';
   END IF;
 END IF;
 IF (SELECT count(*) FROM public.journal_entries e WHERE e.id IN (NEW.seller_entry,NEW.buyer_entry)
     AND e.source_type='intercompany' AND e.source_id=NEW.request_key AND e.date=NEW.booking_date
     AND e.reversal_of IS NOT DISTINCT FROM CASE WHEN e.id=NEW.seller_entry THEN original.seller_entry ELSE original.buyer_entry END
     AND NOT EXISTS(SELECT 1 FROM public.vat_entries v WHERE v.entry_id=e.id)
     AND (SELECT count(*)=2 AND sum(l.amount_cents)=0 AND max(l.amount_cents)=NEW.amount_cents
          FROM public.journal_lines l WHERE l.entry_id=e.id))<>2 THEN
   RAISE EXCEPTION 'Beide journaalposten moeten afzonderlijk sluiten';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER ic_validate BEFORE INSERT ON intercompany_transactions FOR EACH ROW EXECUTE FUNCTION public.freebird_ic_validate();
--> statement-breakpoint
-- Geen losse tegenboeking, ook niet via het gewone journaal of de bankpagina.
CREATE FUNCTION public.freebird_ic_complete() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.source_type='intercompany' THEN
   IF NOT EXISTS(SELECT 1 FROM public.intercompany_transactions WHERE seller_entry=NEW.id OR buyer_entry=NEW.id) THEN
     RAISE EXCEPTION 'Onderlinge boeking zonder tegenpartij';
   END IF;
 ELSIF NEW.reversal_of IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.journal_entries WHERE id=NEW.reversal_of AND source_type='intercompany') THEN
   RAISE EXCEPTION 'Corrigeer beide zijden samen';
 END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER ic_complete AFTER INSERT ON journal_entries DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW WHEN (NEW.source_type='intercompany' OR NEW.reversal_of IS NOT NULL)
 EXECUTE FUNCTION public.freebird_ic_complete();
--> statement-breakpoint
CREATE FUNCTION public.freebird_ic_sealed() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.intercompany_transactions WHERE seller_entry=NEW.entry_id OR buyer_entry=NEW.entry_id)
 THEN RAISE EXCEPTION 'Onderlinge boeking is al vastgelegd'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER ic_sealed_lines BEFORE INSERT ON journal_lines FOR EACH ROW EXECUTE FUNCTION public.freebird_ic_sealed();
--> statement-breakpoint
CREATE TRIGGER ic_sealed_vat BEFORE INSERT ON vat_entries FOR EACH ROW EXECUTE FUNCTION public.freebird_ic_sealed();
--> statement-breakpoint
-- Een periodewijziging kan niet tussendoor komen bij de controle van beide boeken.
CREATE FUNCTION public.freebird_ic_period() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(72005,NEW.company_id);
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER ic_period BEFORE INSERT OR UPDATE OF status ON periods
 FOR EACH ROW EXECUTE FUNCTION public.freebird_ic_period();
--> statement-breakpoint
-- Ontkoppelen van een bankzijde vereist de tegenboeking in dezelfde transactie.
CREATE FUNCTION public.freebird_ic_bank_reversal() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM public.intercompany_transactions p
   WHERE (p.seller_entry=OLD.journal_entry_id OR p.buyer_entry=OLD.journal_entry_id)
   AND NOT EXISTS(SELECT 1 FROM public.intercompany_transactions r WHERE r.reversal_of=p.id)) THEN
    RAISE EXCEPTION 'Corrigeer beide zijden samen';
 END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER ic_bank_reversal AFTER DELETE ON reconciliations DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW WHEN (OLD.journal_entry_id IS NOT NULL) EXECUTE FUNCTION public.freebird_ic_bank_reversal();
