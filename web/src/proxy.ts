import { NextResponse, NextRequest } from "next/server";

function neonAuthOrigin(): string {
  try {
    return new URL(process.env.NEON_AUTH_BASE_URL || "").origin;
  } catch {
    return "https://*.neon.tech";
  }
}

export function proxy(request: NextRequest) {
  const response = NextResponse.next();
  const neonOrigin = neonAuthOrigin();

  // Strict Content Security Policy (P08 Deliverables 11 & 12)
  // Next.js App Router relies on inline scripts for React SSR hydration.
  // Neon Auth popup/iframe flow needs the Neon Auth origin (and Google's
  // accounts origin for the OAuth step inside the popup/iframe).
  const scriptSrc = "'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com";

  const connectSrc = `'self' http://127.0.0.1:* http://localhost:* ${neonOrigin}`;

  const frameSrc = `'self' ${neonOrigin} https://accounts.google.com`;

  const cspHeader = `
    default-src 'self';
    script-src ${scriptSrc};
    style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;
    font-src 'self' https://fonts.gstatic.com data:;
    img-src 'self' data: blob: https:;
    connect-src ${connectSrc};
    frame-src ${frameSrc};
    frame-ancestors 'none';
    form-action 'self';
    base-uri 'self';
    object-src 'none';
  `
    .replace(/\s{2,}/g, " ")
    .trim();

  response.headers.set("Content-Security-Policy", cspHeader);
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set(
    "Permissions-Policy",
    "camera=(self), microphone=(self), geolocation=(), payment=()"
  );

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for static files:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     */
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
