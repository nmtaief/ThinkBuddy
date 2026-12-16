import { NextRequest, NextResponse } from "next/server";
import {
  getSession,
  refreshThinkBuddySession,
  BACKEND_GATEWAY_URL,
  CSRF_HEADER_NAME,
} from "@/lib/session";
import { readBackendText } from "@/lib/backend-response";
import { ADMIN_PANEL_COOKIE, verifyAdminPanelCookie } from "@/lib/admin-pin";

// Allow data calls to wait through Render free-tier core cold starts.
export const maxDuration = 60;

export interface EndpointRule {
  name: string;
  pattern: RegExp;
  methods: string[];
}

// Permitted upstream endpoint patterns strictly anchored with explicit methods allowed
export const ALLOWED_ENDPOINT_RULES: EndpointRule[] = [
  { name: "client_config", pattern: /^client\/config$/, methods: ["GET"] },
  { name: "quiz_attempts", pattern: /^quizzes\/[^/]+\/attempts$/, methods: ["POST"] },
  { name: "attempt_answer", pattern: /^attempts\/[^/]+\/items\/[^/]+\/answer$/, methods: ["POST"] },
  { name: "attempt_submit", pattern: /^attempts\/[^/]+\/submit$/, methods: ["POST"] },
  { name: "attempt_review", pattern: /^attempts\/[^/]+\/review$/, methods: ["GET"] },
  { name: "student_today", pattern: /^students\/[^/]+\/today$/, methods: ["GET"] },
  { name: "student_profile", pattern: /^students\/[^/]+$/, methods: ["GET"] },
  { name: "task_detail", pattern: /^tasks\/[^/]+$/, methods: ["PATCH"] },
  { name: "student_plan", pattern: /^students\/[^/]+\/plan$/, methods: ["GET"] },
  { name: "study_settings", pattern: /^students\/[^/]+\/study-settings$/, methods: ["GET", "PUT"] },
  { name: "student_study_settings_change_requests", pattern: /^students\/[^/]+\/study-settings\/change-requests$/, methods: ["POST"] },
  { name: "student_ai_suggestions", pattern: /^students\/[^/]+\/ai-suggestions$/, methods: ["GET"] },
  { name: "ai_suggestion_approve", pattern: /^students\/[^/]+\/ai-suggestions\/[^/]+\/approve$/, methods: ["POST"] },
  { name: "ai_suggestion_reject", pattern: /^students\/[^/]+\/ai-suggestions\/[^/]+\/reject$/, methods: ["POST"] },
  { name: "ai_adjustment_undo", pattern: /^students\/[^/]+\/ai-adjustments\/[^/]+\/undo$/, methods: ["POST"] },
  { name: "parent_change_request_approve", pattern: /^parents\/me\/students\/[^/]+\/change-requests\/[^/]+\/approve$/, methods: ["POST"] },
  { name: "parent_change_request_decline", pattern: /^parents\/me\/students\/[^/]+\/change-requests\/[^/]+\/decline$/, methods: ["POST"] },
  { name: "parent_students", pattern: /^parents\/me\/students$/, methods: ["GET"] },
  { name: "notification_preferences", pattern: /^notifications\/preferences$/, methods: ["GET", "PUT"] },
  { name: "notifications", pattern: /^notifications$/, methods: ["GET"] },
  { name: "families", pattern: /^families$/, methods: ["POST"] },
  { name: "family_students", pattern: /^families\/[^/]+\/students$/, methods: ["POST"] },
  { name: "link_redeem", pattern: /^links\/redeem$/, methods: ["POST"] },
  { name: "link_revoke", pattern: /^links\/[^/]+\/revoke$/, methods: ["POST"] },
  { name: "curriculum_subjects", pattern: /^curriculum\/subjects$/, methods: ["GET"] },
  { name: "planner_allocation", pattern: /^planner\/calculate-allocation$/, methods: ["POST"] },
  { name: "planner_ai_review", pattern: /^planner\/ai-review-and-plan$/, methods: ["POST"] },
  { name: "student_onboarding", pattern: /^students\/onboarding$/, methods: ["POST"] },
];

export function matchEndpointRule(
  endpoint: string,
  method?: string
): EndpointRule | undefined {
  const byPattern = ALLOWED_ENDPOINT_RULES.filter((rule) => rule.pattern.test(endpoint));
  if (!method) return byPattern[0];
  // Prefer a pattern that also allows this method (e.g. POST students/onboarding
  // must win over the GET students/{id} profile pattern).
  return (
    byPattern.find((rule) => rule.methods.includes(method.toUpperCase())) ?? byPattern[0]
  );
}

// Admin-only endpoints (session role must be "admin"); handled separately from
// the public allow-list above so admin paths stay blocked for everyone else.
export const ADMIN_ENDPOINT_RULES: EndpointRule[] = [
  { name: "admin_ai_tutor_config", pattern: /^admin\/ai-tutor\/config$/, methods: ["GET", "PUT"] },
  { name: "admin_ai_tutor_test_llm", pattern: /^admin\/ai-tutor\/test-llm$/, methods: ["POST"] },
  { name: "admin_ai_tutor_test_rag", pattern: /^admin\/ai-tutor\/test-rag$/, methods: ["POST"] },
  { name: "admin_ai_tutor_stats", pattern: /^admin\/ai-tutor\/stats$/, methods: ["GET"] },
  { name: "admin_analytics_overview", pattern: /^admin\/analytics\/overview$/, methods: ["GET"] },
  { name: "admin_analytics_weakness", pattern: /^admin\/analytics\/weakness-strength$/, methods: ["GET"] },
  { name: "admin_analytics_students", pattern: /^admin\/analytics\/students$/, methods: ["GET"] },
  { name: "admin_analytics_student_detail", pattern: /^admin\/analytics\/students\/[^/]+$/, methods: ["GET"] },
  { name: "admin_analytics_usage", pattern: /^admin\/analytics\/usage$/, methods: ["GET"] },
  { name: "admin_analytics_signals", pattern: /^admin\/analytics\/signals$/, methods: ["GET"] },
  { name: "admin_analytics_recompute", pattern: /^admin\/analytics\/recompute$/, methods: ["POST"] },
  { name: "admin_policies", pattern: /^admin\/policies$/, methods: ["GET"] },
  { name: "admin_ai_planner_status", pattern: /^admin\/ai-planner\/status$/, methods: ["GET"] },
  { name: "admin_ai_planner_config", pattern: /^admin\/ai-planner\/config$/, methods: ["PUT"] },
  { name: "admin_ai_planner_reset", pattern: /^admin\/ai-planner\/circuit-breaker\/reset$/, methods: ["POST"] },
  { name: "admin_ai_planner_shadow", pattern: /^admin\/ai-planner\/shadow-metrics$/, methods: ["GET"] },
  { name: "admin_drive_status", pattern: /^admin\/drive\/status$/, methods: ["GET"] },
  { name: "admin_drive_connect", pattern: /^admin\/drive\/connect$/, methods: ["GET"] },
  { name: "admin_drive_export", pattern: /^admin\/drive\/export$/, methods: ["POST"] },
  { name: "admin_drive_disconnect", pattern: /^admin\/drive$/, methods: ["DELETE"] },
  { name: "admin_users", pattern: /^admin\/users$/, methods: ["GET"] },
  { name: "admin_user_detail", pattern: /^admin\/users\/[^/]+$/, methods: ["GET"] },
  { name: "admin_user_activity", pattern: /^admin\/users\/[^/]+\/activity$/, methods: ["GET"] },
  { name: "admin_issues", pattern: /^admin\/issues$/, methods: ["GET"] },
  { name: "admin_rag_import", pattern: /^admin\/rag\/import$/, methods: ["POST"] },
  { name: "admin_weekly_review", pattern: /^admin\/planner\/weekly-review$/, methods: ["POST"] },
];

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

function validateOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  if (!origin || !host) return true;
  try {
    const originHost = new URL(origin).host;
    return originHost === host;
  } catch {
    return false;
  }
}

async function handleProxy(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;

  // 1. Path traversal rejection
  if (hasPathTraversal(path)) {
    return NextResponse.json(
      { error: { code: "PATH_TRAVERSAL_DETECTED", message: "Invalid path sequence" } },
      { status: 400 }
    );
  }

  const endpoint = path.join("/");

  // 2. Explicitly block internal paths; admin paths require an admin session
  //    and must match the narrow admin allow-list.
  let session = await getSession();
  const lowerEndpoint = endpoint.toLowerCase();
  let adminRule: EndpointRule | undefined;
  if (
    lowerEndpoint.startsWith("internal") ||
    lowerEndpoint.includes("/internal")
  ) {
    return NextResponse.json(
      { error: { code: "FORBIDDEN_PATH", message: "Access to internal routes is forbidden" } },
      { status: 403 }
    );
  }
  if (
    lowerEndpoint.startsWith("admin") ||
    lowerEndpoint.includes("/admin") ||
    lowerEndpoint.startsWith("v1/admin")
  ) {
    adminRule = ADMIN_ENDPOINT_RULES.find((r) => r.pattern.test(endpoint));
    if (!adminRule) {
      return NextResponse.json(
        { error: { code: "FORBIDDEN_PATH", message: "Admin access required" } },
        { status: 403 }
      );
    }
    // Code-only panel access: a valid signed PIN cookie also authorizes
    // admin endpoints (Core maps the forwarded PIN to the bootstrap admin).
    const pinAuthorized = verifyAdminPanelCookie(req.cookies.get(ADMIN_PANEL_COOKIE)?.value);
    if (!pinAuthorized && session && session.user?.role !== "admin") {
      // Self-heal stale snapshots: one refresh rotation picks up a promoted
      // role (allowlist bootstrap) before we reject the admin request.
      const refreshed = await refreshThinkBuddySession(session).catch(() => null);
      if (refreshed) session = refreshed;
    }
    if (session?.user?.role !== "admin" && !pinAuthorized) {
      return NextResponse.json(
        { error: { code: "FORBIDDEN_PATH", message: "Admin access required" } },
        { status: 403 }
      );
    }
  }

  // 3. Anchored allow-list check and method check
  const rule = adminRule ?? matchEndpointRule(endpoint, req.method);
  if (!rule) {
    return NextResponse.json(
      { error: { code: "ENDPOINT_NOT_ALLOWED", message: `Endpoint '${endpoint}' is not permitted` } },
      { status: 403 }
    );
  }

  if (!rule.methods.includes(req.method.toUpperCase())) {
    return NextResponse.json(
      {
        error: {
          code: "METHOD_NOT_ALLOWED",
          message: `Method ${req.method} is not permitted for endpoint '${endpoint}'. Allowed: ${rule.methods.join(", ")}`,
        },
      },
      { status: 405 }
    );
  }

  // 4. Block assessed quizzes at BFF layer per Rule 4, 05_SECURE_QUIZ.md, and P08 requirements
  if (endpoint.includes("attempts") && req.method === "POST") {
    try {
      const cloned = req.clone();
      const body = await cloned.json();
      if (body.mode === "assessed") {
        return NextResponse.json(
          {
            error: {
              code: "WEB_PLATFORM_PRACTICE_ONLY",
              message: "Assessed quizzes are only available in the ThinkBuddy Android app.",
            },
          },
          { status: 403 }
        );
      }
    } catch {
      // Body may not be JSON
    }
  }

  // 5. Origin check and CSRF validation for mutating methods
  // CSRF delivery pattern: Ephemeral csrfToken delivered in auth response body,
  // bound to server session in Redis, validated on every mutating request via x-csrf-token header.
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    if (!validateOrigin(req)) {
      return NextResponse.json(
        { error: { code: "ORIGIN_MISMATCH", message: "Cross-origin request rejected" } },
        { status: 403 }
      );
    }

    if (session) {
      const csrfHeader = req.headers.get(CSRF_HEADER_NAME);
      if (!csrfHeader || csrfHeader !== session.csrfToken) {
        return NextResponse.json(
          { error: { code: "CSRF_ERROR", message: "Invalid or missing CSRF token" } },
          { status: 403 }
        );
      }
    }
  }

  // 6. Real Client IP Extraction and Header Propagation (parsed from the right)
  const rawXff = req.headers.get("x-forwarded-for");
  const rawRealIp = req.headers.get("x-real-ip");
  const xffHops = rawXff ? rawXff.split(",").map((s) => s.trim()).filter(Boolean) : [];
  const clientIp = xffHops.length > 0
    ? xffHops[xffHops.length - 1]
    : (rawRealIp || "127.0.0.1");

  // Overwrite client platform headers strictly from server
  const clientFormFactorHeader = req.headers.get("x-client-form-factor");
  let formFactor = "desktop";
  if (clientFormFactorHeader === "phone" || clientFormFactorHeader === "compact") {
    formFactor = "phone";
  } else if (clientFormFactorHeader === "tablet" || clientFormFactorHeader === "medium") {
    formFactor = "tablet";
  } else if (clientFormFactorHeader === "desktop" || clientFormFactorHeader === "expanded") {
    formFactor = "desktop";
  }

  const acceptLang = req.headers.get("accept-language")?.includes("en") ? "en" : "bn";

  const headers: Record<string, string> = {
    "X-Client-Platform": "web",
    "X-Client-Form-Factor": formFactor,
    "X-App-Version": "1.0.0",
    "X-Device-Id": session?.deviceId || "web_anon",
    "Accept-Language": acceptLang,
    "X-Real-IP": clientIp,
    "X-Forwarded-For": rawXff ? `${rawXff}, 127.0.0.1` : clientIp,
    "ngrok-skip-browser-warning": "1",
  };

  if (session?.accessToken) {
    headers["Authorization"] = `Bearer ${session.accessToken}`;
  }

  // For PIN-authorized admin calls, forward the server-side panel PIN so
  // Core can authorize without an admin-role user token.
  const isAdminEndpoint =
    lowerEndpoint.startsWith("admin") ||
    lowerEndpoint.includes("/admin") ||
    lowerEndpoint.startsWith("v1/admin");
  if (
    isAdminEndpoint &&
    verifyAdminPanelCookie(req.cookies.get(ADMIN_PANEL_COOKIE)?.value) &&
    process.env.ADMIN_PANEL_PIN
  ) {
    headers["X-Admin-Panel-Pin"] = process.env.ADMIN_PANEL_PIN;
  }

  const contentType = req.headers.get("content-type");
  if (contentType) {
    headers["Content-Type"] = contentType;
  }

  // 7. Fixed upstream
  const targetUrl = new URL(`${BACKEND_GATEWAY_URL}/v1/${endpoint}`);
  req.nextUrl.searchParams.forEach((val, key) => {
    targetUrl.searchParams.append(key, val);
  });

  // Built-in fallback for curriculum subjects
  if (endpoint === "curriculum/subjects") {
    const classLevel = parseInt(req.nextUrl.searchParams.get("class_level") || "8", 10);
    const group = req.nextUrl.searchParams.get("group") || "general";
    try {
      const backendRes = await fetch(targetUrl.toString(), { method: req.method, headers });
      if (backendRes.ok) {
        const data = await readBackendText(backendRes);
        return new NextResponse(data, {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    } catch {}
    const { getSubjectsForClassAndGroup } = await import("@/lib/curriculum-data");
    const subjects = getSubjectsForClassAndGroup(classLevel, group);
    return NextResponse.json(subjects, { status: 200 });
  }

  try {
    const bodyText = ["POST", "PUT", "PATCH"].includes(req.method)
      ? await req.text()
      : undefined;

    const doFetch = (bearerToken?: string) => {
      const h = { ...headers };
      if (bearerToken) {
        h["Authorization"] = `Bearer ${bearerToken}`;
      } else {
        delete h["Authorization"];
      }
      const fetchOptions: RequestInit = { method: req.method, headers: h };
      if (bodyText !== undefined) {
        fetchOptions.body = bodyText;
      }
      return fetch(targetUrl.toString(), fetchOptions);
    };

    let backendRes = await doFetch(session?.accessToken);
    // ThinkBuddy access tokens expire after 15 minutes; refresh once and retry.
    if (backendRes.status === 401 && session?.refreshToken) {
      const refreshed = await refreshThinkBuddySession(session);
      if (refreshed) {
        backendRes = await doFetch(refreshed.accessToken);
      }
    }
    const data = await readBackendText(backendRes);

    return new NextResponse(data, {
      status: backendRes.status,
      headers: {
        "Content-Type": backendRes.headers.get("content-type") || "application/json",
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Gateway connection error";
    return NextResponse.json(
      { error: { code: "GATEWAY_UNAVAILABLE", message } },
      { status: 503 }
    );
  }
}

export const GET = handleProxy;
export const POST = handleProxy;
export const PUT = handleProxy;
export const PATCH = handleProxy;
export const DELETE = handleProxy;
