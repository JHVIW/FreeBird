import { and, eq, gt, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, type Tx } from "@/db";
import { activeScope, AccessDenied, type UserScope } from "@/db/scope";
import { accounts, agreements, bankAccounts, bankTransactions, intercompany as pairs,
  journalLines, monthClosures, reconciliations, settings } from "@/db/schema";
import { administrationsFor, authorizePair } from "./administrations";
import { identityQuery } from "@/db/runtime";
import { addDays, addMonths } from "./dates";
import { audit } from "./audit";
import { assertPeriodOpen, LedgerError, postEntry } from "./ledger";
import { normalizeIban } from "./eu";

const id = z.int().positive().max(2147483647);
const cents = z.int().positive().max(999999999999);
const text = z.string().trim().min(1).max(500);
const reference = z.string().trim().min(1).max(80);
const serviceKind = z.enum(["fee", "cost", "interest"]);
const monthString = z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/);
export type Pair = typeof pairs.$inferSelect;
export type Contract = typeof agreements.$inferSelect;
export const serviceCodes = {
  fee: { revenue: "8500", expense: "4400" },
  cost: { revenue: "8520", expense: "4420" },
  interest: { revenue: "8510", expense: "4410" },
};
export const labels: Record<string,string> = {
  fee: "Managementfee", cost: "Kostendeling", interest: "Rente", loan: "Lening", payment: "Betaling", reversal: "Tegenboeking", vat: "Btw-verrekening",
  vpb: "VPB-verrekening",
  opening: "Beginsaldo rekening-courant",
};
export function monthDates(month: string) {
  const start = monthString.parse(month) + "-01";
  return { start, end: addDays(addMonths(start,1),-1) };
}

async function current(write = true) {
  const scope = await activeScope();
  if (scope.origin !== "web" || (write && scope.permission !== "book")) throw new AccessDenied();
  return scope;
}

// Wissel uitsluitend binnen dezelfde PostgreSQL-transactie en na controle van beide administraties.
// postEntry, de auditregels en de bankkoppeling ontvangen altijd diezelfde tx.
async function inBook<T>(tx: Tx, companyId: number, fn: () => Promise<T>) {
  const [before] = await tx.execute(sql`select current_setting('freebird.company_id') as id`);
  await tx.execute(sql`select set_config('freebird.company_id',${String(companyId)},true)`);
  const result = await fn();
  await tx.execute(sql`select set_config('freebird.company_id',${String(before.id)},true)`);
  return result;
}

async function lock(tx: Tx, ids: number[]) {
  // Gelijke volgorde voor A→B en B→A. Synchroniseer ook met de maandafsluiting.
  for (const n of [...new Set(ids)].sort((a,b) => a-b)) {
    await tx.execute(sql`select pg_advisory_xact_lock(72005,${n}::int)`);
    await tx.execute(sql`select pg_advisory_xact_lock_shared(72002,${n}::int)`);
  }
}
async function allow(tx: Tx, user: UserScope, other: number) {
  await authorizePair(user,user.companyId,id.parse(other));
  const [r] = await tx.execute(sql`select freebird_ic_allowed(${user.companyId},${other}) as ok`);
  if (!r.ok) throw new AccessDenied();
}

const distribution = z.array(z.strictObject({ buyerId:id, weight:z.int().min(1).max(10000) })).min(1).max(100);
export function distribute(total: number, parts: z.input<typeof distribution>) {
  cents.parse(total);
  const items = distribution.parse(parts);
  if (new Set(items.map(p => p.buyerId)).size !== items.length || items.reduce((s,p) => s+p.weight,0)!==10000)
    throw new LedgerError("Kies verschillende ontvangers en verdeel precies 100%.");
  // Grootste rest, stabiel op administratie-id. Het product kan buiten het veilige JS-bereik vallen.
  const sorted = items.map(p => {
    const n = BigInt(total) * BigInt(p.weight);
    return { ...p, amount:Number(n / BigInt(10000)), remainder:Number(n % BigInt(10000)) };
  }).sort((a,b) => b.remainder-a.remainder || a.buyerId-b.buyerId);
  const left = total - sorted.reduce((s,p) => s+p.amount,0);
  return sorted.map(({buyerId,weight,amount},i) => ({buyerId,weight,amount:amount+(i<left?1:0)}));
}

const contractInput = z.strictObject({
  reference, kind:serviceKind, total:cents, start:monthString, end:monthString.optional(),
  basis:text, parts:distribution,
});
export async function createAgreement(input: z.input<typeof contractInput>) {
  const v = contractInput.parse(input);
  const user = await current();
  const sellerId = user.companyId;
  const start = monthDates(v.start).start, end = v.end ? monthDates(v.end).start : null;
  if (end && end<=start) throw new LedgerError("De eerste maand buiten de afspraak moet later liggen.");
  const parts = distribute(v.total,v.parts);
  if (parts.some(p => !p.amount)) throw new LedgerError("Een deel is nul cent. Pas de verdeling aan.");
  const rows = parts.map(p => ({ sellerId, ...p, start, end, basis:v.basis, total:v.total,
    reference:v.reference, kind:v.kind, ...serviceCodes[v.kind] }));
  return db.transaction(async tx => {
    for (const p of parts) await allow(tx,user,p.buyerId);
    await lock(tx,[sellerId,...parts.map(p => p.buyerId)]);
    const old = await tx.select().from(agreements).where(and(eq(agreements.sellerId,sellerId),eq(agreements.reference,v.reference)));
    if (old.length) {
      if (old.length!==rows.length || !rows.every(row => old.some(o =>
        Object.entries(row).every(([k,val]) => o[k as keyof Contract]===val)))) throw new LedgerError("De contractreferentie is al anders gebruikt.");
      return old;
    }
    const saved = await tx.insert(agreements).values(rows).returning();
    for (const row of saved) await audit("intercompany_agreements",row.id,"create",null,row,tx);
    return saved;
  });
}

async function eligibility(tx: Tx, seller: number, buyer: number, first: string, last: string) {
  const [row] = await tx.execute(sql`select freebird_ic_evidence(${seller},${buyer},${first}::date,${last}::date) as evidence`);
  if (!row.evidence) throw new LedgerError("Controleer vestigingslanden en gezamenlijke btw-deelname over de hele prestatieperiode.");
  return row.evidence;
}

async function checkBook(tx: Tx, companyId: number, date: string, codes: Record<string,string>) {
  await inBook(tx, companyId, async () => {
    const [closed] = await tx.select().from(monthClosures).where(gte(monthClosures.month,date.slice(0,7))).limit(1);
    if (closed) throw new LedgerError("Boekingsmaand is intern afgesloten.");
    await assertPeriodOpen(tx,date);
    if (!Object.keys(codes).length) return;
    const list = await tx.select().from(accounts).where(inArray(accounts.code,Object.keys(codes)));
    for (const [code,type] of Object.entries(codes)) {
      if (!list.some(a => a.code===code && a.active && a.type===type && a.groupCode===code))
        throw new LedgerError("Controleer de rekeningsoort en groepscode van " + code + ".");
    }
  });
}

type Service = { kind:z.infer<typeof serviceKind>; revenue:string; expense:string };
async function preflight(tx: Tx, s: number, b: number, first: string, last: string, date: string, codes: Service) {
  const evidence = await eligibility(tx,s,b,first,last);
  await checkBook(tx,s,date,{"1200":"asset",[codes.revenue]:"revenue"});
  await checkBook(tx,b,date,{"1610":"liability",[codes.expense]:"expense"});
  return evidence;
}
function asService(row: Contract): Service {
  return { kind:serviceKind.parse(row.kind), revenue:row.revenue, expense:row.expense };
}
function activeContract(s: number, start: string) {
  return and(eq(agreements.sellerId,s), lte(agreements.start,start), or(isNull(agreements.end),gt(agreements.end,start)));
}

export async function proposals(month: string) {
  const { start,end } = monthDates(month);
  const user = await current(false);
  return db.transaction(async tx => {
    const items = await tx.select().from(agreements).where(activeContract(user.companyId,start)).orderBy(agreements.id);
    const result = [];
    for (const a of items) {
      const [pair] = await tx.select().from(pairs).where(and(eq(pairs.agreementId,a.id),eq(pairs.service,end)));
      let blocked: string | null = null;
      if (!pair) {
        try {
          await preflight(tx,a.sellerId,a.buyerId,start,end,end,asService(a));
        } catch(e) {
          if (!(e instanceof LedgerError)) throw e;
          blocked = e.message;
        }
      }
      result.push({ agreement:a, pair, blocked });
    }
    return result;
  });
}

type BankLink = { id:number; code:string; amount:number; iban:string; other:string | null };
async function bankLeg(tx:Tx, company:number, bankId:number, amount:number, date:string): Promise<BankLink> {
  return inBook(tx,company,async () => {
    const [r] = await tx.select({ t:bankTransactions, a:bankAccounts }).from(bankTransactions)
      .innerJoin(bankAccounts,eq(bankAccounts.id,bankTransactions.bankAccountId))
      .where(eq(bankTransactions.id,bankId)).for("update",{of:bankTransactions});
    if (!r || !r.a.active || r.t.status!=="open" || r.t.amountCents!==amount || r.t.currency!=="EUR" || r.t.date!==date)
      throw new LedgerError("Controleer bankmutatie, boekdatum en bedrag aan beide kanten.");
    const [rec] = await tx.select().from(reconciliations).where(eq(reconciliations.bankTransactionId,bankId)).limit(1);
    if (rec) throw new LedgerError("Bankmutatie is al gekoppeld.");
    return {id:bankId, code:r.a.ledgerAccountCode, amount, iban:r.a.iban, other:r.t.counterpartyIban};
  });
}
async function linkBank(tx:Tx, company:number, leg:BankLink, entry:number) {
  await inBook(tx,company,async () => {
    await tx.insert(reconciliations).values({bankTransactionId:leg.id, targetType:"entry", targetId:entry,
      journalEntryId:entry, amountCents:leg.amount});
    await tx.update(bankTransactions).set({status:"booked",suggestions:null}).where(eq(bankTransactions.id,leg.id));
  });
}

const bankFields = { sellerBank:id, buyerBank:id, date:z.iso.date(), amount:cents, reference, reason:text };
const operation = z.discriminatedUnion("kind",[
  z.strictObject({ kind:z.literal("contract"), agreementId:id, month:monthString }),
  z.strictObject({ kind:z.literal("loan"), buyerId:id, ...bankFields }),
  z.strictObject({ kind:z.literal("payment"), parentId:id, ...bankFields }),
  z.strictObject({ kind:z.literal("reversal"), reversalOf:id, date:z.iso.date(), reason:text }),
  z.strictObject({ kind:serviceKind, buyerId:id, service:z.iso.date(), date:z.iso.date(), amount:cents, reference, reason:text }),
]);
type Request = z.input<typeof operation>;

async function pairById(tx: Tx, seller: number, pairId: number) {
  const [p] = await tx.select().from(pairs).where(and(eq(pairs.id,pairId),eq(pairs.sellerId,seller)));
  if (!p) throw new AccessDenied();
  return p;
}
async function resolve(tx: Tx, s: number, v: Request) {
  const blank = { sellerId:s, agreementId:null, parentId:null, reversalOf:null, sellerBank:null, buyerBank:null };
  if (v.kind==="contract") {
    const {start,end} = monthDates(v.month);
    const [a] = await tx.select().from(agreements).where(and(eq(agreements.id,v.agreementId),activeContract(s,start)));
    if (!a) throw new LedgerError("Geen toegankelijke afspraak voor deze maand.");
    const data = { ...blank, buyerId:a.buyerId, agreementId:a.id, amount:a.amount, kind:a.kind, service:end, date:end,
      key:"contract:"+a.id+":"+v.month, origin:"contract", reason:a.basis, reference:a.reference };
    return { data, service:asService(a), first:start };
  }
  if (v.kind==="reversal") {
    const p = await pairById(tx,s,v.reversalOf);
    if (["reversal","vat","vpb","opening"].includes(p.kind) || v.date<p.date) throw new LedgerError("Kies een originele boeking en een geldige correctiedatum.");
    const data = { ...blank, ...v, buyerId:p.buyerId, amount:p.amount, reference:p.reference, service:p.service,
      key:"reversal:"+p.id, origin:"correction" };
    return { data, original:p };
  }
  if (v.kind==="payment" || v.kind==="loan") {
    const p = v.kind==="payment" ? await pairById(tx,s,v.parentId) : undefined;
    if (p && (p.parentId || p.reversalOf || p.date>v.date)) throw new LedgerError("Ongeldige open positie.");
    const data = { ...blank, ...v, buyerId:v.kind==="loan"?v.buyerId:p!.buyerId, service:v.date,
      key:"bank:"+v.reference, origin:"bank" };
    return { data, original:p };
  }
  return { data:{ ...blank,...v, key:"manual:"+v.reference, origin:"manual" },
    service:{kind:v.kind,...serviceCodes[v.kind]}, first:v.service };
}

function openAmount(pair: Pair, entries: Pair[]) {
  const reversed = new Set(entries.map(r=>r.reversalOf));
  if (reversed.has(pair.id)) return 0;
  return entries.filter(r=>r.parentId===pair.id && !reversed.has(r.id)).reduce((left,r)=>left-r.amount,pair.amount);
}
async function opposite(tx: Tx, company: number, entryId: number) {
  return inBook(tx,company,async () => {
    const rows = await tx.select({accountCode:accounts.code, cents:journalLines.amountCents})
      .from(journalLines).innerJoin(accounts,eq(accounts.id,journalLines.accountId)).where(eq(journalLines.entryId,entryId));
    return rows.map(r=>({ accountCode:r.accountCode, amountCents:-r.cents }));
  });
}
async function reopenBank(tx:Tx, company:number, bankId:number, entry:number) {
  await inBook(tx,company,async () => {
    const [bank] = await tx.select().from(bankTransactions).where(eq(bankTransactions.id,bankId)).for("update");
    // Open alleen mutaties die nog op hun oorspronkelijke datum geboekt kunnen worden.
    await checkBook(tx,company,bank.date,{});
    const old = await tx.delete(reconciliations).where(and(eq(reconciliations.bankTransactionId,bankId),
      eq(reconciliations.journalEntryId,entry))).returning();
    if (old.length!==1 || bank.status!=="booked") throw new LedgerError("Controleer de eerdere bankkoppeling.");
    await tx.update(bankTransactions).set({status:"open"}).where(eq(bankTransactions.id,bankId));
  });
}

function lines(debit:string,credit:string,amount:number) {
  return [{accountCode:debit,amountCents:amount},{accountCode:credit,amountCents:-amount}];
}
export async function postPair(input: Request) {
  const user = await current();
  const v = operation.parse(input);
  return db.transaction(async tx => {
    const {data,original,service,first} = await resolve(tx,user.companyId,v);
    const {sellerId:s,buyerId:b,amount,date,kind,key} = data;
    await allow(tx,user,b);
    await lock(tx,[s,b]);
    const both = and(eq(pairs.sellerId,s),eq(pairs.buyerId,b));
    const [old] = await tx.select().from(pairs).where(and(both,eq(pairs.key,key)));
    if (old) {
      if (Object.entries(data).some(([k,v])=>old[k as keyof Pair]!==v))
        throw new LedgerError("Dezelfde opdracht heeft afwijkende gegevens.");
      return old;
    }

    let sellerLines, buyerLines, vatEvidence:unknown = null;
    let left:BankLink | undefined, right:BankLink | undefined;
    if (service) {
      vatEvidence = await preflight(tx,s,b,first!,data.service,date,service);
      sellerLines = lines("1200",service.revenue,amount);
      buyerLines = lines(service.expense,"1610",amount);
    } else if (kind==="reversal" && original) {
      const history = await tx.select().from(pairs).where(both);
      if (history.some(p=>p.reversalOf===original.id) || openAmount(original,history)!==original.amount)
        throw new LedgerError("Corrigeer eerst de gekoppelde betalingen.");
      sellerLines = await opposite(tx,s,original.sellerEntry);
      buyerLines = await opposite(tx,b,original.buyerEntry);
      if (original.sellerBank && original.buyerBank) {
        if (date!==original.date) throw new LedgerError("Bankkoppelingen kunnen alleen op de oorspronkelijke open bankdatum worden hersteld.");
        await reopenBank(tx,s,original.sellerBank,original.sellerEntry);
        await reopenBank(tx,b,original.buyerBank,original.buyerEntry);
      }
    } else {
      const advance = kind==="loan";
      const loan = advance || original?.kind==="loan";
      const debit = loan?"0350":"1200", credit = loan?"0950":"1610";
      if (advance) {
        for (const n of [s,b]) await inBook(tx,n,async()=>{
          const [row] = await tx.select({country:sql<string>`upper(${settings.value}->>'country')`})
            .from(settings).where(eq(settings.key,"company"));
          if (row?.country!=="NL") throw new LedgerError("Controleer de vestigingslanden van beide partijen.");
        });
      } else {
        const history = await tx.select().from(pairs).where(both);
        if (!original || amount>openAmount(original,history))
          throw new LedgerError("Het bedrag overschrijdt de open positie.");
        if (history.some(p=>p.parentId===original.id && p.date>date))
          throw new LedgerError("Verwerk betalingen voor deze positie op datumvolgorde.");
      }
      const paid = advance ? -amount : amount;
      left = await bankLeg(tx,s,data.sellerBank!,paid,date);
      right = await bankLeg(tx,b,data.buyerBank!,-paid,date);
      if (!left.other || !right.other || normalizeIban(left.other)!==normalizeIban(right.iban)
        || normalizeIban(right.other)!==normalizeIban(left.iban) || normalizeIban(left.iban)===normalizeIban(right.iban))
        throw new LedgerError("De twee tegenrekeningen komen niet overeen.");
      if (["1200","0350"].includes(left.code) || ["1200","0350"].includes(right.code))
        throw new LedgerError("Ongeldige grootboekrekening voor de bank.");
      await checkBook(tx,s,date,{[debit]:"asset",[left.code]:"asset"});
      await checkBook(tx,b,date,{[credit]:"liability",[right.code]:"asset"});
      sellerLines = lines(left.code,debit,paid);
      buyerLines = lines(credit,right.code,paid);
    }
    const common = { date, description:labels[kind]+" · "+data.reference, sourceType:"intercompany", sourceId:key };
    const reverse = kind==="reversal" ? original : undefined;
    const sellerEntry = await postEntry(tx,{...common, lines:sellerLines, reversalOf:reverse?.sellerEntry});
    const buyerEntry = await inBook(tx,b,()=>postEntry(tx,{...common, lines:buyerLines, reversalOf:reverse?.buyerEntry}));
    const [saved] = await tx.insert(pairs).values({...data,sellerEntry,buyerEntry,vatEvidence}).returning();
    if (left && right) {
      await linkBank(tx,s,left,sellerEntry);
      await linkBank(tx,b,right,buyerEntry);
    }
    for (const [company,entry] of [[s,sellerEntry],[b,buyerEntry]]) {
      await inBook(tx,company,()=>audit("intercompany_transactions",saved.id,kind,null,
        {entry,reference:data.reference,reason:data.reason,amount,date,reversalOf:data.reversalOf},tx));
    }
    return saved;
  });
}

type MatrixLine = { sellerId:number; buyerId:number; category:string; receivable:number; payable:number; expected:number };
export async function reconciliation(month:string, requireClose=false, existing?:Tx) {
  const {start,end} = monthDates(month);
  const user = await current(false);
  const { memberships,groups } = await administrationsFor(user);
  const own = memberships.find(r=>r.id===user.companyId);
  if (!own?.can_book || !groups.some(g=>g.id===own.organization_id && g.can_pair)) throw new AccessDenied();
  const members = memberships.filter(r=>r.organization_id===own.organization_id && r.can_book)
    .map(r=>({ id:Number(r.id), code:String(r.code), name:String(r.name), close:Boolean(r.can_close) }));
  const [total] = await identityQuery`select count(*)::int as n from companies where active and organization_id=${own.organization_id}`;
  const complete = total.n===members.length && members.length>1;
  if (requireClose && (!complete || members.some(m=>!m.close))) throw new AccessDenied();
  if (members.length<2) throw new AccessDenied();
  const inspect = async (tx:Tx) => {
    const ids = members.map(m=>m.id);
    for (const n of ids) if (n!==own.id) await allow(tx,user,n);
    await lock(tx,ids);
    const all:Pair[] = [];
    const due:Contract[] = [];
    const legs = new Map<number,{company:number;code:string;amount:number}[]>();
    const banks = [];
    for (const m of members) {
      const company = m.id;
      const data = await inBook(tx,company,async () => {
        const history = await tx.select().from(pairs).where(and(eq(pairs.sellerId,company),lte(pairs.date,end),
          inArray(pairs.buyerId,ids))).orderBy(pairs.id);
        const contracts = await tx.select().from(agreements).where(and(eq(agreements.sellerId,company),
          inArray(agreements.buyerId,ids),lte(agreements.start,start)));
        const entries = await tx.execute(sql`
          select l.entry_id, coalesce(a.group_code,a.code) as code, l.amount_cents
          from journal_lines l join accounts a on l.account_id=a.id join journal_entries j on j.id=l.entry_id
          where j.date<=${end} and coalesce(a.group_code,a.code) in ('1200','1610','0350','0950')`);
        const bank = await tx.select({id:bankTransactions.id, amount:bankTransactions.amountCents,
          date:bankTransactions.date, name:bankTransactions.counterpartyName})
          .from(bankTransactions).where(and(eq(bankTransactions.status,"open"),gte(bankTransactions.date,start),
            lte(bankTransactions.date,end),eq(bankTransactions.currency,"EUR"))).orderBy(bankTransactions.id);
        return { history,contracts,entries,bank };
      });
      all.push(...data.history);
      due.push(...data.contracts);
      banks.push({company,items:data.bank});
      for (const l of data.entries) {
        const n = Number(l.entry_id);
        const list = legs.get(n) ?? [];
        list.push({company,code:String(l.code),amount:Number(l.amount_cents)});
        legs.set(n,list);
      }
    }
    const issues:string[] = [];
    if (!complete) issues.push("Beperkt overzicht. Voor de groepscontrole zijn alle actieve administraties nodig.");
    const index = new Map(all.map(p=>[p.id,p]));
    const lines = new Map<string,MatrixLine>();
    const positions = [];
    for (const p of all) {
      const source = p.reversalOf ? index.get(p.reversalOf) : p;
      const root = source?.parentId ? index.get(source.parentId) : source;
      if (!root || !source) { issues.push("Ontbrekende bron bij paar "+p.id); continue; }
      const loan = root.kind==="loan";
      const category = loan ? "Lening" : root.kind==="interest" ? "Rente" : "Rekening-courant";
      const key = [p.sellerId,p.buyerId,category].join("/");
      const line = lines.get(key) ?? {sellerId:p.sellerId,buyerId:p.buyerId,category,receivable:0,payable:0,expected:0};
      const sign = (p.reversalOf ? -1 : 1) * (source.parentId ? -1 : 1);
      const expected = sign*p.amount;
      for (const [entry,side,code] of [[p.sellerEntry,1,loan?"0350":"1200"],[p.buyerEntry,-1,loan?"0950":"1610"]] as const) {
        const rows = legs.get(entry) ?? [];
        const booked = side*rows.filter(l=>l.code===code).reduce((s,l)=>s+l.amount,0);
        if (rows.length!==1 || booked!==expected)
          issues.push("Paar "+p.id+" · rekening "+code+" · verschil "+(booked-expected)+" cent");
        if (side===1) line.receivable+=booked;
        else line.payable+=booked;
        legs.delete(entry);
      }
      line.expected+=expected;
      lines.set(key,line);
      if (!p.parentId && !p.reversalOf) positions.push({pair:p,open:openAmount(p,all)});
    }
    for (const [entry,rows] of legs) for (const l of rows)
      issues.push("Ongekoppelde post "+entry+" · "+members.find(m=>m.id===l.company)?.code+" · "+l.code+" · "+l.amount+" cent");
    const booked = new Set(all.map(p=>p.agreementId+"/"+p.service));
    for (const a of due) {
      for (let d=a.start; d<=start && (!a.end || d<a.end); d=addMonths(d,1)) {
        if (!booked.has(a.id+"/"+addDays(addMonths(d,1),-1))) {
          issues.push("Voorstel ontbreekt bij "+a.reference+" · "+d.slice(0,7));
          break;
        }
      }
    }
    return { members, banks, issues, matrix:[...lines.values()], positions, history:all };
  };
  return existing ? inspect(existing) : db.transaction(inspect);
}

// Centrale voorwaarde voor de latere groepsafsluiting. Geen wijziging van maand- of aangiftestatus.
export async function assertGroupReady(month:string, tx?:Tx) {
  const report = await reconciliation(month,true,tx);
  if (report.issues.length) throw new LedgerError("Groepsafsluiting geblokkeerd. "+report.issues[0]);
  return report.matrix;
}
