import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

import { cookies } from "next/headers";
import { SessionUser } from "./types";
import { readBackendJson } from "./backend-response";
import { getRedisClient } from "./redis";

export interface ServerSession {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  previousRefreshTokens?: string[];
  deviceId: string;
  csrfToken: string;
  user: SessionUser;
  createdAt: number;
  lastActivityAt: number;
  absoluteExpiresAt: number;
  isActive: boolean;
}

// In-memory fallback if Redis is unavailable in offline tests
const fallbackMemoryStore = new Map<string, ServerSession>();

// Timeouts
export const IDLE_TIMEOUT_SECONDS = 30 * 60; // 30 minutes
export const ABSOLUTE_TIMEOUT_SECONDS = 7 * 24 * 60 * 60; // 7 days

// Cookie naming per security hygiene: __Host- prefix when secure outside local
const isLocal =
  (process.env.NEXT_PUBLIC_APP_ENV === "local" || process.env.NODE_ENV !== "production") &&
  process.env.SECURE_COOKIES !== "true";
export const isSecure = !isLocal;
export const PRIMARY_COOKIE_NAME = isSecure ? "__Host-tb_session" : "tb_session";
export const LEGACY_COOKIE_NAME = "tb_bff_session";
export const ENC_COOKIE_NAME = isSecure ? "__Host-tb_session_data" : "tb_session_data";

function sessionEncryptionKey(): Buffer | null {
  const secret = process.env.NEON_AUTH_COOKIE_SECRET || "";
  if (!secret) return null;
  return createHash("sha256").update(secret).digest();
}

function encryptSessionData(session: ServerSession): string | null {
  const key = sessionEncryptionKey();
  if (!key) return null;
  try {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(session), "utf8"),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return [iv, tag, ciphertext].map((b) => b.toString("base64url")).join(".");
  } catch {
    return null;
  }
}

function decryptSessionData(value: string): ServerSession | null {
  const key = sessionEncryptionKey();
  if (!key) return null;
  try {
    const [ivB64, tagB64, ctB64] = value.split(".");
    if (!ivB64 || !tagB64 || !ctB64) return null;
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(ivB64, "base64url"),
      { authTagLength: 16 }
    );
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(ctB64, "base64url")),
      decipher.final(),
    ]);
    const parsed = JSON.parse(plaintext.toString("utf8")) as ServerSession;
    if (!parsed?.sessionId || !parsed?.accessToken || !parsed?.refreshToken || !parsed?.user) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export const CSRF_HEADER_NAME = "x-csrf-token";
export const BACKEND_GATEWAY_URL = process.env.BACKEND_GATEWAY_URL || "http://127.0.0.1:8000";

export function generateRandomId(prefix = "id"): string {
  return `${prefix}_${Math.random().toString(36).substring(2, 12)}_${Date.now()}`;
}

/**
 * Retrieves the session ID from request cookies.
 */
async function getSessionIdFromCookies(): Promise<{ name: string; value: string } | null> {
  const cookieStore = await cookies();
  for (const name of ["__Host-tb_session", "tb_session", "tb_bff_session"]) {
    const c = cookieStore.get(name);
    if (c?.value) return { name, value: c.value };
  }
  return null;
}

/**
 * Retrieves and validates the server session from Redis.
 * Enforces idle and absolute timeouts, and touches lastActivityAt.
 */
export async function getSession(): Promise<ServerSession | null> {
  const cookieInfo = await getSessionIdFromCookies();
  const now = Date.now();

  let session: ServerSession | null = null;

  if (cookieInfo) {
    const cookieSessionId = cookieInfo.value;
    try {
      const redis = getRedisClient();
      const data = await redis.get(`tb:session:${cookieSessionId}`);
      if (data) {
        session = JSON.parse(data) as ServerSession;
      }
    } catch {
      session = fallbackMemoryStore.get(cookieSessionId) || null;
    }
  }

  if (!session) {
    // Server-side store miss (e.g. fresh serverless instance without Redis):
    // recover the session from the encrypted httpOnly cookie.
    const cookieStore = await cookies();
    const encValue = cookieStore.get(ENC_COOKIE_NAME)?.value;
    const recovered = encValue ? decryptSessionData(encValue) : null;
    if (recovered && (!cookieInfo || recovered.sessionId === cookieInfo.value)) {
      session = recovered;
      fallbackMemoryStore.set(session.sessionId, session);
    }
  }

  if (!session) {
    return null;
  }
  const sessionId = session.sessionId;

  // Deactivated check
  if (!session.isActive) {
    await destroySession(sessionId);
    return null;
  }

  // Absolute timeout check
  if (now > session.absoluteExpiresAt) {
    await destroySession(sessionId);
    return null;
  }

  // Idle timeout check (30 minutes of inactivity)
  if (now - session.lastActivityAt > IDLE_TIMEOUT_SECONDS * 1000) {
    await destroySession(sessionId);
    return null;
  }

  // Touch session activity
  session.lastActivityAt = now;
  try {
    const redis = getRedisClient();
    const remainingAbsoluteSeconds = Math.max(1, Math.floor((session.absoluteExpiresAt - now) / 1000));
    const ttl = Math.min(IDLE_TIMEOUT_SECONDS, remainingAbsoluteSeconds);
    await redis.set(`tb:session:${sessionId}`, JSON.stringify(session), "EX", ttl);
  } catch {
    fallbackMemoryStore.set(sessionId, session);
  }

  return session;
}

/**
 * Saves or updates a session in Redis.
 * Rotates session ID if oldSessionId is provided to prevent session fixation.
 */
export async function saveSession(
  session: ServerSession,
  oldSessionId?: string
): Promise<void> {
  const now = Date.now();
  session.lastActivityAt = now;

  // Invalidate old session on rotation
  if (oldSessionId && oldSessionId !== session.sessionId) {
    try {
      const redis = getRedisClient();
      await redis.del(`tb:session:${oldSessionId}`);
    } catch {
      fallbackMemoryStore.delete(oldSessionId);
    }
  }

  // Save to Redis
  const remainingAbsoluteSeconds = Math.max(1, Math.floor((session.absoluteExpiresAt - now) / 1000));
  const ttl = Math.min(IDLE_TIMEOUT_SECONDS, remainingAbsoluteSeconds);

  try {
    const redis = getRedisClient();
    await redis.set(`tb:session:${session.sessionId}`, JSON.stringify(session), "EX", ttl);
    // Track user sessions for revocation
    await redis.sadd(`tb:user_sessions:${session.user.id}`, session.sessionId);
    // Index refresh token for reuse detection
    if (session.refreshToken) {
      await redis.set(`tb:rt:${session.refreshToken}`, session.sessionId, "EX", ttl);
    }
  } catch {
    fallbackMemoryStore.set(session.sessionId, session);
  }

  // Set HTTP cookie
  const cookieStore = await cookies();

  cookieStore.set(PRIMARY_COOKIE_NAME, session.sessionId, {
    httpOnly: true,
    secure: isSecure,
    sameSite: "lax",
    path: "/",
    maxAge: ABSOLUTE_TIMEOUT_SECONDS,
  });

  const encPayload = encryptSessionData(session);
  if (encPayload) {
    cookieStore.set(ENC_COOKIE_NAME, encPayload, {
      httpOnly: true,
      secure: isSecure,
      sameSite: "lax",
      path: "/",
      maxAge: ABSOLUTE_TIMEOUT_SECONDS,
    });
  }

  // Also set legacy cookie for compatibility in dev/test when not in secure mode
  if (!isSecure) {
    cookieStore.set(LEGACY_COOKIE_NAME, session.sessionId, {
      httpOnly: true,
      secure: false,
      sameSite: "lax",
      path: "/",
      maxAge: ABSOLUTE_TIMEOUT_SECONDS,
    });
  }
}

let refreshInFlight: Promise<ServerSession | null> | null = null;

/**
 * Rotates ThinkBuddy tokens via the backend refresh endpoint and persists the
 * updated session (same BFF session id/cookie). Concurrent callers share one
 * in-flight refresh so the rotating refresh token is presented only once
 * (presenting a rotated token twice triggers reuse-detection revocation).
 */
export async function refreshThinkBuddySession(
  session: ServerSession
): Promise<ServerSession | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${BACKEND_GATEWAY_URL}/v1/auth/refresh`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Client-Platform": "web",
          "X-Client-Form-Factor": "desktop",
          "X-App-Version": "1.0.0",
          "X-Device-Id": session.deviceId,
          "Accept-Language": "bn",
          "ngrok-skip-browser-warning": "1",
        },
        body: JSON.stringify({ refresh_token: session.refreshToken }),
      });
      if (!res.ok) return null;
      const data = await readBackendJson(res);
      if (!data.access_token || !data.refresh_token) return null;
      const updated: ServerSession = {
        ...session,
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        user: {
          ...session.user,
          // Propagate role changes (e.g. allowlist promotion to admin) so the
          // BFF session snapshot does not keep a stale student role forever.
          role: data.user?.role || session.user.role,
          name: data.user?.display_name ?? session.user.name,
          onboarding_completed:
            data.user?.onboarding_completed ?? session.user.onboarding_completed,
          class_level: data.user?.class_level ?? session.user.class_level,
          medium: data.user?.medium ?? session.user.medium,
        },
      };
      await saveSession(updated);
      return updated;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

/**
 * Destroys a session on logout or revocation.
 */
export async function destroySession(explicitSessionId?: string): Promise<void> {
  const cookieInfo = await getSessionIdFromCookies();
  const sessionId = explicitSessionId || cookieInfo?.value;

  if (sessionId) {
    try {
      const redis = getRedisClient();
      const data = await redis.get(`tb:session:${sessionId}`);
      if (data) {
        const sess = JSON.parse(data) as ServerSession;
        await redis.srem(`tb:user_sessions:${sess.user.id}`, sessionId);
        if (sess.refreshToken) {
          await redis.del(`tb:rt:${sess.refreshToken}`);
        }
      }
      await redis.del(`tb:session:${sessionId}`);
    } catch {
      fallbackMemoryStore.delete(sessionId);
    }
  }

  const cookieStore = await cookies();
  cookieStore.delete("__Host-tb_session");
  cookieStore.delete("tb_session");
  cookieStore.delete("tb_bff_session");
  cookieStore.delete(ENC_COOKIE_NAME);
}

/**
 * Token-reuse detection:
 * If an old/compromised refresh token is presented, revoke all active sessions for that user.
 */
export async function handleTokenReuseDetection(userId: string): Promise<void> {
  console.warn(`[Security Alert] Refresh token reuse detected for user ${userId}. Revoking all sessions.`);
  try {
    const redis = getRedisClient();
    const sessionIds = await redis.smembers(`tb:user_sessions:${userId}`);
    if (sessionIds.length > 0) {
      const keys = sessionIds.map((id) => `tb:session:${id}`);
      await redis.del(...keys);
      await redis.del(`tb:user_sessions:${userId}`);
    }
  } catch {
    for (const [id, s] of fallbackMemoryStore.entries()) {
      if (s.user.id === userId) {
        fallbackMemoryStore.delete(id);
      }
    }
  }
  const cookieStore = await cookies();
  cookieStore.delete("__Host-tb_session");
  cookieStore.delete("tb_session");
  cookieStore.delete("tb_bff_session");
  cookieStore.delete(ENC_COOKIE_NAME);
}
