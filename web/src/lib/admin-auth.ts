import crypto from "crypto";
import { cookies } from "next/headers";

export const ADMIN_COOKIE_NAME = "tb_admin";
const MAX_AGE = 8 * 60 * 60;

function secret(): string {
  return process.env.ADMIN_PANEL_PIN || "";
}
function signingKey(): string {
  // Sign admin cookies with the session secret, never the PIN itself:
  // a leaked cookie must not let an attacker brute-force the PIN offline.
  const key = process.env.SESSION_SECRET || "";
  if (key.length >= 32) return key;
  if (process.env.NODE_ENV === "production") return "";
  return "dev-only-admin-signing-key-not-for-production";
}
function sign(payload: string): string {
  return crypto.createHmac("sha256", signingKey()).update(payload).digest("base64url");
}
export function pinConfigured(): boolean { return secret().length >= 6 && signingKey().length >= 32; }
export function verifyPin(pin: string): boolean {
  const expected = secret();
  if (!expected || !pin) return false;
  const a = Buffer.from(pin); const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export function makeAdminCookie(): string {
  const payload = Buffer.from(JSON.stringify({ role: "admin", exp: Math.floor(Date.now()/1000) + MAX_AGE })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}
export async function isAdminCookieValid(): Promise<boolean> {
  if (!pinConfigured()) return false;
  const val = (await cookies()).get(ADMIN_COOKIE_NAME)?.value;
  if (!val) return false;
  const [payload, sig] = val.split(".");
  if (!payload || !sig) return false;
  const expected = sign(payload);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
  try { return JSON.parse(Buffer.from(payload, "base64url").toString()).exp > Date.now()/1000; } catch { return false; }
}
export const ADMIN_COOKIE_OPTIONS = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge: MAX_AGE };
