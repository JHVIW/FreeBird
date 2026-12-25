import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { db, type Tx } from "@/db";
import { activeScope, AccessDenied, authorize } from "@/db/scope";
import { identityQuery } from "@/db/runtime";
import { bankAccounts, bankTransactions, groupVatEvents as events, intercompany, periods, reconciliations } from "@/db/schema";
import { calculateVat, vatTotalsByCode, type VatAmount } from "./reports";
import { quarterRange, today } from "./dates";
import { assertGroupReady } from "./intercompany";
import { LedgerError, postEntry } from "./ledger";
import { audit } from "./audit";
import { TAX_ACCOUNTS } from "./matching";
import { normalizeIban } from "./eu";

const period = z.object({year:z.int().min(2000).max(2099),quarter:z.int().min(1).max(4)});
type Period = z.infer<typeof period>;
const stages = ["concept","checked","frozen","filed","paid","correction"] as const;
const action = period.extend({
  stage:z.enum(stages), previous:z.int().nonnegative(), note:z.string().trim().max(500).default(""),
  reviewed:z.boolean().default(false), paymentId:z.int().positive().optional(),
  differenceCents:z.int().optional(),
}).strict();

export async function inVatUnit(year:number,quarter:number) {
  period.parse({year,quarter});
  const [m]=await db.execute(sql`select freebird_vat_member(${year},${quarter}) as grouped`);
  return Boolean(m.grouped);
}

async function context(p:Period,write:boolean) {
  const who=await activeScope();
  if (who.origin!=="web" || (write && who.permission!=="close")) throw new AccessDenied();
  const {from,to}=quarterRange(p.year,p.quarter);
  const rows=await identityQuery`
    select u.id,u.code,u.representative_id,u.filing_number,u.filing_period,c.id as company,c.code as label,
      c.active,m.id as membership,m.valid_from::text as start,m.valid_until::text as finish,m.evidence
    from fiscal_units u join fiscal_unit_members m on m.unit_id=u.id join companies c on m.company_id=c.id
    join organization_members g on g.organization_id=u.organization_id and g.can_pair and g.user_id=${who.userId}
    where u.tax='BTW' and m.valid_from<=${to} and (m.valid_until is null or m.valid_until>${from})
      and exists (select 1 from fiscal_unit_members x where x.unit_id=u.id and x.company_id=${who.companyId}
        and x.valid_from<=${to} and (x.valid_until is null or x.valid_until>${from}))
    order by c.id,m.id`;
  if (!rows.length) throw new AccessDenied();
  const u=rows[0];
  const ids=rows.map(r=>Number(r.company));
  if (rows.some(r=>r.id!==u.id || !r.active || r.start>from || (r.finish && r.finish<=to)) || new Set(ids).size!==ids.length)
    throw new LedgerError("De samenstelling wijzigt in dit kwartaal. Beoordeel eerst de deelperioden.");
  if (!ids.includes(u.representative_id) || !u.filing_number?.trim() || !["kwartaal","quarter","quarterly","q"].includes(String(u.filing_period).toLowerCase()))
    throw new LedgerError("Controleer vertegenwoordiger, omzetbelastingnummer en kwartaaltijdvak in de aansluitstaat.");
  if (write && who.companyId!==u.representative_id) throw new AccessDenied();
  for (const companyId of ids) {
    await authorize({...who,companyId,permission:"book"});
    if (write) await authorize({...who,companyId,permission:"close"});
  }
  return { ...p,from,to,unitId:Number(u.id),unit:String(u.code),number:String(u.filing_number),
    representative:Number(u.representative_id), memberIds:ids,
    memberships:rows.map(r=>({id:Number(r.company),code:String(r.label),membership:Number(r.membership),
      start:String(r.start),finish:r.finish as string|null,evidence:String(r.evidence)})) };
}
type Context=Awaited<ReturnType<typeof context>>;

async function inCompany<T>(tx:Tx,c:Context,id:number,fn:()=>Promise<T>) {
  if (!c.memberIds.includes(id)) throw new AccessDenied();
  const [prev]=await tx.execute(sql`select current_setting('freebird.company_id') as id`);
  await tx.execute(sql`select set_config('freebird.company_id',${String(id)},true)`);
  const result=await fn();
  await tx.execute(sql`select set_config('freebird.company_id',${String(prev.id)},true)`);
  return result;
}

type Source = {id:number;entry:number;date:string;code:string;base:number;vat:number;description:string;
  invoice:number|null;receipt:number|null;file:string|null;lines:string[];vies:boolean|null;vatNumber:string|null};
async function contribution(tx:Tx,c:Context,member:Context["memberships"][number]) {
  const {from,to}=c;
  const totals=await vatTotalsByCode(from,to,tx);
  const amounts=calculateVat(totals);
  const sources=await tx.execute(sql`
    select v.id,v.entry_id as entry,v.date::text as date,v.vat_code as code,v.base_cents::float8 as base,
      v.vat_cents::float8 as vat,j.description,i.id as invoice,r.id as receipt,coalesce(i.pdf_file_id,r.file_id,b.evidence_file_id) as file,
      ct.vies_valid as vies,v.vat_number as "vatNumber",
      coalesce((select jsonb_agg(l.description order by l.position) from invoice_lines l
         where l.invoice_id=i.id and l.vat_code=v.vat_code and l.rate_bp=v.rate_bp),'[]') as lines
    from vat_entries v join journal_entries j on j.id=v.entry_id
      left join invoices i on i.journal_entry_id=j.id left join receipts r on r.journal_entry_id=j.id
      left join bank_transactions b on j.source_type='bank' and j.source_id=b.id::text
      left join contacts ct on ct.id=v.contact_id
    where v.date between ${from} and ${to} order by v.id`) as unknown as Source[];
  const balances=await tx.execute(sql`
    select a.code,sum(l.amount_cents) as cents from journal_lines l join accounts a on a.id=l.account_id
      join journal_entries e on e.id=l.entry_id where e.date between ${from} and ${to}
      and a.code in ('1500','1510','1520','1530') group by a.code order by a.code`);
  const accounts=balances.map(r=>({accountCode:String(r.code),amountCents:0-Number(r.cents)}));
  const [flags]=await tx.execute(sql`
    select exists(select from periods where year=${c.year} and quarter=${c.quarter} and status='filed') as filed,
      exists(select from vat_entries v where v.date<${from} and not exists (
        select from periods p where p.year=extract(year from v.date) and p.quarter=extract(quarter from v.date)
          and p.status='filed')) as earlier,
      (select count(*) from accounts a where a.active and a.group_code=a.code and
        ((a.code in ('1500','1510','1520','1530','1550','1610') and a.type='liability')
        or (a.code='1200' and a.type='asset') or (a.code='8900' and a.type='revenue'))) as accounts,
      exists(select from month_closures where month>=${to.slice(0,7)}) as closed,
      (select count(*)::int from receipts where status in ('new','parsed','error') and (date is null or date between ${from} and ${to})) as receipts,
      (select count(*)::int from bank_transactions where status='open' and date between ${from} and ${to}) as bank,
      (select count(*)::int from invoices where status='draft' and issue_date between ${from} and ${to}) as drafts,
      (select count(*)::int from journal_entries where source_type='intercompany' and date between ${from} and ${to}) as internal`);
  const warnings:string[]=[], blockers:string[]=[];
  if(flags.filed || flags.closed) blockers.push("Kwartaal of laatste maand al afgesloten");
  if(flags.earlier) blockers.push("Sluit eerst de eerdere kwartalen met btw-regels af");
  if(Number(flags.accounts)!==8) blockers.push("Controleer de actieve btw-, groeps- en afrondingsrekeningen");
  if (accounts.reduce((s,l)=>s+l.amountCents,0)!==amounts.payableExactCents)
    blockers.push("Btw-rekeningen sluiten niet aan op de aangifte");
  if (flags.bank || flags.receipts || flags.drafts)
    warnings.push("Open bankregels "+flags.bank+", bonnen "+flags.receipts+", conceptfacturen "+flags.drafts);
  if (totals.has("I9_ND")) warnings.push("Controleer de niet-aftrekbare btw op horecakosten");
  if (totals.has("OSS")) warnings.push("Beoordeel OSS afzonderlijk");
  if (totals.has("ICP_G") || totals.has("ICP_S")) warnings.push("Controleer de afzonderlijke ICP-opgaaf");
  if (sources.some(v=>v.code.startsWith("ICP_") && (!v.vatNumber || !v.vies))) blockers.push("Controleer btw-id en VIES voor ICP");
  // Rond cumulatief per bon. De laatste deelbetaling neemt het verschil mee,
  // ook als de eerdere bankmutatie in een vorig kwartaal viel.
  const paid=await tx.execute(sql`
    with paid as (
      select r.id as receipt,t.id as bank,t.date,v.rate_bp as rate,v.vat_cents::numeric as tax,
        r.total_cents as gross,-rc.amount_cents as part,
        sum(-rc.amount_cents) over (partition by r.id,v.id order by t.date,t.id,rc.id) as cumulative
      from receipts r join vat_entries v on v.entry_id=r.journal_entry_id
      join reconciliations rc on rc.target_type='receipt' and rc.target_id=r.id
      join bank_transactions t on t.id=rc.bank_transaction_id
      where r.status='booked' and t.date<=${to} and v.vat_code in ('I9','I21') and exists
        (select from journal_lines l join accounts a on l.account_id=a.id where l.entry_id=v.entry_id
        and a.group_code=a.code and a.type='expense'
        and ((a.code='7020' and v.vat_code='I9') or (a.code='7030' and v.vat_code='I21')))
    )
    select receipt,bank,date::text,rate,part,gross,
      case when gross>0 and part>0 and cumulative between part and gross then
        round(tax*cumulative/gross)-round(tax*(cumulative-part)/gross) end as vat
    from paid where date>=${from}
    union all
    select null,t.id,t.date::text,v.rate_bp,-rc.amount_cents,-rc.amount_cents,v.vat_cents
    from bank_transactions t join reconciliations rc on rc.bank_transaction_id=t.id and rc.target_type='entry'
    join journal_entries j on j.id=rc.journal_entry_id and j.source_type='bank'
    join vat_entries v on v.entry_id=j.id
    where t.date between ${from} and ${to} and v.vat_code in ('I9','I21') and exists
      (select from journal_lines l join accounts a on l.account_id=a.id where l.entry_id=v.entry_id
        and a.group_code=a.code and a.type='expense'
        and ((a.code='7020' and v.vat_code='I9') or (a.code='7030' and v.vat_code='I21')))
    order by receipt,date,bank`);
  const payments=paid.filter(r=>r.vat!=null).map(r=>({receipt:r.receipt==null?null:Number(r.receipt),bank:Number(r.bank),
    date:String(r.date),rate:Number(r.rate),vat:Number(r.vat),paid:Number(r.part),gross:Number(r.gross)}));
  if (payments.length!==paid.length) warnings.push("Controleer afwijkende bankkoppelingen voor de dinerrit");
  return { id:member.id,code:member.code,accounts,sources:[...sources],warnings,blockers,internal:Number(flags.internal),
    payments,amounts,totals:[...totals.entries()].sort(([a],[b])=>a.localeCompare(b)) };
}

async function compute(tx:Tx,c:Context) {
  const combined=new Map<string,VatAmount>();
  const members=[];
  for(const member of c.memberships) {
    const part=await inCompany(tx,c,member.id,()=>contribution(tx,c,member));
    members.push(part);
    for(const [code,row] of part.totals) {
      const current=combined.get(code) ?? {base:0,vat:0};
      combined.set(code,{base:current.base+row.base,vat:current.vat+row.vat});
    }
  }
  const dinner=dinnerAnalysis(members.flatMap(m=>m.payments));
  return {...c,members,group:calculateVat(combined),dinner};
}

/** Alleen een analyse van betaalde inkoop-btw, zonder effect op de verkoopregels. */
export function dinnerAnalysis(payments:{rate:number;vat:number}[]) {
  const amount=(rate:number)=>payments.filter(p=>p.rate===rate).reduce((sum,p)=>sum+p.vat,0);
  const low=amount(900),high=amount(2100);
  const lowBp=low+high>0 && low>=0 && high>=0 ? Math.round(10000*low/(low+high)) : null;
  return {low,high,lowBp,highBp:lowBp===null?null:10000-lowBp};
}
export type Dossier = Awaited<ReturnType<typeof compute>> & {
  filing?:{reference:string; entries:number[]; pairs:number[]; rounding:number};
  payment?:{id:number|null;entry:number|null};
  correction?:{reason:string;differenceCents:number;original:number};
};

async function timeline(tx:Tx,c:Context) {
  const rows=await tx.select().from(events).where(and(eq(events.unitId,c.unitId),eq(events.year,c.year),
    eq(events.quarter,c.quarter))).orderBy(desc(events.id));
  return rows.map(({snapshot,...row})=>({...row,snapshot:snapshot as Dossier}));
}

export async function vatDossier(input:Period) {
  const c=await context(period.parse(input),false);
  return db.transaction(async tx=>{
    const history=await timeline(tx,c);
    const latest=history[0];
    const snapshot:Dossier=latest && latest.stage!=="concept" ? latest.snapshot : await compute(tx,c);
    const payable=snapshot.group.payableRounded*100;
    const bank=!snapshot.filing || snapshot.payment || !payable ? [] :
      await inCompany(tx,c,snapshot.representative,()=>tx.select({id:bankTransactions.id,date:bankTransactions.date,
      description:bankTransactions.description}).from(bankTransactions).where(and(eq(bankTransactions.amountCents,-payable),
        inArray(bankTransactions.counterpartyIban,TAX_ACCOUNTS),gt(bankTransactions.date,c.to),
        eq(bankTransactions.currency,"EUR"),eq(bankTransactions.status,"open"))));
    return {snapshot,history,bank};
  });
}

async function settle(tx:Tx,d:Dossier,reference:string) {
  const {year,quarter,to:date,representative:rep}=d;
  const title="Btw-eenheid "+d.unit+" Q"+quarter+" "+year;
  const entries:number[]=[],pairs:number[]=[];
  const rounding=d.group.payableExactCents-d.group.payableRounded*100;
  const sourceId=d.unitId+":"+year+":"+quarter;
  await tx.execute(sql`select set_config('freebird.vat_close','on',true)`);
  const closing=new Map<number,number>();
  for (const m of d.members) {
    const net=m.amounts.payableExactCents;
    const lines=[...m.accounts,{accountCode:"1550",amountCents:-net}].filter(l=>l.amountCents!==0);
    if (lines.length) {
      const entry=await inCompany(tx,d,m.id,()=>postEntry(tx,{date,description:title,sourceType:"group_vat_close",sourceId,lines}));
      closing.set(m.id,entry);
      entries.push(entry);
    }
    if (!net || m.id===rep) continue;
    const sellerId=net>0?rep:m.id, buyerId=net>0?m.id:rep, amount=Math.abs(net);
    const key="vat:"+sourceId+":"+m.id;
    const common={date,description:title+" · "+m.code,sourceType:"intercompany",sourceId:key};
    const sellerEntry=await inCompany(tx,d,sellerId,()=>postEntry(tx,{...common,lines:[
      {accountCode:"1200",amountCents:amount},{accountCode:"1550",amountCents:-amount}]}));
    const buyerEntry=await inCompany(tx,d,buyerId,()=>postEntry(tx,{...common,lines:[
      {accountCode:"1550",amountCents:amount},{accountCode:"1610",amountCents:-amount}]}));
    const [pair]=await inCompany(tx,d,sellerId,()=>tx.insert(intercompany).values({
      sellerId,buyerId,sellerEntry,buyerEntry,kind:"vat",amount,date,service:date,reason:title,
      origin:"group_vat",reference,key,
    }).returning());
    pairs.push(pair.id);
  }
  if (rounding) entries.push(await postEntry(tx,{date,description:"Afronding "+title,sourceId,
    sourceType:"group_vat_round",lines:[{accountCode:"1550",amountCents:rounding},{accountCode:"8900",amountCents:-rounding}]}));
  for (const m of d.members) await inCompany(tx,d,m.id,async()=>{
    await tx.insert(periods).values({year,quarter,status:"filed",filedAt:new Date(),closingEntryId:closing.get(m.id),
      totals:m.amounts.rubrieken}).onConflictDoUpdate({target:[periods.companyId,periods.year,periods.quarter],
        set:{status:"filed",filedAt:new Date(),closingEntryId:closing.get(m.id)??null,totals:m.amounts.rubrieken}});
  });
  await tx.execute(sql`select set_config('freebird.vat_close','off',true)`);
  return {reference,entries,pairs,rounding};
}

async function pay(tx:Tx,d:Dossier,id?:number) {
  const due=d.group.payableRounded*100;
  if (!due && !id) return {id:null,entry:null};
  if (!id || !due) throw new LedgerError("Kies de bijbehorende bankmutatie van de vertegenwoordiger.");
  const [b]=await tx.select({t:bankTransactions,a:bankAccounts}).from(bankTransactions)
    .innerJoin(bankAccounts,eq(bankAccounts.id,bankTransactions.bankAccountId))
    .where(eq(bankTransactions.id,id)).for("update",{of:bankTransactions});
  const [used]=await tx.select().from(reconciliations).where(eq(reconciliations.bankTransactionId,id)).limit(1);
  if (!b || used || !b.a.active || b.t.status!=="open" || b.t.currency!=="EUR" || b.t.amountCents!==-due ||
    b.t.date<=d.to || !TAX_ACCOUNTS.includes(normalizeIban(b.t.counterpartyIban??"")))
    throw new LedgerError("Controleer bankdatum, tegenrekening, bedrag en eerdere koppelingen.");
  const entry=await postEntry(tx,{date:b.t.date,description:"Btw-eenheid · "+d.filing!.reference,
    sourceType:"group_vat_payment",sourceId:String(id),
    lines:[{accountCode:b.a.ledgerAccountCode,amountCents:-due},{accountCode:"1550",amountCents:due}]});
  await tx.insert(reconciliations).values({bankTransactionId:id,targetType:"entry",targetId:entry,journalEntryId:entry,amountCents:-due});
  await tx.update(bankTransactions).set({status:"booked",suggestions:null}).where(eq(bankTransactions.id,id));
  return {id,entry};
}

export async function advanceVat(input:z.input<typeof action>) {
  const a=action.parse(input);
  const c=await context(period.parse(input),true);
  const {year,quarter,unitId}=c;
  return db.transaction(async tx=>{
    await tx.execute(sql`select pg_advisory_xact_lock(72008,${unitId}::int)`);
    const history=await timeline(tx,c);
    const prev=history[0];
    const retry=history.find(e=>e.previous===a.previous);
    if (retry && retry.stage===a.stage && retry.note===a.note && retry.paymentId===(a.paymentId??null)
      && (a.stage!=="correction" || retry.snapshot.correction?.differenceCents===a.differenceCents)) return retry.id;
    if ((prev?.id??0)!==a.previous) throw new LedgerError("De versie is gewijzigd. Open het dossier opnieuw.");
    if (prev && !isDeepStrictEqual(prev.snapshot.memberIds,c.memberIds)) throw new LedgerError("De ledenlijst is gewijzigd.");
    let version=prev?.version??1;
    let snapshot:Dossier;
    if (a.stage==="concept") {
      if (prev && (!["frozen","checked"].includes(prev.stage) || !a.note))
        throw new LedgerError("Geef een reden voor heropening vóór indiening.");
      if (prev) version++;
      snapshot=await compute(tx,c);
    } else if (a.stage==="checked" || a.stage==="frozen" || a.stage==="filed") {
      const required={checked:"concept",frozen:"checked",filed:"frozen"}[a.stage];
      if (prev?.stage!==required) throw new LedgerError("Doorloop eerst de voorgaande stap.");
      if (a.stage==="filed" && (!a.reviewed || !a.note || c.to>=today())) throw new LedgerError("Bevestig na afloop de externe indiening met een kenmerk.");
      // Controle en boekingen gebruiken dezelfde verbinding en dezelfde vergrendelvolgorde.
      await assertGroupReady(c.to.slice(0,7),tx);
      for (const id of c.memberIds) await tx.execute(sql`select pg_advisory_xact_lock(72007,${id}::int)`);
      snapshot=await compute(tx,c);
      const issues=snapshot.members.flatMap(m=>m.blockers.map(b=>m.code+" · "+b));
      if (issues.length) throw new LedgerError(issues.join(" / "));
      if (a.stage==="checked" && !a.reviewed) throw new LedgerError("Beoordeel ook de aftrekbeperkingen, ICP en OSS.");
      if (a.stage!=="checked" && !isDeepStrictEqual(snapshot,prev.snapshot))
        throw new LedgerError("De gegevens zijn gewijzigd. Heropen het dossier en controleer opnieuw.");
      if (a.stage==="filed") snapshot.filing=await settle(tx,snapshot,a.note);
    } else {
      if (!prev?.snapshot.filing) throw new LedgerError("Registreer eerst de indiening.");
      snapshot={...prev.snapshot};
      if (a.stage==="paid") {
        if (snapshot.representative!==c.representative) throw new LedgerError("De vertegenwoordiger is gewijzigd. Controleer de oorspronkelijke aangifte.");
        if (snapshot.payment || !a.reviewed) throw new LedgerError("Bevestig de betaling of teruggaaf één keer.");
        snapshot.payment=await pay(tx,snapshot,a.paymentId);
      } else {
        if (!a.note || !a.differenceCents) throw new LedgerError("Vul het correctieverschil en de onderbouwing in.");
        // Afzonderlijk dossier. Wijzig nooit de grondslag van de ingediende aangifte.
        snapshot.correction={reason:a.note,differenceCents:a.differenceCents,original:history.find(e=>e.stage==="filed")!.id};
        version++;
      }
    }
    const [event]=await tx.insert(events).values({unitId,year,quarter,version,stage:a.stage,note:a.note,
      previous:a.previous,snapshot,paymentId:a.stage==="paid"?a.paymentId:null}).returning({id:events.id});
    for (const id of c.memberIds) await inCompany(tx,c,id,()=>audit("group_vat_events",event.id,a.stage,
      {previous:a.previous},{unitId,year,quarter,version,note:a.note},tx));
    return event.id;
  });
}
