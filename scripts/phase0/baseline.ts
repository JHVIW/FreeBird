// NB resetDb() wist twee schema's. Gebruik voor alle stappen een eigen, nieuwe database.
import { randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import postgres from "postgres";

const npm = process.env.npm_execpath;
const target = new URL(process.env.TEST_DATABASE_URL ?? "postgres://localhost/");
if (!process.env.TEST_DATABASE_URL || !["postgres:", "postgresql:"].includes(target.protocol)
  || !["127.0.0.1", "localhost", "[::1]"].includes(target.hostname) || target.search || !npm) {
  throw new Error("Start via npm met een expliciete lokale TEST_DATABASE_URL zonder queryparameters.");
}

const admin = postgres(target.href, { max: 1, connect_timeout: 5 });
const name = "freebird_" + randomUUID().replaceAll("-", "") + "_test";
try {
  const [{ version }] = await admin`select current_setting('server_version') as version`;
  console.log("Nulmeting met Node", process.version, "en PostgreSQL", version);
  await admin`create database ${admin(name)}`;
  try {
    target.pathname = "/" + name;
    const env = {
      ...process.env,
      DATABASE_URL: target.href, TEST_DATABASE_URL: target.href,
      NEXT_TELEMETRY_DISABLED: "1", AGENT_API_TOKEN: "", DEEPSEEK_API_KEY: "",
      APP_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      SESSION_SECRET: randomBytes(48).toString("base64"),
    };
    for (const step of ["db:migrate", "typecheck", "test", "build"]) {
      const result = spawnSync(process.execPath, [npm, "run", step], { env, stdio: "inherit" });
      if (result.error) throw result.error;
      if (result.status !== 0) throw new Error("Nulmeting mislukt bij " + step);
    }
  } finally {
    await admin`drop database ${admin(name)}`;
  }
} finally {
  await admin.end();
}
