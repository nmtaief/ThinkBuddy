/**
 * Central registry of browser-storage keys (state management, see ARCHITECTURE.md).
 *
 * Every `tb_*` localStorage key used by the web app is listed here so a key
 * has exactly one spelling and one owner. Existing call sites still use the
 * literal strings in places (migrating them is post-competition debt); new
 * code must import from here instead of inventing a new literal.
 * Values are unchanged from the historical literals — renaming a value would
 * orphan every existing student's saved state.
 */
export const STORAGE_KEYS = {
  // Preferences (owner: app/page.tsx, app/admin/page.tsx via lib/theme.ts)
  theme: "tb_theme",
  lang: "tb_lang",
  sidebarCollapsed: "tb_sidebar_collapsed",
  homeBottomRatio: "tb_home_bottom_ratio",
  dailyNotesEnabled: "tb_daily_notes_enabled",
  dailyNoteStyle: "tb_daily_note_style",
  // Exam target (owner: lib/exam-target.ts; written by onboarding wizard)
  examDate: "tb_exam_date",
  examName: "tb_exam_name",
  examTimetable: "tb_exam_timetable",
  examSyllabus: "tb_exam_syllabus",
  // Routine / study loop (owner: lib/routine-sync.ts + onboarding wizard)
  activeSchedule: "tb_active_schedule",
  activeStudyPlan: "tb_active_study_plan",
  studyLoopTopics: "tb_study_loop_topics",
  studyLoopScores: "tb_study_loop_scores",
  studyLoopRoutine: "tb_study_loop_routine",
  studyLoopNightly: "tb_study_loop_nightly",
  selectedSubjectSlugs: "tb_selected_subject_slugs",
  selectedSubjectNames: "tb_selected_subject_names",
  // Student profile mirror (written by onboarding wizard)
  classLevel: "tb_class_level",
  dailyHours: "tb_daily_hours",
  focusSubjects: "tb_focus_subjects",
  admissionCandidate: "tb_admission_candidate",
  targetTrack: "tb_target_track",
  targetUniversity: "tb_target_university",
  onboardingDone: "tb_student_onboarding_done",
  // Progress counters (owner: TodayView / ProgressView)
  streakDays: "tb_streak_days",
  studyMinutesToday: "tb_study_minutes_today",
  completedTasksCount: "tb_completed_tasks_count",
  lastQuizResult: "tb_last_quiz_result",
  // Feature-local state
  buddyPrefill: "tb_buddy_prefill", // lib/quiz-help.ts -> AIChatView
  cqHomeworkCompleted: "tb_cq_hw_completed", // BroadAnswerView
  homeworkSubmissions: "tb_hw_submissions", // StudySessionRoomView
} as const;

/** Date-scoped key builders (one entry per day / per routine path). */
export const completedTaskIdsKey = (dateKey: string) => `tb_completed_task_ids_${dateKey}`;
export const buddyPathIndexKey = (dateKey: string) => `tb_buddy_path_idx_${dateKey}`;

/** localStorage can throw (private mode, quota, SSR) — always go through these. */
export function storageGet(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function storageSet(key: string, value: string): void {
  try {
    if (typeof window !== "undefined") localStorage.setItem(key, value);
  } catch {}
}

export function storageRemove(key: string): void {
  try {
    if (typeof window !== "undefined") localStorage.removeItem(key);
  } catch {}
}

/** Preference keys that may survive logout (no student progress). */
const LOGOUT_KEEP = new Set<string>([
  STORAGE_KEYS.theme, "tb_theme_v2", STORAGE_KEYS.lang,
  STORAGE_KEYS.sidebarCollapsed, STORAGE_KEYS.homeBottomRatio,
  "tb_voice_lang",
]);

/**
 * Logout must not leak one student's progress to the next login on the
 * same browser: clear every tb_* key except pure UI preferences,
 * including date-scoped completed-task / buddy-path keys.
 */
export function clearUserProgressStorage(): void {
  try {
    for (const store of [localStorage, sessionStorage]) {
      const keys: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (k && k.startsWith("tb_") && !LOGOUT_KEEP.has(k)) keys.push(k);
      }
      keys.forEach((k) => store.removeItem(k));
    }
  } catch {}
}
