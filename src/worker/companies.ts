import { bookSql, serviceQuery } from "@/db/runtime";
import { inScope } from "@/db/scope";

export async function forEachCompany(
  work: (companyId: number) => Promise<void>,
  report = (companyId: number, error: unknown) => console.error("Workerfout in administratie", companyId, error),
) {
  const companies = await serviceQuery`select id from companies where active order by id`;
  for (const { id } of companies) {
    try {
      // De transactie houdt alleen het slot vast. Elke taak heeft eigen transacties.
      await bookSql.begin(async tx => {
        const [row] = await tx`select pg_try_advisory_xact_lock(72003,${id}::int) as acquired`;
        if (row.acquired) await inScope({ companyId: id, origin: "worker" }, () => work(id));
      });
    } catch (e) { report(id, e); }
  }
}
