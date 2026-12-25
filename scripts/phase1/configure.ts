import { z } from "zod";
import { sql } from "drizzle-orm";
import { control } from "@/db/control";
import { seed } from "@/db/seed";
import { profileSchema } from "../phase0/profile";

const code = z.string().trim().min(1);
const user = z.strictObject({
  login: code.toLowerCase(),
  passwordEnv: z.string().regex(/^[A-Z][A-Z0-9_]*$/).optional(),
  group: z.strictObject({ pair: z.boolean(), manage: z.boolean() }).nullable(),
  companies: z.array(z.strictObject({
    code, book: z.boolean(), close: z.boolean(), export: z.boolean(), manage: z.boolean(),
  })),
});
const configSchema = z.strictObject({
  organizationId: z.int().positive(), sourceCode: code, name: code, users: z.array(user),
});

// Alleen lokaal beheer met de migratieverbinding. Geen HTTP-eindpunt.
// Een opgegeven gebruiker krijgt precies de opgegeven rechten binnen deze groep.
export async function configure(input: unknown, access: unknown) {
  const profile = profileSchema.parse(input);
  const config = configSchema.parse(access);
  const org = config.organizationId;
  if (!profile.entities.some(e => e.id === config.sourceCode))
    throw new Error("Bronadministratie ontbreekt in de aansluitstaat.");
  if (new Set(config.users.map(u => u.login)).size !== config.users.length)
    throw new Error("Dubbele gebruiker.");
  return control.transaction(async tx => {
    const pending: string[] = [];
    const source = await tx.execute(sql`select id from companies where organization_id=${org}
      and code=${config.sourceCode} and active for update`);
    if (source.length !== 1) throw new Error("Verkeerde organisatie of broncode.");
    await tx.execute(sql`update organizations set name=${config.name} where id=${org}`);
    const ids = new Map<string, number>();
    function id(key: string) {
      const companyId = ids.get(key);
      if (!companyId) throw new Error("Onbekende administratiecode.");
      return companyId;
    }
    for (const e of profile.entities) {
      const [row] = await tx.execute(sql`
        insert into companies (organization_id, code, name, legal_form)
        values (${org}, ${e.id}, ${e.legalName ?? e.id}, ${e.legalForm})
        on conflict (organization_id,code) do update set
          name=coalesce(${e.legalName},companies.name), legal_form=excluded.legal_form
        returning id, active`);
      if (!row.active) throw new Error("De aansluitstaat bevat een inactieve administratie.");
      ids.set(e.id, Number(row.id));
    }
    // Alleen bevestigde intervallen. Bestaande historie wordt nooit stilzwijgend vervangen.
    for (const o of profile.ownership) {
      if (!o.from || !o.shareBp) {
        pending.push("Belang " + o.parent + " / " + o.subsidiary);
        continue;
      }
      const parent = id(o.parent), child = id(o.subsidiary);
      await tx.execute(sql`
        insert into ownership(organization_id,parent_id,subsidiary_id,share_bp,valid_from,valid_until)
        select ${org},${parent},${child},${o.shareBp},${o.from}::date,${o.until ?? null}::date
        where not exists (select 1 from ownership where parent_id=${parent} and subsidiary_id=${child}
          and share_bp=${o.shareBp} and valid_from=${o.from} and valid_until is not distinct from ${o.until ?? null}::date)`);
    }
    for (const u of profile.units) {
      if (u.tax==="BTW" && u.payingEntity && u.payingEntity!==u.representative &&
          !["individueel","separate"].includes(u.period??""))
        throw new Error("Voor de gezamenlijke btw-aangifte moet de vertegenwoordiger ook de betaling verwerken.");
      const [unit] = await tx.execute(sql`
        insert into fiscal_units (organization_id,tax,code,representative_id,filing_number,filing_period)
        values (${org},${u.tax},${u.id},${u.representative ? id(u.representative) : null},${u.filingNumber},${u.period})
        on conflict (organization_id,tax,code) do update set
          representative_id=coalesce(excluded.representative_id,fiscal_units.representative_id),
          filing_number=coalesce(excluded.filing_number,fiscal_units.filing_number),
          filing_period=coalesce(excluded.filing_period,fiscal_units.filing_period)
        returning id`);
      for (const m of u.members) {
        if (!m.from || !m.evidence) {
          pending.push("Deelname " + u.id + " / " + m.entity);
          continue;
        }
        const company = id(m.entity);
        await tx.execute(sql`
          insert into fiscal_unit_members(organization_id,company_id,unit_id,tax,valid_from,valid_until,evidence)
          select ${org},${company},${unit.id},${u.tax}::tax_type,${m.from}::date,${m.until}::date,${m.evidence}
          where not exists (select 1 from fiscal_unit_members where company_id=${company} and unit_id=${unit.id}
            and valid_from=${m.from} and valid_until is not distinct from ${m.until}::date and evidence=${m.evidence})`);
      }
    }

    for (const u of config.users) {
      const hash = u.passwordEnv && Buffer.from(process.env[u.passwordEnv] ?? "", "base64").toString();
      if (u.passwordEnv && (!hash || !/^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(hash)))
        throw new Error("Wachtwoordhash ontbreekt of is ongeldig.");
      if (hash) await tx.execute(sql`
        insert into users(login,password_hash) values(${u.login},${hash})
        on conflict(login) do update set password_hash=excluded.password_hash`);
      const [person] = await tx.execute(sql`
        update users set session_version=session_version+1 where login=${u.login} and active returning id`);
      if (!person) throw new Error("Onbekende of inactieve gebruiker. Voor een nieuw account is passwordEnv nodig.");
      await tx.execute(sql`delete from company_members where user_id=${person.id}
        and company_id in (select id from companies where organization_id=${org})`);
      await tx.execute(sql`delete from organization_members where user_id=${person.id} and organization_id=${org}`);
      if (u.group) await tx.execute(sql`
        insert into organization_members(user_id,organization_id,can_pair,can_manage)
        values (${person.id},${org},${u.group.pair},${u.group.manage})`);
      for (const c of u.companies) await tx.execute(sql`
        insert into company_members(user_id,company_id,can_book,can_close,can_export,can_manage)
        values (${person.id},${id(c.code)},${c.book},${c.close},${c.export},${c.manage})`);
    }
    await tx.execute(sql`set local role freebird_company`);
    for (const entity of profile.entities) {
      const companyId = id(entity.id);
      await tx.execute(sql`select set_config('freebird.company_id', ${String(companyId)}, true),
        set_config('freebird.actor','inrichting',true), set_config('freebird.origin','seed',true)`);
      await seed(tx, entity.legalForm);
    }
    return { companies: ids.size, units: profile.units.length, pending };
  });
}
