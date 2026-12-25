import { afterAll, expect, it } from "vitest";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { control, controlSql as sql } from "@/db/control";
import journal from "../drizzle/meta/_journal.json";

afterAll(async () => { await sql.end(); });

async function legacyDatabase() {
  const temp = await mkdtemp(join(tmpdir(), "freebird-legacy-"));
  try {
    const entries = journal.entries.filter(e => e.idx < 6);
    await mkdir(join(temp, "meta"));
    await writeFile(join(temp, "meta", "_journal.json"), JSON.stringify({ ...journal, entries }));
    for (const e of entries) await copyFile(join("drizzle", e.tag + ".sql"), join(temp, e.tag + ".sql"));
    await sql.unsafe("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public");
    await migrate(control, { migrationsFolder: temp });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
  await sql.unsafe(`
    insert into settings(key,value) values ('company','{"name":"Bron BV"}');
    insert into accounts(code,name,type) values ('1000','Bank','asset'),('8000','Omzet','revenue');
    insert into contacts(name) values ('Klant');
    insert into files(id,path,filename,mime,size,sha256)
      values ('10000000-0000-0000-0000-000000000001','files/oud.pdf','oud.pdf','application/pdf',7,repeat('0',64));
    insert into journal_entries(date,description,source_type) values ('2026-03-04','Rit','invoice');
    insert into journal_lines(entry_id,account_id,amount_cents) values (1,1,12100),(1,2,-12100);
    insert into vat_codes(code,name,direction,kind,rate_bp,rubriek) values ('V21','Hoog','sale','standard',2100,'1a');
    insert into vat_entries(entry_id,date,vat_code,rate_bp,base_cents,vat_cents,country)
      values (1,'2026-03-04','V21',2100,10000,2100,'NL');
    insert into invoices(contact_id,number,journal_entry_id,pdf_file_id,status,issue_date,subtotal_cents,vat_cents,total_cents)
      values (1,'2026-0001',1,'10000000-0000-0000-0000-000000000001','open','2026-03-04',10000,2100,12100);
    insert into bank_accounts(iban,name,balance_cents) values ('TEST','Bank',12100);
    insert into bank_transactions(bank_account_id,date,amount_cents) values (1,'2026-03-05',12100);
    insert into periods(year,quarter,status) values (2026,1,'filed');
    insert into number_sequences(key,next) values ('2026',2);
    insert into audit_log(table_name,row_id,action) values ('invoices','1','create');
  `);
}

async function snapshot(tables: string[]) {
  const rows: Record<string, unknown> = {};
  for (const table of tables) {
    const remove = table === "accounts" ? ["company_id", "group_code"] : table === "audit_log" ? ["company_id", "actor", "origin"] : ["company_id"];
    rows[table] = await sql`select to_jsonb(t)-${sql.array(remove)}::text[] as row from ${sql(table)} t order by 1`;
  }
  rows.rubrieken = await sql`select rubriek, sum(base_cents), sum(vat_cents) from vat_entries
    join vat_codes on vat_code=code group by rubriek order by rubriek`;
  return rows;
}

it("migreert alleen met een aangewezen bron, zonder verlies, restdata of dubbele records", async () => {
  const url = new URL(process.env.DATABASE_URL!);
  if (!url.pathname.endsWith("_test")) throw new Error("Alleen in een testdatabase uitvoeren.");
  await legacyDatabase();
  const tables = (await sql`select tablename from pg_tables where schemaname='public' order by tablename`)
    .map(t => String(t.tablename));
  const before = await snapshot(tables);
  const options = { migrationsFolder: "./drizzle" };
  await expect(migrate(control, options)).rejects.toThrow();
  expect(await snapshot(tables)).toEqual(before);
  expect((await sql`select to_regclass('companies') as name`)[0].name).toBeNull();

  const client = postgres(url.href, { max: 1, onnotice: () => {}, connection: { "freebird.legacy_code": "A" } });
  try {
    const db = drizzle(client);
    await migrate(db, options);
    await migrate(db, options);
    expect(await snapshot(tables)).toEqual(before);
    const companies = await sql`select id,code,name from companies`;
    expect([...companies]).toEqual([{ id: 1, code: "A", name: "Bron BV" }]);
    const scoped = tables.filter(table => table !== "vat_codes");
    const policies = await sql`select tablename from pg_policies where schemaname='public' and policyname='company_only' order by tablename`;
    expect(policies.map(p => p.tablename)).toEqual([...scoped, "month_closures"].sort());
    for (const table of scoped)
      expect(await sql`select 1 from ${sql(table)} where company_id is distinct from 1`).toHaveLength(0);
    expect(await sql`select 1 from pg_constraint where contype='f' and not convalidated`).toHaveLength(0);
    expect((await sql`select actor,origin from audit_log`)[0]).toMatchObject({ actor: "historisch", origin: "migratie" });
  } finally {
    await client.end();
  }
}, 30000);
