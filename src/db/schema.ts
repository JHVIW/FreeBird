import {
  pgTable, pgEnum, foreignKey, unique, primaryKey, check, serial, integer, bigint, text, varchar, boolean, date, timestamp, jsonb, uniqueIndex, index, numeric, uuid,
} from "drizzle-orm/pg-core";

import { sql } from "drizzle-orm";

const day = (name: string) => date(name, { mode: "string" });
export const organizations = pgTable("organizations", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
});
export const companies = pgTable("companies", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id").notNull().references(() => organizations.id),
  code: text("code").notNull(),
  name: text("name").notNull(),
  legalForm: text("legal_form").notNull(),
  active: boolean("active").notNull().default(true),
}, t => [
  unique().on(t.organizationId, t.code), unique().on(t.organizationId, t.id),
]);
export const ownership = pgTable("ownership", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id").notNull(),
  parentId: integer("parent_id").notNull(),
  subsidiaryId: integer("subsidiary_id").notNull(),
  shareBp: integer("share_bp").notNull(),
  from: day("valid_from").notNull(), until: day("valid_until"),
}, t => [
  foreignKey({ columns: [t.organizationId, t.parentId], foreignColumns: [companies.organizationId, companies.id] }),
  foreignKey({ columns: [t.organizationId, t.subsidiaryId], foreignColumns: [companies.organizationId, companies.id] }),
  check("ownership_distinct", sql`${t.parentId} <> ${t.subsidiaryId}`),
  check("ownership_share", sql`${t.shareBp} between 1 and 10000`),
  check("ownership_dates", sql`${t.until} is null or ${t.until} > ${t.from}`),
]);
export const taxType = pgEnum("tax_type", ["BTW", "VPB"]);
export const fiscalUnits = pgTable("fiscal_units", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id").notNull().references(() => organizations.id),
  tax: taxType("tax").notNull(),
  code: text("code").notNull(),
  representativeId: integer("representative_id"),
  filingNumber: text("filing_number"),
  filingPeriod: text("filing_period"),
}, t => [
  unique().on(t.organizationId, t.tax, t.code), unique().on(t.organizationId, t.tax, t.id),
  foreignKey({ name: "unit_representative", columns: [t.organizationId, t.representativeId], foreignColumns: [companies.organizationId, companies.id] }),
]);
export const fiscalUnitMembers = pgTable("fiscal_unit_members", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id").notNull(),
  companyId: integer("company_id").notNull(),
  unitId: integer("unit_id").notNull(),
  tax: taxType("tax").notNull(),
  from: day("valid_from").notNull(), until: day("valid_until"),
  evidence: text("evidence").notNull(),
}, t => [
  foreignKey({ name: "membership_company", columns: [t.organizationId, t.companyId], foreignColumns: [companies.organizationId, companies.id] }),
  foreignKey({ name: "membership_unit", columns: [t.organizationId, t.tax, t.unitId], foreignColumns: [fiscalUnits.organizationId, fiscalUnits.tax, fiscalUnits.id] }),
  check("membership_dates", sql`${t.until} is null or ${t.until} > ${t.from}`),
  check("membership_evidence", sql`length(trim(${t.evidence})) > 0`),
  // PostgreSQL exclusion constraint in de migratie voorkomt overlap, ook bij gelijktijdige invoer.
]);

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  login: text("login").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  active: boolean("active").notNull().default(true),
  sessionVersion: integer("session_version").notNull().default(1),
});
export const companyMembers = pgTable("company_members", {
  userId: integer("user_id").notNull().references(() => users.id),
  companyId: integer("company_id").notNull().references(() => companies.id),
  canExport: boolean("can_export").notNull().default(false),
  canBook: boolean("can_book").notNull().default(false),
  canClose: boolean("can_close").notNull().default(false),
  canManage: boolean("can_manage").notNull().default(false),
}, t => [primaryKey({ columns: [t.userId, t.companyId] })]);
export const organizationMembers = pgTable("organization_members", {
  userId: integer("user_id").notNull().references(() => users.id),
  organizationId: integer("organization_id").notNull().references(() => organizations.id),
  canPair: boolean("can_pair").notNull().default(false),
  canManage: boolean("can_manage").notNull().default(false),
}, t => [primaryKey({ columns: [t.userId, t.organizationId] })]);

const tenant = () => integer("company_id").notNull().references(() => companies.id)
  .default(sql`nullif(current_setting('freebird.company_id', true), '')::int`);

const cents = (name: string) => bigint(name, { mode: "number" });
const created = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const accountType = pgEnum("account_type", ["asset", "liability", "equity", "revenue", "expense"]);
export const contactKind = pgEnum("contact_kind", ["business", "consumer"]);
export const invoiceStatus = pgEnum("invoice_status", ["draft", "open", "paid", "credited", "uncollectible"]);
export const receiptStatus = pgEnum("receipt_status", ["new", "parsed", "booked", "ignored", "error"]);
export const bankTxStatus = pgEnum("bank_tx_status", ["open", "booked", "ignored"]);
export const periodStatus = pgEnum("period_status", ["open", "filed"]);

// Elk contractdeel heeft één tegenpartij. Het totaal en de verdeelsleutel blijven herleidbaar.
const pairColumns = () => ({
  id: serial("id").primaryKey(),
  sellerId: integer("seller_id").notNull().references(() => companies.id),
  buyerId: integer("buyer_id").notNull().references(() => companies.id),
  reference: text("reference").notNull(),
  kind: text("kind").notNull(),
  amount: cents("amount_cents").notNull(),
  actor: text("actor").notNull().default(sql`current_setting('freebird.actor',true)`),
  createdAt: created(),
});
export const agreements = pgTable("intercompany_agreements", {
  ...pairColumns(),
  start: day("valid_from").notNull(), end: day("valid_until"),
  total: cents("total_cents").notNull(), weight: integer("weight_bp").notNull(),
  basis: text("basis").notNull(), revenue: text("revenue_code").notNull(), expense: text("expense_code").notNull(),
}, t => [
  unique("ic_contract_key").on(t.sellerId, t.buyerId, t.reference),
  unique("ic_contract_pair").on(t.sellerId, t.buyerId, t.id),
  check("ic_contract_valid", sql`${t.sellerId} <> ${t.buyerId} and ${t.amount} > 0 and ${t.amount} <= ${t.total}
    and ${t.weight} between 1 and 10000 and ${t.kind} in ('fee','cost','interest')
    and extract(day from ${t.start})=1 and (${t.end} is null or (${t.end} > ${t.start} and extract(day from ${t.end})=1))
    and btrim(${t.basis})<>'' and btrim(${t.reference})<>''`),
]);

export const intercompany = pgTable("intercompany_transactions", {
  ...pairColumns(),
  service: day("service_date").notNull(), date: day("booking_date").notNull(),
  origin: text("origin").notNull(), key: text("request_key").notNull(),
  agreementId: integer("agreement_id"), parentId: integer("parent_id"), reversalOf: integer("reversal_of"),
  reason: text("reason").notNull(), vatEvidence: jsonb("vat_evidence"),
  sellerEntry: integer("seller_entry").notNull().unique(), buyerEntry: integer("buyer_entry").notNull().unique(),
  sellerBank: integer("seller_bank"), buyerBank: integer("buyer_bank"),
}, t => [
  unique("ic_once").on(t.sellerId, t.buyerId, t.key),
  unique("ic_pair").on(t.sellerId, t.buyerId, t.id),
  unique("ic_reverse_once").on(t.reversalOf),
  unique("ic_contract_month").on(t.agreementId, t.service),
  foreignKey({ name: "ic_seller_entry", columns: [t.sellerId,t.sellerEntry], foreignColumns: [journalEntries.companyId,journalEntries.id] }),
  foreignKey({ name: "ic_buyer_entry", columns: [t.buyerId,t.buyerEntry], foreignColumns: [journalEntries.companyId,journalEntries.id] }),
  foreignKey({ name: "ic_seller_bank", columns: [t.sellerId,t.sellerBank], foreignColumns: [bankTransactions.companyId,bankTransactions.id] }),
  foreignKey({ name: "ic_buyer_bank", columns: [t.buyerId,t.buyerBank], foreignColumns: [bankTransactions.companyId,bankTransactions.id] }),
  ...([["agreement", t.agreementId, agreements], ["parent", t.parentId, t], ["reversal", t.reversalOf, t]] as const).map(([name,col,ref]) =>
    foreignKey({ name: "ic_" + name, columns: [t.sellerId,t.buyerId,col], foreignColumns: [ref.sellerId,ref.buyerId,ref.id] })),
  check("ic_transaction_valid", sql`${t.sellerId} <> ${t.buyerId} and ${t.amount}>0 and ${t.sellerEntry}<>${t.buyerEntry}
    and btrim(${t.key})<>'' and btrim(${t.reason})<>'' and btrim(${t.reference})<>''
    and ${t.kind} in ('fee','cost','interest','loan','payment','reversal','vat','vpb','opening')
    and (${t.kind}='payment')=(${t.parentId} is not null)
    and (${t.kind}='reversal')=(${t.reversalOf} is not null)
    and (${t.kind} in ('payment','loan'))=(${t.sellerBank} is not null) and (${t.sellerBank} is null)=(${t.buyerBank} is null)
    and (${t.kind} in ('fee','cost','interest'))=(${t.vatEvidence} is not null)`),
]);

// Alleen de migratierol kan de bronkoppeling uitlezen en vastleggen.
export const openingImports = pgTable("opening_imports", {
  companyId: integer("company_id").primaryKey().references(() => companies.id),
  sourceSystem: text("source_system").notNull(),
  sourceId: text("source_id").notNull(),
  date: day("opening_date").notNull(),
  digest: text("digest").notNull(),
  report: jsonb("report").notNull(),
  createdAt: created(),
}, t => [unique("opening_source_once").on(t.sourceSystem,t.sourceId)]);

// Onveranderlijke stappen. Het vorige gebeurtenisnummer voorkomt dubbele overgangen.
export const groupVatEvents = pgTable("group_vat_events", {
  id: serial("id").primaryKey(),
  unitId: integer("unit_id").notNull().references(()=>fiscalUnits.id),
  year: integer("year").notNull(), quarter: integer("quarter").notNull(),
  version: integer("version").notNull(), previous: integer("previous").notNull(),
  stage: text("stage").notNull(),
  actor: text("actor").notNull().default(sql`current_setting('freebird.actor',true)`),
  note: text("note").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  paymentId: integer("payment_id").references(()=>bankTransactions.id),
  createdAt: created(),
}, t=>[
  unique("vat_one_successor").on(t.unitId,t.year,t.quarter,t.previous),
  unique("vat_payment_once").on(t.paymentId),
  check("vat_step",sql`${t.stage} in ('concept','checked','frozen','filed','paid','correction')
    and ${t.quarter} between 1 and 4 and ${t.version}>0 and ${t.year} between 2000 and 2099`),
]);

// Elke jaarstap bewaart de broncijfers, onderbouwing en eventuele boekingsnummers.
export const groupYearEvents = pgTable("group_year_events", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id").notNull().references(()=>organizations.id),
  year: integer("year").notNull(),
  previous: integer("previous").notNull(),
  stage: text("stage").notNull(),
  actor: text("actor").notNull().default(sql`current_setting('freebird.actor',true)`),
  note: text("note").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  postings: jsonb("postings").notNull(),
  createdAt: created(),
}, t=>[
  unique("year_one_successor").on(t.organizationId,t.year,t.previous),
  check("year_step",sql`${t.stage} in ('draft','approved','closed','reopened') and ${t.year} between 2000 and 2099`),
]);

export const monthClosures = pgTable("month_closures", {
  companyId: tenant(),
  month: varchar("month", { length: 7 }).notNull(),
  actor: text("actor").notNull().default(sql`current_setting('freebird.actor', true)`),
  closedAt: timestamp("closed_at", { withTimezone: true }).notNull().defaultNow(),
  snapshot: jsonb("snapshot").notNull(),
}, t => [
  primaryKey({ columns: [t.companyId, t.month] }),
  check("valid_month", sql`${t.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
]);

export const accounts = pgTable("accounts", {
  groupCode: varchar("group_code", { length: 10 }),
  companyId: tenant(),
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 10 }).notNull(),
  name: text("name").notNull(),
  type: accountType("type").notNull(),
  /** Categorie in de IB-aangifte (winst uit onderneming). */
  ibCategory: text("ib_category"),
  /** Standaard BTW-code bij boeken op deze rekening. */
  defaultVatCode: varchar("default_vat_code", { length: 20 }),
  system: boolean("system").notNull().default(false),
  active: boolean("active").notNull().default(true),
}, t => [
  unique("accounts_company_id_key").on(t.companyId, t.id),
  unique("accounts_company_code").on(t.companyId, t.code),
]);

/** BTW-codes met de rubriek in de aangifte. */
export const vatCodes = pgTable("vat_codes", {
  code: varchar("code", { length: 20 }).primaryKey(),
  name: text("name").notNull(),
  direction: varchar("direction", { length: 10 }).notNull(), // sale | purchase
  /** Percentage in basispunten (2100 = 21%). Null = tarief land klant (OSS). */
  rateBp: integer("rate_bp"),
  kind: varchar("kind", { length: 20 }).notNull(), // standard | zero | reverse_nl | icp_services | icp_goods | export | nonEu_services | oss | rc_eu | rc_nonEu | rc_nl | none
  rubriek: varchar("rubriek", { length: 5 }),
  invoiceNote: text("invoice_note"),
  invoiceNoteEn: text("invoice_note_en"),
  active: boolean("active").notNull().default(true),
});

/** Fiscale parameters per jaar, bijv. EU-tarieven, OSS-drempel, aftrekposten. */
export const fiscalParams = pgTable("fiscal_params", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  year: integer("year").notNull(),
  key: text("key").notNull(),
  value: jsonb("value").notNull(),
  note: text("note"),
}, t => [
  unique("fiscal_params_company_id_key").on(t.companyId, t.id),
  uniqueIndex("fiscal_params_year_key").on(t.companyId, t.year, t.key),
]);

export const settings = pgTable("settings", {
  companyId: tenant(),
  key: text("key").notNull(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.companyId, t.key] }),
]);

export const files = pgTable("files", {
  companyId: tenant(),
  id: uuid("id").primaryKey().defaultRandom(),
  path: text("path").notNull(),
  filename: text("filename").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  sha256: varchar("sha256", { length: 64 }).notNull(),
  createdAt: created(),
}, t => [
  unique("files_company_id_key").on(t.companyId, t.id),
]);

export const contacts = pgTable("contacts", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  kind: contactKind("kind").notNull().default("business"),
  isCustomer: boolean("is_customer").notNull().default(true),
  isSupplier: boolean("is_supplier").notNull().default(false),
  name: text("name").notNull(),
  contactPerson: text("contact_person"),
  email: text("email"),
  invoiceEmail: text("invoice_email"),
  address: text("address"),
  postcode: text("postcode"),
  city: text("city"),
  country: varchar("country", { length: 2 }).notNull().default("NL"),
  vatNumber: text("vat_number"),
  kvk: text("kvk"),
  viesValid: boolean("vies_valid"),
  viesCheckedAt: timestamp("vies_checked_at", { withTimezone: true }),
  viesName: text("vies_name"),
  ibans: text("ibans").array().notNull().default([]),
  paymentTermDays: integer("payment_term_days"),
  defaultAccountCode: varchar("default_account_code", { length: 10 }),
  defaultVatCode: varchar("default_vat_code", { length: 20 }),
  /** nl | en; null = automatisch (NL → nl, anders en). */
  language: varchar("language", { length: 2 }),
  layoutId: integer("layout_id"),
  notes: text("notes"),
  externalRef: text("external_ref"),
  archived: boolean("archived").notNull().default(false),
  createdAt: created(),
}, t => [
  unique("contacts_company_id_key").on(t.companyId, t.id),
  index("contacts_name").on(t.companyId, t.name),
  foreignKey({ name: "contacts_layoutId_tenant", columns: [t.companyId, t.layoutId], foreignColumns: [invoiceLayouts.companyId, invoiceLayouts.id] }),
]);

export const journalEntries = pgTable("journal_entries", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  date: date("date", { mode: "string" }).notNull(),
  description: text("description").notNull(),
  sourceType: varchar("source_type", { length: 30 }).notNull(), // invoice | bank | receipt | memorial | vat_close | depreciation | opening | sale
  sourceId: text("source_id"),
  reversalOf: integer("reversal_of"),
  createdAt: created(),
}, t => [
  unique("journal_entries_company_id_key").on(t.companyId, t.id),
  index("journal_entries_date").on(t.companyId, t.date), index("journal_entries_source").on(t.companyId, t.sourceType, t.sourceId),
  foreignKey({ name: "journal_entries_reversalOf_tenant", columns: [t.companyId, t.reversalOf], foreignColumns: [t.companyId, t.id] }),
]);

/** amountCents: debet positief, credit negatief. Som per entry = 0. */
export const journalLines = pgTable("journal_lines", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  entryId: integer("entry_id").notNull(),
  accountId: integer("account_id").notNull(),
  amountCents: cents("amount_cents").notNull(),
  contactId: integer("contact_id"),
  memo: text("memo"),
}, t => [
  unique("journal_lines_company_id_key").on(t.companyId, t.id),
  index("journal_lines_entry").on(t.companyId, t.entryId), index("journal_lines_account").on(t.companyId, t.accountId),
  foreignKey({ name: "journal_lines_entryId_tenant", columns: [t.companyId, t.entryId], foreignColumns: [journalEntries.companyId, journalEntries.id] }).onDelete("cascade"),
  foreignKey({ name: "journal_lines_accountId_tenant", columns: [t.companyId, t.accountId], foreignColumns: [accounts.companyId, accounts.id] }),
  foreignKey({ name: "journal_lines_contactId_tenant", columns: [t.companyId, t.contactId], foreignColumns: [contacts.companyId, contacts.id] }),
]);

/** BTW-administratie: één regel per BTW-code per boeking. Bron voor aangifte, ICP en OSS. */
export const vatEntries = pgTable("vat_entries", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  entryId: integer("entry_id").notNull(),
  date: date("date", { mode: "string" }).notNull(),
  vatCode: varchar("vat_code", { length: 20 }).notNull().references(() => vatCodes.code),
  rateBp: integer("rate_bp").notNull(),
  baseCents: cents("base_cents").notNull(),
  vatCents: cents("vat_cents").notNull(),
  country: varchar("country", { length: 2 }).notNull(),
  customerKind: contactKind("customer_kind"),
  contactId: integer("contact_id"),
  vatNumber: text("vat_number"),
  /** Bewijs land klant (OSS): bijv. {"iban":"DE","address":"DE"}. */
  countryEvidence: jsonb("country_evidence"),
}, t => [
  unique("vat_entries_company_id_key").on(t.companyId, t.id),
  index("vat_entries_date").on(t.companyId, t.date),
  foreignKey({ name: "vat_entries_entryId_tenant", columns: [t.companyId, t.entryId], foreignColumns: [journalEntries.companyId, journalEntries.id] }).onDelete("cascade"),
  foreignKey({ name: "vat_entries_contactId_tenant", columns: [t.companyId, t.contactId], foreignColumns: [contacts.companyId, contacts.id] }),
]);

export const invoices = pgTable("invoices", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  number: varchar("number", { length: 30 }),
  contactId: integer("contact_id").notNull(),
  status: invoiceStatus("status").notNull().default("draft"),
  issueDate: date("issue_date", { mode: "string" }),
  deliveryDate: date("delivery_date", { mode: "string" }),
  dueDate: date("due_date", { mode: "string" }),
  currency: varchar("currency", { length: 3 }).notNull().default("EUR"),
  language: varchar("language", { length: 2 }).notNull().default("nl"),
  layoutId: integer("layout_id"),
  reference: text("reference"),
  notes: text("notes"),
  /** Snapshot van klant + bedrijf op moment van definitief maken. */
  snapshot: jsonb("snapshot"),
  subtotalCents: cents("subtotal_cents").notNull().default(0),
  vatCents: cents("vat_cents").notNull().default(0),
  totalCents: cents("total_cents").notNull().default(0),
  paidCents: cents("paid_cents").notNull().default(0),
  creditOf: integer("credit_of"),
  journalEntryId: integer("journal_entry_id"),
  pdfFileId: uuid("pdf_file_id"),
  ublFileId: uuid("ubl_file_id"),
  paymentUrl: text("payment_url"),
  bunqmeTabId: text("bunqme_tab_id"),
  recurringId: integer("recurring_id"),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  remindersSent: integer("reminders_sent").notNull().default(0),
  createdAt: created(),
}, t => [
  unique("invoices_company_id_key").on(t.companyId, t.id),
  unique("invoices_company_code").on(t.companyId, t.number),
  index("invoices_status").on(t.companyId, t.status),
  foreignKey({ name: "invoices_contactId_tenant", columns: [t.companyId, t.contactId], foreignColumns: [contacts.companyId, contacts.id] }),
  foreignKey({ name: "invoices_layoutId_tenant", columns: [t.companyId, t.layoutId], foreignColumns: [invoiceLayouts.companyId, invoiceLayouts.id] }),
  foreignKey({ name: "invoices_pdfFileId_tenant", columns: [t.companyId, t.pdfFileId], foreignColumns: [files.companyId, files.id] }),
  foreignKey({ name: "invoices_ublFileId_tenant", columns: [t.companyId, t.ublFileId], foreignColumns: [files.companyId, files.id] }),
  foreignKey({ name: "invoices_journalEntryId_tenant", columns: [t.companyId, t.journalEntryId], foreignColumns: [journalEntries.companyId, journalEntries.id] }),
  foreignKey({ name: "invoices_creditOf_tenant", columns: [t.companyId, t.creditOf], foreignColumns: [t.companyId, t.id] }),
  foreignKey({ name: "invoices_recurringId_tenant", columns: [t.companyId, t.recurringId], foreignColumns: [recurringInvoices.companyId, recurringInvoices.id] }),
]);

export const invoiceLines = pgTable("invoice_lines", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  invoiceId: integer("invoice_id").notNull(),
  position: integer("position").notNull(),
  description: text("description").notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull().default("1"),
  unitPriceCents: cents("unit_price_cents").notNull(),
  vatCode: varchar("vat_code", { length: 20 }).notNull().references(() => vatCodes.code),
  rateBp: integer("rate_bp").notNull(),
  accountCode: varchar("account_code", { length: 10 }).notNull(),
  baseCents: cents("base_cents").notNull(),
  vatCents: cents("vat_cents").notNull(),
}, t => [
  unique("invoice_lines_company_id_key").on(t.companyId, t.id),
  foreignKey({ name: "invoice_lines_invoiceId_tenant", columns: [t.companyId, t.invoiceId], foreignColumns: [invoices.companyId, invoices.id] }).onDelete("cascade"),
]);

export const invoiceEvents = pgTable("invoice_events", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  invoiceId: integer("invoice_id").notNull(),
  type: varchar("type", { length: 30 }).notNull(), // finalized | sent | reminder | paid | bounced | credited | payment
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  meta: jsonb("meta"),
}, t => [
  unique("invoice_events_company_id_key").on(t.companyId, t.id),
  foreignKey({ name: "invoice_events_invoiceId_tenant", columns: [t.companyId, t.invoiceId], foreignColumns: [invoices.companyId, invoices.id] }).onDelete("cascade"),
]);

export const recurringInvoices = pgTable("recurring_invoices", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  contactId: integer("contact_id").notNull(),
  description: text("description").notNull(),
  lines: jsonb("lines").notNull(), // [{description, quantity, unitPriceCents, vatCode, accountCode}]
  layoutId: integer("layout_id"),
  intervalMonths: integer("interval_months").notNull().default(1),
  nextDate: date("next_date", { mode: "string" }).notNull(),
  autoSend: boolean("auto_send").notNull().default(false),
  active: boolean("active").notNull().default(true),
  createdAt: created(),
}, t => [
  unique("recurring_invoices_company_id_key").on(t.companyId, t.id),
  foreignKey({ name: "recurring_invoices_contactId_tenant", columns: [t.companyId, t.contactId], foreignColumns: [contacts.companyId, contacts.id] }),
  foreignKey({ name: "recurring_invoices_layoutId_tenant", columns: [t.companyId, t.layoutId], foreignColumns: [invoiceLayouts.companyId, invoiceLayouts.id] }),
]);

export const numberSequences = pgTable("number_sequences", {
  companyId: tenant(),
  key: varchar("key", { length: 30 }).notNull(),
  next: integer("next").notNull(),
}, t => [
  primaryKey({ columns: [t.companyId, t.key] }),
]);

export const bankAccounts = pgTable("bank_accounts", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  bunqAccountId: integer("bunq_account_id"),
  iban: varchar("iban", { length: 34 }).notNull(),
  name: text("name").notNull(),
  ledgerAccountCode: varchar("ledger_account_code", { length: 10 }).notNull().default("1000"),
  balanceCents: cents("balance_cents"),
  balanceAt: timestamp("balance_at", { withTimezone: true }),
  active: boolean("active").notNull().default(true),
}, t => [
  unique("bank_accounts_company_id_key").on(t.companyId, t.id),
  unique("bank_accounts_company_code").on(t.companyId, t.bunqAccountId),
]);

export const bankTransactions = pgTable("bank_transactions", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  bankAccountId: integer("bank_account_id").notNull(),
  bunqPaymentId: bigint("bunq_payment_id", { mode: "number" }),
  date: date("date", { mode: "string" }).notNull(),
  amountCents: cents("amount_cents").notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("EUR"),
  counterpartyName: text("counterparty_name"),
  counterpartyIban: varchar("counterparty_iban", { length: 34 }),
  description: text("description").notNull().default(""),
  type: text("type"),
  status: bankTxStatus("status").notNull().default("open"),
  /** Gecachte voorstellen van de matching-engine. */
  suggestions: jsonb("suggestions"),
  /** Boekvoorstel van de AI: {accountCode, vatCode, contactId, confidence, reason, model, at}. */
  aiSuggestion: jsonb("ai_suggestion"),
  /** Bon of factuur als bewijs bij een directe boeking (zonder inkoopboeking). */
  evidenceFileId: uuid("evidence_file_id"),
  raw: jsonb("raw"),
  createdAt: created(),
}, t => [
  unique("bank_transactions_company_id_key").on(t.companyId, t.id),
  unique("bank_transactions_company_code").on(t.companyId, t.bunqPaymentId),
  index("bank_tx_date").on(t.companyId, t.date), index("bank_tx_status").on(t.companyId, t.status),
  foreignKey({ name: "bank_transactions_bankAccountId_tenant", columns: [t.companyId, t.bankAccountId], foreignColumns: [bankAccounts.companyId, bankAccounts.id] }),
  foreignKey({ name: "bank_transactions_evidenceFileId_tenant", columns: [t.companyId, t.evidenceFileId], foreignColumns: [files.companyId, files.id] }),
]);

/** Koppeling banktransactie ↔ factuur/bon/journaalpost. */
export const reconciliations = pgTable("reconciliations", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  bankTransactionId: integer("bank_transaction_id").notNull(),
  targetType: varchar("target_type", { length: 20 }).notNull(), // invoice | receipt | entry
  targetId: integer("target_id").notNull(),
  amountCents: cents("amount_cents").notNull(),
  journalEntryId: integer("journal_entry_id"),
  createdAt: created(),
}, t => [
  unique("reconciliations_company_id_key").on(t.companyId, t.id),
  foreignKey({ name: "reconciliations_bankTransactionId_tenant", columns: [t.companyId, t.bankTransactionId], foreignColumns: [bankTransactions.companyId, bankTransactions.id] }).onDelete("cascade"),
  foreignKey({ name: "reconciliations_journalEntryId_tenant", columns: [t.companyId, t.journalEntryId], foreignColumns: [journalEntries.companyId, journalEntries.id] }),
]);

export const rules = pgTable("rules", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  /** {counterpartyContains?, descriptionContains?, iban?, direction?: "in"|"out"} */
  match: jsonb("match").notNull(),
  /** {kind:"book", accountCode, vatCode, contactId?} | {kind:"sale", accountCode} | {kind:"ignore"} */
  action: jsonb("action").notNull(),
  autoApply: boolean("auto_apply").notNull().default(false),
  hits: integer("hits").notNull().default(0),
  active: boolean("active").notNull().default(true),
  createdAt: created(),
}, t => [
  unique("rules_company_id_key").on(t.companyId, t.id),
]);

export const receipts = pgTable("receipts", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  source: varchar("source", { length: 10 }).notNull(), // mail | upload
  messageId: text("message_id"),
  /** messageId#bijlage-index, voorkomt dubbele import. */
  sourceKey: text("source_key"),
  fromAddress: text("from_address"),
  subject: text("subject"),
  fileId: uuid("file_id"),
  status: receiptStatus("status").notNull().default("new"),
  parsed: jsonb("parsed"),
  error: text("error"),
  supplierContactId: integer("supplier_contact_id"),
  date: date("date", { mode: "string" }),
  invoiceNumber: text("invoice_number"),
  totalCents: cents("total_cents"),
  journalEntryId: integer("journal_entry_id"),
  paidCents: cents("paid_cents").notNull().default(0),
  /** Wat de inbox er automatisch mee deed, bijv. "Automatisch geboekt" of "Gekoppeld als bewijs bij ...". */
  autoNote: text("auto_note"),
  receivedAt: created(),
}, t => [
  unique("receipts_company_id_key").on(t.companyId, t.id),
  unique("receipts_company_code").on(t.companyId, t.sourceKey),
  foreignKey({ name: "receipts_fileId_tenant", columns: [t.companyId, t.fileId], foreignColumns: [files.companyId, files.id] }),
  foreignKey({ name: "receipts_supplierContactId_tenant", columns: [t.companyId, t.supplierContactId], foreignColumns: [contacts.companyId, contacts.id] }),
  foreignKey({ name: "receipts_journalEntryId_tenant", columns: [t.companyId, t.journalEntryId], foreignColumns: [journalEntries.companyId, journalEntries.id] }),
]);

export const assets = pgTable("assets", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  purchaseDate: date("purchase_date", { mode: "string" }).notNull(),
  costCents: cents("cost_cents").notNull(),
  residualCents: cents("residual_cents").notNull().default(0),
  months: integer("months").notNull(),
  assetAccountCode: varchar("asset_account_code", { length: 10 }).notNull().default("0200"),
  receiptId: integer("receipt_id"),
  disposedAt: date("disposed_at", { mode: "string" }),
  createdAt: created(),
}, t => [
  unique("assets_company_id_key").on(t.companyId, t.id),
  foreignKey({ name: "assets_receiptId_tenant", columns: [t.companyId, t.receiptId], foreignColumns: [receipts.companyId, receipts.id] }),
]);

export const assetDepreciations = pgTable("asset_depreciations", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  assetId: integer("asset_id").notNull(),
  month: varchar("month", { length: 7 }).notNull(), // YYYY-MM
  amountCents: cents("amount_cents").notNull(),
  journalEntryId: integer("journal_entry_id").notNull(),
}, t => [
  unique("asset_depreciations_company_id_key").on(t.companyId, t.id),
  uniqueIndex("asset_dep_month").on(t.companyId, t.assetId, t.month),
  foreignKey({ name: "asset_depreciations_assetId_tenant", columns: [t.companyId, t.assetId], foreignColumns: [assets.companyId, assets.id] }).onDelete("cascade"),
  foreignKey({ name: "asset_depreciations_journalEntryId_tenant", columns: [t.companyId, t.journalEntryId], foreignColumns: [journalEntries.companyId, journalEntries.id] }),
]);

export const timeEntries = pgTable("time_entries", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  date: date("date", { mode: "string" }).notNull(),
  minutes: integer("minutes").notNull(),
  note: text("note"),
  createdAt: created(),
}, t => [
  unique("time_entries_company_id_key").on(t.companyId, t.id),
]);

export const periods = pgTable("periods", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  year: integer("year").notNull(),
  quarter: integer("quarter").notNull(),
  status: periodStatus("status").notNull().default("open"),
  filedAt: timestamp("filed_at", { withTimezone: true }),
  closingEntryId: integer("closing_entry_id"),
  totals: jsonb("totals"),
}, t => [
  unique("periods_company_id_key").on(t.companyId, t.id),
  uniqueIndex("periods_yq").on(t.companyId, t.year, t.quarter),
  foreignKey({ name: "periods_closingEntryId_tenant", columns: [t.companyId, t.closingEntryId], foreignColumns: [journalEntries.companyId, journalEntries.id] }),
]);

export const auditLog = pgTable("audit_log", {
  companyId: tenant(),
  actor: text("actor").notNull().default(sql`current_setting('freebird.actor', true)`),
  origin: text("origin").notNull().default(sql`current_setting('freebird.origin', true)`),
  id: serial("id").primaryKey(),
  tableName: text("table_name").notNull(),
  rowId: text("row_id").notNull(),
  action: text("action").notNull(),
  before: jsonb("before"),
  after: jsonb("after"),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique("audit_log_company_id_key").on(t.companyId, t.id),
]);

export const jobRuns = pgTable("job_runs", {
  companyId: tenant(),
  name: text("name").notNull(),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastStatus: text("last_status"),
  lastMessage: text("last_message"),
}, t => [
  primaryKey({ columns: [t.companyId, t.name] }),
]);

/** Opmaak van de factuur-PDF. */
export const invoiceLayouts = pgTable("invoice_layouts", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  style: varchar("style", { length: 20 }).notNull().default("klassiek"), // klassiek | modern | compact
  accentColor: varchar("accent_color", { length: 7 }).notNull().default("#1E6B47"),
  font: varchar("font", { length: 20 }).notNull().default("Helvetica"), // Helvetica | Times-Roman | Courier
  logoFileId: uuid("logo_file_id"),
  showPaymentBox: boolean("show_payment_box").notNull().default(true),
  footerNl: text("footer_nl"),
  footerEn: text("footer_en"),
  isDefault: boolean("is_default").notNull().default(false),
  createdAt: created(),
}, t => [
  unique("invoice_layouts_company_id_key").on(t.companyId, t.id),
  foreignKey({ name: "invoice_layouts_logoFileId_tenant", columns: [t.companyId, t.logoFileId], foreignColumns: [files.companyId, files.id] }),
]);

/** Opgeslagen factuurinhoud: regels, referentie en opmerking. */
export const invoiceTemplates = pgTable("invoice_templates", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  language: varchar("language", { length: 2 }),
  lines: jsonb("lines").notNull(), // [{description, quantity, unitPriceCents, vatCode?, accountCode?}]
  reference: text("reference"),
  notes: text("notes"),
  createdAt: created(),
}, t => [
  unique("invoice_templates_company_id_key").on(t.companyId, t.id),
]);

/** Mailteksten voor factuur en herinnering, per taal. */
export const emailTemplates = pgTable("email_templates", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  kind: varchar("kind", { length: 20 }).notNull(), // invoice | reminder | credit
  language: varchar("language", { length: 2 }).notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  isDefault: boolean("is_default").notNull().default(false),
  createdAt: created(),
}, t => [
  unique("email_templates_company_id_key").on(t.companyId, t.id),
]);

/** Uitkomsten van AI-taken die we bewaren, zoals de BTW-controle per kwartaal en gestelde vragen. */
export const aiResults = pgTable("ai_results", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  kind: varchar("kind", { length: 30 }).notNull(), // vat_review | question
  key: text("key"),
  input: text("input"),
  value: jsonb("value").notNull(),
  createdAt: created(),
}, t => [
  unique("ai_results_company_id_key").on(t.companyId, t.id),
  index("ai_results_kind_key").on(t.companyId, t.kind, t.key),
]);

/**
 * Alles wat uit Moneybird is opgehaald: archief (bewaarplicht) en bron voor de overname.
 * Eén rij per Moneybird-object, met de ruwe JSON en de opgeslagen bestanden.
 */
export const mbItems = pgTable("mb_items", {
  companyId: tenant(),
  id: serial("id").primaryKey(),
  kind: varchar("kind", { length: 40 }).notNull(), // sales_invoice | external_sales_invoice | purchase_invoice | receipt | general_journal_document | general_document | typeless_document | ledger_account | tax_rate | financial_account | report
  mbId: text("mb_id").notNull(),
  version: integer("version"),
  date: date("date", { mode: "string" }),
  number: text("number"),
  contactMbId: text("contact_mb_id"),
  contactName: text("contact_name"),
  totalCents: cents("total_cents"),
  state: text("state"),
  raw: jsonb("raw").notNull(),
  /** [{kind: "pdf"|"attachment", attachmentId?, name, fileId?, error?}] */
  files: jsonb("files").notNull().default([]),
  /** Wat de overname ermee deed: "invoice:12", "receipt:5", "evidence:88", "entry:301", "skipped". */
  importedAs: text("imported_as"),
  importNote: text("import_note"),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique("mb_items_company_id_key").on(t.companyId, t.id),
  uniqueIndex("mb_items_kind_id").on(t.companyId, t.kind, t.mbId), index("mb_items_kind_date").on(t.companyId, t.kind, t.date),
]);
