import { AccessDenied } from "@/db/scope";
import { CompanyAnchor, FilterForm } from "@/components/company-links";
import { Flash, Kpi, Top } from "@/components/ui";
import { requestScope } from "@/lib/request-scope";
import { int, type SP } from "@/lib/sp";
import { formatEur } from "@/lib/money";
import { addDays, today } from "@/lib/dates";
import { LedgerError } from "@/lib/ledger";
import { yearDossier } from "@/lib/group-year";
import { yearAction } from "../../actions/group-year";

export const metadata={title:"Groep en VPB"};
const status:Record<string,string>={draft:"Concept",approved:"Goedgekeurd",closed:"Afgesloten",reopened:"Heropend"};
const kind:Record<string,string>={saldo:"Onderling saldo",fee:"Managementfee",cost:"Doorbelasting",interest:"Rente",
  kapitaal:"Deelneming",dividend:"Dividend",participation:"Resultaat deelneming",profit:"Interne winst",other:"Overig"};
const eur=(value:number|null)=>value===null?"–":formatEur(value);
const decimal=(n?:number)=>n===undefined?"":(n/100).toFixed(2).replace(".",",");
const perc=(n:number)=>decimal(n)+"%";
const keys=["asset","liability","equity","revenue","expense"] as const;
const types={asset:"Activa",liability:"Schulden",equity:"Eigen vermogen",revenue:"Opbrengsten",expense:"Kosten"};

export default async function GroupYearPage({searchParams}:{searchParams:SP}) {
  const sp=await searchParams;
  const year=int(sp.y)??Number(today().slice(0,4)),v=int(sp.v);
  const scope=await requestScope("read");
  const head=<Top title="Groep en VPB" sub="Consolidatie en jaarafsluiting">
    <FilterForm action="/groep" className="row" method="get">
      <input aria-label="Boekjaar" name="y" type="number" min={2000} max={2099} defaultValue={year} required/>
      <button className="btn">Tonen</button>
    </FilterForm>
  </Top>;
  if(!Number.isInteger(year)||year<2000||year>2099) return <>{head}<p>Kies een geldig boekjaar.</p></>;
  let dossier;
  try {dossier=await yearDossier(year,v);}
  catch(e) {
    if(!(e instanceof AccessDenied||e instanceof LedgerError)) throw e;
    return <>{head}<div className="box warn">{e instanceof LedgerError?e.message:"Controleer de groep, de versie en de boekrechten per BV."}</div></>;
  }
  const {snapshot:d,current,log}=dossier;
  const {books}=d.facts;
  const {input}=d;
  const label=(id:number)=>books.find(b=>b.id===id)?.label??"–";
  const root=scope.companyId===d.representative;
  const locked=current?.stage==="closed"||!!v;
  const step=(stage:string)=><>
    <input type="hidden" name="year" value={year}/>
    <input type="hidden" name="previous" value={current?.id??0}/>
    <input type="hidden" name="stage" value={stage}/>
  </>;
  const company=(name:string,selected?:number)=><label className="field">BV<select name={name} defaultValue={selected}>
    {books.map(b=><option key={b.id} value={b.id}>{b.label}</option>)}</select></label>;
  const field=(title:string,name:string,value="",amount=false)=><label className="field">{title}
    <input name={name} defaultValue={value} inputMode={amount?"decimal":"text"} maxLength={500}
      placeholder={amount?"0,00":undefined}/></label>;
  const table=(balance:boolean)=><div style={{overflowX:"auto"}}><table className="t">
    <thead><tr><th>Groepsrekening</th>{books.map(b=><th key={b.id} className="r">{b.label}</th>)}
      <th className="r">Eliminatie</th><th className="r">Groep</th>{balance&&<th className="r">Fiscaal</th>}</tr></thead>
    <tbody>{keys.filter(k=>balance===(k!=="expense"&&k!=="revenue")).map(k=>{
      const rows=d.totals.filter(r=>r.type===k && (r.values.some(Boolean)||r.elimination||r.fiscal));
      const sign=k==="asset"||k==="expense"?1:-1;
      return rows.map(r=><tr key={r.code}><td><details><summary>{r.code} · {r.name}</summary>
        <p>{types[k]}</p>{books.map(b=><div key={b.id}>{b.label} · {r.code==="PRIOR"?"Resultaten tot dit jaar":
          b.trial.filter(a=>a.code===r.code).map(a=>a.local+" "+a.name).join(", ")||"–"}</div>)}</details></td>
        {r.values.map((n,i)=><td key={i} className="r">{eur(n*sign)}</td>)}<td className="r">{eur(r.elimination*sign)}</td>
        <td className="r">{eur(r.total*sign)}</td>{balance&&<td className="r">{eur(r.fiscal*sign)}</td>}</tr>);
    })}
    {balance&&<tr><td>Resultaat verslagjaar vóór VPB</td>{d.contributions.map(c=><td className="r" key={c.company}>{eur(c.commercial)}</td>)}
      <td className="r">{eur(d.commercial-d.contributions.reduce((n,a)=>n+a.commercial,0))}</td>
      <td className="r">{eur(d.commercial)}</td><td className="r">{eur(d.commercial+d.fiscalEquityAdjustment)}</td></tr>}
    </tbody></table></div>;
  return <>{head}<Flash sp={sp}/>
    <div className="kpis">
      <Kpi label={"Boekjaar "+year} value={current?status[current.stage]:"Voorstel"} detail={current?"Versie "+current.id:"Actuele broncijfers"}/>
      <Kpi label="Resultaat vóór VPB" value={eur(d.commercial)} detail={books.length+" administraties"}/>
      <Kpi label="Fiscaal vóór verliezen" value={eur(d.fullUnit?d.beforeLosses:null)} detail={"Correcties "+eur(d.additions)}/>
      <Kpi label="Berekende VPB" value={eur(d.tax)} detail={d.tax===null?"Beoordeling nodig":"Na verliesverrekening"}/>
    </div>
    <div className="stack">
      <section className="card cb stack"><div className="row">
        <h2>{d.issues.length?"Voorlopig dossier":"Jaarcontrole"}</h2>
        {current&&<CompanyAnchor className="btn" href={"/api/export/groepsjaar?year="+year+"&id="+current.id}>Dossier downloaden · JSON</CompanyAnchor>}
        {v&&<a href={"?y="+year}>Actuele versie</a>}
      </div>
      {d.issues.length>0&&<ul>{d.issues.map(i=><li key={i}>{i}</li>)}</ul>}
      <p>De cijfers tonen de stand vóór de VPB-boeking. Nieuwe boekingen verschijnen na het opslaan van een nieuw concept.</p>
      {current?.stage==="reopened"&&<p>De jaarboeking is tegengeboekt. Maak een nieuw concept voor de actuele cijfers.</p>}
      {books.map((b,i)=><details key={b.id}><summary>{b.label} · {b.name} · {eur(d.contributions[i].commercial)} · {b.filed.length}/4 btw-kwartalen aangegeven</summary>
        {b.periods.map(p=><p key={p.unit+p.from}>{p.label} · {p.from} t/m {addDays(p.until,-1)} · {eur(p.result)} · {p.evidence}</p>)}
        {!b.periods.length&&<p>Geen VPB-deelname vastgelegd.</p>}
        {!!d.contributions[i].outside&&<p>Resultaat buiten de voegingsperioden {eur(d.contributions[i].outside)}</p>}
        <div style={{overflowX:"auto"}}><table className="t"><thead><tr><th>Rekening</th><th>Groep</th><th>Begin</th><th>Mutatie</th><th>Eind</th></tr></thead>
          <tbody>{b.trial.filter(a=>a.opening||a.movement).map(a=><tr key={a.local}><td>{a.local} · {a.name}</td>
            <td>{a.code}</td><td>{eur(a.opening)}</td><td>{eur(a.movement)}</td><td>{eur(a.opening+a.movement)}</td></tr>)}</tbody></table></div>
        <p className="muted small">Debet is positief. Begin bevat de cumulatieve boekingen tot 1 januari.</p>
      </details>)}</section>
      <section className="card"><div className="ch"><h2>Resultatenrekening</h2></div>{table(false)}
        <p className="cb">Opbrengsten {eur(d.revenue)} · kosten {eur(d.expenses)} · resultaat {eur(d.commercial)}</p></section>
      <section className="card"><div className="ch"><h2>Groepsbalans</h2></div>{table(true)}
        <p className="cb">Activa {eur(d.assets)} · passiva inclusief resultaat {eur(d.liabilities)} · verschil {eur(d.assets-d.liabilities)}</p></section>
      <section className="card cb stack"><details><summary>Eliminaties ({d.removals.length})</summary>
        {d.removals.map((r,i)=>{
          const p=d.facts.pairs.find(p=>p.id===r.pair);
          return <p key={i}>{kind[r.kind]} · debet {r.debit} / credit {r.credit} · {eur(r.amount)} · {r.evidence}
            {p&&" · "+p.date+" · paar #"+p.id+" · "+label(p.sellerId)+" #"+p.sellerEntry+" / "+label(p.buyerId)+" #"+p.buyerEntry}</p>;
        })}</details>
        <h2>Fiscale aansluiting</h2>
        <p>Resultaat {eur(d.commercial)} · correcties {eur(d.additions)} · verliesverrekening {eur(d.losses)} · uitkomst {eur(d.fullUnit?d.taxable:null)}</p>
        <p>Fiscale activa {eur(d.fiscalAssets)} · fiscale passiva {eur(d.fiscalLiabilities)} · commercieel na belasting {eur(d.afterTax)}</p>
        {d.table&&<p><a href={d.table.source}>Tarief {year}</a> · {perc(d.table.lowBp)} t/m {eur(d.table.threshold)} · daarboven {perc(d.table.highBp)}</p>}
        <p>Voorlopige aanslagen {eur(d.assessed)} · betaald {eur(d.paid)} · {d.outstanding!==null&&d.outstanding<0?"terug te ontvangen":"resterende VPB"} {eur(d.outstanding===null?null:Math.abs(d.outstanding))}</p>
        <p>Open op voorlopige aanslagen {eur(d.unpaidAssessments)}. Dit bedrag zit al in het resterende saldo.</p>
        {books.flatMap(b=>b.advance.map(p=><p key={p.entry}>{b.label} · {p.date} · boeking #{p.entry} · {eur(p.amount)}</p>))}
        {d.allocation.map(a=><p key={a.company}>{label(a.company)} · {eur(a.cents)}</p>)}
      </section>
      <form className="card cb stack" action={yearAction} key={year+"-"+current?.id}>
        {step("draft")}
        <h2>Onderbouwing en verdeling</h2>
        <p>Vul bedragen in euro in zonder duizendtallen. Leg bij elke correctie de verwijzing naar het bewijsstuk vast. Na opslaan verschijnt een extra lege regel.</p>
        <fieldset className="stack" disabled={locked} style={{border:0,padding:0,minWidth:0}}>
          <h3>Deelnemingen</h3>
          {d.investments.map(p=>{
            const b=input.stakes.find(s=>s.child===p.child);
            return <div key={p.child}>
              <p>{label(p.child)} · vermogen op kapitaalrekeningen {eur(p.capital)} · {p.valid?"volledig belang":"belang beoordelen"}</p>
              <div className="row">
                {field("Waarderingsmethode","method."+p.child,b?.method)}
                {field("Boekwaarde","stake."+p.child,decimal(b?.value),true)}
                {field("Onderbouwing","evidence."+p.child,b?.evidence)}
              </div></div>;
          })}
          <details open={!!input.eliminations.length}><summary>Handmatige eliminaties</summary>
            {[...input.eliminations,undefined].map((e,i)=><div className="row" key={i}>
              <label className="field">Soort<select name={"kind."+i} defaultValue={e?.kind}>
                {["dividend","participation","profit","other"].map(k=><option key={k} value={k}>{kind[k]}</option>)}
              </select></label>
              {field("Debetcode","debit."+i,e?.debit)}{field("Creditcode","credit."+i,e?.credit)}
              {field("Bedrag","amount."+i,decimal(e?.amount),true)}{field("Bewijs","source."+i,e?.evidence)}
            </div>)}</details>
          <details open={!!input.adjustments.length}><summary>Fiscale correcties</summary>
            <p>Een bijtelling is positief. Vul alleen bij een waarderingsverschil de groepscode van de balansrekening in.</p>
            {[...input.adjustments,undefined].map((e,i)=><div className="row" key={i}>
              {company("for."+i,e?.company)}{field("Correctie","correction."+i,decimal(e?.cents),true)}
              {field("Balanscode","balance."+i,e?.balanceAccount)}{field("Toelichting en bewijs","document."+i,e?.evidence)}
            </div>)}</details>
          <details open={!!input.losses.length}><summary>Voorvoegingsverliezen</summary>
            {[...input.losses,undefined].map((e,i)=><div className="row" key={i}>
              {company("lossCompany."+i,e?.company)}{field("Verliesjaar","lossYear."+i,e?.year.toString())}
              {field("Beschikbaar","available."+i,decimal(e?.available),true)}{field("Benut","used."+i,decimal(e?.used),true)}
              {field("Beschikking en winstsplitsing","lossRef."+i,e?.evidence)}
            </div>)}</details>
          <details open={!!input.assessments.length}><summary>Voorlopige aanslagen</summary>
            <p>Vul de aanslagen in. De geboekte betalingen op 1220 staan hierboven.</p>
            {[...input.assessments,undefined].map((e,i)=><div className="row" key={i}>
              {field("Aanslagnummer","assessment."+i,e?.reference)}{field("Bedrag","assessed."+i,decimal(e?.amount),true)}
            </div>)}</details>
          <h3>Verdeling VPB</h3>
          <div className="row">{books.map(b=><div key={b.id}>
            {field(b.label+" (%)","weight."+b.id,decimal(input.weights.find(w=>w.company===b.id)?.bp),true)}</div>)}</div>
          {field("Verdeelafspraak en dossierverwijzing","agreement",input.agreement)}
          {field("Beoordeling fiscale aansluiting, bijzondere posten en verliezen","review",input.review)}
        </fieldset>
        {!locked&&<div><button className="btn pri">Opnieuw berekenen en concept bewaren</button></div>}
      </form>
      {current&&!v&&<section className="card cb stack">
        <h2>Jaarafsluiting</h2>
        {current.postings.transfers.map(p=><p key={p.entry}>{label(p.company)} · boeking #{p.entry} · {p.debit} / {p.credit} · {eur(p.amount)}</p>)}
        {!root?<p>Verwerk de afsluiting bij de VPB-vertegenwoordiger ({label(d.representative??0)}).</p>:
          current.stage==="draft"&&d.issues.length===0?
            <form className="stack" action={yearAction}>{step("approved")}
              <label><input type="checkbox" name="confirmed" required/> Ik heb de opgeslagen versie, de fiscale onderbouwing en de verdeling gecontroleerd.</label>
              <div><button className="btn pri">Versie {current.id} goedkeuren</button></div></form>:
          current.stage==="approved"?<form className="stack" action={yearAction}>{step("closed")}
            <p>Na jaarafloop en de vier btw-aangiften boekt FreeBird de VPB, de voorlopige betalingen en de onderlinge verrekening. Houd december open tot die tijd.</p>
            <label><input type="checkbox" name="confirmed" required/> Ik bevestig de boekingen en de afsluiting van alle BV’s.</label>
            <div><button className="btn pri">VPB boeken en boekjaar afsluiten</button></div></form>:
          current.stage==="closed"?<form className="stack" action={yearAction}>{step("reopened")}
            <label className="field">Reden heropening<input name="note" maxLength={500} required/></label>
            <label><input type="checkbox" name="confirmed" required/> Boek de VPB-verdeling tegen en heropen het jaar. De btw-perioden blijven gesloten.</label>
            <div><button className="btn">Jaar heropenen</button></div></form>:null}
        <p className="muted small">Deze berekening ondersteunt de voorbereiding. FreeBird verstuurt geen VPB-aangifte.</p>
      </section>}
      <section className="card cb stack"><h2>Versies</h2>
        {log.map(e=><a key={e.id} href={"?y="+year+"&v="+e.id}>#{e.id} · {status[e.stage]} · {e.createdAt.toLocaleString("nl-NL")} · {e.actor} · {e.note}</a>)}
      </section>
    </div>
  </>;
}
