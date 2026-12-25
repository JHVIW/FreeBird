"use server";
import { z } from "zod";
import { run, fstr, fbool } from "@/lib/action";
import { AccessDenied } from "@/db/scope";
import { LedgerError } from "@/lib/ledger";
import { parseEur } from "@/lib/money";
import { advanceVat } from "@/lib/group-vat";

export async function vatStep(fd:FormData) {
  const num=(key:string)=>Number(fstr(fd,key));
  const year=num("year"),quarter=num("quarter");
  return run("close","/btw/eenheid?y="+year+"&q="+quarter,async()=>{
    try {
      const stage=z.enum(["concept","checked","frozen","filed","paid","correction"]).parse(fstr(fd,"stage"));
      const diff=fstr(fd,"difference");
      if (stage==="correction" && !/^-?\d+([.,]\d{1,2})?$/.test(diff)) throw new LedgerError("Vul het verschil in euro’s in.");
      await advanceVat({year,quarter,stage,previous:num("previous"),note:fstr(fd,"note"),reviewed:fbool(fd,"reviewed"),
        paymentId:num("paymentId")||undefined,differenceCents:diff?parseEur(diff)??undefined:undefined});
    } catch(e) {
      if(e instanceof LedgerError || e instanceof AccessDenied) throw e;
      throw new Error("Overgang mislukt. Controleer het tijdvak, de rechten en de boekingsgegevens.");
    }
  },"Het btw-dossier is bijgewerkt.");
}
