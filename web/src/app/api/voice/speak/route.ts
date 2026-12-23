import { NextRequest, NextResponse } from "next/server";
import { BACKEND_GATEWAY_URL, getSession } from "@/lib/session";

export const maxDuration = 60;

function validateOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  const forwardedHost = req.headers.get("x-forwarded-host");
  const host = req.headers.get("host");
  if (!origin || (!host && !forwardedHost)) return true;
  try {
    const originHost = new URL(origin).host;
    return originHost === host || (forwardedHost !== null && originHost === forwardedHost);
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }

  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "অনুগ্রহ করে আবার লগইন করুন।" } },
      { status: 401 }
    );
  }
  const userId = session.user.id;

  const configuredBackendUrl = process.env.BACKEND_GATEWAY_URL || process.env.CORE_INTERNAL_URL || BACKEND_GATEWAY_URL;
  if (
    process.env.NODE_ENV === "production" &&
    (!configuredBackendUrl || configuredBackendUrl.includes("localhost") || configuredBackendUrl.includes("127.0.0.1"))
  ) {
    return NextResponse.json(
      { error: { code: "BACKEND_URL_MISCONFIGURED", message: "BACKEND_GATEWAY_URL must be configured in production." } },
      { status: 500 }
    );
  }

  try {
    const body = await req.json();
    if (!body || typeof body.text !== "string" || !body.text.trim() || body.text.length > 4000) {
      return NextResponse.json(
        { error: { code: "INVALID_TEXT", message: "Text must be between 1 and 4000 characters." } },
        { status: 400 }
      );
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "ngrok-skip-browser-warning": "1",
      "X-User-Id": userId,
      // Gateway ClientHeadersMiddleware rejects requests without these
      // (HTTP 400 INVALID_CLIENT_HEADERS). The voice BFF routes originally
      // omitted them, so capabilities reported tts_available=false and
      // speak never reached Piper -- the UI silently used browser TTS.
      "X-Client-Platform": "web",
      "X-Client-Form-Factor": "desktop",
      "X-App-Version": "1.0.0",
      "X-Device-Id": `web-${userId}-${[...(req.headers.get("x-forwarded-for")||"").split(",")[0].trim()+(req.headers.get("user-agent")||"")].reduce((a,c)=>(a*31+c.charCodeAt(0))>>>0,7).toString(36)}`,
      "Accept-Language": body.language === "en" ? "en" : "bn",
    };
    if (process.env.INTERNAL_SERVICE_TOKEN) {
      headers["X-Internal-Service-Token"] = process.env.INTERNAL_SERVICE_TOKEN;
    }

    const upstream = await fetch(`${configuredBackendUrl}/v1/voice/speak`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: req.signal,
    });

    if (!upstream.ok) {
      const errData = await upstream.json().catch(() => ({ fallback: "browser_tts" }));
      return NextResponse.json(errData, {
        status: upstream.status,
        headers: { "Cache-Control": "no-store" },
      });
    }

    const contentType = upstream.headers.get("content-type") || "audio/wav";
    // Buffer instead of streaming upstream.body: chunked passthrough
    // truncated WAVs in the browser (IncompleteRead observed live),
    // so Listen produced no sound. Explicit Content-Length lets the
    // audio element play/seek reliably.
    const audio = await upstream.arrayBuffer();
    return new NextResponse(audio, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(audio.byteLength),
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("Voice speak proxy error:", err);
    return NextResponse.json(
      { fallback: "browser_tts" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
