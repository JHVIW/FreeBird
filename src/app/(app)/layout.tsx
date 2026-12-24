import { redirect } from "next/navigation";
import { AccessDenied, authorize } from "@/db/scope";
import { requestScope } from "@/lib/request-scope";
import { administrationsFor } from "@/lib/administrations";
import { CompanyLinks } from "@/components/company-links";
import { eq, inArray, sql as dsql } from "drizzle-orm";
import { db } from "@/db";
import { bankTransactions, receipts } from "@/db/schema";
import { Sidebar } from "@/components/sidebar";
import { getSetting } from "@/lib/settings";
import { logout } from "../actions/auth";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const scope = await requestScope("read");
  await authorize(scope).catch(e => {
    if (e instanceof AccessDenied) redirect("/administraties");
    throw e;
  });
  const { memberships } = await administrationsFor(scope);
  const active = memberships.find(c => c.id === scope.companyId);
  if (!active) redirect("/administraties");
  const [[b], [r], bunq, company] = await Promise.all([
    db.select({ n: dsql<number>`count(*)` }).from(bankTransactions).where(eq(bankTransactions.status, "open")),
    db.select({ n: dsql<number>`count(*)` }).from(receipts).where(inArray(receipts.status, ["new", "parsed", "error"])),
    getSetting("bunq"),
    getSetting("company"),
  ]);
  const sync = bunq.lastSyncAt ? new Date(bunq.lastSyncAt).toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null;
  return (
    <CompanyLinks companyId={scope.companyId}>
    <div className="shell">
      <Sidebar canManage={active.can_manage}
        counts={{ bank: Number(b.n), inkoop: Number(r.n) }}
        logout={logout}
        footer={<><strong>{company.name || active.name}</strong>{bunq.apiKey ? <span className="ok">bunq bijgewerkt {sync ?? "nog niet"}</span> : <span>bunq niet gekoppeld</span>}</>}
      />
      <main className="main">
        <div className="company-bar">
          <strong>{company.name || active.name} ({active.code})</strong>
          {!active.can_book && <span>Geen boekrechten</span>}
          <a href="/administraties">Andere administratie</a>
        </div>
        {children}
      </main>
    </div>
    </CompanyLinks>
  );
}
