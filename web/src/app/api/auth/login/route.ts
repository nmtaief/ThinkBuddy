import { NextRequest, NextResponse } from "next/server";
import {
  getSession,
  saveSession,
  generateRandomId,
  BACKEND_GATEWAY_URL,
  ABSOLUTE_TIMEOUT_SECONDS,
} from "@/lib/session";
import { SessionUser } from "@/lib/types";
import { GATEWAY_WAKEUP_MESSAGE_BN, isJsonResponse } from "@/lib/upstream";

export const maxDuration = 10;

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

  try {
    const body = await req.json();
    const { email, password } = body ?? {};

    if (!email || !password) {
      return NextResponse.json(
        { error: "ইমেইল এবং পাসওয়ার্ড দিন। (Email and password are required.)" },
        { status: 400 }
      );
    }

    const existingSession = await getSession();
    const deviceId = existingSession?.deviceId || generateRandomId("dev_web");
    const csrfToken = generateRandomId("csrf");
    const clientIp = req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || "";

    const backendRes = await fetch(`${BACKEND_GATEWAY_URL}/v1/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Client-Platform": "web",
        "X-Client-Form-Factor": "desktop",
        "X-App-Version": "1.0.0",
        "X-Device-Id": deviceId,
        "Accept-Language": "bn",
        ...(clientIp ? { "X-Forwarded-For": clientIp } : {}),
        "ngrok-skip-browser-warning": "1",
      },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(8500),
    });

    if (backendRes.status === 429) {
      const retryAfter = backendRes.headers.get("retry-after") || "60";
      return NextResponse.json(
        {
          error: `অনেকবার চেষ্টা করা হয়েছে। ${retryAfter} সেকেন্ড পর আবার চেষ্টা করুন।`,
          retryAfter: Number(retryAfter),
        },
        { status: 429, headers: { "Retry-After": retryAfter } }
      );
    }

    if (!isJsonResponse(backendRes)) {
      return NextResponse.json(
        { error: GATEWAY_WAKEUP_MESSAGE_BN },
        { status: 503 }
      );
    }

    const data = await backendRes.json();
    if (!backendRes.ok) {
      return NextResponse.json(
        { error: data?.detail?.message || data?.error || "Invalid email or password" },
        { status: backendRes.status }
      );
    }

    const user: SessionUser = {
      id: data.user_id,
      name: String(email).split("@")[0],
      role: (data.role || "student") as "student" | "parent",
      student_id: data.role === "student" ? data.user_id : undefined,
      onboarding_completed: Boolean(data.onboarding_completed),
      is_demo: Boolean(data.is_demo),
    };

    const newSessionId = generateRandomId("sess");
    const now = Date.now();
    await saveSession(
      {
        sessionId: newSessionId,
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        previousRefreshTokens: existingSession?.refreshToken ? [existingSession.refreshToken] : [],
        deviceId,
        csrfToken,
        user,
        createdAt: now,
        lastActivityAt: now,
        absoluteExpiresAt: now + ABSOLUTE_TIMEOUT_SECONDS * 1000,
        isActive: true,
      },
      existingSession?.sessionId
    );
    return NextResponse.json({ authenticated: true, user, csrfToken });
  } catch (err: unknown) {
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    return NextResponse.json(
      { error: isTimeout ? GATEWAY_WAKEUP_MESSAGE_BN : "লগইন করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।" },
      { status: isTimeout ? 504 : 500 }
    );
  }
}
