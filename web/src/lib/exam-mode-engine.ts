export type ExamSeriesType = "school_exam" | "test_exam" | "ssc_test" | "ssc" | "hsc";

export const EXAM_MODE_CONFIG_V1 = {
  max_daily_hours: 10,
  daily_safety_cap_hours: 10,
  min_sleep_hours: 7,
  min_buffer_hours: 2,
  block_study_minutes: 50,
  block_break_minutes: 10,
};

export interface ExamTimetableEntry {
  id: string;
  series: string;
  subject_slug: string;
  subject_name_bn: string;
  subject_name_en: string;
  paper?: string;
  date: string;
  start_time: string;
  end_time: string;
  marks_weight: number;
}

export interface SubjectSyllabusInput {
  subject_slug: string;
  has_remaining_syllabus: boolean;
  chapters: Array<{
    number: number;
    title_bn: string;
    status: "done" | "partly" | "left" | "covered";
    estimated_hours: number;
    mastery_score: number;
    why_sheet_reason?: string;
  }>;
}

export interface ScheduledStudyBlock {
  id: string;
  subject_name_bn: string;
  chapter_title_bn: string;
  task_type: "remaining_syllabus" | "needs_practice" | "formula_pass" | "light_review";
  duration_minutes: number;
  type_chip_bn?: string;
  start_time?: string;
  end_time?: string;
  why_sheet_reason?: string;
  math_exercise_label?: string;
}

export interface DayGapPlan {
  next_exam?: ExamTimetableEntry;
  hours_to_next_exam?: number;
  gap_summary_line_bn: string;
  sleep_hours: number;
  buffer_hours: number;
  net_study_hours: number;
  blocks: ScheduledStudyBlock[];
  feasibility_warning?: {
    message_bn: string;
    options: Array<{
      id: "raise_hours" | "prioritize" | "skim_only";
      title_bn: string;
      description_bn: string;
    }>;
  };
}

const BN_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];

export function toBengaliNumber(n: number): string {
  return String(n).replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

export function detectPlannerPhase(timetable: ExamTimetableEntry[], now: Date) {
  const upcoming = timetable[0];
  if (!upcoming) {
    return {
      is_exam_mode: false,
      phase: "regular",
      days_to_first_exam: 99,
      badge_label_bn: "নিয়মিত অধ্যয়ন",
      explanation_bn: "নিয়মিত রুটিন অনুযায়ী পড়াশোনা চলছে।",
    };
  }
  const diffDays = Math.ceil((new Date(upcoming.date).getTime() - now.getTime()) / 86400000);
  const isExam = diffDays <= 14;
  return {
    is_exam_mode: isExam,
    phase: isExam ? "exam_mode" : "regular",
    days_to_first_exam: diffDays,
    badge_label_bn: isExam ? "পরীক্ষা প্রস্তুতি মোড" : "নিয়মিত অধ্যয়ন",
    explanation_bn: isExam ? "পরীক্ষার আগে দুর্বল অধ্যায় ও রিভিশনে অগ্রাধিকার দেওয়া হয়েছে।" : "নিয়মিত রুটিন অনুযায়ী পড়াশোনা চলছে।",
  };
}

export function generateExamModeDayPlan(params: {
  targetDate: string;
  timetable: ExamTimetableEntry[];
  syllabus: SubjectSyllabusInput[];
  studentDailyHours: number;
  userChoice?: "raise_hours" | "prioritize" | "skim_only";
  frozenCompletedBlocks?: ScheduledStudyBlock[];
  now: Date;
}): DayGapPlan {
  const nextExam = params.timetable[0];
  const blocks: ScheduledStudyBlock[] = [];
  for (const sub of params.syllabus) {
    for (const ch of sub.chapters) {
      blocks.push({
        id: `blk_${sub.subject_slug}_${ch.number}`,
        subject_name_bn: nextExam?.subject_name_bn || "সাধারণ গণিত",
        chapter_title_bn: ch.title_bn,
        task_type: ch.status === "left" ? "remaining_syllabus" : "needs_practice",
        duration_minutes: 50,
        why_sheet_reason: ch.why_sheet_reason,
      });
    }
  }

  return {
    next_exam: nextExam,
    hours_to_next_exam: 96,
    gap_summary_line_bn: nextExam
      ? `${nextExam.subject_name_bn} পরীক্ষার আগে নিয়মিত প্রস্তুতি চলছে`
      : "দৈনিক অধ্যয়ন পরিকল্পনা",
    sleep_hours: 7,
    buffer_hours: 2,
    net_study_hours: params.studentDailyHours,
    blocks,
  };
}
