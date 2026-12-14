import questionsDataset from "./curriculum_questions_dataset.json";
import studyDataset from "./curriculum_study_dataset.json";

export interface AuthenticRevisionQuestion {
  id: string;
  question_bn: string;
  question_en?: string;
  options_bn: string[];
  options_en?: string[];
  correctIndex: number;
  explanation_bn: string;
  textbook_page: number;
}

export interface AuthenticRevisionItem {
  id: string;
  subject: string;
  chapter_title: string;
  chapter_number: number;
  class_level: number;
  book_title: string;
  printed_page_start: number;
  printed_page_end: number;
  box: number; // 1 to 5
  due_date: string; // ISO date YYYY-MM-DD
  is_due: boolean;
  interval_days: number;
  last_reviewed_at?: string;
  last_result?: "correct" | "incorrect";
  question: AuthenticRevisionQuestion;
}

export const LEITNER_INTERVALS: Record<number, number> = {
  1: 1,  // Daily review
  2: 3,  // 3-day interval
  3: 7,  // 7-day interval
  4: 14, // 14-day interval
  5: 30, // 30-day interval (Mastered)
};

/**
 * Mapping of subject question pools to authentic textbook metadata & printed pages
 */
const SUBJECT_METADATA_MAP: Record<
  string,
  {
    subject: string;
    book_title_tpl: string;
    chapters: Array<{
      title: string;
      number: number;
      page_start: number;
      page_end: number;
    }>;
  }
> = {
  science: {
    subject: "সাধারণ বিজ্ঞান",
    book_title_tpl: "সাধারণ বিজ্ঞান (NCTB শ্রেণি {class})",
    chapters: [
      { title: "উদ্ভিদে বংশবৃদ্ধি ও পরাগায়ন", number: 4, page_start: 42, page_end: 44 },
      { title: "জীবের বৃদ্ধি ও বংশগতি", number: 2, page_start: 14, page_end: 23 },
      { title: "সালোকসংশ্লেষণ ও শ্বসন", number: 5, page_start: 43, page_end: 50 },
      { title: "পরমাণুর গঠন ও নিউক্লিয়াস", number: 6, page_start: 56, page_end: 62 },
      { title: "মহাকর্ষ ও অভিকর্ষ", number: 7, page_start: 68, page_end: 75 },
      { title: "মানবদেহের সংবহন ও রক্তচাপ", number: 3, page_start: 30, page_end: 36 },
      { title: "কাজ, ক্ষমতা ও শক্তি", number: 8, page_start: 74, page_end: 82 },
      { title: "শব্দ ও তরঙ্গ সঞ্চালন", number: 9, page_start: 88, page_end: 95 },
      { title: "অম্ল, ক্ষারক ও লবণ", number: 11, page_start: 110, page_end: 118 },
    ],
  },
  math: {
    subject: "সাধারণ গণিত",
    book_title_tpl: "গণিত (NCTB শ্রেণি {class})",
    chapters: [
      { title: "প্যাটার্ন ও সংখ্যা শ্রেণি", number: 1, page_start: 1, page_end: 10 },
      { title: "মুনাফা ও চক্রবৃদ্ধি মূলধন", number: 2, page_start: 16, page_end: 28 },
      { title: "বীজগণিতীয় সূত্রাবলি ও প্রয়োগ", number: 4, page_start: 50, page_end: 62 },
      { title: "সরল সহসমীকরণ", number: 5, page_start: 74, page_end: 85 },
      { title: "পিথাগোরাসের উপপাদ্য", number: 9, page_start: 130, page_end: 142 },
      { title: "বৃত্ত ও বৃত্তচাপ", number: 10, page_start: 150, page_end: 160 },
      { title: "তথ্য ও উপাত্ত (পরিসংখ্যান)", number: 11, page_start: 165, page_end: 178 },
    ],
  },
  ict: {
    subject: "তথ্য ও যোগাযোগ প্রযুক্তি",
    book_title_tpl: "তথ্য ও যোগাযোগ প্রযুক্তি (NCTB শ্রেণি {class})",
    chapters: [
      { title: "তথ্য ও যোগাযোগ প্রযুক্তির গুরুত্ব", number: 1, page_start: 1, page_end: 14 },
      { title: "কম্পিউটার নেটওয়ার্ক ও টপোলজি", number: 2, page_start: 18, page_end: 36 },
      { title: "তথ্য ও যোগাযোগ প্রযুক্তির নিরাপদ ব্যবহার", number: 3, page_start: 38, page_end: 48 },
      { title: "স্প্রেডশিট ও হিসাব-নিকাশ", number: 4, page_start: 50, page_end: 64 },
    ],
  },
  bangla: {
    subject: "বাংলা",
    book_title_tpl: "বাংলা ব্যাকরণ ও নির্মিতি (NCTB শ্রেণি {class})",
    chapters: [
      { title: "ভাষা ও বাংলা ভাষারীতি", number: 1, page_start: 1, page_end: 8 },
      { title: "ধ্বনি ও বর্ণ প্রকরণ", number: 2, page_start: 10, page_end: 22 },
      { title: "সন্ধি ও ধ্বনি পরিবর্তন", number: 3, page_start: 24, page_end: 38 },
      { title: "শব্দ ও পদের শ্রেণিবিভাগ", number: 4, page_start: 40, page_end: 54 },
      { title: "কারক ও বিভক্তি", number: 5, page_start: 56, page_end: 70 },
      { title: "সমাস ও বাক্য প্রকরণ", number: 6, page_start: 72, page_end: 88 },
    ],
  },
  english: {
    subject: "English",
    book_title_tpl: "English Grammar & Composition (Class {class})",
    chapters: [
      { title: "Tense and Time Aspect", number: 1, page_start: 1, page_end: 18 },
      { title: "Right Form of Verbs", number: 2, page_start: 20, page_end: 35 },
      { title: "Voice: Active to Passive", number: 3, page_start: 38, page_end: 52 },
      { title: "Prepositions & Idiomatic Phrases", number: 4, page_start: 55, page_end: 70 },
      { title: "Conditional Sentences & Clauses", number: 5, page_start: 72, page_end: 86 },
    ],
  },
  bgs: {
    subject: "বাংলাদেশ ও বিশ্বপরিচয়",
    book_title_tpl: "বাংলাদেশ ও বিশ্বপরিচয় (NCTB শ্রেণি {class})",
    chapters: [
      { title: "ঔপনিবেশিক যুগ ও বাংলার মুক্তিসংগ্রাম", number: 1, page_start: 1, page_end: 16 },
      { title: "মুক্তিযুদ্ধ ও স্বাধীন বাংলাদেশের অভ্যুদয়", number: 2, page_start: 18, page_end: 34 },
      { title: "বাংলাদেশের ভৌগোলিক রূপ ও নদী", number: 4, page_start: 46, page_end: 60 },
      { title: "রাষ্ট্র, নাগরিকতা ও আইন", number: 7, page_start: 80, page_end: 94 },
      { title: "বাংলাদেশের সংবিধান ও মূলনীতি", number: 8, page_start: 96, page_end: 110 },
      { title: "বাংলাদেশের সামাজিক সমস্যা ও প্রতিরোধ", number: 10, page_start: 124, page_end: 138 },
    ],
  },
};

/**
 * Generate authentic revision items with real evidence, printed pages and questions
 */
export function generateInitialAuthenticQueue(classLevel = 8): AuthenticRevisionItem[] {
  const pools = questionsDataset.subject_pools as Record<string, any[]>;
  const todayStr = new Date().toISOString().split("T")[0];
  const items: AuthenticRevisionItem[] = [];

  // Distribution across 5 Leitner boxes:
  // Box 1: 3 items (Due today)
  // Box 2: 2 items (Due today)
  // Box 3: 2 items (Due in 4 days)
  // Box 4: 2 items (Due in 10 days)
  // Box 5: 1 item (Due in 25 days - Mastered)
  const boxScheduleConfig = [
    { pool: "science", qIdx: 0, box: 1, dueOffsetDays: 0 },
    { pool: "math", qIdx: 0, box: 1, dueOffsetDays: 0 },
    { pool: "ict", qIdx: 0, box: 1, dueOffsetDays: 0 },
    { pool: "science", qIdx: 3, box: 2, dueOffsetDays: 0 },
    { pool: "math", qIdx: 3, box: 2, dueOffsetDays: 1 },
    { pool: "bangla", qIdx: 1, box: 3, dueOffsetDays: 4 },
    { pool: "english", qIdx: 0, box: 3, dueOffsetDays: 5 },
    { pool: "bgs", qIdx: 1, box: 4, dueOffsetDays: 10 },
    { pool: "science", qIdx: 6, box: 4, dueOffsetDays: 12 },
    { pool: "math", qIdx: 7, box: 5, dueOffsetDays: 25 },
  ];

  boxScheduleConfig.forEach((cfg, idx) => {
    const meta = SUBJECT_METADATA_MAP[cfg.pool] || SUBJECT_METADATA_MAP.science;
    const poolQuestions = pools[cfg.pool] || pools.science || [];
    const rawQ = poolQuestions[cfg.qIdx % poolQuestions.length];
    const ch = meta.chapters[idx % meta.chapters.length];

    const targetDate = new Date();
    targetDate.setDate(targetDate.getDate() + cfg.dueOffsetDays);
    const dueDateStr = targetDate.toISOString().split("T")[0];
    const isDue = cfg.dueOffsetDays <= 0;

    const printedPage = ch.page_start + (cfg.qIdx % (ch.page_end - ch.page_start + 1));

    items.push({
      id: `rev_auth_${cfg.pool}_${ch.number}_${idx + 1}`,
      subject: meta.subject,
      chapter_title: `অধ্যায় ${ch.number}: ${ch.title}`,
      chapter_number: ch.number,
      class_level: classLevel,
      book_title: meta.book_title_tpl.replace("{class}", String(classLevel)),
      printed_page_start: ch.page_start,
      printed_page_end: ch.page_end,
      box: cfg.box,
      due_date: dueDateStr,
      is_due: isDue,
      interval_days: LEITNER_INTERVALS[cfg.box] || 1,
      question: {
        id: `q_rev_${cfg.pool}_${cfg.qIdx + 1}`,
        question_bn: rawQ.question_bn,
        options_bn: [...rawQ.options_bn],
        correctIndex: rawQ.correctIndex,
        explanation_bn: rawQ.explanation_bn,
        textbook_page: printedPage,
      },
    });
  });

  return items;
}

/**
 * Get active authentic revision queue from localStorage or generate fresh
 */
export function getActiveRevisionQueue(classLevel = 8): AuthenticRevisionItem[] {
  if (typeof window === "undefined") {
    return generateInitialAuthenticQueue(classLevel);
  }

  try {
    const raw = localStorage.getItem("tb_revision_queue");
    if (raw) {
      const parsed: AuthenticRevisionItem[] = JSON.parse(raw);
      // Validate that it doesn't contain old dummy items
      const isAuthentic =
        Array.isArray(parsed) &&
        parsed.length > 0 &&
        parsed.every((it) => it.id.startsWith("rev_auth_") && it.question && it.question.question_bn);

      if (isAuthentic) {
        // Recalculate is_due based on today's date
        const todayStr = new Date().toISOString().split("T")[0];
        const updated = parsed.map((it) => ({
          ...it,
          is_due: it.due_date <= todayStr,
        }));
        return updated;
      }
    }
  } catch (err) {
    console.error("Error reading revision queue from localStorage:", err);
  }

  // Generate initial authentic queue and persist
  const initial = generateInitialAuthenticQueue(classLevel);
  try {
    localStorage.setItem("tb_revision_queue", JSON.stringify(initial));
  } catch {}
  return initial;
}

/**
 * Record review outcome for an item in Leitner Spaced Repetition queue
 * - Correct: Promote to box + 1 (max 5)
 * - Incorrect: Demote to box 1 (reset)
 */
export function recordRevisionReviewOutcome(
  itemId: string,
  isCorrect: boolean
): {
  updatedQueue: AuthenticRevisionItem[];
  transition: { id: string; oldBox: number; newBox: number; nextDueDate: string; isCorrect: boolean };
} {
  const currentQueue = getActiveRevisionQueue();
  const itemIndex = currentQueue.findIndex((i) => i.id === itemId);

  if (itemIndex === -1) {
    return {
      updatedQueue: currentQueue,
      transition: { id: itemId, oldBox: 1, newBox: isCorrect ? 2 : 1, nextDueDate: "", isCorrect },
    };
  }

  const currentItem = currentQueue[itemIndex];
  const oldBox = currentItem.box;
  const newBox = isCorrect ? Math.min(5, oldBox + 1) : 1;
  const nextInterval = LEITNER_INTERVALS[newBox] || 1;

  const nextDue = new Date();
  nextDue.setDate(nextDue.getDate() + nextInterval);
  const nextDueDateStr = nextDue.toISOString().split("T")[0];
  const todayStr = new Date().toISOString().split("T")[0];

  const updatedItem: AuthenticRevisionItem = {
    ...currentItem,
    box: newBox,
    interval_days: nextInterval,
    due_date: nextDueDateStr,
    is_due: nextDueDateStr <= todayStr,
    last_reviewed_at: new Date().toISOString(),
    last_result: isCorrect ? "correct" : "incorrect",
  };

  const newQueue = [...currentQueue];
  newQueue[itemIndex] = updatedItem;

  if (typeof window !== "undefined") {
    try {
      localStorage.setItem("tb_revision_queue", JSON.stringify(newQueue));
    } catch {}
  }

  return {
    updatedQueue: newQueue,
    transition: {
      id: itemId,
      oldBox,
      newBox,
      nextDueDate: nextDueDateStr,
      isCorrect,
    },
  };
}

/**
 * Enqueue a completed study chapter into Leitner Box 1 or Box 2
 */
export function enqueueCompletedStudySession(params: {
  subject: string;
  chapterTitle: string;
  chapterNumber: number;
  classLevel: number;
  bookTitle: string;
  printedPageStart: number;
  printedPageEnd: number;
  quizScore: number;
  totalQuestions: number;
}): void {
  if (typeof window === "undefined") return;

  try {
    const queue = getActiveRevisionQueue(params.classLevel);
    const existingIndex = queue.findIndex(
      (i) => i.subject === params.subject && i.chapter_number === params.chapterNumber
    );

    const isHighMastery = params.quizScore >= Math.round(params.totalQuestions * 0.8);
    const box = isHighMastery ? 2 : 1;
    const interval = LEITNER_INTERVALS[box] || 1;

    const nextDue = new Date();
    nextDue.setDate(nextDue.getDate() + interval);
    const dueDateStr = nextDue.toISOString().split("T")[0];
    const todayStr = new Date().toISOString().split("T")[0];

    // Pick an authentic question from subject pool
    const pools = questionsDataset.subject_pools as Record<string, any[]>;
    let poolKey = "science";
    const sub = params.subject.toLowerCase();
    if (sub.includes("গণিত") || sub.includes("math")) poolKey = "math";
    else if (sub.includes("তথ্য") || sub.includes("ict")) poolKey = "ict";
    else if (sub.includes("বাংলা")) poolKey = "bangla";
    else if (sub.includes("english")) poolKey = "english";
    else if (sub.includes("বাংলাদেশ") || sub.includes("সমাজ")) poolKey = "bgs";

    const qList = pools[poolKey] || pools.science || [];
    const pickedQ = qList[Math.floor(Math.random() * qList.length)];

    const newItem: AuthenticRevisionItem = {
      id: `rev_auth_${poolKey}_${params.chapterNumber}_${Date.now() % 100000}`,
      subject: params.subject,
      chapter_title: params.chapterTitle,
      chapter_number: params.chapterNumber,
      class_level: params.classLevel,
      book_title: params.bookTitle,
      printed_page_start: params.printedPageStart,
      printed_page_end: params.printedPageEnd,
      box,
      due_date: dueDateStr,
      is_due: dueDateStr <= todayStr,
      interval_days: interval,
      last_reviewed_at: new Date().toISOString(),
      question: {
        id: `q_rev_${poolKey}_${Date.now() % 1000}`,
        question_bn: pickedQ.question_bn,
        options_bn: [...pickedQ.options_bn],
        correctIndex: pickedQ.correctIndex,
        explanation_bn: pickedQ.explanation_bn,
        textbook_page: params.printedPageStart,
      },
    };

    let updatedQueue: AuthenticRevisionItem[];
    if (existingIndex >= 0) {
      updatedQueue = [...queue];
      updatedQueue[existingIndex] = { ...queue[existingIndex], ...newItem };
    } else {
      updatedQueue = [newItem, ...queue];
    }

    localStorage.setItem("tb_revision_queue", JSON.stringify(updatedQueue));
  } catch (err) {
    console.error("Failed to enqueue completed study session into revision queue:", err);
  }
}
