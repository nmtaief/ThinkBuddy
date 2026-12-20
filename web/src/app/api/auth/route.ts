import { NextRequest, NextResponse } from "next/server";

export const maxDuration = 10;
import {
  getSession,
  saveSession,
  destroySession,
  generateRandomId,
  BACKEND_GATEWAY_URL,
  CSRF_HEADER_NAME,
  ABSOLUTE_TIMEOUT_SECONDS,
} from "@/lib/session";
import { SessionUser } from "@/lib/types";
import { GATEWAY_WAKEUP_MESSAGE_BN, isJsonResponse } from "@/lib/upstream";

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

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }
  return NextResponse.json({
    authenticated: true,
    user: session.user,
    csrfToken: session.csrfToken,
  });
}

export async function POST(req: NextRequest) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const {
      role = "student",
      name = "ThinkBuddy User",
      auth_provider = "firebase",
      id_token,
    } = body;

    const existingSession = await getSession();
    const deviceId = existingSession?.deviceId || generateRandomId("dev_web");
    const csrfToken = generateRandomId("csrf");

    if (auth_provider !== "firebase") {
      return NextResponse.json(
        { error: "শুধুমাত্র Firebase প্রমাণীকরণ সমর্থিত।" },
        { status: 400 }
      );
    }

    if (!id_token || typeof id_token !== "string") {
      return NextResponse.json(
        { error: "Firebase ID টোকেন অনুপস্থিত।" },
        { status: 400 }
      );
    }

    const rawXff = req.headers.get("x-forwarded-for");
    const rawRealIp = req.headers.get("x-real-ip");
    const xffHops = rawXff ? rawXff.split(",").map((s) => s.trim()).filter(Boolean) : [];
    const clientIp = xffHops.length > 0
      ? xffHops[xffHops.length - 1]
      : (rawRealIp || "127.0.0.1");

    let backendRes: Response;
    try {
      backendRes = await fetch(`${BACKEND_GATEWAY_URL}/v1/auth/exchange`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Client-Platform": "web",
          "X-Client-Form-Factor": "desktop",
          "X-App-Version": "1.0.0",
          "X-Device-Id": deviceId,
          "Accept-Language": "bn",
          "X-Real-IP": clientIp,
          "X-Forwarded-For": clientIp,
          "ngrok-skip-browser-warning": "1",
        },
        body: JSON.stringify({
          provider_token: id_token,
          role: role,
          display_name: name,
        }),
        signal: AbortSignal.timeout(8500),
      });
    } catch (fetchErr: unknown) {
      const isTimeout =
        fetchErr instanceof Error &&
        (fetchErr.name === "TimeoutError" || fetchErr.name === "AbortError");
      return NextResponse.json(
        {
          error: isTimeout
            ? "সার্ভার চালু হচ্ছে, অনুগ্রহ করে কয়েক সেকেন্ড পর আবার চেষ্টা করুন।"
            : "সার্ভারের সাথে সংযোগ স্থাপন করা যায়নি। আবার চেষ্টা করুন।",
          retryable: true,
        },
        { status: isTimeout ? 504 : 502 }
      );
    }

    if (!isJsonResponse(backendRes)) {
      return NextResponse.json({ error: GATEWAY_WAKEUP_MESSAGE_BN, retryable: true }, { status: 502 });
    }

    if (!backendRes.ok) {
      const errorData = await backendRes.json().catch(() => ({}));
      const retryAfter = backendRes.headers.get("Retry-After");
      const headers = new Headers();
      if (retryAfter) headers.set("Retry-After", retryAfter);
      const msg =
        backendRes.status === 429
          ? `অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে ${retryAfter || "৬০"} সেকেন্ড পর আবার চেষ্টা করুন।`
          : errorData.detail?.message ||
            errorData.error?.message ||
            errorData.message ||
            "Firebase টোকেন যাচাই ব্যর্থ হয়েছে।";
      return NextResponse.json({ error: msg, retryAfter: retryAfter ? Number(retryAfter) : undefined }, { status: backendRes.status, headers });
    }

    const data = await backendRes.json();
    const accessToken: string = data.access_token;
    const refreshToken: string = data.refresh_token;
    if (!accessToken || !refreshToken) {
      return NextResponse.json(
        { error: "সার্ভার থেকে বৈধ সেশন টোকেন পাওয়া যায়নি।" },
        { status: 502 }
      );
    }

    const resolvedRole = (data.user?.role || role) as "student" | "parent";
    const user: SessionUser = {
      id: data.user?.id,
      name: data.user?.display_name || data.user?.name || name,
      role: resolvedRole,
      student_id: data.user?.student_id,
      active_child_id: resolvedRole === "parent" ? (data.user?.active_child_id || "stu_101") : undefined,
    };

    // Session rotation: generate new session ID and revoke old session
    const newSessionId = generateRandomId("sess");
    const now = Date.now();

    await saveSession(
      {
        sessionId: newSessionId,
        accessToken,
        refreshToken,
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

    return NextResponse.json({
      authenticated: true,
      user,
      csrfToken,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Authentication error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!validateOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }

  const session = await getSession();
  if (session) {
    // CSRF verification on logout
    const csrfHeader = req.headers.get(CSRF_HEADER_NAME);
    if (!csrfHeader || csrfHeader !== session.csrfToken) {
      return NextResponse.json({ error: "Invalid CSRF token" }, { status: 403 });
    }
    await destroySession();
  }
  return NextResponse.json({ success: true });
}
