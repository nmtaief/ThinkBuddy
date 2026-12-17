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
  is_weak?: boolean;
  is_focus?: boolean;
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
  items: DayScheduleItem[];
}

export function computeClientAllocation(params: {
  subjects?: Array<{ slug: string; name_bn: string }>;
  class_level?: number;
  dailyMinutes?: number;
  strategy?: RoutineStrategy;
  [key: string]: unknown;
}) {
  const days = [
    { id: "sat", bn: "শনিবার", en: "Saturday", weekend: false },
    { id: "sun", bn: "রবিবার", en: "Sunday", weekend: false },
    { id: "mon", bn: "সোমবার", en: "Monday", weekend: false },
    { id: "tue", bn: "মঙ্গলবার", en: "Tuesday", weekend: false },
    { id: "wed", bn: "বুধবার", en: "Wednesday", weekend: false },
    { id: "thu", bn: "বৃহস্পতিবার", en: "Thursday", weekend: false },
    { id: "fri", bn: "শুক্রবার", en: "Friday", weekend: true },
  ];
  const daily = params.dailyMinutes || 90;
  const subs =
    params.subjects && params.subjects.length > 0
      ? params.subjects
      : [{ slug: "math", name_bn: "সাধারণ গণিত" }];

  const plan_dataset: DayPlan[] = days.map((d, idx) => {
    const sub = subs[idx % subs.length];
    const studyMins = Math.round(daily * 0.75);
    const revMins = daily - studyMins;
    return {
      day_id: d.id,
      day_label_bn: d.bn,
      day_name_bn: d.bn,
      day_name_en: d.en,
      is_weekend: d.weekend,
      is_school_day: !d.weekend,
      school_status_label_bn: d.weekend ? "সাপ্তাহিক ছুটি" : "স্কুল দিবস",
      special_revision_block_minutes: d.weekend ? 45 : 0,
      daily_total_minutes: daily,
      daily_study_minutes: studyMins,
      daily_revision_minutes: revMins,
      items: [
        {
          subject_slug: sub.slug,
          subject_name_bn: sub.name_bn,
          total_minutes: daily,
          study_minutes: studyMins,
          revision_minutes: revMins,
        },
      ],
    };
  });

  return {
    plan_dataset,
    ai_review_status: "approved",
    ai_guidance_bn: "প্রতিদিন ৫০ মিনিট পড়া ও ১০ মিনিট বিরতি বজায় রাখো।",
    ai_guidance_en: "Maintain 50-minute study blocks with 10-minute breaks.",
    key_recommendations: ["দুর্বল অধ্যায়গুলোতে প্রতিদিন অন্তত ২৫% সময় রিভিশন দাও।"],
    feasibility_score: 0.9,
  };
}
