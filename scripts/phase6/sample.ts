import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { controlSql as admin } from "@/db/control";
import { inScope, type Permission } from "@/db/scope";
import { sha256 } from "@/lib/crypto";
import { setSetting } from "@/lib/settings";
import { configure } from "../phase1/configure";
import rights from "../../docs/fase-1/rechten.voorbeeld.json";
import example from "../../docs/fase-0/aansluitstaat.json";
import type { Batch, Mapping } from "./source";

// Kleine geldige PDF met vaste inhoud voor een reproduceerbare bestandscontrole.
export function samplePdf(label:string) {
  const stream="BT /F1 14 Tf 40 700 Td (Proef "+label+") Tj ET\n";
  const objects=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length "+stream.length+" >>\nstream\n"+stream+"endstream"];
  let body="%PDF-1.4\n", xref="xref\n0 6\n0000000000 65535 f \n";
  for(const [i,obj] of objects.entries()) {
    xref+=String(body.length).padStart(10,"0")+" 00000 n \n";
    body+=(i+1)+" 0 obj\n"+obj+"\nendobj\n";
  }
  return Buffer.from(body+xref+"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n"+body.length+"\n%%EOF\n");
}
export const codes=["H","A","B","C"];
export const mapping:Mapping={organizationId:1,date:"2026-01-01",companies:codes.map(code=>({
  code,system:"Proef",sourceId:"bron-"+code,exportRef:"slot-2025-"+code,
}))};
export const sample:Batch={...mapping,format:"FreeBird-opening-1",companies:mapping.companies.map((link,index)=>{
  const {code}=link, parent=code==="H";
  const gl:Record<string,number>={"1000":100000,"1100":10000,"0200":24000,"0210":-6000,
    "1600":-5000,"1550":-2000,"0800":parent?-484000:-111000};
  if(parent) {gl["0300"]=333000;gl["1200"]=30000;} else gl["1610"]=-10000;
  return {...link,series:code,next:42,
    controls:{debit:parent?497000:134000,credit:parent?497000:134000,vat:-2000,
      nextInvoice:code+"-2026-0042",sales:1,purchases:1,assets:1},
    balances:Object.entries(gl).map(([account,cents])=>({account,cents})),
    banks:[{iban:"NL00TEST123456789"+index,cents:100000,name:"Testbank "+code}],
    items:(["sale","purchase"] as const).map(side=>({
      side,id:side+"-1",contact:side,name:side+" "+code,number:side==="sale"?code+"-2025-0099":"INK-100",
      date:"2025-12-15",due:"2026-01-14",total:side==="sale"?12100:6050,
      vat:side==="sale"?2100:1050,paid:side==="sale"?2100:1050,pdf:sha256(samplePdf(code+" "+side)),
    })),
    assets:[{id:"A1",name:"Inventaris",date:"2025-07-01",cost:24000,residual:0,months:24,history:Array(6).fill(1000)}],
    current:parent?["A","B","C"].map(other=>({id:"rc-"+other,other,cents:10000})):[{id:"rc-"+code,other:"H",cents:-10000}],
  };
})};

export async function companies() {
  const ids:Record<string,number>={};
  for(const r of await admin`select id,code from companies`) ids[r.code]=r.id;
  return ids;
}
export function as<T>(companyId:number,fn:()=>Promise<T>,permission:Permission="read") {
  return inScope({origin:"web",userId:1,version:2,companyId,permission},async()=>await fn());
}

export async function setupSample() {
  if(process.env.NODE_ENV!=="test" || !process.env.DATA_DIR) throw new Error("Alleen voor de testomgeving.");
  await admin`update companies set code='H' where id=1`;
  await admin`insert into users(login,password_hash) values ('beheerder','test')`;
  const profile=structuredClone(example);
  for(const u of profile.units) {
    Object.assign(u,{representative:"H",filingNumber:"000000000B01",period:u.tax==="BTW"?"kwartaal":"jaar"});
    for(const m of u.members) Object.assign(m,{from:"2025-01-01",evidence:"proef "+u.tax});
  }
  for(const o of profile.ownership) Object.assign(o,{from:"2025-01-01",shareBp:10000});
  await configure(profile,rights);
  const ids=await companies();
  for(const c of sample.companies) {
    const id=ids[c.code];
    await as(id,()=>setSetting("company",{country:"NL"}),"manage");
    const dir=path.join(process.env.DATA_DIR,"companies",String(id),"files","opening");
    await mkdir(dir,{recursive:true});
    for(const i of c.items) await writeFile(path.join(dir,i.pdf+".pdf"),samplePdf(c.code+" "+i.side),{flag:"wx"});
  }
  return ids;
}
