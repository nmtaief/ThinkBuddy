import { ClientConfig, TodayPayload, QuizAttempt, QuizReviewItem } from "./types";

function readCsrfCookie(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(/(?:^|;\s*)tb_csrf=([^;]*)/);
  return match ? decodeURIComponent(match[1]) : null;
}

async function proxyFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || "GET").toUpperCase();
  const csrf = method !== "GET" ? readCsrfCookie() : null;
  const res = await fetch(`/api/proxy${path}`, {
    ...init,
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      // The BFF proxy rejects mutating requests from a logged-in session
      // without this header; tb_csrf is the non-httpOnly cookie set by
      // saveSession() alongside the httpOnly session cookie.
      ...(csrf ? { "x-csrf-token": csrf } : {}),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const message =
      (typeof err.error === "string" && err.error) ||
      err.error?.message ||
      err.message ||
      (res.status === 502 || res.status === 503
        ? "সার্ভার চালু হচ্ছে বা সাময়িকভাবে বন্ধ আছে। অনুগ্রহ করে কয়েক সেকেন্ড পর আবার চেষ্টা করুন।"
        : `HTTP ${res.status}`);
    throw new Error(message);
  }
  return res.json().catch(() => {
    throw new Error(
      "সার্ভার চালু হচ্ছে বা সাময়িকভাবে বন্ধ আছে। অনুগ্রহ করে কয়েক সেকেন্ড পর আবার চেষ্টা করুন।"
    );
  });
}

// Auth lives in the Next.js BFF routes (/api/auth, /api/auth/demo), which set
// and read the httpOnly tb_session cookie. It must NOT go through
// /api/proxy/v1/auth/*: the proxy allow-list has no auth/me, auth/demo or
// auth/logout rule, so those calls 403'd -- which is why a page reload always
// landed back on the login screen even with a valid session cookie.
async function getAuthStatus(): Promise<{ authenticated: boolean; user?: any }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch("/api/auth", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (res.status === 401) return { authenticated: false };
      if (res.ok) return res.json();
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
  return { status: "ok" };
}

export const apiClient = {
  getConfig: () => proxyFetch<ClientConfig>("/v1/client/config"),
  getClientConfig: () => proxyFetch<ClientConfig>("/v1/client/config"),
  getAuthStatus,
  // Legacy name kept for page.tsx handleLogin; this is the judges' demo login.
  login: (role: string, _name?: string) => demoLogin(role),
  logout,
  getChildren: () => proxyFetch<any[]>("/v1/families/children"),
  updateTaskStatus: (taskId: string, status: string) =>
    proxyFetch<{ status: string }>(`/v1/tasks/${encodeURIComponent(taskId)}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),
  getToday: (studentId: string) =>
    proxyFetch<TodayPayload>(`/v1/students/${encodeURIComponent(studentId)}/today`),
  startPracticeQuiz: (quizId: string) =>
    proxyFetch<QuizAttempt>("/v1/quizzes/practice/start", {
      method: "POST",
      body: JSON.stringify({ quiz_id: quizId }),
    }),
  answerQuizItem: (attemptId: string, position: number, itemNonce: string, selectedOptionId: string) =>
    proxyFetch<{ is_correct: boolean; has_more: boolean }>(`/v1/quizzes/${attemptId}/answer`, {
      method: "POST",
      body: JSON.stringify({ position, item_nonce: itemNonce, selected_option_id: selectedOptionId }),
    }),
  submitQuizAttempt: (attemptId: string) =>
    proxyFetch<{ status: string }>(`/v1/quizzes/${attemptId}/submit`, {
      method: "POST",
    }),
  getQuizReview: (attemptId: string) =>
    proxyFetch<QuizReviewItem[]>(`/v1/quizzes/${attemptId}/review`),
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
