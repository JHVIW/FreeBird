CREATE TABLE "group_year_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"year" integer NOT NULL,
	"previous" integer NOT NULL,
	"stage" text NOT NULL,
	"actor" text DEFAULT current_setting('freebird.actor',true) NOT NULL,
	"note" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"postings" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "year_one_successor" UNIQUE("organization_id","year","previous"),
	CONSTRAINT "year_step" CHECK ("group_year_events"."stage" in ('draft','approved','closed','reopened') and "group_year_events"."year" between 2000 and 2099)
);
--> statement-breakpoint
ALTER TABLE "intercompany_transactions" DROP CONSTRAINT "ic_transaction_valid";--> statement-breakpoint
ALTER TABLE "group_year_events" ADD CONSTRAINT "group_year_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_transactions" ADD CONSTRAINT "ic_transaction_valid" CHECK ("intercompany_transactions"."seller_id" <> "intercompany_transactions"."buyer_id" and "intercompany_transactions"."amount_cents">0 and "intercompany_transactions"."seller_entry"<>"intercompany_transactions"."buyer_entry"
    and btrim("intercompany_transactions"."request_key")<>'' and btrim("intercompany_transactions"."reason")<>'' and btrim("intercompany_transactions"."reference")<>''
    and "intercompany_transactions"."kind" in ('fee','cost','interest','loan','payment','reversal','vat','vpb')
    and ("intercompany_transactions"."kind"='payment')=("intercompany_transactions"."parent_id" is not null)
    and ("intercompany_transactions"."kind"='reversal')=("intercompany_transactions"."reversal_of" is not null)
    and ("intercompany_transactions"."kind" in ('payment','loan'))=("intercompany_transactions"."seller_bank" is not null) and ("intercompany_transactions"."seller_bank" is null)=("intercompany_transactions"."buyer_bank" is null)
    and ("intercompany_transactions"."kind" in ('fee','cost','interest'))=("intercompany_transactions"."vat_evidence" is not null));
--> statement-breakpoint
-- Geen algemene leesrechten op andere administraties via een groepsrapport.
CREATE FUNCTION public.freebird_year_allowed(org int, members jsonb, writing boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT current_setting('freebird.origin',true)='web'
   AND members @> jsonb_build_array(nullif(current_setting('freebird.company_id',true),'')::int)
   AND EXISTS(SELECT FROM public.users u JOIN public.organization_members g ON u.id=g.user_id
     WHERE u.active AND g.organization_id=org AND g.can_pair AND 'user:'||u.id=current_setting('freebird.actor',true)
     AND u.session_version::text=current_setting('freebird.session_version',true)
     AND (NOT writing OR current_setting('freebird.permission',true)='close')
     AND members=(SELECT jsonb_agg(c.id order by c.id) FROM public.companies c
        WHERE c.active AND c.organization_id=org)
     AND NOT EXISTS (SELECT FROM public.companies c WHERE c.active AND c.organization_id=org AND NOT EXISTS(
       SELECT FROM public.company_members cm WHERE cm.company_id=c.id AND cm.user_id=u.id AND cm.can_book
         AND (NOT writing OR cm.can_close)
         AND (current_setting('freebird.permission',true)<>'export' OR cm.can_export))))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.freebird_year_allowed(int,jsonb,boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.freebird_year_allowed(int,jsonb,boolean) TO freebird_company;
--> statement-breakpoint
ALTER TABLE group_year_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY yearly_group ON group_year_events
 USING (public.freebird_year_allowed(organization_id,snapshot->'memberIds',false))
 WITH CHECK (public.freebird_year_allowed(organization_id,snapshot->'memberIds',true)
  AND actor=current_setting('freebird.actor',true));
--> statement-breakpoint
GRANT SELECT, INSERT ON group_year_events TO freebird_company;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE group_year_events_id_seq TO freebird_company;
--> statement-breakpoint
CREATE FUNCTION public.freebird_year_step() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 prior public.group_year_events%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(72009,NEW.organization_id);
 SELECT * INTO prior FROM public.group_year_events WHERE organization_id=NEW.organization_id AND year=NEW.year
 ORDER BY id DESC LIMIT 1;
 IF coalesce(prior.id,0)<>NEW.previous OR NEW.snapshot#>>'{facts,year}' IS DISTINCT FROM NEW.year::text
    OR NEW.snapshot#>>'{facts,organizationId}' IS DISTINCT FROM NEW.organization_id::text
    OR (prior.id IS NOT NULL AND prior.snapshot->'memberIds' IS DISTINCT FROM NEW.snapshot->'memberIds')
 THEN RAISE EXCEPTION 'Verouderd jaardossier of gewijzigde groepssamenstelling'; END IF;
 IF (CASE NEW.stage
   WHEN 'draft' THEN prior.id IS NULL OR prior.stage<>'closed'
   WHEN 'approved' THEN prior.stage='draft' AND prior.snapshot=NEW.snapshot AND NEW.snapshot->'issues'='[]'::jsonb
   WHEN 'closed' THEN prior.stage='approved' AND prior.snapshot=NEW.snapshot AND current_date>make_date(NEW.year,12,31)
   WHEN 'reopened' THEN prior.stage='closed' AND prior.snapshot=NEW.snapshot AND length(btrim(NEW.note))>0
   ELSE false END) IS NOT TRUE THEN RAISE EXCEPTION 'Ongeldige stap in de jaarafsluiting'; END IF;
 IF NEW.stage IN ('approved','closed','reopened') AND NEW.snapshot->>'representative' IS DISTINCT FROM current_setting('freebird.company_id')
 THEN RAISE EXCEPTION 'Alleen de vertegenwoordiger kan de groep afsluiten'; END IF;
 IF NEW.stage IN ('closed','reopened') AND EXISTS (
   SELECT FROM public.group_year_events e WHERE e.organization_id=NEW.organization_id AND e.year>NEW.year AND e.stage='closed'
     AND NOT EXISTS (SELECT FROM public.group_year_events n WHERE n.organization_id=e.organization_id AND n.year=e.year AND n.previous=e.id)
 ) THEN RAISE EXCEPTION 'Heropen eerst het latere boekjaar'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER year_sequence BEFORE INSERT ON group_year_events FOR EACH ROW EXECUTE FUNCTION public.freebird_year_step();
--> statement-breakpoint
-- De jaarboeking heeft een eigen brontype. Ze kan uitsluitend op 31 december
-- en mag nooit btw-regels of andere rekeningen dan de VPB- en RC-rekeningen raken.
CREATE FUNCTION public.freebird_guard_year() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 cid int;
 d date;
 typ text;
 eid int;
BEGIN
 IF TG_OP='DELETE' THEN cid:=OLD.company_id; ELSE cid:=NEW.company_id; END IF;
 IF TG_TABLE_NAME='journal_entries' THEN
   IF TG_OP='DELETE' THEN d:=OLD.date; typ:=OLD.source_type; ELSE d:=NEW.date; typ:=NEW.source_type; END IF;
 ELSIF TG_TABLE_NAME='periods' THEN
   IF TG_OP='DELETE' THEN d:=make_date(OLD.year,OLD.quarter*3,1); ELSE d:=make_date(NEW.year,NEW.quarter*3,1); END IF;
 ELSE
   eid:=NEW.entry_id;
   SELECT date,source_type INTO STRICT d,typ FROM public.journal_entries WHERE company_id=cid AND id=eid;
 END IF;
 PERFORM pg_advisory_xact_lock_shared(72007,cid);
 IF typ='group_vpb' THEN
   IF (TG_OP='INSERT' AND TG_TABLE_NAME<>'vat_entries' AND current_setting('freebird.year_close',true)='on'
     AND current_setting('freebird.origin',true)='web' AND current_setting('freebird.permission',true)='close'
     AND to_char(d,'MM-DD')='12-31') IS NOT TRUE
     THEN RAISE EXCEPTION 'Gebruik het jaardossier voor de VPB-boeking'; END IF;
   IF TG_TABLE_NAME='journal_lines' THEN
     IF NOT EXISTS (SELECT FROM public.accounts a WHERE a.company_id=cid AND a.id=NEW.account_id AND a.active
       AND a.code=a.group_code AND a.code IN ('9900','1750','1220','1200','1610'))
       OR EXISTS (SELECT FROM public.group_year_events e WHERE e.postings->'entries' @> jsonb_build_array(eid))
       THEN RAISE EXCEPTION 'Ongeldige of reeds afgesloten VPB-regel'; END IF;
   END IF;
 ELSIF EXISTS (
   SELECT FROM public.group_year_events e WHERE e.year>=extract(year FROM d) AND e.stage='closed'
     AND e.snapshot->'memberIds' @> jsonb_build_array(cid)
     AND NOT EXISTS (SELECT FROM public.group_year_events n WHERE n.organization_id=e.organization_id AND n.year=e.year AND n.previous=e.id)
 ) THEN RAISE EXCEPTION 'Boekjaar van de groep is afgesloten'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER year_guard_entries BEFORE INSERT OR DELETE ON journal_entries FOR EACH ROW EXECUTE FUNCTION public.freebird_guard_year();
--> statement-breakpoint
CREATE TRIGGER year_guard_lines BEFORE INSERT ON journal_lines FOR EACH ROW EXECUTE FUNCTION public.freebird_guard_year();
--> statement-breakpoint
CREATE TRIGGER year_guard_vat BEFORE INSERT ON vat_entries FOR EACH ROW EXECUTE FUNCTION public.freebird_guard_year();
--> statement-breakpoint
CREATE TRIGGER year_guard_periods BEFORE INSERT OR UPDATE OR DELETE ON periods FOR EACH ROW EXECUTE FUNCTION public.freebird_guard_year();
--> statement-breakpoint
CREATE FUNCTION public.freebird_year_complete() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NOT EXISTS (SELECT FROM public.group_year_events e WHERE e.year=extract(year FROM NEW.date)
   AND e.stage IN ('closed','reopened') AND e.snapshot->'memberIds' @> jsonb_build_array(NEW.company_id)
   AND e.postings->'entries' @> jsonb_build_array(NEW.id) AND e.xmin=(SELECT j.xmin FROM public.journal_entries j WHERE j.id=NEW.id))
   OR (SELECT count(*)<>2 OR sum(amount_cents)<>0 FROM public.journal_lines WHERE entry_id=NEW.id)
 THEN RAISE EXCEPTION 'VPB-boeking zonder aansluitend jaarbesluit'; END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER year_complete AFTER INSERT ON journal_entries DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW WHEN (NEW.source_type='group_vpb') EXECUTE FUNCTION public.freebird_year_complete();
--> statement-breakpoint
ALTER POLICY ic_access ON intercompany_transactions
 WITH CHECK (kind NOT IN ('vat','vpb') AND public.freebird_ic_allowed(seller_id,buyer_id)
   AND current_setting('freebird.permission',true)='book' AND seller_id=current_setting('freebird.company_id')::int
   AND actor=current_setting('freebird.actor'));
--> statement-breakpoint
CREATE POLICY vpb_settlement ON intercompany_transactions FOR INSERT TO freebird_company
 WITH CHECK (kind IN ('vpb','reversal') AND origin='group_vpb' AND public.freebird_ic_allowed(seller_id,buyer_id)
   AND current_setting('freebird.permission',true)='close' AND current_setting('freebird.year_close',true)='on'
   AND actor=current_setting('freebird.actor',true));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.freebird_guard_vat() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 cid int;
 d date;
 typ text;
 state text;
 internal boolean := coalesce(current_setting('freebird.vat_close',true)='on'
   AND current_setting('freebird.permission',true)='close' AND current_setting('freebird.origin',true)='web',false);
BEGIN
 IF TG_OP='DELETE' THEN cid:=OLD.company_id; ELSE cid:=NEW.company_id; END IF;
 IF TG_TABLE_NAME='month_closures' THEN
   -- Een maandafsluiting blokkeert ook alle eerdere maanden. De verrekening
   -- moet nog op de laatste dag van het bevroren kwartaal kunnen boeken.
   PERFORM pg_advisory_xact_lock_shared(72007,cid);
   IF EXISTS (
     SELECT FROM public.group_vat_events e WHERE e.stage='frozen'
       AND e.snapshot->'memberIds' @> jsonb_build_array(cid)
       AND make_date(e.year,e.quarter*3,1) <= (NEW.month||'-01')::date
       AND NOT EXISTS (SELECT FROM public.group_vat_events n WHERE n.unit_id=e.unit_id
         AND n.year=e.year AND n.quarter=e.quarter AND n.previous=e.id)
   ) THEN RAISE EXCEPTION 'Verwerk of heropen eerst de bevroren btw-eenheid'; END IF;
   RETURN NEW;
 ELSIF TG_TABLE_NAME='journal_entries' THEN
   IF TG_OP='DELETE' THEN d:=OLD.date; ELSE d:=NEW.date; typ:=NEW.source_type; END IF;
 ELSIF TG_TABLE_NAME='periods' THEN
   IF TG_OP='DELETE' THEN d:=make_date(OLD.year,OLD.quarter*3-2,1);
   ELSE
     IF TG_OP='UPDATE' AND (OLD.year,OLD.quarter)<>(NEW.year,NEW.quarter) THEN RAISE EXCEPTION 'Verplaats geen perioden'; END IF;
     d:=make_date(NEW.year,NEW.quarter*3-2,1); typ:='period';
   END IF;
 ELSE
   SELECT date,source_type INTO STRICT d,typ FROM public.journal_entries WHERE company_id=cid AND id=NEW.entry_id;
 END IF;
 PERFORM pg_advisory_xact_lock_shared(72007,cid);
 SELECT e.stage INTO state FROM public.group_vat_events e
   WHERE e.year=extract(year from d) AND e.quarter=extract(quarter from d)
     AND e.snapshot->'memberIds' @> jsonb_build_array(cid)
   ORDER BY e.id DESC LIMIT 1;
 IF state IN ('frozen','filed','paid','correction') AND NOT
    (state IN ('filed','paid','correction') AND coalesce(typ='group_vpb',false) AND TG_OP='INSERT' AND TG_TABLE_NAME IN ('journal_entries','journal_lines')) AND NOT
    (state='frozen' AND internal AND TG_OP<>'DELETE' AND TG_TABLE_NAME<>'vat_entries'
      AND coalesce(typ IN ('period','group_vat_close','group_vat_round','intercompany'),false)) THEN
   RAISE EXCEPTION 'Tijdvak van de btw-eenheid is vergrendeld';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.freebird_ic_validate() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 original public.intercompany_transactions%ROWTYPE;
 contract public.intercompany_agreements%ROWTYPE;
 first_day date := NEW.service_date;
BEGIN
 IF public.freebird_ic_allowed(NEW.seller_id, NEW.buyer_id) IS NOT TRUE THEN RAISE EXCEPTION 'Geen paarrechten'; END IF;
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
   IF original.kind='reversal' OR original.amount_cents<>NEW.amount_cents OR original.booking_date>NEW.booking_date THEN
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
