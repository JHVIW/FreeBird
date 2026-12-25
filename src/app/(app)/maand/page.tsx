import { monthOverview } from "@/lib/month";
import { addMonths, today } from "@/lib/dates";
import { formatEur } from "@/lib/money";
import { Flash, Kpi, Money, Top } from "@/components/ui";
import { type SP, str } from "@/lib/sp";
import { lockMonth } from "../../actions/month";
import { administrationsFor } from "@/lib/administrations";
import { requestScope } from "@/lib/request-scope";

export const metadata = { title: "Maandafsluiting" };

export default async function MonthPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const requested = str(sp.month) ?? "";
  const month = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(requested) ? requested : addMonths(today(), -1).slice(0,7);
  const scope = await requestScope("read");
  const { memberships } = await administrationsFor(scope);
  const canClose = memberships.some(m => m.id === scope.companyId && m.can_close);
  const { report: r, closure, bankOpen, receiptsOpen, ended, lockedThrough } = await monthOverview(month);
  const locked = !!lockedThrough && lockedThrough >= month;
  const ready = ended && !bankOpen && !receiptsOpen && !r.difference;
  const label = new Intl.DateTimeFormat("nl-NL", { month: "long", year: "numeric" }).format(new Date(month + "-01T12:00:00"));
  return <>
    <Top title="Maandafsluiting" sub={label}>
      <form className="row" method="get">
        <input aria-label="Maand" type="month" name="month" required defaultValue={month} />
        <button className="btn">Tonen</button>
      </form>
    </Top>
    <Flash sp={sp} />
    <div className="kpis">
      <Kpi label="Omzet" value={formatEur(r.revenue)} />
      <Kpi label="Kosten" value={formatEur(r.costs)} />
      <Kpi label="Maandresultaat" value={formatEur(r.result)} tone={r.result < 0 ? "neg" : "pos"} />
      <Kpi label="Banksaldo grootboek" value={formatEur(r.bank)} />
    </div>
    <div className="split">
      <section className="card">
        <div className="ch"><h2>Proefbalans</h2></div>
        <div style={{overflowX:"auto"}}><table className="t">
          <thead><tr><th>Rekening</th><th>Groep</th><th className="r">Mutatie</th><th className="r">Eindsaldo</th></tr></thead>
          <tbody>{r.rows.map(a => <tr key={a.code}>
            <td>{a.code} {a.name}</td><td>{a.group}</td><td className="r"><Money cents={a.change}/></td><td className="r"><Money cents={a.cents}/></td>
          </tr>)}
          <tr className="total"><td colSpan={3}>Verschil</td><td className="r"><Money cents={r.difference}/></td></tr></tbody>
        </table></div>
        <p className="cb muted small">Debet is positief, credit is negatief. Het eindsaldo omvat alle boekingen tot en met deze maand.</p>
      </section>
      <aside className="stack">
        <section className="card">
          <div className="ch"><h2>Balans en open posten</h2></div>
          <table className="t"><tbody>
          {Object.entries({ "Debiteuren": r.receivable, "Crediteuren": r.payable, "Inventaris na afschrijving": r.equipment,
            "Activa": r.assets, "Schulden": r.liabilities, "Eigen vermogen incl. resultaat": r.equity }).map(([name,value]) =>
              <tr key={name}><td>{name}</td><td className="r"><Money cents={value}/></td></tr>)}
          </tbody></table>
        </section>
        <section className="card">
          <div className="ch"><h2>{locked ? "Intern afgesloten" : "Controle"}</h2></div>
          <div className="cb stack">
            <div className="spread">Open bankmutaties <strong>{bankOpen}</strong></div>
            <div className="spread">Open gedateerde bonnen <strong>{receiptsOpen}</strong></div>
            {locked ? <p>{closure ? "Vastgelegd door " + closure.actor + " op " + closure.closedAt.toLocaleDateString("nl-NL") :
              "Gesloten tot en met " + lockedThrough}.</p> : !ended ? <p>De maand loopt nog.</p> :
              !ready ? <p>Verwerk de open punten vóór de afsluiting.</p> :
              !canClose ? <p>Je hebt geen afsluitrecht.</p> :
              <form action={lockMonth} className="stack">
                <input type="hidden" name="month" value={month} />
                <p>Dit stopt boekingen tot en met {label}, ook voor eerdere maanden. Verwerk eerst alle afsluitposten. De btw-aangifte blijft apart.</p>
                <label><input type="checkbox" required name="confirmed" /> Ik heb de saldi gecontroleerd.</label>
                <button className="btn pri">Afsluiten t/m {label}</button>
              </form>}
          </div>
        </section>
      </aside>
    </div>
  </>;
}
