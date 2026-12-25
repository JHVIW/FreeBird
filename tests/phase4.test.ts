import { beforeAll, afterAll, expect, it } from "vitest";
import { db, sql } from "@/db";
import { controlSql as admin } from "@/db/control";
import { inScope, type Permission, type UserScope } from "@/db/scope";
import { bankAccounts, bankTransactions, groupVatEvents, receipts } from "@/db/schema";
import { postEntry } from "@/lib/ledger";
import { postPair, assertGroupReady } from "@/lib/intercompany";
import { accountBalance, fileVatPeriod, vatReturn } from "@/lib/reports";
import { advanceVat, dinnerAnalysis, inVatUnit, vatDossier } from "@/lib/group-vat";
import { unbook, bookToReceipt, bookDirect } from "@/lib/bank";
import { bookReceipt } from "@/lib/receipts";
import { setSetting } from "@/lib/settings";
import { configure } from "../scripts/phase1/configure";
import rights from "../docs/fase-1/rechten.voorbeeld.json";
import example from "../docs/fase-0/aansluitstaat.json";
import reference from "./fixtures/fase-0.json";
import { resetDb } from "./db";

const ids:Record<string,number>={};
const p={year:2026,quarter:1};
const date="2026-03-31";
function as<T>(code:string,fn:()=>Promise<T>,permission:Permission="close") {
  const who:UserScope={origin:"web",userId:1,version:2,companyId:ids[code],permission};
  return inScope(who,fn);
}
beforeAll(async()=>{
  await resetDb();
  await admin`update companies set code='H' where id=1`;
  await admin`insert into users(login,password_hash) values ('beheerder','test')`;
  await configure(example,rights);
  for (const row of await admin`select id,code from companies`) {
    ids[row.code]=row.id;
    await as(row.code,()=>setSetting("company",{country:"NL"}),"manage");
  }
  await admin`update fiscal_units set representative_id=${ids.H},filing_number='000000000B01',filing_period='kwartaal' where tax='BTW'`;
  await admin`insert into fiscal_unit_members(organization_id,company_id,unit_id,tax,valid_from,evidence)
    select c.organization_id,c.id,u.id,u.tax,'2026-01-01','Beschikking proef'
    from companies c join fiscal_units u on u.organization_id=c.organization_id`;
},120000);
afterAll(async()=>{ await admin.end(); });

it("houdt 12.000 euro intern buiten alle rubrieken, ook bij V0 en negatieve aangiftes",async()=>{
  for (const f of reference.month.fees) await as("H",()=>postPair({kind:"fee",buyerId:ids[f.buyer],reference:"MF-"+f.buyer,
    amount:f.amountCents,date,service:date,reason:"Management"}),"book");
  const empty=await as("H",()=>vatDossier(p));
  expect(empty.snapshot.group.rubrieken.every(r=>!r.baseCents && !r.vatCents)).toBe(true);
  expect(empty.snapshot.members.map(m=>m.internal)).toEqual([3,1,1,1]);
  await as("A",()=>postEntry(db,{date,sourceType:"bank",description:"Externe prestatie",
    lines:[{accountCode:"1000",amountCents:8750},{accountCode:"8000",amountCents:-8750}],
    vat:[{vatCode:"V0",baseCents:8750,vatCents:0,rateBp:0,country:"NL"}]}),"book");
  const result=await as("A",()=>vatDossier(p),"read");
  expect(result.snapshot.group.rubrieken.find(r=>r.code==="1e")?.baseCents).toBe(8750);
  await expect(as("A",()=>fileVatPeriod(2026,1))).rejects.toThrow("gezamenlijke");
  await expect(as("A",()=>advanceVat({...p,stage:"concept",previous:0}))).rejects.toThrow();
},90000);

it("telt per rubriek in centen en controleert de groepsrechten en de geldigheidsdatums",async()=>{
  for (const item of reference.quarter.external) await as(item.entity,()=> {
    const {code,baseCents:base,vatCents:vat}=item;
    const sale=code==="V21";
    return postEntry(db,{date,sourceType:"memorial",description:"Referentie "+item.entity,
      lines:[{accountCode:sale?"8000":"4800",amountCents:sale?-base:base},
        {accountCode:sale?"1500":"1530",amountCents:sale?-vat:vat},
        {accountCode:"1000",amountCents:(sale?1:-1)*(base+vat)}],
      vat:[{vatCode:code,baseCents:base,vatCents:vat,rateBp:2100,country:"NL"}]});
  },"book");
  const {snapshot}=await as("H",()=>vatDossier(p));
  expect(snapshot.group).toMatchObject({payableExactCents:25326,payableRounded:253,inputExactCents:6300});
  expect(snapshot.members.reduce((sum,m)=>sum+m.amounts.payableRounded,0)).toBe(252);
  expect(snapshot.members.find(m=>m.code==="A")?.sources.some(s=>s.vat===21063)).toBe(true);
  await admin`update company_members set can_book=false where company_id=${ids.C}`;
  try { await expect(as("H",()=>vatDossier(p))).rejects.toThrow(); }
  finally {await admin`update company_members set can_book=true where company_id=${ids.C}`;}
  await admin`update fiscal_unit_members set valid_until='2026-03-31' where company_id=${ids.C} and tax='BTW'`;
  try {await expect(as("H",()=>vatDossier(p))).rejects.toThrow("samenstelling");}
  finally {await admin`update fiscal_unit_members set valid_until=null where company_id=${ids.C} and tax='BTW'`;}
});

it("bevriest, heropent met reden, sluit atomair, verrekent en betaalt één keer",async()=>{
  await as("H",async()=>{
    const draft=await advanceVat({...p,stage:"concept",previous:0});
    await expect(advanceVat({...p,stage:"checked",previous:draft})).rejects.toThrow("aftrek");
    const checked=await advanceVat({...p,stage:"checked",previous:draft,reviewed:true});
    const frozen=await advanceVat({...p,stage:"frozen",previous:checked});
    for (const month of ["2026-03","2026-04"]) {
      await expect(admin`insert into month_closures(company_id,month,actor,snapshot)
        values (${ids.C},${month},'test','{}')`).rejects.toThrow("bevroren btw-eenheid");
    }
    await inScope({origin:"worker",companyId:ids.C},async()=>{
      await expect(sql`insert into journal_entries(date,description,source_type) values ('2026-02-13','verboden','bank')`)
        .rejects.toThrow(/vergrendeld/);
    });
    await expect(advanceVat({...p,stage:"concept",previous:frozen})).rejects.toThrow("reden");
    const again=await advanceVat({...p,stage:"concept",previous:frozen,note:"Dossier herbeoordelen"});
    const verified=await advanceVat({...p,stage:"checked",previous:again,reviewed:true});
    const final=await advanceVat({...p,stage:"frozen",previous:verified});
    const file=()=>advanceVat({...p,stage:"filed",previous:final,note:"TEST-2026-1",reviewed:true});
    await admin.unsafe(`create function test_vat_fail() returns trigger language plpgsql as $$
      begin if NEW.company_id=${ids.C} then raise exception 'test laatste BV'; end if;return NEW;end $$;
      create trigger test_vat_fail before insert on periods for each row execute function test_vat_fail()`);
    try {
      await expect(file()).rejects.toThrow();
      expect(await admin`select * from periods`).toHaveLength(0);
      expect(await admin`select * from intercompany_transactions where kind='vat'`).toHaveLength(0);
      expect(await admin`select * from journal_entries where source_type like 'group_vat%'`).toHaveLength(0);
    } finally {await admin.unsafe("drop trigger test_vat_fail on periods; drop function test_vat_fail()");}
    const [filed,duplicate]=await Promise.all([file(),file()]);
    expect(filed).toBe(duplicate);
    expect(await admin`select * from periods where status='filed'`).toHaveLength(4);
    expect(await admin`select * from intercompany_transactions where kind='vat'`).toHaveLength(3);
    expect(await accountBalance("8900",date)).toBe(-26);
    expect(await accountBalance("1550",date)).toBe(-25300);
    for(const code of ["A","B","C"]) expect(await as(code,()=>accountBalance("1550",date))).toBe(0);
    expect((await assertGroupReady("2026-03")).every(l=>l.receivable===l.payable)).toBe(true);
    await expect(advanceVat({...p,stage:"concept",previous:filed,note:"Te laat"})).rejects.toThrow();
    const [bank]=await db.insert(bankAccounts).values({iban:"NL00TEST1234567890",name:"Holding"}).returning();
    const [payment]=await db.insert(bankTransactions).values({bankAccountId:bank.id,date:"2026-04-25",
      amountCents:-25300,counterpartyIban:"NL86INGB0002445588",description:"TEST-2026-1"}).returning();
    const pay=()=>advanceVat({...p,stage:"paid",previous:filed,reviewed:true,paymentId:payment.id});
    const paid=await pay();
    expect(await pay()).toBe(paid);
    expect(await accountBalance("1550","2026-04-30")).toBe(0);
    await expect(unbook(payment.id)).rejects.toThrow("btw-eenheid");
    await advanceVat({...p,stage:"correction",previous:paid,note:"Nagekomen factuur",differenceCents:-1050});
    const {history}=await vatDossier(p);
    expect(history[0]).toMatchObject({version:3,stage:"correction"});
    expect(history.find(h=>h.id===filed)?.snapshot.correction).toBeUndefined();
    expect((await vatReturn(2026,1)).status).toBe("filed");
    await admin`update company_members set can_book=false where company_id=${ids.C}`;
    try {expect(await db.select().from(groupVatEvents)).toHaveLength(0);}
    finally {await admin`update company_members set can_book=true where company_id=${ids.C}`;}
  });
},150000);

it("toont een teruggaaf met lege deelnemer en verwerkt de dinerrit alleen als analyse",async()=>{
  const next={year:2026,quarter:2};
  await as("A",async()=>{
    const [a]=await db.insert(bankAccounts).values({iban:"NL00TEST1234567891",name:"Werk A"}).returning();
    for(const [code,vatCode,total] of [["7020","I9",21800],["7030","I21",6050],["4720","I9_ND",5450]] as const) {
      const [r]=await db.insert(receipts).values({status:"new",source:"upload"}).returning();
      await bookReceipt(r.id,{accountCode:code,vatCode,totalCents:total,date:"2026-04-04"});
      const [b]=await db.insert(bankTransactions).values({date:"2026-04-05",bankAccountId:a.id,amountCents:-total}).returning();
      await bookToReceipt(b.id,r.id);
    }
  },"book");
  const {snapshot}=await as("H",()=>vatDossier(next));
  expect(snapshot.members.find(m=>m.code==="C")?.sources).toHaveLength(0);
  const a=snapshot.members.find(m=>m.code==="A")!;
  expect(a.payments.map(p=>p.vat)).toEqual([1800,1050]);
  expect(snapshot.dinner).toEqual({low:1800,high:1050,lowBp:6316,highBp:3684});
  expect(a.warnings.join(" ")).toMatch(/aftrekbare/);
  expect(snapshot.group).toMatchObject({payableExactCents:-2850,payableRounded:-29,owedExactCents:0});
  await as("H",async()=>{
    const draft=await advanceVat({...next,stage:"concept",previous:0});
    await expect(advanceVat({...next,stage:"checked",previous:draft})).rejects.toThrow("aftrek");
    const checked=await advanceVat({...next,stage:"checked",previous:draft,reviewed:true});
    await as("B",()=>postEntry(db,{date:"2026-04-12",description:"Late post",sourceType:"bank",
      lines:[{accountCode:"1000",amountCents:100},{accountCode:"8000",amountCents:-100}],
      vat:[{vatCode:"V0",rateBp:0,baseCents:100,vatCents:0,country:"NL"}]}),"book");
    await expect(advanceVat({...next,stage:"frozen",previous:checked})).rejects.toThrow("gewijzigd");
    const again=await advanceVat({...next,stage:"concept",previous:checked,note:"Late boeking gecontroleerd"});
    const verified=await advanceVat({...next,stage:"checked",previous:again,reviewed:true});
    const frozen=await advanceVat({...next,stage:"frozen",previous:verified});
    const filed=await advanceVat({...next,stage:"filed",previous:frozen,note:"TEST-2026-2",reviewed:true});
    expect(await accountBalance("1550","2026-06-30")).toBe(2900);
    const [bank]=await db.select().from(bankAccounts);
    const [wrong,refund]=await db.insert(bankTransactions).values([-2900,2900].map(amountCents=>({
      bankAccountId:bank.id,date:"2026-07-14",amountCents,counterpartyIban:"NL04RABO0200112244"
    }))).returning();
    const pay=(paymentId:number)=>advanceVat({...next,stage:"paid",previous:filed,reviewed:true,paymentId});
    expect((await vatDossier(next)).bank.map(t=>t.id)).toEqual([refund.id]);
    await expect(pay(wrong.id)).rejects.toThrow("bankdatum");
    await pay(refund.id);
    expect(await accountBalance("1550","2026-07-31")).toBe(0);
  });
},90000);

it("verdeelt deelbetalingen over kwartalen en telt de laatste cent eenmaal mee",async()=>{
  expect(dinnerAnalysis([])).toMatchObject({lowBp:null,highBp:null});
  expect(dinnerAnalysis([{rate:900,vat:80000},{rate:2100,vat:20000}])).toMatchObject({lowBp:8000,highBp:2000});
  await as("A",async()=>{
    const [a]=await db.select().from(bankAccounts);
    const [r]=await db.insert(receipts).values({status:"new",source:"upload"}).returning();
    await bookReceipt(r.id,{accountCode:"7020",vatCode:"I9",totalCents:109,date:"2026-09-10"});
    for (const [date,amountCents] of [["2026-09-30",-55],["2026-10-01",-54]] as const) {
      const [b]=await db.insert(bankTransactions).values({date,bankAccountId:a.id,amountCents}).returning();
      await bookToReceipt(b.id,r.id);
    }
  },"book");
  const third=await as("H",()=>vatDossier({year:2026,quarter:3}));
  const fourth=await as("H",()=>vatDossier({year:2026,quarter:4}));
  expect(third.snapshot.dinner.low).toBe(5);
  expect(fourth.snapshot.dinner.low).toBe(4);
  expect(third.snapshot.group.inputExactCents).toBe(9);
  expect(fourth.snapshot.group.inputExactCents).toBe(0);
  expect(fourth.snapshot.members.find(m=>m.code==="A")?.blockers.join(" ")).toContain("eerdere kwartalen");
  expect(third.snapshot.members.flatMap(m=>m.blockers)).toEqual([]);
});

it("saldeert direct geboekte inkoop en retour en houdt de zakenlunch buiten de verdeling",async()=>{
  await as("A",async()=>{
    const [a]=await db.select().from(bankAccounts);
    for (const [amountCents,accountCode,vatCode] of [[-24200,"7030","I21"],[12100,"7030","I21"],
      [-5450,"4720","I9_ND"],[5450,"4720","I9_ND"]] as const) {
      const [b]=await db.insert(bankTransactions).values({date:"2026-10-02",bankAccountId:a.id,amountCents}).returning();
      await bookDirect(b.id,{accountCode,vatCode});
    }
    expect(await accountBalance("4720","2026-10-02")).toBe(5450);
  },"book");
  const {snapshot}=await as("H",()=>vatDossier({year:2026,quarter:4}));
  expect(snapshot.dinner).toMatchObject({low:4,high:2100});
  expect(snapshot.group.inputExactCents).toBe(2100);
});

it("onderscheidt een afzonderlijke aangifte en een groep met alleen VPB-deelname",async()=>{
  const differentPayer=structuredClone(example);
  Object.assign(differentPayer.units.find(u=>u.tax==="BTW")!,{representative:"H",payingEntity:"A",period:"kwartaal"});
  await expect(configure(differentPayer,rights)).rejects.toThrow("vertegenwoordiger");
  await admin`update fiscal_units set filing_period='individueel' where tax='BTW'`;
  try {
    expect(await as("H",()=>inVatUnit(2026,3))).toBe(false);
    await expect(as("H",()=>vatDossier({year:2026,quarter:3}))).rejects.toThrow("kwartaaltijdvak");
  } finally {await admin`update fiscal_units set filing_period='kwartaal' where tax='BTW'`;}
  await admin`update fiscal_unit_members set valid_until='2027-01-01' where tax='BTW'`;
  expect(await as("H",()=>inVatUnit(2026,4))).toBe(true);
  expect(await as("H",()=>inVatUnit(2027,1))).toBe(false);
});
