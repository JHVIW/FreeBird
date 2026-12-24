import postgres from "postgres";
import { checkConnection } from "./roles";

const testing = process.env.NODE_ENV === "test";
const worker = process.env.FREEBIRD_PROCESS === "worker";
// De build maakt modules aan zonder database. De eerste echte aanroep vereist expliciete URL's.
const placeholder = "postgres://unconfigured@127.0.0.1:1/unconfigured";
export const bookSql = postgres(process.env.DATABASE_URL || placeholder, {
  max: 10, onnotice: () => {}, connection: testing ? { "freebird.legacy_code": "" } : {},
});
const authSql = testing || worker ? bookSql : postgres(process.env.AUTH_DATABASE_URL || placeholder,
  { max: 4, onnotice: () => {} });

let checked: Promise<void> | undefined;
export async function verifyRuntime() {
  if (testing) return;
  if (!process.env.DATABASE_URL || (!worker && !process.env.AUTH_DATABASE_URL) ||
      process.env.MIGRATION_DATABASE_URL || process.env.FREEBIRD_BACKUP_PASSWORD ||
      (worker && process.env.AUTH_DATABASE_URL)) throw new Error("Controleer de scheiding van databasegebruikers.");
  checked ??= (async () => {
    const db = await checkConnection(bookSql, worker ? "worker" : "web");
    if (!worker && db !== await checkConnection(authSql, "auth"))
      throw new Error("De aanmelding en boekhouding gebruiken verschillende databases.");
  })().catch(e => { checked = undefined; throw e; });
  return checked;
}

export async function identityQuery(strings: TemplateStringsArray, ...values: unknown[]) {
  if (worker) throw new Error("De worker heeft geen toegang tot aanmeldgegevens.");
  await verifyRuntime();
  return await authSql(strings, ...values as never[]);
}

export async function serviceQuery(strings: TemplateStringsArray, ...values: unknown[]) {
  await verifyRuntime();
  return await bookSql(strings, ...values as never[]);
}

export async function closeRuntime() {
  await bookSql.end();
  if (authSql !== bookSql) await authSql.end();
}
