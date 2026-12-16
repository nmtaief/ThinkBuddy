import { NextRequest, NextResponse } from "next/server";

// Allow the exchange to wait through Render free-tier core cold starts.
export const maxDuration = 60;
import {
  getSession,
  saveSession,
  destroySession,
  refreshThinkBuddySession,
  generateRandomId,
  BACKEND_GATEWAY_URL,
  CSRF_HEADER_NAME,
  ABSOLUTE_TIMEOUT_SECONDS,
} from "@/lib/session";
import { readBackendJson } from "@/lib/backend-response";
import { SessionUser } from "@/lib/types";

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
  let user = session.user;
  let bearerToken = session.accessToken;
  const fetchMe = (bearerToken: string) =>
    fetch(`${BACKEND_GATEWAY_URL}/v1/me`, {
      headers: {
        Authorization: `Bearer ${bearerToken}`,
        "X-Client-Platform": "web",
        "X-Client-Form-Factor": "desktop",
        "X-App-Version": "1.0.0",
        "X-Device-Id": session.deviceId,
        "Accept-Language": "bn",
      },
    });
  try {
    let meRes = await fetchMe(session.accessToken);
    if (meRes.status === 401 && session.refreshToken) {
      const refreshed = await refreshThinkBuddySession(session);
      if (refreshed) {
        meRes = await fetchMe(refreshed.accessToken);
        user = refreshed.user;
        bearerToken = refreshed.accessToken;
      }
    }
    if (meRes.ok) {
      const me = await readBackendJson(meRes);
      user = {
        ...user,
        onboarding_completed: me.onboarding_completed ?? user.onboarding_completed,
        class_level: me.class_level ?? user.class_level,
        medium: me.medium ?? user.medium,
        age: me.age ?? user.age,
        religion: me.religion ?? user.religion,
      };
      if (user.role === "student") {
        try {
          const profRes = await fetch(`${BACKEND_GATEWAY_URL}/v1/students/${user.id}`, {
            headers: {
              Authorization: `Bearer ${bearerToken}`,
              "X-Client-Platform": "web",
              "X-Client-Form-Factor": "desktop",
              "X-App-Version": "1.0.0",
              "X-Device-Id": session.deviceId,
              "Accept-Language": "bn",
            },
          });
          if (profRes.ok) {
            const prof = await readBackendJson(profRes);
            user = { ...user, school: prof.school ?? user.school };
          }
        } catch {}
      }
    }
  } catch {
    // Best-effort refresh; fall back to the stored session user.
  }
  return NextResponse.json({
    authenticated: true,
    user,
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
      auth_provider = "neon",
      id_token,
    } = body;

    const existingSession = await getSession();
    const deviceId = existingSession?.deviceId || generateRandomId("dev_web");
    const csrfToken = generateRandomId("csrf");

    if (auth_provider !== "neon") {
      return NextResponse.json(
        { error: "শুধুমাত্র Neon প্রমাণীকরণ সমর্থিত।" },
        { status: 400 }
      );
    }

    if (!id_token || typeof id_token !== "string") {
      return NextResponse.json(
        { error: "Neon Auth টোকেন অনুপস্থিত।" },
        { status: 400 }
      );
    }

    const rawXff = req.headers.get("x-forwarded-for");
    const rawRealIp = req.headers.get("x-real-ip");
    const xffHops = rawXff ? rawXff.split(",").map((s) => s.trim()).filter(Boolean) : [];
    const clientIp = xffHops.length > 0
      ? xffHops[xffHops.length - 1]
      : (rawRealIp || "127.0.0.1");

    const callExchange = () =>
      fetch(`${BACKEND_GATEWAY_URL}/v1/auth/exchange`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Client-Platform": "web",
          "X-Client-Form-Factor": "desktop",
          "X-App-Version": "1.0.0",
          "X-Device-Id": deviceId,
          "Accept-Language": "bn",
          "X-Real-IP": clientIp,
          "X-Forwarded-For": rawXff ? `${rawXff}, 127.0.0.1` : clientIp,
          "ngrok-skip-browser-warning": "1",
        },
        body: JSON.stringify({
          provider_token: id_token,
          role: role,
          display_name: name,
        }),
      });

    let backendRes = await callExchange().catch(() => null);
    // One quick retry on upstream 5xx/network failure (e.g. Render core
    // mid-wake); the client-side retry loop handles longer cold starts.
    if (!backendRes || backendRes.status >= 502) {
      await new Promise((r) => setTimeout(r, 1500));
      const retryRes = await callExchange().catch(() => null);
      if (retryRes && (backendRes === null || retryRes.status < backendRes.status)) {
        backendRes = retryRes;
      }
    }
    if (!backendRes) {
      return NextResponse.json(
        { error: "Neon Auth টোকেন যাচাই ব্যর্থ হয়েছে।" },
        { status: 502 }
      );
    }

    if (!backendRes.ok) {
      const errorData = await readBackendJson(backendRes);
      const upstreamMessage =
        errorData.detail?.message ||
        (typeof errorData.error === "object" ? errorData.error?.message : undefined) ||
        errorData.message;
      console.error(
        "[BFF /api/auth] backend exchange failed:",
        backendRes.status,
        upstreamMessage || "no upstream message"
      );
      return NextResponse.json(
        { error: upstreamMessage || "Neon Auth টোকেন যাচাই ব্যর্থ হয়েছে।" },
        { status: backendRes.status }
      );
    }

    const data = await readBackendJson(backendRes);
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
      student_id: resolvedRole === "student" ? (data.user?.student_id || data.user?.id) : undefined,
      active_child_id: resolvedRole === "parent" ? (data.user?.active_child_id || "stu_101") : undefined,
      onboarding_completed: data.user?.onboarding_completed ?? false,
      class_level: data.user?.class_level ?? null,
      medium: data.user?.medium,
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
    console.error("[BFF /api/auth] exchange error:", err);
    const message = err instanceof Error ? err.message : "Authentication error";
    if (message.includes("fetch failed")) {
      return NextResponse.json(
        { error: "ব্যাকএন্ড সার্ভার পৌঁছানো যাচ্ছে না। (Backend unavailable — please try again shortly.)" },
        { status: 502 }
      );
    }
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
