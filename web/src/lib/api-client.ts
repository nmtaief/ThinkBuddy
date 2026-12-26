import { ClientConfig, TodayPayload, QuizAttempt, QuizReviewItem } from "./types";

export function readCsrfCookie(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(/(?:^|;\s*)tb_csrf=([^;]*)/);
  return match ? decodeURIComponent(match[1]) : null;
}

export async function csrfHeaders(): Promise<Record<string,string>> {
  let csrf = readCsrfCookie();
  if (!csrf) {
    // Demo/real sessions both set tb_csrf, but if it was cleared the
    // authenticated /api/auth response returns the same session token.
    const status = await fetch("/api/auth", { credentials: "same-origin", cache: "no-store", signal: timeoutSignal(20000) })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null);
    csrf = status?.csrfToken || null;
  }
  return csrf ? { "x-csrf-token": csrf } : {};
}

// Long-session/offline guard: a stalled request must fail with a clear
// recovery message instead of leaving a frozen spinner forever.
function timeoutSignal(ms: number, caller?: AbortSignal | null): AbortSignal {
  const t = AbortSignal.timeout(ms);
  if (!caller) return t;
  const anyFn = (AbortSignal as any).any as ((s: AbortSignal[]) => AbortSignal) | undefined;
  return anyFn ? anyFn([caller, t]) : t;
}
function networkError(): Error {
  const en = typeof localStorage !== "undefined" && localStorage.getItem("tb_lang") === "en";
  return new Error(en
    ? "Connection problem. Check your internet and try again."
    : "সংযোগে সমস্যা হয়েছে। ইন্টারনেট দেখে আবার চেষ্টা করুন।");
}

async function proxyFetch<T>(path: string, init?: RequestInit, retried = false): Promise<T> {
  const method = (init?.method || "GET").toUpperCase();
  const csrf = method !== "GET" ? (await csrfHeaders())["x-csrf-token"] : null;
  let res: Response;
  try {
    res = await fetch(`/api/proxy${path}`, {
    ...init,
    signal: timeoutSignal(45000, init?.signal),
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      "Accept-Language": (typeof localStorage !== "undefined" && localStorage.getItem("tb_lang") === "en") ? "en" : "bn",
      // The BFF proxy rejects mutating requests from a logged-in session
      // without this header; tb_csrf is the non-httpOnly cookie set by
      // saveSession() alongside the httpOnly session cookie.
      ...(csrf ? { "x-csrf-token": csrf } : {}),
      ...(init?.headers || {}),
    },
    });
  } catch { throw networkError(); }
  if (!res.ok) {
    // Stale demo token mid-session: fresh demo session, retry once.
    if (res.status === 401 && !retried && (await reloginDemoIfStale())) {
      return proxyFetch<T>(path, init, true);
    }
    if (res.status === 401 && typeof window !== "undefined") {
      // Real session expired while UI still looks logged in: reload once
      // (guarded) so the login screen appears instead of broken panels
      // showing raw auth errors.
      try {
        const last = Number(sessionStorage.getItem("tb_auth_reload") || 0);
        if (Date.now() - last > 30000) {
          sessionStorage.setItem("tb_auth_reload", String(Date.now()));
          window.location.reload();
        }
      } catch { /* ignore */ }
    }
    const err = await res.json().catch(() => ({}));
    const message =
      (typeof err.error === "string" && err.error) ||
      err.error?.message ||
      err.message ||
      (res.status === 502 || res.status === 503
        ? ((typeof localStorage !== "undefined" && localStorage.getItem("tb_lang") === "en") ? "Server is starting or temporarily unavailable. Please try again in a few seconds." : "সার্ভার চালু হচ্ছে বা সাময়িকভাবে বন্ধ আছে। অনুগ্রহ করে কয়েক সেকেন্ড পর আবার চেষ্টা করুন।")
        : `HTTP ${res.status}`);
    throw new Error(message);
  }
  return res.json().catch(() => {
    throw new Error(
      (typeof localStorage !== "undefined" && localStorage.getItem("tb_lang") === "en") ? "Server is starting or temporarily unavailable. Please try again in a few seconds." : "সার্ভার চালু হচ্ছে বা সাময়িকভাবে বন্ধ আছে। অনুগ্রহ করে কয়েক সেকেন্ড পর আবার চেষ্টা করুন।"
    );
  });
}

// Auth lives in the Next.js BFF routes (/api/auth, /api/auth/demo), which set
// and read the httpOnly tb_session cookie. It must NOT go through
// /api/proxy/v1/auth/*: the proxy allow-list has no auth/me, auth/demo or
// auth/logout rule, so those calls 403'd -- which is why a page reload always
// landed back on the login screen even with a valid session cookie.
const DEMO_FLAG = "tb_was_demo";
let demoReloginInFlight: Promise<boolean> | null = null;

/** Stale demo session (e.g. SESSION_SECRET rotation invalidated the
 * cookie): silently mint a fresh judges' demo session so home loads
 * without a manual logout/login. Only when this browser was demo. */
export async function reloginDemoIfStale(): Promise<boolean> {
  try {
    if (typeof localStorage === "undefined" || localStorage.getItem(DEMO_FLAG) !== "1") return false;
  } catch { return false; }
  if (!demoReloginInFlight) {
    demoReloginInFlight = demoLogin("student")
      .then(() => true)
      .catch(() => false)
      .finally(() => { demoReloginInFlight = null; });
  }
  return demoReloginInFlight;
}

async function getAuthStatus(): Promise<{ authenticated: boolean; user?: any }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch("/api/auth", {
        credentials: "same-origin",
        cache: "no-store",
        signal: timeoutSignal(20000),
      });
      if (res.status === 401) {
        if (await reloginDemoIfStale()) {
          const retry = await fetch("/api/auth", { credentials: "same-origin", cache: "no-store", signal: timeoutSignal(20000) });
          if (retry.ok) return retry.json();
        }
        return { authenticated: false };
      }
      if (res.ok) {
        const data = await res.json();
        try {
          if (data?.user?.is_demo) localStorage.setItem(DEMO_FLAG, "1");
          else if (data?.authenticated) localStorage.removeItem(DEMO_FLAG);
        } catch { /* ignore */ }
        return data;
      }
      if (res.status < 500) return { authenticated: false };
    } catch {
      // Transient network error: retry once before showing the login screen.
    }
    if (attempt === 0) await new Promise((r) => setTimeout(r, 600));
  }
  return { authenticated: false };
}

async function demoLogin(role: string): Promise<{ user: any }> {
  const res = await fetch("/api/auth/demo", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  try {
    localStorage.setItem(DEMO_FLAG, "1");
    // A stale local schedule from an earlier demo setup collapsed home
    // to one subject block; demo routine comes from the backend sample.
    localStorage.removeItem("tb_active_schedule");
  } catch { /* storage unavailable */ }
  return data;
}

async function logout(): Promise<{ status: string }> {
  let csrf = readCsrfCookie();
  if (!csrf) {
    // tb_csrf may have been cleared separately; GET /api/auth returns the
    // session's csrfToken so logout can still clear the session cookie.
    const status = await fetch("/api/auth", {
      credentials: "same-origin",
      cache: "no-store",
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    csrf = status?.csrfToken || null;
  }
  const res = await fetch("/api/auth", {
    method: "DELETE",
    credentials: "same-origin",
    headers: csrf ? { "x-csrf-token": csrf } : {},
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  try { localStorage.removeItem(DEMO_FLAG); } catch { /* ignore */ }
  return { status: "ok" };
}

export const apiClient = {
  getConfig: () => proxyFetch<ClientConfig>("/v1/client/config"),
  getClientConfig: () => proxyFetch<ClientConfig>("/v1/client/config"),
  getAuthStatus,
  // Legacy name kept for page.tsx handleLogin; this is the judges' demo login.
  login: (role: string, _name?: string) => demoLogin(role),
  logout,
  // Real linked children + real dashboard metrics. The old
  // /families/children endpoint does not exist (proxy 403), so parent
  // reload showed no/wrong child. Merge both real endpoints by id.
  getChildren: async (): Promise<any[]> => {
    const [linked, overview] = await Promise.all([
      proxyFetch<any[]>("/v1/parents/me/students").catch(() => []),
      proxyFetch<any>("/v1/parents/me/dashboard").catch(() => null),
    ]);
    const dash = new Map<string, any>(
      (overview?.students || []).map((s: any) => [String(s.student?.student_id), s]));
    return (Array.isArray(linked) ? linked : []).map((c: any) => {
      const d = dash.get(String(c.student_id));
      const prog = d?.progress || {};
      const mastery = (d?.subjects_mastery || []).length
        ? Math.round(100 * d.subjects_mastery.reduce(
            (a: number, s: any) => a + (Number(s.mastery_score) || 0), 0)
            / d.subjects_mastery.length)
        : 0;
      return {
        student_id: String(c.student_id),
        name: c.display_name || d?.student?.name || "",
        class_level: c.class_level,
        streak_days: prog.active_streak_days ?? 0,
        today_minutes_spent: prog.total_minutes_studied ?? 0,
        completion_rate: Math.round(prog.completion_rate_pct ?? 0),
        mastery_percentage: mastery,
        quiz_score_avg: prog.quiz_score_avg ?? null,
        total_tasks_completed: prog.total_tasks_completed ?? 0,
      };
    });
  },
  updateTaskStatus: (taskId: string, status: string) =>
    proxyFetch<{ status: string }>(`/v1/tasks/${encodeURIComponent(taskId)}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),
  getToday: (studentId: string) =>
    proxyFetch<TodayPayload>(`/v1/students/${encodeURIComponent(studentId)}/today`),
  // Real secure-quiz flow (practice mode): create -> start -> answer ->
  // submit -> review. Topic/language selection travels with start so the
  // builder filters by concept/chapter and strict language, deduped.
  startPracticeQuiz: async (
    studentId: string,
    opts?: { language?: string; topicId?: string; conceptIds?: string[]; chapterIds?: string[]; subject?: string; level?: string; board?: boolean; classLevel?: number; chapter?: string }
  ): Promise<QuizAttempt> => {
    // Latency: creating the quiz record was a whole extra sequential
    // proxy->backend round trip before every start, yet the record is
    // generic (title/kind/mode/count) -- subject/chapter/class travel
    // with the attempt start. Reuse one practice quiz per student
    // (cached locally); recreate only if it is gone/rejected.
    const cacheKey = `tb_practice_quiz_id:${studentId}`;
    const createQuiz = async () => {
      const quiz = await proxyFetch<any>(`/v1/students/${encodeURIComponent(studentId)}/quizzes`, {
        method: "POST",
        body: JSON.stringify({
          title: "Practice Quiz",
          kind: "practice",
          mode: "practice",
          question_count: 20,
          concept_ids: opts?.conceptIds,
          chapter_ids: opts?.chapterIds,
        }),
      });
      try { localStorage.setItem(cacheKey, String(quiz.id)); } catch {}
      return String(quiz.id);
    };
    let quizId = "";
    try { quizId = localStorage.getItem(cacheKey) || ""; } catch {}
    if (!quizId) quizId = await createQuiz();
    const startAttempt = (id: string) => proxyFetch<any>(`/v1/quizzes/${id}/attempts`, {
      method: "POST",
      body: JSON.stringify({
        language: opts?.language,
        topic_id: opts?.topicId,
        concept_ids: opts?.conceptIds,
        chapter_ids: opts?.chapterIds,
        subject: opts?.subject || undefined,
        level: opts?.level || undefined,
        board: opts?.board || undefined,
        class_level: opts?.classLevel || undefined,
        chapter: opts?.chapter || undefined,
      }),
    });
    let started: any;
    try {
      started = await startAttempt(quizId);
    } catch (e: any) {
      // Cached quiz deleted / belongs to a stale session: recreate once.
      if (!/not found|HTTP 404|HTTP 403/i.test(String(e?.message || ""))) throw e;
      try { localStorage.removeItem(cacheKey); } catch {}
      started = await startAttempt(await createQuiz());
    }
    if (!started.current_item || !started.total_items) {
      throw new Error("No practice questions available yet. Try another topic/language.");
    }
    const item = started.current_item;
    const stemText =
      item?.question?.stem?.text || item?.question?.stem?.question || "";
    return {
      attempt_id: started.attempt_id,
      attempt_token: started.attempt_token,
      total_items: started.total_items,
      deadline_at: started.deadline_at,
      current_item: item
        ? {
            position: item.position,
            item_nonce: item.nonce,
            question_text: stemText,
            options: item.question?.options || [],
            concept_id: item.question?.concept_id,
            chapter_id: item.question?.chapter_id,
            language: item.question?.language,
          }
        : (undefined as any),
    } as QuizAttempt;
  },
  answerQuizItem: (
    attemptId: string,
    position: number,
    itemNonce: string,
    selectedOptionId: string,
    attemptToken?: string
  ) =>
    proxyFetch<any>(`/v1/attempts/${attemptId}/items/${position}/answer`, {
      method: "POST",
      headers: attemptToken ? { "x-attempt-token": attemptToken } : {},
      body: JSON.stringify({
        nonce: itemNonce,
        response: { selected_option_id: selectedOptionId },
        time_spent_ms: 0,
      }),
    }).then((res: any) => ({
      is_correct: !!res.is_correct,
      has_more: !!res.has_more,
      // Practice post-answer feedback (correct option + explanation).
      correct_option_id: res.correct_option_id || null,
      correct_answer_text: res.correct_answer_text || null,
      explanation: res.explanation || null,
      next_item: res.next_item
        ? {
            position: res.next_item.position,
            item_nonce: res.next_item.nonce,
            question_text:
              res.next_item.question?.stem?.text || res.next_item.question?.stem?.question || "",
            options: res.next_item.question?.options || [],
            concept_id: res.next_item.question?.concept_id,
            chapter_id: res.next_item.question?.chapter_id,
            language: res.next_item.question?.language,
          }
        : null,
    })),
  submitQuizAttempt: (attemptId: string, attemptToken?: string) =>
    proxyFetch<any>(`/v1/attempts/${attemptId}/submit`, {
      method: "POST",
      headers: attemptToken ? { "x-attempt-token": attemptToken } : {},
    }),
  getQuizReview: (attemptId: string) =>
    proxyFetch<any>(`/v1/attempts/${attemptId}/review`).then((res: any) =>
      (res.items || []).map((it: any) => {
        const options = it.question?.options || [];
        const textOf = (id: any) =>
          options.find((o: any) => o.id === id)?.text || "";
        const selectedId =
          it.student_response?.selected_option_id || it.selected_option_id || "";
        const correctId =
          it.correct_answer?.correct_option_id || it.correct_option_id || "";
        return {
          position: it.position,
          question_text: it.question?.stem?.text || it.question?.stem?.question || "",
          is_correct: !!it.is_correct,
          explanation:
            (typeof it.explanation === "string" ? it.explanation : "") ||
            it.explanation?.text || it.explanation?.explanation || "",
          concept_id: it.question?.concept_id,
          chapter_id: it.question?.chapter_id,
          language: it.question?.language,
          options,
          selected_option_id: selectedId,
          selected_answer_text: textOf(selectedId),
          correct_option_id: correctId,
          correct_answer_text:
            textOf(correctId) || it.correct_answer?.correct_text || "",
        };
      })
    ),
  getWrittenQuestions: (opts?: { subject?: string; level?: string; board?: boolean; classLevel?: number; format?: string; chapter?: string; limit?: number }) => {
    const q = new URLSearchParams();
    if (opts?.subject) q.set("subject", opts.subject);
    if (opts?.level) q.set("level", opts.level);
    if (opts?.board) q.set("board", "true");
    if (opts?.classLevel) q.set("class_level", String(opts.classLevel));
    if (opts?.format) q.set("format", opts.format);
    if (opts?.chapter) q.set("chapter", opts.chapter);
    q.set("limit", String(opts?.limit ?? 10));
    return proxyFetch<any>(`/v1/written-questions?${q.toString()}`);
  },
  // Post-study MCQ for one routine topic/chapter from the full bank.
  getTopicQuestions: (opts?: { subject?: string; chapter?: string; classLevel?: number; language?: string; limit?: number }) => {
    const q = new URLSearchParams();
    if (opts?.subject) q.set("subject", opts.subject);
    if (opts?.chapter) q.set("chapter", opts.chapter);
    if (opts?.classLevel) q.set("class_level", String(opts.classLevel));
    if (opts?.language) q.set("language", opts.language);
    q.set("limit", String(opts?.limit ?? 10));
    return proxyFetch<any>(`/v1/topic-questions?${q.toString()}`);
  },
  // Quick Revision cards + daily notes. Daily rotation is seeded by the
  // student server-side and defaults to the student's own class_level,
  // so no class param is sent. Response: { date, total, items: [...] }.
  getRevisionCards: (opts?: { subject?: string; limit?: number }) => {
    const q = new URLSearchParams();
    if (opts?.subject) q.set("subject", opts.subject);
    q.set("limit", String(opts?.limit ?? 12));
    return proxyFetch<any>(`/v1/revision-cards/daily?${q.toString()}`);
  },
  listRevisionCards: (opts?: { subject?: string; chapter?: string; classLevel?: number; limit?: number }) => {
    const q = new URLSearchParams();
    if (opts?.subject) q.set("subject", opts.subject);
    if (opts?.chapter) q.set("chapter", opts.chapter);
    if (opts?.classLevel) q.set("class_level", String(opts.classLevel));
    q.set("limit", String(opts?.limit ?? 5));
    return proxyFetch<any>(`/v1/revision-cards?${q.toString()}`);
  },
  postRevisionCardAction: (cardId: string, action: "know" | "shaky") =>
    proxyFetch<any>(`/v1/revision-cards/${encodeURIComponent(cardId)}/action`, {
      method: "POST",
      body: JSON.stringify({ action }),
    }),
  // Real study notes (extractive textbook notes, summaries list +
  // full markdown detail) and on-demand DeepSeek polish (cached after
  // the first polish, then free).
  getStudyNotesMeta: (classLevel?: number) => {
    const q = new URLSearchParams();
    if (classLevel) q.set("class_level", String(classLevel));
    const qs = q.toString();
    return proxyFetch<any>(`/v1/study-notes/meta${qs ? `?${qs}` : ""}`);
  },
  getStudyNotes: (opts?: { classLevel?: number; subject?: string; chapter?: string; part?: string; q?: string; limit?: number; offset?: number }) => {
    const q = new URLSearchParams();
    if (opts?.classLevel) q.set("class_level", String(opts.classLevel));
    if (opts?.subject) q.set("subject", opts.subject);
    if (opts?.chapter) q.set("chapter", opts.chapter);
    if (opts?.part) q.set("part", opts.part);
    if (opts?.q) q.set("q", opts.q);
    q.set("limit", String(Math.min(50, opts?.limit ?? 20)));
    if (opts?.offset) q.set("offset", String(opts.offset));
    return proxyFetch<any>(`/v1/study-notes?${q.toString()}`);
  },
  getStudyNote: (noteId: string) =>
    proxyFetch<any>(`/v1/study-notes/${encodeURIComponent(noteId)}`),
  polishStudyNote: (noteId: string, lang?: "bn" | "en") =>
    proxyFetch<any>(`/v1/study-notes/${encodeURIComponent(noteId)}/polish`, {
      method: "POST",
      body: JSON.stringify(lang ? { lang } : {}),
    }),
  getDailyNotes: (style?: string) => proxyFetch<any>(`/v1/daily-notes/today${style ? `?style=${encodeURIComponent(style)}` : ""}`),
  // Topper parts (one-day broad-point parts + pre-made notes, 0 tokens).
  getTopperPartsMeta: () => proxyFetch<any>("/v1/topper-parts/meta"),
  getTopperParts: (opts: { classLevel: number; subject?: string; chapter?: string; search?: string; limit?: number; offset?: number }) => {
    const q = new URLSearchParams();
    q.set("class_level", String(opts.classLevel));
    if (opts.subject) q.set("subject", opts.subject);
    if (opts.chapter) q.set("chapter", opts.chapter);
    if (opts.search?.trim()) q.set("q", opts.search.trim());
    q.set("limit", String(Math.min(200, opts.limit ?? 50)));
    q.set("offset", String(opts.offset ?? 0));
    return proxyFetch<any>(`/v1/topper-parts?${q.toString()}`);
  },
  getTopperPart: (partId: string, locale?: "bn" | "en") =>
    proxyFetch<any>(`/v1/topper-parts/${encodeURIComponent(partId)}${locale ? `?locale=${locale}` : ""}`),
  postTopperPartProgress: (partId: string, action: "studied" | "revision") =>
    proxyFetch<any>(`/v1/topper-parts/${encodeURIComponent(partId)}/progress`, {
      method: "POST",
      body: JSON.stringify({ action }),
    }),
  setDailyNotesEnabled: (enabled: boolean) =>
    proxyFetch<any>("/v1/daily-notes/settings", {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    }),
  setDailyNoteStyle: (style: string) =>
    proxyFetch<any>("/v1/daily-notes/settings", {
      method: "PUT",
      body: JSON.stringify({ enabled: true, style }),
    }),
  submitChangeRequest: (..._args: unknown[]) =>
    proxyFetch<{ status: string }>("/v1/students/change-request", {
      method: "POST",
      body: JSON.stringify(_args[0] ?? {}),
    }),
  saveNotificationPreferences: (..._args: unknown[]) =>
    proxyFetch<{ status: string }>("/v1/notifications/preferences", {
      method: "PUT",
      body: JSON.stringify(_args[0] ?? {}),
    }),
  getUploadedNotes: (..._args: unknown[]) =>
    proxyFetch<any[]>("/v1/families/notes"),
  addParentFeedback: (..._args: unknown[]) =>
    proxyFetch<{ status: string }>("/v1/families/feedback", {
      method: "POST",
      body: JSON.stringify(_args[0] ?? {}),
    }),
  createFamily: (..._args: unknown[]) =>
    proxyFetch<any>("/v1/families", {
      method: "POST",
      body: JSON.stringify(_args[0] ?? {}),
    }),
  addChildToFamily: (..._args: unknown[]) =>
    proxyFetch<any>("/v1/families/children", {
      method: "POST",
      body: JSON.stringify(_args[0] ?? {}),
    }),
  getStudySetup: (..._args: unknown[]) =>
    proxyFetch<any>("/v1/families/study-setup"),
  updateStudySetup: (..._args: unknown[]) =>
    proxyFetch<any>("/v1/families/study-setup", {
      method: "PUT",
      body: JSON.stringify(_args[0] ?? {}),
    }),
  getAISuggestions: (..._args: unknown[]) => proxyFetch<any[]>("/v1/families/suggestions"),
  getAutoAdjustments: (..._args: unknown[]) => proxyFetch<any[]>("/v1/families/adjustments"),
  getChangeRequests: (..._args: unknown[]) => proxyFetch<any[]>("/v1/families/change-requests"),
  approveAISuggestion: (id: string) =>
    proxyFetch<any>(`/v1/families/suggestions/${encodeURIComponent(id)}/approve`, { method: "POST" }),
  declineAISuggestion: (id: string) =>
    proxyFetch<any>(`/v1/families/suggestions/${encodeURIComponent(id)}/decline`, { method: "POST" }),
  undoAutoAdjustment: (id: string) =>
    proxyFetch<any>(`/v1/families/adjustments/${encodeURIComponent(id)}/undo`, { method: "POST" }),
  approveChangeRequest: (id: string) =>
    proxyFetch<any>(`/v1/families/change-requests/${encodeURIComponent(id)}/approve`, { method: "POST" }),
  declineChangeRequest: (id: string) =>
    proxyFetch<any>(`/v1/families/change-requests/${encodeURIComponent(id)}/decline`, { method: "POST" }),
};
