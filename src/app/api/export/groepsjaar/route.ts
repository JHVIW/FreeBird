import { protectedRoute } from "@/lib/request-scope";
import { yearDossier } from "@/lib/group-year";
import { z } from "zod";

export async function GET(req:Request) {
  return protectedRoute("export",async()=>{
    const params=new URL(req.url).searchParams;
    const parsed=z.object({year:z.coerce.number().int().min(2000).max(2099),id:z.coerce.number().int().positive()})
      .safeParse({year:params.get("year"),id:params.get("id")});
    if(!parsed.success) return new Response("Kies een opgeslagen versie.",{status:400});
    const {year,id}=parsed.data;
    const dossier=await yearDossier(year,id,true);
    return Response.json({format:"FreeBird-groepsjaar-1",currency:"EUR",unit:"cent",debitPositive:true,
      ratesInBasisPoints:true,untilExclusive:true,...dossier.current},{
      headers:{"Content-Disposition":'attachment; filename="groepsjaar-'+year+'-v'+id+'.json"'}});
  });
}
