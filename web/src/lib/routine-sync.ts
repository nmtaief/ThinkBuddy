import type { DayPlan, DayScheduleItem } from "@/lib/allocation-engine";

// ONE routine source: backend study-loop routine (scored topics, fixed
// formulas). Today (routine[0]), Plan (7 days) and wizard Step 5 all render
// this same routine — never a separately computed allocation schedule.
export interface LoopTask { topic_id: string; subject: string; subject_slug?: string; title: string; kind: string; minutes: number; score?: number; status?: string; reason?: string; part_id?: string | null; part_title?: string | null; part_index?: number | null; part_count?: number | null; note_ids?: string[]; part_minutes?: number | null; broad_points?: string[] }
export interface LoopDay { date: string; planned_minutes: number; exam_fortnight?: boolean; split_minutes?: Record<string, number>; tasks: LoopTask[] }
// Nightly AI review from the same study-loop payload (backend `nightly`).
export interface LoopNightly { last_run_date?: string | null; recommendation?: string | null; weak_subjects?: string[]; focus_subjects?: string[]; cost_bdt?: number | null }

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
      const slug = String(t.subject_slug || t.subject || "study").toLowerCase().replace(/\s+/g, "-");
      const item = bySubject.get(slug) || {
        subject_slug: slug, subject_name_bn: t.subject, subject_name_en: t.subject,
        total_minutes: 0, study_minutes: 0, revision_minutes: 0,
        is_weak: t.status === "weak" || t.status === "not_enough_data",
      };
      item.total_minutes += t.minutes || 0;
      if (t.kind === "revision") item.revision_minutes += t.minutes || 0;
      else if (t.kind === "quiz") item.quiz_minutes = (item.quiz_minutes || 0) + (t.minutes || 0);
      else if (t.kind === "homework") item.homework_minutes = (item.homework_minutes || 0) + (t.minutes || 0);
      else item.study_minutes += t.minutes || 0;
      bySubject.set(slug, item);
    }
    const items = Array.from(bySubject.values());
    const weekend = meta.day_id === "fri" || meta.day_id === "sat";
    return {
      day_id: meta.day_id, day_name_bn: meta.bn, day_name_en: meta.en,
      is_weekend: weekend, is_school_day: !weekend,
      school_status_label_bn: weekend ? "স্কুল বন্ধ (ছুটির দিন)" : "স্কুল দিন",
      special_revision_block_minutes: 0,
      daily_total_minutes: items.length ? items.reduce((a, i) => a + i.total_minutes, 0) : (day.planned_minutes || 0),
      daily_study_minutes: items.reduce((a, i) => a + i.study_minutes, 0),
      daily_revision_minutes: items.reduce((a, i) => a + i.revision_minutes, 0),
      daily_quiz_minutes: items.reduce((a, i) => a + (i.quiz_minutes || 0), 0),
      daily_homework_minutes: items.reduce((a, i) => a + (i.homework_minutes || 0), 0),
      items,
    };
  });
}

// Persist one loop payload everywhere (scores, routine, derived schedule)
// and notify Today/Plan/Progress/Revision to re-read the same data.
export function storeLoopPayload(json: any): void {
  if (typeof window === "undefined" || !json) return;
  let changed = false;
  const put = (k: string, v: string | null) => {
    if (localStorage.getItem(k) !== v) { changed = true; v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); }
  };
  try {
    if (Array.isArray(json.topics) && json.is_demo_sample) {
      // Demo attempts are not persisted server-side, so each sample
      // payload restarts from the seed. Keep local revision
      // transitions (later due date / higher step) instead of
      // resurrecting finished reviews in the queue.
      try {
        const local = JSON.parse(localStorage.getItem("tb_study_loop_scores") || "[]");
        const byId = new Map((Array.isArray(local) ? local : []).map((t: any) => [String(t.id), t]));
        json = { ...json, topics: json.topics.map((t: any) => {
          const l = byId.get(String(t.id));
          if (l && String(l.revision_due || "") > String(t.revision_due || "")) {
            return { ...t, revision_due: l.revision_due, revision_step: l.revision_step,
                     score: l.score, answered: l.answered, correct: l.correct };
          }
          return t;
        }) };
      } catch {}
    }
    if (Array.isArray(json.topics)) {
      // Selected subjects are the sync contract for Progress/Revision:
      // persist slugs + names so readers can drop unselected/stale rows.
      const slugs = Array.from(new Set(json.topics.map((t: any) => t.subject_slug).filter(Boolean)));
      const names = Array.from(new Set(json.topics.map((t: any) => t.subject).filter(Boolean)));
      put("tb_selected_subject_slugs", JSON.stringify(slugs));
      put("tb_selected_subject_names", JSON.stringify(names));
      put("tb_study_loop_scores", JSON.stringify(json.topics));
      put("tb_study_loop_topics", JSON.stringify(json.topics));
      // Overwrite any stale/fake exam syllabus with setup-derived truth.
      put("tb_exam_syllabus", JSON.stringify(syllabusFromTopics(json.topics)));
    }
    if (Array.isArray(json.routine)) {
      // Empty routine clears stale schedule (exam passed / setup reset).
      put("tb_study_loop_routine", json.routine.length ? JSON.stringify(json.routine) : null);
      put("tb_active_schedule", json.routine.length ? JSON.stringify(routineToSchedule(json.routine)) : null);
    }
    if ("nightly" in json) {
      put("tb_study_loop_nightly", json.nightly ? JSON.stringify(json.nightly) : null);
    }
    if (json.insights) put("tb_study_loop_insights", JSON.stringify(json.insights));
    if (json.today_completion) put("tb_today_completion", JSON.stringify(json.today_completion));
    const setup = json.setup || json;
    if (Array.isArray(setup?.selected_subject_slugs) && setup.selected_subject_slugs.length) {
      put("tb_selected_subject_slugs", JSON.stringify(setup.selected_subject_slugs));
    }
    if (setup?.routine_mixture) put("tb_routine_mixture", JSON.stringify(setup.routine_mixture));
    if (setup?.class_level) put("tb_class_level", String(setup.class_level));
    if (setup?.exam_date) put("tb_exam_date", String(setup.exam_date));
    if (setup?.daily_hours) put("tb_daily_hours", String(setup.daily_hours));
  } catch {}
  // Dispatch only on real change: unconditional dispatch made Progress
  // refetch -> store -> dispatch loop forever.
  if (changed) {
    window.dispatchEvent(new Event("tb_study_loop_updated"));
    window.dispatchEvent(new Event("tb_performance_updated"));
  }
}

export function selectedSubjectFilter(): { slugs: Set<string>; names: Set<string> } {
  try {
    return {
      slugs: new Set(JSON.parse(localStorage.getItem("tb_selected_subject_slugs") || "[]")),
      names: new Set(JSON.parse(localStorage.getItem("tb_selected_subject_names") || "[]")),
    };
  } catch { return { slugs: new Set(), names: new Set() }; }
}
export function isSelectedTopic(t: any): boolean {
  const { slugs, names } = selectedSubjectFilter();
  if (slugs.size === 0 && names.size === 0) return true; // legacy, pre-selection data
  return (t?.subject_slug && slugs.has(t.subject_slug)) || names.has(t?.subject);
}

// Syllabus Status derives ONLY from first-login setup topics (mark
// done/shaky/not_started) — never a hardcoded default list. Chapter
// number is the BOOK number from the backend (chapter_number); topic
// id suffixes are sequence indexes and are never shown as chapters.
export function syllabusFromTopics(topics: any[]): any[] {
  const by = new Map<string, any>();
  for (const t of Array.isArray(topics) ? topics : []) {
    if (!t) continue;
    const slug = String(t.subject_slug || t.subject || "study");
    if (!by.has(slug)) by.set(slug, {
      subject_slug: slug,
      subject_name_bn: t.subject_name_bn || (/[\u0980-\u09FF]/.test(String(t.subject || "")) ? t.subject : undefined),
      subject_name_en: t.subject_name_en || (!/[\u0980-\u09FF]/.test(String(t.subject || "")) ? t.subject : undefined),
      has_remaining_syllabus: false, chapters: [],
    });
    const sub = by.get(slug);
    if (sub.chapters.some((c: any) => c.topic_id && c.topic_id === String(t.id || ""))) continue;
    const num = Number(t.chapter_number) || undefined;
    const status = t.mark === "done" ? "covered" : t.mark === "shaky" ? "partly" : "left";
    if (status !== "covered") sub.has_remaining_syllabus = true;
    const title = String(t.title || "");
    sub.chapters.push({
      number: num,
      topic_id: String(t.id || ""),
      title_bn: t.title_bn || (/[\u0980-\u09FF]/.test(title) ? title : title),
      title_en: t.title_en || (!/[\u0980-\u09FF]/.test(title) ? title : undefined),
      status, estimated_hours: 2,
      mastery_score: Math.min(1, Math.max(0, (Number(t.score) || 0) / 100)),
    });
  }
  for (const s of by.values()) s.chapters.sort((a: any, b: any) => (a.number ?? 999) - (b.number ?? 999));
  return Array.from(by.values());
}
export function loadStoredSyllabus(): any[] {
  try {
    const topics = JSON.parse(localStorage.getItem("tb_study_loop_topics") || "[]");
    if (Array.isArray(topics) && topics.length) return syllabusFromTopics(topics);
  } catch {}
  return [];
}

export function loadStoredRoutine(): LoopDay[] {
  try {
    const raw = localStorage.getItem("tb_study_loop_routine");
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

export function loadStoredNightly(): LoopNightly | null {
  try {
    const raw = localStorage.getItem("tb_study_loop_nightly");
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch { return null; }
}
