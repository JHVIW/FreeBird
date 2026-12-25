import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { ilike, eq } from "drizzle-orm";
import { db, sql } from "@/db";
import { controlSql as admin } from "@/db/control";
import { authorize, inScope, AccessDenied, type UserScope } from "@/db/scope";
import { contacts, invoices, journalEntries, auditLog, jobRuns } from "@/db/schema";
import { postEntry, reverseEntry } from "@/lib/ledger";
import { getSetting, setSetting } from "@/lib/settings";
import { getVatCodes } from "@/lib/vat";
import { readStoredFile, storeFile } from "@/lib/storage";
import { administrationsFor, authorizePair, membershipsAt } from "@/lib/administrations";
import { createSessionToken, readIdentity } from "@/lib/auth";
import { agentDenied } from "@/lib/agent-auth";
import { aiConfigured } from "@/lib/ai";
import { GET as exportJournal } from "@/app/api/export/journaal/route";
import { GET as getFile } from "@/app/api/files/[id]/route";
import { makeContact, resetDb } from "./db";
import { configure } from "../scripts/phase1/configure";
import example from "../docs/fase-0/aansluitstaat.json";
import rights from "../docs/fase-1/rechten.voorbeeld.json";

const request = vi.hoisted(() => ({ company: "", token: "" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-freebird-company": request.company }),
  cookies: async () => ({ get: () => ({ value: request.token }) }),
}));

const user = { userId: 1, version: 2 };
const limited = { userId: 2, version: 2 };
const scope = (companyId: number, person = user, permission: UserScope["permission"] = "book"): UserScope =>
  ({ ...person, companyId, permission, origin: "web" });
let a: number, b: number;
const date = "2026-03-20";
const book = (description: string, contactId: number) => postEntry(db, { date, description, sourceType: "memorial",
  lines: [{ accountCode: "1000", amountCents: 2200, contactId }, { accountCode: "8000", amountCents: -2200 }] });

async function populate(companyId: number, name: string) {
  return inScope(scope(companyId), async () => {
    const contact = await makeContact({ name });
    await db.insert(invoices).values({ contactId: contact.id, number: "2026-0001" });
    await setSetting("company", { name });
    const file = await storeFile(Buffer.from(name), "bon.txt", "text/plain");
    const entry = await book(name, contact.id);
    return { contact, file, entry };
  });
}
let first: Awaited<ReturnType<typeof populate>>, second: typeof first;

beforeAll(async () => {
  await resetDb();
  await admin`update companies set code='H' where id=1`;
  await admin`insert into users(login,password_hash) values ('beheerder','test'),('lezer','test')`;
  const access = { ...rights, users: [...rights.users, { login: "lezer", group: null,
    companies: [{ code: "A", export: false, book: false, manage: false, close: false }] }] };
  const draft = await configure(example, { ...access, users: [] });
  expect(draft).toMatchObject({ companies: 4, units: 2 });
  expect(draft.pending).toHaveLength(11);
  const profile = { ...example, units: example.units.map(u => ({ ...u, members: u.members.map(m =>
    ({ ...m, from: "2026-01-01", until: u.tax === "BTW" && m.entity === "A" ? "2026-04-01" : null, evidence: "Test" })) })) };
  await configure(profile, { ...access, users: [] });
  await configure(profile, access);
  const companies = (await administrationsFor(user)).memberships;
  a = companies.find(c => c.code === "A")!.id;
  b = companies.find(c => c.code === "B")!.id;
  [first, second] = await Promise.all([populate(a, "Klant Alfa"), populate(b, "Klant Bravo")]);
}, 30000);
afterAll(async () => { await admin.end(); });

it("behoudt een zelfstandige administratie zonder fiscale eenheid naast de groep", async () => {
  const [org] = await admin`insert into organizations(name) values ('Zelfstandig') returning id`;
  await admin`insert into companies(organization_id,code,name,legal_form) values (${org.id},'A','Ander bedrijf','eenmanszaak')`;
  const single = { ...example, entities: [{ ...example.entities[1], legalForm: "eenmanszaak" }], ownership: [], units: [] };
  const config = { organizationId: org.id, name: "Zelfstandig", sourceCode: "A", users: [] };
  expect(await configure(single, config)).toEqual({ companies: 1, units: 0, pending: [] });
  await expect(membershipsAt(user, org.id, date)).rejects.toThrow(AccessDenied);
  await expect(configure(example, { ...config, sourceCode: "H" })).rejects.toThrow(/broncode/);
  expect(await admin`select id from companies where organization_id=${org.id}`).toHaveLength(1);
});

it("weigert een dochter of lid uit een andere organisatie en bewaakt de looptijd van het belang", async () => {
  const [other] = await admin`insert into organizations(name) values ('Derden') returning id`;
  const [foreign] = await admin`insert into companies(organization_id,code,name,legal_form)
    values (${other.id},'A','Andere A','BV') returning id`;
  const add = (child: number, from: string, until: string | null) => admin`
    insert into ownership(organization_id,parent_id,subsidiary_id,share_bp,valid_from,valid_until)
    values(1,1,${child},10000,${from},${until})`;
  await expect(add(foreign.id, date, null)).rejects.toMatchObject({ code: "23503" });
  await add(a, "2026-01-01", "2026-04-01");
  await expect(add(a, "2026-03-31", null)).rejects.toMatchObject({ code: "23P01" });
  await add(a, "2026-04-01", null);
  await expect(admin`insert into fiscal_unit_members(organization_id,company_id,tax,unit_id,valid_from,evidence)
    select 1,${foreign.id},tax,id,${date},'Test' from fiscal_units where code='FE-VPB'`).rejects.toMatchObject({ code: "23503" });
});

it("houdt BTW en VPB per dag gescheiden en bewaart de historie", async () => {
  const members = async (on: string) => (await membershipsAt(user, 1, on)).filter(r => r.code === "A").map(r => r.tax);
  expect(await members("2025-12-31")).toEqual([]);
  expect(await members("2026-01-01")).toEqual(["BTW", "VPB"]);
  expect(await members("2026-03-31")).toEqual(["BTW", "VPB"]);
  expect(await members("2026-04-01")).toEqual(["VPB"]);
  expect(await members("2026-04-02")).toEqual(["VPB"]);
  await admin`insert into fiscal_units(organization_id,tax,code) values (1,'BTW','ANDERS')`;
  const add = (day: string) => admin`insert into fiscal_unit_members(organization_id,company_id,tax,unit_id,valid_from,evidence)
    select 1,${a},tax,id,${day},'Test' from fiscal_units where code='ANDERS'`;
  await expect(add("2026-03-31")).rejects.toMatchObject({ code: "23P01" });
  await add("2026-04-01");
  expect(await members("2026-04-01")).toEqual(["BTW", "VPB"]);
  expect((await membershipsAt(user, 1, "2026-03-31")).find(r => r.code === "A")?.unit_code).toBe("FE-BTW");
});

it("vereist expliciete groepsrechten en toetst de twee boekrechten", async () => {
  expect((await administrationsFor(limited)).memberships.map(c => c.code)).toEqual(["A"]);
  await expect(membershipsAt(limited, 1, date)).rejects.toThrow(AccessDenied);
  await expect(authorizePair(limited, a, b)).rejects.toThrow(AccessDenied);
  await authorizePair(user, a, b);
  await admin`update organization_members set can_pair=false where user_id=1`;
  await expect(authorizePair(user, a, b)).rejects.toThrow(AccessDenied);
});

it("scheidt gelijktijdige zoekopdrachten, instellingen en nummers bij hergebruik van verbindingen", async () => {
  await Promise.all(Array.from({ length: 14 }, (_, i) => {
    const own = i % 2 ? first : second;
    return inScope(scope(own.contact.companyId, user, "read"), async () => {
      const rows = await db.select().from(contacts).where(ilike(contacts.name, "%Klant%"));
      expect(rows.map(c => c.id)).toEqual([own.contact.id]);
      expect((await getSetting("company")).name).toBe(own.contact.name);
      expect((await sql<{contact_id: number}[]>`select contact_id from invoices where number='2026-0001'`).map(i => i.contact_id)).toEqual([own.contact.id]);
      expect((await getVatCodes()).get("V21")?.rateBp).toBe(2100);
    });
  }));
});

it("weigert ontbrekende context, ongeldige formulieren, vrije SQL, agent en AI", async () => {
  await expect(inScope(null, async () => await db.select().from(contacts))).rejects.toThrow();
  await expect(inScope(null, async () => await sql`select * from invoices`)).rejects.toThrow(AccessDenied);
  await expect(inScope(scope(b, limited, "read"), async () => await db.select().from(contacts))).rejects.toThrow();
  for (const p of ["export", "manage", "close", "book"] as const)
    await expect(authorize(scope(a, limited, p))).rejects.toThrow(AccessDenied);
  await inScope(scope(a, limited, "read"), async () => {
    await expect(makeContact({ name: "Verboden" })).rejects.toThrow();
    expect(agentDenied(new Request("http://localhost/api/agent/sql"))?.status).toBe(503);
    expect(await aiConfigured()).toBe(false);
  });
});

it("blokkeert vreemde sleutels en draait een mislukte journaalpost volledig terug", async () => {
  await inScope(scope(a), async () => {
    await expect(makeContact({ companyId: b, name: "Niet toegestaan" })).rejects.toThrow();
    await expect(book("Verkeerd", second.contact.id)).rejects.toThrow();
    expect(await db.select().from(journalEntries).where(eq(journalEntries.description, "Verkeerd"))).toHaveLength(0);
    await expect(reverseEntry(db, second.entry, date)).rejects.toThrow("Boeking niet gevonden");
    expect(await readStoredFile(second.file.id)).toBeNull();
    expect((await readStoredFile(first.file.id))?.buf.toString()).toBe("Klant Alfa");
    const entry = await reverseEntry(db, first.entry, date, "Dubbel geboekt");
    const [row] = await db.select().from(auditLog).where(eq(auditLog.action, "reverse"));
    expect(row).toMatchObject({ companyId: a, rowId: String(entry), actor: "user:1", origin: "web", after: { reason: "Dubbel geboekt" } });
    expect(row.at).toBeInstanceOf(Date);
  });
});

it("scheidt CSV en downloads bij dezelfde sessie in twee tabbladen", async () => {
  request.token = await createSessionToken(user);
  expect(await readIdentity(request.token)).toEqual(user);
  const csv = () => exportJournal(new Request("http://localhost/api/export/journaal?year=2026"));
  const file = () => getFile(new Request("http://localhost/bon?download=1"), { params: Promise.resolve({ id: second.file.id }) });
  request.company = String(a);
  const response = await csv();
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.text()).not.toContain("Bravo");
  expect((await file()).status).toBe(404);
  request.company = String(b);
  expect(await (await csv()).text()).toContain("Bravo");
  expect(await (await file()).text()).toBe("Klant Bravo");
  request.token = await createSessionToken(limited);
  expect((await file()).status).toBe(403);
  request.company = String(a);
  expect((await csv()).status).toBe(403);
});

it("toetst de effectieve tabelrechten en de BV-grens voor elke tabel, inclusief nieuwe tabellen", async () => {
  const control = ["users", "company_members", "organization_members", "companies", "organizations",
    "fiscal_units", "fiscal_unit_members", "ownership", "opening_imports"];
  const append = ["group_year_events", "group_vat_events", "intercompany_agreements", "intercompany_transactions", "month_closures", "accounts", "files", "journal_lines", "vat_entries", "invoice_events", "assets",
    "asset_depreciations", "audit_log", "ai_results"];
  const change = ["fiscal_params", "contacts", "recurring_invoices", "number_sequences", "bank_accounts",
    "bank_transactions", "job_runs", "mb_items"];
  const remove = ["invoice_lines", "reconciliations", "time_entries", "journal_entries"];
  const both = ["settings", "invoices", "rules", "receipts", "periods", "invoice_layouts",
    "invoice_templates", "email_templates"];
  const spec = new Map<string, string>([["vat_codes", "S"]]);
  for (const [tables, permissions] of [[control, ""], [append, "SI"], [change, "SIU"],
    [remove, "SID"], [both, "SIUD"]] as const)
    for (const table of tables) spec.set(table, permissions);

  const actual = await admin`
    select c.relname as name, c.relrowsecurity as rls,
      array_to_string(array(select left(p,1) from unnest(array[
        'SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'
      ]) as p where has_table_privilege('freebird_company',c.oid,p)), '') as rights
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p')`;
  expect(actual.map(r => r.name).sort()).toEqual([...spec.keys()].sort());
  for (const r of actual) {
    expect(r.rights, r.name).toBe(spec.get(r.name));
    if (r.rights.includes("I")) expect(r.rls, r.name).toBe(true);
  }
  await inScope(scope(a), async () => {
    const [role] = await sql<{name: string; bypass: boolean}[]>`
      select current_user as name, (rolsuper or rolbypassrls) as bypass from pg_roles where rolname=current_user`;
    expect(role).toMatchObject({ name: "freebird_company", bypass: false });
    await expect(sql`update journal_lines set amount_cents=0`).rejects.toMatchObject({ code: "42501" });
    await expect(sql`delete from audit_log`).rejects.toMatchObject({ code: "42501" });
    await expect(sql`select * from users`).rejects.toMatchObject({ code: "42501" });
  });
});

it("laat alleen beheer een Moneybird-import terugdraaien en beschermt gewone journaalposten", async () => {
  const [imported] = await inScope(scope(a, user, "manage"), async () => await db.insert(journalEntries)
    .values({ date, sourceType: "moneybird", description: "Test import" }).returning());
  const remove = (id: number) => sql`delete from journal_entries where id=${id} returning id`;
  await inScope(scope(a), async () => expect(await remove(imported.id)).toHaveLength(0));
  await inScope(scope(a, user, "manage"), async () => {
    expect(await remove(first.entry)).toHaveLength(0);
    expect(await remove(imported.id)).toHaveLength(1);
  });
});

it("draait taken per actieve administratie en trekt toegang onmiddellijk in", async () => {
  for (const companyId of [a, b]) await inScope({ companyId, origin: "worker" }, async () => {
    await db.insert(jobRuns).values({ name: "test", lastMessage: String(companyId) });
    expect((await db.select().from(jobRuns)).map(r => r.lastMessage)).toEqual([String(companyId)]);
  });
  const reader = scope(a, limited, "read");
  await authorize(reader);
  await admin`delete from company_members where user_id=2 and company_id=${a}`;
  await expect(authorize(reader)).rejects.toThrow(AccessDenied);
  await admin`update companies set active=false where id=${b}`;
  await expect(authorize({ companyId: b, origin: "worker" })).rejects.toThrow(AccessDenied);
});
