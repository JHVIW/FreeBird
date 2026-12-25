import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import { controlSql as sql } from "@/db/control";
import { quarterOf } from "@/lib/dates";
import { finalizeInvoice, saveDraft } from "@/lib/invoices";
import { postEntry } from "@/lib/ledger";
import { vatOf } from "@/lib/money";
import { vatReturn } from "@/lib/reports";
import { makeContact, resetDb } from "./db";
import data from "./fixtures/fase-0.json";
import template from "../docs/fase-0/aansluitstaat.json";

afterAll(async () => { await sql.end(); });

describe("FB-02 referentiecijfers in centen", () => {
  it("maand: drie interne fees sluiten per tegenpartij aan", () => {
    const { fees, expectedReceivableCents } = data.month;
    expect(fees.map(f => f.buyer)).toEqual(template.entities.slice(1).map(e => e.id));
    expect(fees.every(f => f.seller === "H")).toBe(true);
    expect(fees.reduce((s, f) => s + f.amountCents, 0)).toBe(expectedReceivableCents);
    for (const e of data.year.accounts) {
      const net = fees.reduce((s, f) => s + (e.entity === f.seller ? f.amountCents : 0)
        - (e.entity === f.buyer ? f.amountCents : 0), 0);
      expect(12 * net).toBe(e.feesNetCents);
    }
  });

  it("kwartaal: vier losse aangiftes verschillen door afronding van de gezamenlijke proef", async () => {
    const { date, external, expected } = data.quarter;
    const { year, quarter } = quarterOf(date);
    // FreeBird kent nog maar één administratie. Speel elke BV afzonderlijk af.
    let separatePayableCents = 0;
    for (const e of template.entities) {
      await resetDb();
      const rows = external.filter(row => row.entity === e.id);
      expect(rows).toHaveLength(1);
      const { code, baseCents, vatCents } = rows[0];
      const sale = code === "V21";
      expect(code === "I21" || sale).toBe(true);
      expect(vatOf(baseCents, 2100)).toBe(vatCents);
      await db.transaction(tx => postEntry(tx, {
        date, description: "Referentie " + e.id, sourceType: "memorial",
        lines: [
          { accountCode: sale ? "8000" : "4800", amountCents: sale ? -baseCents : baseCents },
          { accountCode: sale ? "1500" : "1530", amountCents: sale ? -vatCents : vatCents },
          { accountCode: "1000", amountCents: (sale ? 1 : -1) * (baseCents + vatCents) },
        ],
        vat: [{ vatCode: code, rateBp: 2100, baseCents, vatCents, country: "NL" }],
      }));
      const report = await vatReturn(year, quarter);
      expect(report.payableExactCents).toBe(sale ? vatCents : -vatCents);
      separatePayableCents += report.payableRounded * 100;
    }
    expect(separatePayableCents).toBe(expected.separatePayableCents);
    const sales = external.filter(r => r.code === "V21");
    const purchases = external.filter(r => r.code === "I21");
    const due = sales.reduce((s, r) => s + r.vatCents, 0);
    const input = purchases.reduce((s, r) => s + r.vatCents, 0);
    expect(sales.reduce((s, r) => s + r.baseCents, 0)).toBe(expected.base1aCents);
    expect([due, input, due - input]).toEqual([expected.vat1aCents, expected.vat5bCents, expected.exactCents]);
    expect(100 * (Math.floor(due / 100) - Math.ceil(input / 100))).toBe(expected.groupPayableCents);
  }, 60_000);

  it("houdt vooraf vastgestelde verkoopbedragen voor diner en wijn apart in 1b en 1a", async () => {
    await resetDb();
    const buyer = await makeContact({ name: "Proefgast", kind: "consumer", country: "NL" });
    // Losse verkoopproef. Deze bedragen zijn niet afgeleid uit de betaalde inkoop-btw.
    const invoice = await saveDraft({
      issueDate: "2026-03-31", contactId: buyer.id, lines: [
        { description: "Diner", quantity: 1, unitPriceCents: 7000, vatCode: "V9", accountCode: "8000" },
        { description: "Wijn", quantity: 1, unitPriceCents: 3000, vatCode: "V21", accountCode: "8000" },
      ],
    });
    await finalizeInvoice(invoice);
    const report = await vatReturn(2026, 1);
    expect(report.rubrieken.find(r => r.code === "1b")).toMatchObject({ baseCents: 7000, vatCents: 630 });
    expect(report.rubrieken.find(r => r.code === "1a")).toMatchObject({ baseCents: 3000, vatCents: 630 });
    expect(report.payableExactCents).toBe(1260);
  }, 60_000); // Inclusief het opbouwen van alle tabellen en periodecontroles, zoals de kwartaalproef.

  it("jaar: de fees vallen weg en de bijtelling telt één keer mee", () => {
    const { accounts, addBackCents, expected } = data.year;
    expect(accounts.map(a => a.entity)).toEqual(template.entities.map(e => e.id));
    for (const a of accounts) expect(a.salesCents - a.costsCents + a.feesNetCents).toBe(a.resultCents);
    expect(accounts.reduce((s, a) => s + a.feesNetCents, 0)).toBe(0);
    expect(accounts.reduce((s, a) => s + a.salesCents, 0)).toBe(expected.externalSalesCents);
    const result = accounts.reduce((s, a) => s + a.resultCents, 0);
    expect(result).toBe(expected.resultCents);
    expect(result + addBackCents).toBe(expected.beforeLossesCents);
  });
});
