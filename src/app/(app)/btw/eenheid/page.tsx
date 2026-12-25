import { AccessDenied } from "@/db/scope";
import { Top, Flash, Kpi } from "@/components/ui";
import { type SP, int, str } from "@/lib/sp";
import { requestScope } from "@/lib/request-scope";
import { LedgerError } from "@/lib/ledger";
import { vatDossier } from "@/lib/group-vat";
import { VAT_BOXES } from "@/lib/reports";
import { formatEur } from "@/lib/money";
import { today,quarterOf } from "@/lib/dates";
import { vatStep } from "../../../actions/group-vat";

export const metadata={title:"Btw-eenheid"};
const status:Record<string,string>={concept:"Concept",checked:"Gecontroleerd",frozen:"Bevroren",filed:"Ingediend",paid:"Betaald / ontvangen",correction:"Correctieversie"};
export default async function GroupVatPage({searchParams}:{searchParams:SP}) {
  const sp=await searchParams;
  const cur=quarterOf(today());
  const year=int(sp.y)??cur.year,quarter=int(sp.q)??cur.quarter;
  const scope=await requestScope("read");
  const head=<Top title="Btw-eenheid" sub="Gezamenlijke kwartaalaangifte">
    <form method="get" className="row">
      <input aria-label="Jaar" name="y" defaultValue={year} type="number" min={2000} max={2099} required/>
      <select aria-label="Kwartaal" name="q" defaultValue={quarter}>{[1,2,3,4].map(q=><option key={q} value={q}>Q{q}</option>)}</select>
      <button className="btn">Tonen</button>
    </form>
  </Top>;
  let report;
  try { report=await vatDossier({year,quarter}); }
  catch(e) {
    if (!(e instanceof AccessDenied || e instanceof LedgerError) && !(year<2000||year>2099||quarter<1||quarter>4)) throw e;
    return <>{head}<div className="box warn">{e instanceof LedgerError?e.message:"Controleer het tijdvak, de gezamenlijke btw-deelname en de rechten per BV."}</div></>;
  }
  const {history,bank}=report;
  const version=int(sp.event);
  const event=history.find(e=>e.id===version)??history[0];
  const d=version && event ? event.snapshot : report.snapshot;
  const latest=!version && scope.companyId===d.representative;
  const issues=d.members.flatMap(m=>[...m.blockers,...m.warnings].map(w=>m.code+" · "+w));
  const field=(stage:string)=><>
    <input type="hidden" name="year" value={year}/><input type="hidden" name="quarter" value={quarter}/>
    <input type="hidden" name="previous" value={event?.id??0}/><input type="hidden" name="stage" value={stage}/>
  </>;
  const box=str(sp.box);
  const url="?y="+year+"&q="+quarter;
  const fmt=(n:number|null)=>n===null?"–":formatEur(n);
  const due=d.group.payableRounded;
  const paid=d.members.flatMap(m=>m.payments.map(p=>({...p,company:m.code})));
  const {low,high,lowBp,highBp}=d.dinner;
  const share=(bp:number)=>(bp/100).toLocaleString("nl-NL",{maximumFractionDigits:2})+"%";
  return <>{head}<Flash sp={sp}/>
    <div className="kpis">
      <Kpi label={d.unit+" · Q"+quarter+" "+year} value={d.number} detail={d.from+" t/m "+d.to}/>
      <Kpi label="Status" value={event?status[event.stage]:"Voorstel"} detail={"Versie "+(event?.version??1)}/>
      <Kpi label="Saldo in centen berekend" value={formatEur(d.group.payableExactCents)}/>
      <Kpi label={due<0?"Terug te ontvangen":"Te betalen"} value={formatEur(Math.abs(due)*100)}
        detail={"Afronding "+formatEur(d.group.payableExactCents-due*100)}/>
    </div>
    <div className="stack">
      <section className="card">
        <div className="ch"><h2>Bijdrage per administratie</h2></div>
        <div style={{overflowX:"auto"}}><table className="t">
          <thead><tr><th>Rubriek</th>{d.members.map(m=><th key={m.id} className="r">{m.code}</th>)}<th className="r">Groep</th><th className="r">Aangifte</th></tr></thead>
          <tbody>{d.group.rubrieken.map((r,i)=><tr key={r.code}>
            <td><a href={url+(version?"&event="+version:"")+"&box="+r.code+"#bron"}>{r.code} · {r.label}</a></td>
            {d.members.map(m=>{const x=m.amounts.rubrieken[i];return <td key={m.id} className="r">
              {x.baseCents!==null && <div className="muted small">{fmt(x.baseCents)}</div>}{x.vatCents!==null && fmt(x.vatCents)}</td>;})}
            <td className="r">{r.baseCents!==null && <div className="muted small">{fmt(r.baseCents)}</div>}{r.vatCents!==null && fmt(r.vatCents)}</td>
            <td className="r">{r.base!==null && <div className="muted small">€ {r.base}</div>}{r.vat!==null && <>€ {r.vat}</>}</td>
          </tr>)}</tbody>
        </table></div>
        <p className="cb muted small">Per cel staat de grondslag in kleine letters boven de btw. Kies een rubriek om de bronnen te zien. Onderlinge boekingen blijven buiten de aangifte.</p>
      </section>
      {box && Object.hasOwn(VAT_BOXES,box) && <section className="card" id="bron"><div className="ch"><h2>Bronnen voor {box}</h2></div>
        <div className="cb stack">{d.members.map(m=><div key={m.id}><strong>{m.code}</strong>
          {m.sources.filter(v=>VAT_BOXES[box].includes(v.code)).map(v=><p key={v.id}>
            {v.date} · journaal #{v.entry} · {v.description} · {v.code} · {fmt(v.base)} / {fmt(v.vat)}
            {v.lines.length>0 && <span> · {v.lines.join(", ")}</span>}
            {v.invoice && <> · <a href={"/c/"+m.id+"/facturen/"+v.invoice}>Factuur</a></>}
            {v.receipt && <> · <a href={"/c/"+m.id+"/inkoop?id="+v.receipt}>Bon</a></>}
            {v.file && <> · <a href={"/c/"+m.id+"/api/files/"+v.file}>Bewijsstuk</a></>}
          </p>)}</div>)}</div></section>}
      {box && !Object.hasOwn(VAT_BOXES,box) && <p id="bron">5a telt de verschuldigde btw op. Trek voor het saldo 5b af. Kies de onderliggende rubrieken voor de bronregels.</p>}
      <section className="card cb stack">
        <h2>Controles</h2>
        {issues.length?<ul>{issues.map((v,i)=><li key={i}>{v}</li>)}</ul>:<p>Geen open controlepunten in de btw-regels.</p>}
        {d.members.map(m=><div key={m.id}>{m.code} · {m.internal} interne journaalposten
          {m.sources.filter(v=>v.code==="I9_ND").map(v=><p key={v.id}>#{v.entry} · geen aftrek · {fmt(v.vat)} · {v.description}</p>)}</div>)}
        <details><summary>Dinerrit · betaalde inkoop-btw</summary>
          <p>Bankbetalingen voor eten (7020) en wijn (7030), inclusief rechtstreeks geboekte uitgaven en teruggaven. Deelbetalingen tellen naar rato mee. De analyse verandert de verkoop-btw niet.</p>
          <p>Eten {fmt(low)} · wijn {fmt(high)} · {lowBp===null||highBp===null?"Geen bruikbare verhouding":share(lowBp)+" laag / "+share(highBp)+" hoog"}</p>
          {paid.map(p=><p key={p.company+"-"+p.bank+"-"+p.receipt}>{p.company} · {p.date} · bank #{p.bank} · {p.receipt?"bon #"+p.receipt+" · ":""}{fmt(p.paid)}{p.gross!==p.paid?" van "+fmt(p.gross):""} · {p.rate/100}% btw {fmt(p.vat)}</p>)}
        </details>
      </section>
      <section className="card cb stack"><h2>Afhandeling</h2>
        <p>FreeBird registreert een elders ingediende aangifte. Hier wordt niets verzonden of overgemaakt.</p>
        {d.filing && <p>Kenmerk {d.filing.reference} · {d.filing.pairs.length} onderlinge verrekeningen</p>}
        {d.correction && <p>Correctiedossier · {fmt(d.correction.differenceCents)} · {d.correction.reason}. De ingediende bedragen blijven ongewijzigd.</p>}
        {version ? <a href={url}>Naar de actuele versie</a> : !latest ? <p>Open de administratie van de vertegenwoordiger om de aangifte te verwerken.</p> : <>
          {!event && <form action={vatStep}>{field("concept")}<button className="btn pri">Concept vastleggen</button></form>}
          {event?.stage==="concept" && <form action={vatStep} className="stack">{field("checked")}
            <label><input type="checkbox" name="reviewed" required/> Ik heb de bronregels, aftrekbeperkingen, ICP, OSS en controlepunten beoordeeld.</label>
            <button className="btn pri">Controle vastleggen</button></form>}
          {event?.stage==="checked" && <form action={vatStep}>{field("frozen")}<button className="btn pri">Alle deelnemers bevriezen</button></form>}
          {event?.stage==="frozen" && <form action={vatStep} className="row">{field("filed")}
            <input name="note" placeholder="Indieningskenmerk" required/><label><input type="checkbox" name="reviewed" required/> Extern ingediend</label>
            <button className="btn pri">Indiening en verrekening vastleggen</button></form>}
          {event && ["checked","frozen"].includes(event.stage) && <form action={vatStep} className="row">{field("concept")}
            <input name="note" placeholder="Reden heropening" required/><button className="btn">Heropen als nieuw concept</button></form>}
          {d.filing && !d.payment && <form action={vatStep} className="stack">{field("paid")}
            {due!==0 && <select name="paymentId" required defaultValue=""><option value="">Kies de passende bankmutatie</option>
              {bank.map(b=><option key={b.id} value={b.id}>{b.date} · {b.description} · #{b.id}</option>)}</select>}
            <label><input type="checkbox" name="reviewed" required/> Saldo en betalingskenmerk gecontroleerd</label>
            <button className="btn pri">Saldo afwikkelen</button></form>}
          {d.filing && <form action={vatStep} className="row">{field("correction")}
            <input name="note" required placeholder="Reden en bewijsverwijzing"/><input name="difference" required placeholder="Verschil (+ te betalen)"/>
            <button className="btn">Correctie apart vastleggen</button></form>}
        </>}
      </section>
      <section className="card cb stack"><h2>Versiegeschiedenis</h2>{history.map(row=>
        <a key={row.id} href={url+"&event="+row.id}>Versie {row.version} · {status[row.stage]} · {row.actor} · {row.createdAt.toLocaleString("nl-NL")} · {row.note}</a>)}</section>
    </div></>;
}
