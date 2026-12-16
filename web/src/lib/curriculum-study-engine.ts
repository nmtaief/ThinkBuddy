import studyDataset from "./curriculum_study_dataset.json";
import questionsDataset from "./curriculum_questions_dataset.json";
import nctbCatalog from "./nctb_catalog.json";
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

// Educational Board exam names for authentic board questions (Class 8, 9, 10 only!)
const EDUCATION_BOARDS = [
  "ঢাকা বোর্ড",
  "রাজশাহী বোর্ড",
  "চট্টগ্রাম বোর্ড",
  "কুমিল্লা বোর্ড",
  "দিনাজপুর বোর্ড",
  "যশোর বোর্ড",
  "বরিশাল বোর্ড",
  "সিলেট বোর্ড",
  "ময়মনসিংহ বোর্ড",
];

export function getStudyBreakdownForTask(options: {
  subjectSlug?: string;
  subjectName?: string;
  chapterNumber?: number;
  chapterTitle?: string;
  part?: number;
  totalParts?: number;
  classLevel?: number;
}): ResolvedStudySession {
  const {
    subjectSlug = "",
    subjectName = "",
    chapterNumber = 1,
    chapterTitle = "",
    part = 1,
    totalParts = 3,
    classLevel = 8,
  } = options;

  // Infer class level from slug or name if not explicitly provided
  let effClassLevel = classLevel;
  const classMatch = subjectSlug.match(/^c(\d+)_/i) || subjectName.match(/শ্রেণি\s*(\d+)|Class\s*(\d+)/i);
  if (classMatch) {
    effClassLevel = parseInt(classMatch[1] || classMatch[2], 10) || classLevel;
  }
  const isSchoolExamOnly = effClassLevel <= 7; // Class 6 and 7 do NOT have Board Exams in Bangladesh

  // 1. Check curated chapter dataset first
  const curatedKey = `${subjectSlug}_ch${chapterNumber}`.toLowerCase();
  const curatedChapter = (studyDataset.curated_chapters as Record<string, any>)[curatedKey];

  if (curatedChapter) {
    const requestedPart = Math.min(Math.max(1, part), curatedChapter.parts?.length || 1);
    const partData = curatedChapter.parts[requestedPart - 1];

    if (partData) {
      const allKeyPoints: string[] = (partData.pages_breakdown || []).flatMap((p: any) => p.key_points || []);
      const coreConcepts = curatedChapter.notes?.core_concepts || allKeyPoints.slice(0, 3);
      const formulas = curatedChapter.notes?.key_formulas_or_reactions || allKeyPoints.filter((kp: string) =>
        kp.includes("=") || kp.includes("সূত্র") || kp.includes("সমীকরণ") || kp.includes("formula")
      );

      const tips = isSchoolExamOnly
        ? [
            `বিদ্যালয় বার্ষিক ও ধারাবাহিক মূল্যায়নে '${partData.title}' থেকে ধারণাভিত্তিক প্রশ্ন ও বাস্তব শিখন যাচাই করা হবে।`,
            `পাঠ্যবইয়ের চিত্র ও ছকগুলো সুন্দরভাবে খাতায় এঁকে উপস্থাপন করলে পূর্ণ নম্বর পাওয়া যায়।`,
            `নতুন শিক্ষাক্রমের মূল্যায়ন কাঠামো অনুযায়ী মুখস্থ না করে নিজের ভাষায় ব্যাখ্যা লেখো।`,
          ]
        : (curatedChapter.notes?.exam_strategy_tips || curatedChapter.notes?.board_exam_tips || [
            `বোর্ড পরীক্ষায় '${partData.title}' থেকে প্রতি বছর জ্ঞান ও অনুধাবনমূলক প্রশ্ন আসে।`,
            `চিত্র ও সমীকরণ সুস্পষ্টভাবে খাতায় উপস্থাপন করলে পূর্ণ নম্বর পাওয়া যায়।`,
            `সৃজনশীল প্রশ্নের 'গ' ও 'ঘ' অংশে পাঠ্যবইয়ের মূল ধারণার সঠিক প্রয়োগ দেখাও।`,
          ]);

      const notesData: StudyNotesData = {
        core_concepts: coreConcepts.length > 0 ? coreConcepts : [partData.title],
        key_formulas_or_reactions: formulas.length > 0 ? formulas : [`অধ্যায় ${curatedChapter.chapter_number} এর গুরুত্বপূর্ণ সংজ্ঞাসমূহ`],
        board_exam_tips: isSchoolExamOnly ? undefined : tips,
        exam_strategy_tips: tips,
      };

      // Ensure we always provide 15 questions for the quiz
      const resolvedQuiz = (partData.quiz_questions && partData.quiz_questions.length >= 15)
        ? partData.quiz_questions
        : getQuizQuestionsForSubjectAndChapter({
            subject: curatedChapter.subject_name_bn || subjectName || "পাঠ্যবই",
            chapterNumber: curatedChapter.chapter_number || chapterNumber,
            chapterTitle: curatedChapter.chapter_title_bn || chapterTitle,
            classLevel: effClassLevel,
            part: requestedPart,
            startPage: partData.printed_page_start,
            endPage: partData.printed_page_end,
            count: 15,
            curatedQuestions: partData.quiz_questions || [],
          });

      return {
        book_title: `${curatedChapter.subject_name_bn} (NCTB Class ${effClassLevel})`,
        chapter_title: `অধ্যায় ${curatedChapter.chapter_number}: ${curatedChapter.chapter_title_bn}`,
        printed_page_start: partData.printed_page_start,
        printed_page_end: partData.printed_page_end,
        chapter_part: requestedPart,
        chapter_total_parts: curatedChapter.parts.length,
        pages_breakdown: partData.pages_breakdown,
        homework_tasks: partData.homework_tasks,
        notes: notesData,
        quiz_questions: resolvedQuiz,
      };
    }
  }

  // 2. Dynamic Resolution from NCTB Catalog
  const matchedSubject = (nctbCatalog as any[]).find(
    (s) =>
      s.slug === subjectSlug ||
      (subjectName && s.name_bn.includes(subjectName)) ||
      (subjectName && subjectName.includes(s.name_bn))
  );

  const effSubjectName = matchedSubject?.name_bn || subjectName || "পাঠ্যবই";
  const bookTitle = `${effSubjectName} (NCTB শ্রেণি ${effClassLevel})`;

  // Find chapter from catalog
  const catalogChapters = matchedSubject?.chapters || [];
  const foundChapter = catalogChapters.find(
    (ch: any) =>
      ch.number === chapterNumber ||
      (chapterTitle && ch.title_bn.includes(chapterTitle)) ||
      (chapterTitle && chapterTitle.includes(ch.title_bn))
  );

  const effChapterNum = foundChapter?.number || chapterNumber || 1;
  const effChapterTitle = foundChapter?.title_bn || chapterTitle || `অধ্যায় ${effChapterNum}`;

  // Estimate realistic printed page range
  const basePageStart = Math.max(1, (effChapterNum - 1) * 16 + 1);
  const basePageEnd = basePageStart + 15;

  const currentPart = Math.min(Math.max(1, part), totalParts);
  const partPagesCount = 3;
  const partPageStart = basePageStart + (currentPart - 1) * partPagesCount;
  const partPageEnd = partPageStart + partPagesCount - 1;

  // Board question name ONLY for class 8, 9, 10; NEVER for Class 6/7
  const boardName = isSchoolExamOnly
    ? "বিদ্যালয় মূল্যায়ন"
    : EDUCATION_BOARDS[(effChapterNum + currentPart) % EDUCATION_BOARDS.length];

  // Domain classifiers
  const isICT =
    effSubjectName.includes("তথ্য") ||
    effSubjectName.includes("প্রযুক্তি") ||
    subjectSlug.includes("ict");
  const isMath =
    effSubjectName.includes("গণিত") ||
    subjectSlug.includes("math");
  const isScience =
    effSubjectName.includes("বিজ্ঞান") ||
    effSubjectName.includes("পদার্থ") ||
    effSubjectName.includes("রসায়ন") ||
    effSubjectName.includes("জীব") ||
    subjectSlug.includes("physics") ||
    subjectSlug.includes("chemistry") ||
    subjectSlug.includes("biology");
  const isEnglish =
    effSubjectName.toLowerCase().includes("english") ||
    subjectSlug.includes("english");
  const isBangla =
    effSubjectName.includes("বাংলা") ||
    subjectSlug.includes("bangla");
  const isBGS =
    effSubjectName.includes("বাংলাদেশ") ||
    effSubjectName.includes("ইতিহাস") ||
    effSubjectName.includes("পৌরনীতি") ||
    subjectSlug.includes("bgs");

  let pageBreakdowns: PageStudyBreakdown[] = [];
  let homeworkTasks: HomeworkTask[] = [];
  let dynamicNotes: StudyNotesData;

  // Third HW Task Label: School Assessment for Class 6/7; Board CQ for Class 8/9/10
  const hw3Prefix = isSchoolExamOnly
    ? "বিদ্যালয় সামষ্টিক মূল্যায়ন"
    : `বোর্ড সৃজনশীল প্রশ্ন (${boardName})`;

  if (isICT) {
    pageBreakdowns = [
      {
        page: partPageStart,
        title: `${effChapterTitle} - মূল প্রযুক্তিগত ধারণা ও উপাত্ত প্রক্রিয়া`,
        summary_bn: `তথ্য ও উপাত্তের রূপান্তর, আধুনিক যোগাযোগ মাধ্যম এবং বাস্তব ক্ষেত্রে ডিজিটাল প্রযুক্তির মৌলিক কার্যপদ্ধতি।`,
        key_points: [
          `উপাত্ত প্রক্রিয়াকরণের মাধ্যমে অর্থপূর্ণ তথ্যে রূপান্তর।`,
          `কম্পিউটার ও ডিজিটাল নেটওয়ার্কের প্রাথমিক উপযোগিতা।`,
          `দৈনন্দিন জীবনে ই-সার্ভিস ও দ্রুত যোগাযোগের গুরুত্ব।`,
        ],
      },
      {
        page: partPageStart + 1,
        title: `${effChapterTitle} - হার্ডওয়্যার, সফটওয়্যার ও নিরাপত্তা ব্যবস্থা`,
        summary_bn: `ইনপুট-আউটপুট ডিভাইসের ভূমিকা, অ্যাপ্লিকেশন সফটওয়্যারের ব্যবহার এবং পাসওয়ার্ড ও সাইবার সুরক্ষার নিয়মাবলী।`,
        key_points: [
          `ইনপুট, মেমোরি, প্রসেসর ও আউটপুটের সমন্বিত কার্যধারা।`,
          `শক্তিশালী পাসওয়ার্ড ও ডিজিটাল ভাইরাস থেকে সুরক্ষা।`,
          `নেটওয়ার্ক টপোলজি ও তথ্য আদান-প্রদানের মাধ্যম।`,
        ],
      },
      {
        page: partPageStart + 2,
        title: `${effChapterTitle} - বাস্তব জীবনে নিরাপদ ও নৈতিক প্রয়োগ`,
        summary_bn: `ই-লার্নিং, ই-কমার্স ও নাগরিক সেবায় প্রযুক্তির নৈতিক ব্যবহার এবং সাইবার অপরাধ প্রতিরোধের সচেতনতা।`,
        key_points: [
          `সামাজিক যোগাযোগ ও ইন্টারনেটের নৈতিক ব্যবহার।`,
          `কপিরাইট আইন ও তথ্য অধিকার সুরক্ষার গুরুত্ব।`,
          `ডিজিটাল বাংলাদেশ ও স্মার্ট সেবা ব্যবস্থার সুফল।`,
        ],
      },
    ];

    homeworkTasks = [
      {
        id: `hw_${subjectSlug || "ict"}_${effChapterNum}_1`,
        title_bn: `পাঠ্যবইয়ের পৃষ্ঠা ${partPageStart} এর আলোকে তথ্য ও উপাত্তের ৩টি সুস্পষ্ট পার্থক্য খাতায় লিখো।`,
        completed: false,
      },
      {
        id: `hw_${subjectSlug || "ict"}_${effChapterNum}_2`,
        title_bn: `${effChapterTitle} এর আলোচিত প্রযুক্তির ১টি প্রধান সুবিধা ও ১টি চ্যালেঞ্জ খাতায় বিশ্লেষণ করো।`,
        completed: false,
      },
      {
        id: `hw_${subjectSlug || "ict"}_${effChapterNum}_3`,
        title_bn: `${hw3Prefix}: ডিজিটাল প্রযুক্তির অপব্যবহার রোধে একজন সচেতন শিক্ষার্থীর করণীয় ৪টি বাক্যে খাতায় লিপিবদ্ধ করো।`,
        completed: false,
      },
    ];

    dynamicNotes = {
      core_concepts: [
        "উপাত্ত কাঁচামাল এবং প্রক্রিয়াজাত ফলাফল হলো তথ্য।",
        "কম্পিউটার সিস্টেম ইনপুট ⟶ প্রসেসিং ⟶ আউটপুট চক্রে পরিচালিত হয়।",
        "নিরাপদ ইন্টারনেট ব্যবহারের জন্য জটিল পাসওয়ার্ড ও টু-ফ্যাক্টর অথেনটিকেশন অত্যাবশ্যক।",
      ],
      key_formulas_or_reactions: [
        "তথ্য (Information) = প্রক্রিয়াজাত উপাত্ত (Processed Data)",
        "ইনপুট (Input) ⟶ CPU (Control + ALU + Memory) ⟶ আউটপুট (Output)",
      ],
      exam_strategy_tips: isSchoolExamOnly
        ? [
            "বিদ্যালয় মূল্যায়নে বাস্তব জীবনের উদাহরণের মাধ্যমে উপাত্ত ও তথ্যের পার্থক্য তুলে ধরবে।",
            "কিবোর্ড, মাউস, মনিটর ও প্রিন্টারের কাজগুলো পরিষ্কার ছকে লিখবে।",
            "ইন্টারনেটের নিরাপদ ব্যবহারের নিয়মগুলো পয়েন্ট আকারে লিখবে।",
          ]
        : [
            "বোর্ড পরীক্ষায় ই-লার্নিং ও ই-গভর্ন্যান্সের সংজ্ঞা এবং বাস্তব প্রয়োগ প্রায় নিশ্চিতভাবে আসে।",
            "টপোলজির চিত্র (স্টার, বাস, রিং) পেন্সিল দিয়ে নিখুঁতভাবে এঁকে লেবেলিং করবে।",
            "সাইবার নিরাপত্তার প্রশ্নগুলোতে তথ্য অধিকার আইন ও সুরক্ষার ধাপগুলো লিখলে পূর্ণ নম্বর মেলে।",
          ],
    };
  } else if (isMath) {
    pageBreakdowns = [
      {
        page: partPageStart,
        title: `${effChapterTitle} - গাণিতিক মূল সূত্র ও প্রতিপাদন`,
        summary_bn: `অধ্যায়ের মৌলিক সূত্রাবলীর গাণিতিক ভিত্তি, প্রতীকের অর্থ এবং মৌলিক ধর্মসমূহের স্পষ্ট ধারণা।`,
        key_points: [
          `সূত্রের প্রতিটি প্রতীকের সুনির্দিষ্ট অর্থ ও একক।`,
          `গাণিতিক রাশির গঠন ও চলকের ভূমিকা স্পষ্টকরণ।`,
          `সহজ উদাহরণ দিয়ে সূত্রের সত্যতা যাচাই।`,
        ],
      },
      {
        page: partPageStart + 1,
        title: `${effChapterTitle} - সমস্যা বিশ্লেষণ ও আদর্শ সমাধান পদ্ধতি`,
        summary_bn: `পাঠ্যবইয়ের অনুশীলনীর সমস্যাগুলো ধাপে ধাপে সমীকরণ গঠন এবং সঠিক গণনার মাধ্যমে সমাধানের নিয়ম।`,
        key_points: [
          `প্রদত্ত উপাত্ত (Given Data) নির্ভুলভাবে চিহ্নিত করা।`,
          `উপযুক্ত সূত্র নির্বাচন ও মান প্রতিস্থাপন।`,
          `হিসাবের প্রতিটি ধাপ যুক্তিযুক্তভাবে খাতায় উপস্থাপন।`,
        ],
      },
      {
        page: partPageStart + 2,
        title: `${effChapterTitle} - সৃজনশীল প্রয়োগ ও জ্যামিতিক/বাস্তব যাচাই`,
        summary_bn: `দৈনন্দিন সমস্যায় গাণিতিক মডেল প্রয়োগ এবং বোর্ড/বিদ্যালয় পরীক্ষার কাঠামো অনুসারে সমাধান।`,
        key_points: [
          `জ্যামিতিক চিত্র ও যুক্তি প্রদর্শনে নিখুঁত পরিমাপ।`,
          `বিকল্প সমাধান বা যাচাইকরণ (Check) পদ্ধতির চর্চা।`,
          `চূড়ান্ত উত্তরের সাথে সঠিক একক (যেমন: মিটার, টাকা, %) লেখা।`,
        ],
      },
    ];

    homeworkTasks = [
      {
        id: `hw_${subjectSlug || "math"}_${effChapterNum}_1`,
        title_bn: `পৃষ্ঠা ${partPageStart} এর মৌলিক সূত্রটি খাতায় লিখে প্রতিটি প্রতীকের ব্যাখ্যা লিপিবদ্ধ করো।`,
        completed: false,
      },
      {
        id: `hw_${subjectSlug || "math"}_${effChapterNum}_2`,
        title_bn: `পাঠ্যবইয়ের পৃষ্ঠা ${partPageStart + 1} থেকে ২টি গুরুত্বপূর্ণ গাণিতিক সমস্যা নির্ভুলভাবে সমাধান করো।`,
        completed: false,
      },
      {
        id: `hw_${subjectSlug || "math"}_${effChapterNum}_3`,
        title_bn: `${hw3Prefix}: উদ্দীপকের তথ্যের আলোকে অজ্ঞাত রাশির মান এবং বাস্তব প্রয়োগ খাতায় নির্ণয় করো।`,
        completed: false,
      },
    ];

    dynamicNotes = {
      core_concepts: [
        `গাণিতিক সূত্রের সঠিক প্রয়োগ এবং চলকের মান নির্ণয়।`,
        `সমীকরণ গঠনের আগে সমস্যাটি অন্তত দুইবার মনোযোগ দিয়ে পাঠ করো।`,
        `চূড়ান্ত ফলাফলে একক ও ধনাত্মক/ঋণাত্মক চিহ্নের প্রতি বিশেষ সতর্ক থাকো।`,
      ],
      key_formulas_or_reactions: [
        `প্রদত্ত তথ্যের সমীকরণ গঠন: f(x) = ফলাফল`,
        `গাণিতিক শুদ্ধি পরীক্ষা: বামপক্ষ = ডানপক্ষ`,
      ],
      exam_strategy_tips: isSchoolExamOnly
        ? [
            "বিদ্যালয় পরীক্ষায় গণনা রাফ (Rough) কাজের জন্য ডানপাশে মার্জিন টেনে দেখাবে।",
            "প্রতিটি ধাপের পাশে সূত্রটি থার্ড ব্র্যাকেটে [∵ ...] উল্লেখ করবে।",
            "দশমিক ও ভগ্নাংশের হিসাব নির্ভুলভাবে সম্পন্ন করবে।",
          ]
        : [
            "বোর্ড পরীক্ষায় সৃজনশীল 'ক' সরাসরি সংজ্ঞামূলক, 'খ' ২ নম্বরের সূত্র প্রয়োগ, 'গ' ও 'ঘ' ৪ নম্বরের পূর্ণাঙ্গ সমাধান।",
            "গণিতে কাটাকাটি এড়িয়ে পরিষ্কার হস্তাক্ষরে সমাধান উপস্থাপন করবে।",
            "শেষ লাইনে 'উত্তর:' লিখে সংখ্যা এবং একক স্পষ্টভাবে উল্লেখ করবে।",
          ],
    };
  } else if (isScience) {
    pageBreakdowns = [
      {
        page: partPageStart,
        title: `${effChapterTitle} - বৈজ্ঞানিক তত্ত্ব ও মৌলিক পরিভাষা`,
        summary_bn: `বৈজ্ঞানিক নীতি, প্রকৃতির নিয়মাবলী, ভৌত রাশি এবং জীব ও ভৌত জগতের মৌলিক আচরণ।`,
        key_points: [
          `সংজ্ঞা ও পরিভাষাগুলোর নিখুঁত বৈজ্ঞানিক অর্থ।`,
          `ভৌত রাশি, একক ও মাত্রা চিহ্নিতকরণ।`,
          `বৈজ্ঞানিক প্রক্রিয়ার কার্যকারণ সম্পর্ক অনুধাবন।`,
        ],
      },
      {
        page: partPageStart + 1,
        title: `${effChapterTitle} - গঠনবিন্যাস, চিত্র ও সমীকরণ`,
        summary_bn: `প্রক্রিয়ার ধারাবাহিক ধাপ, রাসায়নিক বা ভৌত সমীকরণের সমতাকরণ এবং অভ্যন্তরীণ চিত্রায়ন।`,
        key_points: [
          `সমীকরণ ও ভৌত পরিবর্তনের ভারসাম্য রক্ষা করা।`,
          `চিত্রের বিভিন্ন অংশের সঠিক নাম পেন্সিল দিয়ে লেবেলিং।`,
          `পরীক্ষাগারে প্রক্রিয়াটি প্রদর্শনের সঠিক ধারাবাহিকতা।`,
        ],
      },
      {
        page: partPageStart + 2,
        title: `${effChapterTitle} - পরিবেশগত প্রভাব ও বাস্তব উপযোগিতা`,
        summary_bn: `মানবকল্যাণে ও প্রাকৃতিক ভারসাম্য রক্ষায় এই বৈজ্ঞানিক বিষয়ের ভূমিকা এবং দৈনন্দিন জীবনে প্রয়োগ।`,
        key_points: [
          `জীবজগৎ ও পরিবেশের সাথে বিষয়ের আন্তঃসম্পর্ক।`,
          `চিকিৎসা, কৃষি বা প্রযুক্তি ক্ষেত্রে সরাসরি ব্যবহার।`,
          `পরিবেশ দূষণ রোধে বৈজ্ঞানিক জ্ঞানের সঠিক প্রয়োগ।`,
        ],
      },
    ];

    homeworkTasks = [
      {
        id: `hw_${subjectSlug || "sci"}_${effChapterNum}_1`,
        title_bn: `${effChapterTitle} সংক্রান্ত মূল প্রক্রিয়ার একটি পরিষ্কার চিহ্নিত চিত্র খাতায় আঁকো।`,
        completed: false,
      },
      {
        id: `hw_${subjectSlug || "sci"}_${effChapterNum}_2`,
        title_bn: `পৃষ্ঠা ${partPageStart + 1} এর আলোচিত বৈজ্ঞানিক প্রক্রিয়ার প্রধান সমীকরণ বা সূত্রটি খাতায় ব্যাখ্যা করো।`,
        completed: false,
      },
      {
        id: `hw_${subjectSlug || "sci"}_${effChapterNum}_3`,
        title_bn: `${hw3Prefix}: উদ্দীপকে উল্লিখিত বৈজ্ঞানিক ঘটনার কারণ ও পরিবেশগত তাৎপর্য খাতায় বিশ্লেষণ করো।`,
        completed: false,
      },
    ];

    dynamicNotes = {
      core_concepts: [
        `প্রকৃতির ভৌত ও জৈব প্রক্রিয়ার অন্তর্নিহিত কারণ অনুসন্ধান।`,
        `সমীকরণ ও চিত্রে বৈজ্ঞানিক চিহ্নের সঠিক ব্যবহার।`,
        `পরিবেশের ভারসাম্য ও স্বাস্থ্য সুরক্ষায় বিজ্ঞানের প্রয়োগ।`,
      ],
      key_formulas_or_reactions: [
        `বিক্রিয়ক ⟶ উৎপাদ (সূর্যালোক / প্রভাবক)`,
        `বল F = ma অথবা কাজ W = Fs (প্রযোজ্য ক্ষেত্রে)`,
      ],
      exam_strategy_tips: isSchoolExamOnly
        ? [
            "শ্রেণি ৬ ও ৭ এর বিজ্ঞানে মুখস্থ উত্তরের চেয়ে ব্যবহারিক পর্যবেক্ষণ ও চিত্রের লেবেলিংয়ে বেশি নম্বর থাকে।",
            "পেন্সিল দিয়ে চিত্র এঁকে ডানপাশে তিরচিহ্ন দিয়ে নামগুলো লিখবে।",
            "সংজ্ঞায় নিজস্ব শব্দের বদলে বইয়ের মূল বৈজ্ঞানিক শব্দগুলো ব্যবহার করবে।",
          ]
        : [
            "বোর্ড পরীক্ষায় বিজ্ঞানের চিত্র ও সমীকরণের সঠিক সমতাকরণ পূর্ণ নম্বর নিশ্চিত করে।",
            "উদ্দীপক ভালো করে পড়ে কোন অধ্যায়ের কোন প্রক্রিয়ার ইঙ্গিত করা হয়েছে তা আগে শনাক্ত করবে।",
            "'ঘ' অংশের জন্য তুলনামূলক বিশ্লেষণ ও পরিবেশগত মতামত প্রদান আবশ্যক।",
          ],
    };
  } else if (isEnglish) {
    pageBreakdowns = [
      {
        page: partPageStart,
        title: `${effChapterTitle} - Reading Comprehension & Vocabulary`,
        summary_bn: `Understanding main ideas, contextual word meanings, and thematic orientation of the lesson.`,
        key_points: [
          `Identify key thematic vocabulary and synonyms/antonyms.`,
          `Understand the author's primary perspective and message.`,
          `Extract explicit information and contextual inferences.`,
        ],
      },
      {
        page: partPageStart + 1,
        title: `${effChapterTitle} - Grammatical Structures & Usage`,
        summary_bn: `Grammar focus on tense agreement, sentence structure, prepositions, and structural mechanics.`,
        key_points: [
          `Rule-based sentence transformations and voice/narration rules.`,
          `Appropriate prepositions and article applications.`,
          `Connecting clauses with coherent linking words.`,
        ],
      },
      {
        page: partPageStart + 2,
        title: `${effChapterTitle} - Guided Writing & Assessment`,
        summary_bn: `Answering short comprehension questions, dialog writing, and paragraph formulation.`,
        key_points: [
          `Drafting accurate answers without verbatim copy-pasting.`,
          `Maintaining grammatical agreement and punctuation accuracy.`,
          `Organizing coherent paragraphs with a clear topic sentence.`,
        ],
      },
    ];

    homeworkTasks = [
      {
        id: `hw_${subjectSlug || "eng"}_${effChapterNum}_1`,
        title_bn: `Write down 5 new vocabulary words from page ${partPageStart} along with their English synonyms and Bengali meanings.`,
        completed: false,
      },
      {
        id: `hw_${subjectSlug || "eng"}_${effChapterNum}_2`,
        title_bn: `Complete the grammar exercises on page ${partPageStart + 1} in your exercise book.`,
        completed: false,
      },
      {
        id: `hw_${subjectSlug || "eng"}_${effChapterNum}_3`,
        title_bn: `${hw3Prefix}: Write a short paragraph of 5-6 sentences on the central theme of this unit.`,
        completed: false,
      },
    ];

    dynamicNotes = {
      core_concepts: [
        "Master the 5 core vocabulary words in their sentence context.",
        "Ensure subject-verb agreement across all written answers.",
        "Never copy sentences blindly from the passage; use original sentence framing.",
      ],
      key_formulas_or_reactions: [
        "Active to Passive: Object + be verb + V3 + by + Subject",
        "Direct to Indirect: Tense shift + Pronoun adjustment",
      ],
      exam_strategy_tips: isSchoolExamOnly
        ? [
            "Focus on spelling, handwriting neatness, and capital letters at sentence starts.",
            "Write answers to comprehension questions in complete sentences.",
          ]
        : [
            "For Board Exams, avoid single-word answers in passage questions; write full structural sentences.",
            "In summary writing, limit yourself to one-third of the original text without quotations.",
          ],
    };
  } else {
    // Bangla, BGS, Religion, Humanities, Commerce
    pageBreakdowns = [
      {
        page: partPageStart,
        title: `${effChapterTitle} - মূল ভাববস্তু ও ঐতিহাসিক/সামাজিক প্রেক্ষাপট`,
        summary_bn: `পাঠের মূল বক্তব্য, কবি বা লেখকের দৃষ্টিভঙ্গি এবং সংশ্লিষ্ট সামাজিক বা ঐতিহাসিক প্রেক্ষাপটের ব্যাখ্যা।`,
        key_points: [
          `মূল বক্তব্য ও লেখকের নৈতিক বা জাতীয় বার্তা অনুধাবন।`,
          `গুরুত্বপূর্ণ শব্দার্থ, টিকা এবং তথ্যতালিকা চিহ্নিতকরণ।`,
          `বাস্তব জীবনের সাথে পাঠের প্রসঙ্গের মেলবন্ধন।`,
        ],
      },
      {
        page: partPageStart + 1,
        title: `${effChapterTitle} - অনুধাবনমূলক বিশ্লেষণ ও চরিত্র/নীতি চর্চা`,
        summary_bn: `পাঠের রূপক বা ভাবার্থ বিশ্লেষণ, চরিত্রসমূহের ভূমিকা এবং সামাজিক মূল্যবোধের তাত্পর্য।`,
        key_points: [
          `অনুধাবনমূলক প্রশ্নের জন্য নিজের ভাষায় অর্থ প্রকাশের দক্ষতা।`,
          `তুলনামূলক বিশ্লেষণ ও যুক্তি উপস্থাপন।`,
          `গুরুত্বপূর্ণ উক্তি বা আইনের তাৎপর্য ব্যাখ্যা।`,
        ],
      },
      {
        page: partPageStart + 2,
        title: `${effChapterTitle} - সৃজনশীল প্রয়োগ ও মূল্যায়ন`,
        summary_bn: `সমসাময়িক সমাজ ও জাতীয় জীবনের সাথে পাঠের তুলনা এবং সৃজনশীল উত্তরের ধারাবাহিক কাঠামো।`,
        key_points: [
          `উদ্দীপকের সাথে পাঠের সাদৃশ্য ও বৈসাদৃশ্য চিহ্নিত করা।`,
          `উচ্চতর দক্ষতামূলক প্রশ্নে নিজের সুস্পষ্ট যৌক্তিক মতামত।`,
          `সৃজনশীল কাঠামোর প্রতিটি স্তরের পূর্ণাঙ্গ উত্তর দান।`,
        ],
      },
    ];

    homeworkTasks = [
      {
        id: `hw_${subjectSlug || "sub"}_${effChapterNum}_1`,
        title_bn: `${effChapterTitle} পাঠের মূল বার্তা বা শিক্ষা নিজের ভাষায় ৫টি বাক্যে খাতায় লিখো।`,
        completed: false,
      },
      {
        id: `hw_${subjectSlug || "sub"}_${effChapterNum}_2`,
        title_bn: `পৃষ্ঠা ${partPageStart + 1} থেকে ২টি গুরুত্বপূর্ণ অনুধাবনমূলক প্রশ্ন ও উত্তর খাতায় লিপিবদ্ধ করো।`,
        completed: false,
      },
      {
        id: `hw_${subjectSlug || "sub"}_${effChapterNum}_3`,
        title_bn: `${hw3Prefix}: পাঠের আলোকে উদ্দীপকের ঘটনার যৌক্তিক মূল্যায়ন খাতায় সম্পন্ন করো।`,
        completed: false,
      },
    ];

    dynamicNotes = {
      core_concepts: [
        `পাঠের মূল শিক্ষা ও জাতীয় মূল্যবোধের চেতনা অনুধাবন।`,
        `শব্দার্থ ও টীকাগুলো মনোযোগ দিয়ে আত্মস্থ করো।`,
        `সৃজনশীল প্রশ্নের উত্তর নিজের ভাষায় সাজিয়ে লেখো।`,
      ],
      key_formulas_or_reactions: [
        `সৃজনশীল উত্তর বিন্যাস: জ্ঞান (১) ⟶ অনুধাবন (২) ⟶ প্রয়োগ (৩) ⟶ উচ্চতর দক্ষতা (৪)`,
      ],
      exam_strategy_tips: isSchoolExamOnly
        ? [
            "বিদ্যালয় মূল্যায়নে কবিতার ভাবার্থ বা গদ্যের মূল বার্তা সহজ-সরল বাংলায় লিখবে।",
            "বানান ভুলের প্রতি সতর্ক থাকবে এবং দাড়ি-কমা যথাযথ স্থানে ব্যবহার করবে।",
          ]
        : [
            "বোর্ড পরীক্ষায় সময় ব্যবস্থাপনার দিকে নজর রাখবে; প্রতিটি সৃজনশীল প্রশ্নে ২০-২২ মিনিটের বেশি ব্যয় করবে না।",
            "'ক' অংশে ১ বাক্যে নিখুঁত উত্তর দেবে, 'খ' অংশে প্রথম প্যারায় মূল কারণ লিখে পরের প্যারায় ব্যাখ্যা করবে।",
          ],
    };
  }

  // Generate 15 contextual quiz questions if not curated
  const fallbackQuiz = getQuizQuestionsForSubjectAndChapter({
    subject: effSubjectName,
    chapterNumber: effChapterNum,
    chapterTitle: effChapterTitle,
    classLevel: effClassLevel,
    part: currentPart,
    startPage: partPageStart,
    endPage: partPageEnd,
    count: 15,
  });

  return {
    book_title: bookTitle,
    chapter_title: `অধ্যায় ${effChapterNum}: ${effChapterTitle}`,
    printed_page_start: partPageStart,
    printed_page_end: partPageEnd,
    chapter_part: currentPart,
    chapter_total_parts: totalParts,
    pages_breakdown: pageBreakdowns,
    homework_tasks: homeworkTasks,
    notes: dynamicNotes,
    quiz_questions: fallbackQuiz,
  };
}

/**
 * Generate 15 contextual MCQs for any subject, chapter and class level
 * Backed by authentic NCTB curriculum question pools.
 * Fully refreshed with seed & unique question IDs.
 */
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
  curatedQuestions?: StudySessionQuizQuestion[];
}): StudySessionQuizQuestion[] {
  const {
    subject,
    chapterNumber = 1,
    chapterTitle = "",
    classLevel = 8,
    part = 1,
    startPage = 1,
    endPage = 3,
    count = 15,
    seed,
    curatedQuestions = [],
  } = params;

  // Resolve numerical seed
  let numSeed = Date.now();
  if (typeof seed === "number" && !isNaN(seed)) {
    numSeed = Math.abs(seed) || Date.now();
  } else if (typeof seed === "string" && seed.trim().length > 0) {
    let hash = 0;
    for (let i = 0; i < seed.length; i++) {
      hash = (hash * 31 + seed.charCodeAt(i)) & 0xffffffff;
    }
    numSeed = Math.abs(hash) || Date.now();
  }

  // Seeded pseudo-random generator (LCG)
  let currentSeed = numSeed;
  const seededRandom = () => {
    currentSeed = (currentSeed * 1664525 + 1013904223) % 4294967296;
    return currentSeed / 4294967296;
  };

  // Determine matching subject pool
  const subLower = (subject || "").toLowerCase();
  let poolKey: "ict" | "math" | "science" | "english" | "bgs" | "bangla" = "bangla";

  if (
    subLower.includes("তথ্য") ||
    subLower.includes("প্রযুক্তি") ||
    subLower.includes("ict") ||
    subLower.includes("computer")
  ) {
    poolKey = "ict";
  } else if (
    subLower.includes("গণিত") ||
    subLower.includes("math") ||
    subLower.includes("geometry") ||
    subLower.includes("algebra")
  ) {
    poolKey = "math";
  } else if (
    subLower.includes("বিজ্ঞান") ||
    subLower.includes("পদার্থ") ||
    subLower.includes("রসায়ন") ||
    subLower.includes("জীব") ||
    subLower.includes("science") ||
    subLower.includes("physics") ||
    subLower.includes("chemistry") ||
    subLower.includes("biology")
  ) {
    poolKey = "science";
  } else if (
    subLower.includes("english") ||
    subLower.includes("ইংরেজি") ||
    subLower.includes("grammar")
  ) {
    poolKey = "english";
  } else if (
    subLower.includes("বাংলাদেশ") ||
    subLower.includes("বিশ্বপরিচয়") ||
    subLower.includes("পৌরনীতি") ||
    subLower.includes("ইতিহাস") ||
    subLower.includes("ভূগোল") ||
    subLower.includes("অর্থনীতি") ||
    subLower.includes("সমাজ") ||
    subLower.includes("bgs")
  ) {
    poolKey = "bgs";
  } else {
    poolKey = "bangla";
  }

  const rawPool =
    (questionsDataset.subject_pools as Record<string, any[]>)[poolKey] ||
    questionsDataset.subject_pools.bangla ||
    [];

  // Combine curated questions with dataset pool
  const candidatePool: Array<{
    question_bn: string;
    options_bn: string[];
    correctIndex: number;
    explanation_bn: string;
    question_en?: string;
    options_en?: string[];
    explanation_en?: string;
  }> = [];

  // Curated questions come first if provided
  for (const cq of curatedQuestions) {
    candidatePool.push({
      question_bn: cq.question_bn,
      options_bn: [...cq.options_bn],
      correctIndex: cq.correctIndex,
      explanation_bn: cq.explanation_bn,
      question_en: cq.question_en,
      options_en: cq.options_en ? [...cq.options_en] : undefined,
      explanation_en: cq.explanation_en,
    });
  }

  // Add questions from subject pool
  for (const q of rawPool) {
    candidatePool.push({
      question_bn: q.question_bn,
      options_bn: [...q.options_bn],
      correctIndex: q.correctIndex,
      explanation_bn: q.explanation_bn,
    });
  }

  // If candidatePool has fewer than count questions, supplement from secondary pools
  if (candidatePool.length < count) {
    const backupPool =
      poolKey === "bangla"
        ? questionsDataset.subject_pools.bgs
        : questionsDataset.subject_pools.bangla;
    for (const q of backupPool) {
      if (candidatePool.length >= count + 5) break;
      candidatePool.push({
        question_bn: q.question_bn,
        options_bn: [...q.options_bn],
        correctIndex: q.correctIndex,
        explanation_bn: q.explanation_bn,
      });
    }
  }

  // Seeded Fisher-Yates shuffle of questions
  const shuffledCandidates = [...candidatePool];
  for (let i = shuffledCandidates.length - 1; i > 0; i--) {
    const j = Math.floor(seededRandom() * (i + 1));
    [shuffledCandidates[i], shuffledCandidates[j]] = [
      shuffledCandidates[j],
      shuffledCandidates[i],
    ];
  }

  const targetCount = Math.max(1, Math.min(count, shuffledCandidates.length));
  const selectedQuestions = shuffledCandidates.slice(0, targetCount);

  // Build final questions with unique IDs & shuffled options
  return selectedQuestions.map((q, idx) => {
    // Unique ID incorporating seed, poolKey, and index
    const uniqueId = `q_${poolKey}_${idx + 1}_${numSeed % 1000000}`;

    // Options shuffling
    const origOptions = [...q.options_bn];
    const correctOptionText = origOptions[q.correctIndex] ?? origOptions[0];

    // Shuffle options using seededRandom
    const optionsWithOrder = origOptions.map((opt, oIdx) => ({
      text: opt,
      isCorrect: oIdx === q.correctIndex,
      sortKey: seededRandom(),
    }));
    optionsWithOrder.sort((a, b) => a.sortKey - b.sortKey);

    const shuffledOptions = optionsWithOrder.map((o) => o.text);
    const newCorrectIndex = optionsWithOrder.findIndex((o) => o.isCorrect);

    // Contextualize explanation
    let explanation = q.explanation_bn;
    if (!explanation) {
      explanation = `পাঠ্যবই পৃষ্ঠা ${startPage}–${endPage} এর মূল ভাব ও ধারণা বিশ্লেষণ করে সঠিক উত্তর নির্বাচন করা হয়েছে।`;
    }

    return {
      id: uniqueId,
      question_bn: q.question_bn,
      question_en: q.question_en,
      options_bn: shuffledOptions,
      options_en: q.options_en,
      correctIndex: newCorrectIndex >= 0 ? newCorrectIndex : 0,
      explanation_bn: explanation,
      explanation_en: q.explanation_en,
    };
  });
}

/**
 * Augment a generic study task with authentic NCTB pages and homework tasks
 */
export function enrichStudyTaskWithCurriculumData(task: StudyTask): StudyTask {
  let derivedChapter = 1;
  const numMatch = task.title.match(/অধ্যায়\s*(\d+)|Chapter\s*(\d+)|Unit\s*(\d+)|(\d+)/i);
  if (numMatch) {
    derivedChapter = parseInt(numMatch[1] || numMatch[2] || numMatch[3] || numMatch[4], 10) || 1;
  }

  const breakdown = getStudyBreakdownForTask({
    subjectSlug: task.subject,
    subjectName: task.subject,
    chapterNumber: derivedChapter,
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
