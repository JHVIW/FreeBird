import { serviceQuery as controlSql } from "@/db/runtime";
import { inScope } from "@/db/scope";
import { handleCallback, ipInCidr, BUNQ_CALLBACK_CIDRS } from "@/lib/bunq/sync";

export const runtime = "nodejs";

export async function POST(req: Request) {
  if (process.env.BUNQ_CALLBACK_IP_CHECK !== "false") {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? req.headers.get("x-real-ip") ?? "";
    if (!BUNQ_CALLBACK_CIDRS.some((c) => ipInCidr(ip, c))) {
      console.warn(`bunq-callback geweigerd van ${ip}`);
      return new Response("forbidden", { status: 403 });
    }
  }
  try {
    const body = await req.json();
    const id = body?.NotificationUrl?.object?.Payment?.monetary_account_id;
    if (!Number.isSafeInteger(id) || id < 1) return Response.json({ ignored: true });
    const accounts = await controlSql`
      select * from public.freebird_callback(${id})`;
    // Bij twijfel geen boeking. De gewone synchronisatie loopt per administratie.
    if (accounts.length !== 1) return Response.json({ ignored: true });
    const r = await inScope({ companyId: accounts[0].company_id, origin: "callback" }, () => handleCallback(body));
    return Response.json(r);
  } catch (e) {
    console.error("bunq-callback mislukt:", e);
    // 200 teruggeven voorkomt eindeloze retries; de nachtelijke sync haalt gemiste betalingen op
    return Response.json({ ignored: true });
  }
}
