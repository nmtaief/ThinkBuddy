import { NextRequest, NextResponse } from "next/server";
import { BACKEND_GATEWAY_URL, getSession } from "@/lib/session";

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "অনুগ্রহ করে আবার লগইন করুন।" } },
      { status: 401 }
    );
  }

  const configuredBackendUrl =
    process.env.BACKEND_GATEWAY_URL ||
    process.env.CORE_INTERNAL_URL ||
    BACKEND_GATEWAY_URL;

  const fallbackCapabilities = {
    cloud_voice_available: false,
    stt_available: false,
    tts_available: false,
    fallback_tts: "browser_tts",
  };

  if (!configuredBackendUrl) {
    return NextResponse.json(fallbackCapabilities, { status: 200 });
  }

  try {
    const internalToken = process.env.INTERNAL_SERVICE_TOKEN || "";
    const backendRes = await fetch(`${configuredBackendUrl}/v1/voice/capabilities`, {
      method: "GET",
      headers: {
        "X-Internal-Service-Token": internalToken,
        "ngrok-skip-browser-warning": "1",
        "User-Agent": "ThinkBuddy-BFF/1.0",
        // Gateway ClientHeadersMiddleware rejects requests without these
      // (HTTP 400 INVALID_CLIENT_HEADERS). The voice BFF routes originally
        // omitted them, so capabilities reported tts_available=false and
        // speak never reached Piper -- the UI silently used browser TTS.
        "X-Client-Platform": "web",
        "X-Client-Form-Factor": "desktop",
        "X-App-Version": "1.0.0",
        "X-Device-Id": `web-${session.user.id}`,
        "Accept-Language": "bn",
      },
      signal: AbortSignal.timeout(3000),
    });

    if (!backendRes.ok) {
      return NextResponse.json(fallbackCapabilities, { status: 200 });
    }

    const data = await backendRes.json();
    return NextResponse.json(
      {
        cloud_voice_available: Boolean(data.cloud_voice_available),
        stt_available: Boolean(data.stt_available),
        browser_stt: data.browser_stt !== false,
        tts_available: Boolean(data.tts_available),
        piper_tts_available: Boolean(data.piper_tts_available),
        piper_voices: data.piper_voices || null,
        fallback_tts: data.fallback_tts || "browser_tts",
        primary_transcribe_model: data.primary_transcribe_model || null,
        primary_tts_model: data.primary_tts_model || null,
      },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(fallbackCapabilities, { status: 200 });
  }
}
