import crypto from "crypto";

/**
 * Server-side admin panel PIN.
 *
 * The PIN itself lives only in server env (ADMIN_PANEL_PIN on Vercel + Render
 * core) — never in NEXT_PUBLIC_* client code. A correct PIN is exchanged for
 * this short-lived signed httpOnly cookie; the BFF proxy accepts it as panel
 * authorization and forwards the PIN header to Core, which maps it to the
 * bootstrap admin account.
 */
export const ADMIN_PANEL_COOKIE = "tb_admin_panel";
const TTL_MS = 12 * 60 * 60 * 1000;

function signingSecret(): string {
  return process.env.NEON_AUTH_COOKIE_SECRET || process.env.JWT_SECRET_KEY || "";
}

export function createAdminPanelCookieValue(): string | null {
  const key = signingSecret();
  if (!key) return null;
  const exp = String(Date.now() + TTL_MS);
  const sig = crypto.createHmac("sha256", key).update(`admin-panel-v1:${exp}`).digest("base64url");
  return `${exp}.${sig}`;
}

export function verifyAdminPanelCookie(value: string | undefined | null): boolean {
  const key = signingSecret();
  if (!key || !value) return false;
  const [expStr, sig] = value.split(".");
  if (!expStr || !sig) return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const expected = crypto
    .createHmac("sha256", key)
    .update(`admin-panel-v1:${expStr}`)
    .digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function isValidAdminPanelPin(candidate: string): boolean {
  const expected = process.env.ADMIN_PANEL_PIN || "";
  if (!expected || !candidate) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
