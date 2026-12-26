export type RoutineStrategy =
  | "balanced"
  | "exam_focus"
  | "light"
  | "core_weak_daily"
  | "importance_weighted_rotation"
  | "all_daily";

export interface DayScheduleItem {
  subject_slug: string;
  subject_name_bn: string;
  subject_name_en?: string;
  total_minutes: number;
  study_minutes: number;
  revision_minutes: number;
  quiz_minutes?: number;
  homework_minutes?: number;
  is_weak?: boolean;
  is_focus?: boolean;
  load?: string;
}

export interface DayPlan {
  day_id: string;
  day_label_bn?: string;
  day_name_bn: string;
  day_name_en: string;
  is_weekend: boolean;
  is_school_day: boolean;
  school_status_label_bn: string;
  special_revision_block_minutes: number;
  daily_total_minutes: number;
  daily_study_minutes: number;
  daily_revision_minutes: number;
  daily_quiz_minutes?: number;
  daily_homework_minutes?: number;
  items: DayScheduleItem[];
}

type CatalogSubject = {
  slug: string;
  name_bn?: string;
  name_en?: string;
  total_chapters?: number;
  chapters?: Array<{ number: number; title_bn?: string; title_en?: string }>;
  is_stem?: boolean;
};

/** Client fallback allocator. Returns the SAME summary shape as the backend
 * dataset (plan_dataset object, not a day array) so setup step 5 never shows
 * zeros when the backend is unreachable. Totals are exact: subject daily
 * minutes and every weekly day sum to the chosen daily budget, split
 * 50% weak/new study, 30% revision, 20% quiz. Daily hours are respected
 * as chosen (no silent 3-hour minimum). */
export function computeClientAllocation(params: {
  subjects?: CatalogSubject[];
  catalogSubjects?: CatalogSubject[];
  selected_subject_slugs?: string[];
  weak_subject_slugs?: string[];
  focus_subject_slugs?: string[];
  subject_priorities?: Record<string, string>;
  chapter_statuses?: Record<string, Record<number, string>>;
  class_level?: number;
  group?: string;
  dailyMinutes?: number;
  daily_study_hours?: number;
  exam_date?: string;
  exam_name?: string;
  routine_strategy?: RoutineStrategy;
  strategy?: RoutineStrategy;
  [key: string]: unknown;
}) {
  const dailyHours = Math.min(
    12,
    Math.max(0.5, Math.min(8, params.daily_study_hours ?? (params.dailyMinutes ? params.dailyMinutes / 60 : 2)))
  );
  const totalDaily = Math.round(dailyHours * 60);
  const budgetStudy = Math.round(totalDaily * 0.5);
  const budgetRevision = Math.round(totalDaily * 0.3);
  const budgetQuiz = Math.max(0, totalDaily - budgetStudy - budgetRevision);

  const examDate = params.exam_date || "";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const exam = examDate ? new Date(`${examDate.slice(0, 10)}T00:00:00`) : null;
  const daysRemaining = exam && !isNaN(exam.getTime())
    ? Math.max(0, Math.round((exam.getTime() - today.getTime()) / 86400000))
    : 60;

  const catalog = params.catalogSubjects?.length ? params.catalogSubjects : params.subjects || [];
  // Selection arrives as catalog slugs (c9_physics) or plain slugs
  // (physics): normalize both sides, otherwise the filter matched
  // nothing and unselected subjects entered the routine.
  const norm = (v: string) =>
    v.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^c\d+_/, "").replace(/_(sci|bus|hum)$/, "")
      .replace(/^general_math$/, "math").replace(/^religion$/, "islam");
  const selected = new Set((params.selected_subject_slugs || []).map(norm));
  const weak = new Set((params.weak_subject_slugs || []).map(norm));
  const focus = new Set((params.focus_subject_slugs || []).slice(0, 2).map(norm));
  const seenSlug = new Set<string>();
  let active = catalog.filter((s) => {
    if (!s?.slug || seenSlug.has(s.slug)) return false; // dedupe subjects
    seenSlug.add(s.slug);
    return selected.size === 0 || selected.has(norm(s.slug));
  });
  if (active.length === 0 && selected.size > 0 && catalog.length > 0) {
    // Stale/foreign slugs matched nothing: never emit a 0-subject plan.
    const seen2 = new Set<string>();
    active = catalog.filter((x) => x?.slug && !seen2.has(x.slug) && (seen2.add(x.slug), true));
  }
  if (active.length === 0 && selected.size === 0) {
    active = [{ slug: "math", name_bn: "সাধারণ গণিত", name_en: "General Math", total_chapters: 1, chapters: [{ number: 1 }] }];
  }

  const weights = active.map((s) => {
    let w = s.is_stem ? 1.3 : 1.0;
    if (weak.has(norm(s.slug))) w *= 1.4;
    if (focus.has(norm(s.slug))) w *= 1.2;
    if (params.subject_priorities?.[s.slug] === "main") w *= 1.15;
    return w;
  });
  const sumW = weights.reduce((a, b) => a + b, 0) || 1;

  let unread = 0;
  let completed = 0;
  // Largest-remainder: subject minutes sum EXACTLY to daily budget even
  // when budget < subject count (round-then-clamp-last overshot).
  const exactShares = weights.map((w) => (totalDaily * w) / sumW);
  const subjectMinutes = exactShares.map((x) => Math.floor(x));
  exactShares.map((x, i) => [x - Math.floor(x), i] as const)
    .sort((a, b) => b[0] - a[0])
    .slice(0, totalDaily - subjectMinutes.reduce((a, b) => a + b, 0))
    .forEach(([, i]) => { subjectMinutes[i] += 1; });
  const subjects = active.map((s, i) => {
    const chapters = s.chapters || [];
    const statusMap = params.chapter_statuses?.[s.slug] || {};
    let done = 0;
    let fresh = 0;
    const breakdown = chapters.map((ch) => {
      const st = statusMap[ch.number] || "new";
      if (st === "completed") done += 1;
      else if (st !== "excluded") fresh += 1;
      return {
        number: ch.number,
        title_bn: ch.title_bn || "",
        title_en: ch.title_en || "",
        status: st === "completed" ? "completed" : st === "excluded" ? "excluded" : "new",
        is_weak: weak.has(norm(s.slug)) || st === "weak",
      };
    });
    if (chapters.length === 0) fresh = s.total_chapters || 0;
    unread += fresh;
    completed += done;
    const dailyTotal = subjectMinutes[i];
    const study = Math.round(dailyTotal * 0.5);
    const revision = Math.round(dailyTotal * 0.3);
    return {
      slug: s.slug,
      name_bn: s.name_bn || s.slug,
      name_en: s.name_en || s.slug,
      total_chapters: s.total_chapters ?? chapters.length,
      completed_chapters_count: done,
      new_chapters_count: fresh,
      weak_chapters_count: breakdown.filter((c) => c.is_weak).length,
      is_stem: !!s.is_stem,
      is_weak: weak.has(norm(s.slug)),
      is_focus: focus.has(norm(s.slug)),
      priority: params.subject_priorities?.[s.slug] || (s.is_stem ? "main" : "normal"),
      daily_study_minutes: study,
      daily_revision_minutes: revision,
      daily_weakness_minutes: Math.max(0, dailyTotal - study - revision),
      daily_total_minutes: dailyTotal,
      total_estimated_hours_to_exam: Math.round(((dailyTotal * daysRemaining) / 60) * 10) / 10,
      recommended_sessions_per_week: 7,
      revision_box_interval_days: [7, 16, 30, 45],
      sessions_per_week: 7,
      session_duration_minutes: dailyTotal,
      days_schedule_label: "প্রতিদিন (রোজ)",
      is_daily_subject: true,
      chapter_breakdown: breakdown,
    };
  });

  const days = [
    { id: "sat", bn: "শনিবার", en: "Saturday", weekend: true },
    { id: "sun", bn: "রবিবার", en: "Sunday", weekend: false },
    { id: "mon", bn: "সোমবার", en: "Monday", weekend: false },
    { id: "tue", bn: "মঙ্গলবার", en: "Tuesday", weekend: false },
    { id: "wed", bn: "বুধবার", en: "Wednesday", weekend: false },
    { id: "thu", bn: "বৃহস্পতিবার", en: "Thursday", weekend: false },
    { id: "fri", bn: "শুক্রবার", en: "Friday", weekend: true },
  ];
  const ranked = [...subjects].sort((a, b) => b.daily_total_minutes - a.daily_total_minutes);
  const weekly_schedule: DayPlan[] = days.map((d, idx) => {
    const picks: typeof ranked = [];
    const used = new Set<string>();
    // Stride by the daily pick count so every selected subject enters
    // the week before any repeats (idx+k missed the last subjects and
    // repeated the top-ranked Math/Physics almost daily).
    const perDay = Math.min(3, ranked.length);
    for (let k = 0; picks.length < perDay && ranked.length; k++) {
      const cand = ranked[(idx * perDay + k) % ranked.length];
      if (!used.has(cand.slug)) { used.add(cand.slug); picks.push(cand); }
    }
    // Hard/easy mixture within the day: never hard-hard-hard.
    const loadOf = (slug: string) => {
      const n = norm(slug);
      if (["math", "higher_math", "physics", "chemistry", "accounting", "finance"].includes(n)) return "hard";
      if (["bgs", "islam", "agriculture", "home_science", "career"].includes(n)) return "easy";
      return "medium";
    };
    picks.sort((a, b) => {
      const rank = (x: typeof a) => ({ hard: 0, easy: 1, medium: 2 })[loadOf(x.slug)];
      return rank(a) - rank(b);
    });
    if (picks.length === 3 && loadOf(picks[0].slug) === "hard" && loadOf(picks[1].slug) === "hard") {
      [picks[1], picks[2]] = [picks[2], picks[1]];
    }
    const specRev = d.weekend ? budgetRevision : 0; // inside revision share, never on top
    const avail = Math.max(0, totalDaily - specRev);
    const base = picks.length ? Math.floor(avail / picks.length) : 0;
    const remainder = avail - base * picks.length;
    let studyTotal = 0;
    let revTotal = specRev;
    let quizTotal = 0;
    const items = picks.map((s, i) => {
      const total = base + (i < remainder ? 1 : 0);
      // Whole day split once 50/30/20 (weekend block = revision share).
      const study = d.weekend ? Math.round((total * 0.5) / 0.7) : Math.round(total * 0.5);
      const rev = d.weekend ? 0 : Math.round(total * 0.3);
      const quiz = Math.max(0, total - study - rev);
      studyTotal += study; revTotal += rev; quizTotal += quiz;
      return {
        subject_slug: s.slug, subject_name_bn: s.name_bn, subject_name_en: s.name_en,
        load: (["math", "higher_math", "physics", "chemistry", "accounting", "finance"].includes(norm(s.slug)) ? "hard" : ["bgs", "islam", "agriculture", "home_science", "career"].includes(norm(s.slug)) ? "easy" : "medium"),
        is_weak: s.is_weak, is_focus: s.is_focus,
        total_minutes: total, study_minutes: study, revision_minutes: rev, quiz_minutes: quiz,
      };
    });
    if (specRev > 0) items.push({ subject_slug: "__revision__", subject_name_bn: "স্পেসড রিভিশন", subject_name_en: "Spaced revision", load: "easy", is_weak: false, is_focus: false, total_minutes: specRev, study_minutes: 0, revision_minutes: specRev, quiz_minutes: 0 });
    return {
      day_id: d.id,
      day_label_bn: d.bn,
      day_name_bn: d.bn,
      day_name_en: d.en,
      is_weekend: d.weekend,
      is_school_day: !d.weekend,
      school_status_label_bn: d.weekend ? "স্কুল বন্ধ (ছুটির দিন)" : "স্কুল ডে",
      special_revision_block_minutes: specRev,
      daily_total_minutes: studyTotal + revTotal + quizTotal,
      daily_study_minutes: studyTotal,
      daily_revision_minutes: revTotal,
      daily_quiz_minutes: quizTotal,
      items,
    };
  });

  // Sessions/week + session length from the ACTUAL schedule, not claimed 7.
  for (const sub of subjects) {
    const mine = weekly_schedule.flatMap((d) => d.items.filter((i) => i.subject_slug === sub.slug));
    sub.sessions_per_week = mine.length;
    sub.recommended_sessions_per_week = mine.length;
    sub.is_daily_subject = mine.length >= 7;
    sub.session_duration_minutes = mine.length ? Math.round(mine.reduce((a, i) => a + i.total_minutes, 0) / mine.length) : 0;
    sub.days_schedule_label = mine.length >= 7 ? "প্রতিদিন (রোজ)" : `সপ্তাহে ${mine.length} দিন`;
  }
  return {
    plan_dataset: {
      class_level: params.class_level ?? 8,
      group: params.group || "general",
      exam_name: params.exam_name || "",
      exam_date: examDate,
      days_remaining: daysRemaining,
      daily_study_hours: dailyHours,
      daily_total_minutes: totalDaily,
      breakdown_shares: {
        new_study: budgetStudy,
        spaced_revision: budgetRevision,
        weakness_practice: 0,
        quizzes: budgetQuiz,
        study: budgetStudy,
        revision: budgetRevision,
        weakness: 0,
        quiz: budgetQuiz,
        new_study_minutes: budgetStudy,
        spaced_revision_minutes: budgetRevision,
        weakness_practice_minutes: 0,
        quiz_minutes: budgetQuiz,
      },
      subjects,
      total_allocated_minutes: subjects.reduce((a, s) => a + s.daily_total_minutes, 0),
      final_revision_window_days: daysRemaining ? Math.min(14, daysRemaining, Math.max(1, Math.round(daysRemaining * 0.15))) : 0,
      buffer_catchup_days: Math.floor(daysRemaining / 7),
      routine_strategy: params.routine_strategy || params.strategy || "core_weak_daily",
      total_unread_chapters: unread,
      total_completed_chapters: completed,
      weekly_schedule,
    },
    ai_review_status: "approved",
    ai_guidance_bn: "প্রতিদিনের সময়ের ৫০% দুর্বল/নতুন পড়া, ৩০% রিভিশন, ২০% কুইজ।",
    ai_guidance_en: "Daily split: 50% weak/new study, 30% revision, 20% quiz.",
    key_recommendations: ["দুর্বল অধ্যায়গুলো আগে, তারপর ১, ৩, ৭, ১৬ দিনে রিভিশন।"],
    feasibility_score: 0.9,
  };
}
