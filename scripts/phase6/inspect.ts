import { z } from "zod";
import { controlSql } from "@/db/control";
import type { Dossier } from "@/lib/group-vat";
import type { YearReport } from "@/lib/consolidation";
import { comparePeriods,review } from "./compare";

const request=z.object({year:z.int(),quarter:z.int().min(1).max(4),organizationId:z.int().positive(),
  unitId:z.int().positive()});

// Alleen de laatste gebeurtenissen uit dezelfde proefdatabase en organisatie.
export async function inspectPeriods(input:unknown,decision:unknown) {
  const {year,quarter,organizationId,unitId}=request.parse(input);
  const [r]=await controlSql`
    select current_database() as db,v.id as vat_id,v.stage as vat_stage,v.snapshot as vat,
        y.id as year_id,y.stage as year_stage,y.snapshot as annual
    from fiscal_units u
    cross join lateral (select * from group_vat_events where unit_id=u.id and year=${year}
      and quarter=${quarter} order by id desc limit 1) v
    cross join lateral (select * from group_year_events where organization_id=u.organization_id
      and year=${year} order by id desc limit 1) y
    where u.id=${unitId} and u.tax='BTW' and u.organization_id=${organizationId}
      and current_database() ~ '_(test|proef)$'`;
  if(!r) throw new Error("Geen passende dossiers in de proefdatabase.");
  const vat=r.vat as Dossier, annual=r.annual as YearReport;
  if(annual.facts.organizationId!==organizationId || vat.unitId!==unitId)
    throw new Error("Dossier en bron horen niet bij dezelfde groep.");
  const comparison=comparePeriods(input,vat,annual);
  if(!["filed","paid"].includes(r.vat_stage)) comparison.issues.push("Btw-dossier nog open of in correctie");
  if(r.year_stage!=="closed") comparison.issues.push("Boekjaar nog open of heropend");
  const assessment=review(decision,comparison);
  return {organizationId,unitId,vatEvent:r.vat_id,yearEvent:r.year_id,comparison,assessment};
}
