export type Language = "bn" | "en";

const BN_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];

export function toBengaliDigits(input: string | number): string {
  return String(input).replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

export const translations = {
  bn: {
    app: {
      title: "ThinkBuddy",
      tagline: "এনসিটিবি পাঠ্যবইভিত্তিক এআই শিক্ষা সহায়ক",
      switchLanguage: "ভাষা পরিবর্তন করুন",
      themeDark: "ডার্ক মোড",
      themeLight: "লাইট মোড",
    },
    auth: {
      logout: "লগআউট",
    },
    roles: {
      student: "শিক্ষার্থী",
      parent: "অভিভাবক",
      admin: "অ্যাডমিন",
    },
    nav: {
      today: "আজকের পড়া",
      plan: "পরিকল্পনা",
      quiz: "কুইজ",
      chat: "এআই বাডি",
      progress: "অগ্রগতি",
      revision: "রিভিশন",
      broadAnswer: "সৃজনশীল",
      children: "সন্তান",
      dashboard: "ড্যাশবোর্ড",
      studySetup: "পড়াশোনার সেটআপ",
      suggestions: "পরামর্শ",
      autoAdjustments: "স্বয়ংক্রিয় সমন্বয়",
      notifications: "নোটিফিকেশন",
      logout: "লগআউট",
    },
    notifications: {
      title: "নোটিফিকেশন সেটিংস",
      quietHours: "নীরব সময়",
      save: "সংরক্ষণ করুন",
      saved: "সংরক্ষিত হয়েছে",
    },
    parent: {
      title: "অভিভাবক ড্যাশবোর্ড",
      onboardingTitle: "অভিভাবক ও পরিবার সেটআপ",
      familyName: "পরিবারের নাম",
      childName: "সন্তানের নাম",
      classLevel: "শ্রেণি",
      medium: "মাধ্যম",
      group: "বিভাগ",
      linkCode: "লিংক কোড",
      linkCodeDesc: "সন্তানের অ্যাকাউন্ট যুক্ত করতে এই কোডটি ব্যবহার করুন",
      qrCodeTitle: "কিউআর (QR) কোড",
      undoSuccess: "পূর্বাবস্থায় ফিরিয়ে নেওয়া হয়েছে",
      studySetup: "পড়াশোনার সেটআপ",
      dailyMinutes: "দৈনিক পড়ার সময়",
      schoolDayMinutes: "স্কুল দিবসে পড়ার সময়",
      holidayMinutes: "ছুটির দিনে পড়ার সময়",
      studyWindow: "পড়ার সময়সীমা",
      startTime: "শুরুর সময়",
      endTime: "শেষের সময়",
      restWeekday: "সাপ্তাহিক বিরতির দিন",
      adaptiveMode: "অ্যাডাপ্টিভ মোড",
      blockedObservances: "ছুটির দিনসমূহ",
      observances: "বিশেষ দিন ও ছুটি",
      saveSetup: "সেটআপ সংরক্ষণ করুন",
      concurrencyConflict: "তথ্য হালনাগাদে দ্বন্দ্ব হয়েছে, আবার চেষ্টা করুন।",
      approve: "অনুমোদন",
      decline: "প্রত্যাখ্যান",
      undo: "পূর্বাবস্থায়",
      save: "সংরক্ষণ করুন",
    },
    student: {
      todayHeader: "আজকের পড়াশোনা",
      noTasksToday: "আজকের জন্য কোনো পড়াশোনার কাজ নির্ধারিত নেই।",
      practiceQuizTitle: "অনুশীলনী কুইজ",
      practiceQuizNotice: "পাঠ্যবইয়ের অধ্যায়ভিত্তিক ২০টি বহুনির্বাচনি প্রশ্ন অনুশীলন করুন।",
      assessedQuizBlockedTitle: "মূল্যায়ন কুইজ (অ্যাপ)",
      downloadApp: "অ্যান্ড্রয়েড অ্যাপ ডাউনলোড করুন",
      printedPage: "পৃষ্ঠা",
      broadAnswerTitle: "সৃজনশীল উত্তর",
    },
    chat: {
      placeholder: "তোমার পাঠ্যবইয়ের যেকোনো প্রশ্ন লিখো...",
      ask: "জিজ্ঞাসা করো",
      cancel: "বাতিল",
      page: "পৃষ্ঠা",
      citations: "পাঠ্যবইয়ের সূত্র",
    },
    growthMindset: {
      streakBadge: "অধ্যয়ন ধারাবাহিকতা",
      streakDays: "দিন",
      timeSpent: "অধ্যয়নকৃত সময়",
      minutes: "মিনিট",
      mastered: "আয়ত্তে",
      needsPractice: "অনুশীলন প্রয়োজন",
      notEnoughData: "পর্যাপ্ত তথ্য নেই",
    },
  },
  en: {
    app: {
      title: "ThinkBuddy",
      tagline: "NCTB Curriculum-Grounded AI Learning Companion",
      switchLanguage: "Switch Language",
      themeDark: "Dark Mode",
      themeLight: "Light Mode",
    },
    auth: {
      logout: "Logout",
    },
    roles: {
      student: "Student",
      parent: "Parent",
      admin: "Admin",
    },
    nav: {
      today: "Today",
      plan: "Plan",
      quiz: "Quiz",
      chat: "AI Buddy",
      progress: "Progress",
      revision: "Revision",
      broadAnswer: "Written",
      children: "Children",
      dashboard: "Dashboard",
      studySetup: "Study Setup",
      suggestions: "Suggestions",
      autoAdjustments: "Auto Adjustments",
      notifications: "Notifications",
      logout: "Logout",
    },
    notifications: {
      title: "Notification Preferences",
      quietHours: "Quiet Hours",
      save: "Save",
      saved: "Saved",
    },
    parent: {
      title: "Parent Dashboard",
      onboardingTitle: "Parent & Family Setup",
      familyName: "Family Name",
      childName: "Child Name",
      classLevel: "Class Level",
      medium: "Medium",
      group: "Group",
      linkCode: "Link Code",
      linkCodeDesc: "Share this code with your child to link their account",
      qrCodeTitle: "QR Code",
      undoSuccess: "Reverted successfully",
      studySetup: "Study Setup",
      dailyMinutes: "Daily Study Minutes",
      schoolDayMinutes: "School Day Minutes",
      holidayMinutes: "Holiday Study Minutes",
      studyWindow: "Study Window",
      startTime: "Start Time",
      endTime: "End Time",
      restWeekday: "Rest Weekday",
      adaptiveMode: "Adaptive Mode",
      blockedObservances: "Blocked Observances",
      observances: "Observances & Holidays",
      saveSetup: "Save Setup",
      concurrencyConflict: "Update conflict, please refresh and try again.",
      approve: "Approve",
      decline: "Decline",
      undo: "Undo",
      save: "Save",
    },
    student: {
      todayHeader: "Today's Study",
      noTasksToday: "No study tasks scheduled for today.",
      practiceQuizTitle: "Practice Quiz",
      practiceQuizNotice: "Practice 20 chapter-based multiple choice questions.",
      assessedQuizBlockedTitle: "Assessed Quiz (App)",
      downloadApp: "Download Android App",
      printedPage: "Page",
      broadAnswerTitle: "Written Answer",
    },
    chat: {
      placeholder: "Ask any question from your textbook...",
      ask: "Ask",
      cancel: "Cancel",
      page: "Page",
      citations: "Textbook Citations",
    },
    growthMindset: {
      streakBadge: "Study Streak",
      streakDays: "Days",
      timeSpent: "Time Spent",
      minutes: "min",
      mastered: "Mastered",
      needsPractice: "Needs Practice",
      notEnoughData: "Not Enough Data",
    },
  },
};

/** Pick a UI string for the active language. */
export function L(lang: Language, bn: string, en: string): string {
  return lang === "bn" ? bn : en;
}

/** Numbers follow the UI language (Bangla digits only in Bangla mode). */
export function fmtNum(lang: Language, input: string | number): string {
  if (lang === "bn") return toBengaliDigits(input);
  // English UI must not show Bangla digits (mixed numerals audit).
  return String(input).replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d)));
}

const BN_TO_EN_EXACT: Record<string, string> = {
  "টার্গেট পরীক্ষা": "Target Exam",
  "অর্ধবার্ষিক পরীক্ষা": "Half-Yearly Exam",
  "বার্ষিক পরীক্ষা": "Annual Exam",
  "প্রাক-নির্বাচনী পরীক্ষা": "Pre-Test Exam",
  "সাধারণ গণিত": "General Math",
  "উচ্চতর গণিত": "Higher Math",
  "সাধারণ বিজ্ঞান": "General Science",
  "বিজ্ঞান": "Science",
  "গণিত": "Math",
  "বাংলা": "Bangla",
  "ইংরেজি": "English",
  "পদার্থবিজ্ঞান": "Physics",
  "রসায়ন": "Chemistry",
  "জীববিজ্ঞান": "Biology",
  "তথ্য ও যোগাযোগ প্রযুক্তি": "ICT",
  "বাংলাদেশ ও বিশ্বপরিচয়": "Bangladesh & Global Studies",
  "বাংলাদেশ ও বিশ্বপরিচয়": "Bangladesh & Global Studies",
  "হিসাববিজ্ঞান": "Accounting",
  "ফিন্যান্স ও ব্যাংকিং": "Finance & Banking",
  "ব্যবসায় উদ্যোগ": "Business Entrepreneurship",
  "ভূগোল ও পরিবেশ": "Geography & Environment",
  "বাংলাদেশের ইতিহাস ও বিশ্বসভ্যতা": "History",
  "বাংলাদেশের": "of Bangladesh",
  "বাংলাদেশে": "in Bangladesh",
  "বাংলাদেশ": "Bangladesh",
  "ইতিহাস": "History",
  "ধর্ম ও নৈতিক শিক্ষা": "Religion & Moral Education",
  "কৃষি শিক্ষা": "Agriculture",
  "গার্হস্থ্য বিজ্ঞান": "Home Science",
  "সাধারণ পাঠ": "General Study",
  "মেগা স্পেসড রিভিশন": "Mega Spaced Revision",
  "স্পেসড রিভিশন": "Spaced Revision",
  "নতুন পড়া": "New Study",
  "নতুন পড়া": "New Study",
  "রিভিশন": "Revision",
  "কুইজ অনুশীলন": "Quiz Practice",
  "কুইজ": "Quiz",
  "বাড়ির কাজ": "Homework",
  "বাড়ির কাজ": "Homework",
  "পড়া": "Study",
  "পড়া": "Study",
  "শনিবার": "Saturday",
  "রবিবার": "Sunday",
  "সোমবার": "Monday",
  "মঙ্গলবার": "Tuesday",
  "বুধবার": "Wednesday",
  "বৃহস্পতিবার": "Thursday",
  "শুক্রবার": "Friday",
  "স্কুল দিন": "School Day",
  "স্কুল ডে": "School Day",
  "স্কুল বন্ধ (ছুটির দিন)": "School Closed (Holiday)",
  "নিয়মিত অধ্যয়ন": "Regular Study",
  "নিয়মিত অধ্যয়ন": "Regular Study",
  "তাহমিদ আলিম": "Tahmid Alim",
  "সাপ্তাহিক লাইটনার বক্স রিভিশন ও প্র্যাকটিস টেস্ট": "Weekly Leitner Box Revision & Practice Test",
  "সারা সপ্তাহের সব অধ্যায়ের রিভিশন ও কুইজ সম্পন্ন করো।": "Complete revision and quizzes for all chapters covered this week.",
  "অধ্যায় ১: বাস্তব সংখ্যা — মূল ধারণা ও অনুশীলনী": "Chapter 1: Real Numbers — Core Concepts & Exercise",
  "মূলদ ও অমূলদ সংখ্যার সংজ্ঞা পড়ো, তারপর অনুশীলনীর অঙ্কগুলো নিজে সমাধান করো।": "Read the definitions of rational and irrational numbers, then solve the exercise problems yourself.",
  "খাদ্য ও পুষ্টি — সুষম খাদ্যের উপাদান রিভিশন": "Food & Nutrition — Balanced Diet Revision",
  "ছয়টি খাদ্য উপাদান ও ভিটামিনের অভাবে হওয়া রোগগুলো ঝালাই করো।": "Revise the six food components and diseases caused by vitamin deficiency.",
  "সাহিত্য পাঠ — গদ্যাংশের মূলভাব লেখা": "Literature — Write the Main Idea of the Prose",
  "গদ্যাংশটি দুবার পড়ে মূলভাব নিজের ভাষায় ৫ বাক্যে লেখো।": "Read the prose twice and write its main idea in 5 sentences in your own words.",
  "সংখ্যা পদ্ধতি — বাইনারি রূপান্তর অনুশীলন": "Number System — Binary Conversion Practice",
  "দশমিক থেকে বাইনারি ও বাইনারি থেকে দশমিকে রূপান্তরের ১০টি অঙ্ক করো।": "Solve 10 decimal-to-binary and binary-to-decimal conversion problems.",
};

const BN_TO_EN_PHRASES: Array<[string, string]> = [
  ["সকল কাজ", "All tasks"],
  ["জ্ঞানমূলক", "Knowledge"],
  ["অনুধাবনমূলক", "Comprehension"],
  ["অনুধাবন", "Comprehension"],
  ["প্রয়োগমূলক", "Application"],
  ["প্রয়োগমূলক", "Application"],
  ["প্রয়োগ", "Application"],
  ["উচ্চতর দক্ষতা", "Higher-order skill"],
  ["পূর্ণমান", "Full marks"],
  ["বাকি সিলেবাস", "Remaining syllabus"],
  ["সূত্র ঝালাই", "Formula practice"],
  ["অনুশীলন", "Practice"],
  ["সম্পন্ন", "Done"],
  ["আংশিক", "Partly"],
  ["বাকি আছে", "Remaining"],
  ["দুর্বল", "Weak"],
  ["ফোকাস", "Focus"],
  ["নতুন পড়া ও স্পেসড রিভিশন", "New Study & Spaced Revision"],
  ["নতুন পড়া ও স্পেসড রিভিশন", "New Study & Spaced Revision"],
  ["বোর্ড-স্টাইল", "Board-style"],
  ["সৃজনশীল প্রশ্ন ব্যাংক", "Creative Question Bank"],
  ["সৃজনশীল", "Creative"],
  ["অধ্যায়", "Chapter"],
  ["অধ্যায়", "Chapter"],
  ["শ্রেণি", "Class"],
  ["বিষয়", "Subject"],
  ["বিষয়", "Subject"],
  ["পৃষ্ঠা", "Page"],
  ["নম্বর", "marks"],
  ["মিনিট", "minutes"],
  ["ঘণ্টা", "hours"],
  ["ঘন্টা", "hours"],
  ["দিন", "days"],
  [" মি ", " min "],
  [" মি•", " min •"],
  ["মি)", "min)"],
];

/**
 * Localize data-driven labels (subjects, exam names, routine reasons,
 * fallback tasks) that arrive in Bangla regardless of the UI language.
 * Textbook chapter/question content itself is left as-is.
 */
/** Drop dangling/unbalanced parenthesis fragments from data labels
 * ("Half-Yearly Exam)", "পরীক্ষা (Half-Yearly") so they never render. */
export function cleanParens(text: string): string {
  let out = text.replace(/\(\s*\)/g, " ").trim();
  // Unmatched trailing "(..." with no close.
  if ((out.match(/\(/g) || []).length > (out.match(/\)/g) || []).length) {
    out = out.replace(/\s*\([^()]*$/, "").trim();
  }
  // Unmatched leading/trailing ")" fragments.
  while ((out.match(/\)/g) || []).length > (out.match(/\(/g) || []).length) {
    const i = out.lastIndexOf(")");
    out = (out.slice(0, i) + out.slice(i + 1)).trim();
  }
  return out.replace(/\s{2,}/g, " ").trim() || text;
}

export function localizeText(lang: Language, text: unknown): string {
  if (typeof text !== "string" || !text) return "";
  const input: string = cleanParens(text);
  text = input;
  if (lang === "bn") {
    // "অর্ধবার্ষিক পরীক্ষা (Half-Yearly Exam)" -> Bangla only in Bangla UI.
    return cleanParens(input.replace(/\s*\((?=[^)]*[A-Za-z])[^)]*\)\s*$/, "").trim()) || input;
  }
  const trimmed = input.trim();
  if (BN_TO_EN_EXACT[trimmed]) return BN_TO_EN_EXACT[trimmed];
  // "অর্ধবার্ষিক পরীক্ষা (Half-Yearly Exam)" -> "Half-Yearly Exam"
  const paren = trimmed.match(/^[\u0980-\u09FF\s/–-]+?\(([A-Za-z][^)]*)\)$/);
  if (paren) return paren[1].trim();
  let out: string = input;
  // Boundary-safe: never replace inside a Bangla word
  // (বীজগণিতীয় must not become বীজMathণীয় via গণিত -> Math).
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const bounded = (bn: string, en: string) => {
    out = out.replace(new RegExp(`(?<![\u0980-\u09FF])${esc(bn)}(?![\u0980-\u09FF])`, "g"), en);
  };
  for (const [bn, en] of Object.entries(BN_TO_EN_EXACT).sort((a, b) => b[0].length - a[0].length)) bounded(bn, en);
  for (const [bn, en] of BN_TO_EN_PHRASES) bounded(bn, en);
  out = out.replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d)));
  out = out.replace(/\s{2,}/g, " ").trim();
  // Never serve Frankenstein mixed text ("of Bangladesh মুক্তিযুদ্ধ"):
  // if Bangla remains untranslated, keep the pure Bangla original.
  if (/[\u0980-\u09FF]/.test(out) && /[A-Za-z]/.test(out)) return trimmed;
  return out;
}
