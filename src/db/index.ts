import { drizzle } from "drizzle-orm/postgres-js";
import type { TransactionSql } from "postgres";
import { bookSql as controlSql } from "./runtime";
import { scoped } from "./scope";
import * as schema from "./schema";

// Drizzle gebruikt bij postgres-js alleen begin(), unsafe() en unsafe().values().
// Ook één losse query moet in een eigen transactie voor SET LOCAL. Een expliciete
// db.transaction() krijgt de echte transactieclient, inclusief savepoints.
const client = {
  options: controlSql.options,
  begin: scoped,
  unsafe(query: string, params: never[]) {
    const run = (tx: TransactionSql) => tx.unsafe(query, params);
    return {
      then(resolve: (v: unknown) => void, reject: (e: unknown) => void) {
        return scoped(async tx => await run(tx)).then(resolve, reject);
      },
      values: () => scoped(async tx => await run(tx).values()),
    };
  },
};
export const db = drizzle(client as unknown as typeof controlSql, { schema });

// Uitsluitend geparametriseerde, vaste SQL uit de applicatie.
export function sql<T extends readonly object[]>(strings: TemplateStringsArray, ...values: unknown[]) {
  return scoped(async tx => await tx<T>(strings, ...values as never[]));
}
export type DB = typeof db;
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type Executor = DB | Tx;
export { schema };
