import { SaxesParser } from "saxes";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { bankAccounts, bankTransactions } from "@/db/schema";
import { normalizeIban } from "./eu";
import { getSetting } from "./settings";
import { audit } from "./audit";

type Element = { name: string; value: string; currency?: string; children: Element[] };
const many = (e: Element, name: string) => e.children.filter(c => c.name === name);
function field(e: Element, ...path: string[]): string {
  let node = e;
  for (const name of path) {
    const next = many(node, name);
    if (!next.length) return "";
    if (next.length !== 1) throw new Error("Meerdere waarden voor " + name);
    node = next[0];
  }
  return node.value.trim();
}

function cents(e: Element) {
  const value = field(e, "Amt");
  const sign = field(e, "CdtDbtInd");
  if (many(e, "Amt")[0]?.currency !== "EUR" || !/^\d{1,12}(\.\d{1,2})?$/.test(value) || !["CRDT","DBIT"].includes(sign))
    throw new Error("Verwacht een eurobedrag met een geldige debet- of creditindicatie.");
  const [whole, fraction = ""] = value.split(".");
  return (Number(whole) * 100 + Number(fraction.padEnd(2, "0"))) * (sign === "DBIT" ? -1 : 1);
}

// Eén EUR-afschrift met geboekte enkelvoudige mutaties en een stabiele referentie per mutatie.
export function parseCamt(xml: string) {
  if (!xml || Buffer.byteLength(xml) > 5_000_000) throw new Error("Selecteer één XML-bestand van maximaal 5 MB.");
  const root: Element = { name: "", value: "", children: [] };
  const stack = [root];
  let size = 0;
  const parser = new SaxesParser({ xmlns: true });
  parser.on("doctype", () => { throw new Error("Documenttypen zijn niet toegestaan."); });
  parser.on("opentag", tag => {
    if (++size > 100000 || stack.length > 40 || !/^urn:iso:std:iso:20022:tech:xsd:camt\.053\.001\.\d{2}$/.test(tag.uri))
      throw new Error("Ongeldig of te groot CAMT.053-afschrift.");
    const node: Element = { name: tag.local, currency: tag.attributes.Ccy?.value, value: "", children: [] };
    stack.at(-1)!.children.push(node);
    stack.push(node);
  });
  const add = (value: string) => { stack.at(-1)!.value += value; };
  parser.on("text", add);
  parser.on("cdata", add);
  parser.on("closetag", () => { stack.pop(); });
  parser.write(xml).close();
  const statements = many(root, "Document").flatMap(d => many(d, "BkToCstmrStmt")).flatMap(d => many(d,"Stmt"));
  if (statements.length !== 1) throw new Error("Gebruik één CAMT.053-afschrift voor één rekening.");
  const stmt = statements[0];
  const iban = normalizeIban(field(stmt, "Acct","Id","IBAN"));
  const statement = field(stmt, "Id");
  if (!statement || !/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) throw new Error("IBAN of afschriftnummer ontbreekt.");
  function balance(code: string) {
    const rows = many(stmt, "Bal").filter(b => field(b, "Tp","CdOrPrtry","Cd") === code);
    if (rows.length !== 1) throw new Error("Verwacht één begin- en eindsaldo.");
    return cents(rows[0]);
  }
  const start = balance("OPBD"), end = balance("CLBD");
  const references = new Set<string>();
  const entries = many(stmt, "Ntry").map(n => {
    const status = field(n, "Sts", "Cd") || field(n, "Sts");
    const detail = many(n, "NtryDtls").flatMap(d => many(d, "TxDtls"));
    if (status !== "BOOK" || detail.length > 1) throw new Error("Alleen geboekte, enkelvoudige mutaties worden ondersteund.");
    const d = detail[0] ?? n;
    const ref = field(n, "AcctSvcrRef") || field(d, "Refs", "AcctSvcrRef");
    if (!ref || ref === "NOTPROVIDED" || ref.length > 140 || references.has(ref))
      throw new Error("Ontbrekende of dubbele bankreferentie.");
    references.add(ref);
    const date = z.iso.date().parse(field(n,"BookgDt","Dt") || field(n,"BookgDt","DtTm").slice(0,10));
    const amountCents = cents(n);
    const party = amountCents < 0 ? "Cdtr" : "Dbtr";
    return { ref, date, amountCents, description: field(d,"RmtInf","Ustrd") || field(n,"AddtlNtryInf") || ref,
      counterpartyName: field(d,"RltdPties",party,"Nm") || field(d,"RltdPties",party,"Pty","Nm") || null,
      counterpartyIban: normalizeIban(field(d,"RltdPties",party+"Acct","Id","IBAN")) || null };
  });
  if (entries.reduce((sum, e) => sum + BigInt(e.amountCents), BigInt(start)) !== BigInt(end))
    throw new Error("Het beginsaldo plus de mutaties sluit niet aan op het eindsaldo.");
  return { iban, statement, start, end, entries };
}

export async function importCamt(xml: string) {
  const data = parseCamt(xml);
  return db.transaction(async tx => {
    const company = await getSetting("company", tx);
    if (normalizeIban(company.iban) !== data.iban) throw new Error("IBAN hoort niet bij deze administratie.");
    await tx.execute(sql`select pg_advisory_xact_lock(72004, current_setting('freebird.company_id')::int)`);
    const accounts = await tx.select().from(bankAccounts).where(eq(bankAccounts.iban,data.iban));
    if (accounts.length > 1 || accounts.some(a => a.bunqAccountId != null || !a.active))
      throw new Error("Geen handmatige import op een gekoppelde, dubbele of inactieve rekening.");
    const account = accounts[0] ?? (await tx.insert(bankAccounts).values({ iban: data.iban, name: "Bankafschrift" }).returning())[0];
    const general = await getSetting("general", tx);
    let inserted = 0;
    for (const { ref, ...e } of data.entries) {
      if (general.openingDate && e.date < general.openingDate) throw new Error("De mutatie valt vóór de openingsdatum.");
      const [old] = await tx.select().from(bankTransactions).where(and(eq(bankTransactions.bankAccountId, account.id),
        sql`${bankTransactions.raw}->>'camtReference' = ${ref}`));
      if (old) {
        if (old.amountCents !== e.amountCents || old.date !== e.date || old.counterpartyIban !== e.counterpartyIban ||
          old.description !== e.description || old.counterpartyName !== e.counterpartyName)
          throw new Error("Een bekende bankreferentie heeft afwijkende gegevens.");
        continue;
      }
      await tx.insert(bankTransactions).values({ ...e, bankAccountId: account.id, type: "CAMT.053",
        raw: { camtReference: ref, statement: data.statement } });
      inserted++;
    }
    const result = { inserted, skipped: data.entries.length - inserted };
    if (inserted) await audit("bank_accounts", account.id, "camt-import", null,
      { ...result, statement: data.statement, start: data.start, end: data.end }, tx);
    return result;
  });
}
