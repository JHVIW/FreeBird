import { NextResponse, type NextRequest } from "next/server";
import { readIdentity, SESSION_COOKIE } from "@/lib/auth";

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const headers = new Headers(req.headers);
  headers.delete("x-freebird-company");
  const pass = () => NextResponse.next({ request: { headers } });
  if (["/login", "/api/health", "/api/bunq/callback"].includes(pathname)) return pass();
  if (pathname.startsWith("/api/agent/")) return NextResponse.json({ error: "Agent-API uitgeschakeld" }, { status: 503 });

  const match = /^\/c\/([1-9]\d*)(\/.*)?$/.exec(pathname);
  const api = (match?.[2] ?? pathname).startsWith("/api/");
  const user = await readIdentity(req.cookies.get(SESSION_COOKIE)?.value);
  if (!user) {
    if (api) return new NextResponse(null, { status: 401 });
    const url = new URL("/login", req.url);
    if (match) url.searchParams.set("next", pathname + req.nextUrl.search);
    return NextResponse.redirect(url);
  }
  if (pathname === "/administraties") return pass();
  if (!match) {
    if (api || req.method === "POST") return new NextResponse(null, { status: 403 });
    return NextResponse.redirect(new URL("/administraties", req.url));
  }

  // Het pad is alleen de keuze. De server toetst toegang bij iedere handeling en query.
  const path = match[2] || "/";
  if (path.startsWith("/api/agent/") || path.startsWith("/api/bunq/") || path.startsWith("/c/"))
    return new NextResponse(null, { status: 404 });
  headers.set("x-freebird-company", match[1]);
  // Laat Next de interne route lokaal afhandelen, ook achter een proxy.
  return pass();
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"] };
