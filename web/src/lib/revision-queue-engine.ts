import { isSelectedTopic } from "@/lib/routine-sync";
export interface AuthenticRevisionItem {
  id: string;
  subject: string;
  subject_slug?: string;
  class_level?: number;
  chapter_number?: number;
  chapter_title: string;
  book_title: string;
  printed_page_start: number;
  printed_page_end: number;
  box: number;
  interval_days: number;
  is_due: boolean;
  due_date?: string;
  question: {
    question_bn: string;
    options_bn: string[];
    correctIndex: number;
    explanation_bn: string;
    textbook_page: number;
  };
}

const LADDER = [7, 16, 30, 45];

export function getActiveRevisionQueue(): AuthenticRevisionItem[] {
  // Real queue: topics scored in Syllabus & Routine / Quiz, with their
  // backend revision_due dates. Demo defaults only before any setup.
  if (typeof window !== "undefined") {
    try {
      const parse = (k: string) => { try { const v = JSON.parse(localStorage.getItem(k) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
      const scores = parse("tb_study_loop_scores");
      const topics = scores.length ? scores : parse("tb_study_loop_topics");
      const routine = parse("tb_study_loop_routine");
      const routineRevIds = new Set<string>((routine?.[0]?.tasks || [])
        .filter((t: any) => t.kind === "revision").map((t: any) => String(t.topic_id)));
      if (Array.isArray(topics) && topics.length > 0) {
        const today = new Date(); today.setHours(0, 0, 0, 0);
        return topics
          .filter((t: any) => t && isSelectedTopic(t) && (t.revision_due || (t.answered || 0) > 0 || routineRevIds.has(String(t.id))))
          .map((t: any) => {
            const step = Math.min(Math.max(t.revision_step || 0, 0), 3);
            const due = t.revision_due ? new Date(`${String(t.revision_due).slice(0, 10)}T00:00:00`) : null;
            return {
              id: String(t.id),
              subject: t.subject || "",
              subject_slug: t.subject_slug || undefined,
              class_level: Number(localStorage.getItem("tb_class_level")) || undefined,
              chapter_number: t.chapter_number || undefined,
              chapter_title: t.title || "",
              book_title: t.subject || "",
              // No invented pages: 0 hides the page citation.
              printed_page_start: 0,
              printed_page_end: 0,
              box: step + 1,
              interval_days: LADDER[step],
              // A future revision_due wins over a stale routine task:
              // a finished review must leave today's due queue even
              // though today's routine still lists the revision step.
              is_due: due ? due <= today : routineRevIds.has(String(t.id)),
              due_date: t.revision_due || undefined,
              question: {
                // Recall prompt; RevisionSessionView replaces this with
                // a real bank MCQ for the chapter when one exists.
                question_bn: `${t.title || ""} — মূল সংজ্ঞা/সূত্রটা নিজের ভাষায় বলো, তারপর উত্তর মিলিয়ে দেখো।`,
                options_bn: [],
                correctIndex: -1,
                explanation_bn: "Revision ladder: 7, 16, 30, 45 days.",
                textbook_page: 0,
              },
            } as AuthenticRevisionItem;
          })
          .sort((a, b) => Number(b.is_due) - Number(a.is_due));
      }
    } catch {}
  }
  return []; // no phantom subjects: empty state until setup/study
}

export function enqueueCompletedStudySession(_payload: unknown): void {
  // No-op client helper
}

export function recordRevisionReviewOutcome(id: string, isCorrect: boolean) {
  // Ladder 7/16/30/45 days = Boxes 1-4. Correct advances, wrong resets
  // to Box 1 (due in 7 days). Persists to the same scored topics
  // Progress reads, and ticks today's revision step on Today.
  const LADDER_DAYS = [7, 16, 30, 45];
  let oldBox = 1, newBox = 1;
  if (typeof window !== "undefined") {
    try {
      const topics = JSON.parse(localStorage.getItem("tb_study_loop_scores") || "[]");
      if (Array.isArray(topics)) {
        const t = topics.find((x: any) => String(x.id) === id);
        if (t) {
          oldBox = Math.min(4, (t.revision_step || 0) + 1);
          const step = isCorrect ? Math.min(3, (t.revision_step || 0) + 1) : 0;
          t.revision_step = step;
          const due = new Date(); due.setDate(due.getDate() + LADDER_DAYS[step]);
          t.revision_due = `${due.getFullYear()}-${String(due.getMonth()+1).padStart(2,"0")}-${String(due.getDate()).padStart(2,"0")}`;
          newBox = step + 1;
          localStorage.setItem("tb_study_loop_scores", JSON.stringify(topics));
          localStorage.setItem("tb_study_loop_topics", JSON.stringify(topics));
          // Tick today's revision task(s) for this topic on Today:
          // task ids are stable loop_<kind>_<topic_id>[_occurrence].
          try {
            const routine = JSON.parse(localStorage.getItem("tb_study_loop_routine") || "[]");
            const day = new Date();
            const key = `tb_completed_task_ids_${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
            const done = new Set<string>(JSON.parse(localStorage.getItem(key) || "[]"));
            let occ = 0;
            (routine?.[0]?.tasks || []).forEach((task: any) => {
              if (task.kind === "revision" && String(task.topic_id) === id) {
                occ += 1;
                done.add(occ > 1 ? `loop_revision_${id}_${occ}` : `loop_revision_${id}`);
              }
            });
            localStorage.setItem(key, JSON.stringify(Array.from(done)));
            localStorage.setItem("tb_completed_tasks_count", String(done.size));
          } catch {}
          window.dispatchEvent(new Event("tb_study_loop_updated"));
          window.dispatchEvent(new Event("tb_performance_updated"));
        }
      }
    } catch {}
  }
  return { transition: { id, oldBox, newBox,
    nextDueDate: new Date(Date.now() + LADDER_DAYS[newBox - 1] * 86400000).toISOString(), isCorrect } };
}
