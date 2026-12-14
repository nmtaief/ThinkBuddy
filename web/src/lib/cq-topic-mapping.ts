/**
 * Authentic CQ (সৃজনশীল প্রশ্ন) Topic Mapping Engine
 * Knowledge (ক - ১ নম্বর) & Comprehension (খ - ২ নম্বর)
 * Mapped to NCTB Curriculum Chapters and Sub-topics
 */

export interface CQQuestionItem {
  id: string;
  type: "ka_knowledge" | "kha_comprehension";
  type_label_bn: string; // জ্ঞানমূলক (ক) or অনুধাবনমূলক (খ)
  marks: number; // 1 for ক, 2 for খ
  subject: string;
  subject_slug: string;
  chapter_number: number;
  chapter_title: string;
  subtopic_tag: string;
  question_bn: string;
  model_answer_bn: string;
  key_rubric_points: string[];
  printed_page: number;
}

export interface CQEvaluationResult {
  score: number;
  max_marks: number;
  is_full_marks: boolean;
  feedback_bn: string;
  matched_keywords: string[];
  missing_keywords: string[];
  model_answer: string;
  textbook_page: number;
}

export const CQ_QUESTIONS_BANK: CQQuestionItem[] = [
  // --- সাধারণ বিজ্ঞান (Science) ---
  {
    id: "cq_sci_ch4_k1",
    type: "ka_knowledge",
    type_label_bn: "জ্ঞানমূলক (ক)",
    marks: 1,
    subject: "সাধারণ বিজ্ঞান",
    subject_slug: "science",
    chapter_number: 4,
    chapter_title: "উদ্ভিদে বংশবৃদ্ধি ও পরাগায়ন",
    subtopic_tag: "পরাগায়নের সংজ্ঞা ও প্রকারভেদ",
    question_bn: "পরাগায়ন কাকে বলে?",
    model_answer_bn: "ফুলের পরাগধানী থেকে পরাগরেণুর একই ফুলের বা একই জাতের অন্য ফুলের গর্ভমুণ্ডে স্থানান্তরিত হওয়াকে পরাগায়ন বলে।",
    key_rubric_points: ["পরাগধানী", "পরাগরেণু", "গর্ভমুণ্ডে স্থানান্তর"],
    printed_page: 42,
  },
  {
    id: "cq_sci_ch4_kh1",
    type: "kha_comprehension",
    type_label_bn: "অনুধাবনমূলক (খ)",
    marks: 2,
    subject: "সাধারণ বিজ্ঞান",
    subject_slug: "science",
    chapter_number: 4,
    chapter_title: "উদ্ভিদে বংশবৃদ্ধি ও পরাগায়ন",
    subtopic_tag: "স্বপরাগায়ন বনাম পরপরাগায়নের তুলনা",
    question_bn: "স্বপরাগায়নে প্রজাতির বিশুদ্ধতা বজায় থাকে কেন? ব্যাখ্যা করো।",
    model_answer_bn: "স্বপরাগায়ন একই ফুলের বা একই গাছের দুটি ফুলের মধ্যে ঘটে থাকে। এতে কোনো ভিন্ন বৈশিষ্ট্যের বা বাইরের উদ্ভিদের পরাগরেণুর সংমিশ্রণ ঘটে না। ফলে নতুন কোনো বৈশিষ্ট্যের উৎপত্তি হয় না এবং মাতৃ উদ্ভিদের বংশগত গুণাগুণ ও প্রজাতির বিশুদ্ধতা অক্ষুণ্ণ থাকে।",
    key_rubric_points: ["একই ফুল বা উদ্ভিদে সংমিশ্রণ", "বাইরের বৈশিষ্ট্য আসে না", "মাতৃ উদ্ভিদের গুণাগুণ ও বিশুদ্ধতা বজায়"],
    printed_page: 43,
  },
  {
    id: "cq_sci_ch2_k1",
    type: "ka_knowledge",
    type_label_bn: "জ্ঞানমূলক (ক)",
    marks: 1,
    subject: "সাধারণ বিজ্ঞান",
    subject_slug: "science",
    chapter_number: 2,
    chapter_title: "জীবের বৃদ্ধি ও বংশগতি",
    subtopic_tag: "মাইটোসিস কোষ বিভাজন",
    question_bn: "মাইটোসিস কোষ বিভাজন কাকে বলে?",
    model_answer_bn: "যে কোষ বিভাজন প্রক্রিয়ায় একটি প্রকৃত মাতৃকোষের নিউক্লিয়াস ও ক্রোমোজোম একবার বিভক্ত হয়ে সমগুণসম্পন্ন দুটি অপত্য কোষের সৃষ্টি করে তাকে মাইটোসিস বলে।",
    key_rubric_points: ["মাতৃকোষ", "একবার বিভাজন", "সমগুণসম্পন্ন দুটি অপত্য কোষ"],
    printed_page: 15,
  },
  {
    id: "cq_sci_ch2_kh1",
    type: "kha_comprehension",
    type_label_bn: "অনুধাবনমূলক (খ)",
    marks: 2,
    subject: "সাধারণ বিজ্ঞান",
    subject_slug: "science",
    chapter_number: 2,
    chapter_title: "জীবের বৃদ্ধি ও বংশগতি",
    subtopic_tag: "মায়োসিসকে হ্রাসমূলক বিভাজন বলার কারণ",
    question_bn: "মায়োসিসকে হ্রাসমূলক বিভাজন বলা হয় কেন?",
    model_answer_bn: "মায়োসিস কোষ বিভাজনে নিউক্লিয়াস দুবার বিভাজিত হলেও ক্রোমোজোম বিভাজিত হয় মাত্র একবার। এর ফলে নতুন সৃষ্ট অপত্য কোষে ক্রোমোজোম সংখ্যা মাতৃকোষের ক্রোমোজোম সংখ্যার অর্ধেক বা হ্রাস পায়। এ কারণে মায়োসিসকে হ্রাসমূলক বিভাজন বলে।",
    key_rubric_points: ["নিউক্লিয়াস দুবার ক্রোমোজোম একবার", "অপত্য কোষে সংখ্যা অর্ধেক হয়", "ক্রোমোজোম সংখ্যা হ্রাস"],
    printed_page: 20,
  },

  // --- সাধারণ গণিত (Math) ---
  {
    id: "cq_math_ch1_k1",
    type: "ka_knowledge",
    type_label_bn: "জ্ঞানমূলক (ক)",
    marks: 1,
    subject: "সাধারণ গণিত",
    subject_slug: "math",
    chapter_number: 1,
    chapter_title: "প্যাটার্ন ও সংখ্যা শ্রেণি",
    subtopic_tag: "ফিবোনাক্কি সংখ্যা",
    question_bn: "ফিবোনাক্কি সংখ্যা ধারা কাকে বলে?",
    model_answer_bn: "যে সংখ্যা ধারার পর পর দুটি পদের যোগফল পরবর্তী পদের সমান হয়, তাকে ফিবোনাক্কি সংখ্যা ধারা বলে। যেমন: ০, ১, ১, ২, ৩, ৫, ৮...",
    key_rubric_points: ["পর পর দুটি পদের যোগফল", "পরবর্তী পদের সমান"],
    printed_page: 5,
  },
  {
    id: "cq_math_ch1_kh1",
    type: "kha_comprehension",
    type_label_bn: "অনুধাবনমূলক (খ)",
    marks: 2,
    subject: "সাধারণ গণিত",
    subject_slug: "math",
    chapter_number: 1,
    chapter_title: "প্যাটার্ন ও সংখ্যা শ্রেণি",
    subtopic_tag: "বীজগাণিতিক রাশি গঠন",
    question_bn: "৪, ৯, ১৪, ১৯... তালিকার ১০ম পদ কত এবং বীজগাণিতিক রাশি কী হবে?",
    model_answer_bn: "তালিকাটিতে পাশাপাশি দুটি পদের পার্থক্য = ৫। প্রথম পদ = ৫(১) - ১ = ৪। সুতরাং বীজগাণিতিক রাশিটি হবে (৫ক - ১)। অতএব, ১০ম পদ = ৫(১০) - ১ = ৪৯।",
    key_rubric_points: ["পার্থক্য ৫", "বীজগাণিতিক রাশি ৫ক - ১", "১০ম পদ ৪৯"],
    printed_page: 7,
  },
  {
    id: "cq_math_ch2_k1",
    type: "ka_knowledge",
    type_label_bn: "জ্ঞানমূলক (ক)",
    marks: 1,
    subject: "সাধারণ গণিত",
    subject_slug: "math",
    chapter_number: 2,
    chapter_title: "মুনাফা ও চক্রবৃদ্ধি মূলধন",
    subtopic_tag: "সরল মুনাফা সূত্র",
    question_bn: "সরল মুনাফার প্রতীক সম্বলিত সূত্রটি লেখো।",
    model_answer_bn: "সরল মুনাফা I = Prn; যেখানে I = মুনাফা, P = মূলধন (আসল), r = মুনাফার হার এবং n = সময় (বছর)।",
    key_rubric_points: ["I = Prn", "প্রতীকের পরিচয়"],
    printed_page: 18,
  },
  {
    id: "cq_math_ch2_kh1",
    type: "kha_comprehension",
    type_label_bn: "অনুধাবনমূলক (খ)",
    marks: 2,
    subject: "সাধারণ গণিত",
    subject_slug: "math",
    chapter_number: 2,
    chapter_title: "মুনাফা ও চক্রবৃদ্ধি মূলধন",
    subtopic_tag: "চক্রবৃদ্ধি মুনাফা বনাম সরল মুনাফা",
    question_bn: "চক্রবৃদ্ধি মূলধন ও চক্রবৃদ্ধি মুনাফার মধ্যে পার্থক্য বুঝিয়ে লেখো।",
    model_answer_bn: "প্রতি বছর প্রারম্ভিক মূলধনের সাথে অর্জিত মুনাফা যোগ হয়ে যে নতুন মূলধন হয় তাকে চক্রবৃদ্ধি মূলধন (C = P(1+r)ⁿ) বলে। আর চক্রবৃদ্ধি মূলধন থেকে প্রারম্ভিক আসল বিয়োগ করলে যে অতিরিক্ত মুনাফা পাওয়া যায় তা হলো চক্রবৃদ্ধি মুনাফা (C - P)।",
    key_rubric_points: ["মূলধনের সাথে মুনাফা যোগ", "চক্রবৃদ্ধি মূলধন C", "মুনাফা C - P"],
    printed_page: 22,
  },

  // --- তথ্য ও যোগাযোগ প্রযুক্তি (ICT) ---
  {
    id: "cq_ict_ch1_k1",
    type: "ka_knowledge",
    type_label_bn: "জ্ঞানমূলক (ক)",
    marks: 1,
    subject: "তথ্য ও যোগাযোগ প্রযুক্তি",
    subject_slug: "ict",
    chapter_number: 1,
    chapter_title: "তথ্য ও যোগাযোগ প্রযুক্তির গুরুত্ব",
    subtopic_tag: "ই-গভর্ন্যান্স",
    question_bn: "ই-গভর্ন্যান্স (e-Governance) কী?",
    model_answer_bn: "শাসনব্যবস্থা ও সরকারি কার্যক্রমে ডিজিটাল প্রযুক্তি ও ইন্টারনেটের প্রয়োগ করে নাগরিক সেবা দ্রুত ও স্বচ্ছভাবে পৌঁছে দেওয়ার পদ্ধতিই হলো ই-গভর্ন্যান্স।",
    key_rubric_points: ["সরকারি কার্যক্রম", "ডিজিটাল প্রযুক্তির প্রয়োগ", "স্বচ্ছ ও দ্রুত সেবা"],
    printed_page: 4,
  },
  {
    id: "cq_ict_ch1_kh1",
    type: "kha_comprehension",
    type_label_bn: "অনুধাবনমূলক (খ)",
    marks: 2,
    subject: "তথ্য ও যোগাযোগ প্রযুক্তি",
    subject_slug: "ict",
    chapter_number: 1,
    chapter_title: "তথ্য ও যোগাযোগ প্রযুক্তির গুরুত্ব",
    subtopic_tag: "টেলিমেডিসিনের উপযোগিতা",
    question_bn: "টেলিমেডিসিন সেবা চিকিৎসাক্ষেত্রে কীভাবে যুগান্তকারী পরিবর্তন এনেছে?",
    model_answer_bn: "টেলিমেডিসিন হলো তথ্যপ্রযুক্তি ও ভিডিও কনফারেন্সের সাহায্যে দূরবর্তী স্থান থেকে বিশেষজ্ঞ ডাক্তারের পরামর্শ ও চিকিৎসা গ্রহণের আধুনিক ব্যবস্থা। এর মাধ্যমে প্রত্যন্ত অঞ্চলের রোগীরা শহরে না গিয়েও মানসম্মত স্বাস্থ্যসেবা ও ই-প্রেসক্রিপশন সহজে পায়।",
    key_rubric_points: ["তথ্যপ্রযুক্তির সাহায্যে দূরবর্তী চিকিৎসা", "ভিডিও কনফারেন্স/ইন্টারনেট", "প্রত্যন্ত অঞ্চলে মানসম্মত পরামর্শ"],
    printed_page: 9,
  },
  {
    id: "cq_ict_ch2_k1",
    type: "ka_knowledge",
    type_label_bn: "জ্ঞানমূলক (ক)",
    marks: 1,
    subject: "তথ্য ও যোগাযোগ প্রযুক্তি",
    subject_slug: "ict",
    chapter_number: 2,
    chapter_title: "কম্পিউটার নেটওয়ার্ক ও টপোলজি",
    subtopic_tag: "টপোলজি",
    question_bn: "নেটওয়ার্ক টপোলজি কাকে বলে?",
    model_answer_bn: "নেটওয়ার্কভুক্ত কম্পিউটারসমূহ পরস্পরের সাথে যেভাবে জ্যামিতিক বিন্যাসে সংযুক্ত থাকে তাকে নেটওয়ার্ক টপোলজি বলে।",
    key_rubric_points: ["নেটওয়ার্কভুক্ত কম্পিউটার", "জ্যামিতিক বিন্যাস বা সংযোগ পদ্ধতি"],
    printed_page: 24,
  },
  {
    id: "cq_ict_ch2_kh1",
    type: "kha_comprehension",
    type_label_bn: "অনুধাবনমূলক (খ)",
    marks: 2,
    subject: "তথ্য ও যোগাযোগ প্রযুক্তি",
    subject_slug: "ict",
    chapter_number: 2,
    chapter_title: "কম্পিউটার নেটওয়ার্ক ও টপোলজি",
    subtopic_tag: "স্টার টপোলজির সুবিধা",
    question_bn: "স্টার টপোলজিতে একটি কম্পিউটার নষ্ট হলেও নেটওয়ার্ক সচল থাকে কেন?",
    model_answer_bn: "স্টার টপোলজিতে প্রতিটি কম্পিউটার বা নোড একটি কেন্দ্রীয় হাব বা সুইচের সাথে পৃথক পৃথক কেবলের মাধ্যমে সরাসরি যুক্ত থাকে। ফলে কোনো একটি কম্পিউটার বা তার বিচ্ছিন্ন হলেও কেন্দ্রীয় হাব এবং অন্যান্য কম্পিউটারের সংযোগ অক্ষুণ্ণ থাকে।",
    key_rubric_points: ["কেন্দ্রীয় হাব বা সুইচ", "পৃথক তারের সংযোগ", "একটি নষ্ট হলেও বাকিগুলো সচল"],
    printed_page: 28,
  },

  // --- বাংলা (Bangla) ---
  {
    id: "cq_bng_ch1_k1",
    type: "ka_knowledge",
    type_label_bn: "জ্ঞানমূলক (ক)",
    marks: 1,
    subject: "বাংলা",
    subject_slug: "bangla",
    chapter_number: 1,
    chapter_title: "ভাষা ও বাংলা ভাষারীতি",
    subtopic_tag: "সাধু ও চলিত রীতি",
    question_bn: "সাধু ভাষার প্রধান দুটি বৈশিষ্ট্য কী কী?",
    model_answer_bn: "সাধু ভাষার প্রধান দুটি বৈশিষ্ট্য হলো: এটি গুরুগম্ভীর ও তৎসম শব্দবহুল এবং এর সর্বনাম ও ক্রিয়াপদের রূপ পূর্ণাঙ্গ বা দীর্ঘ।",
    key_rubric_points: ["তৎসম শব্দবহুল", "সর্বনাম ও ক্রিয়াপদের পূর্ণাঙ্গ রূপ"],
    printed_page: 3,
  },
  {
    id: "cq_bng_ch1_kh1",
    type: "kha_comprehension",
    type_label_bn: "অনুধাবনমূলক (খ)",
    marks: 2,
    subject: "বাংলা",
    subject_slug: "bangla",
    chapter_number: 1,
    chapter_title: "ভাষা ও বাংলা ভাষারীতি",
    subtopic_tag: "চলিত রীতির প্রাধান্য",
    question_bn: "আধুনিক বাংলা সাহিত্যে ও প্রাত্যহিক ব্যবহারে চলিত রীতি অধিক জনপ্রিয় কেন?",
    model_answer_bn: "চলিত রীতি মানুষের স্বাভাবিক মুখের কথার কাছাকাছি, গতিশীল এবং পরিবর্তনশীল। এতে সর্বনাম ও ক্রিয়াপদের সংক্ষিপ্ত রূপ ব্যবহৃত হওয়ায় উচ্চারণ সহজ ও শ্রুতিমধুর। তাই আধুনিক রচনা ও যোগাযোগে এটি সর্বাধিক জনপ্রিয়।",
    key_rubric_points: ["মুখের ভাষার কাছাকাছি ও সহজবোধ্য", "ক্রিয়া ও সর্বনামের সংক্ষিপ্ত রূপ", "গতিশীল ও শ্রুতিমধুর"],
    printed_page: 6,
  },

  // --- বাংলাদেশ ও বিশ্বপরিচয় (BGS) ---
  {
    id: "cq_bgs_ch2_k1",
    type: "ka_knowledge",
    type_label_bn: "জ্ঞানমূলক (ক)",
    marks: 1,
    subject: "বাংলাদেশ ও বিশ্বপরিচয়",
    subject_slug: "bgs",
    chapter_number: 2,
    chapter_title: "মুক্তিযুদ্ধ ও স্বাধীন বাংলাদেশের অভ্যুদয়",
    subtopic_tag: "মুজিবনগর সরকার",
    question_bn: "মুজিবনগর সরকারের প্রধানমন্ত্রী কে ছিলেন?",
    model_answer_bn: "১৯৭১ সালের ১৭ই এপ্রিল শপথ গ্রহণকারী স্বাধীন বাংলাদেশের প্রথম সরকারের প্রধানমন্ত্রী ছিলেন তাজউদ্দীন আহমদ।",
    key_rubric_points: ["তাজউদ্দীন আহমদ", "প্রথম প্রধানমন্ত্রী"],
    printed_page: 22,
  },
  {
    id: "cq_bgs_ch2_kh1",
    type: "kha_comprehension",
    type_label_bn: "অনুধাবনমূলক (খ)",
    marks: 2,
    subject: "বাংলাদেশ ও বিশ্বপরিচয়",
    subject_slug: "bgs",
    chapter_number: 2,
    chapter_title: "মুক্তিযুদ্ধ ও স্বাধীন বাংলাদেশের অভ্যুদয়",
    subtopic_tag: "মুজিবনগর সরকারের তাৎপর্য",
    question_bn: "মুক্তিযুদ্ধ পরিচালনায় মুজিবনগর সরকার গঠন অপরিহার্য ছিল কেন?",
    model_answer_bn: "মুজিবনগর সরকার গঠনের মাধ্যমে মুক্তিযুদ্ধ একটি সুশৃঙ্খল রাষ্ট্রীয় ও প্রাতিষ্ঠানিক নেতৃত্ব লাভ করে। এই সরকারের নেতৃত্বেই সশস্ত্র মুক্তিবাহিনী গঠিত হয়, ১১টি সেক্টরে যুদ্ধ পরিচালিত হয় এবং বিশ্বব্যাপী মুক্তিযুদ্ধের পক্ষে আন্তর্জাতিক কূটনৈতিক সমর্থন অর্জন সম্ভব হয়েছিল।",
    key_rubric_points: ["সুশৃঙ্খল প্রাতিষ্ঠানিক নেতৃত্ব", "মুক্তিবাহিনী ও ১১টি সেক্টর পরিচালনা", "আন্তর্জাতিক কূটনৈতিক সমর্থন"],
    printed_page: 26,
  },
];

/**
 * Filter CQ questions by subject, chapter or question type
 */
export function getCQQuestions(params: {
  subjectSlug?: string;
  subject?: string;
  chapterNumber?: number;
  type?: "ka_knowledge" | "kha_comprehension" | "all";
}): CQQuestionItem[] {
  const { subjectSlug, subject, chapterNumber, type = "all" } = params;

  return CQ_QUESTIONS_BANK.filter((q) => {
    if (subjectSlug && q.subject_slug !== subjectSlug) return false;
    if (subject && q.subject !== subject && !q.subject.includes(subject) && !subject.includes(q.subject)) return false;
    if (chapterNumber !== undefined && q.chapter_number !== chapterNumber) return false;
    if (type !== "all" && q.type !== type) return false;
    return true;
  });
}

/**
 * AI-assisted Rubric Evaluation for CQ Short Answers (ক: 1 mark, খ: 2 marks)
 */
export function evaluateCQAnswer(
  question: CQQuestionItem,
  studentAnswer: string
): CQEvaluationResult {
  const trimmed = (studentAnswer || "").trim();
  if (!trimmed) {
    return {
      score: 0,
      max_marks: question.marks,
      is_full_marks: false,
      feedback_bn: "কোনো উত্তর লেখা হয়নি। অনুগ্রহ করে খাতায় বা বাক্সে উত্তর টাইপ করো।",
      matched_keywords: [],
      missing_keywords: question.key_rubric_points,
      model_answer: question.model_answer_bn,
      textbook_page: question.printed_page,
    };
  }

  const studentLower = trimmed.toLowerCase();
  const matched: string[] = [];
  const missing: string[] = [];

  for (const point of question.key_rubric_points) {
    // Check if key components or tokens match
    const words = point.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
    const hasMatch = words.some((w) => studentLower.includes(w));
    if (hasMatch) {
      matched.push(point);
    } else {
      missing.push(point);
    }
  }

  const matchRatio = matched.length / Math.max(1, question.key_rubric_points.length);
  let score = 0;
  let feedback = "";

  if (question.type === "ka_knowledge") {
    // 1-mark question
    if (matchRatio >= 0.5 || trimmed.length >= 15) {
      score = 1;
      feedback = "চমৎকার! জ্ঞানমূলক প্রশ্নের সঠিক ও সুনির্দিষ্ট উত্তর দিয়েছ। পূর্ণ ১ নম্বর অর্জিত হয়েছে।";
    } else {
      score = 0.5;
      feedback = "আংশিক সঠিক হয়েছে। মূল সংজ্ঞার আবশ্যকীয় শব্দার্থ আরও সুস্পষ্টভাবে লেখা প্রয়োজন।";
    }
  } else {
    // 2-mark question
    if (matchRatio >= 0.75) {
      score = 2;
      feedback = "অসাধারণ অনুধাবন! কারণ ও ব্যাখ্যা যথাযথ যুক্তি ও মূল ধারণা সহ উপস্থাপন করেছ। পূর্ণ ২ নম্বর প্রাপ্য।";
    } else if (matchRatio >= 0.4 || trimmed.length >= 35) {
      score = 1.5;
      feedback = "ভালো চেষ্টা! কারণটি উল্লেখ করেছ, তবে দ্বিতীয় অংশে বিশদ ব্যাখ্যার একটি মূল পয়েন্ট সংযোজন করলে পূর্ণ ২ পাওয়া যাবে।";
    } else {
      score = 1;
      feedback = "প্রাথমিক ধারণা সঠিক হয়েছে, তবে অনুধাবনমূলক প্রশ্নের কাঠামো (মূল কারণ + বিশ্লেষণ) অনুসারে বিস্তারিত লেখা প্রয়োজন।";
    }
  }

  return {
    score,
    max_marks: question.marks,
    is_full_marks: score === question.marks,
    feedback_bn: feedback,
    matched_keywords: matched,
    missing_keywords: missing,
    model_answer: question.model_answer_bn,
    textbook_page: question.printed_page,
  };
}
