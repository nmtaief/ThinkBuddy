import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { ADMIN_COOKIE_NAME, ADMIN_COOKIE_OPTIONS, isAdminCookieValid, makeAdminCookie, pinConfigured, verifyPin } from "@/lib/admin-auth";
import { getSession } from "@/lib/session";
import { clearCounter, getCounter, incrementCounter } from "@/lib/redis";

const NO_STORE = { "Cache-Control": "no-store, max-age=0" };
const MAX_FAILURES = 5;
const WINDOW_SECONDS = 15 * 60;

function clientIp(req: NextRequest): string {
  return (req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || "unknown").split(",")[0].trim();
}
function validateOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  if (!origin || !host) return true;
  try { return new URL(origin).host === host; } catch { return false; }
}

export async function GET() {
  const session = await getSession().catch(() => null);
  return NextResponse.json({ authenticated: (await isAdminCookieValid()) || session?.user?.role === "admin", pinConfigured: pinConfigured() }, { headers: NO_STORE });
}
export async function POST(req: NextRequest) {
  if (!validateOrigin(req)) return NextResponse.json({ error: "Invalid request origin" }, { status: 403, headers: NO_STORE });
  if (!pinConfigured()) return NextResponse.json({ error: "Admin PIN not configured on server" }, { status: 503, headers: NO_STORE });
  const failKey = `admin-pin-fail:${clientIp(req)}`;
  const prior = await getCounter(failKey);
  if (prior.count >= MAX_FAILURES) {
    return NextResponse.json(
      { error: "Too many PIN attempts. Try again later.", retryAfter: prior.retryAfterSeconds },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(prior.retryAfterSeconds || WINDOW_SECONDS) } }
    );
  }
  const { pin } = await req.json().catch(() => ({ pin: "" }));
  if (!verifyPin(String(pin || ""))) {
    const { count, retryAfterSeconds } = await incrementCounter(failKey, WINDOW_SECONDS);
    if (count >= MAX_FAILURES) {
      return NextResponse.json(
        { error: "Too many PIN attempts. Try again later.", retryAfter: retryAfterSeconds },
        { status: 429, headers: { ...NO_STORE, "Retry-After": String(retryAfterSeconds || WINDOW_SECONDS) } }
      );
    }
    return NextResponse.json({ error: "Invalid PIN" }, { status: 401, headers: NO_STORE });
  }
  await clearCounter(failKey);
  (await cookies()).set(ADMIN_COOKIE_NAME, makeAdminCookie(), ADMIN_COOKIE_OPTIONS);
  return NextResponse.json({ authenticated: true }, { headers: NO_STORE });
}
export async function DELETE() {
  (await cookies()).delete(ADMIN_COOKIE_NAME);
  return NextResponse.json({ authenticated: false }, { headers: NO_STORE });
}
