import { NextRequest, NextResponse } from "next/server";
import { getSession, refreshSessionTokens, BACKEND_GATEWAY_URL, StoredSession } from "@/lib/session";
import { GATEWAY_WAKEUP_MESSAGE_BN } from "@/lib/upstream";

// Buddy answers take 15-25s normally and longer under load/queueing.
// The old 60s cap (with a 55s upstream abort) killed slow answers
// mid-stream, which the UI showed as "Something went wrong".
// Hobby Fluid compute allows up to 300s.
export const maxDuration = 300;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function errorStream(code: string, message: string): NextResponse {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode(`event: error\ndata: ${JSON.stringify({ code, message })}\n\n`)
      );
      controller.close();
    },
  });
  return new NextResponse(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

export async function POST(req: NextRequest) {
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

  const contentLength = Number(req.headers.get("content-length") || 0);
  if (contentLength > 8 * 1024 * 1024) {
    return errorStream("VALIDATION_ERROR", "Request too large. Please send a smaller photo.");
  }
  const session = await getSession();
  const body = await req.json().catch(() => ({}));
  const { session_id, message, class_override, image_data, retry_message_id, provider } = body;

  const rawFormFactor = req.headers.get("x-client-form-factor") || "desktop";
  const formFactor =
    rawFormFactor === "phone" || rawFormFactor === "compact"
      ? "phone"
      : rawFormFactor === "tablet" || rawFormFactor === "medium"
      ? "tablet"
      : "desktop";
  const acceptLang = req.headers.get("accept-language")?.includes("en") ? "en" : "bn";

  if (!message || typeof message !== "string" || !message.trim()) {
    return errorStream("VALIDATION_ERROR", "Message is required.");
  }
  if (message.length > 4000) {
    return errorStream("VALIDATION_ERROR", "Message is too long (max 4000 characters).");
  }
  if (image_data && (typeof image_data !== "string" || image_data.length > 7_000_000)) {
    return errorStream("VALIDATION_ERROR", "Photo is too large. Please send a smaller photo (max about 5 MB).");
  }

  // Root cause of the instant "server unavailable" message: an absent/expired
  // web session fell through to a locally minted JWT signed with Vercel's
  // JWT_SECRET_KEY, which does not match Railway's secret. Chat-session
  // creation then failed with 401, the status was swallowed, and the route
  // reported the gateway as waking up. Report auth expiry as auth expiry.
  if (!session?.accessToken || session.user?.role !== "student") {
    return errorStream(
      "AUTH_REQUIRED",
      acceptLang === "en"
        ? "Your session has expired. Please log in again (or tap Demo login) and resend your question."
        : "তোমার সেশন শেষ হয়ে গেছে। আবার লগইন (বা Demo login) করে প্রশ্নটা আবার পাঠাও।"
    );
  }

  // Demo login: AI Buddy is off (paid feature). Block here too so a
  // direct Ask AI Buddy tap gets the login message, never a paid call.
  if (session.user?.is_demo) {
    return errorStream(
      "DEMO_BUDDY_LOGIN_REQUIRED",
      acceptLang === "en"
        ? "Login to use Buddy. Demo mode can explore routine, practice, revision and notes."
        : "বাডি ব্যবহার করতে লগইন করো। ডেমো মোডে রুটিন, প্র্যাকটিস, রিভিশন আর নোট দেখা যাবে।"
    );
  }

  const headers: Record<string, string> = {
    "X-Client-Platform": "web",
    "X-Client-Form-Factor": formFactor,
    "X-App-Version": "1.0.0",
    "X-Device-Id": session.deviceId || "web_student_device",
    "Accept-Language": acceptLang,
    "Content-Type": "application/json",
    Accept: "text/event-stream",
    Authorization: `Bearer ${session.accessToken}`,
    "ngrok-skip-browser-warning": "1",
  };

  let currentSession: StoredSession = session;
  let refreshed = false;

  async function refreshAccessToken(): Promise<boolean> {
    if (refreshed || !currentSession.refreshToken) return false;
    refreshed = true;
    // Shared single-flight helper (same lock as BFF proxy): rotation reuse
    // would revoke every session, so chat must not refresh independently.
    const updated = await refreshSessionTokens(currentSession, {
      "X-Client-Form-Factor": formFactor,
      "Accept-Language": acceptLang,
    });
    if (!updated) return false;
    currentSession = updated;
    headers.Authorization = `Bearer ${currentSession.accessToken}`;
    return true;
  }

  async function createChatSession(): Promise<{ id?: string; status: number }> {
    // Core restarts / index prebuild can take >15s; the old 15s cap
    // turned every restart into the "server waking up" message even
    // though the backend recovered seconds later. Wait longer and
    // retry once on transient upstream errors before giving up.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(`${BACKEND_GATEWAY_URL}/v1/chat/sessions`, {
          method: "POST",
          headers,
          body: JSON.stringify({ title: "Student Study Conversation" }),
          signal: AbortSignal.timeout(40000),
        });
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          return { id: data.id, status: res.status };
        }
        if (![502, 503, 504].includes(res.status) || attempt === 1) {
          return { status: res.status };
        }
      } catch (err) {
        if (attempt === 1) throw err;
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
    return { status: 503 };
  }

  async function ensureChatSession(existing?: string): Promise<{ id?: string; status: number }> {
    if (existing && UUID_RE.test(existing)) return { id: existing, status: 200 };
    let result = await createChatSession();
    if ((result.status === 401 || result.status === 403) && (await refreshAccessToken())) {
      result = await createChatSession();
    }
    return result;
  }

  function authError(): NextResponse {
    return errorStream(
      "AUTH_REQUIRED",
      acceptLang === "en"
        ? "Your session has expired. Please log in again (or tap Demo login) and resend your question."
        : "তোমার সেশন শেষ হয়ে গেছে। আবার লগইন (বা Demo login) করে প্রশ্নটা আবার পাঠাও।"
    );
  }

  // Early SSE: return the stream (with a queued meta heartbeat)
  // immediately instead of awaiting session creation + Core's
  // pre-stream DB checks + queue admission before the first byte.
  // That wait was the user-visible TTFB under load; auth/quota/busy
  // failures still arrive as the same error events as before.
  const handle = async (): Promise<NextResponse> => {
  try {
    let ensured = await ensureChatSession(session_id);
    if (!ensured.id || !UUID_RE.test(ensured.id)) {
      console.error("Chat session creation failed with status", ensured.status);
      if (ensured.status === 401 || ensured.status === 403) return authError();
      return errorStream(
        "BACKEND_ERROR",
        acceptLang === "en"
          ? "The server is waking up or is temporarily unavailable. Please try again in a few seconds."
          : GATEWAY_WAKEUP_MESSAGE_BN
      );
    }
    let effectiveSessionId = ensured.id;

    const sendMessage = () =>
      fetch(`${BACKEND_GATEWAY_URL}/v1/chat/sessions/${effectiveSessionId}/messages`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          content: message,
          stream: true,
          language: acceptLang,
          class_override: class_override ? parseInt(class_override, 10) : undefined,
          image_data: image_data || undefined,
          retry_message_id: retry_message_id || undefined,
          provider: provider || undefined,
        }),
        signal: AbortSignal.any([req.signal, AbortSignal.timeout(240000)]),
      });

    let backendRes: Response;
    try {
      backendRes = await sendMessage();
    } catch (err) {
      if (req.signal.aborted) throw err;
      // Network blip to the gateway: one retry on a fresh session.
      console.error("Chat send failed, retrying once:", err);
      await new Promise((r) => setTimeout(r, 3000));
      ensured = await ensureChatSession(undefined);
      if (ensured.id && UUID_RE.test(ensured.id)) {
        effectiveSessionId = ensured.id;
      }
      backendRes = await sendMessage();
    }

    // Access token expired mid-session: refresh once and retry.
    if ((backendRes.status === 401 || backendRes.status === 403) && (await refreshAccessToken())) {
      backendRes = await sendMessage();
    }
    // Stale chat-session id (e.g. from before a reset): create a fresh one.
    if (backendRes.status === 404) {
      ensured = await ensureChatSession(undefined);
      if (ensured.id && UUID_RE.test(ensured.id)) {
        effectiveSessionId = ensured.id;
        backendRes = await sendMessage();
      }
    }

    // Transient upstream failure (Core restart / gateway 5xx): retry
    // once on a fresh chat session instead of surfacing
    // "Something went wrong" for a recoverable blip.
    if ([502, 503, 504].includes(backendRes.status)) {
      await backendRes.body?.cancel().catch(() => undefined);
      await new Promise((r) => setTimeout(r, 3000));
      ensured = await ensureChatSession(undefined);
      if (ensured.id && UUID_RE.test(ensured.id)) {
        effectiveSessionId = ensured.id;
        backendRes = await sendMessage();
      }
    }

    const upstreamCt = backendRes.headers.get("content-type") || "";
    if (backendRes.ok && backendRes.body && !upstreamCt.includes("text/html")) {
      // Return the chat session id to the browser. Without this the
      // frontend never learned the id, created a NEW backend session
      // for every message, and same-chat context ("In bangla" after
      // a math answer) was always empty.
      const encoder = new TextEncoder();
      const upstream = backendRes.body;
      const body = new ReadableStream({
        async start(controller) {
          controller.enqueue(
            encoder.encode(
              `event: meta\ndata: ${JSON.stringify({ session_id: effectiveSessionId })}\n\n`
            )
          );
          const reader = upstream.getReader();
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value) controller.enqueue(value);
            }
            controller.close();
          } catch (err) {
            controller.error(err);
          }
        },
      });
      // Must return `body` (meta + upstream), NOT `earlyBody`: earlyBody
      // is the outer stream whose pump reads this response. Returning it
      // here made NextResponse throw "Response body object should not be
      // disturbed or locked", so every Buddy answer became BACKEND_ERROR.
      return new NextResponse(body, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        },
      });
    }

    console.error("Chat message failed with status", backendRes.status);
    if (backendRes.status === 401 || backendRes.status === 403) return authError();

    const errJson = await backendRes.json().catch(() => ({}));
    const isQuota =
      backendRes.status === 429 ||
      errJson?.error?.code === "RATE_LIMIT_EXCEEDED" ||
      errJson?.error?.code === "QUOTA_EXCEEDED";
    return errorStream(
      isQuota ? "QUOTA_EXCEEDED" : "BACKEND_ERROR",
      isQuota
        ? acceptLang === "en"
          ? "Your daily chat quota has been reached. Please try again tomorrow."
          : "আজকের জন্য তোমার চ্যাট কোটা শেষ হয়ে গেছে। আগামীকাল আবার চেষ্টা করো।"
        : acceptLang === "en"
        ? "Something went wrong, please try again."
        : "একটু সমস্যা হয়েছে, আবার চেষ্টা করো"
    );
  } catch (err) {
    console.error("Gateway stream error:", err);
    return errorStream(
      "BACKEND_ERROR",
      acceptLang === "en"
        ? "The server is waking up or is temporarily unavailable. Please try again in a few seconds."
        : GATEWAY_WAKEUP_MESSAGE_BN
    );
  }
  };

  const encoder = new TextEncoder();
  const queuedMeta = () =>
    encoder.encode(
      `event: meta\ndata: ${JSON.stringify({ status: "queued", retrieval_confidence: null })}\n\n`
    );
  const earlyBody = new ReadableStream({
    async start(controller) {
      let closed = false;
      const enqueue = (chunk: Uint8Array) => {
        if (closed) return;
        try {
          controller.enqueue(chunk);
        } catch {
          closed = true;
        }
      };
      enqueue(queuedMeta());
      const heartbeat = setInterval(() => enqueue(queuedMeta()), 5000);
      try {
        const res = await handle();
        clearInterval(heartbeat);
        if (!res.body) return;
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) enqueue(value);
        }
      } catch (err) {
        clearInterval(heartbeat);
        console.error("Gateway stream pump error:", err);
        enqueue(
          encoder.encode(
            `event: error\ndata: ${JSON.stringify({
              code: "BACKEND_ERROR",
              message:
                acceptLang === "en"
                  ? "The server is waking up or is temporarily unavailable. Please try again in a few seconds."
                  : GATEWAY_WAKEUP_MESSAGE_BN,
            })}\n\n`
          )
        );
      } finally {
        clearInterval(heartbeat);
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            // client already disconnected
          }
        }
      }
    },
  });
  return new NextResponse(earlyBody, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
