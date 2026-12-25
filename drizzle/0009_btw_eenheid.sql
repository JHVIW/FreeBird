CREATE TABLE "group_vat_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"unit_id" integer NOT NULL,
	"year" integer NOT NULL,
	"quarter" integer NOT NULL,
	"version" integer NOT NULL,
	"previous" integer NOT NULL,
	"stage" text NOT NULL,
	"actor" text DEFAULT current_setting('freebird.actor',true) NOT NULL,
	"note" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"payment_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vat_one_successor" UNIQUE("unit_id","year","quarter","previous"),
	CONSTRAINT "vat_payment_once" UNIQUE("payment_id"),
	CONSTRAINT "vat_step" CHECK ("group_vat_events"."stage" in ('concept','checked','frozen','filed','paid','correction')
    and "group_vat_events"."quarter" between 1 and 4 and "group_vat_events"."version">0 and "group_vat_events"."year" between 2000 and 2099)
);
--> statement-breakpoint
ALTER TABLE "intercompany_transactions" DROP CONSTRAINT "ic_transaction_valid";--> statement-breakpoint
ALTER TABLE "group_vat_events" ADD CONSTRAINT "group_vat_events_unit_id_fiscal_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."fiscal_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_vat_events" ADD CONSTRAINT "group_vat_events_payment_id_bank_transactions_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."bank_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intercompany_transactions" ADD CONSTRAINT "ic_transaction_valid" CHECK ("intercompany_transactions"."seller_id" <> "intercompany_transactions"."buyer_id" and "intercompany_transactions"."amount_cents">0 and "intercompany_transactions"."seller_entry"<>"intercompany_transactions"."buyer_entry"
    and btrim("intercompany_transactions"."request_key")<>'' and btrim("intercompany_transactions"."reason")<>'' and btrim("intercompany_transactions"."reference")<>''
    and "intercompany_transactions"."kind" in ('fee','cost','interest','loan','payment','reversal','vat')
    and ("intercompany_transactions"."kind"='payment')=("intercompany_transactions"."parent_id" is not null)
    and ("intercompany_transactions"."kind"='reversal')=("intercompany_transactions"."reversal_of" is not null)
    and ("intercompany_transactions"."kind" in ('payment','loan'))=("intercompany_transactions"."seller_bank" is not null) and ("intercompany_transactions"."seller_bank" is null)=("intercompany_transactions"."buyer_bank" is null)
    and ("intercompany_transactions"."kind" in ('fee','cost','interest'))=("intercompany_transactions"."vat_evidence" is not null));
--> statement-breakpoint
-- De boekhoudverbinding heeft geen algemeen leesrecht op de ledenlijst.
CREATE FUNCTION public.freebird_vat_member(y integer,q integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.fiscal_unit_members m JOIN public.fiscal_units u ON u.id=m.unit_id
  WHERE m.tax='BTW' AND m.company_id=nullif(current_setting('freebird.company_id',true),'')::int
  AND coalesce(u.filing_period,'') NOT IN ('individueel','separate')
  AND daterange(m.valid_from,m.valid_until,'[)') &&
    daterange(make_date(y,3*q-2,1),(make_date(y,3*q-2,1)+interval '3 months')::date,'[)'))
$$;
--> statement-breakpoint
CREATE FUNCTION public.freebird_vat_allowed(unit integer, members jsonb, writing boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT current_setting('freebird.origin',true)='web' AND jsonb_typeof(members)='array'
   AND members @> jsonb_build_array(nullif(current_setting('freebird.company_id',true),'')::int)
   AND EXISTS(SELECT 1 FROM public.users p
    JOIN public.organization_members g ON g.user_id=p.id AND g.can_pair
    JOIN public.fiscal_units u ON u.organization_id=g.organization_id AND u.tax='BTW' AND u.id=unit
    WHERE p.active AND 'user:'||p.id=current_setting('freebird.actor',true)
      AND p.session_version::text=current_setting('freebird.session_version',true)
      AND (NOT writing OR (current_setting('freebird.permission',true)='close'
        AND u.representative_id=current_setting('freebird.company_id')::int))
      AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(members) m
        WHERE NOT EXISTS(SELECT 1 FROM public.company_members cm JOIN public.companies c ON cm.company_id=c.id
         WHERE c.active AND c.organization_id=u.organization_id AND cm.company_id=m.value::int AND cm.user_id=p.id
           AND cm.can_book AND (NOT writing OR cm.can_close))))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.freebird_vat_member(int,int), public.freebird_vat_allowed(int,jsonb,boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.freebird_vat_member(int,int), public.freebird_vat_allowed(int,jsonb,boolean) TO freebird_company;
--> statement-breakpoint
ALTER TABLE group_vat_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY vat_members ON group_vat_events
 USING (public.freebird_vat_allowed(unit_id,snapshot->'memberIds',false))
 WITH CHECK (public.freebird_vat_allowed(unit_id,snapshot->'memberIds',true)
   AND actor=current_setting('freebird.actor',true));
--> statement-breakpoint
GRANT SELECT, INSERT ON group_vat_events TO freebird_company;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE group_vat_events_id_seq TO freebird_company;
--> statement-breakpoint
CREATE POLICY vat_settlement ON intercompany_transactions FOR INSERT TO freebird_company
 WITH CHECK (kind='vat' AND public.freebird_ic_allowed(seller_id,buyer_id)
   AND current_setting('freebird.permission',true)='close' AND current_setting('freebird.vat_close',true)='on'
   AND actor=current_setting('freebird.actor',true));
--> statement-breakpoint
ALTER POLICY ic_access ON intercompany_transactions
 WITH CHECK (kind<>'vat' AND public.freebird_ic_allowed(seller_id,buyer_id)
   AND current_setting('freebird.permission',true)='book' AND seller_id=current_setting('freebird.company_id')::int
   AND actor=current_setting('freebird.actor'));
--> statement-breakpoint
-- Een slot blijft op de vastgelegde deelnemers rusten, onafhankelijk van latere wijzigingen.
CREATE FUNCTION public.freebird_guard_vat() RETURNS trigger LANGUAGE plpgsql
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
    (state='frozen' AND internal AND TG_OP<>'DELETE' AND TG_TABLE_NAME<>'vat_entries'
      AND coalesce(typ IN ('period','group_vat_close','group_vat_round','intercompany'),false)) THEN
   RAISE EXCEPTION 'Tijdvak van de btw-eenheid is vergrendeld';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER vat_guard_entries BEFORE INSERT OR DELETE ON journal_entries FOR EACH ROW EXECUTE FUNCTION public.freebird_guard_vat();
--> statement-breakpoint
CREATE TRIGGER vat_guard_lines BEFORE INSERT ON journal_lines FOR EACH ROW EXECUTE FUNCTION public.freebird_guard_vat();
--> statement-breakpoint
CREATE TRIGGER vat_guard_tax BEFORE INSERT ON vat_entries FOR EACH ROW EXECUTE FUNCTION public.freebird_guard_vat();
--> statement-breakpoint
CREATE TRIGGER vat_guard_periods BEFORE INSERT OR UPDATE OR DELETE ON periods FOR EACH ROW EXECUTE FUNCTION public.freebird_guard_vat();
--> statement-breakpoint
CREATE TRIGGER vat_guard_months BEFORE INSERT ON month_closures FOR EACH ROW EXECUTE FUNCTION public.freebird_guard_vat();
--> statement-breakpoint
CREATE FUNCTION public.freebird_vat_sequence() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 prior public.group_vat_events%ROWTYPE;
 members jsonb;
 d date := make_date(NEW.year,3*NEW.quarter-2,1);
BEGIN
 SELECT * INTO prior FROM public.group_vat_events WHERE unit_id=NEW.unit_id AND year=NEW.year AND quarter=NEW.quarter ORDER BY id DESC LIMIT 1;
 SELECT jsonb_agg(company_id ORDER BY company_id) INTO members FROM public.fiscal_unit_members
   WHERE unit_id=NEW.unit_id AND tax='BTW' AND daterange(valid_from,valid_until,'[)') && daterange(d,(d+interval '3 months')::date,'[)');
 IF coalesce(prior.id,0)<>NEW.previous OR NEW.snapshot->'memberIds' IS DISTINCT FROM coalesce(prior.snapshot->'memberIds',members) THEN
   RAISE EXCEPTION 'Boekingsversie of ledenlijst is gewijzigd';
 END IF;
 IF NOT (CASE NEW.stage
   WHEN 'concept' THEN prior.id IS NULL OR (prior.stage IN ('checked','frozen') AND length(btrim(NEW.note))>0)
   WHEN 'checked' THEN prior.stage='concept'
   WHEN 'frozen' THEN prior.stage='checked' AND prior.snapshot=NEW.snapshot
   WHEN 'filed' THEN prior.stage='frozen' AND length(btrim(NEW.note))>0
     AND NEW.snapshot ? 'filing' AND NEW.snapshot-'filing'=prior.snapshot
   WHEN 'paid' THEN prior.stage IN ('filed','correction') AND prior.snapshot->'payment' IS NULL
     AND NEW.snapshot ? 'payment' AND NEW.snapshot-'payment'=prior.snapshot
   WHEN 'correction' THEN prior.stage IN ('filed','paid','correction') AND length(btrim(NEW.note))>0
     AND NEW.snapshot ? 'correction' AND NEW.snapshot-'correction'=prior.snapshot-'correction'
   ELSE false END) THEN RAISE EXCEPTION 'Ongeldige overgang btw-dossier'; END IF;
 IF prior.id IS NULL AND NEW.stage<>'concept' THEN RAISE EXCEPTION 'Begin met een concept'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER vat_sequence BEFORE INSERT ON group_vat_events FOR EACH ROW EXECUTE FUNCTION public.freebird_vat_sequence();
