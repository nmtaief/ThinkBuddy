import { NextRequest, NextResponse } from "next/server";
import { BACKEND_GATEWAY_URL, getSession } from "@/lib/session";
import { readBackendText } from "@/lib/backend-response";

function hasPathTraversal(pathSegments: string[]): boolean {
  for (const seg of pathSegments) {
    const decoded = decodeURIComponent(seg);
    if (
      decoded.includes("..") ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      decoded.includes("\0")
    ) {
      return true;
    }
  }
  return false;
}

async function handleAdminProxy(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path } = await params;

  // 1. Enforce admin role authentication. Only a real admin BFF session may
  // use this proxy — never mint tokens or accept arbitrary Bearer headers.
  const session = await getSession();
  if (!session || session.user?.role !== "admin") {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED_ADMIN", message: "Administrative privileges required." } },
      { status: 403 }
    );
  }

  if (hasPathTraversal(path)) {
    return NextResponse.json(
      { error: { code: "PATH_TRAVERSAL_DETECTED", message: "Invalid path sequence" } },
      { status: 400 }
    );
  }

  const subPath = path.join("/");
  // Permit ai-tutor, analytics, and administrative endpoints through this proxy
  const allowedPrefixes = ["ai-tutor", "analytics", "content", "users", "privacy"];
  const isAllowed = allowedPrefixes.some((p) => subPath.startsWith(p));
  if (!isAllowed) {
    return NextResponse.json(
      { error: { code: "FORBIDDEN_PATH", message: "Path is not an allowed admin route" } },
      { status: 403 }
    );
  }

  const targetUrl = `${BACKEND_GATEWAY_URL}/v1/admin/${subPath}`;
  const effectiveAuthHeader = `Bearer ${session.accessToken}`;

  const forwardHeaders: HeadersInit = {
    "X-Client-Platform": req.headers.get("x-client-platform") || "web",
    "X-Client-Form-Factor": "desktop",
    "X-App-Version": "1.0.0",
    "X-Device-Id": "dev-admin-web",
    "Accept-Language": req.headers.get("accept-language") || "bn",
    Authorization: effectiveAuthHeader,
  };

  let body: BodyInit | undefined = undefined;
  if (req.method !== "GET" && req.method !== "HEAD") {
    forwardHeaders["Content-Type"] = "application/json";
    body = await req.text();
  }

  try {
    const backendRes = await fetch(targetUrl, {
      method: req.method,
      headers: forwardHeaders,
      body,
    });

    const responseText = await readBackendText(backendRes);
    const contentType = backendRes.headers.get("content-type") || "application/json";

    return new NextResponse(responseText, {
      status: backendRes.status,
      headers: {
        "Content-Type": contentType,
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: { code: "GATEWAY_ERROR", message: "Failed to forward request to gateway: " + msg } },
      { status: 502 }
    );
  }
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return handleAdminProxy(req, ctx);
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return handleAdminProxy(req, ctx);
}

export async function PUT(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return handleAdminProxy(req, ctx);
}

