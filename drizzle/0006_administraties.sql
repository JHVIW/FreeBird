CREATE TYPE "public"."tax_type" AS ENUM('BTW', 'VPB');
--> statement-breakpoint
CREATE TABLE "companies" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"legal_form" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "companies_organization_id_code_unique" UNIQUE("organization_id","code"),
	CONSTRAINT "companies_organization_id_id_unique" UNIQUE("organization_id","id")
);
--> statement-breakpoint
CREATE TABLE "company_members" (
	"user_id" integer NOT NULL,
	"company_id" integer NOT NULL,
	"can_export" boolean DEFAULT false NOT NULL,
	"can_book" boolean DEFAULT false NOT NULL,
	"can_close" boolean DEFAULT false NOT NULL,
	"can_manage" boolean DEFAULT false NOT NULL,
	CONSTRAINT "company_members_user_id_company_id_pk" PRIMARY KEY("user_id","company_id")
);
--> statement-breakpoint
CREATE TABLE "fiscal_unit_members" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"company_id" integer NOT NULL,
	"unit_id" integer NOT NULL,
	"tax" "tax_type" NOT NULL,
	"valid_from" date NOT NULL,
	"valid_until" date,
	"evidence" text NOT NULL,
	CONSTRAINT "membership_dates" CHECK ("fiscal_unit_members"."valid_until" is null or "fiscal_unit_members"."valid_until" > "fiscal_unit_members"."valid_from"),
	CONSTRAINT "membership_evidence" CHECK (length(trim("fiscal_unit_members"."evidence")) > 0)
);
--> statement-breakpoint
CREATE TABLE "fiscal_units" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"tax" "tax_type" NOT NULL,
	"code" text NOT NULL,
	"representative_id" integer,
	"filing_number" text,
	"filing_period" text,
	CONSTRAINT "fiscal_units_organization_id_tax_code_unique" UNIQUE("organization_id","tax","code"),
	CONSTRAINT "fiscal_units_organization_id_tax_id_unique" UNIQUE("organization_id","tax","id")
);
--> statement-breakpoint
CREATE TABLE "organization_members" (
	"user_id" integer NOT NULL,
	"organization_id" integer NOT NULL,
	"can_pair" boolean DEFAULT false NOT NULL,
	"can_manage" boolean DEFAULT false NOT NULL,
	CONSTRAINT "organization_members_user_id_organization_id_pk" PRIMARY KEY("user_id","organization_id")
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ownership" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"parent_id" integer NOT NULL,
	"subsidiary_id" integer NOT NULL,
	"share_bp" integer NOT NULL,
	"valid_from" date NOT NULL,
	"valid_until" date,
	CONSTRAINT "ownership_distinct" CHECK ("ownership"."parent_id" <> "ownership"."subsidiary_id"),
	CONSTRAINT "ownership_share" CHECK ("ownership"."share_bp" between 1 and 10000),
	CONSTRAINT "ownership_dates" CHECK ("ownership"."valid_until" is null or "ownership"."valid_until" > "ownership"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"login" text NOT NULL,
	"password_hash" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"session_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "users_login_unique" UNIQUE("login")
);
--> statement-breakpoint
-- Handmatige aanvulling op db:generate. De migrator draait de hele stap in één transactie.
-- Een bestaande installatie krijgt precies één expliciet aangewezen bronadministratie.
DO $$
DECLARE
  source_code text := nullif(trim(current_setting('freebird.legacy_code', true)), '');
  source_name text;
  org_id integer;
  source_id integer;
  has_rows boolean;
  tbl text;
BEGIN
  IF source_code IS NULL THEN
    FOREACH tbl IN ARRAY ARRAY['accounts', 'fiscal_params', 'settings', 'files', 'contacts', 'journal_entries', 'journal_lines', 'vat_entries', 'invoices', 'invoice_lines', 'invoice_events', 'recurring_invoices', 'number_sequences', 'bank_accounts', 'bank_transactions', 'reconciliations', 'rules', 'receipts', 'assets', 'asset_depreciations', 'time_entries', 'periods', 'audit_log', 'job_runs', 'invoice_layouts', 'invoice_templates', 'email_templates', 'ai_results', 'mb_items'] LOOP
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I)', tbl) INTO has_rows;
      IF has_rows THEN
        RAISE EXCEPTION 'Stel FREEBIRD_LEGACY_CODE in voor de bestaande administratie. Geen gegevens gewijzigd.';
      END IF;
    END LOOP;
    source_code := 'START';
  END IF;
  SELECT value->>'name' INTO source_name FROM settings WHERE key='company';
  INSERT INTO organizations(name) VALUES ('Mijn organisatie') RETURNING id INTO org_id;
  INSERT INTO companies(organization_id, code, name, legal_form)
    VALUES (org_id, source_code, coalesce(nullif(source_name,''),source_code), 'onbekend') RETURNING id INTO source_id;
  PERFORM set_config('freebird.company_id', source_id::text, true);
  PERFORM set_config('freebird.origin','migratie',true);
  PERFORM set_config('freebird.actor','historisch',true);
END $$;
--> statement-breakpoint
ALTER TABLE "accounts" DROP CONSTRAINT "accounts_code_unique";
--> statement-breakpoint
ALTER TABLE "bank_accounts" DROP CONSTRAINT "bank_accounts_bunq_account_id_unique";
--> statement-breakpoint
ALTER TABLE "bank_transactions" DROP CONSTRAINT "bank_transactions_bunq_payment_id_unique";
--> statement-breakpoint
ALTER TABLE "invoices" DROP CONSTRAINT "invoices_number_unique";
--> statement-breakpoint
ALTER TABLE "receipts" DROP CONSTRAINT "receipts_source_key_unique";
--> statement-breakpoint
ALTER TABLE "asset_depreciations" DROP CONSTRAINT "asset_depreciations_asset_id_assets_id_fk";
--> statement-breakpoint
ALTER TABLE "bank_transactions" DROP CONSTRAINT "bank_transactions_bank_account_id_bank_accounts_id_fk";
--> statement-breakpoint
ALTER TABLE "bank_transactions" DROP CONSTRAINT "bank_transactions_evidence_file_id_files_id_fk";
--> statement-breakpoint
ALTER TABLE "invoice_events" DROP CONSTRAINT "invoice_events_invoice_id_invoices_id_fk";
--> statement-breakpoint
ALTER TABLE "invoice_lines" DROP CONSTRAINT "invoice_lines_invoice_id_invoices_id_fk";
--> statement-breakpoint
ALTER TABLE "invoices" DROP CONSTRAINT "invoices_contact_id_contacts_id_fk";
--> statement-breakpoint
ALTER TABLE "journal_lines" DROP CONSTRAINT "journal_lines_entry_id_journal_entries_id_fk";
--> statement-breakpoint
ALTER TABLE "journal_lines" DROP CONSTRAINT "journal_lines_account_id_accounts_id_fk";
--> statement-breakpoint
ALTER TABLE "journal_lines" DROP CONSTRAINT "journal_lines_contact_id_contacts_id_fk";
--> statement-breakpoint
ALTER TABLE "receipts" DROP CONSTRAINT "receipts_file_id_files_id_fk";
--> statement-breakpoint
ALTER TABLE "receipts" DROP CONSTRAINT "receipts_supplier_contact_id_contacts_id_fk";
--> statement-breakpoint
ALTER TABLE "reconciliations" DROP CONSTRAINT "reconciliations_bank_transaction_id_bank_transactions_id_fk";
--> statement-breakpoint
ALTER TABLE "recurring_invoices" DROP CONSTRAINT "recurring_invoices_contact_id_contacts_id_fk";
--> statement-breakpoint
ALTER TABLE "vat_entries" DROP CONSTRAINT "vat_entries_entry_id_journal_entries_id_fk";
--> statement-breakpoint
ALTER TABLE "vat_entries" DROP CONSTRAINT "vat_entries_contact_id_contacts_id_fk";
--> statement-breakpoint
DROP INDEX "ai_results_kind_key";
--> statement-breakpoint
DROP INDEX "asset_dep_month";
--> statement-breakpoint
DROP INDEX "bank_tx_date";
--> statement-breakpoint
DROP INDEX "bank_tx_status";
--> statement-breakpoint
DROP INDEX "contacts_name";
--> statement-breakpoint
DROP INDEX "fiscal_params_year_key";
--> statement-breakpoint
DROP INDEX "invoices_status";
--> statement-breakpoint
DROP INDEX "journal_entries_date";
--> statement-breakpoint
DROP INDEX "journal_entries_source";
--> statement-breakpoint
DROP INDEX "journal_lines_entry";
--> statement-breakpoint
DROP INDEX "journal_lines_account";
--> statement-breakpoint
DROP INDEX "mb_items_kind_id";
--> statement-breakpoint
DROP INDEX "mb_items_kind_date";
--> statement-breakpoint
DROP INDEX "periods_yq";
--> statement-breakpoint
DROP INDEX "vat_entries_date";
--> statement-breakpoint
ALTER TABLE "settings" DROP CONSTRAINT "settings_pkey";
--> statement-breakpoint
ALTER TABLE "job_runs" DROP CONSTRAINT "job_runs_pkey";
--> statement-breakpoint
ALTER TABLE "number_sequences" DROP CONSTRAINT "number_sequences_pkey";
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "ai_results" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "asset_depreciations" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "actor" text DEFAULT current_setting('freebird.actor', true) NOT NULL;
--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "origin" text DEFAULT current_setting('freebird.origin', true) NOT NULL;
--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "email_templates" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "fiscal_params" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "invoice_events" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "invoice_layouts" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "invoice_templates" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "job_runs" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "journal_lines" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "mb_items" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "number_sequences" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "periods" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "reconciliations" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "recurring_invoices" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "rules" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "time_entries" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "vat_entries" ADD COLUMN "company_id" integer DEFAULT nullif(current_setting('freebird.company_id', true), '')::int NOT NULL;
--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_company_id_name_pk" PRIMARY KEY("company_id","name");
--> statement-breakpoint
ALTER TABLE "number_sequences" ADD CONSTRAINT "number_sequences_company_id_key_pk" PRIMARY KEY("company_id","key");
--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_company_id_key_pk" PRIMARY KEY("company_id","key");
--> statement-breakpoint
CREATE INDEX "ai_results_kind_key" ON "ai_results" USING btree ("company_id","kind","key");
--> statement-breakpoint
CREATE UNIQUE INDEX "asset_dep_month" ON "asset_depreciations" USING btree ("company_id","asset_id","month");
--> statement-breakpoint
CREATE INDEX "bank_tx_date" ON "bank_transactions" USING btree ("company_id","date");
--> statement-breakpoint
CREATE INDEX "bank_tx_status" ON "bank_transactions" USING btree ("company_id","status");
--> statement-breakpoint
CREATE INDEX "contacts_name" ON "contacts" USING btree ("company_id","name");
--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_params_year_key" ON "fiscal_params" USING btree ("company_id","year","key");
--> statement-breakpoint
CREATE INDEX "invoices_status" ON "invoices" USING btree ("company_id","status");
--> statement-breakpoint
CREATE INDEX "journal_entries_date" ON "journal_entries" USING btree ("company_id","date");
--> statement-breakpoint
CREATE INDEX "journal_entries_source" ON "journal_entries" USING btree ("company_id","source_type","source_id");
--> statement-breakpoint
CREATE INDEX "journal_lines_entry" ON "journal_lines" USING btree ("company_id","entry_id");
--> statement-breakpoint
CREATE INDEX "journal_lines_account" ON "journal_lines" USING btree ("company_id","account_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "mb_items_kind_id" ON "mb_items" USING btree ("company_id","kind","mb_id");
--> statement-breakpoint
CREATE INDEX "mb_items_kind_date" ON "mb_items" USING btree ("company_id","kind","date");
--> statement-breakpoint
CREATE UNIQUE INDEX "periods_yq" ON "periods" USING btree ("company_id","year","quarter");
--> statement-breakpoint
CREATE INDEX "vat_entries_date" ON "vat_entries" USING btree ("company_id","date");
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_company_code" UNIQUE("company_id","code");
--> statement-breakpoint
ALTER TABLE "ai_results" ADD CONSTRAINT "ai_results_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "asset_depreciations" ADD CONSTRAINT "asset_depreciations_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_company_code" UNIQUE("company_id","bunq_account_id");
--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_company_code" UNIQUE("company_id","bunq_payment_id");
--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "email_templates" ADD CONSTRAINT "email_templates_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "fiscal_params" ADD CONSTRAINT "fiscal_params_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "invoice_events" ADD CONSTRAINT "invoice_events_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "invoice_layouts" ADD CONSTRAINT "invoice_layouts_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "invoice_templates" ADD CONSTRAINT "invoice_templates_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_company_code" UNIQUE("company_id","number");
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "mb_items" ADD CONSTRAINT "mb_items_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "periods" ADD CONSTRAINT "periods_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_company_code" UNIQUE("company_id","source_key");
--> statement-breakpoint
ALTER TABLE "reconciliations" ADD CONSTRAINT "reconciliations_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "recurring_invoices" ADD CONSTRAINT "recurring_invoices_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "rules" ADD CONSTRAINT "rules_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "vat_entries" ADD CONSTRAINT "vat_entries_company_id_key" UNIQUE("company_id","id");
--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "company_members" ADD CONSTRAINT "company_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "company_members" ADD CONSTRAINT "company_members_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "fiscal_unit_members" ADD CONSTRAINT "membership_company" FOREIGN KEY ("organization_id","company_id") REFERENCES "public"."companies"("organization_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "fiscal_unit_members" ADD CONSTRAINT "membership_unit" FOREIGN KEY ("organization_id","tax","unit_id") REFERENCES "public"."fiscal_units"("organization_id","tax","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "fiscal_units" ADD CONSTRAINT "fiscal_units_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "fiscal_units" ADD CONSTRAINT "unit_representative" FOREIGN KEY ("organization_id","representative_id") REFERENCES "public"."companies"("organization_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ownership" ADD CONSTRAINT "ownership_organization_id_parent_id_companies_organization_id_id_fk" FOREIGN KEY ("organization_id","parent_id") REFERENCES "public"."companies"("organization_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ownership" ADD CONSTRAINT "ownership_organization_id_subsidiary_id_companies_organization_id_id_fk" FOREIGN KEY ("organization_id","subsidiary_id") REFERENCES "public"."companies"("organization_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ai_results" ADD CONSTRAINT "ai_results_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "asset_depreciations" ADD CONSTRAINT "asset_depreciations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "asset_depreciations" ADD CONSTRAINT "asset_depreciations_assetId_tenant" FOREIGN KEY ("company_id","asset_id") REFERENCES "public"."assets"("company_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "asset_depreciations" ADD CONSTRAINT "asset_depreciations_journalEntryId_tenant" FOREIGN KEY ("company_id","journal_entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_receiptId_tenant" FOREIGN KEY ("company_id","receipt_id") REFERENCES "public"."receipts"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_bankAccountId_tenant" FOREIGN KEY ("company_id","bank_account_id") REFERENCES "public"."bank_accounts"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_evidenceFileId_tenant" FOREIGN KEY ("company_id","evidence_file_id") REFERENCES "public"."files"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_layoutId_tenant" FOREIGN KEY ("company_id","layout_id") REFERENCES "public"."invoice_layouts"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "email_templates" ADD CONSTRAINT "email_templates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "fiscal_params" ADD CONSTRAINT "fiscal_params_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoice_events" ADD CONSTRAINT "invoice_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoice_events" ADD CONSTRAINT "invoice_events_invoiceId_tenant" FOREIGN KEY ("company_id","invoice_id") REFERENCES "public"."invoices"("company_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoice_layouts" ADD CONSTRAINT "invoice_layouts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoice_layouts" ADD CONSTRAINT "invoice_layouts_logoFileId_tenant" FOREIGN KEY ("company_id","logo_file_id") REFERENCES "public"."files"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoiceId_tenant" FOREIGN KEY ("company_id","invoice_id") REFERENCES "public"."invoices"("company_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoice_templates" ADD CONSTRAINT "invoice_templates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_contactId_tenant" FOREIGN KEY ("company_id","contact_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_layoutId_tenant" FOREIGN KEY ("company_id","layout_id") REFERENCES "public"."invoice_layouts"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_pdfFileId_tenant" FOREIGN KEY ("company_id","pdf_file_id") REFERENCES "public"."files"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_ublFileId_tenant" FOREIGN KEY ("company_id","ubl_file_id") REFERENCES "public"."files"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_journalEntryId_tenant" FOREIGN KEY ("company_id","journal_entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_creditOf_tenant" FOREIGN KEY ("company_id","credit_of") REFERENCES "public"."invoices"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_recurringId_tenant" FOREIGN KEY ("company_id","recurring_id") REFERENCES "public"."recurring_invoices"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_reversalOf_tenant" FOREIGN KEY ("company_id","reversal_of") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_entryId_tenant" FOREIGN KEY ("company_id","entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_accountId_tenant" FOREIGN KEY ("company_id","account_id") REFERENCES "public"."accounts"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_contactId_tenant" FOREIGN KEY ("company_id","contact_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "mb_items" ADD CONSTRAINT "mb_items_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "number_sequences" ADD CONSTRAINT "number_sequences_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "periods" ADD CONSTRAINT "periods_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "periods" ADD CONSTRAINT "periods_closingEntryId_tenant" FOREIGN KEY ("company_id","closing_entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_fileId_tenant" FOREIGN KEY ("company_id","file_id") REFERENCES "public"."files"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_supplierContactId_tenant" FOREIGN KEY ("company_id","supplier_contact_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_journalEntryId_tenant" FOREIGN KEY ("company_id","journal_entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "reconciliations" ADD CONSTRAINT "reconciliations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "reconciliations" ADD CONSTRAINT "reconciliations_bankTransactionId_tenant" FOREIGN KEY ("company_id","bank_transaction_id") REFERENCES "public"."bank_transactions"("company_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "reconciliations" ADD CONSTRAINT "reconciliations_journalEntryId_tenant" FOREIGN KEY ("company_id","journal_entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "recurring_invoices" ADD CONSTRAINT "recurring_invoices_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "recurring_invoices" ADD CONSTRAINT "recurring_invoices_contactId_tenant" FOREIGN KEY ("company_id","contact_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "recurring_invoices" ADD CONSTRAINT "recurring_invoices_layoutId_tenant" FOREIGN KEY ("company_id","layout_id") REFERENCES "public"."invoice_layouts"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "rules" ADD CONSTRAINT "rules_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "vat_entries" ADD CONSTRAINT "vat_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "vat_entries" ADD CONSTRAINT "vat_entries_entryId_tenant" FOREIGN KEY ("company_id","entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "vat_entries" ADD CONSTRAINT "vat_entries_contactId_tenant" FOREIGN KEY ("company_id","contact_id") REFERENCES "public"."contacts"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- Een uitsluiting per belastingsoort voorkomt ook overlap onder concurrency.
-- Een int4range met één sleutel vermijdt een afhankelijkheid van btree_gist.
ALTER TABLE fiscal_unit_members ADD CONSTRAINT unit_btw_no_overlap EXCLUDE USING gist
  (int4range(company_id,company_id,'[]') WITH &&, daterange(valid_from,valid_until,'[)') WITH &&)
  WHERE (tax = 'BTW');
--> statement-breakpoint
ALTER TABLE fiscal_unit_members ADD CONSTRAINT unit_vpb_no_overlap EXCLUDE USING gist
  (int4range(company_id,company_id,'[]') WITH &&, daterange(valid_from,valid_until,'[)') WITH &&)
  WHERE (tax = 'VPB');
--> statement-breakpoint
ALTER TABLE ownership ADD CONSTRAINT ownership_no_overlap EXCLUDE USING gist
  (int4range(parent_id,parent_id,'[]') WITH &&, int4range(subsidiary_id,subsidiary_id,'[]') WITH &&,
   daterange(valid_from,valid_until,'[)') WITH &&);
--> statement-breakpoint
DO $$
DECLARE tbl text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='freebird_company') THEN
    CREATE ROLE freebird_company NOLOGIN NOINHERIT NOBYPASSRLS;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='freebird_company' AND (rolcanlogin OR rolbypassrls OR rolsuper)) THEN
    RAISE EXCEPTION 'Ongeldige eigenschappen van de rol freebird_company';
  END IF;
  EXECUTE format('GRANT freebird_company TO %I', current_user);
  GRANT USAGE ON SCHEMA public TO freebird_company;
  GRANT SELECT ON vat_codes TO freebird_company;
  FOREACH tbl IN ARRAY ARRAY['accounts', 'fiscal_params', 'settings', 'files', 'contacts', 'journal_entries', 'journal_lines', 'vat_entries', 'invoices', 'invoice_lines', 'invoice_events', 'recurring_invoices', 'number_sequences', 'bank_accounts', 'bank_transactions', 'reconciliations', 'rules', 'receipts', 'assets', 'asset_depreciations', 'time_entries', 'periods', 'audit_log', 'job_runs', 'invoice_layouts', 'invoice_templates', 'email_templates', 'ai_results', 'mb_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('CREATE POLICY company_only ON %I USING (company_id = nullif(current_setting(''freebird.company_id'', true), '''')::int) WITH CHECK (company_id = nullif(current_setting(''freebird.company_id'', true), '''')::int)', tbl);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO freebird_company', tbl);
    IF tbl NOT IN ('job_runs', 'settings', 'number_sequences', 'files') THEN
      EXECUTE format('GRANT USAGE ON SEQUENCE %s TO freebird_company', pg_get_serial_sequence(tbl,'id'));
    END IF;
  END LOOP;
  GRANT UPDATE ON fiscal_params, settings, contacts, invoices, recurring_invoices, number_sequences,
    bank_accounts, bank_transactions, rules, receipts, periods, job_runs, invoice_layouts,
    invoice_templates, email_templates, mb_items TO freebird_company;
  GRANT DELETE ON settings, invoices, invoice_lines, reconciliations, rules, receipts, time_entries,
    periods, invoice_layouts, invoice_templates, email_templates, journal_entries TO freebird_company;
END $$;
--> statement-breakpoint
-- De bestaande import kan worden teruggedraaid. Voor gewone boekingen blijft
-- alleen een nieuwe tegenboeking mogelijk. Cascades volgen de toegestane bron.
CREATE POLICY undo_moneybird_only ON journal_entries AS RESTRICTIVE FOR DELETE TO freebird_company
  USING (source_type = 'moneybird' AND current_setting('freebird.permission', true) = 'manage');
--> statement-breakpoint
CREATE POLICY undo_moneybird_period_only ON periods AS RESTRICTIVE FOR DELETE TO freebird_company
  USING (totals->>'source' = 'moneybird' AND current_setting('freebird.permission', true) = 'manage');
--> statement-breakpoint
-- De polymorfe tegenboeking heeft geen gewone FK. Toets ook de administratie.
CREATE FUNCTION check_reconciliation_company() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT (CASE NEW.target_type
    WHEN 'invoice' THEN EXISTS (SELECT 1 FROM invoices WHERE id=NEW.target_id AND company_id=NEW.company_id)
    WHEN 'receipt' THEN EXISTS (SELECT 1 FROM receipts WHERE id=NEW.target_id AND company_id=NEW.company_id)
    WHEN 'entry' THEN EXISTS (SELECT 1 FROM journal_entries WHERE id=NEW.target_id AND company_id=NEW.company_id)
    ELSE false END) THEN RAISE EXCEPTION 'Ongeldige koppeling in deze administratie'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER reconciliation_company BEFORE INSERT OR UPDATE ON reconciliations
  FOR EACH ROW EXECUTE FUNCTION check_reconciliation_company();
--> statement-breakpoint
UPDATE reconciliations SET target_id=target_id;
--> statement-breakpoint
-- De identiteitspool kan uitsluitend voor één actieve login de hash opvragen.
CREATE FUNCTION public.freebird_login(p_login text)
RETURNS TABLE(id integer, password_hash text, session_version integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT u.id, u.password_hash, u.session_version FROM public.users u
  WHERE u.active AND u.login = p_login
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.freebird_login(text) FROM PUBLIC;
--> statement-breakpoint
-- De callback krijgt geen toegang tot bankgegevens van andere administraties.
CREATE FUNCTION public.freebird_callback(p_account integer)
RETURNS TABLE(company_id integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT a.company_id FROM public.bank_accounts a JOIN public.companies c ON c.id = a.company_id
  WHERE c.active AND a.active AND a.bunq_account_id = p_account LIMIT 2
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.freebird_callback(integer) FROM PUBLIC;
