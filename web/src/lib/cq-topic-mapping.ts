export interface CQQuestionItem {
  id: string;
  subject: string;
  chapter_number: number;
  subtopic_tag: string;
  printed_page: number;
  type: "ka_knowledge" | "kha_comprehension";
  type_label_bn: string;
  marks: number;
  question_bn: string;
  keywords: string[];
  key_rubric_points: string[];
  model_answer_bn: string;
}

export interface CQEvaluationResult {
  score: number;
  max_marks: number;
  is_full_marks: boolean;
  feedback_bn: string;
  matched_keywords: string[];
  missing_keywords: string[];
  textbook_page: number;
  model_answer: string;
}

const CQ_BANK: CQQuestionItem[] = [
  {
    id: "cq_sci_1",
    subject: "সাধারণ বিজ্ঞান",
    chapter_number: 1,
    subtopic_tag: "শ্রেণিবিন্যাস",
    printed_page: 2,
    type: "ka_knowledge",
    type_label_bn: "জ্ঞানমূলক (ক)",
    marks: 1,
    question_bn: "শ্রেণিবিন্যাস কাকে বলে?",
    keywords: ["বৈশিষ্ট্য", "গোষ্ঠী", "বিন্যাস", "প্রাণী"],
    key_rubric_points: ["বৈশিষ্ট্যের সাদৃশ্য ও বৈসাদৃশ্য উল্লেখ", "গোষ্ঠীবদ্ধকরণ"],
    model_answer_bn: "বৈশিষ্ট্যের সাদৃশ্য ও বৈসাদৃশ্যের ভিত্তিতে জীবকে বিভিন্ন গোষ্ঠীতে বিন্যস্ত করার পদ্ধতিকে শ্রেণিবিন্যাস বলে।",
  },
  {
    id: "cq_math_1",
    subject: "সাধারণ গণিত",
    chapter_number: 2,
    subtopic_tag: "সরল মুনাফা",
    printed_page: 15,
    type: "kha_comprehension",
    type_label_bn: "অনুধাবনমূলক (খ)",
    marks: 2,
    question_bn: "সরল মুনাফা ও চক্রবৃদ্ধি মুনাফার মধ্যে পার্থক্য কী?",
    keywords: ["আসল", "চক্রবৃদ্ধি", "বছর", "বৃদ্ধি"],
    key_rubric_points: ["সরল মুনাফায় শুধু আসলের ওপর হিসাব", "চক্রবৃদ্ধিতে আসল ও মুনাফার সমষ্টির ওপর হিসাব"],
    model_answer_bn: "সরল মুনাফা শুধু প্রারম্ভিক আসলের ওপর হিসাব করা হয়, আর চক্রবৃদ্ধি মুনাফা প্রতি বছর শেষে আসল ও মুনাফার সমষ্টির ওপর হিসাব করা হয়।",
  },
];

export function getCQQuestions(filters?: {
  subject?: string;
  chapterNumber?: number;
  type?: "ka_knowledge" | "kha_comprehension";
}): CQQuestionItem[] {
  return CQ_BANK.filter((q) => {
    if (filters?.subject && q.subject !== filters.subject) return false;
    if (filters?.type && q.type !== filters.type) return false;
    return true;
  });
}

export function evaluateCQAnswer(q: CQQuestionItem, answer: string): CQEvaluationResult {
  const lower = answer.toLowerCase();
  const matched = q.keywords.filter((k) => lower.includes(k.toLowerCase()));
  const missing = q.keywords.filter((k) => !lower.includes(k.toLowerCase()));
  const ratio = matched.length / Math.max(1, q.keywords.length);
  const score = ratio >= 0.5 ? q.marks : ratio > 0 ? Math.max(0.5, q.marks * 0.5) : 0;
  return {
    score,
    max_marks: q.marks,
    is_full_marks: score >= q.marks,
    matched_keywords: matched,
    missing_keywords: missing,
    textbook_page: q.printed_page,
    model_answer: q.model_answer_bn,
    feedback_bn:
      score === q.marks
        ? "চমৎকার উত্তর! মূল পয়েন্টগুলো সঠিকভাবে এসেছে।"
        : "আরেকটু স্পষ্ট করে মূল পরিভাষাগুলো যোগ করো।",
  };
}
