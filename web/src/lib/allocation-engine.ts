import { SubjectItem, ChapterItem } from "./curriculum-data";

export type RoutineStrategy = "all_daily" | "core_weak_daily" | "importance_weighted_rotation";

export interface SubjectAllocation {
  slug: string;
  name_bn: string;
  name_en: string;
  is_stem: boolean;
  is_weak: boolean;
  is_focus: boolean;
  priority: string;
  priority_multiplier: number;
  computed_weight: number;
  daily_study_minutes: number;
  daily_revision_minutes: number;
  daily_weakness_minutes: number;
  daily_total_minutes: number;
  total_estimated_hours_to_exam: number;
  recommended_sessions_per_week: number;
  revision_box_interval_days: number[];
  sessions_per_week: number;
  session_duration_minutes: number;
  days_schedule_label: string;
  is_daily_subject: boolean;
  chapter_breakdown: Array<{
    number: number;
    title_bn: string;
    title_en: string;
    status: string;
    estimated_hours: number;
    is_hard: boolean;
  }>;
}

export interface DayScheduleItem {
  subject_slug: string;
  subject_name_bn: string;
  subject_name_en: string;
  is_weak: boolean;
  is_focus: boolean;
  total_minutes: number;
  study_minutes: number;
  revision_minutes: number; // 25% of subject time
}

export interface DayPlan {
  day_id: "sat" | "sun" | "mon" | "tue" | "wed" | "thu" | "fri";
  day_name_bn: string;
  day_name_en: string;
  is_weekend: boolean; // Friday & Saturday
  is_school_day: boolean; // Sunday - Thursday
  school_status_label_bn: string; // "স্কুল বন্ধ (ছুটির দিন)" or "স্কুল ডে"
  special_revision_block_minutes: number; // 120 mins on Friday & Saturday (2 hr revision!)
  daily_total_minutes: number;
  daily_study_minutes: number;
  daily_revision_minutes: number;
  items: DayScheduleItem[];
}

export interface ClientAllocationSummary {
  class_level: number;
  group: string;
  exam_name: string;
  exam_date: string;
  days_remaining: number;
  daily_study_hours: number;
  daily_total_minutes: number;
  routine_strategy: RoutineStrategy;
  breakdown_shares: {
    new_study_minutes: number;
    spaced_revision_minutes: number;
    weakness_practice_minutes: number;
    quiz_minutes: number;
    new_study: number;
    spaced_revision: number;
    weakness_practice: number;
    quizzes: number;
  };
  subjects: SubjectAllocation[];
  total_allocated_minutes: number;
  final_revision_window_days: number;
  buffer_catchup_days: number;
  total_unread_chapters: number;
  total_completed_chapters: number;
  weekly_schedule: DayPlan[];
}

export interface AIReviewResult {
  plan_dataset: ClientAllocationSummary;
  ai_review_status: "optimal" | "balanced" | "intensive" | "needs_more_time";
  ai_guidance_bn: string;
  ai_guidance_en: string;
  key_recommendations: string[];
  feasibility_score: number;
}

export function computeClientAllocation(params: {
  class_level: number;
  group: string;
  catalogSubjects: SubjectItem[];
  selected_subject_slugs: string[];
  weak_subject_slugs: string[];
  focus_subject_slugs: string[];
  subject_priorities: Record<string, string>;
  chapter_statuses: Record<string, Record<number, string>>;
  daily_study_hours: number;
  exam_name: string;
  exam_date: string;
  routine_strategy?: RoutineStrategy;
}): AIReviewResult {
  const {
    class_level,
    group,
    catalogSubjects,
    selected_subject_slugs,
    weak_subject_slugs,
    focus_subject_slugs,
    subject_priorities,
    chapter_statuses,
    exam_name,
    exam_date,
    routine_strategy = "core_weak_daily",
  } = params;

  // Enforce rule: Minimum 3.0 hours (180 mins) per day
  const effectiveDailyHours = Math.max(3.0, params.daily_study_hours || 3.0);
  const totalDailyMins = Math.round(effectiveDailyHours * 60);

  const targetDate = new Date(exam_date || Date.now() + 60 * 86400000);
  const now = new Date();
  const diffTime = Math.max(1, targetDate.getTime() - now.getTime());
  const daysRemaining = Math.max(1, Math.ceil(diffTime / (1000 * 60 * 60 * 24)));

  const activeSubjects = catalogSubjects.filter((s) =>
    selected_subject_slugs.includes(s.slug)
  );
  const subs = activeSubjects.length > 0 ? activeSubjects : catalogSubjects;

  const budgetStudy = Math.round(totalDailyMins * 0.55);
  const budgetRevision = Math.round(totalDailyMins * 0.20);
  const budgetWeakness = Math.round(totalDailyMins * 0.15);
  const budgetQuiz = Math.max(0, totalDailyMins - (budgetStudy + budgetRevision + budgetWeakness));

  let totalUnread = 0;
  let totalCompleted = 0;

  // Compute weights
  const subjectWeights: Record<string, number> = {};
  subs.forEach((sub) => {
    let multiplier = 1.0;
    const prio = subject_priorities[sub.slug] || "normal";
    if (prio === "difficult") multiplier = 1.4;
    else if (prio === "main") multiplier = 1.2;

    const isWeak = weak_subject_slugs.includes(sub.slug);
    const isFocus = focus_subject_slugs.includes(sub.slug);

    if (isWeak) multiplier *= 1.4;
    if (isFocus) multiplier *= 1.2;

    const baseDiff = sub.base_difficulty || 1.0;
    subjectWeights[sub.slug] = baseDiff * multiplier;

    // Count chapter status (excluding chapters not in syllabus)
    const statusMap = chapter_statuses[sub.slug] || {};
    (sub.chapters || []).forEach((ch) => {
      const st = statusMap[ch.number] || "new";
      if (st === "excluded") {
        // Excluded from exam syllabus - don't count
      } else if (st === "completed") {
        totalCompleted += 1;
      } else {
        totalUnread += 1;
      }
    });
  });

  const sumWeights = Object.values(subjectWeights).reduce((a, b) => a + b, 0) || 1.0;

  // Sort subjects by weight descending
  const sortedSubs = [...subs].sort((a, b) => (subjectWeights[b.slug] || 1) - (subjectWeights[a.slug] || 1));

  let nonCoreAlternatingIndex = 0;

  const subjectsAllocated: SubjectAllocation[] = sortedSubs.map((sub) => {
    const w = subjectWeights[sub.slug] || 1.0;
    const share = w / sumWeights;
    const isWeak = weak_subject_slugs.includes(sub.slug);
    const isFocus = focus_subject_slugs.includes(sub.slug);
    const isCore = isWeak || isFocus || sub.is_stem || w >= 1.3;
    const prio = subject_priorities[sub.slug] || "normal";

    let sessionsPerWeek = 7;
    let sessionDuration = 30;
    let daysLabel = "প্রতিদিন (৭ দিন)";
    let isDaily = true;

    // Routine Combination Options
    if (routine_strategy === "all_daily") {
      // Option 1: All subjects studied everyday
      // Enforce 30 min minimum per subject
      sessionsPerWeek = 7;
      isDaily = true;
      daysLabel = "প্রতিদিন (৭ দিন)";
      const rawMins = Math.round(totalDailyMins * share);
      sessionDuration = Math.max(30, rawMins);
    } else if (routine_strategy === "core_weak_daily") {
      // Option 2 (Recommended): Main, focus & weak subjects everyday, others alternating
      if (isCore) {
        sessionsPerWeek = 7;
        isDaily = true;
        daysLabel = "প্রতিদিন (রোজ)";
        // High core allocation: 45 to 60+ mins
        sessionDuration = Math.max(45, Math.round(totalDailyMins * 0.32));
      } else {
        // Rotate between Group A (Sat, Mon, Wed = 3 days) and Group B (Sun, Tue, Thu = 3 days)
        const isGroupA = nonCoreAlternatingIndex % 2 === 0;
        nonCoreAlternatingIndex++;
        sessionsPerWeek = 3;
        isDaily = false;
        daysLabel = isGroupA ? "শনি-সোম-বুধ (৩ দিন)" : "রবি-মঙ্গল-বৃহ (৩ দিন)";
        // When studied on its day, gets a solid 35-45 minutes (never less than 30 min!)
        sessionDuration = Math.max(30, Math.round(35 + (w - 1.0) * 15));
      }
    } else {
      // Option 3: Generally important subjects more, others less (Importance-weighted rotation)
      if (isWeak || w >= 1.5) {
        sessionsPerWeek = 5;
        isDaily = false;
        daysLabel = "সপ্তাহে ৫ দিন (গভীর ফোকাস)";
        sessionDuration = Math.max(50, Math.round(55 + (w - 1.5) * 20));
      } else if (isCore || w >= 1.2) {
        sessionsPerWeek = 4;
        isDaily = false;
        daysLabel = "সপ্তাহে ৪ দিন";
        sessionDuration = Math.max(40, Math.round(40 + (w - 1.2) * 15));
      } else {
        sessionsPerWeek = 2;
        isDaily = false;
        daysLabel = "সপ্তাহে ২ দিন";
        sessionDuration = 30; // 30 min minimum
      }
    }

    // Daily average breakdown
    const dailyStudy = Math.max(15, Math.round((sessionDuration * sessionsPerWeek) / 7 * 0.65));
    const dailyRev = Math.max(10, Math.round((sessionDuration * sessionsPerWeek) / 7 * 0.25));
    const dailyWeak = isWeak ? Math.max(10, Math.round((sessionDuration * sessionsPerWeek) / 7 * 0.10)) : 0;
    const dailyTotal = Math.round((sessionDuration * sessionsPerWeek) / 7);

    const statusMap = chapter_statuses[sub.slug] || {};
    const chapterBreakdown = (sub.chapters || []).map((ch) => ({
      number: ch.number,
      title_bn: ch.title_bn,
      title_en: ch.title_en,
      status: statusMap[ch.number] || "new",
      estimated_hours: statusMap[ch.number] === "excluded" ? 0 : (ch.estimated_study_hours || 5.0),
      is_hard: ch.is_hard || false,
    }));

    return {
      slug: sub.slug,
      name_bn: sub.name_bn,
      name_en: sub.name_en,
      is_stem: sub.is_stem,
      is_weak: isWeak,
      is_focus: isFocus,
      priority: prio,
      priority_multiplier: prio === "difficult" ? 1.4 : prio === "main" ? 1.2 : 1.0,
      computed_weight: Math.round(w * 100) / 100,
      daily_study_minutes: dailyStudy,
      daily_revision_minutes: dailyRev,
      daily_weakness_minutes: dailyWeak,
      daily_total_minutes: dailyTotal,
      total_estimated_hours_to_exam: Math.round((dailyTotal / 60) * daysRemaining * 10) / 10,
      recommended_sessions_per_week: sessionsPerWeek,
      revision_box_interval_days: isWeak ? [1, 2, 5, 10] : [1, 3, 7, 14],
      sessions_per_week: sessionsPerWeek,
      session_duration_minutes: sessionDuration,
      days_schedule_label: daysLabel,
      is_daily_subject: isDaily,
      chapter_breakdown: chapterBreakdown,
    };
  });

  // Generate Day-by-Day Routine (Saturday to Friday)
  // Friday & Saturday: Weekend / No School -> 2 hr (120m) Spaced Revision block
  // Sunday to Thursday: School Days -> 3 subjects/day, strictly 25% of time for revision, >=30m per subject
  const daysMeta: Array<{
    day_id: "sat" | "sun" | "mon" | "tue" | "wed" | "thu" | "fri";
    name_bn: string;
    name_en: string;
    is_weekend: boolean;
  }> = [
    { day_id: "sat", name_bn: "শনিবার", name_en: "Saturday", is_weekend: true },
    { day_id: "sun", name_bn: "রবিবার", name_en: "Sunday", is_weekend: false },
    { day_id: "mon", name_bn: "সোমবার", name_en: "Monday", is_weekend: false },
    { day_id: "tue", name_bn: "মঙ্গলবার", name_en: "Tuesday", is_weekend: false },
    { day_id: "wed", name_bn: "বুধবার", name_en: "Wednesday", is_weekend: false },
    { day_id: "thu", name_bn: "বৃহস্পতিবার", name_en: "Thursday", is_weekend: false },
    { day_id: "fri", name_bn: "শুক্রবার", name_en: "Friday", is_weekend: true },
  ];

  const coreSubs = subjectsAllocated.filter((s) => s.is_weak || s.is_focus || s.is_stem);
  const secSubs = subjectsAllocated.filter((s) => !s.is_weak && !s.is_focus && !s.is_stem);
  const effectiveCore = coreSubs.length > 0 ? coreSubs : subjectsAllocated.slice(0, 2);
  const effectiveSecondary = secSubs.length > 0 ? secSubs : subjectsAllocated.slice(2);

  const weekdayTargetMins = Math.max(180, totalDailyMins);

  const weeklySchedule: DayPlan[] = daysMeta.map((d, dIdx) => {
    const isWk = d.is_weekend;
    const specRev = isWk ? 120 : 0; // 2 hours (120 mins) revision on Friday & Saturday

    let daySubs: SubjectAllocation[] = [];
    if (isWk) {
      // Weekend: 2 subjects + 2 hr revision block
      const c = effectiveCore[dIdx % effectiveCore.length];
      const s = effectiveSecondary.length > 0
        ? effectiveSecondary[dIdx % effectiveSecondary.length]
        : effectiveCore[(dIdx + 1) % effectiveCore.length];
      daySubs = [c, s].filter(Boolean);
    } else {
      // Weekday (School Day): exactly 3 subjects (NEVER all subjects!)
      const c1 = effectiveCore[dIdx % effectiveCore.length];
      const c2 = effectiveCore[(dIdx + 1) % effectiveCore.length];
      const s1 = effectiveSecondary.length > 0
        ? effectiveSecondary[dIdx % effectiveSecondary.length]
        : effectiveCore[(dIdx + 2) % effectiveCore.length];
      const seen = new Set<string>();
      [c1, s1, c2].forEach((sub) => {
        if (sub && !seen.has(sub.slug)) {
          seen.add(sub.slug);
          daySubs.push(sub);
        }
      });
      for (const sub of subjectsAllocated) {
        if (daySubs.length >= 3) break;
        if (!seen.has(sub.slug)) {
          seen.add(sub.slug);
          daySubs.push(sub);
        }
      }
    }

    const availMins = isWk ? Math.max(90, weekdayTargetMins - specRev) : weekdayTargetMins;
    const baseMins = Math.max(30, Math.floor(availMins / Math.max(1, daySubs.length)));

    let dayStudyTotal = 0;
    let dayRevTotal = specRev;

    const dayItems: DayScheduleItem[] = daySubs.map((sub) => {
      let subTotal = baseMins + (sub.is_weak ? 15 : 0);
      subTotal = Math.max(30, subTotal);

      // Rule: strictly 25% of subject time is for revision, 75% for new study
      const revM = Math.max(8, Math.round(subTotal * 0.25));
      const studyM = Math.max(22, subTotal - revM);

      dayStudyTotal += studyM;
      dayRevTotal += revM;

      return {
        subject_slug: sub.slug,
        subject_name_bn: sub.name_bn,
        subject_name_en: sub.name_en,
        is_weak: sub.is_weak,
        is_focus: sub.is_focus,
        total_minutes: studyM + revM,
        study_minutes: studyM,
        revision_minutes: revM,
      };
    });

    return {
      day_id: d.day_id,
      day_name_bn: d.name_bn,
      day_name_en: d.name_en,
      is_weekend: isWk,
      is_school_day: !isWk,
      school_status_label_bn: isWk ? "স্কুল বন্ধ (ছুটির দিন)" : "স্কুল ডে",
      special_revision_block_minutes: specRev,
      daily_total_minutes: dayStudyTotal + dayRevTotal,
      daily_study_minutes: dayStudyTotal,
      daily_revision_minutes: dayRevTotal,
      items: dayItems,
    };
  });

  const dataset: ClientAllocationSummary = {
    class_level,
    group,
    exam_name,
    exam_date,
    days_remaining: daysRemaining,
    daily_study_hours: effectiveDailyHours,
    daily_total_minutes: totalDailyMins,
    routine_strategy,
    breakdown_shares: {
      new_study_minutes: budgetStudy,
      spaced_revision_minutes: budgetRevision,
      weakness_practice_minutes: budgetWeakness,
      quiz_minutes: budgetQuiz,
      new_study: budgetStudy,
      spaced_revision: budgetRevision,
      weakness_practice: budgetWeakness,
      quizzes: budgetQuiz,
    },
    subjects: subjectsAllocated,
    total_allocated_minutes: subjectsAllocated.reduce((acc, s) => acc + s.daily_total_minutes, 0),
    final_revision_window_days: Math.max(7, Math.round(daysRemaining * 0.15)),
    buffer_catchup_days: Math.max(3, Math.round(daysRemaining * 0.08)),
    total_unread_chapters: totalUnread,
    total_completed_chapters: totalCompleted,
    weekly_schedule: weeklySchedule,
  };

  // AI Feasibility review
  const totalAvailableHours = daysRemaining * effectiveDailyHours;
  const hoursPerChapter = totalUnread > 0 ? totalAvailableHours / totalUnread : 10.0;
  const weeksRemaining = Math.max(1, daysRemaining / 7);
  const chaptersPerWeek = totalUnread > 0 ? (totalUnread / weeksRemaining).toFixed(1) : "0";

  let aiStatus: "optimal" | "balanced" | "intensive" | "needs_more_time" = "balanced";
  let feasibilityScore = 0.85;

  if (hoursPerChapter >= 5.0) {
    aiStatus = "optimal";
    feasibilityScore = 0.95;
  } else if (hoursPerChapter >= 3.0) {
    aiStatus = "balanced";
    feasibilityScore = 0.85;
  } else if (hoursPerChapter >= 1.5) {
    aiStatus = "intensive";
    feasibilityScore = 0.65;
  } else {
    aiStatus = "needs_more_time";
    feasibilityScore = 0.45;
  }

  const keyRecs: string[] = [];
  if (routine_strategy === "core_weak_daily") {
    keyRecs.push("রুটিন মোড: প্রধান ও দুর্বল বিষয় প্রতিদিন গভীর মনোযোগে (৪৫-৬০ মি) পড়া হবে; অন্য বিষয়গুলো সপ্তাহে ৩ দিন অল্টারনেট রোটেশনে থাকবে।");
  } else if (routine_strategy === "importance_weighted_rotation") {
    keyRecs.push("রুটিন মোড: গভীর ফোকাস রোটেশন—কঠিন বিষয় সপ্তাহে ৫ দিন, অন্য বিষয়গুলো ২-৩ দিন; প্রতিটি সেশন কমপক্ষে ৩০-৫০ মিনিট।");
  } else {
    keyRecs.push("রুটিন মোড: প্রতিদিন সব বিষয়—প্রতিটি বিষয়ে প্রতিদিন ন্যূনতম ৩০ মিনিট বরাদ্দ।");
  }

  if (totalUnread > 0) {
    keyRecs.push(`নতুন পড়ার গতি: প্রতি সপ্তাহে গড়ে ${chaptersPerWeek}টি নতুন অধ্যায় সম্পন্ন করার লক্ষ্য নির্ধারণ করা হয়েছে।`);
  }
  if (totalCompleted > 0) {
    keyRecs.push(`স্পেসড রিভিশন: পড়া শেষ হওয়া ${totalCompleted}টি অধ্যায় ভুলে যাওয়া রোধে ১, ৩ ও ৭ দিনের বিরতিতে লাইটনার বক্সে রিভিশন দেওয়া হবে।`);
  }
  subjectsAllocated.forEach((s) => {
    if (s.is_weak) {
      keyRecs.push(`${s.name_bn}: দুর্বল বিষয় হওয়ায় প্রতিদিন ${s.session_duration_minutes} মিনিট সময় (+৪০% অতিরিক্ত সময়) বরাদ্দ করা হয়েছে।`);
    }
  });

  let guidanceBn = "";
  let guidanceEn = "";

  if (aiStatus === "optimal") {
    guidanceBn = `তোমার পরীক্ষার বাকি ${daysRemaining} দিন এবং মোট ${totalUnread}টি নতুন অধ্যায় রয়েছে। দৈনিক ${effectiveDailyHours} ঘণ্টা পড়াশোনা (প্রতি বিষয়ে ন্যূনতম ৩০ মিনিট) তোমার জন্য একদম পারফেক্ট ও রিল্যাক্সড পেসিং! প্রতিটি বিষয়ে নতুন পড়ার পাশাপাশি নিয়মিত স্পেসড রিভিশন রাখার ফলে পরীক্ষার আগে কোনো অতিরিক্ত মানসিক চাপ থাকবে না।`;
    guidanceEn = `With ${daysRemaining} days remaining and ${totalUnread} unread chapters, studying ${effectiveDailyHours} hours daily (minimum 30 mins per session) provides an optimal pace. You have ample time for both deep conceptual mastery and Leitner spaced repetition.`;
  } else if (aiStatus === "balanced") {
    guidanceBn = `তোমার সময়সূচি বেশ ভারসাম্যপূর্ণ। কোনো বিষয়ে ৩০ মিনিটের কম সময় দেওয়া হয়নি যাতে পর্যাপ্ত মনোযোগ পাওয়া যায়। পরীক্ষার আগে সিলেবাস শেষ করতে প্রতি সপ্তাহে প্রায় ${chaptersPerWeek}টি অধ্যায় শেষ করতে হবে। দুর্বল চিহ্নিত অধ্যায়গুলোতে শুরুতে বাড়তি মনোযোগ দাও এবং শেষ ১৫ দিন শুধু মডেল টেস্ট ও রিভিশনের জন্য সংরক্ষণ করো।`;
    guidanceEn = `Your schedule is well-balanced with minimum 30 minutes per subject. Aim to complete approximately ${chaptersPerWeek} chapters per week. Prioritize your declared weak chapters first, reserving the final 15% of days exclusively for mock tests and revision.`;
  } else {
    guidanceBn = `পরীক্ষার বাকি সময় (${daysRemaining} দিন) অনুযায়ী তোমার পড়া বাকি থাকা অধ্যায়ের সংখ্যা বেশি (${totalUnread}টি)। আমরা তোমার প্ল্যানে নতুন পড়ার গতি বৃদ্ধি করেছি। সম্ভব হলে দৈনিক পড়ার সময় আরও ৩০-৪৫ মিনিট বাড়ালে ফলাফল আরও ভালো হবে।`;
    guidanceEn = `Given ${daysRemaining} days remaining, completing ${totalUnread} chapters is an intensive goal. We have accelerated your new study slots. If possible, consider adding 30-45 minutes to your daily study budget.`;
  }

  return {
    plan_dataset: dataset,
    ai_review_status: aiStatus,
    ai_guidance_bn: guidanceBn,
    ai_guidance_en: guidanceEn,
    key_recommendations: keyRecs,
    feasibility_score: feasibilityScore,
  };
}
