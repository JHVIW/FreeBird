import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "@/db";
import { controlSql as admin } from "@/db/control";
import { inScope, type Permission, type UserScope } from "@/db/scope";
import { bankAccounts, bankTransactions, intercompany, journalEntries, periods, vatEntries } from "@/db/schema";
import { setSetting } from "@/lib/settings";
import { postEntry, reverseEntry } from "@/lib/ledger";
import { unbook } from "@/lib/bank";
import { accountBalance } from "@/lib/reports";
import { createAgreement, distribute, postPair, proposals, reconciliation, assertGroupReady } from "@/lib/intercompany";
import { configure } from "../scripts/phase1/configure";
import example from "../docs/fase-0/aansluitstaat.json";
import rights from "../docs/fase-1/rechten.voorbeeld.json";
import reference from "./fixtures/fase-0.json";
import { resetDb } from "./db";

const ids:Record<string,number> = {};
const banks:Record<string,number> = {};
const iban = (code:string) => "NL59TEST000000000"+ids[code];
function as<T>(code:string, fn:()=>Promise<T>,permission:Permission="book") {
  const who:UserScope = {origin:"web",userId:1,version:2,companyId:ids[code],permission};
  return inScope(who,fn);
}
const month="2026-03", date=reference.month.date;
const fee = (code:string,ref:string) => ({
  kind:"fee" as const, buyerId:ids[code], amount:12345, reference:ref, reason:"Proefafspraak", service:date, date,
});
async function transfer(code:string,to:string,amount:number,date:string) {
  return as(code,async()=>{
    const [row] = await db.insert(bankTransactions).values({
      bankAccountId:banks[code],date,amountCents:amount,counterpartyIban:iban(to),description:"Overschrijving",
    }).returning();
    return row.id;
  });
}
beforeAll(async()=>{
  await resetDb();
  await admin`update companies set code='H' where id=1`;
  await admin`insert into users(login,password_hash) values('beheerder','test')`;
  await configure(example,rights);
  for (const row of await admin`select id,code from companies`) ids[row.code]=row.id;
  for (const code of ["H","A","B","C"]) await as(code,async()=>{
    await setSetting("company",{country:"NL",iban:iban(code)});
    const [bank]=await db.insert(bankAccounts).values({iban:iban(code),name:code}).returning();
    banks[code]=bank.id;
  },"manage");
  await admin`insert into fiscal_unit_members(organization_id,company_id,unit_id,tax,valid_from,evidence)
    select c.organization_id,c.id,u.id,u.tax,'2026-01-01','Beschikking'
    from companies c join fiscal_units u on u.organization_id=c.organization_id
    where c.code<>'C' or u.tax='VPB'`;
},120000);
afterAll(async()=>{ await admin.end(); });

it("verdeelt alle centen exact en consequent bij gelijke rest",()=>{
  const parts=[{buyerId:2,weight:5000},{buyerId:1,weight:5000}];
  expect(distribute(101,parts)).toEqual(distribute(101,[...parts].reverse()));
  expect(distribute(101,parts).map(r=>r.amount)).toEqual([51,50]);
  expect(()=>distribute(100,parts.slice(1))).toThrow("100%");
  expect(()=>distribute(100,[parts[0],parts[0]])).toThrow();
});

it("weigert dezelfde BV, ontbrekende paarrechten, buitenlandse partijen en alleen VPB",async()=>{
  await expect(as("H",()=>postPair(fee("H","zelf")))).rejects.toThrow();
  await expect(as("H",()=>postPair(fee("A","lezen")),"read")).rejects.toThrow();
  await expect(as("H",()=>postPair(fee("C","vpb")))).rejects.toThrow(/btw-deelname/);
  await as("A",()=>setSetting("company",{country:"BE"}),"manage");
  await expect(as("H",()=>postPair(fee("A","grens")))).rejects.toThrow(/vestigingslanden/);
  await as("A",()=>setSetting("company",{country:"NL"}),"manage");
  await admin`update organization_members set can_pair=false`;
  try {
    await expect(as("H",()=>postPair(fee("A","rechten")))).rejects.toThrow();
  } finally { await admin`update organization_members set can_pair=true`; }
  expect(await as("H",()=>db.select().from(journalEntries).execute())).toHaveLength(0);
});

it("rolt de eerste boeking terug bij een fout op de tweede journaalpost",async()=>{
  await admin.unsafe(`create function test_fail() returns trigger language plpgsql as $$
    begin if NEW.company_id=${ids.B} then raise exception 'test tweede zijde'; end if; return NEW; end $$;
    create trigger test_fail before insert on journal_entries for each row execute function test_fail()`);
  try {
    await expect(as("H",()=>postPair(fee("B","fout")))).rejects.toThrow();
    expect(await admin`select * from journal_entries`).toHaveLength(0);
    expect(await admin`select * from intercompany_transactions`).toHaveLength(0);
  } finally { await admin.unsafe("drop trigger test_fail on journal_entries; drop function test_fail()"); }
});

it("maakt drie voorstellen, blokkeert C en boekt elk paar één keer na herstel",async()=>{
  await as("H",async()=>{
    for(const f of reference.month.fees) {
      const input={kind:"fee" as const,reference:"MF-"+f.buyer,start:month,end:"2026-04",total:f.amountCents,
        parts:[{buyerId:ids[f.buyer],weight:10000}],basis:"Contract "+f.buyer};
      const [a]=await createAgreement(input);
      expect((await createAgreement(input))[0].id).toBe(a.id);
      await expect(createAgreement({...input,total:99})).rejects.toThrow("anders");
    }
    const items=await proposals(month);
    expect(items).toHaveLength(3);
    expect(items.map(x=>!!x.blocked)).toEqual([false,false,true]);
    const submit=(i:number)=>postPair({kind:"contract",agreementId:items[i].agreement.id,month});
    const result=await Promise.all([submit(0),submit(0)]);
    expect(result[0].id).toBe(result[1].id);
    await submit(1);
    await expect(submit(2)).rejects.toThrow(/btw-deelname/);
    await expect(assertGroupReady(month)).rejects.toThrow(/geblokkeerd/);
    await admin`insert into fiscal_unit_members(organization_id,company_id,unit_id,tax,valid_from,evidence)
      select organization_id,${ids.C},id,tax,'2026-03-15','Proef' from fiscal_units where tax='BTW'`;
    await expect(submit(2)).rejects.toThrow(/btw-deelname/);
    await admin`update fiscal_unit_members set valid_from='2026-03-01' where company_id=${ids.C} and tax='BTW'`;
    for(let i=0;i<3;i++) await submit(i);
    expect((await proposals(month)).every(p=>!!p.pair)).toBe(true);
    expect(await admin`select * from journal_entries`).toHaveLength(6);
    expect(await admin`select entry_id from journal_lines group by entry_id having sum(amount_cents)<>0`).toHaveLength(0);
    expect(await admin`select * from audit_log where table_name='intercompany_transactions'`).toHaveLength(6);
    expect(await admin`select * from vat_entries`).toHaveLength(0);
    expect(await db.select().from(vatEntries)).toHaveLength(0);
    expect(await accountBalance("1200",date)).toBe(1200000);
    expect((await assertGroupReady(month)).map(l=>l.receivable).sort()).toEqual([300000,400000,500000]);
    expect(await proposals("2026-04")).toHaveLength(0);
  });
},120000);

it("verbergt paren bij ingetrokken boekrechten en blokkeert de groepscontrole",async()=>{
  await admin`update company_members set can_book=false where company_id=${ids.A}`;
  try {
    await as("H",async()=>{
      expect((await db.select().from(intercompany)).map(p=>p.buyerId)).not.toContain(ids.A);
      await expect(postPair(fee("A","geen-toegang"))).rejects.toThrow();
      await expect(assertGroupReady(month)).rejects.toThrow();
    });
  } finally { await admin`update company_members set can_book=true where company_id=${ids.A}`; }
});

it("boekt een deelbetaling van 2000 euro via beide bankmutaties en houdt 3000 euro open",async()=>{
  const sellerBank=await transfer("H","A",200000,date), buyerBank=await transfer("A","H",-200000,date);
  await as("H",async()=>{
    const [a]=(await db.select().from(intercompany)).filter(p=>p.buyerId===ids.A);
    const input={kind:"payment" as const,parentId:a.id,sellerBank,buyerBank,amount:200000,date,reference:"BANK-1",reason:"Deelbetaling"};
    const p=await postPair(input);
    expect((await postPair(input)).id).toBe(p.id);
    await expect(postPair({...input,amount:1})).rejects.toThrow(/afwijkende/);
    const matrix=await assertGroupReady(month);
    expect(matrix.find(r=>r.buyerId===ids.A)).toMatchObject({receivable:300000,payable:300000,expected:300000});
    await expect(unbook(sellerBank)).rejects.toThrow(/beide zijden/);
    await expect(postPair({kind:"reversal",reversalOf:a.id,date,reason:"Verkeerd"})).rejects.toThrow(/betalingen/);
  });
  expect(await as("A",()=>accountBalance("1610",date))).toBe(-300000);
  expect(await admin`select * from reconciliations`).toHaveLength(2);
},90000);

it("houdt lening, rente en kosten uit elkaar en corrigeert in een nieuwe periode",async()=>{
  const sellerBank=await transfer("H","B",-10000,date), buyerBank=await transfer("B","H",10000,date);
  await as("H",async()=>{
    const loan=await postPair({kind:"loan",sellerBank,buyerBank,buyerId:ids.B,amount:10000,date,reference:"L1",reason:"Overeenkomst"});
    const input={...fee("B","rente"),kind:"interest" as const,amount:120};
    const interest=await postPair(input);
    await expect(postPair({...input,amount:121})).rejects.toThrow(/afwijkende/);
    const charges=await createAgreement({kind:"cost",total:101,reference:"ICT",start:month,end:"2026-04",basis:"Twee werkplekken",
      parts:[{buyerId:ids.A,weight:5000},{buyerId:ids.B,weight:5000}]});
    for(const c of charges) await postPair({kind:"contract",agreementId:c.id,month});
    const rows=await assertGroupReady(month);
    expect(rows.find(r=>r.category==="Rente")?.payable).toBe(120);
    expect(rows.find(r=>r.category==="Lening")?.receivable).toBe(10000);
    await expect(reverseEntry(db,interest.sellerEntry,date)).rejects.toThrow(/beide zijden/);
    await postPair({kind:"reversal",reversalOf:loan.id,date,reason:"Bankfout"});
    expect((await assertGroupReady(month)).find(r=>r.category==="Lening")?.receivable).toBe(0);
    const fixed=await postPair({kind:"loan",sellerBank,buyerBank,buyerId:ids.B,amount:10000,date,reference:"L1-HERSTEL",reason:"Hersteld"});
    expect(fixed.id).not.toBe(loan.id);
    expect((await assertGroupReady(month)).find(r=>r.category==="Lening")?.receivable).toBe(10000);
  });
  await as("B",async()=>{await db.insert(periods).values({year:2026,quarter:1,status:"filed"});});
  await as("H",async()=>{
    const [interest]=(await db.select().from(intercompany)).filter(r=>r.kind==="interest");
    const correction={kind:"reversal" as const,reversalOf:interest.id,date,reason:"Rente onjuist"};
    await expect(postPair(correction)).rejects.toThrow(/vergrendeld/);
    const p=await postPair({...correction,date:"2026-04-04"});
    expect(p.reversalOf).toBe(interest.id);
    expect((await assertGroupReady(month)).find(r=>r.category==="Rente")?.payable).toBe(120);
    expect((await assertGroupReady("2026-04")).find(r=>r.category==="Rente")?.payable).toBe(0);
  });
  expect((await admin`select * from periods where company_id=${ids.B}`)[0].status).toBe("filed");
},120000);

it("blokkeert een groepsafsluiting zelfs bij één losse cent",async()=>{
  await as("C",()=>postEntry(db,{date,sourceType:"memorial",description:"Afwijking",
    lines:[{accountCode:"1610",amountCents:-1},{accountCode:"4400",amountCents:1}]}));
  await as("H",async()=>{
    expect((await reconciliation(month)).issues.join(" ")).toMatch(/-1 cent/);
    await expect(assertGroupReady(month)).rejects.toThrow(/geblokkeerd/);
  });
});
