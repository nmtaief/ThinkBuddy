import type { DayPlan, DayScheduleItem } from "@/lib/allocation-engine";

// ONE routine source: backend study-loop routine (scored topics, fixed
// formulas). Today (routine[0]), Plan (7 days) and wizard Step 5 all render
// this same routine — never a separately computed allocation schedule.
export interface LoopTask { topic_id: string; subject: string; title: string; kind: string; minutes: number; score?: number; status?: string; reason?: string }
export interface LoopDay { date: string; planned_minutes: number; exam_fortnight?: boolean; split_minutes?: Record<string, number>; tasks: LoopTask[] }

const DAYS = [
  { day_id: "sun", bn: "রবিবার", en: "Sunday" }, { day_id: "mon", bn: "সোমবার", en: "Monday" },
  { day_id: "tue", bn: "মঙ্গলবার", en: "Tuesday" }, { day_id: "wed", bn: "বুধবার", en: "Wednesday" },
  { day_id: "thu", bn: "বৃহস্পতিবার", en: "Thursday" }, { day_id: "fri", bn: "শুক্রবার", en: "Friday" },
  { day_id: "sat", bn: "শনিবার", en: "Saturday" },
];

export function routineToSchedule(routine: LoopDay[] | undefined | null): DayPlan[] {
  if (!Array.isArray(routine) || routine.length === 0) return [];
  return routine.map((day) => {
    const d = new Date(`${day.date}T00:00:00`);
    const meta = DAYS[d.getDay()] || DAYS[0];
    const bySubject = new Map<string, DayScheduleItem>();
    for (const t of day.tasks || []) {
      const slug = String(t.subject || "study").toLowerCase().replace(/\s+/g, "-");
      const item = bySubject.get(slug) || {
        subject_slug: slug, subject_name_bn: t.subject, subject_name_en: t.subject,
        total_minutes: 0, study_minutes: 0, revision_minutes: 0,
        is_weak: t.status === "weak" || t.status === "not_enough_data",
      };
      item.total_minutes += t.minutes || 0;
      if (t.kind === "revision") item.revision_minutes += t.minutes || 0;
      else item.study_minutes += t.minutes || 0; // study + quiz
      bySubject.set(slug, item);
    }
    const items = Array.from(bySubject.values());
    const weekend = meta.day_id === "fri" || meta.day_id === "sat";
    return {
      day_id: meta.day_id, day_name_bn: meta.bn, day_name_en: meta.en,
      is_weekend: weekend, is_school_day: !weekend,
      school_status_label_bn: weekend ? "স্কুল বন্ধ (ছুটির দিন)" : "স্কুল দিন",
      special_revision_block_minutes: 0,
      daily_total_minutes: items.reduce((a, i) => a + i.total_minutes, 0),
      daily_study_minutes: items.reduce((a, i) => a + i.study_minutes, 0),
      daily_revision_minutes: items.reduce((a, i) => a + i.revision_minutes, 0),
      items,
    };
  });
}

// Persist one loop payload everywhere (scores, routine, derived schedule)
// and notify Today/Plan/Progress/Revision to re-read the same data.
export function storeLoopPayload(json: any): void {
  if (typeof window === "undefined" || !json) return;
  try {
    if (Array.isArray(json.topics)) {
      localStorage.setItem("tb_study_loop_scores", JSON.stringify(json.topics));
      localStorage.setItem("tb_study_loop_topics", JSON.stringify(json.topics));
    }
    if (Array.isArray(json.routine) && json.routine.length > 0) {
      localStorage.setItem("tb_study_loop_routine", JSON.stringify(json.routine));
      localStorage.setItem("tb_active_schedule", JSON.stringify(routineToSchedule(json.routine)));
    }
    const setup = json.setup || json;
    if (setup?.exam_date) localStorage.setItem("tb_exam_date", String(setup.exam_date));
    if (setup?.daily_hours) localStorage.setItem("tb_daily_hours", String(setup.daily_hours));
  } catch {}
  window.dispatchEvent(new Event("tb_study_loop_updated"));
  window.dispatchEvent(new Event("tb_performance_updated"));
}

export function loadStoredRoutine(): LoopDay[] {
  try {
    const raw = localStorage.getItem("tb_study_loop_routine");
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}
