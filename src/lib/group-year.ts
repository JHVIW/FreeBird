import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { db, type Tx } from "@/db";
import { groupYearEvents as events, intercompany } from "@/db/schema";
import { AccessDenied, activeScope } from "@/db/scope";
import { identityQuery } from "@/db/runtime";
import { reconciliation } from "./intercompany";
import { audit } from "./audit";
import { LedgerError, postEntry } from "./ledger";
import { today } from "./dates";
import { consolidate, yearInput, type Facts, type Book, type Trial, type YearReport } from "./consolidation";

const yearKey=z.int().min(2000).max(2099);
const command=z.strictObject({
  year:yearKey,stage:z.enum(["draft","approved","closed","reopened"]),
  previous:z.int().nonnegative(),input:yearInput.optional(),note:z.string().trim().max(500).default(""),
  confirmed:z.boolean().default(false),
});
type Postings={entries:number[];pairs:number[];transfers:{company:number;entry:number;debit:string;credit:string;amount:number}[]};
async function context(year:number,write:boolean,download=false) {
  yearKey.parse(year);
  const scope=await activeScope();
  if(scope.origin!=="web" || (write && scope.permission!=="close") || (download && scope.permission!=="export"))
    throw new AccessDenied();
  const members=await identityQuery`select c.id,c.name,c.code,c.legal_form,c.organization_id,
      cm.can_book,cm.can_close,cm.can_export
    from companies c join companies own on own.organization_id=c.organization_id and own.id=${scope.companyId}
    join organization_members g on g.organization_id=c.organization_id and g.user_id=${scope.userId} and g.can_pair
    left join company_members cm on cm.company_id=c.id and cm.user_id=g.user_id
    where c.active order by c.id`;
  if(!members.length || members.some(m=>!m.can_book || (write && !m.can_close) || (download && !m.can_export))) throw new AccessDenied();
  if(members.length<2 || members.some(m=>String(m.legal_form).toUpperCase()!=="BV"))
    throw new LedgerError("De groepsproef vereist een groep met ten minste twee actieve BV’s.");
  const organizationId=Number(members[0].organization_id);
  return {year,organizationId,own:scope.companyId,members:members.map(m=>({id:Number(m.id),name:String(m.name),label:String(m.code)})),
    start:year+"-01-01",end:year+"-12-31",next:(year+1)+"-01-01"};
}
type Context=Awaited<ReturnType<typeof context>>;
async function within<T>(tx:Tx,c:Context,company:number,fn:()=>Promise<T>) {
  if(!c.members.some(m=>m.id===company)) throw new AccessDenied();
  await tx.execute(sql`select set_config('freebird.company_id',${String(company)},true)`);
  const result=await fn();
  await tx.execute(sql`select set_config('freebird.company_id',${String(c.own)},true)`);
  return result;
}

async function sources(tx:Tx,c:Context,write:boolean):Promise<Facts> {
  const {year,organizationId,start,end,next}=c;
  const group=await reconciliation(year+"-12",write,tx);
  if(group.members.length!==c.members.length || group.members.some(m=>!c.members.some(b=>b.id===m.id))) throw new AccessDenied();
  const owners=await identityQuery`select parent_id,subsidiary_id,share_bp,valid_from::text as start,valid_until::text as finish
    from ownership where organization_id=${organizationId} and valid_from<${next}
    and (valid_until is null or valid_until>${start}) order by id`;
  const terms=await identityQuery`select m.company_id,m.unit_id,u.representative_id,u.code,m.evidence,m.valid_from::text as joined,
      greatest(m.valid_from,${start}::date)::text as start,least(coalesce(m.valid_until,${next}::date),${next}::date)::text as finish
    from fiscal_unit_members m join fiscal_units u on u.id=m.unit_id
    where m.organization_id=${organizationId} and m.tax='VPB' and m.valid_from<${next}
    and (m.valid_until is null or m.valid_until>${start}) order by m.company_id,m.valid_from`;
  const books:Book[]=[];
  for(const company of c.members) books.push(await within(tx,c,company.id,async()=>{
    const trial=await tx.execute(sql`
      select a.code as local,a.group_code as code,a.name,a.type,a.active,
        coalesce(sum(l.amount_cents) filter (where j.date<${start}),0) as opening,
        coalesce(sum(l.amount_cents) filter (where j.date between ${start} and ${end}),0) as movement
      from accounts a left join journal_lines l on l.account_id=a.id left join journal_entries j on j.id=l.entry_id
      group by a.id order by a.code`);
    const checks:string[]=[];
    const required:Record<string,string>={"9900":"expense","1750":"liability","1220":"asset","1200":"asset","1610":"liability"};
    for (const [code,type] of Object.entries(required)) {
      if(!trial.some(a=>a.local===code&&a.code===code&&a.type===type&&a.active)) checks.push("Controleer groepsrekening "+code);
    }
    const balances=trial.map(a=>{
      if(!a.code && (Number(a.opening)||Number(a.movement))) checks.push("Groepscode ontbreekt op "+a.local);
      return {local:String(a.local),code:String(a.code??a.local),name:String(a.name),type:a.type as Trial["type"],
        opening:Number(a.opening),movement:Number(a.movement)};
    });
    const periods:Book["periods"]=[];
    for(const t of terms.filter(t=>t.company_id===company.id)) {
      const [result]=await tx.execute(sql`
        select coalesce(-sum(l.amount_cents),0) as profit
        from journal_lines l join accounts a on a.id=l.account_id join journal_entries j on j.id=l.entry_id
        where j.date>=${t.start} and j.date<${t.finish} and a.type in ('revenue','expense')`);
      periods.push({unit:Number(t.unit_id),label:String(t.code),representative:t.representative_id?Number(t.representative_id):null,
        joined:String(t.joined),from:String(t.start),until:String(t.finish),evidence:String(t.evidence),result:Number(result.profit)});
    }
    const advance=await tx.execute(sql`
      select j.id,j.date::text as date,j.source_type,l.amount_cents from journal_lines l
      join journal_entries j on j.id=l.entry_id join accounts a on a.id=l.account_id
      where a.group_code='1220' and j.date between ${start} and ${end} and j.source_type<>'group_vpb' order by j.id,l.id`);
    if(advance.some(a=>a.source_type!=="bank")) checks.push("Controleer handmatige posten op 1220");
    const filed=await tx.execute(sql`select quarter from periods where year=${year} and status='filed' order by quarter`);
    const [flags]=await tx.execute(sql`
      select exists(select from month_closures where month>=${year+"-12"}) as locked,
      exists(select from bank_transactions where date<=${end} and status='open') as bank,
      exists(select from receipts where (date is null or date<=${end}) and status in ('new','parsed','error')) as receipts,
      exists(select from invoices where issue_date<=${end} and status='draft') as drafts`);
    if(flags.locked) checks.push("December of een latere maand is al intern afgesloten");
    if(flags.bank || flags.receipts || flags.drafts) checks.push("Controleer open bankregels, bonnen en conceptfacturen");
    return {...company,checks,trial:balances,periods,filed:filed.map(r=>Number(r.quarter)),
      advance:advance.map(a=>({entry:Number(a.id),amount:Number(a.amount_cents),date:String(a.date),source:String(a.source_type)}))};
  }));
  return {year,organizationId,books,issues:group.issues.sort(),
    ownership:owners.map(o=>({parent:Number(o.parent_id),child:Number(o.subsidiary_id),bp:Number(o.share_bp),from:String(o.start),until:o.finish as string|null})),
    pairs:group.history.map(p=>({id:p.id,sellerId:p.sellerId,buyerId:p.buyerId,kind:p.kind,date:p.date,amount:p.amount,
      reference:p.reference,parentId:p.parentId,reversalOf:p.reversalOf,sellerEntry:p.sellerEntry,buyerEntry:p.buyerEntry})).sort((a,b)=>a.id-b.id)};
}

async function history(tx:Tx,c:Context) {
  const data=await tx.select().from(events).where(and(eq(events.organizationId,c.organizationId),eq(events.year,c.year)))
    .orderBy(desc(events.id));
  return data.map(r=>({...r,snapshot:r.snapshot as YearReport,postings:r.postings as Postings}));
}

export async function yearDossier(year:number,version?:number,download=false) {
  const c=await context(year,false,download);
  return db.transaction(async tx=>{
    const log=await history(tx,c);
    const current=version?log.find(r=>r.id===version):log[0];
    if((version||download)&&!current) throw new AccessDenied();
    const snapshot=current?.snapshot??consolidate(await sources(tx,c,false),yearInput.parse({}));
    return {snapshot,current,log:log.map(({id,createdAt,actor,stage,note,previous})=>({id,createdAt,actor,stage,note,previous}))};
  });
}

async function settle(tx:Tx,c:Context,report:YearReport,previous:number,undo?:Postings) {
  const result:Postings={entries:[],pairs:[],transfers:[]};
  const description=(undo?"Heropening":"Jaarafsluiting")+" VPB "+c.year;
  const key="vpb:"+c.organizationId+":"+c.year+":"+previous;
  const root=c.own;
  if (undo?.pairs.length) {
    const [active]=await tx.execute(sql`
      select exists(select from intercompany_transactions p
        where p.parent_id in (${sql.join(undo.pairs.map(id=>sql`${id}`),sql`,`)})
          and not exists(select from intercompany_transactions r where r.reversal_of=p.id)) as found`);
    if(active.found) throw new LedgerError("Controleer eerst de betalingen op de interne VPB-verrekening.");
  }
  await tx.execute(sql`select set_config('freebird.year_close','on',true)`);
  async function entry(company:number,debit:string,credit:string,amount:number,sourceId:string) {
    if(undo) [debit,credit]=[credit,debit];
    const reversal=undo?.transfers[result.transfers.length];
    if(undo && (!reversal||reversal.company!==company||reversal.credit!==debit||reversal.debit!==credit||reversal.amount!==amount))
      throw new LedgerError("De jaarboeking sluit niet meer aan op de oorspronkelijke versie.");
    const id=await within(tx,c,company,()=>postEntry(tx,{
      date:c.end,sourceId,sourceType:"group_vpb",description,allowLockedPeriod:true,reversalOf:reversal?.entry,
      lines:[{accountCode:debit,amountCents:amount},{accountCode:credit,amountCents:-amount}],
    }));
    result.entries.push(id);
    result.transfers.push({company,entry:id,debit,credit,amount});
    return id;
  }
  if(report.tax) await entry(root,"9900","1750",report.tax,key+":last");
  if(report.paid) await entry(root,"1750","1220",report.paid,key+":voorschot");
  for (const {company,cents} of report.allocation) {
    if(!cents || company===root) continue;
    const source=key+":"+company;
    const sellerEntry=await entry(root,"1200","9900",cents,source);
    const buyerEntry=await entry(company,"9900","1610",cents,source);
    const [pair]=await tx.insert(intercompany).values({
      sellerId:root,buyerId:company,sellerEntry,buyerEntry,kind:undo?"reversal":"vpb",
      reversalOf:undo?.pairs[result.pairs.length],amount:cents,date:c.end,service:c.end,
      reason:description,reference:source,origin:"group_vpb",key:source,
    }).returning();
    result.pairs.push(pair.id);
  }
  await tx.execute(sql`select set_config('freebird.year_close','off',true)`);
  return result;
}

export async function advanceYear(raw:z.input<typeof command>) {
  const a=command.parse(raw);
  const c=await context(a.year,true);
  const {year,organizationId}=c;
  if(a.stage!=="draft" && !a.confirmed) throw new LedgerError("Bevestig de gekozen jaarstap.");
  if(a.stage==="reopened" && !a.note) throw new LedgerError("Vul de reden voor heropening in.");
  if((a.stage==="draft")!==!!a.input) throw new LedgerError("Wijzig invoer alleen in een concept.");
  return db.transaction(async tx=>{
    await tx.execute(sql`select pg_advisory_xact_lock(72009,${organizationId}::int)`);
    const log=await history(tx,c);
    const retry=log.find(e=>e.previous===a.previous);
    if(retry && retry.stage===a.stage && retry.note===a.note &&
      (!a.input || isDeepStrictEqual(a.input,retry.snapshot.input))) return retry.id;
    const prev=log[0];
    if((prev?.id??0)!==a.previous) throw new LedgerError("De versie is gewijzigd. Open het dossier opnieuw.");
    if(a.stage!=="draft" && prev?.snapshot.representative!==c.own) throw new AccessDenied();
    if(a.stage==="draft" && prev?.stage==="closed" ||
      a.stage==="approved" && prev?.stage!=="draft" ||
      a.stage==="closed" && prev?.stage!=="approved" ||
      a.stage==="reopened" && prev?.stage!=="closed")
      throw new LedgerError("Doorloop eerst de voorgaande jaarstap.");
    // Dezelfde volgorde als de onderlinge en de btw-afsluiting. Een gewone
    // boeking deelt het laatste slot met lezers, de jaarcontrole is exclusief.
    for(const m of c.members) {
      await tx.execute(sql`select pg_advisory_xact_lock(72005,${m.id}::int)`);
      await tx.execute(sql`select pg_advisory_xact_lock_shared(72002,${m.id}::int)`);
    }
    for(const m of c.members) await tx.execute(sql`select pg_advisory_xact_lock(72007,${m.id}::int)`);
    let snapshot:YearReport;
    let postings:Postings={entries:[],pairs:[],transfers:[]};
    if(a.stage==="reopened") {
      snapshot=prev.snapshot;
      postings=await settle(tx,c,snapshot,prev.id,prev.postings);
    } else {
      const current=consolidate(await sources(tx,c,true),a.input??prev.snapshot.input);
      // PostgreSQL JSONB en JavaScript hanteren verschillende representaties voor -0.
      snapshot=JSON.parse(JSON.stringify(current)) as YearReport;
      if(a.stage!=="draft") {
        if(!isDeepStrictEqual(snapshot,prev.snapshot)) throw new LedgerError("Broncijfers of deelnames gewijzigd. Maak een nieuw concept.");
        if(snapshot.issues.length) throw new LedgerError(snapshot.issues.join(" / "));
      }
      if(a.stage==="closed") {
        if(c.end>=today() || snapshot.facts.books.some(b=>b.filed.length!==4))
          throw new LedgerError("Sluit pas na afloop van het jaar en na vier aangegeven btw-kwartalen per BV.");
        postings=await settle(tx,c,snapshot,prev.id);
      }
    }
    const [event]=await tx.insert(events).values({year,organizationId,previous:a.previous,stage:a.stage,note:a.note,snapshot,postings})
      .returning({id:events.id});
    for (const m of c.members) await within(tx,c,m.id,()=>audit("group_year_events",event.id,a.stage,{previous:a.previous},
      {year,organizationId,note:a.note,entries:postings.transfers.filter(t=>t.company===m.id).map(t=>t.entry)},tx));
    return event.id;
  });
}
