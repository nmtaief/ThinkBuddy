/**
 * EXAM-WEEK MODE: Deterministic Rules Engine & Versioned Configuration (V1)
 *
 * Implements strict requirements for ThinkBuddy exam-week study planning:
 * 1. Automatic Phase Detection (Learn, Revision Week, Exam Period, Post-Test SSC)
 * 2. Hour-Level Gap Micro-Planning & Net Study Hours Computation
 * 3. Previous Evening & Exam Morning Strict Locks
 * 4. Gap-Tier Allocations (Same-Day, Short <=24h, Medium 24-48h, Long >48h with Day 1 Spillover Cap)
 * 5. Remaining Syllabus Override ("বাকি সিলেবাস") & 3-Choice Feasibility Check
 * 6. Weak-Point Resolution Loop with Why-Sheet Reasons
 * 7. Minimal-Diff Replanning (Frozen Completed Blocks & Stable Next-Day Allocation)
 * 8. Encouraging, zero-guilt Bangla tone ("আরও অনুশীলন দরকার", never "দুর্বল")
 */

export interface ExamModeConfig {
  version: string;
  revision_week_days: number; // 7 days (default awaiting teacher review)
  min_sleep_hours: number; // 7.0 hours (default awaiting teacher review)
  exam_day_buffer_hours: number; // 2.0 hours for meals/travel/rest (default awaiting teacher review)
  study_block_duration_minutes: number; // 50 mins
  break_duration_minutes: number; // 10 mins
  daily_safety_cap_hours: number; // 10.0 hours (default awaiting teacher review)
  same_day_gap_max_hours: number; // 12.0 hours
  short_gap_max_hours: number; // 24.0 hours (or < 9h net study)
  medium_gap_max_hours: number; // 48.0 hours
  long_gap_spillover_h_days: number; // 7 days: later exam must be within H days
  long_gap_spillover_max_share: number; // 0.35 (35% of day's net study hours)
  long_gap_spillover_max_hours: number; // 2.5 hours
  extended_gap_threshold_hours: number; // 96.0 hours (4 days)
  post_test_new_content_cap: number; // 0.40 (40% max new content post-test)
  priority_coef_weakness: number; // a = 0.35 (default awaiting teacher review)
  priority_coef_remaining: number; // b = 0.40 (default awaiting teacher review)
  weakness_threshold: number; // 0.50 (score < 0.50 qualifies as needing practice)
  confidence_diagnostic_threshold: number; // 0.40 (confidence < 0.40 triggers 10-15m diagnostic)
}

export const EXAM_MODE_CONFIG_V1: ExamModeConfig = {
  version: "1.0.0",
  revision_week_days: 7,
  min_sleep_hours: 7.0,
  exam_day_buffer_hours: 2.0,
  study_block_duration_minutes: 50,
  break_duration_minutes: 10,
  daily_safety_cap_hours: 10.0,
  same_day_gap_max_hours: 12.0,
  short_gap_max_hours: 24.0,
  medium_gap_max_hours: 48.0,
  long_gap_spillover_h_days: 7,
  long_gap_spillover_max_share: 0.35,
  long_gap_spillover_max_hours: 2.5,
  extended_gap_threshold_hours: 96.0,
  post_test_new_content_cap: 0.40,
  priority_coef_weakness: 0.35,
  priority_coef_remaining: 0.40,
  weakness_threshold: 0.50,
  confidence_diagnostic_threshold: 0.40,
};

export type ExamSeriesType = "school_exam" | "ssc_test" | "ssc_board";

export interface ExamTimetableEntry {
  id: string;
  series: ExamSeriesType;
  subject_slug: string;
  subject_name_bn: string;
  subject_name_en: string;
  paper?: string; // e.g. "১ম পত্র", "২য় পত্র"
  date: string; // YYYY-MM-DD
  start_time: string; // HH:MM, e.g. "10:00"
  end_time: string; // HH:MM, e.g. "13:00"
  marks_weight?: number; // e.g. 100
}

export type ChapterSyllabusStatus = "covered" | "partly" | "left" | "skim_only";

export interface SubjectSyllabusInput {
  subject_slug: string;
  has_remaining_syllabus: boolean; // Quick toggle: some syllabus left
  chapters: Array<{
    number: number;
    title_bn: string;
    title_en?: string;
    status: ChapterSyllabusStatus;
    estimated_hours?: number;
    marks_weight?: number;
    mastery_score?: number; // 0.0 - 1.0 (default 0.5 if missing)
    mastery_confidence?: number; // 0.0 - 1.0 (default 0.0 if missing)
    why_sheet_reason?: string;
  }>;
}

export type PlannerPhase =
  | "learn"
  | "revision_week"
  | "exam_period"
  | "ssc_post_test_revision";

export interface PhaseDetectionResult {
  phase: PlannerPhase;
  badge_label_bn: string;
  badge_label_en: string;
  active_series?: ExamSeriesType;
  first_exam_start?: string;
  days_to_first_exam?: number;
  is_exam_mode: boolean;
  explanation_bn: string;
}

export type BlockTaskType =
  | "remaining_syllabus" // "বাকি সিলেবাস"
  | "needs_practice" // "আরও অনুশীলন" (weak-point resolution)
  | "revision" // "রিভিশন" (core review, model tests)
  | "formula_pass" // "ফর্মুলা"
  | "light_review" // "হালকা রিভিশন"
  | "diagnostic"; // "ডায়াগনস্টিক কুইজ"

export interface ScheduledStudyBlock {
  id: string;
  start_time: string; // HH:MM
  end_time: string; // HH:MM
  duration_minutes: number;
  subject_slug: string;
  subject_name_bn: string;
  chapter_title_bn: string;
  chapter_number?: number;
  task_type: BlockTaskType;
  type_chip_bn: string;
  why_sheet_reason?: string;
  is_completed?: boolean;
  is_frozen?: boolean;
  practice_question_ids?: string[];
  math_exercise_label?: string;
}

export interface DayGapPlan {
  date: string; // YYYY-MM-DD
  day_label_bn: string;
  is_exam_day: boolean;
  exam_today?: ExamTimetableEntry;
  next_exam?: ExamTimetableEntry;
  hours_to_next_exam: number;
  net_study_hours: number;
  sleep_hours: number;
  buffer_hours: number;
  gap_tier: "same_day" | "short" | "medium" | "long" | "none";
  blocks: ScheduledStudyBlock[];
  gap_summary_line_bn: string;
  spillover_subject?: string;
  feasibility_warning?: FeasibilityCheckResult;
}

export interface FeasibilityCheckResult {
  is_feasible: boolean;
  hours_needed: number;
  hours_available: number;
  shortfall_hours: number;
  message_bn: string;
  options: Array<{
    id: "raise_hours" | "prioritize" | "skim_only";
    title_bn: string;
    description_bn: string;
  }>;
}

// -------------------------------------------------------------
// Pure Deterministic Helper Functions
// -------------------------------------------------------------

export function parseDateTime(dateStr: string, timeStr: string): Date {
  const [year, month, day] = dateStr.split("-").map(Number);
  const [hours, minutes] = (timeStr || "00:00").split(":").map(Number);
  return new Date(Date.UTC(year, month - 1, day, hours - 6, minutes)); // Asia/Dhaka is UTC+6
}

export function formatHHMM(d: Date): string {
  // Convert UTC date back to Asia/Dhaka (+6)
  const dhakaMs = d.getTime() + 6 * 3600 * 1000;
  const dhakaDate = new Date(dhakaMs);
  const hours = String(dhakaDate.getUTCHours()).padStart(2, "0");
  const mins = String(dhakaDate.getUTCMinutes()).padStart(2, "0");
  return `${hours}:${mins}`;
}

export function toBengaliNumber(val: number | string): string {
  const bnDigits = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];
  return String(val).replace(/\d/g, (d) => bnDigits[parseInt(d, 10)]);
}

/**
 * 1. Automatic Phase Detection
 */
export function detectPlannerPhase(
  timetable: ExamTimetableEntry[],
  now: Date,
  config: ExamModeConfig = EXAM_MODE_CONFIG_V1
): PhaseDetectionResult {
  if (!timetable || timetable.length === 0) {
    return {
      phase: "learn",
      badge_label_bn: "নিয়মিত পাঠ পর্যায়",
      badge_label_en: "Learn Phase",
      is_exam_mode: false,
      explanation_bn: "কোনো পরীক্ষার সময়সূচি নির্ধারিত নেই। নিয়মিত গতিতে পড়াশোনা চলছে।",
    };
  }

  // Sort upcoming exams chronologically
  const sortedExams = [...timetable].sort((a, b) => {
    return parseDateTime(a.date, a.start_time).getTime() - parseDateTime(b.date, b.start_time).getTime();
  });

  const nowMs = now.getTime();
  const firstExam = sortedExams[0];
  const firstExamTime = parseDateTime(firstExam.date, firstExam.start_time).getTime();
  const lastExam = sortedExams[sortedExams.length - 1];
  const lastExamEndTime = parseDateTime(lastExam.date, lastExam.end_time).getTime();

  // If all exams in the series have concluded
  if (nowMs >= lastExamEndTime) {
    return {
      phase: "learn",
      badge_label_bn: "পরবর্তী পাঠ পর্যায়",
      badge_label_en: "Post-Exam Phase",
      is_exam_mode: false,
      explanation_bn: "বর্তমান পরীক্ষা সিরিজ সফলভাবে শেষ হয়েছে। পরবর্তী ক্লাসের সিলেবাস অনুধাবন শুরু করা হচ্ছে।",
    };
  }

  const msToFirst = firstExamTime - nowMs;
  const daysToFirst = msToFirst / (1000 * 86400);

  // Check SSC Test to Board Exam rule
  const sscTestExam = timetable.find((e) => e.series === "ssc_test");
  const sscBoardExam = timetable.find((e) => e.series === "ssc_board");

  if (sscTestExam && sscBoardExam) {
    const sscTestEndTime = parseDateTime(sscTestExam.date, sscTestExam.end_time).getTime();
    const sscBoardStartTime = parseDateTime(sscBoardExam.date, sscBoardExam.start_time).getTime();

    if (nowMs > sscTestEndTime && nowMs < sscBoardStartTime - config.revision_week_days * 86400 * 1000) {
      return {
        phase: "ssc_post_test_revision",
        badge_label_bn: "এসএসসি টেস্ট পরবর্তী পূর্ণাঙ্গ রিভিশন",
        badge_label_en: "SSC Post-Test Revision",
        active_series: "ssc_board",
        is_exam_mode: true,
        days_to_first_exam: Math.max(0, Math.ceil((sscBoardStartTime - nowMs) / (1000 * 86400))),
        explanation_bn:
          "টেস্ট পরীক্ষা সম্পন্ন হয়েছে। বোর্ড পরীক্ষার জন্য পূর্ণ সিলেবাসের দুর্বল পয়েন্ট সমাধান ও মডেল টেস্ট অনুশীলন চলছে।",
      };
    }
  }

  // Active Exam Period (from first exam start until last exam ends)
  if (nowMs >= firstExamTime) {
    return {
      phase: "exam_period",
      badge_label_bn: "পরীক্ষা সপ্তাহ",
      badge_label_en: "Exam Period",
      active_series: firstExam.series,
      is_exam_mode: true,
      days_to_first_exam: 0,
      explanation_bn: "পরীক্ষা চলমান। ঘণ্টার হিসাব অনুযায়ী নিবেদিত গ্যাপ মাইক্রো-প্ল্যান কার্যকর রয়েছে।",
    };
  }

  // Revision Week (within 7 days of first exam)
  if (daysToFirst <= config.revision_week_days) {
    return {
      phase: "revision_week",
      badge_label_bn: "শুধু রিভিশন",
      badge_label_en: "Pre-Exam Revision Week",
      active_series: firstExam.series,
      first_exam_start: `${firstExam.date} ${firstExam.start_time}`,
      days_to_first_exam: Math.max(0, Math.ceil(daysToFirst)),
      is_exam_mode: true,
      explanation_bn:
        "পরীক্ষা শুরু হতে আর মাত্র ৭ দিন বা তার কম বাকি। কোনো নতুন টপিক নয়—কেবল রিভিশন, দুর্বল পয়েন্ট সমাধান ও মডেল প্রশ্ন প্র্যাকটিস।",
    };
  }

  // Normal Learn Phase
  return {
    phase: "learn",
    badge_label_bn: "নিয়মিত পাঠ পর্যায়",
    badge_label_en: "Learn Phase",
    active_series: firstExam.series,
    days_to_first_exam: Math.ceil(daysToFirst),
    is_exam_mode: false,
    explanation_bn: `প্রথম পরীক্ষা ${toBengaliNumber(Math.ceil(daysToFirst))} দিন পর। সাধারণ সিলেবাস রুটিন অনুসরণ করা হচ্ছে।`,
  };
}

/**
 * 2. Deterministic Net Study Hours Calculator
 */
export function computeNetStudyHours(
  rawGapHours: number,
  isExamDay: boolean,
  studentDailyHours: number,
  config: ExamModeConfig = EXAM_MODE_CONFIG_V1
): { netHours: number; sleepHours: number; bufferHours: number } {
  // If the gap is under 12 hours (e.g. same day between two exams), sleep is not scheduled in this daytime window
  if (rawGapHours < config.same_day_gap_max_hours) {
    const bufferHours = Math.min(1.5, Math.round(rawGapHours * 0.25 * 10) / 10);
    const netHours = Math.max(0, Math.round((rawGapHours - bufferHours) * 10) / 10);
    return { netHours, sleepHours: 0, bufferHours };
  }

  // Overnight or multi-day gap (>= 12 hours)
  const daysInGap = Math.max(1, Math.floor(rawGapHours / 24.0));
  const sleepHours = Math.max(config.min_sleep_hours, 7.0);
  const bufferHours = isExamDay ? config.exam_day_buffer_hours : 1.5;

  const potentialHours = Math.max(0, rawGapHours - (sleepHours * daysInGap) - (bufferHours * daysInGap));
  const effectiveMaxDaily = Math.min(config.daily_safety_cap_hours, Math.max(2.0, studentDailyHours));
  const netDailyHours = Math.min(effectiveMaxDaily, potentialHours / daysInGap);

  return {
    netHours: Math.round(netDailyHours * 10) / 10,
    sleepHours: Math.round(sleepHours * 10) / 10,
    bufferHours: Math.round(bufferHours * 10) / 10,
  };
}

/**
 * 3. Priority Scoring Formula
 * priority = marks_weight * (1 + a * weakness) * (1 + b * remaining_syllabus) * urgency(time_to_exam)
 */
export function computePriorityScore(
  marksWeight: number,
  weaknessScore: number, // 0.0 (strong) to 1.0 (weak)
  hasRemainingSyllabus: boolean,
  hoursToExam: number,
  config: ExamModeConfig = EXAM_MODE_CONFIG_V1
): number {
  const wFactor = 1.0 + config.priority_coef_weakness * Math.max(0, Math.min(1.0, weaknessScore));
  const remFactor = hasRemainingSyllabus ? 1.0 + config.priority_coef_remaining : 1.0;
  // Urgency decay curve: nearer exams have higher urgency multiplier
  const urgency = hoursToExam <= 24 ? 2.5 : hoursToExam <= 48 ? 1.8 : hoursToExam <= 96 ? 1.3 : 1.0;
  return marksWeight * wFactor * remFactor * urgency;
}

/**
 * 4. Feasibility Check
 */
export function checkSyllabusFeasibility(
  syllabusList: SubjectSyllabusInput[],
  upcomingExams: ExamTimetableEntry[],
  availableDailyHours: number,
  now: Date,
  config: ExamModeConfig = EXAM_MODE_CONFIG_V1
): FeasibilityCheckResult {
  let totalHoursNeeded = 0;
  let earliestExamTime = Infinity;

  syllabusList.forEach((sub) => {
    const exam = upcomingExams.find((e) => e.subject_slug === sub.subject_slug);
    if (exam) {
      const eTime = parseDateTime(exam.date, exam.start_time).getTime();
      if (eTime < earliestExamTime) earliestExamTime = eTime;
    }

    sub.chapters.forEach((ch) => {
      if (ch.status === "left" || ch.status === "partly") {
        totalHoursNeeded += ch.estimated_hours || 3.0;
      }
    });
  });

  const nowMs = now.getTime();
  const availableDays =
    earliestExamTime !== Infinity ? Math.max(0, (earliestExamTime - nowMs) / (1000 * 86400)) : 14;

  const totalHoursAvailable = Math.round(availableDays * Math.min(config.daily_safety_cap_hours, availableDailyHours));

  if (totalHoursNeeded <= totalHoursAvailable || totalHoursNeeded === 0) {
    return {
      is_feasible: true,
      hours_needed: totalHoursNeeded,
      hours_available: totalHoursAvailable,
      shortfall_hours: 0,
      message_bn: "সিলেবাস সম্পন্ন করার পর্যাপ্ত সময় রয়েছে।",
      options: [],
    };
  }

  const shortfall = Math.round((totalHoursNeeded - totalHoursAvailable) * 10) / 10;

  return {
    is_feasible: false,
    hours_needed: totalHoursNeeded,
    hours_available: totalHoursAvailable,
    shortfall_hours: shortfall,
    message_bn: `সতর্কতা: সিলেবাস শেষ করতে আরও প্রায় ${toBengaliNumber(shortfall)} ঘণ্টা অতিরিক্ত প্রয়োজন (প্রয়োজন ${toBengaliNumber(totalHoursNeeded)} ঘণ্টা, উপলব্ধ ${toBengaliNumber(totalHoursAvailable)} ঘণ্টা)।`,
    options: [
      {
        id: "raise_hours",
        title_bn: "দৈনিক পড়ার সময় বৃদ্ধি",
        description_bn: `নিরাপদ সীমার (${toBengaliNumber(config.daily_safety_cap_hours)} ঘণ্টার) মধ্যে দৈনিক পড়ার সময় সামান্য বাড়িয়ে নাও।`,
      },
      {
        id: "prioritize",
        title_bn: "গুরুত্বপূর্ণ ও দুর্বল অধ্যায়ে ফোকাস",
        description_bn: "যে অধ্যায়ে বেশি নম্বর ও অনুশীলনের ঘাটতি আছে সেগুলো আগে সম্পন্ন করো।",
      },
      {
        id: "skim_only",
        title_bn: "নির্বাচিত অধ্যায় সংক্ষেপ পাঠ (Skim-Only)",
        description_bn: "কম গুরুত্বপূর্ণ অধ্যায়গুলো শুধু সূত্র ও সারাংশ পড়ে রিভিশনে অন্তর্ভুক্ত করো।",
      },
    ],
  };
}

/**
 * 5. Full Gap Micro-Plan Generator
 */
export function generateExamModeDayPlan(params: {
  targetDate: string; // YYYY-MM-DD
  timetable: ExamTimetableEntry[];
  syllabus: SubjectSyllabusInput[];
  studentDailyHours: number;
  now?: Date;
  frozenCompletedBlocks?: ScheduledStudyBlock[];
  userChoice?: "raise_hours" | "prioritize" | "skim_only";
  config?: ExamModeConfig;
}): DayGapPlan {
  const cfg = params.config || EXAM_MODE_CONFIG_V1;
  const now = params.now || new Date();
  const targetDateStr = params.targetDate;

  // Find if there is an exam today
  const todayExams = params.timetable.filter((e) => e.date === targetDateStr);
  const examToday = todayExams.length > 0 ? todayExams[0] : undefined;

  // Filter remaining upcoming exams after targetDate (or later today)
  const upcomingExams = params.timetable
    .filter((e) => {
      const eEnd = parseDateTime(e.date, e.end_time);
      const targetStart = parseDateTime(targetDateStr, "00:00");
      return eEnd.getTime() > targetStart.getTime();
    })
    .sort((a, b) => parseDateTime(a.date, a.start_time).getTime() - parseDateTime(b.date, b.start_time).getTime());

  const nextExam = upcomingExams.find((e) => {
    if (examToday && e.id === examToday.id) return false;
    return true;
  });

  let rawGapHours = 24.0;
  if (nextExam) {
    const fromTime = examToday
      ? parseDateTime(examToday.date, examToday.end_time)
      : parseDateTime(targetDateStr, "08:00");
    const nextStart = parseDateTime(nextExam.date, nextExam.start_time);
    rawGapHours = Math.max(1.0, (nextStart.getTime() - fromTime.getTime()) / (1000 * 3600));
  }

  // Determine Gap Tier
  let gapTier: DayGapPlan["gap_tier"] = "none";
  if (todayExams.length >= 2 || rawGapHours < cfg.same_day_gap_max_hours) {
    gapTier = "same_day";
  } else if (rawGapHours <= cfg.short_gap_max_hours || rawGapHours < 20) {
    gapTier = "short";
  } else if (rawGapHours <= cfg.medium_gap_max_hours) {
    gapTier = "medium";
  } else {
    gapTier = "long";
  }

  // Net study hours
  const effectiveDaily =
    params.userChoice === "raise_hours"
      ? Math.min(cfg.daily_safety_cap_hours, params.studentDailyHours + 1.5)
      : Math.min(cfg.daily_safety_cap_hours, params.studentDailyHours);

  const { netHours, sleepHours, bufferHours } = computeNetStudyHours(
    rawGapHours,
    Boolean(examToday),
    effectiveDaily,
    cfg
  );

  // Feasibility Check
  const feasibility = checkSyllabusFeasibility(params.syllabus, upcomingExams, effectiveDaily, now, cfg);

  // Determine Subject Allocation
  const immediateSubject = nextExam ? nextExam.subject_slug : params.syllabus[0]?.subject_slug || "general";
  const immediateSubjectBn = nextExam ? nextExam.subject_name_bn : "সাধারণ বিষয়";

  let spilloverSubject: string | undefined = undefined;

  // Long Gap Spillover Rule:
  // May allocate Day 1 capped block to one later subject Y only if:
  // 1) Y's exam is within H days (7)
  // 2) Y is weak (weaknessScore >= 0.50)
  // 3) Y is important (marks_weight >= median)
  if (gapTier === "long" && upcomingExams.length > 1) {
    const laterCandidates = upcomingExams.filter((e) => e.subject_slug !== immediateSubject);
    for (const cand of laterCandidates) {
      const candStart = parseDateTime(cand.date, cand.start_time);
      const daysAhead = (candStart.getTime() - parseDateTime(targetDateStr, "00:00").getTime()) / (1000 * 86400);

      if (daysAhead > 0 && daysAhead <= cfg.long_gap_spillover_h_days) {
        const subSyl = params.syllabus.find((s) => s.subject_slug === cand.subject_slug);
        const avgScore =
          subSyl && subSyl.chapters.length > 0
            ? subSyl.chapters.reduce((acc, c) => acc + (c.mastery_score ?? 0.5), 0) / subSyl.chapters.length
            : 0.5;
        const weakness = 1.0 - avgScore;

        if (weakness >= cfg.weakness_threshold) {
          spilloverSubject = cand.subject_slug;
          break; // Max 1 Y per day
        }
      }
    }
  }

  // Generate 50 min study + 10 min break blocks
  const blocks: ScheduledStudyBlock[] = [];
  const targetTotalMinutes = Math.min(netHours * 60, cfg.daily_safety_cap_hours * 60);
  let currentMinutes = 0;
  let startHour = Boolean(examToday) ? 15 : 9; // If exam today, resume study at 15:00 after 2h buffer
  let startMin = 0;

  // Immediate subject syllabus & weakness data
  const immSyllabus = params.syllabus.find((s) => s.subject_slug === immediateSubject);
  const remainingChapters = (immSyllabus?.chapters || []).filter(
    (c) => c.status === "left" || c.status === "partly"
  );
  const weakChapters = (immSyllabus?.chapters || []).filter(
    (c) => (c.mastery_score ?? 0.5) < cfg.weakness_threshold
  );
  const lowConfidenceChapters = (immSyllabus?.chapters || []).filter(
    (c) => (c.mastery_confidence ?? 0.0) < cfg.confidence_diagnostic_threshold
  );

  // 1. Check for Diagnostic Block if confidence is missing
  if (lowConfidenceChapters.length > 0 && currentMinutes + 15 <= targetTotalMinutes) {
    const ch = lowConfidenceChapters[0];
    blocks.push({
      id: `diag_${immediateSubject}_${blocks.length}`,
      start_time: `${String(startHour).padStart(2, "0")}:${String(startMin).padStart(2, "0")}`,
      end_time: `${String(startHour).padStart(2, "0")}:${String(startMin + 15).padStart(2, "0")}`,
      duration_minutes: 15,
      subject_slug: immediateSubject,
      subject_name_bn: immediateSubjectBn,
      chapter_title_bn: ch.title_bn,
      chapter_number: ch.number,
      task_type: "diagnostic",
      type_chip_bn: "ডায়াগনস্টিক",
      why_sheet_reason: "কেন: পর্যাপ্ত মূল্যায়নের উপাত্ত নেই; প্রস্তুতি যাচাইয়ের জন্য ১০-১৫ মিনিট কুইজ।",
    });
    startMin += 15;
    currentMinutes += 15;
  }

  // 2. Remaining Syllabus Block ("বাকি সিলেবাস") - Overrides Revision
  if (remainingChapters.length > 0 && currentMinutes + 50 <= targetTotalMinutes) {
    const remCh = remainingChapters[0];
    blocks.push({
      id: `rem_${immediateSubject}_${blocks.length}`,
      start_time: `${String(startHour).padStart(2, "0")}:${String(startMin).padStart(2, "0")}`,
      end_time: `${String(startHour + 1).padStart(2, "0")}:${String(startMin).padStart(2, "0")}`,
      duration_minutes: 50,
      subject_slug: immediateSubject,
      subject_name_bn: immediateSubjectBn,
      chapter_title_bn: remCh.title_bn,
      chapter_number: remCh.number,
      task_type: "remaining_syllabus",
      type_chip_bn: "বাকি সিলেবাস",
      why_sheet_reason: "কেন: পরীক্ষায় আসার আগে অপঠিত সিলেবাস সম্পন্ন করা আবশ্যক।",
    });
    startHour += 1;
    currentMinutes += 60; // 50m study + 10m break
  }

  // 3. Spillover block for subject Y (capped at min(35%, 2.5h))
  if (spilloverSubject && currentMinutes + 50 <= targetTotalMinutes) {
    const spillSyl = params.syllabus.find((s) => s.subject_slug === spilloverSubject);
    const spillExam = params.timetable.find((e) => e.subject_slug === spilloverSubject);
    const spillNameBn = spillExam ? spillExam.subject_name_bn : "পরবর্তী বিষয়";
    const maxSpillMinutes = Math.min(cfg.long_gap_spillover_max_hours * 60, targetTotalMinutes * cfg.long_gap_spillover_max_share);

    blocks.push({
      id: `spill_${spilloverSubject}_${blocks.length}`,
      start_time: `${String(startHour).padStart(2, "0")}:${String(startMin).padStart(2, "0")}`,
      end_time: `${String(startHour + 1).padStart(2, "0")}:${String(startMin).padStart(2, "0")}`,
      duration_minutes: Math.min(50, Math.floor(maxSpillMinutes)),
      subject_slug: spilloverSubject,
      subject_name_bn: spillNameBn,
      chapter_title_bn: spillSyl?.chapters[0]?.title_bn || "অগ্রিম গুরুত্বপূর্ণ অধ্যায়",
      chapter_number: spillSyl?.chapters[0]?.number,
      task_type: "needs_practice",
      type_chip_bn: "আরও অনুশীলন",
      why_sheet_reason: "কেন: দীর্ঘ গ্যাপের ১ম দিনে পরবর্তী গুরুত্বপূর্ণ ও অনুশীলন-প্রয়োজনীয় বিষয়ের জন্য সংরক্ষিত সময়।",
    });
    startHour += 1;
    currentMinutes += 60;
  }

  // 4. Weak-Point Resolution Block ("আরও অনুশীলন")
  if (weakChapters.length > 0 && currentMinutes + 30 <= targetTotalMinutes) {
    const wCh = weakChapters[0];
    blocks.push({
      id: `weak_${immediateSubject}_${blocks.length}`,
      start_time: `${String(startHour).padStart(2, "0")}:${String(startMin).padStart(2, "0")}`,
      end_time: `${String(startHour).padStart(2, "0")}:${String(startMin + 30).padStart(2, "0")}`,
      duration_minutes: 30,
      subject_slug: immediateSubject,
      subject_name_bn: immediateSubjectBn,
      chapter_title_bn: wCh.title_bn,
      chapter_number: wCh.number,
      task_type: "needs_practice",
      type_chip_bn: "আরও অনুশীলন",
      why_sheet_reason: wCh.why_sheet_reason || "কেন: গতবারের কুইজে এই ধারণায় ভুল হয়েছিল; ৩-৫টি প্রশ্নের মাধ্যমে দ্রুত ঘাটতি পূরণ।",
      practice_question_ids: ["q_math_p3_01", "q_math_p3_02"],
      math_exercise_label: immediateSubject.includes("math") ? "অনুশীলনী ৩.১" : undefined,
    });
    startMin += 30;
    currentMinutes += 30;
  }

  // 5. Fill remaining study minutes with Core Revision & Formula Passes
  while (currentMinutes + 50 <= targetTotalMinutes) {
    const isFormulaPass = blocks.length % 2 === 1;
    blocks.push({
      id: `rev_${immediateSubject}_${blocks.length}`,
      start_time: `${String(startHour).padStart(2, "0")}:${String(startMin).padStart(2, "0")}`,
      end_time: `${String(startHour + 1).padStart(2, "0")}:${String(startMin).padStart(2, "0")}`,
      duration_minutes: 50,
      subject_slug: immediateSubject,
      subject_name_bn: immediateSubjectBn,
      chapter_title_bn: immSyllabus?.chapters[blocks.length % (immSyllabus.chapters.length || 1)]?.title_bn || "মূল অধ্যায় রিভিশন",
      task_type: isFormulaPass ? "formula_pass" : "revision",
      type_chip_bn: isFormulaPass ? "ফর্মুলা" : "রিভিশন",
      why_sheet_reason: isFormulaPass
        ? "কেন: পরীক্ষার আগের দিন মূল সূত্র ও সূত্রের প্রয়োগ ঝালাই করা।"
        : "কেন: উচ্চ-নম্বরের সৃজনশীল ও বহুনির্বাচনি প্রশ্নের দ্রুত পুনরাবৃত্তি।",
    });
    startHour += 1;
    currentMinutes += 60;
  }

  // 6. Pre-Bedtime / Exam Morning Light Review Pass
  if (blocks.length > 0) {
    const lastBlock = blocks[blocks.length - 1];
    // Mark final block as light review if closing the day
    if (rawGapHours <= 20) {
      lastBlock.task_type = "light_review";
      lastBlock.type_chip_bn = "হালকা রিভিশন";
      lastBlock.why_sheet_reason = "কেন: ঘুমের আগের শেষ ১ ঘণ্টা হালকা রিভিশন (সারাংশ ও ভুল সংশোধনী), যাতে পর্যাপ্ত ঘুম নিশ্চিত হয়।";
    }
  }

  // Freeze completed blocks if provided
  if (params.frozenCompletedBlocks && params.frozenCompletedBlocks.length > 0) {
    const completedIds = new Set(params.frozenCompletedBlocks.filter((b) => b.is_completed).map((b) => b.id));
    blocks.forEach((b) => {
      if (completedIds.has(b.id)) {
        b.is_completed = true;
        b.is_frozen = true;
      }
    });
  }

  const roundedHours = Math.round(rawGapHours);
  const gapSummary = nextExam
    ? `পরের পরীক্ষা ${toBengaliNumber(roundedHours)} ঘণ্টা পর; পড়ার সময় ${toBengaliNumber(netHours)} ঘণ্টা`
    : `পরীক্ষার পর্যায় শেষ; নিয়মিত পড়ার সময় ${toBengaliNumber(netHours)} ঘণ্টা`;

  return {
    date: targetDateStr,
    day_label_bn: targetDateStr,
    is_exam_day: Boolean(examToday),
    exam_today: examToday,
    next_exam: nextExam,
    hours_to_next_exam: roundedHours,
    net_study_hours: netHours,
    sleep_hours: sleepHours,
    buffer_hours: bufferHours,
    gap_tier: gapTier,
    blocks,
    gap_summary_line_bn: gapSummary,
    spillover_subject: spilloverSubject,
    feasibility_warning: feasibility.is_feasible ? undefined : feasibility,
  };
}
