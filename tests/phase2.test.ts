import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, sql } from "@/db";
import { controlSql as admin } from "@/db/control";
import { inScope, type Permission, type UserScope } from "@/db/scope";
import { accounts, assets, bankAccounts, bankTransactions, invoices, monthClosures,
  periods, receipts, recurringInvoices } from "@/db/schema";
import { markReceiptPrivate, bookToInvoice } from "@/lib/bank";
import { closeMonth, monthOverview } from "@/lib/month";
import { postEntry } from "@/lib/ledger";
import { saveDraft, finalizeInvoice, createCreditNote, getInvoice } from "@/lib/invoices";
import { defaultEmail, processRecurring, processReminders, sendInvoice } from "@/lib/invoice-delivery";
import { getSetting, setSetting } from "@/lib/settings";
import { bookReceipt, pdfText, ingestReceipt, parseReceipt } from "@/lib/receipts";
import { readStoredFile } from "@/lib/storage";
import { runDepreciation, balanceSheet, accountBalance } from "@/lib/reports";
import { handleCallback } from "@/lib/bunq/sync";
import { forEachCompany } from "@/worker/companies";
import { aiConfigured, aiJson } from "@/lib/ai";
import { localProvider } from "@/lib/model-provider";
import { importCamt, parseCamt } from "@/lib/camt";
import { makeContact, resetDb } from "./db";
import { configure } from "../scripts/phase1/configure";
import example from "../docs/fase-0/aansluitstaat.json";
import rights from "../docs/fase-1/rechten.voorbeeld.json";
import reference from "./fixtures/fase-0.json";

const { send, payment } = vi.hoisted(() => ({
  send: vi.fn(async (_msg: { to: string; sender?: { address: string }; attachments: { content: Buffer }[] }) => ({ messageId: "test" })),
  payment: vi.fn(async () => ({ id: 11, created: "2026-02-05 12:00:00", amount: { value: "121.00", currency: "EUR" }, description: "2026-0001" })),
}));
vi.mock("@/lib/mail", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/mail")>(), sendMail: send }));
vi.mock("@/lib/bunq/client", () => ({ getPayment: payment, listAccounts: async () => [] }));

const ids = new Map<string, number>();
const customers = new Map<string, number>();
const scope = (code: string, permission: Permission = "book"): UserScope =>
  ({ origin: "web", companyId: ids.get(code)!, userId: 1, version: 2, permission });
const names = ["H","A","B","C"];
const iban = (code: string) => "NL59TEST000000000" + names.indexOf(code);
const lines = [{ description: "Diner", quantity: 1, unitPriceCents: 10000, vatCode: "V21", accountCode: "8000" }];
async function issue(code: string) {
  const id = await saveDraft({ contactId: customers.get(code)!, issueDate: "2026-02-01", lines });
  const result = await finalizeInvoice(id);
  return { id, ...result };
}
const invoice = new Map<string, number>();

beforeAll(async () => {
  await resetDb();
  await admin`update companies set code='H' where id=1`;
  await admin`insert into users(login,password_hash) values ('beheerder','test')`;
  await configure(example, rights);
  for (const row of await admin`select id,code from companies`) ids.set(row.code, row.id);
  for (const code of names) await inScope(scope(code, "manage"), async () => {
    await setSetting("company", { name: "Tram " + code, address: "Plein 1", postcode: "1000 AA", city: "Amsterdam", kvk: "12345678",
      vatNumber: "NL00000000" + names.indexOf(code) + "B01", iban: iban(code), email: code + "@tram.test" });
    await setSetting("general", { openingDate: "2025-01-01" });
    await setSetting("invoice", { attachUbl: true, reminderDays: [7] });
    await setSetting("mail", { fromName: "Tram " + code, fromAddress: code + "@tram.test" });
    const contact = await makeContact({ name: "Relatie " + code, invoiceEmail: "klant" + code + "@example.test" });
    customers.set(code, contact.id);
  });
}, 60000);
afterAll(async () => { await admin.end(); });

it("boekt een DGA-voorschot in een BV als schuld en bewaart de oude rekeningen van de bron", async () => {
  await inScope(scope("A"), async () => {
    const [record] = await db.insert(receipts).values({ source: "upload", status: "parsed" }).returning();
    await bookReceipt(record.id, { date: "2026-01-05", supplierName: "Leverancier", accountCode: "7000", vatCode: "I21", totalCents: 12100 });
    const mapDga = (groupCode: string) => inScope(scope("A","manage"), async () => {
      await db.update(accounts).set({ groupCode }).where(eq(accounts.code,"1620"));
    });
    await mapDga("ANDERS");
    await expect(markReceiptPrivate(record.id,"2026-01-05")).rejects.toThrow("groepscode 1620");
    expect(await accountBalance("1600","2026-01-31")).toBe(-12100);
    await mapDga("1620");
    expect(await markReceiptPrivate(record.id, "2026-01-05")).toBe(true);
    expect(await accountBalance("1620","2026-01-31")).toBe(-12100);
    expect(await accountBalance("1600","2026-01-31")).toBe(0);
    expect(await db.select().from(accounts).where(eq(accounts.code,"0910"))).toHaveLength(0);
    await expect(markReceiptPrivate(record.id,"2026-01-05")).rejects.toThrow("Niets openstaand");
  });
  await inScope(scope("H"), async () => {
    expect(await db.select().from(accounts).where(eq(accounts.code,"0910"))).toHaveLength(1);
    expect(await accountBalance("1620","2026-01-31")).toBe(0);
  });
});

it("sluit vier proefbalansen afzonderlijk, inclusief dubbele opdracht en een boeking vanuit de worker", async () => {
  for (const code of names) {
    await inScope(scope(code), async () => {
      const bs = await balanceSheet("2026-01-31");
      expect(bs.check).toBe(0);
      if (code === "B") await db.transaction(tx => postEntry(tx, { date: "2026-01-09", sourceType: "opening", description:"Bank",
        lines: [{ accountCode: "1000", amountCents: 50000 }, { accountCode:"0800", amountCents:-50000 }] }));
      await expect(closeMonth("2026-01")).rejects.toThrow();
    });
    const [first, second] = await Promise.all([1,2].map(() => inScope(scope(code,"close"), () => closeMonth("2026-01"))));
    expect(first).toEqual(second);
    expect(first.difference).toBe(0);
    expect(first.bank).toBe(code === "B" ? 50000 : 0);
    expect(first.result).toBe(code === "A" ? -10000 : 0);
    await inScope(scope(code,"read"), async () => {
      expect((await monthOverview("2026-01")).report).toEqual(first);
      expect(await db.select().from(monthClosures)).toHaveLength(1);
      expect(await db.select().from(periods)).toHaveLength(0);
    });
  }
  await inScope({companyId: ids.get("A")!, origin:"worker"}, async () => {
    await expect(sql`insert into journal_entries(date,description,source_type) values ('2026-01-15','Te laat','bank')`)
      .rejects.toThrow(/intern afgesloten/);
  });
}, 120000);

it("reproduceert de referentiemaand van fase 0 in vier gescheiden grootboeken", async () => {
  const { date, fees, expectedReceivableCents } = reference.month;
  // Losse proefboekingen uit het referentiebestand. De koppeling van de twee zijden volgt in fase 3.
  for (const { seller, buyer, amountCents } of fees) {
    for (const [code, debit, credit] of [[seller, "1200", "8500"], [buyer, "4400", "1610"]]) {
      await inScope(scope(code), () => db.transaction(tx => postEntry(tx, {
        date, description: "Referentie " + buyer, sourceType: "memorial",
        lines: [{ accountCode: debit, amountCents }, { accountCode: credit, amountCents: -amountCents }],
      })));
    }
  }
  for (const code of names) await inScope(scope(code, "read"), async () => {
    const { report } = await monthOverview(date.slice(0,7));
    const seller = code === "H";
    const expected = seller ? expectedReceivableCents : -fees.find(f => f.buyer === code)!.amountCents;
    expect(report.result).toBe(expected);
    expect(report.rows.find(r => r.code === (seller ? "1200" : "1610"))?.cents).toBe(expected);
    expect(report.difference).toBe(0);
  });
}, 60000);

it("geeft gelijktijdige facturen aparte nummers per BV, jaar en serie", async () => {
  for (const code of ["A","B"]) {
    const result = await inScope(scope(code), () => issue(code));
    invoice.set(code,result.id);
    expect(result.number).toBe("2026-0001");
  }
  await inScope(scope("A"), async () => {
    const next = await Promise.all([issue("A"), issue("A")]);
    expect(next.map(n => n.number).sort()).toEqual(["2026-0002","2026-0003"]);
    await setSetting("invoice", { series:"TRAM" });
    expect((await issue("A")).number).toBe("TRAM-2026-0001");
    await setSetting("invoice", { series:"" });
    expect((await issue("A")).number).toBe("2026-0004");
  });
});

it("behoudt de juiste afzender in PDF, UBL, e-mail en herinnering en verwerkt een creditnota", async () => {
  for (const code of ["A","B"]) await inScope(scope(code), async () => {
    const id = invoice.get(code)!;
    await setSetting("company",{ name:"Later gewijzigd" });
    await setSetting("mail",{ fromAddress:"nieuw@example.test" });
    await sendInvoice(id, await defaultEmail(id));
    const message = send.mock.calls.at(-1)![0];
    expect(message.sender?.address).toBe(code + "@tram.test");
    expect(message.to).toBe("klant" + code + "@example.test");
    const xml = message.attachments[1].content.toString();
    expect(xml).toContain(iban(code));
    expect(xml).toContain("Tram " + code);
    expect(xml).toContain("NL00000000" + names.indexOf(code) + "B01");
    const pdf = await pdfText(message.attachments[0].content);
    expect(pdf).toContain("Tram " + code);
    expect(pdf.replace(/\s/g,"")).toContain(iban(code));
    expect((await processReminders("2026-04-15")).sent).toBe(1);
    expect(send.mock.calls.at(-1)![0].sender?.address).toBe(code + "@tram.test");
    expect((await processReminders("2026-04-15")).sent).toBe(0);
  });
  await inScope(scope("B"), async () => {
    const id = await createCreditNote(invoice.get("B")!);
    await finalizeInvoice(id);
    expect((await getInvoice(id))?.inv.totalCents).toBe(-12100);
  });
}, 60000);

it("houdt bunq-herhalingen en gelijk genummerde facturen binnen de juiste administratie", async () => {
  await inScope(scope("A"), async () => {
    await db.insert(bankAccounts).values({ iban: iban("A"), name: "Bank A", bunqAccountId: 7 });
    const body = { NotificationUrl: { category: "MUTATION", object: { Payment: { id:11, monetary_account_id:7 } } } };
    expect(await handleCallback(body)).toMatchObject({ inserted: 1 });
    expect(await handleCallback(body)).toMatchObject({ inserted: 0 });
    const rows = await db.select().from(bankTransactions);
    expect(rows).toHaveLength(1);
    await expect(bookToInvoice(rows[0].id, invoice.get("B")!)).rejects.toThrow();
  });
  await inScope(scope("B","read"), async () => {
    expect(await db.select().from(bankTransactions)).toHaveLength(0);
    expect(await getInvoice(invoice.get("A")!)).toBeNull();
  });
});

it("verwerkt terugkerende facturen en afschrijvingen slechts eenmaal", async () => {
  await inScope(scope("C"), async () => {
    await db.insert(recurringInvoices).values({ contactId: customers.get("C")!, nextDate: "2026-03-01", description: "Maandelijks", lines });
    const results = await Promise.all([processRecurring("2026-03-01"), processRecurring("2026-03-01")]);
    expect(results.reduce((n,r) => n + r.created, 0)).toBe(1);
    expect(await db.select().from(invoices)).toHaveLength(1);
    await db.insert(assets).values({ name:"Inventaris", purchaseDate:"2026-03-01",costCents:12000,residualCents:0,months:12 });
    expect((await runDepreciation("2026-03")).booked).toBe(1);
    expect((await runDepreciation("2026-03")).booked).toBe(0);
  });
  await inScope(scope("B","read"), async () => expect(await db.select().from(assets)).toHaveLength(0));
});

it("slaat een bezette administratie over en gaat na een fout verder", async () => {
  const visited: number[] = [], failed: number[] = [];
  await admin.begin(async tx => {
    await tx`select pg_advisory_xact_lock(72003,${ids.get("B")!}::int)`;
    await forEachCompany(async id => {
      if (id === ids.get("A")) throw new Error("Proefstoring");
      visited.push(id);
    }, id => { failed.push(id); });
  });
  expect(visited).toEqual([ids.get("H"),ids.get("C")]);
  expect(failed).toEqual([ids.get("A")]);
  const after: number[] = [];
  await forEachCompany(async id => {
    if (id === ids.get("C")) throw new Error("Storing C");
    after.push(id);
  }, () => {});
  expect(after).toEqual([ids.get("H"),ids.get("A"),ids.get("B")]);
});

function statement(code: string) {
  return `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt><Id>ST1</Id>
    <Acct><Id><IBAN>${iban(code)}</IBAN></Id></Acct>
    <Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">10</Amt><CdtDbtInd>CRDT</CdtDbtInd></Bal>
    <Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">12</Amt><CdtDbtInd>CRDT</CdtDbtInd></Bal>
    ${["REF1","REF2"].map(ref => `<Ntry><Amt Ccy="EUR">1.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts>
    <BookgDt><Dt>2026-02-11</Dt></BookgDt><AcctSvcrRef>${ref}</AcctSvcrRef></Ntry>`).join("")}
  </Stmt></BkToCstmrStmt></Document>`;
}

it("controleert IBAN, saldi en bankreferenties en weigert overlap met bunq", async () => {
  expect(() => parseCamt(statement("H").replace(">12<",">14<"))).toThrow(/saldo/);
  expect(() => parseCamt(statement("H").replace("REF2","REF1"))).toThrow(/bankreferentie/);
  await inScope(scope("H"), async () => {
    await expect(importCamt(statement("B"))).rejects.toThrow(/IBAN/);
    expect(await importCamt(statement("H"))).toEqual({ inserted:2, skipped:0 });
    expect(await importCamt(statement("H"))).toEqual({ inserted:0, skipped:2 });
    expect(await db.select().from(bankTransactions)).toHaveLength(2);
  });
  await inScope(scope("H","close"), async () => {
    await expect(closeMonth("2026-02")).rejects.toThrow(/bankmutaties/);
  });
  await inScope(scope("A"), async () => {
    await expect(importCamt(statement("A"))).rejects.toThrow(/gekoppelde/);
  });
});

it("bewaart dezelfde mail per BV één keer voor handmatige verwerking als herkenning uitstaat", async () => {
  const meta = { source: "mail", sourceKey: "leverancier#0" } as const;
  const receive = () => ingestReceipt(Buffer.from("proefbon"), "proef.png", "image/png", meta);
  const a = await inScope({companyId: ids.get("A")!, origin:"worker"}, async () => {
    const r = await receive();
    expect(r).toMatchObject({ status: "new", error: null });
    expect((await receive()).id).toBe(r.id);
    await expect(parseReceipt(r.id)).rejects.toThrow("uitgeschakeld");
    return r;
  });
  await inScope(scope("B"), async () => {
    const b = await receive();
    expect(b.status).toBe("new");
    expect(b.fileId).not.toBe(a.fileId);
    expect(await readStoredFile(a.fileId!)).toBeNull();
    expect((await readStoredFile(b.fileId!))?.buf.toString()).toBe("proefbon");
  });
});

it("houdt lokale modelvoorkeuren gescheiden zonder productieverbinding of cloudterugval", async () => {
  const config = { model:"test:small", vision:false };
  const transport = vi.fn(async (_req: unknown) => ({choices:[{message:{content:'{"ok":true}'}}]}));
  const provider = localProvider(ids.get("A")!, "http://127.0.0.1:11434", config, transport);
  expect(() => localProvider(1, "https://external.example", config, transport)).toThrow(/lokale/);
  expect(await provider.generate({system:"Test",user:"Proef"})).toEqual({ok:true});
  expect(transport.mock.calls[0][0]).toMatchObject({companyId:ids.get("A"),url:"http://127.0.0.1:11434/v1/chat/completions"});
  await expect(provider.generate({ system:"Test", user:"Proef", images:[{ mime:"image/png", data:Buffer.alloc(1) }] })).rejects.toThrow(/tekst/);
  await inScope(scope("A","manage"), async () => {
    await setSetting("general",{localModel:config});
    expect(await aiConfigured()).toBe(false);
    await expect(aiJson({system:"Test",user:"Proef"})).rejects.toThrow(/uitgeschakeld/);
  });
  await inScope(scope("B","read"), async () => {
    expect((await getSetting("general")).localModel).toBeUndefined();
  });
  expect(transport).toHaveBeenCalledTimes(1);
});
