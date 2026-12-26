import questionsDataset from "./curriculum_questions_dataset.json";
import { PageStudyBreakdown, HomeworkTask, StudyTask } from "./types";

export interface StudyNotesData {
  core_concepts: string[];
  key_formulas_or_reactions: string[];
  board_exam_tips?: string[];
  exam_strategy_tips?: string[];
}

export interface StudySessionQuizQuestion {
  id: string;
  question_bn: string;
  question_en?: string;
  options_bn: string[];
  options_en?: string[];
  correctIndex: number;
  explanation_bn: string;
  explanation_en?: string;
  subject?: string;
  chapter?: string;
}

export interface ResolvedStudySession {
  book_title: string;
  chapter_title: string;
  printed_page_start: number;
  printed_page_end: number;
  chapter_part: number;
  chapter_total_parts: number;
  pages_breakdown: PageStudyBreakdown[];
  homework_tasks: HomeworkTask[];
  notes?: StudyNotesData;
  quiz_questions?: StudySessionQuizQuestion[];
}

export function getQuizQuestionsForSubjectAndChapter(params: {
  subject: string;
  chapterNumber?: number;
  chapterTitle?: string;
  classLevel?: number;
  part?: number;
  startPage?: number;
  endPage?: number;
  count?: number;
  seed?: number | string;
}): StudySessionQuizQuestion[] {
  const { subject, count = 20, seed } = params;
  const subLower = (subject || "").toLowerCase();
  let poolKey: keyof typeof questionsDataset.subject_pools = "bangla";
  if (subLower.includes("গণিত") || subLower.includes("math")) poolKey = "math";
  else if (subLower.includes("বিজ্ঞান") || subLower.includes("science")) poolKey = "science";
  else if (subLower.includes("তথ্য") || subLower.includes("ict")) poolKey = "ict";
  else if (subLower.includes("english") || subLower.includes("ইংরেজি")) poolKey = "english";
  else if (subLower.includes("বাংলাদেশ") || subLower.includes("bgs")) poolKey = "bgs";

  const pool = [
    ...(questionsDataset.subject_pools[poolKey] || []),
    ...(questionsDataset.subject_pools.math || []),
    ...(questionsDataset.subject_pools.bangla || []),
  ];

  const numSeed = typeof seed === "number" ? seed : Date.now();

  // Deterministic seeded shuffle so each session can refresh its question set.
  const shuffled = [...pool];
  let state = (numSeed >>> 0) || 1;
  const nextRandom = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  return shuffled.slice(0, Math.min(count, shuffled.length)).map((q, idx) => ({
    id: `q_${poolKey}_${idx + 1}_${numSeed % 100000}`,
    question_bn: q.question_bn,
    options_bn: [...q.options_bn],
    correctIndex: q.correctIndex,
    explanation_bn: q.explanation_bn,
  }));
}

export function getStudyBreakdownForTask(params: {
  subjectSlug: string;
  subjectName: string;
  chapterNumber: number;
  chapterTitle: string;
  part?: number;
  totalParts?: number;
}): ResolvedStudySession {
  const part = params.part || 1;
  const totalParts = params.totalParts || 3;
  const startPage = (part - 1) * 3 + 1;
  const endPage = startPage + 2;
  const isEnglish = /english/i.test(`${params.subjectSlug} ${params.subjectName}`) ||
    !/[\u0980-\u09FF]/.test(params.chapterTitle);

  return {
    book_title: `${params.subjectName} (NCTB)`,
    chapter_title: isEnglish ? `Chapter ${params.chapterNumber}: ${params.chapterTitle}` : `অধ্যায় ${params.chapterNumber}: ${params.chapterTitle}`,
    printed_page_start: startPage,
    printed_page_end: endPage,
    chapter_part: part,
    chapter_total_parts: totalParts,
    pages_breakdown: [
      {
        page: startPage,
        title: `${params.chapterTitle} — ${isEnglish ? "Core concepts" : "মূল ধারণা"}`,
        summary_bn: isEnglish ? `Core concepts and definitions of ${params.chapterTitle}: read the textbook section, note each definition with one example.` : "অধ্যায়ের মৌলিক ধারণা ও সংজ্ঞাসমূহ।",
        key_points: [isEnglish ? "Practise the key definitions with examples." : "মূল সংজ্ঞা ও উদাহরণ অনুশীলন করো।"],
      },
      {
        page: startPage + 1,
        title: `${params.chapterTitle} — ${isEnglish ? "Application" : "প্রয়োগ"}`,
        summary_bn: isEnglish ? "Work through the textbook examples and apply the rules step by step." : "পাঠ্যবইয়ের উদাহরণ ও সূত্রের প্রয়োগ।",
        key_points: [isEnglish ? "Follow the step-by-step method." : "ধাপে ধাপে সমাধানের নিয়ম অনুসরণ করো।"],
      },
      {
        page: endPage,
        title: `${params.chapterTitle} — ${isEnglish ? "Practice" : "অনুশীলন"}`,
        summary_bn: isEnglish ? "Exercise questions and creative-question preparation." : "অনুশীলনীর প্রশ্ন ও সৃজনশীল প্রস্তুতি।",
        key_points: [isEnglish ? "Note the key points in your notebook." : "মূল পয়েন্টগুলো খাতায় নোট করো।"],
      },
    ],
    homework_tasks: [
      {
        id: `hw_${params.chapterNumber}_1`,
        title_bn: `পৃষ্ঠা ${startPage}–${endPage} এর মূল সূত্র ও সংজ্ঞা খাতায় লিখো।`,
        completed: false,
      },
    ],
    notes: {
      core_concepts: ["পাঠ্যবইয়ের মূল ধারণা ও উদাহরণ আয়ত্ত করো।"],
      key_formulas_or_reactions: [],
      exam_strategy_tips: ["প্রতিটি প্রশ্নের উত্তর যুক্তিসহ পরিষ্কারভাবে লিখো।"],
    },
    quiz_questions: getQuizQuestionsForSubjectAndChapter({
      subject: params.subjectName,
      chapterNumber: params.chapterNumber,
      chapterTitle: params.chapterTitle,
      startPage,
      endPage,
      count: 20,
    }),
  };
}

export function enrichStudyTaskWithCurriculumData(task: StudyTask): StudyTask {
  const breakdown = getStudyBreakdownForTask({
    subjectSlug: task.subject,
    subjectName: task.subject,
    chapterNumber: 1,
    chapterTitle: task.title,
    part: task.chapter_part || 1,
    totalParts: task.chapter_total_parts || 3,
  });

  return {
    ...task,
    book_title: task.book_title || breakdown.book_title,
    chapter_title: task.chapter_title || breakdown.chapter_title,
    printed_page_start: task.printed_page_start || breakdown.printed_page_start,
    printed_page_end: task.printed_page_end || breakdown.printed_page_end,
    chapter_part: task.chapter_part || breakdown.chapter_part,
    chapter_total_parts: task.chapter_total_parts || breakdown.chapter_total_parts,
    pages_breakdown: task.pages_breakdown || breakdown.pages_breakdown,
    homework_tasks: task.homework_tasks || breakdown.homework_tasks,
  };
}
