import type { Sql } from "postgres";

export type Role = "web" | "worker" | "auth" | "backup";
export const roles: Role[] = ["web", "worker", "auth", "backup"];

export function roleName(kind: Role) {
  const prefix = process.env.FREEBIRD_ROLE_PREFIX || "freebird";
  if (!/^[a-z][a-z0-9_]{0,40}$/.test(prefix)) throw new Error("Ongeldig rolvoorvoegsel");
  return prefix + "_" + kind;
}

// We controleren de werkelijk verbonden gebruiker, niet alleen de opgegeven URL.
export async function checkConnection(client: Sql, kind: Exclude<Role, "backup">) {
  const [r] = await client`
    select current_user as name, current_database() as db, session_user = current_user as original,
      (rolsuper or rolcreaterole or rolcreatedb or rolreplication or rolbypassrls or rolinherit) as unsafe,
      (exists(select from pg_database where datname=current_database() and datdba=r.oid)
        or exists(select from pg_class where relnamespace='public'::regnamespace and relowner=r.oid)
        or has_schema_privilege('public','CREATE')) as owns,
      exists(select from pg_auth_members m where m.member=r.oid and m.roleid<>'freebird_company'::regrole) as extra,
      exists(select from pg_roles p where p.rolname='freebird_company' and
        (p.rolsuper or p.rolbypassrls or p.rolcanlogin or p.rolcreatedb or p.rolcreaterole
          or exists(select from pg_auth_members where member=p.oid)
          or exists(select from pg_class where relnamespace='public'::regnamespace and relowner=p.oid))) as bad_group,
      pg_has_role(r.oid,'freebird_company','MEMBER') as books,
      has_any_column_privilege('users','SELECT') as identity_read,
      exists(select from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('r','p')
        and (has_table_privilege(c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
          or (c.relrowsecurity and has_any_column_privilege(c.oid,'SELECT')))) as direct
    from pg_roles r where r.rolname=current_user`;
  if (!r || r.name !== roleName(kind) || !r.original || r.unsafe || r.owns || r.extra || r.bad_group || r.direct ||
    r.books !== (kind !== "auth") || r.identity_read !== (kind === "auth"))
    throw new Error("Onveilige of verkeerd toegewezen PostgreSQL-rol voor " + kind);
  return String(r.db);
}
