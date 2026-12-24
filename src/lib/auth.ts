import { SignJWT, jwtVerify } from "jose";
import type { Identity } from "@/db/scope";

export const SESSION_COOKIE = "freebird_session";
const MAX_AGE = 60 * 60 * 24 * 30;

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET ontbreekt of is korter dan 32 tekens");
  return new TextEncoder().encode(s);
}

export async function createSessionToken(identity: Identity) {
  return new SignJWT({ version: identity.version }).setSubject(String(identity.userId))
    .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime(`${MAX_AGE}s`).sign(secret());
}

export async function readIdentity(token: string | undefined): Promise<Identity | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] });
    const userId = Number(payload.sub);
    const version = Number(payload.version);
    if (Number.isSafeInteger(userId) && userId > 0 && Number.isSafeInteger(version) && version > 0) {
      return { userId, version };
    }
  } catch { /* Verlopen of ongeldige sessie */ }
  return null;
}

export const sessionCookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge: MAX_AGE };
