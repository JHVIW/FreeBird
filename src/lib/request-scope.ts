import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { readIdentity, SESSION_COOKIE } from "./auth";
import { AccessDenied, authorize, inScope, type Permission, type UserScope } from "@/db/scope";

export async function identity() {
  const user = await readIdentity((await cookies()).get(SESSION_COOKIE)?.value);
  if (!user) throw new AccessDenied();
  return user;
}

export async function requestScope(permission: Permission): Promise<UserScope> {
  const companyId = Number((await headers()).get("x-freebird-company"));
  if (!Number.isSafeInteger(companyId) || companyId < 1) throw new AccessDenied();
  return { ...await identity(), companyId, permission, origin: "web" };
}

export async function protectedRoute(permission: Permission, fn: () => Promise<Response>) {
  try {
    const scope = await requestScope(permission);
    await authorize(scope);
    const response = await inScope(scope, fn);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (e) {
    if (e instanceof AccessDenied) return new Response("Geen toegang", { status: 403 });
    throw e;
  }
}

export async function requireManagement() {
  const scope = await requestScope("manage");
  await authorize(scope).catch(e => {
    if (e instanceof AccessDenied) redirect("/administraties");
    throw e;
  });
}
