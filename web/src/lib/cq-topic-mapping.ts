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

export const CQ_QUESTIONS_BANK: CQQuestionItem[] = [
  {
    id: "cq_sci_ch4_k1",
    subject: "সাধারণ বিজ্ঞান",
    chapter_number: 4,
    subtopic_tag: "পরাগায়ন",
    printed_page: 42,
    type: "ka_knowledge",
    type_label_bn: "জ্ঞানমূলক (ক)",
    marks: 1,
    question_bn: "পরাগায়ন কাকে বলে?",
    keywords: ["পরাগধানী", "পরাগরেণু", "গর্ভমুণ্ড", "পরাগায়ন"],
    key_rubric_points: [
      "পরাগধানী থেকে পরাগরেণু গর্ভমুণ্ডে স্থানান্তরিত হওয়া",
      "একেই পরাগায়ন বলা হয়",
    ],
    model_answer_bn:
      "ফুলের পরাগধানী হতে পরাগরেণু গর্ভমুণ্ডে স্থানান্তর হওয়াকে পরাগায়ন বলে।",
  },
  {
    id: "cq_sci_ch4_kh1",
    subject: "সাধারণ বিজ্ঞান",
    chapter_number: 4,
    subtopic_tag: "স্বপরাগায়ন",
    printed_page: 43,
    type: "kha_comprehension",
    type_label_bn: "অনুধাবনমূলক (খ)",
    marks: 2,
    question_bn: "স্বপরাগায়নে মাতৃ উদ্ভিদের বৈশিষ্ট্য বজায় থাকে — ব্যাখ্যা করো।",
    keywords: ["স্বপরাগায়ন", "একই উদ্ভিদে", "বাইরের", "বিশুদ্ধতা"],
    key_rubric_points: [
      "স্বপরাগায়ন একই উদ্ভিদে ঘটে",
      "বাইরের অন্য উদ্ভিদের পরাগ মেশে না বলে মাতৃ বৈশিষ্ট্য ও বিশুদ্ধতা বজায় থাকে",
    ],
    model_answer_bn:
      "স্বপরাগায়ন একই উদ্ভিদে ঘটে। এতে কোনো বাইরের ভিন্ন বৈশিষ্ট্য সংমিশ্রণ হয় না, তাই মাতৃ উদ্ভিদের বিশুদ্ধতা বজায় থাকে।",
  },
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
    model_answer_bn:
      "বৈশিষ্ট্যের সাদৃশ্য ও বৈসাদৃশ্যের ভিত্তিতে জীবকে বিভিন্ন গোষ্ঠীতে বিন্যস্ত করার পদ্ধতিকে শ্রেণিবিন্যাস বলে।",
  },
  {
    id: "cq_sci_ch1_kh1",
    subject: "সাধারণ বিজ্ঞান",
    chapter_number: 1,
    subtopic_tag: "দ্বিপদ নামকরণ",
    printed_page: 5,
    type: "kha_comprehension",
    type_label_bn: "অনুধাবনমূলক (খ)",
    marks: 2,
    question_bn: "আন্তর্জাতিকভাবে জীবের নামকরণে দ্বিপদ নামকরণ ব্যবহৃত হয় কেন?",
    keywords: ["দ্বিপদ", "গণ", "প্রজাতি", "আন্তর্জাতিক"],
    key_rubric_points: [
      "নাম দুটি অংশ — গণ নাম ও প্রজাতি নির্দেশক নাম",
      "সব দেশে একই নাম ব্যবহারে বিভ্রান্তি দূর হয়",
    ],
    model_answer_bn:
      "দ্বিপদ নামকরণে প্রথম অংশ গণ ও দ্বিতীয় অংশ প্রজাতি নির্দেশ করে। আন্তর্জাতিকভাবে একই নাম ব্যবহার করায় ভাষা ও অঞ্চলভেদে নাম বদলায় না।",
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
    key_rubric_points: [
      "সরল মুনাফায় শুধু আসলের ওপর হিসাব",
      "চক্রবৃদ্ধিতে আসল ও মুনাফার সমষ্টির ওপর হিসাব",
    ],
    model_answer_bn:
      "সরল মুনাফা শুধু প্রারম্ভিক আসলের ওপর হিসাব করা হয়, আর চক্রবৃদ্ধি মুনাফা প্রতি বছর শেষে আসল ও মুনাফার সমষ্টির ওপর হিসাব করা হয়।",
  },
  {
    id: "cq_math_ch1_k1",
    subject: "সাধারণ গণিত",
    chapter_number: 1,
    subtopic_tag: "বর্গমূল",
    printed_page: 4,
    type: "ka_knowledge",
    type_label_bn: "জ্ঞানমূলক (ক)",
    marks: 1,
    question_bn: "কোনো রাশির বর্গমূল কাকে বলে?",
    keywords: ["বর্গ", "গুণফল", "সংখ্যা", "মূল"],
    key_rubric_points: ["একই সংখ্যাকে নিজের দ্বারা গুণ করলে বর্গ পাওয়া যায়", "বর্গের বিপরীত প্রক্রিয়াই বর্গমূল"],
    model_answer_bn:
      "কোনো সংখ্যাকে নিজের দ্বারা গুণ করলে যে গুণফল পাওয়া যায়, সেই সংখ্যাটি হলো গুণফলের বর্গমূল।",
  },
  {
    id: "cq_math_ch3_kh1",
    subject: "সাধারণ গণিত",
    chapter_number: 3,
    subtopic_tag: "বীজগণিতীয় রাশি",
    printed_page: 21,
    type: "kha_comprehension",
    type_label_bn: "অনুধাবনমূলক (খ)",
    marks: 2,
    question_bn: "2x + 3y রাশিতে চলক কোনগুলো এবং কেন?",
    keywords: ["চলক", "x", "y", "মান"],
    key_rubric_points: ["যে প্রতীকের মান পরিবর্তিত হতে পারে তা চলক", "x ও y এর মান যেকোনো সংখ্যা হতে পারে"],
    model_answer_bn:
      "2x + 3y রাশিতে x ও y চলক, কারণ এদের মান বিভিন্ন হতে পারে; বিপরীতে 2 ও 3 ধ্রুবক, এদের মান স্থির থাকে।",
  },
  {
    id: "cq_ban_ch1_k1",
    subject: "বাংলা",
    chapter_number: 1,
    subtopic_tag: "সাধু ও চলিত রীতি",
    printed_page: 3,
    type: "ka_knowledge",
    type_label_bn: "জ্ঞানমূলক (ক)",
    marks: 1,
    question_bn: "সাধু রীতি কাকে বলে?",
    keywords: ["সাধু", "সংস্কৃত", "কঠিন", "রীতি"],
    key_rubric_points: ["সংস্কৃতবহুল কঠিন রীতিই সাধু রীতি", "সাহিত্যে ব্যবহৃত হয়"],
    model_answer_bn:
      "সংস্কৃতবহুল, অপেক্ষাকৃত কঠিন ও স্থির লেখ্যরীতিকে সাধু রীতি বলে; সাহিত্যিক লেখায় এটি বেশি ব্যবহৃত হয়।",
  },
  {
    id: "cq_ban_ch2_kh1",
    subject: "বাংলা",
    chapter_number: 2,
    subtopic_tag: "বাক্য",
    printed_page: 11,
    type: "kha_comprehension",
    type_label_bn: "অনুধাবনমূলক (খ)",
    marks: 2,
    question_bn: "সার্থক বাক্যের বৈশিষ্ট্য ব্যাখ্যা করো।",
    keywords: ["আকাঙ্ক্ষা", "যোগ্যতা", "আসক্তি", "অর্থ"],
    key_rubric_points: ["আকাঙ্ক্ষা, যোগ্যতা ও আসক্তি — এই তিন বৈশিষ্ট্য", "এগুলো থাকলেই বাক্য সার্থক হয়"],
    model_answer_bn:
      "সার্থক বাক্যে আকাঙ্ক্ষা (শোনার ইচ্ছা), যোগ্যতা (অর্থের যৌক্তিকতা) ও আসক্তি (পদগুলোর সঠিক বিন্যাস) থাকতে হবে।",
  },
  {
    id: "cq_ict_ch1_k1",
    subject: "তথ্য ও যোগাযোগ প্রযুক্তি",
    chapter_number: 1,
    subtopic_tag: "উপাত্ত ও তথ্য",
    printed_page: 2,
    type: "ka_knowledge",
    type_label_bn: "জ্ঞানমূলক (ক)",
    marks: 1,
    question_bn: "উপাত্ত কাকে বলে?",
    keywords: ["উপাত্ত", "তথ্য", "প্রক্রিয়াকরণ", "ফলাফল"],
    key_rubric_points: ["কাঁচা তথ্যই উপাত্ত", "প্রক্রিয়াকরণের পর পাওয়া ফলাফল তথ্য"],
    model_answer_bn:
      "অপ্রক্রিয়াজাত কাঁচা বিষয়বস্তুকে উপাত্ত বলে; উপাত্ত প্রক্রিয়াকরণের মাধ্যমে অর্থপূর্ণ হলে তা তথ্যে পরিণত হয়।",
  },
  {
    id: "cq_ict_ch3_kh1",
    subject: "তথ্য ও যোগাযোগ প্রযুক্তি",
    chapter_number: 3,
    subtopic_tag: "সংখ্যা পদ্ধতি",
    printed_page: 18,
    type: "kha_comprehension",
    type_label_bn: "অনুধাবনমূলক (খ)",
    marks: 2,
    question_bn: "কম্পিউটার বাইনারি সংখ্যা পদ্ধতি ব্যবহার করে কেন?",
    keywords: ["বাইনারি", "০", "১", "বর্তনী"],
    key_rubric_points: ["বর্তনীর দুটি অবস্থা — বন্ধ (০) ও চালু (১)", "দুটি অবস্থা দিয়েই সব তথ্য প্রকাশ করা যায়"],
    model_answer_bn:
      "কম্পিউটারের বর্তনীতে বিদ্যুৎপ্রবাহের দুটি অবস্থা থাকে — বন্ধ (০) ও চালু (১)। এই দুই চিহ্ন দিয়েই বাইনারি পদ্ধতিতে সব তথ্য প্রকাশ করা যায়।",
  },
  {
    id: "cq_eng_ch1_k1",
    subject: "ইংরেজি",
    chapter_number: 1,
    subtopic_tag: "Parts of speech",
    printed_page: 6,
    type: "ka_knowledge",
    type_label_bn: "Knowledge (ক)",
    marks: 1,
    question_bn: "What is a noun? (বিশেষ্য কাকে বলে?)",
    keywords: ["noun", "name", "person", "place"],
    key_rubric_points: ["কোনো ব্যক্তি, বস্তু, স্থান বা ভাবের নামই noun", "উদাহরণ দিতে হবে"],
    model_answer_bn:
      "A noun is the name of a person, place, thing or idea. For example: Rahim, Dhaka, book, kindness.",
  },
];

const CQ_BANK = CQ_QUESTIONS_BANK;

export function getCQQuestions(filters?: {
  subject?: string;
  chapterNumber?: number;
  type?: "ka_knowledge" | "kha_comprehension";
  language?: "bn" | "en";
}): CQQuestionItem[] {
  const seen = new Set<string>();
  return CQ_BANK.filter((q) => {
    // Dedupe duplicate bank rows by normalized question + topic.
    const key = `${q.subject}|${q.chapter_number}|${q.subtopic_tag}|${q.question_bn}`
      .toLowerCase().replace(/\s+/g, " ").trim();
    if (seen.has(key)) return false;
    seen.add(key);
    // English UI: only English-medium items are presented as English;
    // Bangla CQ items stay Bangla-labelled rather than silently mixed.
    if (filters?.language === "en" && q.subject !== "ইংরেজি") return false;
    if (filters?.language === "bn" && q.subject === "ইংরেজি") return false;
    if (filters?.subject) {
      const wanted = filters.subject.trim();
      if (q.subject !== wanted && !q.subject.includes(wanted) && !wanted.includes(q.subject)) {
        return false;
      }
    }
    if (filters?.chapterNumber != null && q.chapter_number !== filters.chapterNumber) return false;
    if (filters?.type && q.type !== filters.type) return false;
    return true;
  });
}

export function evaluateCQAnswer(q: CQQuestionItem, answer: string): CQEvaluationResult {
  const lower = (answer || "").toLowerCase();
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
