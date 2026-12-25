import { z } from "zod";
import { distribute, serviceCodes } from "./intercompany";
import { LedgerError } from "./ledger";

const id=z.int().positive(), cents=z.int().min(-999999999999).max(999999999999);
const text=z.string().trim().min(1).max(500), account=text.max(10);
const amount=cents.positive();
export const yearInput=z.strictObject({
  stakes:z.array(z.strictObject({child:id,method:text,value:cents.nonnegative(),evidence:text})).default([]),
  eliminations:z.array(z.strictObject({kind:z.enum(["dividend","participation","profit","other"]),
    debit:account,credit:account,amount,evidence:text})).default([]),
  adjustments:z.array(z.strictObject({company:id,cents:cents.refine(n=>n!==0),balanceAccount:account.optional(),evidence:text})).default([]),
  losses:z.array(z.strictObject({company:id,year:z.int().min(1900),available:amount,used:cents.nonnegative(),evidence:text})).default([]),
  assessments:z.array(z.strictObject({reference:text,amount:cents.nonnegative()})).default([]),
  weights:z.array(z.strictObject({company:id,bp:z.int().min(0).max(10000)})).default([]),
  agreement:z.string().trim().max(500).default(""),
  review:z.string().trim().max(500).default(""),
});
export type YearInput=z.infer<typeof yearInput>;
type Kind="asset"|"liability"|"equity"|"expense"|"revenue";
export type Trial={local:string;code:string;name:string;type:Kind;opening:number;movement:number};
export type Period={unit:number;label:string;representative:number|null;joined:string;from:string;until:string;evidence:string;result:number};
export type Book={id:number;label:string;name:string;trial:Trial[];periods:Period[];
  advance:{entry:number;date:string;amount:number;source:string}[];checks:string[];filed:number[]};
export type Holding={parent:number;child:number;bp:number;from:string;until:string|null};
export type PairSource={id:number;sellerId:number;buyerId:number;kind:string;date:string;amount:number;
  reference:string;parentId:number|null;reversalOf:number|null;sellerEntry:number;buyerEntry:number};
export type Facts={year:number;organizationId:number;books:Book[];ownership:Holding[];pairs:PairSource[];issues:string[]};
type Removal={kind:string;debit:string;credit:string;amount:number;evidence:string;pair?:number;child?:number};
type Row={code:string;name:string;type:Kind;values:number[];elimination:number;total:number;fiscal:number};

const rates:Readonly<Record<number,{threshold:number;lowBp:number;highBp:number;source:string}>>={
  2025:{threshold:20000000,lowBp:1900,highBp:2580,
    source:"https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/winst/vennootschapsbelasting/tarieven_vennootschapsbelasting"},
  2026:{threshold:20000000,lowBp:1900,highBp:2580,
    source:"https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/winst/vennootschapsbelasting/tarieven_vennootschapsbelasting"},
};
export function taxEstimate(year:number,base:number) {
  const table=rates[year];
  if (!table) return null;
  const profit=Math.max(base,0);
  const low=Math.min(profit,table.threshold);
  return Number((BigInt(low)*BigInt(table.lowBp)+BigInt(profit-low)*BigInt(table.highBp)+5000n)/10000n);
}

const pnl=(row:{type:Kind})=>row.type==="revenue"||row.type==="expense";
function sum<T>(items:T[],value:(item:T)=>number) {
  const n=items.reduce((a,b)=>a+value(b),0);
  if (!Number.isSafeInteger(n)) throw new LedgerError("Bedrag buiten het bereik van het jaaroverzicht.");
  return n;
}
export function consolidate(facts:Facts,input:YearInput) {
  const {year,books,ownership,pairs}=facts;
  const start=year+"-01-01",end=year+"-12-31",next=(year+1)+"-01-01";
  const memberIds=books.map(b=>b.id);
  const issues=[...facts.issues];
  const rows=new Map<string,Row>();
  const row=(code:string,name:string,type:Kind)=>{
    const r=rows.get(code)??{code,name,type,values:books.map(()=>0),elimination:0,total:0,fiscal:0};
    if(r.type!==type) issues.push("Tegenstrijdige rekeningsoort voor "+code);
    rows.set(code,r);
    return r;
  };
  const prior=row("PRIOR","Resultaat vorige jaren","equity");
  for (const [i,b] of books.entries()) {
    for(const a of b.trial) {
      const r=row(a.code,a.name,a.type);
      if(pnl(a)) prior.values[i]+=a.opening;
      r.values[i]+=a.movement+(pnl(a)?0:a.opening);
    }
    if(sum(b.trial,a=>a.opening+a.movement)!==0) issues.push(b.label+" · saldibalans sluit niet");
    issues.push(...b.checks.map(c=>b.label+" · "+c));
  }
  const terms=books.flatMap(b=>b.periods);
  const head=terms[0]?.representative??null;
  const owner=head===null?undefined:books.find(b=>b.id===head);
  const complete=!!owner && books.every(b=>b.periods.length===1 && b.periods[0].unit===terms[0].unit &&
    b.periods[0].from===start && b.periods[0].until===next && b.periods[0].representative===head);
  if(!complete) issues.push("Controleer de VPB-eenheid, de vertegenwoordiger en de voegingsperioden. Geen automatische verdeling.");
  const removals:Removal[]=[];
  function remove(e:Removal) {
    if(!e.amount) return;
    const dr=rows.get(e.debit),cr=rows.get(e.credit);
    if(!dr||!cr||dr===cr) throw new LedgerError("Controleer de twee groepsrekeningen van de eliminatie.");
    dr.elimination+=e.amount;
    cr.elimination-=e.amount;
    removals.push(e);
  }
  // Saldi vanaf de eerste boeking, opbrengsten en kosten alleen in het verslagjaar.
  const index=new Map(pairs.map(p=>[p.id,p]));
  for(const p of pairs) {
    const source=p.reversalOf?index.get(p.reversalOf):p;
    const root=source?.parentId?index.get(source.parentId):source;
    if(!source || !root) {issues.push("Ontbrekend bronpaar "+p.id);continue;}
    const amount=p.amount*(p.reversalOf?-1:1);
    const loan=root.kind==="loan";
    remove({kind:"saldo",pair:p.id,debit:loan?"0950":"1610",credit:loan?"0350":"1200",
      amount:source.parentId?-amount:amount,evidence:p.reference});
    if (p.date>=start && Object.hasOwn(serviceCodes,source.kind)) {
      const service=serviceCodes[source.kind as keyof typeof serviceCodes];
      remove({kind:source.kind,pair:p.id,debit:service.revenue,credit:service.expense,amount,evidence:p.reference});
    }
  }
  for(const code of ["0350","0950","1200","1610","8500","8510","8520","4400","4410","4420"]) {
    const r=rows.get(code);
    if(r && sum(r.values,n=>n)+r.elimination) issues.push("Verschil na onderlinge eliminatie op "+code);
  }
  const seen=new Set<number>();
  // De commerciële moeder volgt het eigendom, onafhankelijk van de fiscale eenheid.
  const parents=Array.from(new Set(ownership.map(o=>o.parent)));
  const parent=parents.length===1?parents[0]:null;
  if (books.length>1 && (!parent||!memberIds.includes(parent))) issues.push("Controleer de commerciële moeder en eigendomsstructuur");
  if(parent && head && parent!==head) issues.push("De commerciële moeder en de VPB-vertegenwoordiger verschillen. Beoordeel de structuur.");
  for(const stake of input.stakes) {
    if(!memberIds.includes(stake.child)||stake.child===parent||seen.has(stake.child)) throw new LedgerError("Ongeldige of dubbele deelneming.");
    seen.add(stake.child);
  }
  const investments=books.filter(b=>b.id!==parent).map(b=>{
    const links=ownership.filter(o=>o.child===b.id);
    const valid=!!parent&&links.length===1&&links[0].bp===10000&&links[0].from<=start&&(!links[0].until||links[0].until>end);
    const record=input.stakes.find(s=>s.child===b.id);
    const equity=b.trial.filter(a=>a.type==="equity");
    const capital=0-sum(equity,a=>a.opening+a.movement);
    if(!valid) issues.push(b.label+" · controleer belang, verwerving en deelnemingsperiode");
    if(!record) issues.push(b.label+" · waarderingsmethode en boekwaarde ontbreken");
    if(record && record.value!==capital) issues.push(b.label+" · verschil tussen boekwaarde en ingebracht vermogen vereist beoordeling");
    if(valid && record && record.value===capital) {
      for(const a of equity) remove({kind:"kapitaal",child:b.id,debit:a.code,credit:"0300",
        amount:-a.opening-a.movement,evidence:record.evidence});
    }
    return {child:b.id,capital,valid,value:record?.value??null};
  });
  for (const e of input.eliminations) remove(e);
  const totals=[...rows.values()].sort((a,b)=>a.code.localeCompare(b.code));
  for (const r of totals) r.fiscal=r.total=sum(r.values,n=>n)+r.elimination;
  if(rows.get("0300")?.total) issues.push("Deelnemingen op 0300 zijn nog niet volledig aangesloten");
  const contributions=books.map((b,i)=>{
    const commercial=0-sum(totals.filter(pnl),r=>r.values[i]);
    const joined=sum(b.periods,p=>p.result);
    return {company:b.id,commercial,joined,outside:commercial-joined};
  });
  const revenue=0-sum(totals.filter(r=>r.type==="revenue"),r=>r.total);
  const expenses=sum(totals.filter(r=>r.type==="expense"),r=>r.total);
  const commercial=revenue-expenses;
  const assets=sum(totals.filter(r=>r.type==="asset"),r=>r.total);
  const liabilities= commercial-sum(totals.filter(r=>r.type==="liability"||r.type==="equity"),r=>r.total);
  if(assets!==liabilities) issues.push("Geconsolideerde balans sluit niet");
  if(rows.get("9900")?.total) issues.push("Reeds geboekte VPB-last op 9900 vereist beoordeling");

  const requireDistinct=(keys:string[])=>{
    if(new Set(keys).size!==keys.length) throw new LedgerError("Dubbele bron of verdeelregel in het jaardossier.");
  };
  requireDistinct(input.losses.map(l=>l.company+"/"+l.year));
  const sourceKey=(ref:string)=>ref.toLowerCase().replace(/\s+/g," ").trim();
  requireDistinct(input.adjustments.map(a=>a.company+"/"+sourceKey(a.evidence)));
  const commercialRefs=new Set(removals.map(e=>sourceKey(e.evidence)));
  if(input.adjustments.some(a=>commercialRefs.has(sourceKey(a.evidence))))
    throw new LedgerError("Een fiscale correctie gebruikt dezelfde bron als een commerciële eliminatie. Controleer dubbeltelling.");
  requireDistinct(input.assessments.map(a=>a.reference));
  requireDistinct(input.weights.map(w=>String(w.company)));
  if([...input.adjustments,...input.losses,...input.weights].some(r=>!memberIds.includes(r.company)))
    throw new LedgerError("Kies een administratie uit deze groep.");
  for(const a of input.adjustments) {
    if(!a.balanceAccount) continue; // permanente correctie zonder balansverschil
    const account=rows.get(a.balanceAccount);
    if(!account || (account.type!=="asset" && account.type!=="liability"))
      throw new LedgerError("Kies een balansrekening voor het fiscale waarderingsverschil.");
    account.fiscal+=a.cents;
  }
  const valuation=sum(input.adjustments,a=>a.balanceAccount?a.cents:0);
  const additions=sum(input.adjustments,a=>a.cents);
  const beforeLosses=commercial+additions;
  const losses=sum(input.losses,l=>l.used);
  for(const l of input.losses) {
    if(l.year>=year || l.used>l.available) throw new LedgerError("Ongeldig verliesjaar of hoger bedrag dan beschikbaar.");
    const first=books.find(b=>b.id===l.company)?.periods[0]?.joined;
    if(first && l.year>=Number(first.slice(0,4))) issues.push("Beoordeel verliesjaar en voegingsdatum van de betreffende BV");
  }
  for(const c of contributions) {
    const used=sum(input.losses.filter(l=>l.company===c.company),l=>l.used);
    const profit=c.commercial+sum(input.adjustments.filter(a=>a.company===c.company),a=>a.cents);
    if(used>Math.max(0,profit)) issues.push("Beoordeel de winstsplitsing per BV vóór verliesverrekening");
  }
  const cap=100000000+Math.floor(Math.max(0,beforeLosses-100000000)/2);
  if(losses>Math.min(Math.max(0,beforeLosses),cap)) issues.push("Beoordeel de grens voor verliesverrekening");
  if(!input.review) issues.push("Bevestig de fiscale aansluiting, bijzondere posten en verliesverrekening");
  const taxable=beforeLosses-losses;
  const table=rates[year]??null;
  if(!table) issues.push("Geen gevalideerde tarieftabel voor "+year);
  const assessed=sum(input.assessments,a=>a.amount);
  const paid=sum(owner?.advance??[],p=>p.amount);
  if (paid<0||paid>assessed||books.some(b=>b.id!==head&&b.advance.length))
    issues.push("Controleer de voorlopige aanslagen en de betalingen op 1220 bij de vertegenwoordiger");
  const tax=complete && !issues.length?taxEstimate(year,taxable):null;
  const fiscalAssets=sum(totals.filter(r=>r.type==="asset"),r=>r.fiscal);
  const fiscalLiabilities=commercial+valuation-sum(totals.filter(r=>r.type==="liability"||r.type==="equity"),r=>r.fiscal);
  if(fiscalAssets!==fiscalLiabilities) throw new LedgerError("De fiscale balans sluit niet aan.");
  const allocation:{company:number;cents:number}[]=[];
  if(!input.agreement || input.weights.length!==books.length || sum(input.weights,w=>w.bp)!==10000)
    issues.push("Leg de goedgekeurde verdeelafspraak en voor elke BV een aandeel vast, samen 100%.");
  else if(tax!==null) {
    const split=tax?distribute(tax,input.weights.filter(w=>w.bp).map(w=>({buyerId:w.company,weight:w.bp}))):[];
    for(const id of memberIds) allocation.push({company:id,cents:split.find(s=>s.buyerId===id)?.amount??0});
    if(sum(allocation,a=>a.cents)!==tax) throw new LedgerError("Verdeling sluit niet aan.");
  }
  return {facts,memberIds,input,totals,removals,investments,contributions,commercial,revenue,expenses,assets,liabilities,
    fullUnit:complete,fiscalAssets,fiscalLiabilities,afterTax:tax===null?null:commercial-tax,
    advanceStatus:paid>assessed||paid<0?"review":paid===assessed?(paid?"paid":"none"):(paid?"partial":"open"),
    unpaidAssessments:assessed-paid,
    fiscalEquityAdjustment:valuation,additions,beforeLosses,losses,taxable,table,tax,allocation,assessed,paid,
    outstanding:tax===null?null:tax-paid,representative:head,issues:[...new Set(issues)]};
}
export type YearReport=ReturnType<typeof consolidate>;
