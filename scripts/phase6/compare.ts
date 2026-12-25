import { z } from "zod";
import type { Dossier } from "@/lib/group-vat";
import type { YearReport } from "@/lib/consolidation";

const amounts=z.record(z.string().min(1),z.int());
const source=z.strictObject({
  organizationId:z.int().positive(),unitId:z.int().positive(),
  year:z.int(),quarter:z.int().min(1).max(4),reference:z.string().trim().min(1),
  books:z.record(z.string().min(1),amounts),group:amounts,
});
type Values=Record<string,number>;
type Vat=Dossier["group"];

function figures(v:Vat,commercial:number) {
  const values:Values={commercial,payableRounded:v.payableRounded*100};
  for(const r of v.rubrieken) {
    if(r.baseCents!==null) values[r.code+".base"]=r.baseCents;
    if(r.vatCents!==null) values[r.code+".vat"]=r.vatCents;
  }
  return values;
}

// Onafhankelijke brontotalen. Een ontbrekend bedrag blijft zichtbaar, ook waar nul werd verwacht.
export function comparePeriods(raw:unknown,vat:Dossier,year:YearReport) {
  const plan=source.parse(raw);
  if(plan.organizationId!==year.facts.organizationId || plan.unitId!==vat.unitId ||
     plan.year!==year.facts.year || plan.year!==vat.year || plan.quarter!==vat.quarter)
    throw new Error("Periode wijkt af van de bron.");
  const issues=[...year.issues,...vat.members.flatMap(m=>m.blockers.map(b=>m.code+" · "+b))];
  const books=new Map<string,Values>();
  for(const b of year.facts.books) {
    const member=vat.members.find(m=>m.id===b.id && m.code===b.label);
    const contribution=year.contributions.find(c=>c.company===b.id);
    if(!member || !contribution || books.has(b.label)) issues.push(b.label+" · ontbrekende of dubbele bijdrage");
    else books.set(b.label,figures(member.amounts,contribution.commercial));
  }
  if(vat.members.length!==books.size || !books.size) issues.push("Deelnemers van kwartaal en jaar verschillen.");
  const group:Values={...figures(vat.group,year.commercial),assets:year.assets,liabilities:year.liabilities,
    fiscalAssets:year.fiscalAssets,fiscalLiabilities:year.fiscalLiabilities,beforeLosses:year.beforeLosses,
    revenue:year.revenue,pairs:year.facts.pairs.length};
  if(year.tax!==null) group.tax=year.tax;
  else issues.push("Geen VPB-berekening.");
  function compare(entity:string,expected:Values,actual:Values) {
    return [...new Set([...Object.keys(expected),...Object.keys(actual)])].sort().map(field=>{
      const a=Object.hasOwn(actual,field)?actual[field]:null;
      const e=Object.hasOwn(expected,field)?expected[field]:null;
      const difference=a===null||e===null?null:a-e;
      if(difference!==0) issues.push(entity+" · "+field);
      return {entity,field,expected:e,actual:a,difference};
    });
  }
  const lines=compare("groep",plan.group,group);
  for(const code of new Set([...Object.keys(plan.books),...books.keys()])) {
    if(!Object.hasOwn(plan.books,code)||!books.has(code)) issues.push(code+" · BV ontbreekt");
    lines.push(...compare(code,Object.hasOwn(plan.books,code)?plan.books[code]:{},books.get(code)??{}));
  }
  return {reference:plan.reference,year:plan.year,quarter:plan.quarter,lines,issues};
}

const evidence=z.string().trim().min(1);
const approval=z.strictObject({name:evidence,at:z.iso.datetime({offset:true}),reference:evidence});
const checks=["source","restore","documents","replay","rights","pairs","taxReview","suite","build","fallback","training"] as const;
const record=z.strictObject({
  synthetic:z.boolean(),reference:evidence,
  checks:z.partialRecord(z.enum(checks),z.strictObject({passed:z.boolean(),reference:evidence})),
  issues:z.array(z.strictObject({cause:evidence,owner:evidence,solution:evidence.nullable(),retest:evidence.nullable()})),
  bookkeeper:approval.nullable(),accountant:approval.nullable(),director:approval.nullable(),
});

// Alleen een overzicht voor besluitvorming. Dit commando kan niets inschakelen.
export function review(raw:unknown,comparison:ReturnType<typeof comparePeriods>) {
  const r=record.parse(raw), blockers=[...comparison.issues];
  if(r.synthetic) blockers.push("Fictieve proefgegevens");
  if(r.reference!==comparison.reference) blockers.push("Andere bronversie");
  for(const key of checks) {
    if(!r.checks[key]) blockers.push("Bewijs ontbreekt · "+key);
    else if(!r.checks[key].passed) blockers.push("Controle mislukt · "+key);
  }
  for(const i of r.issues) if(!i.solution || !i.retest) blockers.push(i.owner+" · "+i.cause);
  for(const k of ["bookkeeper","accountant","director"] as const) if(!r[k]) blockers.push("Akkoord ontbreekt · "+k);
  if(r.director && [r.bookkeeper,r.accountant].some(a=>a && Date.parse(a.at)>Date.parse(r.director!.at)))
    blockers.push("Directiebesluit vóór controle");
  return {blockers,decision:blockers.length?"geblokkeerd":"gereed voor handmatige beoordeling"};
}
