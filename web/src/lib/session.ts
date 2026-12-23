import crypto from "crypto";
import { cookies } from "next/headers";
import { SessionUser } from "./types";
import { setSessionValue, getSessionValue, deleteSessionValue } from "./redis";

export const BACKEND_GATEWAY_URL =
  process.env.BACKEND_GATEWAY_URL || "http://127.0.0.1:8000";
export const SESSION_COOKIE_NAME = "tb_session";
export const SESSION_DATA_COOKIE_NAME = "tb_session_data";
export const CSRF_COOKIE_NAME = "tb_csrf";
export const CSRF_HEADER_NAME = "x-csrf-token";
// Idle == absolute: a student reading notes for 30+ min then tapping
// Revision found the session deleted while the UI still looked logged
// in, and every panel failed with "Valid Bearer token is required".
export const IDLE_TIMEOUT_SECONDS = 7 * 24 * 60 * 60;
export const ABSOLUTE_TIMEOUT_SECONDS = 7 * 24 * 60 * 60;

export interface StoredSession {
  sessionId: string;
  user: SessionUser;
  accessToken: string;
  refreshToken: string;
  deviceId: string;
  csrfToken: string;
  previousRefreshTokens?: string[];
  accessExpiresAt?: number;
  createdAt: number;
  lastActiveAt?: number;
  lastActivityAt?: number;
  absoluteExpiresAt?: number;
  isActive?: boolean;
}

function getSecret(): string {
  const secret = process.env.SESSION_SECRET || process.env.INTERNAL_SERVICE_SECRET || "";
  if (secret.length >= 32) return secret;
  if (process.env.NODE_ENV === "production") {
    // Fail closed: never sign session cookies with a known fallback secret.
    throw new Error("SESSION_SECRET (min 32 chars) must be configured in production");
  }
  return "dev-only-session-secret-not-for-production";
}

export function generateRandomId(prefix = "id"): string {
  return `${prefix}_${crypto.randomBytes(12).toString("hex")}`;
}

export function signSessionId(sessionId: string): string {
  const sig = crypto
    .createHmac("sha256", getSecret())
    .update(sessionId)
    .digest("hex");
  return `${sessionId}.${sig}`;
}

export function verifySignedSessionId(cookieVal: string): string | null {
  const parts = cookieVal.split(".");
  if (parts.length !== 2) return null;
  const [sid, sig] = parts;
  const expected = crypto
    .createHmac("sha256", getSecret())
    .update(sid)
    .digest("hex");
  try {
    if (crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      return sid;
    }
  } catch {
    return null;
  }
  return null;
}

function signValue(value: string): string {
  const sig = crypto.createHmac("sha256", getSecret()).update(value).digest("hex");
  return `${value}.${sig}`;
}

function verifySignedValue(cookieVal: string): string | null {
  const idx = cookieVal.lastIndexOf(".");
  if (idx <= 0) return null;
  const value = cookieVal.slice(0, idx);
  const sig = cookieVal.slice(idx + 1);
  const expected = crypto.createHmac("sha256", getSecret()).update(value).digest("hex");
  try {
    if (sig.length !== expected.length) return null;
    return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected)) ? value : null;
  } catch {
    return null;
  }
}

export async function saveSession(
  session: StoredSession,
  maxAgeSeconds: number | string = ABSOLUTE_TIMEOUT_SECONDS
): Promise<void> {
  const ttl = typeof maxAgeSeconds === "string" ? ABSOLUTE_TIMEOUT_SECONDS : maxAgeSeconds;
  await setSessionValue(
    `sess:${session.sessionId}`,
    JSON.stringify(session),
    ttl
  );
  const cookieStore = await cookies();
  const isProd = process.env.NODE_ENV === "production";
  cookieStore.set(SESSION_COOKIE_NAME, signSessionId(session.sessionId), {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    path: "/",
    maxAge: ttl,
  });
  cookieStore.set(CSRF_COOKIE_NAME, session.csrfToken, {
    httpOnly: false,
    sameSite: "lax",
    secure: isProd,
    path: "/",
    maxAge: ttl,
  });
  // Signed-cookie fallback copy of the session payload. Serverless instances
  // have no shared Redis in some deployments (in-memory store is per-instance),
  // so getSession() can recover the session from this httpOnly cookie.
  const payload = Buffer.from(JSON.stringify(session), "utf-8").toString("base64url");
  cookieStore.set(SESSION_DATA_COOKIE_NAME, signValue(payload), {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    path: "/",
    maxAge: ttl,
  });
}

export async function getSession(): Promise<StoredSession | null> {
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (!raw) return null;
    const sid = verifySignedSessionId(raw);
    if (!sid) return null;
    let jsonStr = await getSessionValue(`sess:${sid}`);
    if (!jsonStr) {
      // Fallback: signed session-data cookie (per-instance memory miss).
      const dataCookie = cookieStore.get(SESSION_DATA_COOKIE_NAME)?.value;
      if (dataCookie) {
        const payload = verifySignedValue(dataCookie);
        if (payload) {
          try {
            jsonStr = Buffer.from(payload, "base64url").toString("utf-8");
          } catch {
            jsonStr = null;
          }
        }
      }
    }
    if (!jsonStr) return null;
    const session = JSON.parse(jsonStr) as StoredSession;
    if (session.sessionId !== sid) return null;
    const now = Date.now();
    const lastActive = session.lastActiveAt ?? session.lastActivityAt ?? session.createdAt;
    const absoluteExpiry =
      session.absoluteExpiresAt ?? session.createdAt + ABSOLUTE_TIMEOUT_SECONDS * 1000;
    // Demo sessions are saved with a 2h cookie TTL (see /api/auth/demo);
    // enforce the same cap here so the idle-refresh below cannot extend them.
    const demoExpiry = session.user?.is_demo
      ? session.createdAt + 7200 * 1000
      : Number.POSITIVE_INFINITY;
    if (
      now - lastActive > IDLE_TIMEOUT_SECONDS * 1000 ||
      now > absoluteExpiry ||
      now > demoExpiry
    ) {
      await deleteSessionValue(`sess:${sid}`);
      return null;
    }
    // Sliding idle window: lastActiveAt was never updated after login, so
    // every session died 30 minutes after sign-in no matter how active the
    // user was. Refresh it (throttled to once per 5 minutes) so only a truly
    // idle session expires. Best-effort: cookie writes are not allowed in
    // every server context, and a failed refresh must not log the user out.
    if (now - lastActive > 5 * 60 * 1000) {
      const refreshed: StoredSession = {
        ...session,
        lastActiveAt: now,
        lastActivityAt: now,
      };
      const ttl = session.user?.is_demo
        ? Math.max(60, Math.ceil((demoExpiry - now) / 1000))
        : ABSOLUTE_TIMEOUT_SECONDS;
      try {
        await saveSession(refreshed, ttl);
      } catch {
        // Keep the unrefreshed session; the next request can retry.
      }
      return refreshed;
    }
    return session;
  } catch {
    return null;
  }
}

export async function destroySession(): Promise<void> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (raw) {
    const sid = verifySignedSessionId(raw);
    if (sid) await deleteSessionValue(`sess:${sid}`);
  }
  cookieStore.delete(SESSION_COOKIE_NAME);
  cookieStore.delete(SESSION_DATA_COOKIE_NAME);
  cookieStore.delete(CSRF_COOKIE_NAME);
}

// --- Auto token refresh (shared by BFF proxy + chat) ---
// Access JWT lives 15 min, web session 7 days: without this every proxy
// call 401s from minute 15 while the UI still looks logged in. Refresh
// tokens ROTATE and reuse revokes all sessions, so refresh is single-flight
// per session and re-reads the stored session inside the lock: parallel
// callers that lost the race reuse the winner's tokens, never replay.
const refreshInFlight = new Map<string, Promise<StoredSession | null>>();

export async function refreshSessionTokens(
  session: StoredSession,
  clientHeaders: Record<string, string> = {}
): Promise<StoredSession | null> {
  if (!session?.refreshToken) return null;
  const existing = refreshInFlight.get(session.sessionId);
  if (existing) return existing;
  const run = (async (): Promise<StoredSession | null> => {
    try {
      // Another request/instance may already have rotated: reuse stored pair.
      const storedRaw = await getSessionValue(`sess:${session.sessionId}`).catch(() => null);
      if (storedRaw) {
        const stored = JSON.parse(storedRaw) as StoredSession;
        if (stored.refreshToken && stored.refreshToken !== session.refreshToken) return stored;
      }
      const res = await fetch(`${BACKEND_GATEWAY_URL}/v1/auth/refresh`, {
        method: "POST",
        headers: {
          "X-Client-Platform": "web",
          "X-Client-Form-Factor": "desktop",
          "X-App-Version": "1.0.0",
          "X-Device-Id": session.deviceId || "web_student_device",
          "Accept-Language": "bn",
          ...clientHeaders,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ refresh_token: session.refreshToken }),
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) return null;
      const data = await res.json().catch(() => ({}));
      if (!data.access_token) return null;
      const now = Date.now();
      const updated: StoredSession = {
        ...session,
        accessToken: data.access_token,
        refreshToken: data.refresh_token || session.refreshToken,
        accessExpiresAt: now + Math.min(Number(data.expires_in) || 900, 900) * 1000,
        lastActiveAt: now,
        lastActivityAt: now,
      };
      const ttl = updated.user?.is_demo
        ? Math.max(60, Math.ceil((updated.createdAt + 7200 * 1000 - now) / 1000))
        : ABSOLUTE_TIMEOUT_SECONDS;
      await saveSession(updated, ttl); // persist rotated pair BEFORE retry; never swallow
      return updated;
    } catch {
      return null;
    } finally {
      refreshInFlight.delete(session.sessionId);
    }
  })();
  refreshInFlight.set(session.sessionId, run);
  return run;
}
