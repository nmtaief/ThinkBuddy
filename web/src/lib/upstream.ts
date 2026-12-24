import { NextResponse } from "next/server";

/**
 * Tunnel-safety helpers for BFF -> gateway calls.
 * When the gateway sits behind an ngrok free tunnel, an offline/interstitial
 * upstream can answer with HTML (browser-warning page or ngrok 502 page)
 * instead of JSON. These helpers detect that and convert it to a clean
 * JSON error with a Bangla "server is waking up / offline, retry" message.
 */
export const GATEWAY_WAKEUP_MESSAGE_BN =
  "সার্ভার চালু হচ্ছে বা সাময়িকভাবে বন্ধ আছে। অনুগ্রহ করে কয়েক সেকেন্ড পর আবার চেষ্টা করুন।";

export function isJsonResponse(res: Response): boolean {
  const ct = res.headers.get("content-type") || "";
  return ct.includes("application/json");
}

export function gatewayUnavailableResponse(status = 502): NextResponse {
  return NextResponse.json(
    {
      error: {
        code: "GATEWAY_UNAVAILABLE",
        message: GATEWAY_WAKEUP_MESSAGE_BN,
      },
      retryable: true,
    },
    { status: status === 503 ? 503 : 502 }
  );
}

/**
 * Reads an upstream response once and returns a JSON NextResponse:
 * - JSON body (any status) is passed through unchanged.
 * - Empty body on success becomes {}.
 * - Non-JSON body (HTML interstitial / offline page) becomes a 502/503
 *   GATEWAY_UNAVAILABLE JSON error.
 */
export async function normalizeUpstreamResponse(res: Response): Promise<NextResponse> {
  // Conditional-request validators must survive the proxy, otherwise the
  // browser can never revalidate (e.g. study-notes meta, ~170KB) and
  // every open is a full re-download.
  const cacheHeaders: Record<string, string> = {};
  const etag = res.headers.get("etag");
  const cacheControl = res.headers.get("cache-control");
  if (etag) cacheHeaders["ETag"] = etag;
  if (cacheControl) cacheHeaders["Cache-Control"] = cacheControl;

  if (res.status === 304) {
    return new NextResponse(null, { status: 304, headers: cacheHeaders });
  }

  const text = await res.text().catch(() => "");

  if (!text.trim()) {
    return res.ok
      ? NextResponse.json({}, { status: res.status })
      : gatewayUnavailableResponse(res.status === 503 ? 503 : 502);
  }

  let isJson = isJsonResponse(res);
  if (!isJson) {
    try {
      JSON.parse(text);
      isJson = true;
    } catch {
      isJson = false;
    }
  }

  if (!isJson) {
    return gatewayUnavailableResponse(res.status === 503 ? 503 : 502);
  }

  return new NextResponse(text, {
    status: res.status,
    headers: { "Content-Type": "application/json", ...cacheHeaders },
  });
}
