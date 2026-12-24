import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { bookSql } from "./runtime";
import * as schema from "./schema";

// Alleen voor de migratie- en inrichtingscommando's en de geïsoleerde testdatabase.
const testing = process.env.NODE_ENV === "test";
if (!testing && !process.env.MIGRATION_DATABASE_URL) throw new Error("MIGRATION_DATABASE_URL ontbreekt");
export const controlSql = testing ? bookSql : postgres(process.env.MIGRATION_DATABASE_URL!, {
  max: 2, onnotice: () => {}, connection: { "freebird.legacy_code": process.env.FREEBIRD_LEGACY_CODE ?? "" },
});
export const control = drizzle(controlSql, { schema });
