import { NextRequest, NextResponse } from "next/server";
import { BACKEND_GATEWAY_URL, getSession } from "@/lib/session";
import { isAdminCookieValid } from "@/lib/admin-auth";
import { normalizeUpstreamResponse, gatewayUnavailableResponse } from "@/lib/upstream";

// Admin data must never be cached: without this, Next's fetch Data Cache
// serves the first dashboard/users/requests/... response forever and the
// panel Refresh button appears to do nothing.
export const dynamic = "force-dynamic";
export const revalidate = 0;
const NO_STORE = { "Cache-Control": "no-store, max-age=0" };
function noStore(res: NextResponse): NextResponse {
  res.headers.set("Cache-Control", NO_STORE["Cache-Control"]);
  return res;
}

async function handle(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const session = await getSession().catch(() => null);
  const authorized = (await isAdminCookieValid()) || session?.user?.role === "admin";
  if (!authorized) return NextResponse.json({ error: { code: "UNAUTHORIZED_ADMIN", message: "Admin PIN required." } }, { status: 403, headers: NO_STORE });
  if (path.some((s) => { const d = decodeURIComponent(s); return d.includes("..") || d.includes("/") || d.includes("\\") || d.includes("\0"); }))
    return NextResponse.json({ error: { code: "PATH_TRAVERSAL_DETECTED" } }, { status: 400, headers: NO_STORE });
  const subPath = path.join("/");
  const allowed = ["dashboard", "users", "requests", "token-usage", "graph", "system", "ai-tutor", "analytics", "content", "privacy"];
  if (!allowed.some((p) => subPath === p || subPath.startsWith(p + "/")))
    return NextResponse.json({ error: { code: "FORBIDDEN_PATH" } }, { status: 403, headers: NO_STORE });
  const qs = req.nextUrl.search || "";
  const headers: HeadersInit = {
    "X-Client-Platform": "web", "X-Client-Form-Factor": "desktop", "X-App-Version": "1.0.0",
    "X-Device-Id": "dev-admin-web", "Accept-Language": req.headers.get("accept-language") || "bn",
    "ngrok-skip-browser-warning": "1",
  };
  // Backend trusts admin only via server-side PIN header (same ADMIN_PANEL_PIN in Railway)
  // or a real admin user's access token. Never forward arbitrary client Bearer tokens.
  if (process.env.ADMIN_PANEL_PIN) (headers as Record<string,string>)["X-Admin-Pin"] = process.env.ADMIN_PANEL_PIN;
  if (session?.user?.role === "admin" && session.accessToken) (headers as Record<string,string>)["Authorization"] = `Bearer ${session.accessToken}`;
  let body: BodyInit | undefined;
  if (req.method !== "GET" && req.method !== "HEAD") { (headers as Record<string,string>)["Content-Type"] = "application/json"; body = await req.text(); }
  try {
    const res = await fetch(`${BACKEND_GATEWAY_URL}/v1/admin/${subPath}${qs}`, { method: req.method, headers, body, cache: "no-store" });
    return noStore(await normalizeUpstreamResponse(res));
  } catch { return noStore(gatewayUnavailableResponse(502)); }
}
export const GET = handle; export const POST = handle; export const PUT = handle; export const PATCH = handle; export const DELETE = handle;
