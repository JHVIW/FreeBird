"use server";
import { z } from "zod";
import { fstr, run } from "@/lib/action";
import { AccessDenied } from "@/db/scope";
import { createAgreement, monthDates, postPair } from "@/lib/intercompany";
import { LedgerError } from "@/lib/ledger";
import { parseEur } from "@/lib/money";

function positive(value:string) {
  if (!/^\d+([.,]\d{1,2})?$/.test(value)) throw new LedgerError("Gebruik maximaal twee decimalen en geen duizendtallenpunten.");
  const amount = parseEur(value);
  if (!amount || amount<=0) throw new LedgerError("Vul een positief bedrag of percentage in.");
  return amount;
}

export async function intercompanyAction(fd:FormData) {
  const field = (name:string)=>fstr(fd,name);
  const number = (name:string)=>Number(field(name));
  const month = field("month");
  return run("book","/onderling?month="+encodeURIComponent(month),async()=>{
    try {
      monthDates(month);
      const mode=field("operation");
      const reason=field("reason"), reference=field("reference"), date=field("date");
      if (mode==="agreement") {
        const parts = Array.from(fd.keys()).filter(k=>k.startsWith("weight-") && field(k) && !/^0+([,.]0+)?$/.test(field(k)))
          .map(k=>({buyerId:Number(k.slice(7)),weight:positive(field(k))}));
        await createAgreement({reference, basis:reason, kind:z.enum(["fee","cost","interest"]).parse(field("kind")),
          total:positive(field("amount")),start:field("start"),end:field("end")||undefined,parts});
        return {ok:"Afspraak opgeslagen. Bekijk de voorstellen voor de gekozen maand."};
      }
      if (mode==="contract") {
        await postPair({kind:"contract",month,agreementId:number("agreement")});
      } else {
        if (!date.startsWith(month+"-")) throw new LedgerError("Kies een boekdatum in de getoonde maand.");
        if (mode==="reversal") {
          await postPair({kind:"reversal",date,reason,reversalOf:number("pair")});
        } else if (mode==="loan" || mode==="payment") {
          const values={amount:positive(field("amount")),sellerBank:number("sellerBank"),buyerBank:number("buyerBank"),
            reference,reason,date};
          if (mode==="loan") await postPair({kind:"loan",buyerId:number("buyer"),...values});
          else await postPair({kind:"payment",parentId:number("pair"),...values});
        } else if (mode==="manual") {
          await postPair({kind:z.enum(["fee","cost","interest"]).parse(field("kind")),buyerId:number("buyer"),
            service:field("service"),date,reference,reason,amount:positive(field("amount"))});
        } else throw new LedgerError("Kies een geldige handeling.");
      }
      return {ok:"Beide journaalposten zijn vastgelegd."};
    } catch (e) {
      if (e instanceof AccessDenied || e instanceof LedgerError) throw e;
      if (e instanceof z.ZodError) throw new Error("Controleer de datums, referentie, onderbouwing en bedragen.");
      throw new Error("De opdracht kon niet worden verwerkt. Controleer de gekoppelde administraties en probeer opnieuw.");
    }
  });
}
