CREATE TABLE "month_closures" (
	"company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL,
	"month" varchar(7) NOT NULL,
	"actor" text DEFAULT current_setting('freebird.actor', true) NOT NULL,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"snapshot" jsonb NOT NULL,
	CONSTRAINT "month_closures_company_id_month_pk" PRIMARY KEY("company_id","month"),
	CONSTRAINT "valid_month" CHECK ("month_closures"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "group_code" varchar(10);--> statement-breakpoint
ALTER TABLE "month_closures" ADD CONSTRAINT "month_closures_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE month_closures ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY company_only ON month_closures
  USING (company_id = nullif(current_setting('freebird.company_id', true),'')::int)
  WITH CHECK (company_id = nullif(current_setting('freebird.company_id', true),'')::int
    AND current_setting('freebird.permission', true) = 'close');
--> statement-breakpoint
GRANT SELECT, INSERT ON month_closures TO freebird_company;
--> statement-breakpoint
GRANT UPDATE (group_code) ON accounts TO freebird_company;
--> statement-breakpoint
CREATE POLICY map_account ON accounts AS RESTRICTIVE FOR UPDATE TO freebird_company
  USING (current_setting('freebird.permission', true) = 'manage');
--> statement-breakpoint
-- De boeking en het slot gebruiken dezelfde transactievergrendeling, per BV.
-- Een afgesloten maand sluit ook eerdere dagen af zodat de beginbalans vast blijft.
CREATE FUNCTION public.freebird_guard_month() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  cid integer;
  booked date;
BEGIN
  IF TG_TABLE_NAME = 'journal_entries' THEN
    IF TG_OP='DELETE' THEN cid:=OLD.company_id; booked:=OLD.date;
    ELSE cid:=NEW.company_id; booked:=NEW.date; END IF;
  ELSE
    cid:=NEW.company_id;
    SELECT j.date INTO STRICT booked FROM public.journal_entries j WHERE j.id=NEW.entry_id AND j.company_id=cid;
    IF TG_TABLE_NAME='vat_entries' THEN
      IF NEW.date<>booked THEN RAISE EXCEPTION 'Btw-datum wijkt af van de boeking'; END IF;
    END IF;
  END IF;
  PERFORM pg_advisory_xact_lock_shared(72002,cid);
  IF EXISTS(SELECT 1 FROM public.month_closures WHERE company_id=cid AND month>=to_char(booked,'YYYY-MM')) THEN
    RAISE EXCEPTION 'Boekingsmaand is intern afgesloten';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER closed_month_entries BEFORE INSERT OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION public.freebird_guard_month();
--> statement-breakpoint
CREATE TRIGGER closed_month_lines BEFORE INSERT ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION public.freebird_guard_month();
--> statement-breakpoint
CREATE TRIGGER closed_month_vat BEFORE INSERT ON vat_entries
  FOR EACH ROW EXECUTE FUNCTION public.freebird_guard_month();
--> statement-breakpoint
CREATE UNIQUE INDEX camt_reference_per_account ON bank_transactions
  (company_id,bank_account_id,(raw->>'camtReference')) WHERE raw ? 'camtReference';
--> statement-breakpoint
CREATE FUNCTION public.freebird_bank_source() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(72004,NEW.company_id);
  IF EXISTS(SELECT 1 FROM public.bank_accounts a WHERE a.company_id=NEW.company_id
    AND a.id<>NEW.id AND a.iban=NEW.iban AND
    ((a.bunq_account_id IS NULL) <> (NEW.bunq_account_id IS NULL))) THEN
    RAISE EXCEPTION 'Gebruik per rekening één bankkoppeling';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER bank_source BEFORE INSERT OR UPDATE OF iban,bunq_account_id ON bank_accounts
  FOR EACH ROW EXECUTE FUNCTION public.freebird_bank_source();
