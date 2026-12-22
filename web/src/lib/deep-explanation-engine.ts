import { toBengaliDigits } from "./i18n";
import { genericExplanation } from "./quiz-help";

export interface DeepExplanationInput {
  questionText: string;
  options: string[];
  selectedIndex?: number | null;
  correctIndex: number;
  baseExplanation: string;
  subject?: string;
  pageRange?: string;
  lang: "bn" | "en";
}

export interface DeepExplanationResult {
  isCorrect: boolean;
  wasAnswered: boolean;
  whyWrongText: string | null;
  coreExplanation: string;
  stepByStepPoints: string[];
  memoryTip: string;
  speechScript: string;
}

function detectSpecificWrongReasonBn(
  q: string,
  chosen: string,
  correct: string
): string | null {
  const qLower = q.toLowerCase();
  const cLower = chosen.toLowerCase();

  // Prime number misconceptions
  if (q.includes("মৌলিক সংখ্যা") || qLower.includes("prime")) {
    if (chosen.trim() === "১" || chosen.trim() === "1") {
      return `তুমি "১" বেছে নিয়েছো, কিন্তু ১ মৌলিক সংখ্যা নয়। মৌলিক সংখ্যার ঠিক দুটি ভিন্ন গুণনীয়ক (১ এবং সেই সংখ্যা নিজে) থাকতে হয় — ১-এর গুণনীয়ক মাত্র একটি (শুধু ১)।`;
    }
    if (chosen.trim() === "০" || chosen.trim() === "0") {
      return `তুমি "০" বেছে নিয়েছো, কিন্তু ০ কোনো স্বাভাবিক সংখ্যা নয় এবং শূন্য দিয়ে কোনো সংখ্যাকে ভাগ করা যায় না — তাই ০ মৌলিক সংখ্যা নয়।`;
    }
    if (chosen.trim() === "৩" || chosen.trim() === "3") {
      return `তুমি "৩" বেছে নিয়েছো। ৩ একটি মৌলিক সংখ্যা ঠিকই, তবে প্রশ্নটি চেয়েছে "সবচেয়ে ছোট" স্বাভাবিক মৌলিক সংখ্যা — ২ হলো ৩-এর চেয়ে ছোট এবং গণিতের একমাত্র জোড় মৌলিক সংখ্যা।`;
    }
  }

  // Simple vs Compound interest formula misconceptions
  if (q.includes("সরল মুনাফা") || qLower.includes("simple interest")) {
    if (cLower.includes("(1 + r)") || cLower.includes("(1+r)") || cLower.includes("n")) {
      if (chosen.includes("^") || chosen.includes("(")) {
        return `তুমি "${chosen}" বেছে নিয়েছো — এটি চক্রবৃদ্ধি মূলধন বা সবৃদ্ধিমূল (C = P(1+r)^n) সংক্রান্ত সূত্র, সরল মুনাফার সূত্র নয়। সরল মুনাফায় আসল (P), হার (r) ও সময় (n) সরাসরি গুণ হয়।`;
      }
      if (chosen.includes("/")) {
        return `তুমি "${chosen}" বেছে নিয়েছো, কিন্তু মুনাফা নির্ণয়ে আসল, হার ও সময় ভাগ হয় না; বরং I = Prn অনুযায়ী তিনটি রাশি গুণ হয়।`;
      }
    }
  }

  // Triangle interior angles
  if (q.includes("ত্রিভুজ") && q.includes("কোণের সমষ্টি")) {
    if (chosen.includes("৪")) {
      return `তুমি "${chosen}" বেছে নিয়েছো — ৪ সমকোণ (৩৬০°) হলো চতুর্ভুজের চার কোণের সমষ্টি, ত্রিভুজের তিন কোণের সমষ্টি নয়। ত্রিভুজের তিন কোণের যোগফল সবসময় ২ সমকোণ বা ১৮০°।`;
    }
    return `তুমি "${chosen}" বেছে নিয়েছো, কিন্তু ইউক্লিডীয় জ্যামিতি অনুযায়ী যেকোনো ত্রিভুজের তিনটি কোণের সমষ্টি সর্বদা ১৮০° অর্থাৎ ২ সমকোণের সমান।`;
  }

  // Profit/Loss percentage
  if ((q.includes("লাভ") || q.includes("ক্ষতি")) && q.includes("%")) {
    return `তুমি "${chosen}" বেছে নিয়েছো। শতকরা লাভ বা ক্ষতি সবসময় ক্রয়মূল্যের ওপর হিসাব করতে হয়: (মোট লাভ বা ক্ষতি ÷ ক্রয়মূল্য) × ১০০% — বিক্রয়মূল্যের ওপর নয়।`;
  }

  // Bangla Sadhu / Cholito / Grammar
  if (q.includes("সাধু") || q.includes("চলিত") || q.includes("তৎসম") || q.includes("বাক্যের")) {
    return `তুমি "${chosen}" বেছে নিয়েছো, কিন্তু বাংলা ব্যাকরণের প্রমিত নিয়ম অনুযায়ী এটি এই সংজ্ঞা বা শ্রেণিবিভাগের শর্ত পূরণ করে না; সঠিক উত্তর হলো "${correct}"।`;
  }

  return null;
}

export function buildDeepQuestionExplanation(
  input: DeepExplanationInput
): DeepExplanationResult {
  const {
    questionText,
    options,
    selectedIndex,
    correctIndex,
    baseExplanation,
    subject = "",
    pageRange = "",
    lang,
  } = input;

  const wasAnswered = selectedIndex !== null && selectedIndex !== undefined && selectedIndex >= 0;
  const isCorrect = wasAnswered && selectedIndex === correctIndex;
  const chosenText = wasAnswered ? options[selectedIndex] : null;
  const correctText = options[correctIndex] ?? "";
  const otherDistractors = options.filter((_, idx) => idx !== correctIndex);

  if (lang === "en") {
    const whyWrongText = !isCorrect && chosenText
      ? `You selected "${chosenText}" (Option ${selectedIndex! + 1}). Unlike "${correctText}", "${chosenText}" does not satisfy the exact definition, formula, or condition stated in the question.`
      : null;

    const coreExplanation = genericExplanation({
      question: questionText, options, studentAnswer: chosenText,
      correctAnswer: correctText, explanation: baseExplanation,
      subject, isCorrect, lang: "en",
    });

    const stepByStepPoints: string[] = [
      `Core Concept: ${coreExplanation}`,
      `Why "${correctText}" fits: Re-read the key phrase in "${questionText}" — "${correctText}" directly matches the required rule.`,
      otherDistractors.length > 0
        ? `Why other options (${otherDistractors.slice(0, 2).join(", ")}) are incorrect: They either belong to a different formula/category or miss a key constraint in the question.`
        : `Verify by plugging "${correctText}" back into the question statement.`,
    ];

    const memoryTip = pageRange
      ? `Review pages ${pageRange}${subject ? ` in ${subject}` : ""} and practice 2 similar problems to lock this concept in memory.`
      : `Summarize this rule in your own words in your notebook so you can spot traps quickly during exams.`;

    const speechScript = isCorrect
      ? `Great job! You chose the right answer: ${correctText}. Here is why it works: ${coreExplanation} ${memoryTip}`
      : `${whyWrongText ? `Not quite! ${whyWrongText} ` : ""}The correct answer is ${correctText}. Let's understand it step by step: ${coreExplanation} Remember this tip: ${memoryTip}`;

    return {
      isCorrect,
      wasAnswered,
      whyWrongText,
      coreExplanation,
      stepByStepPoints,
      memoryTip,
      speechScript,
    };
  }

  // Bengali in-depth pedagogical explanation
  let whyWrongText: string | null = null;
  if (!isCorrect && chosenText) {
    const specific = detectSpecificWrongReasonBn(questionText, chosenText, correctText);
    whyWrongText =
      specific ||
      `তুমি "${chosenText}" (${toBengaliDigits(selectedIndex! + 1)}) বেছে নিয়েছো। কিন্তু প্রশ্নের মূল শর্ত ও পাঠ্যবইয়ের নিয়ম বিশ্লেষণ করলে দেখা যায় "${chosenText}" এই ক্ষেত্রের জন্য প্রযোজ্য নয় — এটি একটি কাছাকাছি বিভ্রান্তিকর বিকল্প (distractor)।`;
  }

  const coreExplanation = genericExplanation({
    question: questionText, options, studentAnswer: chosenText,
    correctAnswer: correctText, explanation: baseExplanation,
    subject, isCorrect, lang: "bn",
  });

  const stepByStepPoints: string[] = [
    `মূল ধারণা ও সূত্র: ${coreExplanation}`,
    `সঠিক উত্তর যাচাই: প্রশ্নের মূল অংশ ("${questionText.length > 65 ? `${questionText.slice(0, 65)}...` : questionText}") লক্ষ্য করলে দেখা যায়, এখানে সরাসরি "${correctText}"-এর শর্তটিই পূরণ হয়।`,
    otherDistractors.length > 0
      ? `বাকি অপশনগুলো কেন বাদ যাবে: "${otherDistractors.slice(0, 2).join('", "')}" ইত্যাদি বিকল্পগুলো সম্পর্কিত অন্য নিয়ম বা ভিন্ন মানের সাথে যুক্ত, তাই এগুলো সঠিক নয়।`
      : `নিশ্চিত হতে সঠিক উত্তর "${correctText}" দিয়ে প্রশ্নটি আরেকবার মিলিয়ে নাও।`,
  ];

  const memoryTip = pageRange
    ? `পাঠ্যবইয়ের পৃষ্ঠা ${toBengaliDigits(pageRange)} থেকে এই অংশটি একবার দাগিয়ে পড়ে নাও এবং খাতায় মূল পয়েন্টটি লিখে রাখো — পরীক্ষায় আর কখনো ভুল হবে না!`
    : `এই নিয়মটি নিজের ভাষায় খাতায় ২ লাইনে নোট করে রাখো, তাহলে পরীক্ষায় দ্রুত ও নির্ভুল উত্তর দিতে পারবে!`;

  const speechScript = isCorrect
    ? `সাবাশ! তুমি একদম সঠিক উত্তর দিয়েছো, সঠিক উত্তর হলো ${correctText}। চলো মূল বিষয়টি ঝালাই করি: ${coreExplanation} বাডির পরামর্শ হলো, ${memoryTip}`
    : `${whyWrongText ? `মন খারাপ কোরো না! ${whyWrongText} ` : ""}সঠিক উত্তরটি হলো ${correctText}। চলো ধাপে ধাপে বুঝে নিই: ${coreExplanation} মনে রাখার জন্য ${memoryTip}`;

  return {
    isCorrect,
    wasAnswered,
    whyWrongText,
    coreExplanation,
    stepByStepPoints,
    memoryTip,
    speechScript,
  };
}
