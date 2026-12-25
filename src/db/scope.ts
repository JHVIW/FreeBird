import { AsyncLocalStorage } from "node:async_hooks";
import type { TransactionSql } from "postgres";
import { bookSql, verifyRuntime, identityQuery, serviceQuery } from "./runtime";

export type Identity = { userId: number; version: number };
export type Permission = "read" | "export" | "book" | "close" | "manage";
export type UserScope = Identity & { companyId: number; permission: Permission; origin: "web" };
type ServiceScope = { companyId: number; origin: "worker" | "callback" | "seed" | "demo" | "fixture" };
export type Scope = UserScope | ServiceScope;

const storage = new AsyncLocalStorage<Scope | null>();
let fixture: ServiceScope | undefined;
export function useSingleCompanyFixture() {
  if (process.env.NODE_ENV !== "test") throw new Error("Alleen voor Vitest");
  fixture = { companyId: 1, origin: "fixture" };
}
export function legacyFixture() {
  return process.env.NODE_ENV === "test" && fixture && storage.getStore() === undefined;
}
export function inScope<T>(scope: Scope | null, fn: () => T): T {
  return storage.run(scope, fn);
}
export class AccessDenied extends Error {
  constructor() { super("Geen toegang tot deze administratie of handeling."); }
}
export async function activeScope(): Promise<Scope> {
  const local = storage.getStore();
  if (local === null) throw new AccessDenied();
  if (local) return local;
  if (fixture) return fixture;
  // Een servercomponent heeft per tabblad de administratie uit het URL-pad.
  const { requestScope } = await import("../lib/request-scope");
  return requestScope("read");
}

// Elke transactie controleert de huidige rechten opnieuw. Een token bevat geen rechten.
export async function authorize(scope: Scope) {
  if (!Number.isSafeInteger(scope.companyId) || scope.companyId < 1) throw new AccessDenied();
  if (scope.origin !== "web") {
    if (scope.origin === "fixture" && process.env.NODE_ENV !== "test") throw new AccessDenied();
    const [company] = await serviceQuery`select id from companies where id=${scope.companyId} and active`;
    if (!company) throw new AccessDenied();
    return;
  }
  const [rights] = await identityQuery`
    select m.can_book, m.can_close, m.can_export, m.can_manage
    from company_members m join users u on u.id=m.user_id join companies c on c.id=m.company_id
    where u.id=${scope.userId} and u.active and u.session_version=${scope.version}
      and c.active and c.id=${scope.companyId}`;
  if (!rights || (scope.permission !== "read" && !rights["can_" + scope.permission])) throw new AccessDenied();
}

export async function scoped<T>(fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  const scope = await activeScope();
  const readOnly = scope.origin === "web" && ["read", "export"].includes(scope.permission);
  await verifyRuntime();
  await authorize(scope);
  return await bookSql.begin(readOnly ? "read only" : "read write", async tx => {
    const [company] = await tx`select set_config('freebird.legal_form',legal_form,true)
      from companies where id=${scope.companyId} and active`;
    if (!company) throw new AccessDenied();
    await tx`set local role freebird_company`;
    const actor = scope.origin === "web" ? "user:" + scope.userId : scope.origin;
    await tx`select set_config('freebird.company_id', ${String(scope.companyId)}, true),
      set_config('freebird.actor', ${actor}, true), set_config('freebird.origin', ${scope.origin}, true),
      set_config('freebird.session_version', ${scope.origin === "web" ? String(scope.version) : ""}, true),
      set_config('freebird.permission', ${scope.origin === "web" ? scope.permission : scope.origin === "fixture" ? "manage" : scope.origin}, true)`;
    return fn(tx);
  }) as T;
}
