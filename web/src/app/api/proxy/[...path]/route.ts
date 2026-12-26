import { NextRequest, NextResponse } from "next/server";
import { getSession, refreshSessionTokens, BACKEND_GATEWAY_URL, CSRF_HEADER_NAME } from "@/lib/session";
import { normalizeUpstreamResponse, gatewayUnavailableResponse, isJsonResponse } from "@/lib/upstream";

export const maxDuration = 60;

export interface EndpointRule {
  name: string;
  pattern: RegExp;
  methods: string[];
}

// Permitted upstream endpoint patterns strictly anchored with explicit methods allowed
export const ALLOWED_ENDPOINT_RULES: EndpointRule[] = [
  { name: "client_config", pattern: /^client\/config$/, methods: ["GET"] },
  // Forgot-password: the login form calls these while signed out.
  // They were missing, so the link always got 403 ENDPOINT_NOT_ALLOWED
  // and never reached the backend (live 2026-12-25).
  { name: "password_reset_request", pattern: /^auth\/password\/reset-request$/, methods: ["POST"] },
  { name: "password_reset_confirm", pattern: /^auth\/password\/reset-confirm$/, methods: ["POST"] },
  { name: "quiz_attempts", pattern: /^quizzes\/[^/]+\/attempts$/, methods: ["POST"] },
  { name: "student_quizzes", pattern: /^students\/[^/]+\/quizzes$/, methods: ["POST"] },
  { name: "attempt_answer", pattern: /^attempts\/[^/]+\/items\/[^/]+\/answer$/, methods: ["POST"] },
  { name: "attempt_submit", pattern: /^attempts\/[^/]+\/submit$/, methods: ["POST"] },
  { name: "attempt_review", pattern: /^attempts\/[^/]+\/review$/, methods: ["GET"] },
  { name: "written_questions", pattern: /^written-questions$/, methods: ["GET"] },
  { name: "topic_questions", pattern: /^topic-questions$/, methods: ["GET"] },
  { name: "hsc_meta", pattern: /^hsc\/meta$/, methods: ["GET"] },
  { name: "hsc_notes", pattern: /^hsc\/notes$/, methods: ["GET"] },
  { name: "hsc_note_detail", pattern: /^hsc\/notes\/[^/]+$/, methods: ["GET"] },
  { name: "hsc_questions", pattern: /^hsc\/questions$/, methods: ["GET"] },
  { name: "student_today", pattern: /^students\/[^/]+\/today$/, methods: ["GET"] },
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
  { name: "parent_dashboard", pattern: /^parents\/me\/dashboard$/, methods: ["GET"] },
  { name: "notification_preferences", pattern: /^notifications\/preferences$/, methods: ["GET", "PUT"] },
  { name: "notifications", pattern: /^notifications$/, methods: ["GET"] },
  { name: "families", pattern: /^families$/, methods: ["POST"] },
  { name: "family_students", pattern: /^families\/[^/]+\/students$/, methods: ["POST"] },
  { name: "link_redeem", pattern: /^links\/redeem$/, methods: ["POST"] },
  { name: "link_revoke", pattern: /^links\/[^/]+\/revoke$/, methods: ["POST"] },
  { name: "curriculum_subjects", pattern: /^curriculum\/subjects$/, methods: ["GET"] },
  { name: "planner_allocation", pattern: /^planner\/calculate-allocation$/, methods: ["POST"] },
  { name: "planner_ai_review", pattern: /^planner\/ai-review-and-plan$/, methods: ["POST"] },
  { name: "study_loop", pattern: /^students\/[^/]+\/study-loop$/, methods: ["GET"] },
  { name: "student_profile", pattern: /^students\/[^/]+\/profile$/, methods: ["PATCH"] },
  { name: "study_loop_setup", pattern: /^students\/[^/]+\/study-loop\/setup$/, methods: ["PUT"] },
  { name: "study_loop_attempts", pattern: /^students\/[^/]+\/study-loop\/attempts$/, methods: ["POST"] },
  { name: "study_loop_studied", pattern: /^students\/[^/]+\/study-loop\/studied$/, methods: ["POST"] },
  { name: "student_onboarding", pattern: /^students\/onboarding$/, methods: ["POST"] },
  { name: "revision_cards_daily", pattern: /^revision-cards\/daily$/, methods: ["GET"] },
  { name: "revision_cards_list", pattern: /^revision-cards$/, methods: ["GET"] },
  { name: "revision_card_action", pattern: /^revision-cards\/[^/]+\/action$/, methods: ["POST"] },
  { name: "study_notes_meta", pattern: /^study-notes\/meta$/, methods: ["GET"] },
  { name: "study_notes_list", pattern: /^study-notes$/, methods: ["GET"] },
  { name: "study_note_polish", pattern: /^study-notes\/[^/]+\/polish$/, methods: ["POST"] },
  { name: "study_note_detail", pattern: /^study-notes\/[^/]+$/, methods: ["GET"] },
  { name: "daily_notes_today", pattern: /^daily-notes\/today$/, methods: ["GET"] },
  { name: "daily_notes_settings", pattern: /^daily-notes\/settings$/, methods: ["PUT"] },
  { name: "topper_parts_meta", pattern: /^topper-parts\/meta$/, methods: ["GET"] },
  { name: "topper_parts_list", pattern: /^topper-parts$/, methods: ["GET"] },
  { name: "topper_part_progress", pattern: /^topper-parts\/[^/]+\/progress$/, methods: ["POST"] },
  { name: "topper_part_detail", pattern: /^topper-parts\/[^/]+$/, methods: ["GET"] },
  { name: "video_hints_meta", pattern: /^chat\/video-hints\/meta$/, methods: ["GET"] },
  { name: "video_hints_search", pattern: /^chat\/video-hints\/search$/, methods: ["GET"] },
  { name: "progress_history", pattern: /^progress\/history$/, methods: ["GET"] },
  { name: "progress_summary", pattern: /^progress\/summary$/, methods: ["GET"] },
];

export function matchEndpointRule(endpoint: string): EndpointRule | undefined {
  return ALLOWED_ENDPOINT_RULES.find((rule) => rule.pattern.test(endpoint));
}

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

  const rawEndpoint = path.join("/");
  // Clients call proxyFetch("/v1/...") -> /api/proxy/v1/... arrives here with a
  // leading "v1" segment. Allow-list rules are written without it; strip once.
  const endpoint = rawEndpoint.startsWith("v1/") ? rawEndpoint.slice(3) : rawEndpoint;

  // 2. Explicitly block internal and admin paths
  const lowerEndpoint = endpoint.toLowerCase();
  if (
    lowerEndpoint.startsWith("internal") ||
    lowerEndpoint.includes("/internal") ||
    lowerEndpoint.startsWith("admin") ||
    lowerEndpoint.includes("/admin") ||
    lowerEndpoint.startsWith("v1/admin")
  ) {
    return NextResponse.json(
      { error: { code: "FORBIDDEN_PATH", message: "Access to internal/admin routes is forbidden" } },
      { status: 403 }
    );
  }

  // 3. Anchored allow-list check and method check
  const rule = matchEndpointRule(endpoint);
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

  const session = await getSession();
  // No session: never forward unauthenticated (upstream replies with the
  // raw "Valid Bearer token is required" shown to students). Friendly 401
  // lets the client send the user back to login.
  const publicEndpoint =
    endpoint === "client/config" ||
    endpoint === "curriculum/subjects" ||
    endpoint === "auth/password/reset-request" ||
    endpoint === "auth/password/reset-confirm";
  if (!session?.accessToken && !publicEndpoint) {
    return NextResponse.json(
      { error: { code: "SESSION_EXPIRED", message: "Your session expired. Please log in again." } },
      { status: 401 }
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

    if (session && !publicEndpoint) {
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
  const attemptToken = req.headers.get("x-attempt-token");
  if (attemptToken) headers["X-Attempt-Token"] = attemptToken;
  // Forward conditional-request validator so cacheable GETs (study-notes
  // meta) can answer 304 instead of re-sending the full body.
  const ifNoneMatch = req.headers.get("if-none-match");
  if (ifNoneMatch) headers["If-None-Match"] = ifNoneMatch;

  const contentType = req.headers.get("content-type");
  if (contentType) {
    headers["Content-Type"] = contentType;
  }

  // 7. Fixed upstream
  const targetUrl = new URL(`${BACKEND_GATEWAY_URL}/v1/${endpoint}`);
  req.nextUrl.searchParams.forEach((val, key) => {
    targetUrl.searchParams.append(key, val);
  });

  const bodyText = ["POST", "PUT", "PATCH"].includes(req.method) ? await req.text() : undefined;
  let currentSession = session;
  // Auto-refresh: access JWT (15m) dies long before the web session (7d).
  // On upstream 401, refresh once (single-flight, rotation-safe) and retry.
  const upstreamFetch = async (): Promise<Response> => {
    const doFetch = () => fetch(targetUrl.toString(), {
      // No timeout here meant a slow backend hung the UI forever
      // (wizard Saving, Replan, parent). Fail into the 503 recovery
      // path instead of spinning indefinitely.
      signal: AbortSignal.timeout(35000),
      method: req.method,
      headers: currentSession?.accessToken
        ? { ...headers, Authorization: `Bearer ${currentSession.accessToken}` }
        : headers,
      body: bodyText,
    });
    let res = await doFetch();
    if (res.status === 401 && currentSession?.refreshToken) {
      const refreshed = await refreshSessionTokens(currentSession, {
        "X-Client-Form-Factor": formFactor,
        "Accept-Language": acceptLang,
      });
      if (refreshed) {
        currentSession = refreshed;
        res = await doFetch();
      }
    }
    return res;
  };

  if (endpoint === "curriculum/subjects") {
    const classLevel = parseInt(req.nextUrl.searchParams.get("class_level") || "8", 10);
    const group = req.nextUrl.searchParams.get("group") || "general";
    try {
      const backendRes = await upstreamFetch();
      if (backendRes.ok && isJsonResponse(backendRes)) {
        return new NextResponse(await backendRes.text(), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (backendRes.status === 401) return normalizeUpstreamResponse(backendRes);
    } catch {}
    const { getSubjectsForClassAndGroup } = await import("@/lib/curriculum-data");
    return NextResponse.json(getSubjectsForClassAndGroup(classLevel, group), { status: 200 });
  }

  if (endpoint === "students/onboarding") {
    // Never fake success: a swallowed failure here made class/group/
    // onboarding vanish while the UI claimed "saved".
    try {
      const backendRes = await upstreamFetch();
      return normalizeUpstreamResponse(backendRes);
    } catch {
      return gatewayUnavailableResponse(503);
    }
  }

  try {
    const backendRes = await upstreamFetch();
    return normalizeUpstreamResponse(backendRes);
  } catch {
    return gatewayUnavailableResponse(503);
  }
}

export const GET = handleProxy;
export const POST = handleProxy;
export const PUT = handleProxy;
export const PATCH = handleProxy;
export const DELETE = handleProxy;
