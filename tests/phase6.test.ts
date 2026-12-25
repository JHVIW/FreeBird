import { afterAll, beforeAll, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { db } from "@/db";
import { controlSql as admin } from "@/db/control";
import { numberSequences, invoices, receipts, files } from "@/db/schema";
import { nextNumber } from "@/lib/invoices";
import { assertGroupReady, postPair } from "@/lib/intercompany";
import { accountBalance, runDepreciation } from "@/lib/reports";
import { readStoredFile } from "@/lib/storage";
import { reverseEntry } from "@/lib/ledger";
import { importOpening } from "../scripts/phase6/import";
import { validate, type Batch } from "../scripts/phase6/source";
import { as, mapping, sample, samplePdf, setupSample } from "../scripts/phase6/sample";
import { resetDb } from "./db";
import { compareSample, playYear, sampleYear } from "../scripts/phase6/periods";
import { inspectPeriods } from "../scripts/phase6/inspect";
import { advanceVat } from "@/lib/group-vat";
import { advanceYear } from "@/lib/group-year";
import { review } from "../scripts/phase6/compare";
import source from "../docs/fase-6/controle.voorbeeld.json";
import decision from "../docs/fase-6/besluit.voorbeeld.json";

let ids:Record<string,number>, dir:string;
const original=process.env.DATA_DIR;
beforeAll(async()=>{
  dir=await mkdtemp(path.join(tmpdir(),"freebird-opening-"));
  process.env.DATA_DIR=dir;
  await resetDb();
  ids=await setupSample();
},120000);
afterAll(async()=>{
  await admin.end();
  process.env.DATA_DIR=original;
  if(dir) await rm(dir,{recursive:true});
});

const corruptions:[string,(b:Batch)=>void][]=[
  ["koppeltabel",b=>{b.companies[0].sourceId="andere-bron";}],
  ["bronadministratie",b=>{b.companies[0].sourceId=b.companies[1].sourceId;}],
  ["balanstotaal",b=>{b.companies[0].balances[0].cents++;}],
  ["debiteuren",b=>{b.companies[0].items[0].paid++;}],
  ["crediteuren",b=>{b.companies[0].items[1].paid--; }],
  ["bank",b=>{b.companies[0].banks[0].cents--; }],
  ["btw",b=>{b.companies[0].controls.vat=0;}],
  ["afschrijvingen",b=>{b.companies[1].assets[0].history.pop();}],
  ["tegenpartij",b=>{b.companies[3].current[0].cents++;}],
  ["nummerstand",b=>{b.companies[3].next++;}],
  ["grootboek",b=>{b.companies[0].balances.push(b.companies[0].balances[0]);}],
  ["open post",b=>{b.companies[0].items.push(b.companies[0].items[0]);}],
  ["balansrekening",b=>{b.companies[0].balances[0].account="8000";}],
];
it.each(corruptions)("weigert afwijking in %s",(name,change)=>{
  const copy=structuredClone(sample);
  change(copy);
  expect(()=>validate(copy,mapping)).toThrow(name);
});
it("weigert ongeldige paden en onvolledige bronnen",()=>{
  const copy=structuredClone(sample);
  copy.companies[0].items[0].pdf="../document";
  expect(()=>validate(copy,mapping)).toThrow();
  expect(()=>validate({...sample,companies:sample.companies.slice(1)},mapping)).toThrow();
});

it("draait ook de eerste drie BV's terug bij een beschadigd bestand van C",async()=>{
  const file=path.join(dir,"companies",String(ids.C),"files","opening",sample.companies[3].items[1].pdf+".pdf");
  await writeFile(file,"gewijzigd");
  await expect(importOpening(sample,mapping)).rejects.toThrow("Bestandscontrole");
  expect(await admin`select * from opening_imports`).toHaveLength(0);
  expect(await admin`select * from journal_entries`).toHaveLength(0);
  expect(await admin`select * from contacts`).toHaveLength(0);
  await writeFile(file,samplePdf("C purchase"));
});

it("verwerkt gelijktijdige imports eenmaal en sluit alle rekeningen en nummers aan",async()=>{
  const results=await Promise.all([importOpening(sample,mapping),importOpening(sample,mapping)]);
  expect(results.map(r=>r.status).sort()).toEqual(["imported","skipped"]);
  expect(await admin`select * from opening_imports`).toHaveLength(4);
  expect(await admin`select * from audit_log where table_name='opening_imports'`).toHaveLength(4);
  expect(await admin`select * from journal_entries`).toHaveLength(10);
  expect(await admin`select * from vat_entries`).toHaveLength(0);
  expect(await as(ids.H,()=>assertGroupReady("2026-01"),"close")).toHaveLength(3);
  for(const c of sample.companies) await as(ids[c.code],async()=>{
    for(const b of c.balances) expect(await accountBalance(b.account,sample.date)).toBe(b.cents);
    expect(await accountBalance("1998",sample.date)).toBe(0);
    expect(await db.select().from(invoices)).toHaveLength(1);
    expect(await db.select().from(receipts)).toHaveLength(1);
    expect(await db.select().from(numberSequences)).toHaveLength(1);
    expect(await db.transaction(tx=>nextNumber(tx,2026))).toBe(c.controls.nextInvoice);
  },"book");
  const changed=structuredClone(sample);
  changed.companies[3].items[1].name="Aangepast";
  await expect(importOpening(changed,mapping)).rejects.toThrow("Afwijkende");
});

it("beschermt bronstukken, openingsposten en paren tegen eenzijdig wijzigen",async()=>{
  const [doc]=await as(ids.A,async()=>await db.select().from(files).orderBy(files.createdAt));
  expect(await as(ids.B,()=>readStoredFile(doc.id))).toBeNull();
  expect((await as(ids.A,()=>readStoredFile(doc.id)))?.sha256).toBe(doc.sha256);
  const [pair]=await admin`select id from intercompany_transactions where seller_id=${ids.H}`;
  await expect(as(ids.H,()=>postPair({kind:"reversal",reversalOf:pair.id,date:sample.date,reason:"Test"}),"book")).rejects.toThrow();
  const [e]=await admin`select id from journal_entries where company_id=${ids.A} and source_type='migration_opening'`;
  await expect(as(ids.A,()=>reverseEntry(db,e.id,sample.date),"book")).rejects.toThrow("openingsbalans");
});
it("schrijft alleen nieuwe maanden af",async()=>{
  expect(await as(ids.A,()=>runDepreciation("2026-01"),"book")).toEqual({booked:1});
  expect(await as(ids.A,()=>runDepreciation("2026-01"),"book")).toEqual({booked:0});
  expect(await as(ids.A,()=>accountBalance("0210","2026-01-31"))).toBe(-7000);
});

it("vergelijkt ieder btw-vak en de jaarcijfers en houdt vrijgave afzonderlijk",async()=>{
  await playYear(ids);
  const result=await compareSample(ids);
  expect(result.issues).toEqual([]);
  expect(result.lines.every(l=>l.difference===0)).toBe(true);
  expect(review(decision,result).blockers).toContain("Fictieve proefgegevens");
  const wrong=structuredClone(source);
  wrong.group.tax++;
  Reflect.deleteProperty(wrong.books.C,"1b.base");
  const bad=await compareSample(ids,wrong);
  expect(bad.issues).toEqual(["groep · tax","C · 1b.base"]);
  expect(bad.lines.find(l=>l.entity==="C" && l.field==="1b.base")?.difference).toBeNull();
  expect(review(decision,bad).decision).toBe("geblokkeerd");
},90000);

it("blokkeert open dossiers, een verkeerde groep en een mislukte herstelproef",async()=>{
  await expect(inspectPeriods(source,decision)).rejects.toThrow("Geen passende dossiers");
  await as(ids.H,()=>advanceVat({year:2026,quarter:1,stage:"concept",previous:0}),"close");
  await as(ids.H,()=>advanceYear({year:2026,stage:"draft",previous:0,input:sampleYear(ids)}),"close");
  const report=await inspectPeriods(source,{...decision,checks:{restore:{passed:false,reference:"Test-1"}}});
  expect(report.comparison.lines.every(l=>l.difference===0)).toBe(true);
  expect(report.assessment.blockers).toEqual(expect.arrayContaining(["Controle mislukt · restore",
    "Btw-dossier nog open of in correctie","Boekjaar nog open of heropend"]));
  await expect(inspectPeriods({...source,organizationId:2},decision)).rejects.toThrow("Geen passende dossiers");
});
