import { db } from "@/db";
import { postEntry } from "@/lib/ledger";
import { runDepreciation } from "@/lib/reports";
import { vatDossier } from "@/lib/group-vat";
import { yearDossier } from "@/lib/group-year";
import { consolidate, yearInput } from "@/lib/consolidation";
import { as, codes } from "./sample";
import { comparePeriods } from "./compare";
import reference from "../../tests/fixtures/fase-0.json";
import expected from "../../docs/fase-6/controle.voorbeeld.json";

export async function playYear(ids:Record<string,number>) {
  if(process.env.NODE_ENV!=="test") throw new Error("Alleen voor proeven.");
  for(const item of reference.quarter.external) await as(ids[item.entity],async()=>{
    const {code,baseCents:base,vatCents:vat}=item;
    const sale=code==="V21";
    await postEntry(db,{date:reference.quarter.date,sourceType:"memorial",description:"Proef "+item.entity,
      lines:[{accountCode:sale?"8000":"4800",amountCents:sale?-base:base},
        {accountCode:sale?"1500":"1530",amountCents:sale?-vat:vat},
        {accountCode:"1000",amountCents:(sale?1:-1)*(base+vat)}],
      vat:[{vatCode:code,baseCents:base,vatCents:vat,rateBp:2100,country:"NL"}]});
    await runDepreciation("2026-12");
  },"book");
}

export function sampleYear(ids:Record<string,number>) {
  return yearInput.parse({
    stakes:codes.slice(1).map(code=>({child:ids[code],method:"Kostprijs",value:111000,evidence:"Proef "+code})),
    weights:codes.map(code=>({company:ids[code],bp:2500})),agreement:"Proefafspraak",review:"Proefboekjaar",
  });
}

export async function compareSample(ids:Record<string,number>,raw:unknown=expected) {
  const {snapshot:vat}=await as(ids.H,()=>vatDossier({year:2026,quarter:1}));
  const {snapshot}=await as(ids.H,()=>yearDossier(2026));
  const year=consolidate(snapshot.facts,sampleYear(ids));
  return comparePeriods(raw,vat,year);
}
