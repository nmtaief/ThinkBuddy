export type ExamSeriesType = "school_exam" | "test_exam" | "ssc_test" | "ssc" | "ssc_board" | "hsc";

export const EXAM_MODE_CONFIG_V1 = {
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
  post_test_new_content_cap: 0.4,
  // Legacy aliases kept for older UI call sites.
  max_daily_hours: 10,
  min_buffer_hours: 2,
  block_study_minutes: 50,
  block_break_minutes: 10,
} as const;

export interface ExamTimetableEntry {
  id: string;
  series: string;
  subject_slug: string;
  subject_name_bn: string;
  subject_name_en: string;
  paper?: string;
  date: string; // YYYY-MM-DD
  start_time: string; // HH:MM
  end_time: string; // HH:MM
  marks_weight?: number;
}

export interface SyllabusChapterInput {
  /** Book chapter number; absent when unknown (never a sequence index). */
  number?: number;
  topic_id?: string;
  title_bn: string;
  title_en?: string;
  status: "done" | "partly" | "left" | "covered";
  estimated_hours?: number;
  mastery_score?: number;
  mastery_confidence?: number;
  why_sheet_reason?: string;
}

export interface SubjectSyllabusInput {
  subject_slug: string;
  subject_name_bn?: string;
  subject_name_en?: string;
  has_remaining_syllabus: boolean;
  chapters: SyllabusChapterInput[];
}

export type StudyBlockTaskType = "remaining_syllabus" | "needs_practice" | "formula_pass" | "light_review";

export interface ScheduledStudyBlock {
  id: string;
  subject_slug: string;
  subject_name_bn: string;
  subject_name_en?: string;
  chapter_title_bn: string;
  chapter_title_en?: string;
  chapter_number?: number;
  task_type: StudyBlockTaskType;
  duration_minutes: number;
  type_chip_bn?: string;
  type_chip_en?: string;
  why_sheet_reason_en?: string;
  start_time?: string;
  end_time?: string;
  why_sheet_reason?: string;
  math_exercise_label?: string;
  is_completed?: boolean;
  is_frozen?: boolean;
}

export interface FeasibilityOption {
  id: "raise_hours" | "prioritize" | "skim_only";
  title_bn: string;
  title_en: string;
  description_bn: string;
  description_en: string;
}

export interface SyllabusFeasibility {
  is_feasible: boolean;
  required_hours: number;
  available_hours: number;
  shortfall_hours: number;
  options: FeasibilityOption[];
}

export interface DayGapPlan {
  next_exam?: ExamTimetableEntry;
  hours_to_next_exam?: number;
  gap_tier: "same_day" | "short" | "medium" | "long";
  spillover_subject?: string;
  gap_summary_line_bn: string;
  gap_summary_line_en: string;
  sleep_hours: number;
  buffer_hours: number;
  net_study_hours: number;
  blocks: ScheduledStudyBlock[];
  feasibility?: SyllabusFeasibility;
  feasibility_warning?: {
    message_bn: string;
    message_en: string;
    options: FeasibilityOption[];
  };
  phase?: string;
}

const BN_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];

export function toBengaliNumber(n: number): string {
  return String(n).replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

export function parseDateTime(
  entry: ExamTimetableEntry | string,
  time?: string,
  fallbackTime = "10:00",
): Date {
  if (typeof entry === "string") {
    return new Date(`${entry}T${time || fallbackTime}:00Z`);
  }
  return new Date(`${entry.date}T${entry.start_time || fallbackTime}:00Z`);
}

function entryStart(entry: ExamTimetableEntry): Date {
  return parseDateTime(entry);
}

function entryEnd(entry: ExamTimetableEntry): Date {
  if (entry.end_time) return new Date(`${entry.date}T${entry.end_time}:00Z`);
  return new Date(entryStart(entry).getTime() + 3 * 3600_000);
}

function sortedTimetable(timetable: ExamTimetableEntry[]): ExamTimetableEntry[] {
  return [...timetable].sort((a, b) => entryStart(a).getTime() - entryStart(b).getTime());
}

export type PlannerPhase =
  | "learn"
  | "revision_week"
  | "exam_period"
  | "ssc_post_test_revision"
  | "regular"
  | "exam_mode";

export interface PlannerPhaseResult {
  phase: PlannerPhase;
  is_exam_mode: boolean;
  days_to_first_exam: number;
  badge_label_bn: string;
  badge_label_en: string;
  explanation_bn: string;
  explanation_en: string;
  next_exam?: ExamTimetableEntry;
}

export function detectPlannerPhase(
  timetable: ExamTimetableEntry[],
  now: Date,
): PlannerPhaseResult {
  const sorted = sortedTimetable(timetable || []);
  const upcoming = sorted.find((e) => entryStart(e).getTime() >= now.getTime());
  const daysToFirst = upcoming
    ? Math.ceil((entryStart(upcoming).getTime() - now.getTime()) / 86400000)
    : sorted.length
      ? 0
      : 99;

  const ongoing = sorted.find(
    (e) => entryStart(e).getTime() <= now.getTime() && entryEnd(e).getTime() >= now.getTime(),
  );
  if (ongoing) {
    return {
      phase: "exam_period",
      is_exam_mode: true,
      days_to_first_exam: 0,
      badge_label_bn: "পরীক্ষা সপ্তাহ",
      badge_label_en: "Exam Week",
      explanation_bn: "পরীক্ষা চলছে — প্রতিদিনের পরীক্ষার আগে হালকা রিভিশন ও প্রয়োজনীয় প্রস্তুতি নাও।",
      explanation_en: "Exams are on — light revision and essential preparation before each day's exam.",
      next_exam: ongoing,
    };
  }

  const hasPastSscTest = sorted.some(
    (e) => e.series === "ssc_test" && entryStart(e).getTime() < now.getTime(),
  );
  const upcomingSscBoard = sorted.find(
    (e) => e.series === "ssc_board" && entryStart(e).getTime() >= now.getTime(),
  );
  if (hasPastSscTest && upcomingSscBoard) {
    return {
      phase: "ssc_post_test_revision",
      is_exam_mode: true,
      days_to_first_exam: daysToFirst,
      badge_label_bn: "এসএসসি টেস্ট পরবর্তী পূর্ণাঙ্গ রিভিশন",
      badge_label_en: "Full Revision After SSC Test",
      explanation_bn: "টেস্ট পরীক্ষা শেষ — বোর্ড পরীক্ষার আগে পুরো সিলেবাস পূর্ণাঙ্গ রিভিশন করো।",
      explanation_en: "Test exam done — revise the full syllabus before the board exam.",
      next_exam: upcomingSscBoard,
    };
  }

  if (upcoming) {
    const hoursTo = (entryStart(upcoming).getTime() - now.getTime()) / 3600000;
    if (hoursTo <= EXAM_MODE_CONFIG_V1.revision_week_days * 24) {
      return {
        phase: "revision_week",
        is_exam_mode: true,
        days_to_first_exam: daysToFirst,
        badge_label_bn: "শুধু রিভিশন",
        badge_label_en: "Revision Only",
        explanation_bn: "পরীক্ষা এক সপ্তাহের মধ্যে — নতুন অধ্যায় না ধরে শুধু রিভিশন ও অনুশীলন করো।",
        explanation_en: "Exam within a week — no new chapters, only revision and practice.",
        next_exam: upcoming,
      };
    }
    return {
      phase: "learn",
      is_exam_mode: false,
      days_to_first_exam: daysToFirst,
      badge_label_bn: "নিয়মিত অধ্যয়ন",
      badge_label_en: "Regular Study",
      explanation_bn: "পরীক্ষা এখনো দূরে — ধীরে ধীরে বাকি সিলেবাস শেষ করে আয়ত্ত বাড়াও।",
      explanation_en: "The exam is still far — finish the remaining syllabus steadily and build mastery.",
      next_exam: upcoming,
    };
  }

  return {
    phase: "learn",
    is_exam_mode: false,
    days_to_first_exam: 99,
    badge_label_bn: "নিয়মিত অধ্যায়ন",
    badge_label_en: "Regular Study",
    explanation_bn: "নিয়মিত রুটিন অনুযায়ী পড়াশোনা চলছে।",
    explanation_en: "Studying to the regular routine.",
  };
}

export interface NetStudyHours {
  netHours: number;
  sleepHours: number;
  bufferHours: number;
  net_study_hours: number;
  sleep_hours: number;
  buffer_hours: number;
}

/**
 * Splits a raw gap into sleep / exam buffer / net study hours.
 * Hard invariants: sleep >= 7h and buffer >= 2h once the gap reaches 12h,
 * net study hours never exceed the 10h daily safety cap, and
 * net + sleep + buffer never exceeds the raw gap.
 */
export function computeNetStudyHours(
  gapHours: number,
  _overnight: boolean,
  requestedHours: number,
): NetStudyHours {
  const gap = Math.max(0, gapHours);
  const sleepHours = gap >= 24 ? 8 : gap >= 12 ? EXAM_MODE_CONFIG_V1.min_sleep_hours : 0;
  const bufferHours = gap >= 12 ? EXAM_MODE_CONFIG_V1.exam_day_buffer_hours : 0;
  const available = Math.max(0, gap - sleepHours - bufferHours);
  const netHours = Math.min(
    EXAM_MODE_CONFIG_V1.daily_safety_cap_hours,
    Math.max(0, requestedHours),
    available,
  );
  return {
    netHours,
    sleepHours,
    bufferHours,
    net_study_hours: netHours,
    sleep_hours: sleepHours,
    buffer_hours: bufferHours,
  };
}

export function computePriorityScore(
  chapter: SyllabusChapterInput,
  _subjectSlug?: string,
): number {
  const mastery = chapter.mastery_score ?? 0.5;
  if (chapter.status === "left") return 1 + (1 - mastery);
  if (chapter.status === "partly") return 0.8 + (1 - mastery) * 0.5;
  return Math.max(0, 0.6 - mastery);
}

const FEASIBILITY_OPTIONS: FeasibilityOption[] = [
  {
    id: "raise_hours",
    title_bn: "পড়ার সময় বাড়াও",
    title_en: "Increase study time",
    description_bn: "প্রতিদিনের পড়ার সময় বাড়িয়ে বাকি সিলেবাস শেষ করার চেষ্টা করো (সর্বোচ্চ নিরাপদ সীমার মধ্যে)।",
    description_en: "Study more each day to finish the remaining syllabus (within the safe daily limit).",
  },
  {
    id: "prioritize",
    title_bn: "গুরুত্বপূর্ণ অধ্যায় আগে ধরো",
    title_en: "High-mark chapters first",
    description_bn: "সবচেয়ে বেশি নম্বর আসে এমন অধ্যায়গুলো আগে শেষ করো, বাকিগুলো পরে।",
    description_en: "Finish the chapters that carry the most marks first, the rest later.",
  },
  {
    id: "skim_only",
    title_bn: "সংক্ষেপে ঝালাই করো",
    title_en: "Skim and revise",
    description_bn: "বাকি অধ্যায়গুলোর মূল ধারণা ও সূত্র সংক্ষেপে পড়ে হালকা প্রস্তুতি নাও।",
    description_en: "Read the core ideas and formulas of the remaining chapters for a light preparation.",
  },
];

function remainingHours(syllabus: SubjectSyllabusInput[]): number {
  let total = 0;
  for (const sub of syllabus || []) {
    for (const ch of sub.chapters || []) {
      if (ch.status === "left" || ch.status === "partly") {
        total += ch.estimated_hours ?? 1;
      }
    }
  }
  return total;
}

export function checkSyllabusFeasibility(
  syllabus: SubjectSyllabusInput[],
  timetable: ExamTimetableEntry[],
  studentDailyHours: number,
  now: Date,
): SyllabusFeasibility {
  const required = remainingHours(syllabus);
  const sorted = sortedTimetable(timetable || []);
  const next = sorted.find((e) => entryStart(e).getTime() >= now.getTime());
  let available: number;
  if (!next) {
    available = required; // No upcoming exam: no deadline pressure.
  } else {
    const gapHours = Math.max(0, (entryStart(next).getTime() - now.getTime()) / 3600000);
    available = Math.floor(gapHours / 24) * Math.max(0, studentDailyHours);
  }
  const shortfall = Math.max(0, required - available);
  const feasible = shortfall <= 0;
  return {
    is_feasible: feasible,
    required_hours: required,
    available_hours: available,
    shortfall_hours: shortfall,
    options: feasible ? [] : FEASIBILITY_OPTIONS.map((o) => ({ ...o })),
  };
}

function gapTierFor(hours: number): DayGapPlan["gap_tier"] {
  if (hours <= EXAM_MODE_CONFIG_V1.same_day_gap_max_hours) return "same_day";
  if (hours <= EXAM_MODE_CONFIG_V1.short_gap_max_hours) return "short";
  if (hours <= EXAM_MODE_CONFIG_V1.medium_gap_max_hours) return "medium";
  return "long";
}

function clock(startMinutes: number, offsetMinutes: number): string {
  const total = startMinutes + offsetMinutes;
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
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
  const now = params.now;
  const sorted = sortedTimetable(params.timetable || []);
  const nextExam = sorted.find((e) => entryStart(e).getTime() >= now.getTime()) || sorted[0];
  const gapHours = nextExam
    ? Math.max(0, (entryStart(nextExam).getTime() - now.getTime()) / 3600000)
    : 96;
  const gap_tier = gapTierFor(gapHours);

  const requested =
    params.userChoice === "raise_hours"
      ? Math.min(EXAM_MODE_CONFIG_V1.daily_safety_cap_hours, params.studentDailyHours * 1.5)
      : params.studentDailyHours;
  const net = computeNetStudyHours(gapHours, gapHours >= 12, requested);
  const phase = detectPlannerPhase(params.timetable || [], now).phase;

  const feasibility = checkSyllabusFeasibility(
    params.syllabus || [],
    params.timetable || [],
    params.studentDailyHours,
    now,
  );

  // --- Spillover subject (long gaps only): weakest subject whose exam is within H days.
  let spilloverSubject: string | undefined;
  let spilloverMinutes = 0;
  if (gap_tier === "long") {
    let worstMastery = Infinity;
    for (const sub of params.syllabus || []) {
      const exam = sorted.find((e) => e.subject_slug === sub.subject_slug);
      if (!exam) continue;
      const hoursAway = (entryStart(exam).getTime() - now.getTime()) / 3600000;
      if (hoursAway > EXAM_MODE_CONFIG_V1.long_gap_spillover_h_days * 24) continue;
      const weak = (sub.chapters || []).filter(
        (c) => (c.mastery_score ?? 1) < 0.5 && c.status !== "left",
      );
      if (!weak.length) continue;
      const minMastery = Math.min(...weak.map((c) => c.mastery_score ?? 1));
      if (minMastery < worstMastery) {
        worstMastery = minMastery;
        spilloverSubject = sub.subject_slug;
      }
    }
    if (spilloverSubject) {
      const capMinutes = Math.min(
        EXAM_MODE_CONFIG_V1.long_gap_spillover_max_hours * 60,
        net.netHours * 60 * EXAM_MODE_CONFIG_V1.long_gap_spillover_max_share,
      );
      spilloverMinutes = Math.max(10, Math.min(EXAM_MODE_CONFIG_V1.study_block_duration_minutes, Math.floor(capMinutes)));
    }
  }

  // --- Candidate chapters, prioritised: leftovers -> low mastery -> rest.
  interface Cand {
    sub: SubjectSyllabusInput;
    ch: SyllabusChapterInput;
    rank: number;
  }
  const candidates: Cand[] = [];
  for (const sub of params.syllabus || []) {
    for (const ch of sub.chapters || []) {
      let rank: number;
      if (ch.status === "left") rank = 0;
      else if (ch.status === "partly") rank = 1;
      else if ((ch.mastery_score ?? 0.8) < 0.5) rank = 2;
      else rank = 3;
      candidates.push({ sub, ch, rank });
    }
  }
  candidates.sort((a, b) => a.rank - b.rank);

  const bySlug = new Map(sorted.map((e) => [e.subject_slug, e]));
  const subjectNameBn = (slug: string) =>
    bySlug.get(slug)?.subject_name_bn || slug;
  const subjectNameEn = (slug: string) =>
    bySlug.get(slug)?.subject_name_en || slug;

  const netMinutes = net.netHours * 60;
  const blockMinutes = EXAM_MODE_CONFIG_V1.study_block_duration_minutes;
  const maxBlocks = Math.max(0, Math.floor(netMinutes / blockMinutes));

  const blocks: ScheduledStudyBlock[] = [];
  const dayStartMinutes = 7 * 60; // 07:00 local timetable start
  let cursor = 0;
  const pushBlock = (block: ScheduledStudyBlock) => {
    block.start_time = clock(dayStartMinutes, cursor);
    cursor += block.duration_minutes + EXAM_MODE_CONFIG_V1.break_duration_minutes;
    block.end_time = clock(dayStartMinutes, cursor - EXAM_MODE_CONFIG_V1.break_duration_minutes);
    blocks.push(block);
  };

  const makeBlock = (
    sub: SubjectSyllabusInput,
    ch: SyllabusChapterInput,
    duration: number,
  ): ScheduledStudyBlock => {
    let task_type: StudyBlockTaskType;
    let type_chip_bn: string;
    let type_chip_en: string;
    let why_sheet_reason: string;
    let why_sheet_reason_en: string;
    if (ch.status === "left") {
      task_type = "remaining_syllabus";
      type_chip_bn = "বাকি সিলেবাস";
      type_chip_en = "Remaining syllabus";
      why_sheet_reason = "বাকি সিলেবাস শেষ করতে এই অধ্যায়টি আগে ধরো।";
      why_sheet_reason_en = "Start with this chapter to finish the remaining syllabus.";
    } else if (ch.status === "partly" || (ch.mastery_score ?? 0.8) < 0.5) {
      const isMath = sub.subject_slug.includes("math");
      task_type = isMath ? "formula_pass" : "needs_practice";
      type_chip_bn = isMath ? "সূত্র ঝালাই" : "অনুশীলন";
      type_chip_en = isMath ? "Formula practice" : "Practice";
      why_sheet_reason = isMath
        ? "সূত্রগুলো নিজে হাতে লিখে অনুশীলন করো, তাহলে মনে থাকবে।"
        : "মূল ধারণাগুলো আবার অনুশীলন করে আয়ত্ত করো।";
      why_sheet_reason_en = isMath
        ? "Write the formulas by hand and practise them so they stick."
        : "Practise the core ideas again until they are mastered.";
    } else {
      task_type = "light_review";
      type_chip_bn = "রিভিশন";
      type_chip_en = "Revision";
      why_sheet_reason = "দ্রুত রিভিশন দিয়ে পড়া ঝালাই করো।";
      why_sheet_reason_en = "A quick revision to refresh what you studied.";
    }
    return {
      id: `blk_${sub.subject_slug}_${ch.topic_id || ch.number || ch.title_bn}`,
      subject_slug: sub.subject_slug,
      subject_name_bn: subjectNameBn(sub.subject_slug),
      subject_name_en: subjectNameEn(sub.subject_slug),
      chapter_title_bn: ch.title_bn,
      chapter_title_en: ch.title_en || ch.title_bn,
      chapter_number: ch.number,
      task_type,
      duration_minutes: duration,
      type_chip_bn,
      type_chip_en,
      why_sheet_reason: ch.why_sheet_reason || why_sheet_reason,
      why_sheet_reason_en,
      math_exercise_label: sub.subject_slug.includes("math")
        ? (ch.number ? `অনুশীলনী (অধ্যায় ${ch.number})` : "অনুশীলনী")
        : undefined,
    };
  };

  if (spilloverSubject && maxBlocks > 0) {
    const sub = (params.syllabus || []).find((s) => s.subject_slug === spilloverSubject);
    const weakCh = sub?.chapters.find((c) => (c.mastery_score ?? 1) < 0.5);
    if (sub && weakCh) pushBlock(makeBlock(sub, weakCh, spilloverMinutes));
  }

  for (const cand of candidates) {
    if (blocks.length >= maxBlocks) break;
    if (spilloverSubject && cand.sub.subject_slug === spilloverSubject) continue;
    pushBlock(makeBlock(cand.sub, cand.ch, blockMinutes));
  }

  // Freeze previously completed blocks (minimal-diff replan stability).
  if (params.frozenCompletedBlocks?.length) {
    const byId = new Map(blocks.map((b) => [b.id, b]));
    for (const frozen of params.frozenCompletedBlocks) {
      if (!frozen.is_completed) continue;
      const target = byId.get(frozen.id);
      if (target) {
        target.is_completed = true;
        target.is_frozen = true;
      }
    }
  }

  const gapSummaryEn = nextExam
    ? `Today's plan for the ${nextExam.subject_name_en || nextExam.subject_name_bn} exam — ${net.netHours} hours of study in total (sleep ${net.sleepHours} hours, preparation buffer ${net.bufferHours} hours)`
    : "Daily study plan";
  const gapSummary = nextExam
    ? `${nextExam.subject_name_bn} পরীক্ষার জন্য আজকের পরিকল্পনা — মোট ${toBengaliNumber(net.netHours)} ঘণ্টা পড়া (ঘুম ${toBengaliNumber(net.sleepHours)} ঘণ্টা, প্রস্তুতির বিরতি ${toBengaliNumber(net.bufferHours)} ঘণ্টা)`
    : "দৈনিক অধ্যয়ন পরিকল্পনা";

  return {
    next_exam: nextExam,
    hours_to_next_exam: gapHours,
    gap_tier,
    spillover_subject: spilloverSubject,
    gap_summary_line_bn: gapSummary,
    gap_summary_line_en: gapSummaryEn,
    sleep_hours: net.sleepHours,
    buffer_hours: net.bufferHours,
    net_study_hours: net.netHours,
    blocks,
    feasibility,
    feasibility_warning: feasibility.is_feasible
      ? undefined
      : {
          message_bn: `বাকি প্রায় ${toBengaliNumber(feasibility.required_hours)} ঘণ্টার সিলেবাস আছে, কিন্তু পরীক্ষার আগে হাতে প্রায় ${toBengaliNumber(feasibility.available_hours)} ঘণ্টা। একটি পথ বেছে নাও:`,
          message_en: `About ${feasibility.required_hours} hours of syllabus remain, but only about ${feasibility.available_hours} hours are left before the exam. Choose a path:`,
          options: feasibility.options,
        },
    phase,
  };
}
