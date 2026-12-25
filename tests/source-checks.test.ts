import { describe,expect,it } from "vitest";
import { inspectXaf } from "../scripts/phase4/xaf";
import { checkSignals, signals, type Signal } from "../scripts/phase4/controls";

function example(version:"3.2"|"4.0",amount="10.01") {
  const ns=version==="3.2"?"http://www.auditfiles.nl/XAF/3.2":"http://www.odb.belastingdienst.nl/Belastingdienst/BCPP/1.1/structures/XmlauditfileXAF_4.0";
  return `<auditfile xmlns="${ns}"><company><generalLedger>
    <ledgerAccount><accID>1000</accID><RGScode>BLimBanRba</RGScode></ledgerAccount>
    <ledgerAccount><accID>1100</accID><RGScode>BVorDebHad</RGScode></ledgerAccount>
    </generalLedger><transactions><linesCount>2</linesCount><totalDebit>10.01</totalDebit><totalCredit>10.01</totalCredit>
    <journal><transaction><trLine><accID>1000</accID><amnt>10.01</amnt><amntTp>D</amntTp></trLine>
    <trLine><accID>1100</accID><amnt>${amount}</amnt><amntTp>C</amntTp></trLine></transaction></journal>
    </transactions></company></auditfile>`;
}
async function* parts(s:string){for(let i=0;i<s.length;i+=7)yield s.slice(i,i+7);}
describe("XAF-broncontrole",()=>{
  for(const version of ["3.2","4.0"] as const) it("controleert de totalen van "+version,async()=>{
    expect(await inspectXaf(parts(example(version)))).toMatchObject({version,count:2,mapped:2,valid:true});
    expect(await inspectXaf(parts(example(version,"10.02")))).toMatchObject({totalsMatch:false,unbalanced:1,valid:false});
    expect(await inspectXaf(parts(example(version).replace("<accID>1100</accID><amnt>","<accID>9999</accID><amnt>"))))
      .toMatchObject({unknownAccounts:1,valid:false});
  });
  it("weigert DTD en niet-ondersteunde versies",async()=>{
    await expect(inspectXaf(parts("<!DOCTYPE auditfile>"+example("3.2")))).rejects.toThrow("DTD");
    await expect(inspectXaf(parts(example("3.2").replace("XAF/3.2","XAF/2.0")))).rejects.toThrow("XAF");
    await expect(inspectXaf(parts(example("3.2").replace("www.auditfiles.nl","example.org")))).rejects.toThrow("XAF");
    await expect(inspectXaf(parts(example("4.0").replace("<journal>","<journal></journal>")))).rejects.toThrow("buiten dagboek");
  });
});
describe("signalen bij de RGS MKB-controleonderwerpen",()=>{
  it("onderscheidt 33 ontbrekende metingen van gecontroleerde nulwaarden",()=>{
    expect(checkSignals({}).missing).toHaveLength(33);
    expect(checkSignals(Object.fromEntries(Object.keys(signals).map(k=>[k,0])))).toEqual({issues:[],missing:[]});
    expect(checkSignals({kas:100}).issues).toEqual([]);
  });
  for(const key of Object.keys(signals) as Signal[]) it(signals[key],()=>{
    const r=checkSignals({[key]:key==="kas"?-1:1});
    expect(r.issues).toEqual([key]);
    expect(r.missing).toHaveLength(32);
  });
});
