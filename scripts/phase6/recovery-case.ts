import assert from "node:assert/strict";
import { readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { getDocumentProxy, extractText } from "unpdf";
import { db } from "@/db";
import { control,controlSql as admin } from "@/db/control";
import { seedShared } from "@/db/seed";
import { bankAccounts, bankTransactions, files, invoices, numberSequences, receipts } from "@/db/schema";
import { accountBalance } from "@/lib/reports";
import { getSetting, setSetting } from "@/lib/settings";
import { assertGroupReady } from "@/lib/intercompany";
import { bookToInvoice } from "@/lib/bank";
import { sha256 } from "@/lib/crypto";
import { readStoredFile } from "@/lib/storage";
import { as, codes, companies, mapping, sample, setupSample } from "./sample";
import { importOpening } from "./import";
import { compareSample, playYear } from "./periods";
import { review } from "./compare";
import decision from "../../docs/fase-6/besluit.voorbeeld.json";

const [mode,folder,output,delta]=process.argv.slice(2);
const movement={bunqPaymentId:601,amountCents:2500,date:"2026-04-01",description:"Proefontvangst A"};
async function replay(id:number,record:typeof movement) {
  assert.deepEqual(record,movement);
  return as(id,async()=>{
    const [a]=await db.select().from(bankAccounts);
    const [i]=await db.select().from(invoices);
    const [existing]=await db.select().from(bankTransactions).where(eq(bankTransactions.bunqPaymentId,record.bunqPaymentId));
    if(existing) {
      assert.equal(existing.amountCents,record.amountCents);
      assert.equal(existing.date,record.date);
      assert.equal(existing.bankAccountId,a.id);
      if(existing.status==="booked") return "skipped";
    }
    const tx=existing??(await db.insert(bankTransactions).values({...record,bankAccountId:a.id}).returning())[0];
    await bookToInvoice(tx.id,i.id);
    return "booked";
  },"book");
}
async function state(ids:Record<string,number>) {
  return Promise.all(codes.map(async code=>as(ids[code],async()=>{
    const [i]=await db.select().from(invoices), [r]=await db.select().from(receipts);
    const [sequence]=await db.select().from(numberSequences);
    const openSale=i.totalCents-i.paidCents, openPurchase=r.totalCents!-r.paidCents;
    const gl=(code:string)=>accountBalance(code,"2026-12-31");
    assert.equal(openSale,await gl("1100"));
    assert.equal(openPurchase,-await gl("1600"));
    assert.equal(sequence.next,42);
    assert.equal((await getSetting("invoice")).series,code);
    return {code,bank:await gl("1000"),openSale,openPurchase,next:code+"-2026-0042",
      payments:(await db.select().from(bankTransactions)).length};
  })));
}
async function documents(ids:Record<string,number>) {
  const samples=[];
  for(const [index,code] of codes.entries()) {
    const rows=await as(ids[code],async()=>await db.select().from(files));
    assert.equal(rows.length,2);
    for(const f of rows) {
      const file=await as(ids[code],()=>readStoredFile(f.id));
      assert(file && sha256(file.buf)===f.sha256);
      assert.equal(await as(ids[codes[(index+1)%codes.length]],()=>readStoredFile(f.id)),null);
      const doc=await getDocumentProxy(new Uint8Array(file.buf));
      const {text}=await extractText(doc,{mergePages:true});
      const label=sample.companies[index].items.find(i=>i.pdf===f.sha256)?.side;
      assert(label && String(text).includes("Proef "+code+" "+label));
      samples.push({code,label,sha256:f.sha256});
    }
  }
  return samples;
}
async function run() {
  assert.equal(process.env.NODE_ENV,"test");
  const [server]=await admin`select current_database() as name,current_setting('data_directory') as dir`;
  assert.equal(server.name,"freebird_recovery_test");
  assert.equal(await realpath(server.dir),await realpath(path.join(folder,"db")));
  if(mode==="prepare") {
    await migrate(control,{migrationsFolder:"./drizzle"});
    await seedShared();
    const ids=await setupSample();
    await as(ids.H,()=>setSetting("mail",{imapPass:"fictief-controlewoord"}),"manage");
    const result=await importOpening(sample,mapping);
    assert.equal(result.status,"imported");
    const repeat=await importOpening(sample,mapping);
    assert.equal(repeat.status,"skipped");
    await playYear(ids);
    return {opening:result,repeat:repeat.status,state:await state(ids)};
  }
  const ids=await companies();
  if(mode==="after") {
    assert.equal(await replay(ids.A,movement),"booked");
    const [row]=await admin`select bunq_payment_id as id,amount_cents as amount,date::text as date,description
      from bank_transactions where company_id=${ids.A}`;
    const change={bunqPaymentId:Number(row.id),amountCents:Number(row.amount),date:row.date,description:row.description};
    await writeFile(delta,JSON.stringify(change),{flag:"wx"});
    return {state:await state(ids)};
  }
  assert.equal(mode,"restore");
  const restored=await state(ids);
  assert.equal(await as(ids.H,async()=>(await getSetting("mail")).imapPass),"fictief-controlewoord");
  const samples=await documents(ids);
  const pairs=await as(ids.H,()=>assertGroupReady("2026-12"),"close");
  assert.equal(pairs.length,3);
  const comparison=await compareSample(ids);
  assert.deepEqual(comparison.issues,[]);
  const change=JSON.parse(await readFile(delta,"utf8"));
  const first=await replay(ids.A,change), second=await replay(ids.A,change);
  assert.equal(first,"booked");
  assert.equal(second,"skipped");
  const after=await state(ids);
  assert.equal(after[1].bank,restored[1].bank+2500);
  assert.equal(after[1].openSale,7500);
  const assessment=review({...decision,checks:Object.fromEntries(["restore","documents","replay","pairs","fallback"]
    .map(key=>[key,{passed:true,reference:"proef"}]))},comparison);
  return {restored,samples,pairs,comparison,configVerified:true,otherCompanyBlocked:true,
    fallback:{first,second,after},assessment};
}
try {
  const result=await run();
  await writeFile(output,JSON.stringify(result),{flag:"wx"});
} finally { await admin.end(); }
