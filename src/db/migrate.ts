import { migrate } from "drizzle-orm/postgres-js/migrator";
import { sql } from "drizzle-orm";
import { control, controlSql } from "./control";
import { credentials, provision } from "./provision";
import { seed, seedShared } from "./seed";

async function main() {
  const roles = credentials();
  await migrate(control, { migrationsFolder: "./drizzle" });
  await provision(controlSql, roles);
  await seedShared();
  const companies = await controlSql`select id, legal_form from companies where active order by id`;
  for (const c of companies) await control.transaction(async tx => {
    await tx.execute(sql`set local role freebird_company`);
    await tx.execute(sql`select set_config('freebird.company_id', ${String(c.id)}, true),
      set_config('freebird.actor','migratie',true),set_config('freebird.origin','seed',true)`);
    await seed(tx, c.legal_form);
  });

  // Alleen voor de eerste gebruiker. Latere migraties herstellen nooit ingetrokken rechten.
  const hash = Buffer.from(process.env.ADMIN_PASSWORD_HASH_B64 ?? "", "base64").toString("utf8");
  if (hash) {
    const login = (process.env.FREEBIRD_ADMIN_LOGIN || "beheerder").trim().toLowerCase();
    await controlSql.begin(async tx => {
      await tx`lock table users in share row exclusive mode`;
      const [u] = await tx`insert into users (login, password_hash) select ${login}, ${hash}
        where not exists (select 1 from users) returning id`;
      if (!u) return;
      if (companies.length !== 1) throw new Error("Kies eerst expliciet de beheerrechten per administratie.");
      await tx`insert into company_members(user_id,company_id,can_book,can_manage,can_export,can_close)
        values (${u.id},${companies[0].id},true,true,true,true)`;
    });
  }
  console.log("Database en rollen bijgewerkt");
}

main().catch(e => {
  console.error(e instanceof Error && !e.cause ? e.message : "Migratie mislukt. Controleer broncode, rollen en database.");
  process.exitCode = 1;
}).finally(() => controlSql.end());
