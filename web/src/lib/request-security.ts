import { NextRequest } from "next/server";

// Pen-test fixes: never trust X-Forwarded-Host / first X-Forwarded-For hop,
// both are client-spoofable. Vercel appends the real client IP as the LAST
// XFF hop, and the real host is one of our known production aliases.
const ALLOWED_HOSTS = new Set([
  "thinkbuddy-web.vercel.app",
  "thinkbuddy-web-nmtaief.vercel.app",
  "thinkbuddy-bd.vercel.app",
  "thinkbuddy-live.vercel.app",
  "thinkbuddy-study.vercel.app",
  "thinkbuddy-web-git-main-nmtaief.vercel.app",
]);

function hostAllowed(host: string | null): boolean {
  if (!host) return false;
  const h = host.toLowerCase();
  if (ALLOWED_HOSTS.has(h)) return true;
  // Local development only.
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(h);
}

export function validateOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // non-browser client; auth/rate limits still apply
  try {
    return hostAllowed(new URL(origin).host);
  } catch {
    return false;
  }
}

export function clientIp(req: NextRequest): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const hops = xff.split(",").map((s) => s.trim()).filter(Boolean);
    if (hops.length > 0) return hops[hops.length - 1];
  }
  return req.headers.get("x-real-ip") || "unknown";
}
