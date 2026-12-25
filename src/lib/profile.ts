import { sql } from "drizzle-orm";
import { db, type Executor } from "@/db";

// Het profiel komt van de geautoriseerde administratie en nooit uit een formulier.
export async function isBV(ex: Executor = db) {
  const [row] = await ex.execute(sql`select current_setting('freebird.legal_form', true) as form`);
  return String(row.form).toUpperCase() === "BV";
}
