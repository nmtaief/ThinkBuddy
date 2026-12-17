import crypto from "crypto";
import { cookies } from "next/headers";
import { SessionUser } from "./types";
import { setSessionValue, getSessionValue, deleteSessionValue } from "./redis";

export const BACKEND_GATEWAY_URL =
  process.env.BACKEND_GATEWAY_URL || "http://127.0.0.1:8000";
export const SESSION_COOKIE_NAME = "tb_session";
export const CSRF_COOKIE_NAME = "tb_csrf";
export const CSRF_HEADER_NAME = "x-csrf-token";
export const IDLE_TIMEOUT_SECONDS = 30 * 60;
export const ABSOLUTE_TIMEOUT_SECONDS = 7 * 24 * 60 * 60;

export interface StoredSession {
  sessionId: string;
  user: SessionUser;
  accessToken: string;
  refreshToken: string;
  deviceId: string;
  csrfToken: string;
  previousRefreshTokens?: string[];
  createdAt: number;
  lastActiveAt?: number;
  lastActivityAt?: number;
  absoluteExpiresAt?: number;
  isActive?: boolean;
}

function getSecret(): string {
  return (
    process.env.SESSION_SECRET ||
    process.env.INTERNAL_SERVICE_SECRET ||
    "dev_web_session_secret_change_in_production_32b"
  );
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
}

export async function getSession(): Promise<StoredSession | null> {
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (!raw) return null;
    const sid = verifySignedSessionId(raw);
    if (!sid) return null;
    const jsonStr = await getSessionValue(`sess:${sid}`);
    if (!jsonStr) return null;
    const session = JSON.parse(jsonStr) as StoredSession;
    const now = Date.now();
    const lastActive = session.lastActiveAt ?? session.lastActivityAt ?? session.createdAt;
    if (
      now - lastActive > IDLE_TIMEOUT_SECONDS * 1000 ||
      now - session.createdAt > ABSOLUTE_TIMEOUT_SECONDS * 1000
    ) {
      await deleteSessionValue(`sess:${sid}`);
      return null;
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
  cookieStore.delete(CSRF_COOKIE_NAME);
}
