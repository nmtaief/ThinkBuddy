export interface AuthenticRevisionItem {
  id: string;
  subject: string;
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

const DEFAULT_QUEUE: AuthenticRevisionItem[] = [
  {
    id: "rev_math_1",
    subject: "সাধারণ গণিত",
    chapter_title: "অধ্যায় ১: প্যাটার্ন",
    book_title: "অষ্টম শ্রেণি গণিত (NCTB)",
    printed_page_start: 1,
    printed_page_end: 5,
    box: 2,
    interval_days: 3,
    is_due: true,
    question: {
      question_bn: "গণিতে সবচেয়ে ছোট স্বাভাবিক মৌলিক সংখ্যা কোনটি?",
      options_bn: ["১", "০", "২", "৩"],
      correctIndex: 2,
      explanation_bn: "২ হলো গণিতের ক্ষুদ্রতম এবং একমাত্র জোড় মৌলিক সংখ্যা।",
      textbook_page: 3,
    },
  },
  {
    id: "rev_math_2",
    subject: "সাধারণ গণিত",
    chapter_title: "অধ্যায় ২: মুনাফা",
    book_title: "অষ্টম শ্রেণি গণিত (NCTB)",
    printed_page_start: 14,
    printed_page_end: 20,
    box: 1,
    interval_days: 1,
    is_due: true,
    question: {
      question_bn: "সরল মুনাফা নির্ণয়ের সঠিক সূত্র কোনটি?",
      options_bn: ["I = P / rn", "I = Pr / n", "I = P(1 + r)^n", "I = Prn"],
      correctIndex: 3,
      explanation_bn: "সরল মুনাফা I = Prn (যেখানে P আসল, r মুনাফার হার এবং n সময়)।",
      textbook_page: 16,
    },
  },
];

const LADDER = [1, 3, 7, 16];

export function getActiveRevisionQueue(): AuthenticRevisionItem[] {
  // Real queue: topics scored in Syllabus & Routine / Quiz, with their
  // backend revision_due dates. Demo defaults only before any setup.
  if (typeof window !== "undefined") {
    try {
      const topics = JSON.parse(
        localStorage.getItem("tb_study_loop_scores") ||
        localStorage.getItem("tb_study_loop_topics") || "[]");
      if (Array.isArray(topics) && topics.length > 0) {
        const today = new Date(); today.setHours(0, 0, 0, 0);
        return topics
          .filter((t: any) => t && (t.revision_due || t.mark === "done" || (t.answered || 0) > 0))
          .map((t: any) => {
            const step = Math.min(Math.max(t.revision_step || 0, 0), 3);
            const due = t.revision_due ? new Date(`${String(t.revision_due).slice(0, 10)}T00:00:00`) : null;
            return {
              id: String(t.id),
              subject: t.subject || "",
              chapter_title: t.title || "",
              book_title: t.subject || "",
              printed_page_start: 1,
              printed_page_end: 1,
              box: step + 1,
              interval_days: LADDER[step],
              is_due: !due || due <= today,
              due_date: t.revision_due || undefined,
              question: {
                question_bn: `${t.title || ""} — score ${Math.round(t.score || 0)}, ${t.correct || 0}/${t.answered || 0} correct. Revise this chapter, then take its 5-question check in Syllabus & Routine.`,
                options_bn: ["Revised", "Not yet"],
                correctIndex: 0,
                explanation_bn: "Revision ladder: 1, 3, 7, 16 days. Score = 70% old + 30% latest attempt.",
                textbook_page: 1,
              },
            } as AuthenticRevisionItem;
          })
          .sort((a, b) => Number(b.is_due) - Number(a.is_due));
      }
    } catch {}
  }
  return DEFAULT_QUEUE;
}

export function enqueueCompletedStudySession(_payload: unknown): void {
  // No-op client helper
}

export function recordRevisionReviewOutcome(id: string, isCorrect: boolean) {
  // Ladder 1/3/7/16 days = Boxes 1-4. Correct advances, wrong resets to
  // Box 1 (+1 day). Persists to the same scored topics Progress reads.
  const LADDER_DAYS = [1, 3, 7, 16];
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
          t.revision_due = due.toISOString().split("T")[0];
          newBox = step + 1;
          localStorage.setItem("tb_study_loop_scores", JSON.stringify(topics));
          localStorage.setItem("tb_study_loop_topics", JSON.stringify(topics));
          window.dispatchEvent(new Event("tb_study_loop_updated"));
          window.dispatchEvent(new Event("tb_performance_updated"));
        }
      }
    } catch {}
  }
  return { transition: { id, oldBox, newBox,
    nextDueDate: new Date(Date.now() + LADDER_DAYS[newBox - 1] * 86400000).toISOString(), isCorrect } };
}
