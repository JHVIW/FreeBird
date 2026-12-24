"use server";
import { identityQuery as controlSql } from "@/db/runtime";
import bcrypt from "bcryptjs";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { createSessionToken, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";

const attempts = new Map<string, { n: number; until: number }>();

export async function login(fd: FormData) {
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const a = attempts.get(ip);
  if (a && a.until > Date.now()) redirect("/login?error=" + encodeURIComponent("Te veel pogingen, probeer het over een paar minuten opnieuw"));
  const pw = String(fd.get("password") ?? "");
  const username = String(fd.get("login") ?? "").trim().toLowerCase();
  const [u] = await controlSql`select * from public.freebird_login(${username})`;
  const hash = u?.password_hash ?? "$2b$12$4G9EfMVTDjsrlgTOQph0dO7T3zaDmgsYxh6x6jQFcG0uK7LVR12VS";
  if (!(await bcrypt.compare(pw, hash)) || !u) {
    const n = (a?.n ?? 0) + 1;
    attempts.set(ip, { n, until: n >= 5 ? Date.now() + 5 * 60_000 : 0 });
    redirect("/login?error=" + encodeURIComponent("Gebruikersnaam of wachtwoord klopt niet"));
  }
  attempts.delete(ip);
  (await cookies()).set(SESSION_COOKIE, await createSessionToken({ userId: u.id, version: u.session_version }), sessionCookieOptions);
  const next = String(fd.get("next") ?? "/");
  redirect(/^\/c\/[1-9]\d*(?:\/|\?|$)/.test(next) && !next.includes("\\") ? next : "/administraties");
}

export async function logout() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
