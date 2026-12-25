import { and, eq, lte, sql, desc, inArray, count } from "drizzle-orm";
import { db, type Executor } from "@/db";
import { activeScope, AccessDenied } from "@/db/scope";
import { monthClosures, bankAccounts, bankTransactions, receipts } from "@/db/schema";
import { addDays, addMonths, today } from "./dates";
import { accountBalances } from "./reports";
import { audit } from "./audit";

function dates(month: string) {
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Ongeldige maand");
  const from = month + "-01";
  return { from, to: addDays(addMonths(from, 1), -1) };
}

async function calculate(ex: Executor, month: string) {
  const { from, to } = dates(month);
  const cumulative = await accountBalances(null, to, ex);
  const movement = await accountBalances(from, to, ex);
  const bankCodes = new Set(["1000", ...(await ex.select().from(bankAccounts)).map(b => b.ledgerAccountCode)]);
  const rows = cumulative.map(r => ({
    code: r.code, name: r.name, group: r.groupCode ?? r.code, type: r.type, cents: r.cents,
    change: movement.find(m => m.id === r.id)?.cents ?? 0,
  }));
  const total = (filter: (r: typeof rows[number]) => boolean) => rows.filter(filter).reduce((sum,r) => sum + r.cents, 0);
  const groupTypes = new Map<string, string>();
  for (const r of rows) {
    if (groupTypes.has(r.group) && groupTypes.get(r.group) !== r.type)
      throw new Error("Tegenstrijdige rekeningsoorten voor groepscode " + r.group);
    groupTypes.set(r.group, r.type);
  }
  // Subtract from zero so an empty balance survives a JSONB round trip unchanged.
  const revenue = 0 - movement.filter(a => a.type === "revenue").reduce((n,r) => n + r.cents, 0);
  const costs = movement.filter(a => a.type === "expense").reduce((n,r) => n + r.cents, 0);
  return {
    month, rows, revenue, costs, result: revenue - costs, bank: total(r => bankCodes.has(r.code)),
    receivable: total(r => r.code === "1100"), payable: 0 - total(r => r.code === "1600"),
    equipment: total(r => ["0200","0210"].includes(r.code)), assets: total(r => r.type === "asset"),
    liabilities: 0 - total(r => r.type === "liability"), equity: 0 - total(r => ["equity","expense","revenue"].includes(r.type)),
    difference: total(() => true),
  };
}

type Snapshot = Awaited<ReturnType<typeof calculate>>;

async function overview(ex: Executor, month: string) {
  const { to } = dates(month);
  const [closure] = await ex.select().from(monthClosures).where(eq(monthClosures.month, month));
  const [latest] = await ex.select().from(monthClosures).orderBy(desc(monthClosures.month)).limit(1);
  const [bank] = await ex.select({ n: count() }).from(bankTransactions)
    .where(and(lte(bankTransactions.date, to), eq(bankTransactions.status,"open")));
  const [pending] = await ex.select({ n: count() }).from(receipts)
    .where(and(lte(receipts.date, to), inArray(receipts.status, ["new", "parsed", "error"])));
  const report = closure ? closure.snapshot as Snapshot : await calculate(ex, month);
  return { report, closure, lockedThrough: latest?.month, bankOpen: bank.n, receiptsOpen: pending.n, ended: to < today() };
}

export async function monthOverview(month: string) {
  return db.transaction(tx => overview(tx, month));
}

export async function closeMonth(month: string) {
  const scope = await activeScope();
  if (scope.origin !== "web" || scope.permission !== "close") throw new AccessDenied();
  dates(month);
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(72002,${scope.companyId}::int)`);
    const status = await overview(tx, month);
    if (status.closure) return status.closure.snapshot as Snapshot;
    if (status.lockedThrough && status.lockedThrough >= month) throw new Error("Een latere maand is al afgesloten.");
    if (!status.ended) throw new Error("De maand is nog niet voorbij.");
    if (status.bankOpen || status.receiptsOpen) throw new Error("Verwerk eerst de open bankmutaties en gedateerde bonnen.");
    if (status.report.difference !== 0) throw new Error("De proefbalans sluit niet.");
    await tx.insert(monthClosures).values({ month, snapshot: status.report });
    await audit("month_closures", month, "close", null, { result: status.report.result }, tx);
    return status.report;
  });
}
