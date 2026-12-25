import { readFileSync } from "node:fs";
import { beforeAll, afterAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { controlSql as admin } from "@/db/control";
import { assets, bankTransactions, invoices, receipts, vatEntries } from "@/db/schema";
import { resetDb, makeContact } from "./db";
import { postEntry } from "@/lib/ledger";
import { saveDraft, finalizeInvoice } from "@/lib/invoices";
import { accountBalance, accountBalances, icpReport, vatReturn } from "@/lib/reports";
import { bookReceipt } from "@/lib/receipts";
import { bookToInvoice, bookDirect, runMatching } from "@/lib/bank";
import { importCamt, parseCamt } from "@/lib/camt";
import { parseEur, splitGross } from "@/lib/money";
import { accountsFor } from "@/lib/chart";
import { TAX_ACCOUNTS, suggest } from "@/lib/matching";
import { checkTrialBalance } from "../scripts/phase4/controls";
import { inspectXaf } from "../scripts/phase4/xaf";

const read=(file:string)=>readFileSync("tests/fixtures/nl-q1-2026/"+file,"utf8").trim();
const rows=(file:string)=>read(file).split(/\r?\n/).slice(1).map(r=>r.split(";"));
const date="2026-03-31";
const ids:Record<string,number>={};
const doc:Record<string,number>={};
const entries=rows("boekingen.csv").map(([date,journal,nr,description,original,code,name,value,vat])=>
  ({date,journal,nr,description,original,code,name,amount:parseEur(value)!,vat}));
const camt=read("afschrift.xml");

beforeAll(async()=>{
  await resetDb();
  for(const [name,type,country,vat,verified] of rows("relaties.csv")) {
    const supplier=type==="leverancier";
    ids[name]=(await makeContact({name,isCustomer:!supplier,isSupplier:supplier,country,kind:type==="consument"?"consumer":"business",
      vatNumber:vat||null,viesValid:verified==="ja"?true:null})).id;
  }
  const opening=entries.filter(e=>e.journal==="MEM");
  await postEntry(db,{date:opening[0].date,description:"Beginbalans",sourceType:"opening",sourceId:"MEM001",
    lines:opening.map(e=>({accountCode:e.code,amountCents:e.amount}))});
  for(const e of entries.filter(e=>e.journal==="VER")) {
    const id=await saveDraft({contactId:ids[e.name],issueDate:e.date,reference:e.nr,creditOf:e.amount<0?doc.VF202601:null,
      lines:[{description:e.description,quantity:1,unitPriceCents:splitGross(e.amount,e.vat==="V21"?2100:0).base,
        vatCode:e.vat,accountCode:e.code}]});
    await finalizeInvoice(id);
    doc[e.nr]=id;
  }
  for(const e of entries.filter(e=>e.journal==="INK")) {
    const [r]=await db.insert(receipts).values({source:"upload",status:"new"}).returning();
    await bookReceipt(r.id,{date:e.date,supplierContactId:ids[e.name],invoiceNumber:e.nr,accountCode:e.code,description:e.description,
      vatCode:e.vat,totalCents:e.amount,asset:e.code==="0200"?{months:60,residualCents:0}:null});
  }
},120000);
afterAll(async()=>{ await admin.end(); });

it("leest zes relaties en negen bronregels met expliciete vertaling van botsende rekeningen",async()=>{
  expect(Object.keys(ids)).toHaveLength(6);
  expect(entries).toHaveLength(9);
  expect(entries.find(e=>e.original==="1100")?.code).toBe("1000");
  expect(entries.find(e=>e.original==="4400")?.code).toBe("4510");
  for (const e of entries) expect(accountsFor(false).some(a=>a.code===e.code)).toBe(true);
  expect(accountsFor(true).some(a=>a.code==="0900")).toBe(false);
  expect(accountsFor(true).some(a=>a.code==="0800")).toBe(true);
  expect((await db.select().from(assets))[0].costCents).toBe(150000);
  expect(await accountBalance("4720",date)).toBe(5450);
  expect((await db.select().from(vatEntries).where(eq(vatEntries.vatCode,"I9_ND")))[0]).toMatchObject({baseCents:5000,vatCents:450});
});
it("sluit 1a, 3b, 4a, 5b en de teruggaaf tot op de cent aan",async()=>{
  const result=await vatReturn(2026,1);
  const line=(code:string)=>result.rubrieken.find(r=>r.code===code);
  expect(line("1a")).toMatchObject({baseCents:80000,vatCents:16800});
  expect(line("3b")?.baseCents).toBe(250000);
  expect(line("4a")).toMatchObject({baseCents:10000,vatCents:2100});
  expect(line("5b")?.vatCents).toBe(35700);
  expect(result.payableExactCents).toBe(-16800);
  expect(result.payableRounded).toBe(-168);
  expect((await icpReport(2026,1)).lines).toMatchObject([{code:"ICP_G",country:"DE",base:250000,viesValid:true}]);
  expect(await accountBalance("1530",date)).toBe(35700);
  expect(await accountBalance("1520",date)).toBe(-2100);
});
it("vergelijkt de referenties en saldi van CAMT.053 en de zelfstandige MT940-proef",()=>{
  const data=parseCamt(camt), mt=read("afschrift.mt940");
  expect(mt).toContain(":25:"+data.iban);
  const balance=(tag:string)=>parseEur(mt.split(":"+tag+":")[1].split("EUR")[1].split(/\r?\n/)[0]);
  expect(balance("60F")).toBe(data.start);
  expect(balance("62F")).toBe(data.end);
  const lines=Array.from(mt.matchAll(/:61:\d{10}([DC])([\d,]+)N\w+\/\/([^\r\n]+)/g),m=>
    [m[3],parseEur(m[2])!*(m[1]==="D"?-1:1)]);
  expect(lines).toEqual(data.entries.map(e=>[e.ref,e.amountCents]));
});
it("verrekent de credit, houdt 1500 euro bij klant B open en zet de incasso op vraagposten",async()=>{
  expect(await importCamt(camt)).toEqual({inserted:3,skipped:0});
  expect(await importCamt(camt)).toEqual({inserted:0,skipped:3});
  expect((await runMatching()).applied).toBe(1);
  const txs=await db.select().from(bankTransactions).orderBy(bankTransactions.id);
  expect(txs[0].status).toBe("booked");
  expect(txs[1].status).toBe("open");
  expect(txs[2].status).toBe("open");
  await bookToInvoice(txs[1].id,doc.VF202602);
  await bookDirect(txs[2].id,{accountCode:"1900",vatCode:"NONE"});
  const open=await db.select().from(invoices).where(eq(invoices.status,"open"));
  expect(open).toHaveLength(1);
  expect(open[0].contactId).toBe(ids["Klant B"]);
  expect(open[0].totalCents-open[0].paidCents).toBe(150000);
  expect(await accountBalance("1100",date)).toBe(150000);
  expect(await accountBalance("1900",date)).toBe(1500);
  expect(await accountBalance("1000",date)).toBe(2695300);
  const ledger=new Map((await accountBalances(null,date)).map(a=>[a.code,a.cents]));
  const register=await db.select().from(assets);
  const check=()=>checkTrialBalance({ledger,statementEnd:parseCamt(camt).end,assets:register,
    openSales:open,deductibleVat:2100+2100+31500});
  expect(check().issues).toEqual(["vraagposten"]);
  expect(check().missing).toHaveLength(28);
  ledger.set("1530",35700+450);
  ledger.set("1000",2695299);
  expect(check().issues).toEqual(["onterechteVoorbelasting","vraagposten","bankVerschil"]);
  expect((await vatReturn(2026,1)).payableRounded).toBe(-168);
});
it("vergelijkt de veertien XAF-saldi met de geboekte proefbalans",async()=>{
  async function* source(){yield read("proefbalans.xaf");}
  const expected=new Map<string,bigint>();
  const result=await inspectXaf(source(),(code,cents)=>expected.set(code,(expected.get(code)??0n)+cents));
  expect(result).toMatchObject({version:"3.2",accounts:14,count:28,journalCount:4,transactions:11,valid:true});
  const ledger=await accountBalances(null,date);
  expect(new Map(ledger.map(a=>[a.code,BigInt(a.cents)]))).toEqual(expected);
});
it("opent bij een latere stornering alleen het netto geïncasseerde bedrag opnieuw",async()=>{
  const [payment]=await db.select().from(bankTransactions).where(eq(bankTransactions.amountCents,96800));
  const [back]=await db.insert(bankTransactions).values({bankAccountId:payment.bankAccountId,date:"2026-04-02",
    amountCents:-96800,description:"Stornering 2026-0001"}).returning();
  await bookToInvoice(back.id,doc.VF202601);
  const [invoice]=await db.select().from(invoices).where(eq(invoices.id,doc.VF202601));
  expect(invoice.status).toBe("open");
  expect(invoice.totalCents-invoice.paidCents).toBe(96800);
  expect(await accountBalance("1100",date)).toBe(150000);
  expect((await vatReturn(2026,1)).payableRounded).toBe(-168);
});
it("herkent beide bankrekeningen van de Belastingdienst zonder automatisch te boeken",()=>{
  for (const iban of TAX_ACCOUNTS) {
    const result=suggest({id:1,amountCents:-100,date:"2026-05-01",description:"BTW",counterpartyIban:iban,counterpartyName:null},
      {invoices:[],rules:[],contacts:[],receipts:[]});
    expect(result[0]).toMatchObject({kind:"vat_payment",auto:false});
  }
});
