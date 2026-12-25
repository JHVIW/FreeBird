import { afterAll,beforeAll,expect,it } from "vitest";
import { db, sql } from "@/db";
import { controlSql as admin } from "@/db/control";
import { inScope,type Permission } from "@/db/scope";
import { bankAccounts,bankTransactions,groupYearEvents } from "@/db/schema";
import { postEntry } from "@/lib/ledger";
import { bookDirect } from "@/lib/bank";
import { postPair,assertGroupReady } from "@/lib/intercompany";
import { setSetting } from "@/lib/settings";
import { accountBalance } from "@/lib/reports";
import { advanceVat } from "@/lib/group-vat";
import { advanceYear,yearDossier } from "@/lib/group-year";
import { consolidate,taxEstimate,yearInput,type YearInput } from "@/lib/consolidation";
import { configure } from "../scripts/phase1/configure";
import rights from "../docs/fase-1/rechten.voorbeeld.json";
import example from "../docs/fase-0/aansluitstaat.json";
import reference from "./fixtures/fase-0.json";
import { resetDb } from "./db";

const ids:Record<string,number>={};
const year=2025;
const end="2025-12-31";
function as<T>(code:string,fn:()=>Promise<T>,permission:Permission="close") {
  // Voer ook uitgestelde Drizzle-query's uit binnen de gekozen BV-context.
  return inScope({origin:"web",userId:1,version:2,companyId:ids[code],permission},async()=>await fn());
}
function input():YearInput {
  return yearInput.parse({
    stakes:["A","B","C"].map(code=>({child:ids[code],method:"Kostprijs",value:code==="A"?5000000:0,evidence:"Proef "+code})),
    adjustments:[{company:ids.A,cents:reference.year.addBackCents,evidence:"Niet aftrekbaar 01"}],
    weights:["H","A","B","C"].map((k,i)=>({company:ids[k],bp:[2333,4334,3333,0][i]})),
    agreement:"Proefafspraak 2025",review:"Controle 2025 inclusief bijzondere posten en verliezen",
    assessments:[{reference:"VA-2025-1",amount:1100000}],
  });
}
beforeAll(async()=>{
  await resetDb();
  await admin`update companies set code='H' where id=1`;
  await admin`insert into users(login,password_hash) values ('beheerder','test')`;
  const profile=structuredClone(example);
  for(const u of profile.units) {
    Object.assign(u,{representative:"H",filingNumber:"000000000B01",period:u.tax==="BTW"?"kwartaal":"jaar"});
    for(const m of u.members) Object.assign(m,{from:"2025-01-01",evidence:"proef "+u.tax});
  }
  for(const o of profile.ownership) Object.assign(o,{from:"2025-01-01",shareBp:10000});
  await configure(profile,rights);
  for(const row of await admin`select id,code from companies`) {
    ids[row.code]=row.id;
    await as(row.code,()=>setSetting("company",{country:"NL"}),"manage");
  }
  for(const b of reference.year.accounts) await as(b.entity,async()=>{
    if(["A","H"].includes(b.entity)) await postEntry(db,{date:"2025-01-01",description:"Kapitaal",sourceType:"opening",
      lines:[{accountCode:b.entity==="H"?"0300":"1000",amountCents:5000000},{accountCode:"0800",amountCents:-5000000}]});
    await postEntry(db,{date:"2025-01-15",sourceType:"memorial",description:"Jaartotalen",
      lines:[{accountCode:"8000",amountCents:-b.salesCents},{accountCode:"4800",amountCents:b.costsCents},
        {accountCode:"1000",amountCents:b.salesCents-b.costsCents}]});
  },"book");
  for(let i=1;i<=12;i++) for(const fee of reference.month.fees) {
    const date="2025-"+String(i).padStart(2,"0")+"-20";
    await as("H",()=>postPair({kind:"fee",buyerId:ids[fee.buyer],reference:"MF-"+fee.buyer+i,
      amount:fee.amountCents,date,service:date,reason:"Management"}),"book");
  }
  await as("H",async()=>{
    const [a]=await db.insert(bankAccounts).values({iban:"NL00TEST1234567890",name:"Holding"}).returning();
    const [b]=await db.insert(bankTransactions).values({date:"2025-09-10",amountCents:-1000000,bankAccountId:a.id}).returning();
    await bookDirect(b.id,{accountCode:"1220",vatCode:"NONE"});
  },"book");
},180000);
afterAll(async()=>{await admin.end();});

it("consolideert 36 paren en de deelneming zonder lokale boekingen te wijzigen",async()=>{
  const before=await admin`select count(*) as n from journal_entries`;
  const {snapshot}=await as("H",()=>yearDossier(year),"read");
  expect(snapshot.tax).toBeNull();
  const r=consolidate(snapshot.facts,input());
  expect(r.issues).toEqual([]);
  expect(r.facts.pairs).toHaveLength(36);
  expect(r.contributions.map(x=>x.commercial)).toEqual(reference.year.accounts.map(a=>a.resultCents));
  expect(r).toMatchObject({revenue:60000000,expenses:43000000,commercial:17000000,beforeLosses:17200000,
    taxable:17200000,tax:3268000,paid:1000000,assessed:1100000,outstanding:2268000});
  expect(r.assets).toBe(r.liabilities);
  expect(r.advanceStatus).toBe("partial");
  expect(r.unpaidAssessments).toBe(100000);
  expect(r.afterTax).toBe(13732000);
  expect(r.fiscalAssets).toBe(r.fiscalLiabilities);
  expect(r.removals.filter(e=>e.kind==="fee").reduce((n,e)=>n+e.amount,0)).toBe(14400000);
  expect(r.totals.filter(r=>r.type==="revenue").flatMap(r=>r.values).reduce((a,b)=>a-b,0)).toBe(74400000);
  for(const code of ["0300","1200","1610","8500","4400"]) expect(r.totals.find(t=>t.code===code)?.total).toBe(0);
  expect(r.totals.find(t=>t.code==="0800")?.total).toBe(-5000000);
  expect(r.allocation.reduce((n,a)=>n+a.cents,0)).toBe(r.tax);
  expect(await admin`select count(*) as n from journal_entries`).toEqual(before);
});

it("houdt boekwaardeverschillen, gebroken voegingsperioden en verliezen zichtbaar",async()=>{
  const {snapshot:{facts}}=await as("H",()=>yearDossier(year));
  const options=input();
  options.stakes[0].value++;
  expect(consolidate(facts,options).tax).toBeNull();
  expect(consolidate(facts,{...input(),review:""}).tax).toBeNull();
  expect(consolidate(facts,{...input(),agreement:""}).allocation).toEqual([]);
  expect(consolidate(facts,{...input(),weights:[]}).issues.join(" ")).toContain("100%");
  const changed=structuredClone(facts);
  changed.ownership[0].bp=9500;
  expect(consolidate(changed,input()).tax).toBeNull();
  const loss={company:ids.A,year:2023,available:1000000,used:100000,evidence:"Verliesbeschikking A"};
  const r=consolidate(facts,{...input(),losses:[loss]});
  expect(r.taxable).toBe(17100000);
  expect(r.tax).toBe(3249000);
  expect(consolidate(facts,{...input(),losses:[{...loss,company:ids.C}]}).tax).toBeNull();
  expect(()=>consolidate(facts,{...input(),losses:[loss,loss]})).toThrow("Dubbele");
  expect(taxEstimate(2026,17200000)).toBe(3268000);
  expect(taxEstimate(2026,30000000)).toBe(6380000);
  expect(taxEstimate(2027,17200000)).toBeNull();
  await admin`update fiscal_unit_members set valid_from='2025-07-01' where company_id=${ids.A} and tax='VPB'`;
  try {
    const d=await as("H",()=>yearDossier(year));
    const a=d.snapshot.facts.books.find(b=>b.id===ids.A)!;
    expect(a.periods[0].result).toBe(-3000000);
    expect(d.snapshot.contributions.find(c=>c.company===ids.A)?.outside).toBe(12000000);
    expect(consolidate(d.snapshot.facts,input()).tax).toBeNull();
  } finally {await admin`update fiscal_unit_members set valid_from='2025-01-01' where company_id=${ids.A} and tax='VPB'`;}
});

it("verwerkt handmatige eliminaties en fiscale balansverschillen afzonderlijk",async()=>{
  const {snapshot:{facts}}=await as("H",()=>yearDossier(year));
  const trial=facts.books[0].trial;
  trial.find(t=>t.code==="9100")!.movement-=10000;
  trial.find(t=>t.code==="0850")!.movement+=10000;
  const r=consolidate(facts,{...input(),eliminations:[{kind:"dividend",debit:"9100",credit:"0850",amount:10000,evidence:"Besluit dividend"}],
    adjustments:[{company:ids.H,cents:10000,balanceAccount:"0200",evidence:"Fiscaal waarderingsverschil"}]});
  expect(r.commercial).toBe(17000000);
  expect(r.beforeLosses).toBe(17010000);
  expect(r.totals.find(t=>t.code==="0200")?.fiscal).toBe(10000);
  expect(r.assets).toBe(r.liabilities);
});

it("controleert versies, alle rechten en de afsluiting met terugboeking",async()=>{
  await as("H",async()=>{
    const first=await advanceYear({year,stage:"draft",previous:0,input:input()});
    const approve=(previous:number)=>advanceYear({year,stage:"approved",previous,confirmed:true});
    await expect(as("A",()=>approve(first))).rejects.toThrow();
    await expect(advanceYear({year,stage:"approved",previous:first})).rejects.toThrow("Bevestig");
    await admin`update company_members set can_export=false where company_id=${ids.C}`;
    try {await expect(as("H",()=>yearDossier(year,first,true),"export")).rejects.toThrow();}
    finally {await admin`update company_members set can_export=true where company_id=${ids.C}`;}
    await admin`update company_members set can_book=false where company_id=${ids.C}`;
    try {
      expect(await db.select().from(groupYearEvents)).toHaveLength(0);
      await expect(yearDossier(year)).rejects.toThrow();
    } finally {await admin`update company_members set can_book=true where company_id=${ids.C}`;}
    for(const quarter of [1,2,3,4]) {
      const p={year,quarter};
      const draft=await advanceVat({...p,stage:"concept",previous:0});
      const verified=await advanceVat({...p,stage:"checked",previous:draft,reviewed:true});
      const frozen=await advanceVat({...p,stage:"frozen",previous:verified});
      await advanceVat({...p,stage:"filed",previous:frozen,reviewed:true,note:"BTW "+quarter});
    }
    await expect(approve(first)).rejects.toThrow("Broncijfers");
    const fresh=await advanceYear({year,stage:"draft",previous:first,input:input()});
    const approved=await approve(fresh);
    const close=()=>advanceYear({year,stage:"closed",previous:approved,confirmed:true});
    await admin.unsafe(`create function test_year_failure() returns trigger language plpgsql as $$
      begin if NEW.company_id=${ids.C} and NEW.table_name='group_year_events' then
        raise exception 'test laatste BV'; end if; return NEW; end $$;
      create trigger test_year_failure before insert on audit_log for each row execute function test_year_failure()`);
    try {
      await expect(close()).rejects.toThrow();
      expect(await admin`select * from journal_entries where source_type='group_vpb'`).toHaveLength(0);
      expect(await admin`select * from group_year_events where stage='closed'`).toHaveLength(0);
    } finally {await admin.unsafe("drop trigger test_year_failure on audit_log;drop function test_year_failure()");}
    const [closed,duplicate]=await Promise.all([close(),close()]);
    expect(duplicate).toBe(closed);
    expect(await accountBalance("1750",end)).toBe(-2268000);
    expect(await accountBalance("1220",end)).toBe(0);
    const dossier=await as("H",()=>yearDossier(year,closed,true),"export");
    const exported=JSON.parse(JSON.stringify(dossier.current));
    const r=consolidate(exported.snapshot.facts,exported.snapshot.input);
    expect(r.tax).toBe(3268000);
    expect(exported.postings.pairs).toHaveLength(2);
    for(const a of r.allocation) {
      const code=Object.keys(ids).find(c=>ids[c]===a.company)!;
      expect(await as(code,()=>accountBalance("9900",end))).toBe(a.cents);
    }
    expect((await assertGroupReady("2025-12")).every(l=>l.receivable===l.payable)).toBe(true);
    await inScope({origin:"worker",companyId:ids.C},async()=>{
      await expect(sql`insert into journal_entries(date,description,source_type) values ('2024-12-31','verboden','bank')`).rejects.toThrow("Boekjaar");
      await expect(yearDossier(year)).rejects.toThrow();
    });
    const reopen=(note:string)=>advanceYear({year,stage:"reopened",previous:closed,note,confirmed:true});
    await expect(reopen("")).rejects.toThrow("reden");
    const reopened=await reopen("Nieuwe onderbouwing");
    expect(await reopen("Nieuwe onderbouwing")).toBe(reopened);
    expect(await accountBalance("1750",end)).toBe(0);
    expect(await accountBalance("1220",end)).toBe(1000000);
    expect(await accountBalance("9900",end)).toBe(0);
    expect((await yearDossier(year,closed)).current?.postings.pairs).toHaveLength(2);
    expect((await assertGroupReady("2025-12")).every(l=>l.receivable===l.payable)).toBe(true);
    await expect(sql`insert into journal_entries(date,description,source_type) values ('2025-12-31','verboden','bank')`).rejects.toThrow("btw-eenheid");
    const revised=await advanceYear({year,stage:"draft",previous:reopened,input:input()});
    expect((await yearDossier(year,revised)).snapshot.tax).toBe(3268000);
  });
},180000);

it("elimineert rente, doorbelaste kosten, een correctie en het open deel van een lening",async()=>{
  const date="2026-03-20";
  const [h]=await as("H",()=>db.select().from(bankAccounts));
  const [a]=await as("A",()=>db.insert(bankAccounts).values({iban:"NL00TEST1234567891",name:"Werk A"}).returning(),"book");
  expect([h.companyId,a.companyId]).toEqual([ids.H,ids.A]);
  const transfers=async(n:number)=>{
    const [left]=await as("H",()=>db.insert(bankTransactions).values({date,bankAccountId:h.id,counterpartyIban:a.iban,amountCents:n}).returning(),"book");
    const [right]=await as("A",()=>db.insert(bankTransactions).values({date,bankAccountId:a.id,counterpartyIban:h.iban,amountCents:-n}).returning(),"book");
    return {sellerBank:left.id,buyerBank:right.id,date,amount:Math.abs(n),reference:"Bank "+n,reason:"Lening"};
  };
  await as("H",async()=>{
    const loan=await postPair({kind:"loan",buyerId:ids.A,...await transfers(-500000)});
    await postPair({kind:"payment",parentId:loan.id,...await transfers(200000)});
    const service={buyerId:ids.A,date,service:date,reason:"Interne proef"};
    await postPair({...service,kind:"interest",amount:12000,reference:"Rente"});
    await postPair({...service,kind:"cost",amount:20000,reference:"Kosten"});
    const old=await postPair({...service,kind:"cost",amount:1000,reference:"Kosten dubbel"});
    await postPair({kind:"reversal",date,reversalOf:old.id,reason:"Dubbel"});
  },"book");
  const {snapshot:{facts}}=await as("H",()=>yearDossier(2026));
  const r=consolidate(facts,{...input(),assessments:[],adjustments:[]});
  expect(r.issues).toEqual([]);
  expect(r.totals.find(t=>t.code==="0350")).toMatchObject({total:0,elimination:-300000});
  expect(r.totals.find(t=>t.code==="0950")).toMatchObject({total:0,elimination:300000});
  expect(r.totals.find(t=>t.code==="8510")).toMatchObject({total:0,elimination:12000});
  expect(r.totals.find(t=>t.code==="8520")).toMatchObject({total:0,elimination:20000});
  expect(r.removals.some(e=>e.kind==="fee")).toBe(false);
  expect(r.revenue).toBe(0);
  expect(r.tax).toBe(0);
  expect(r.assets).toBe(r.liabilities);
  expect(()=>consolidate(facts,{...input(),adjustments:[{company:ids.A,cents:10000,evidence:"rente"}]}))
    .toThrow("dubbeltelling");
});
