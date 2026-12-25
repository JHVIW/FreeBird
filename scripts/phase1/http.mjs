// Integratieproef voor de gebouwde Next-app. Alleen tijdelijke data op localhost.
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import { once } from "node:events";
import assert from "node:assert/strict";
import postgres from "postgres";
import bcrypt from "bcryptjs";

const target = new URL(process.env.TEST_DATABASE_URL ?? "file:///");
assert(["postgres:", "postgresql:"].includes(target.protocol) && !target.search &&
  ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname), "Een lokale TEST_DATABASE_URL is vereist.");
const admin = postgres(target.href, { max: 1 });
const database = "freebird_" + randomUUID().replaceAll("-", "") + "_test";
const prefix = "integration_" + randomBytes(9).toString("hex");
const roles = ["web", "auth", "worker", "backup"];
const urls = {};
const password = randomUUID();
const probe = createServer().listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const origin = "http://127.0.0.1:" + port;
let web, pool, cookie, created;

async function get(path, headers = {}) {
  const res = await fetch(origin + path, { redirect: "manual", signal: AbortSignal.timeout(60000),
    headers: { ...(cookie ? { cookie } : {}), ...headers } });
  const html = await res.text();
  console.log("GET", path, res.status);
  return { html, status: res.status };
}
async function post(path, html, fields) {
  const form = new FormData();
  const action = html.match(/name="(\$ACTION_ID_[^"]+)"/)?.[1];
  assert(action, "Serveractie ontbreekt in het formulier.");
  form.set(action, "");
  for (const [k,v] of Object.entries(fields)) form.set(k, v);
  const r = await fetch(origin + path, { headers: { origin, ...(cookie ? { cookie } : {}) },
    method: "POST", body: form, redirect: "manual", signal: AbortSignal.timeout(60000) });
  if (r.headers.has("set-cookie")) cookie = r.headers.get("set-cookie").split(";")[0];
  assert.equal(r.status, 303);
  return r.headers.get("location");
}

async function run() {
  try {
    await admin`create database ${admin(database)}`;
    created = true;
    target.pathname = "/" + database;
    const env = {
      ...process.env, DATABASE_URL: target.href, NODE_ENV: "production", APP_URL: origin,
      ADMIN_PASSWORD_HASH_B64: Buffer.from(bcrypt.hashSync(password, 5)).toString("base64"),
      FREEBIRD_ADMIN_LOGIN: "beheerder", FREEBIRD_LEGACY_CODE: "H", AGENT_API_TOKEN: "", DEEPSEEK_API_KEY: "",
      APP_ENCRYPTION_KEY: randomBytes(32).toString("base64"), SESSION_SECRET: randomBytes(48).toString("base64"),
    };
    const migration = { ...env, FREEBIRD_ROLE_PREFIX: prefix, MIGRATION_DATABASE_URL: target.href };
    for (const kind of roles) {
      const url = new URL(target.href);
      url.username = prefix + "_" + kind;
      url.password = randomBytes(24).toString("hex");
      migration["FREEBIRD_" + kind.toUpperCase() + "_PASSWORD"] = url.password;
      urls[kind] = url.href;
    }
    pool = postgres(target.href, { max: 1 });
    for (const args of [["src/db/migrate.ts"],
      ["scripts/phase1/setup.ts", "docs/fase-0/aansluitstaat.json", "docs/fase-1/rechten.voorbeeld.json"]]) {
      execFileSync(process.execPath, ["--import", "tsx", ...args], { env: migration, stdio: "inherit", windowsHide: true });
    }
    for (const key of Object.keys(env))
      if (key.endsWith("DATABASE_URL") || key.endsWith("_PASSWORD") || key.startsWith("ADMIN_")) delete env[key];
    Object.assign(env, { FREEBIRD_ROLE_PREFIX: prefix, DATABASE_URL: urls.web, AUTH_DATABASE_URL: urls.auth });
    const check = (args, expectOk = true) => {
      const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/phase1/check-runtime.ts"], {
        env: { ...env, ...args }, encoding: "utf8", windowsHide: true,
      });
      assert.equal(result.status === 0, expectOk, expectOk ? result.stderr : "Te ruime rol geaccepteerd");
    };
    check({});
    check({ DATABASE_URL: target.href }, false);
    check({ AUTH_DATABASE_URL: urls.web }, false);
    check({ FREEBIRD_PROCESS: "worker", DATABASE_URL: urls.worker, AUTH_DATABASE_URL: "" });
    for (const kind of roles) {
      const db = postgres(urls[kind], { max: 1, onnotice: () => {} });
      try {
        const [login] = await db`select current_user as name`;
        assert.equal(login.name, prefix + "_" + kind);
        if (kind === "backup") {
          assert((await db`select * from accounts`).length > 0);
          await assert.rejects(db`delete from accounts`, { code: "42501" });
        } else {
          await assert.rejects(db`select * from accounts`, { code: "42501" });
          await assert.rejects(db`select password_hash from users`, { code: "42501" });
          if (kind === "auth") await assert.rejects(db`set role freebird_company`, { code: "42501" });
          else {
            await assert.rejects(db`select * from freebird_login('beheerder')`, { code: "42501" });
            await db.begin(async tx => {
              await tx`set local role freebird_company`;
              assert.equal((await tx`select * from accounts`).length, 0);
              await tx`set local freebird.company_id = '1'`;
              assert((await tx`select * from accounts`).length > 0);
            });
          }
        }
      } finally { await db.end(); }
    }
    console.log("Databasegebruikers gescheiden.");
    if (process.argv.includes("--roles-only")) return;
    const companies = await pool`select code,id from companies order by code`;
    assert.deepEqual(companies.map(c => c.code), ["A", "B", "C", "H"]);
    const [{ id: a }, { id: b }] = companies;
    web = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)],
      { env, stdio: "inherit", windowsHide: true });
    for (let i = 0; i < 120; i++) {
      if (web.exitCode !== null) throw new Error("Bouw de applicatie eerst met npm run build.");
      if (await fetch(origin + "/api/health").then(res => res.ok).catch(() => false)) break;
      await wait(500);
    }
    const login = await get("/login");
    assert((await post("/login", login.html, { login: "beheerder", password })).endsWith("/administraties"));
    assert(cookie);
    const picker = await get("/administraties");
    const A = "/c/" + a, B = "/c/" + b;
    assert(picker.html.includes(A));
    const pages = await Promise.all([get(A), get(B)]);
    assert(pages[0].html.includes('href="' + A + '/bank"'));
    assert(pages[1].html.includes('href="' + B + '/bank"'));
    const form = await get(A + "/klanten?new=1");
    const fragment = form.html.split("<form").find(f => f.split("</form>")[0].includes('name="name"'));
    assert(fragment, "Klantformulier ontbreekt.");
    const redirect = await post(A + "/klanten?new=1", fragment,
      { name: "Testcontact A", companyId: String(b), country: "NL", isCustomer: "on" });
    assert(redirect.includes(A + "/klanten"));
    const [row] = await pool`select company_id from contacts where name='Testcontact A'`;
    assert.equal(row.company_id, a);
    assert(!(await get(B + "/klanten")).html.includes("Testcontact A"));
    assert((await get(A + "/klanten", { "x-freebird-company": String(b) })).html.includes("Testcontact A"));
    for (const page of ["/bank", "/facturen", "/inkoop", "/btw", "/journaal", "/jaar", "/maand", "/instellingen", "/api/export/journaal?year=2026"]) {
      const r = await get(A + page);
      assert.equal(r.status, 200);
      assert(!r.html.includes("An error occurred in the Server Components render"));
      if (page === "/jaar") assert(!r.html.includes("Invulhulp aangifte inkomstenbelasting"));
      if (page === "/maand") assert(r.html.includes("Proefbalans"));
    }
    const path = A + "/onderling?month=2026-03";
    const view = await get(path);
    assert.equal(view.status, 200);
    assert(view.html.includes("Onderlinge saldi"));
    const manual = view.html.split("<form").find(f => f.split("</form>")[0].includes('value="manual"'));
    assert(manual, "Formulier voor eenmalige prestaties ontbreekt.");
    const fields = { operation:"manual", kind:"fee", month:"2026-03", buyer:String(b), reason:"Proef",
      reference:"HTTP-FEE", service:"2026-03-31", date:"2026-03-31", amount:"100,01" };
    assert((await post(path,manual,fields)).includes("error="));
    await pool`insert into settings(company_id,key,value)
      select id,'company','{"country":"NL"}'::jsonb from companies
      on conflict (company_id,key) do update set value=excluded.value`;
    await pool`insert into fiscal_unit_members(organization_id,company_id,unit_id,tax,valid_from,evidence)
      select c.organization_id,c.id,u.id,u.tax,'2026-01-01','Proef' from companies c
      join fiscal_units u on u.organization_id=c.organization_id where u.tax='BTW'`;
    assert((await post(path,manual,fields)).includes("ok="));
    assert((await post(path,manual,fields)).includes("ok="));
    const pairs = await pool`select seller_id,buyer_id,amount_cents from intercompany_transactions`;
    assert.equal(pairs.length,1);
    assert.equal(pairs[0].seller_id,a);
    assert.equal(pairs[0].buyer_id,b);
    assert.equal(Number(pairs[0].amount_cents),10001);
    assert((await get(B+"/onderling?month=2026-03")).html.includes("HTTP-FEE"));
    await pool`update fiscal_units set filing_number='000000000B01',filing_period='kwartaal',
      representative_id=(select id from companies where code='H') where tax='BTW'`;
    const groupPath="/c/"+companies.find(c=>c.code==="H").id+"/btw/eenheid?y=2026&q=1";
    const groupPage=await get(groupPath);
    assert(groupPage.html.includes("Bijdrage per administratie"));
    const form4=groupPage.html.split("<form").find(f=>f.split("</form>")[0].includes('value="concept"'));
    assert(form4);
    assert((await post(groupPath,form4,{stage:"concept",previous:"0",year:"2026",quarter:"1"})).includes("ok="));
    assert.equal((await pool`select stage from group_vat_events`)[0].stage,"concept");
    const root="/c/"+companies.find(c=>c.code==="H").id;
    const yearPath=root+"/groep?y=2026";
    const yearly=await get(yearPath);
    assert(yearly.html.includes("Groepsbalans"));
    const form5=yearly.html.split("<form").find(f=>f.split("</form>")[0].includes('value="draft"'));
    assert(form5);
    assert((await post(yearPath,form5,{stage:"draft",previous:"0",year:"2026"})).includes("ok="));
    const [saved]=await pool`select id from group_year_events`;
    const download=root+"/api/export/groepsjaar?year=2026&id="+saved.id;
    const exported=await get(download);
    assert.equal(exported.status,200);
    const yearReport=JSON.parse(exported.html);
    assert.equal(yearReport.snapshot.facts.books.length,4);
    assert.equal(yearReport.snapshot.facts.pairs[0].reference,"HTTP-FEE");
    assert.equal(yearReport.snapshot.tax,null);
    await pool`delete from company_members where company_id=${a}`;
    assert.equal((await get(download)).status,403);
    assert(!(await get(yearPath)).html.includes("HTTP-FEE"));
    assert(!(await get(groupPath)).html.includes("000000000B01"));
    assert(!(await get(B+"/onderling?month=2026-03")).html.includes("HTTP-FEE"));
    assert.equal((await get(A + "/api/export/journaal?year=2026", { "x-freebird-company": String(b) })).status, 403);
    assert(!(await get(A + "/klanten")).html.includes("Testcontact A"));
    assert.equal((await get("/api/agent/sql")).status, 503);
    console.log("HTTP-controles geslaagd.");
  } finally {
    if (web && web.exitCode === null) {
      const stopped = once(web, "exit");
      web.kill();
      await stopped;
    }
    if (pool) await pool.end();
    if (created) await admin`drop database ${admin(database)} with (force)`;
    for (const kind of roles) await admin`drop role if exists ${admin(prefix + "_" + kind)}`;
    await admin.end();
  }
}
await run();
