import { NextRequest, NextResponse } from "next/server";

export const maxDuration = 10;

const BACKEND_GATEWAY_URL = process.env.BACKEND_GATEWAY_URL || "http://127.0.0.1:8000";
const BACKEND_CORE_URL = process.env.BACKEND_CORE_URL || "http://127.0.0.1:8001";

/**
 * Health check endpoint:
 * - Default (shallow): checks gateway /healthz only (NO DB access — safe for 5-min uptime monitors).
 * - ?deep=1: checks core /health (runs SELECT 1 on Neon). Use manually or at most hourly to avoid waking Neon Free compute.
 */
export async function GET(req: NextRequest) {
  const deep = req.nextUrl.searchParams.get("deep") === "1";

  try {
    const gwRes = await fetch(`${BACKEND_GATEWAY_URL}/healthz`, {
      headers: { "ngrok-skip-browser-warning": "1" },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });

    if (!gwRes.ok) {
      return NextResponse.json(
        { status: "degraded", mode: deep ? "deep" : "shallow", gateway: gwRes.status },
        { status: 503 }
      );
    }

    if (!deep) {
      return NextResponse.json(
        { status: "ok", mode: "shallow", gateway: "ok" },
        { status: 200 }
      );
    }

    const coreRes = await fetch(`${BACKEND_CORE_URL}/health`, {
      headers: { "ngrok-skip-browser-warning": "1" },
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    });
    const coreData = await coreRes.json().catch(() => ({}));
    const dbOk = Boolean(coreData?.checks?.database?.ok ?? coreData?.status === "healthy");

    return NextResponse.json(
      {
        status: coreRes.ok && dbOk ? "ok" : "degraded",
        mode: "deep",
        gateway: "ok",
        database: dbOk ? "ok" : "error",
        core: coreData,
      },
      { status: coreRes.ok && dbOk ? 200 : 503 }
    );
  } catch (err: unknown) {
    return NextResponse.json(
      {
        status: "error",
        mode: deep ? "deep" : "shallow",
        message: err instanceof Error ? err.message : "Health check failed",
      },
      { status: 503 }
    );
  }
}
