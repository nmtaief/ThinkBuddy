import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { ADMIN_COOKIE_NAME, ADMIN_COOKIE_OPTIONS, isAdminCookieValid, makeAdminCookie, pinConfigured, verifyPin } from "@/lib/admin-auth";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const NO_STORE = { "Cache-Control": "no-store, max-age=0" };

export async function GET() {
  const session = await getSession().catch(() => null);
  return NextResponse.json({ authenticated: (await isAdminCookieValid()) || session?.user?.role === "admin", pinConfigured: pinConfigured() }, { headers: NO_STORE });
}
export async function POST(req: NextRequest) {
  if (!pinConfigured()) return NextResponse.json({ error: "ADMIN_PANEL_PIN not configured on server" }, { status: 503 });
  const { pin } = await req.json().catch(() => ({ pin: "" }));
  if (!verifyPin(String(pin || ""))) return NextResponse.json({ error: "Invalid PIN" }, { status: 401 });
  (await cookies()).set(ADMIN_COOKIE_NAME, makeAdminCookie(), ADMIN_COOKIE_OPTIONS);
  return NextResponse.json({ authenticated: true }, { headers: NO_STORE });
}
export async function DELETE() {
  (await cookies()).delete(ADMIN_COOKIE_NAME);
  return NextResponse.json({ authenticated: false }, { headers: NO_STORE });
}
