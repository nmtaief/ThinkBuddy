import { NextRequest, NextResponse } from "next/server";
import { BACKEND_GATEWAY_URL, getSession } from "@/lib/session";

export const maxDuration = 60;

const ALLOWED_AUDIO_MIMES = new Set(["audio/webm", "audio/mp4", "audio/ogg", "audio/wav"]);
const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB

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
    const formData = await req.formData();
    const audioFile = formData.get("audio");
    if (!audioFile || typeof audioFile === "string") {
      return NextResponse.json(
        { error: { code: "EMPTY_AUDIO", message: "Uploaded audio file is empty." } },
        { status: 400 }
      );
    }

    const fileObj = audioFile as File;
    const rawMime = (fileObj.type || "").split(";", 1)[0].trim().toLowerCase();
    if (!ALLOWED_AUDIO_MIMES.has(rawMime)) {
      return NextResponse.json(
        { error: { code: "INVALID_AUDIO_MIME", message: `Unsupported audio MIME type: ${rawMime}` } },
        { status: 400 }
      );
    }

    if (fileObj.size > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { error: { code: "AUDIO_TOO_LARGE", message: "Audio exceeds 10 MB limit." } },
        { status: 400 }
      );
    }

    const headers: Record<string, string> = {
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
      "Accept-Language": "bn",
    };
    if (process.env.INTERNAL_SERVICE_TOKEN) {
      headers["X-Internal-Service-Token"] = process.env.INTERNAL_SERVICE_TOKEN;
    }

    const upstream = await fetch(`${configuredBackendUrl}/v1/voice/transcribe`, {
      method: "POST",
      headers,
      body: formData,
      signal: req.signal,
    });

    const data = await upstream.json();
    return NextResponse.json(data, { status: upstream.status });
  } catch (err) {
    console.error("Voice transcribe proxy error:", err);
    return NextResponse.json(
      { error: { code: "VOICE_TRANSCRIBE_ERROR", message: "Failed to transcribe audio." } },
      { status: 502 }
    );
  }
}
