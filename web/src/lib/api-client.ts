import { ClientConfig, TodayPayload, QuizAttempt, QuizReviewItem } from "./types";

async function proxyFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/proxy${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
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

export const apiClient = {
  getConfig: () => proxyFetch<ClientConfig>("/v1/client/config"),
  getClientConfig: () => proxyFetch<ClientConfig>("/v1/client/config"),
  getAuthStatus: () => proxyFetch<{ authenticated: boolean; user?: any }>("/v1/auth/me"),
  login: (role: string, name: string) =>
    proxyFetch<{ user: any }>("/v1/auth/demo", {
      method: "POST",
      body: JSON.stringify({ role, name }),
    }),
  logout: () => proxyFetch<{ status: string }>("/v1/auth/logout", { method: "POST" }),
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
