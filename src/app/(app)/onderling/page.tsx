import { AccessDenied } from "@/db/scope";
import { labels, monthDates, proposals, reconciliation } from "@/lib/intercompany";
import { requestScope } from "@/lib/request-scope";
import { today } from "@/lib/dates";
import { formatEur } from "@/lib/money";
import { Flash, Kpi, Top } from "@/components/ui";
import { type SP, str } from "@/lib/sp";
import { intercompanyAction } from "../../actions/intercompany";

export const metadata = { title:"Onderlinge boekingen" };

function Details({amount=true}:{amount?:boolean}) {
  return <>
    <label className="field">Referentie<input name="reference" maxLength={80} required /></label>
    {amount && <label className="field">Bedrag in euro<input name="amount" inputMode="decimal" placeholder="0,00" required /></label>}
    <label className="field">Onderbouwing of dossierverwijzing<input name="reason" maxLength={500} required /></label>
  </>;
}

function Kind() {
  return <label className="field">Soort<select name="kind">
    <option value="fee">Managementfee · 8500 / 4400</option>
    <option value="cost">Kostendeling · 8520 / 4420</option>
    <option value="interest">Rente · 8510 / 4410</option>
  </select></label>;
}

export default async function IntercompanyPage({searchParams}:{searchParams:SP}) {
  const sp=await searchParams;
  const requested=str(sp.month) ?? "";
  const month=/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(requested) ? requested : today().slice(0,7);
  const {start,end}=monthDates(month);
  const scope=await requestScope("read");
  const own=scope.companyId;
  let report;
  try { report=await reconciliation(month); }
  catch(e) {
    if (!(e instanceof AccessDenied)) throw e;
    return <><Top title="Onderlinge boekingen" sub="Geen toegang tot gekoppelde boekingen" />
      <p>Hiervoor zijn groepsrechten voor onderlinge boekingen en boekrechten in beide administraties nodig.</p></>;
  }
  const {members,history,positions,issues,matrix,banks}=report;
  const name=(id:number)=>members.find(m=>m.id===id)?.code;
  const other=members.filter(m=>m.id!==own);
  const items=await proposals(month);
  const reversed=new Set(history.map(p=>p.reversalOf));
  const pending=items.filter(i=>!i.pair);
  const outstanding=positions.filter(p=>p.open>0 && p.pair.sellerId===own);
  const action=(operation:string)=><>
    <input type="hidden" name="operation" value={operation}/>
    <input type="hidden" name="month" value={month}/>
  </>;
  const buyer=<label className="field">Tegenpartij<select required name="buyer" defaultValue="">
    <option value="" disabled>Kies administratie</option>
    {other.map(m=><option key={m.id} value={m.id}>{m.name} ({m.code})</option>)}
  </select></label>;
  const date=<label className="field">Boekdatum<input type="date" name="date" min={start} max={end} required /></label>;
  function bankOptions(fromSeller:boolean,loan:boolean) {
    const sign=fromSeller!==loan ? 1 : -1;
    return <label className="field">{fromSeller?"Bankmutatie eigen administratie":"Bankmutatie tegenpartij"}
      <select name={fromSeller?"sellerBank":"buyerBank"} required defaultValue="">
        <option value="" disabled>Kies een open mutatie</option>
        {banks.filter(b=>(b.company===own)===fromSeller).flatMap(b=>b.items.filter(t=>sign*t.amount>0).map(t=>
          <option value={t.id} key={t.id}>{name(b.company)} · {t.date} · {formatEur(t.amount)} · {t.name} · #{t.id}</option>))}
      </select>
    </label>;
  }
  return <>
    <Top title="Onderlinge boekingen" sub={<>Boeken vanuit {name(own)} · Saldi tot en met {end}</>}>
      <form className="row" method="get">
        <input aria-label="Maand" type="month" name="month" defaultValue={month} required />
        <button className="btn">Tonen</button>
      </form>
    </Top>
    <Flash sp={sp}/>
    <div className="kpis">
      <Kpi label="Openstaande vorderingen" value={formatEur(outstanding.reduce((n,r)=>n+r.open,0))}/>
      <Kpi label="Openstaande schulden" value={formatEur(positions.filter(p=>p.pair.buyerId===own).reduce((n,r)=>n+r.open,0))}/>
      <Kpi label="Voorstellen te verwerken" value={pending.length}/>
      <Kpi label="Controlepunten in de groep" value={issues.length} tone={issues.length?"neg":"pos"}/>
    </div>
    <div className="stack">
      <section className="card">
        <div className="ch"><h2>Maandvoorstellen van {name(own)}</h2></div>
        {!items.length ? <p className="cb muted">Er zijn voor deze maand geen uitgaande afspraken. Voeg hieronder een afspraak toe.</p> :
          <div style={{overflowX:"auto"}}><table className="t">
            <thead><tr><th>Afspraak</th><th>Ontvanger</th><th>Aandeel</th><th className="r">Bedrag</th><th>Verwerking</th></tr></thead>
            <tbody>{items.map(({agreement:a,pair,blocked})=><tr key={a.id}>
              <td>{a.reference} · {labels[a.kind]}<div className="small muted">{a.basis} · {a.revenue} / {a.expense}</div></td>
              <td>{name(a.buyerId)}</td><td>{a.weight/100}% van {formatEur(a.total)}</td><td className="r">{formatEur(a.amount)}</td>
              <td>{pair ? (reversed.has(pair.id)?"Tegengeboekt":"Geboekt · #"+pair.id) : blocked ? <span className="small">{blocked}</span> :
                <form action={intercompanyAction}>{action("contract")}<input type="hidden" name="agreement" value={a.id}/>
                  <button className="btn sm pri">Boek beide zijden</button></form>}</td>
            </tr>)}</tbody>
          </table></div>}
      </section>
      <section className="card">
        <div className="ch"><h2>Nieuwe boeking vanuit {name(own)}</h2></div>
        <div className="cb stack">
          <p className="muted small">Gebruik voor binnenlandse prestaties binnen dezelfde btw-eenheid de interne route. De prestatie komt dan buiten de btw-rubrieken. Controleer eerst de onderbouwing en de deelnamedata.</p>
          <details><summary>Maandafspraak en kostenverdeling</summary>
            <form className="stack" action={intercompanyAction}>
              {action("agreement")}<div className="grid2"><Kind/><Details/>
                <label className="field">Eerste maand<input type="month" name="start" defaultValue={month} required/></label>
                <label className="field">Eerste maand buiten de afspraak (optioneel)<input type="month" name="end"/></label>
              </div>
              <p>Verdeel het maandbedrag over de ontvangers. Gebruik in totaal 100% en laat overige velden leeg.</p>
              <div className="grid2">{other.map(m=><label key={m.id} className="field">{m.name} ({m.code}) in %
                <input inputMode="decimal" name={"weight-"+m.id} placeholder="0,00"/></label>)}</div>
              <p className="small muted">De afspraak blijft vastgelegd. Alleen bevestigde voorstellen leiden tot een boeking.</p>
              <button className="btn pri">Afspraak opslaan</button>
            </form>
          </details>
          <details><summary>Eenmalige prestatie</summary>
            <form className="stack" action={intercompanyAction}>
              {action("manual")}<div className="grid2"><Kind/>{buyer}<Details/>
                <label className="field">Prestatiedatum<input type="date" name="service" required/></label>{date}</div>
              <button className="btn pri">Boek beide zijden</button>
            </form>
          </details>
          {[false,true].map(loan=><details key={String(loan)}><summary>{loan?"Lening verstrekken":"Betaling of aflossing koppelen"}</summary>
            <form className="stack" action={intercompanyAction}>
              {action(loan?"loan":"payment")}
              <p className="small">Selecteer twee tegengestelde eurobedragen op dezelfde datum. Een betaling mag een deel van de positie voldoen.</p>
              <div className="grid2">{loan?buyer:<label className="field">Open positie<select required name="pair" defaultValue="">
                <option disabled value="">Kies positie</option>
                {outstanding.map(({pair:p,open})=><option key={p.id} value={p.id}>{name(p.buyerId)} · {p.reference} · {p.date} · {formatEur(open)}</option>)}
              </select></label>}{date}{bankOptions(true,loan)}{bankOptions(false,loan)}<Details/></div>
              <button className="btn pri">Boek en koppel beide mutaties</button>
            </form>
          </details>)}
        </div>
      </section>
      <section className="card">
        <div className="ch"><h2>Onderlinge saldi</h2></div>
        {matrix.length>0 && <div style={{overflowX:"auto"}}><table className="t">
          <thead><tr><th>Van → aan</th><th>Soort</th><th className="r">Vordering</th><th className="r">Schuld</th>
            <th className="r">Verschil</th></tr></thead>
          <tbody>{matrix.map(l=><tr key={l.sellerId+"-"+l.buyerId+l.category}>
            <td>{name(l.sellerId)} → {name(l.buyerId)}</td><td>{l.category}</td>
            <td className="r">{formatEur(l.receivable)}</td><td className="r">{formatEur(l.payable)}</td>
            <td className="r">{formatEur(l.receivable-l.payable)}</td>
          </tr>)}</tbody>
        </table></div>}
        <div className="cb">{issues.length ? <div className="box warn"><strong>Groepsafsluiting geblokkeerd</strong>
          <ul>{issues.map((message,i)=><li key={i}>{message}</li>)}</ul></div> :
          <p>{matrix.length?"De onderlinge posten sluiten aan.":"Geen onderlinge posten gevonden."} Deze controle sluit geen periode af.</p>}</div>
      </section>
      <section className="card">
        <div className="ch"><h2>Boekingsparen en correcties</h2></div>
        <div className="cb stack">{[...history].reverse().map(p=>
          <details key={p.id}>
            <summary>#{p.id} · {p.date} · {name(p.sellerId)} → {name(p.buyerId)} · {labels[p.kind]} · {p.reference} · {formatEur(p.amount)} {reversed.has(p.id)?" · tegengeboekt":""}</summary>
            <p>{p.reason} · {p.actor} · journaal {p.sellerEntry} / {p.buyerEntry}{p.parentId?" · betaling op #"+p.parentId:""}{p.reversalOf?" · correctie van #"+p.reversalOf:""}</p>
            {p.sellerId===own && !["vat","vpb","opening"].includes(p.kind) && !p.reversalOf && !reversed.has(p.id) && <form className="row" action={intercompanyAction}>
              {action("reversal")}<input type="hidden" name="pair" value={p.id}/>{date}
              <label className="field">Reden<input name="reason" required maxLength={500}/></label>
              <button className="btn">Beide zijden tegenboeken</button>
            </form>}
          </details>)}
          {!history.length && <span className="muted">Hier verschijnen de gekoppelde journaalposten.</span>}
        </div>
      </section>
    </div>
  </>;
}
