import type { Sql } from "postgres";
import { roles, roleName } from "./roles";

export function credentials() {
  const values = roles.map(kind => {
    const password = process.env["FREEBIRD_" + kind.toUpperCase() + "_PASSWORD"] ?? "";
    if (!/^[a-zA-Z0-9_-]{20,128}$/.test(password))
      throw new Error("Kies een apart URL-veilig wachtwoord van minstens 20 tekens voor " + kind);
    return { kind, name: roleName(kind), password };
  });
  const owner = new URL(process.env.MIGRATION_DATABASE_URL!);
  if (new Set([...values.map(v => v.password), decodeURIComponent(owner.password)]).size !== values.length + 1)
    throw new Error("Gebruik vijf verschillende databasewachtwoorden.");
  return values;
}

// Uitgevoerd door de migratiebeheerder. Een bestaande rol van een andere installatie blijft onaangeroerd.
export async function provision(sql: Sql, accounts: ReturnType<typeof credentials>) {
  await sql.begin(async tx => {
    const [db] = await tx`select current_database() as name`;
    const database = tx(db.name);
    await tx`revoke create on schema public from public`;
    await tx`revoke connect on database ${database} from public`;
    await tx`set local password_encryption='scram-sha-256'`;
    for (const { kind, name, password } of accounts) {
      const role = tx(name);
      const label = "FreeBird/" + db.name + "/" + kind;
      const [old] = await tx`select shobj_description(oid, 'pg_authid') as label from pg_roles where rolname=${name}`;
      if (old && old.label !== label) throw new Error("Conflicterende PostgreSQL-rol " + name);
      if (!old) await tx`create role ${role} nologin noinherit`;
      await tx`select set_config('freebird.provision_role',${name},true),
        set_config('freebird.provision_pass',${password},true), set_config('freebird.provision_label',${label},true)`;
      await tx`do $$
        begin
          execute format('alter role %I login noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls password %L',
            current_setting('freebird.provision_role'),current_setting('freebird.provision_pass'));
          execute format('comment on role %I is %L',current_setting('freebird.provision_role'),current_setting('freebird.provision_label'));
        end $$`;
      await tx`grant connect on database ${database} to ${role}`;
      await tx`grant usage on schema public to ${role}`;
      await tx`revoke all on all tables in schema public from ${role}`;
      if (kind === "backup") {
        await tx`alter role ${role} bypassrls`;
        for (const schema of ["public", "drizzle"]) {
          await tx`grant usage on schema ${tx(schema)} to ${role}`;
          await tx`grant select on all tables in schema ${tx(schema)} to ${role}`;
          await tx`grant select on all sequences in schema ${tx(schema)} to ${role}`;
        }
      } else if (kind === "auth") {
        await tx`grant select (id,login,session_version,active) on users to ${role}`;
        await tx`grant select on companies, organizations, organization_members, company_members, fiscal_units,
          fiscal_unit_members, ownership to ${role}`;
        await tx`grant execute on function public.freebird_login(text) to ${role}`;
      } else {
        await tx`grant freebird_company to ${role} with inherit false, set true`;
        await tx`grant select (id,active,legal_form) on companies to ${role}`;
        if (kind === "web") await tx`grant execute on function public.freebird_callback(integer) to ${role}`;
      }
    }
  });
}
