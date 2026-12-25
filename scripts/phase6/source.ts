import { z } from "zod";
import { addMonths } from "@/lib/dates";
import { accountsFor } from "@/lib/chart";
import { sha256 } from "@/lib/crypto";

const key = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/);
const text = z.string().trim().min(1).max(200);
const money = z.int().min(-999999999999).max(999999999999);
const source = { code:key, system:key, sourceId:key, exportRef:key };
const header = { organizationId:z.int().positive(), date:z.iso.date().regex(/^20\d\d-01-01$/) };
const map = z.strictObject({ ...header, companies:z.array(z.strictObject(source)).min(1) });
const item = z.strictObject({
  id:key, side:z.enum(["sale","purchase"]), number:text.max(30), contact:key, name:text,
  date:z.iso.date(), due:z.iso.date(), total:money.positive(), paid:money.nonnegative(),
  vat:money.nonnegative(), pdf:z.string().regex(/^[a-f0-9]{64}$/),
});
const company = z.strictObject({
  ...source, series:z.string().regex(/^([A-Z][A-Z0-9]{0,9})?$/), next:z.int().min(1).max(2147483646),
  controls:z.strictObject({
    debit:money.nonnegative(), credit:money.nonnegative(), vat:money,
    nextInvoice:text, sales:z.int().nonnegative(), purchases:z.int().nonnegative(), assets:z.int().nonnegative(),
  }),
  balances:z.array(z.strictObject({account:z.string().regex(/^\d{4}$/), cents:money})).min(1),
  banks:z.array(z.strictObject({iban:z.string().regex(/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/), cents:money, name:text})),
  items:z.array(item),
  assets:z.array(z.strictObject({id:key,name:text,date:z.iso.date(),cost:money.positive(),
    residual:money.nonnegative(),months:z.int().min(1).max(1200),history:z.array(money.nonnegative()).max(1200)})),
  current:z.array(z.strictObject({id:key,other:key,cents:money.refine(n=>n!==0)})),
});
const schema = z.strictObject({format:z.literal("FreeBird-opening-1"), ...header, companies:z.array(company).min(1)});
export type Batch = z.infer<typeof schema>;
export type Company = Batch["companies"][number];
export type Mapping = z.infer<typeof map>;

function unique(keys:string[],field:string) {
  if(new Set(keys).size!==keys.length) throw new Error("Dubbel in bron: "+field);
}
export function sum(numbers:number[]) {
  return numbers.reduce((a,b)=>{
    if(!Number.isSafeInteger(a+b)) throw new Error("Controletotaal te groot.");
    return a+b;
  },0);
}
export function sequence(c:Company,date:string) {
  const year=date.slice(0,4);
  return {key:"invoice-"+year+(c.series?"-"+c.series:""),
    number:(c.series?c.series+"-":"")+year+"-"+String(c.next).padStart(4,"0")};
}

export function validate(raw:unknown,mapping:unknown) {
  const batch=schema.parse(raw), plan=map.parse(mapping);
  const {date,companies}=batch;
  unique(plan.companies.map(c=>c.code),"koppeltabel");
  unique(companies.map(c=>c.code),"BV");
  unique(companies.map(c=>JSON.stringify([c.system,c.sourceId])),"bronadministratie");
  unique(companies.flatMap(c=>c.banks.map(b=>b.iban)),"IBAN");
  if(date!==plan.date || batch.organizationId!==plan.organizationId || companies.length!==plan.companies.length)
    throw new Error("Organisatie, datum of aantal wijkt af van koppeltabel.");
  const allowed=accountsFor(true).filter(a=>["asset","equity","liability"].includes(a.type)
    && !["0350","0950","1998"].includes(a.code));
  for (const c of companies) {
    const fail=(field:string):never=>{throw new Error(c.code+" · broncontrole mislukt voor "+field);};
    const link=plan.companies.find(l=>l.code===c.code);
    if(!link || link.system!==c.system || link.sourceId!==c.sourceId || link.exportRef!==c.exportRef) fail("koppeltabel");
    unique(c.balances.map(a=>a.account),"grootboek");
    unique(c.items.map(i=>i.id),"open post");
    unique(c.items.map(i=>i.side==="sale"?"s:"+i.number:JSON.stringify([i.contact,i.number])),"factuurnummer");
    unique(c.assets.map(a=>a.id),"activum");
    unique(c.current.map(p=>p.id),"rekening-courant");
    if(c.balances.some(l=>!allowed.some(a=>a.code===l.account))) fail("niet ondersteunde balansrekening");
    const balance=(account:string)=>c.balances.find(a=>a.account===account)?.cents??0;
    const contacts=new Map<string,string>();
    for(const i of c.items) {
      if(i.date>=date || i.due<i.date || i.total<=i.paid || i.vat>i.total ||
        (contacts.has(i.contact) && contacts.get(i.contact)!==i.name)) fail("open post "+i.id);
      if(i.side==="sale" && i.number.startsWith((c.series?c.series+"-":"")+date.slice(0,4)+"-"))
        fail("overlap nieuwe factuurserie");
      contacts.set(i.contact,i.name);
    }
    const sales=c.items.filter(i=>i.side==="sale"), purchases=c.items.filter(i=>i.side==="purchase");
    for(const a of c.assets) {
      let months=0;
      while(months<a.months && addMonths(a.date,months)<date) months++;
      const booked=sum(a.history);
      if(!months || a.residual>a.cost || months!==a.history.length || booked>a.cost-a.residual ||
          (months===a.months && booked!==a.cost-a.residual)) fail("afschrijvingen "+a.id);
    }
    for(const p of c.current) {
      const other=companies.find(o=>o.code===p.other);
      if(other===c || !other?.current.some(q=>q.other===c.code && q.id===p.id && q.cents===-p.cents))
        fail("tegenpartij "+p.id);
    }
    const t=c.controls;
    const debit=sum(c.balances.map(b=>Math.max(0,b.cents)));
    const credit=sum(c.balances.map(b=>Math.max(0,-b.cents)));
    if(debit!==credit || debit!==t.debit || credit!==t.credit) fail("balanstotaal");
    if(sum(c.banks.map(b=>b.cents))!==balance("1000")) fail("bank");
    if(sales.length!==t.sales || sum(sales.map(i=>i.total-i.paid))!==balance("1100")) fail("debiteuren");
    if(purchases.length!==t.purchases || sum(purchases.map(i=>i.paid-i.total))!==balance("1600")) fail("crediteuren");
    if(c.assets.length!==t.assets || sum(c.assets.map(a=>a.cost))!==balance("0200") ||
       -sum(c.assets.flatMap(a=>a.history))!==balance("0210")) fail("activa");
    if(sum(c.balances.filter(b=>b.account.startsWith("15")).map(b=>b.cents))!==t.vat) fail("btw");
    if(sum(c.current.map(p=>Math.max(0,p.cents)))!==balance("1200") ||
       sum(c.current.map(p=>Math.min(0,p.cents)))!==balance("1610")) fail("rekening-courant");
    if(sequence(c,date).number!==t.nextInvoice) fail("nummerstand");
  }
  return {batch,digest:sha256(JSON.stringify(batch))};
}
