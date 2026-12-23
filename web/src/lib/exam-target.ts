/**
 * Exam-target state — single owner for the student's target exam.
 *
 * The countdown math and the synthetic timetable entry were previously
 * copy-pasted in app/page.tsx (twice), TodayView and PlanTimelineView.
 * The stored date/name are written by StudentOnboardingWizard; everything
 * else only reads through here. Output shapes are unchanged.
 */
import { STORAGE_KEYS, storageGet } from "@/lib/storage-keys";

export const DEFAULT_EXAM_NAME = "টার্গেট পরীক্ষা";

export interface ExamCountdown {
  exam_name: string;
  days_left: number;
  exam_date: string;
}

/** Whole days from today (local midnight) until `examDate` (YYYY-MM-DD), floored at 0. */
export function daysUntilExam(examDate: string, now: Date = new Date()): number {
  const startOfToday = new Date(now).setHours(0, 0, 0, 0);
  return Math.max(
    0,
    Math.round((new Date(`${examDate}T00:00:00`).getTime() - startOfToday) / 86400000),
  );
}

export function readExamTarget(): { examDate: string; examName: string } {
  return {
    examDate: storageGet(STORAGE_KEYS.examDate) || "",
    examName: storageGet(STORAGE_KEYS.examName) || DEFAULT_EXAM_NAME,
  };
}

/**
 * Countdown for the stored exam. When no exam is stored, falls back to a
 * synthetic target `fallbackDays` out (home/Today behaviour).
 */
export function examCountdown(fallbackDays = 60): ExamCountdown {
  const { examDate, examName } = readExamTarget();
  if (examDate) {
    return { exam_name: examName, days_left: daysUntilExam(examDate), exam_date: examDate };
  }
  const d = new Date();
  d.setDate(d.getDate() + fallbackDays);
  return {
    exam_name: DEFAULT_EXAM_NAME,
    days_left: fallbackDays,
    exam_date: d.toISOString().split("T")[0],
  };
}

/**
 * Countdown with no synthetic fallback: unset exam stays empty/0
 * (onboarding-completion refresh behaviour in app/page.tsx).
 */
export function storedExamCountdown(): ExamCountdown {
  const { examDate, examName } = readExamTarget();
  return {
    exam_name: examName,
    days_left: examDate ? daysUntilExam(examDate) : 0,
    exam_date: examDate,
  };
}

/**
 * The one-entry timetable derived from the stored exam, used as the
 * fallback when no full timetable is saved. Null when no exam is stored.
 * Shape matches ExamTimetableEntry in lib/exam-mode-engine.
 */
export function examTimetableEntry() {
  const { examDate, examName } = readExamTarget();
  if (!examDate) return null;
  return {
    id: "tt_wizard_exam",
    series: "school_exam" as const,
    subject_slug: "exam",
    subject_name_bn: examName,
    subject_name_en: "Target Exam",
    date: examDate,
    start_time: "10:00",
    end_time: "13:00",
    marks_weight: 100,
  };
}
