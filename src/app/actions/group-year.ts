"use server";
import { z } from "zod";
import { run, fstr, fbool } from "@/lib/action";
import { LedgerError } from "@/lib/ledger";
import { parseEur } from "@/lib/money";
import { advanceYear } from "@/lib/group-year";

export async function yearAction(fd:FormData) {
  const num=(key:string)=>Number(fstr(fd,key));
  const year=num("year");
  return run("close","/groep?y="+year,async()=>{
    try {
      const stage=z.enum(["draft","approved","closed","reopened"]).parse(fstr(fd,"stage"));
      const fields=(prefix:string)=>Array.from(new Set(fd.keys())).filter(k=>k.startsWith(prefix+".")).map(k=>Number(k.slice(prefix.length+1)));
      const filled=(id:number,...names:string[])=>names.some(k=>fstr(fd,k+"."+id)!=="");
      const money=(key:string)=>{
        const raw=fstr(fd,key);
        if(!/^-?\d+([.,]\d{1,2})?$/.test(raw)) throw new LedgerError("Vul bedragen zonder duizendtallen en met maximaal twee decimalen in.");
        const n=parseEur(raw);
        if(n===null||!Number.isSafeInteger(n)) throw new LedgerError("Ongeldig bedrag.");
        return n;
      };
      const input=stage==="draft"?{
        stakes:fields("method").filter(id=>filled(id,"method","stake","evidence")).map(child=>({child,method:fstr(fd,"method."+child),
          value:money("stake."+child),evidence:fstr(fd,"evidence."+child)})),
        weights:fields("weight").filter(id=>fstr(fd,"weight."+id)).map(company=>({company,bp:money("weight."+company)})),
        assessments:fields("assessment").filter(id=>filled(id,"assessment","assessed")).map(id=>({
          reference:fstr(fd,"assessment."+id),amount:money("assessed."+id)})),
        losses:fields("lossYear").filter(id=>filled(id,"lossYear","available","used","lossRef")).map(id=>({
          company:num("lossCompany."+id),year:num("lossYear."+id),available:money("available."+id),
          used:money("used."+id),evidence:fstr(fd,"lossRef."+id)})),
        adjustments:fields("correction").filter(id=>filled(id,"correction","document","balance")).map(id=>({
          company:num("for."+id),cents:money("correction."+id),evidence:fstr(fd,"document."+id),
          ...(fstr(fd,"balance."+id)?{balanceAccount:fstr(fd,"balance."+id)}:{})})),
        eliminations:fields("amount").filter(id=>filled(id,"amount","debit","credit","source")).map(id=>({
          kind:z.enum(["dividend","participation","profit","other"]).parse(fstr(fd,"kind."+id)),
          amount:money("amount."+id),debit:fstr(fd,"debit."+id),credit:fstr(fd,"credit."+id),evidence:fstr(fd,"source."+id)})),
        agreement:fstr(fd,"agreement"),review:fstr(fd,"review"),
      }:undefined;
      await advanceYear({year,stage,previous:num("previous"),note:fstr(fd,"note"),confirmed:fbool(fd,"confirmed"),input});
    } catch(e) {
      if(e instanceof LedgerError) throw e;
      if(e instanceof z.ZodError) throw new LedgerError("Controleer bedragen, jaartallen en bewijsverwijzingen van de ingevulde regels.");
      throw new LedgerError("Jaarstap mislukt. Controleer bevoegdheden, eerdere afsluitingen en de laatste versie.");
    }
  },"Jaardossier bijgewerkt.");
}
