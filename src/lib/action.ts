import { authorize, inScope, type Permission } from "@/db/scope";
import { requestScope } from "./request-scope";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

export function withParam(path: string, key: string, value: string) {
  const [beforeHash, hash] = path.split("#");
  const [p, q = ""] = beforeHash.split("?");
  const sp = new URLSearchParams(q);
  sp.delete("error"); sp.delete("ok");
  sp.set(key, value);
  return `${p}?${sp.toString()}${hash ? `#${hash}` : ""}`;
}

/**
 * Voert een server action uit en stuurt terug met ?ok= of ?error=.
 * fn mag een nieuw pad teruggeven (bijv. na aanmaken).
 */
export async function run(permission: Permission, back: string, fn: () => Promise<string | { to?: string; ok?: string } | void>, okMsg?: string): Promise<never> {
  const scope = await requestScope(permission);
  const prefix = "/c/" + scope.companyId;
  let target: string;
  try {
    await authorize(scope);
    const r = await inScope(scope, fn);
    const to = typeof r === "string" ? r : r?.to ?? back;
    const msg = typeof r === "object" && r?.ok ? r.ok : okMsg;
    target = msg ? withParam(to, "ok", msg) : to;
  } catch (e) {
    console.error(e);
    target = withParam(back, "error", (e as Error).message || "Er ging iets mis");
  }
  revalidatePath("/", "layout");
  redirect(prefix + (target.startsWith("/") && !target.startsWith("//") ? target : ""));
}

export function fstr(fd: FormData, k: string): string {
  return String(fd.get(k) ?? "").trim();
}
export function fnum(fd: FormData, k: string): number | null {
  const s = fstr(fd, k);
  if (!s) return null;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}
export function fbool(fd: FormData, k: string): boolean {
  const v = fd.get(k);
  return v === "on" || v === "true" || v === "1";
}
