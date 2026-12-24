import { redirect } from "next/navigation";
import { logout } from "../actions/auth";
import { identity } from "@/lib/request-scope";
import { administrationsFor, membershipsAt } from "@/lib/administrations";
import { AccessDenied } from "@/db/scope";
import { today } from "@/lib/dates";
import { z } from "zod";

export const dynamic = "force-dynamic";
export const metadata = { title: "Administraties" };

export default async function Administraties({ searchParams }: { searchParams: Promise<{ datum?: string }> }) {
  const user = await identity();
  const { login, memberships, groups } = await administrationsFor(user).catch(e => {
    if (e instanceof AccessDenied) redirect("/login");
    throw e;
  });
  const on = z.iso.date().safeParse((await searchParams).datum).data ?? today();
  return <main className="company-picker">
    <div className="top">
      <div><h1>Administraties</h1><p className="muted">Ingelogd als {login}</p></div>
      <form action={logout}><button className="btn">Uitloggen</button></form>
    </div>
    {!memberships.length && <p>Er zijn geen administraties aan je account toegewezen.</p>}
    <div className="stack">{memberships.map(c =>
      <a key={c.id} href={`/c/${c.id}`} className="company-item">
        <strong>{c.name} ({c.code})</strong><span>{["Lezen", c.can_book && "boeken", c.can_close && "afsluiten",
          c.can_export && "exporteren", c.can_manage && "beheren"].filter(Boolean).join(", ")}</span>
      </a>)}</div>
    {groups.length > 0 && <>
      <h2>Fiscale eenheden</h2>
      <form className="row"><label htmlFor="datum">Peildatum</label>
        <input type="date" name="datum" id="datum" className="inp" defaultValue={on} />
        <button className="btn">Tonen</button></form>
      {await Promise.all(groups.map(async g => {
        const rows = await membershipsAt(user, g.id, on);
        return <section key={g.id}>
          <h3>{g.name}</h3>
          {rows.length ? <table>
            <thead><tr><th>Belasting</th><th>Eenheid</th><th>Administratie</th><th>Vanaf</th></tr></thead>
            <tbody>{rows.map(r => <tr key={r.tax + "/" + r.code}><td>{r.tax}</td><td>{r.unit_code}</td>
              <td>{r.code}</td><td>{String(r.valid_from)}</td></tr>)}</tbody>
          </table> : <p className="muted">Geen bevestigde deelnames op deze datum.</p>}
        </section>;
      }))}
    </>}
  </main>;
}
