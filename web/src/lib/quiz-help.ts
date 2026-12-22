// Pre-added (zero-token) quiz help: a generic explanation template used
// whenever the bank explanation is empty/weak, plus the opt-in
// "Ask AI (DeepSeek)" handoff to Buddy chat. Asking costs tokens only
// when the student taps the button AND then presses send in chat --
// nothing here calls any AI endpoint.

export interface QuizHelpContext {
  question: string;
  options: string[];
  studentAnswer?: string | null;
  correctAnswer?: string | null;
  explanation?: string | null;
  subject?: string | null;
  chapter?: string | null;
  isCorrect?: boolean;
  lang: "bn" | "en";
}

/** Bank explanations that carry no real teaching content. */
export function isWeakExplanation(text?: string | null): boolean {
  const t = (text || "").trim();
  if (t.length < 25) return true;
  const lower = t.toLowerCase();
  return [
    "no explanation",
    "explanation not available",
    "সঠিক উত্তর",
    "correct answer",
    "উত্তর:",
    "answer:",
  ].some((p) => lower === p || lower.startsWith(p) && t.length < 60);
}

/**
 * The explanation to show for free: the bank's own when it is real,
 * otherwise a pre-added generic template naming the correct answer.
 */
export function genericExplanation(ctx: QuizHelpContext): string {
  const bank = (ctx.explanation || "").trim();
  if (!isWeakExplanation(bank)) return bank;
  const correct = (ctx.correctAnswer || "").trim();
  const student = (ctx.studentAnswer || "").trim();
  const where = [ctx.subject, ctx.chapter].filter(Boolean).join(" — ");
  if (ctx.lang === "en") {
    return [
      correct ? `The correct answer is "${correct}".` : "Check the correct option marked above.",
      student && !ctx.isCorrect && correct
        ? `You chose "${student}" — it looks close, but it does not match the exact condition/rule this question asks for, while "${correct}" does.`
        : ctx.isCorrect
          ? "You picked it correctly — remember the rule behind it, not just the option."
          : "Re-read the key words in the question and match them to the rule in your textbook.",
      where ? `Revise this from ${where} in your textbook, then try a similar question.` : "Revise the related textbook section, then try a similar question.",
      "Still stuck? Tap “Ask AI (DeepSeek)” below for a step-by-step explanation.",
    ].join(" ");
  }
  return [
    correct ? `সঠিক উত্তর হলো "${correct}"।` : "উপরে চিহ্নিত সঠিক অপশনটি দেখে নাও।",
    student && !ctx.isCorrect && correct
      ? `তুমি বেছেছিলে "${student}" — কাছাকাছি হলেও প্রশ্নের মূল শর্ত/নিয়মের সাথে এটি মেলে না, কিন্তু "${correct}" ঠিক সেই শর্তটিই পূরণ করে।`
      : ctx.isCorrect
        ? "তুমি ঠিকই বেছেছো — শুধু অপশন নয়, এর পেছনের নিয়মটাও মনে রাখো।"
        : "প্রশ্নের মূল শব্দগুলো আবার পড়ে পাঠ্যবইয়ের নিয়মের সাথে মিলিয়ে নাও।",
    where ? `পাঠ্যবইয়ের ${where} অংশটি একবার ঝালিয়ে নিয়ে একই ধরনের আরেকটি প্রশ্ন অনুশীলন করো।` : "পাঠ্যবইয়ের সংশ্লিষ্ট অংশটি ঝালিয়ে নিয়ে একই ধরনের আরেকটি প্রশ্ন অনুশীলন করো।",
    "তবুও আটকে গেলে নিচের “Ask AI (DeepSeek)” বোতামে ধাপে ধাপে ব্যাখ্যা চাইতে পারো।",
  ].join(" ");
}

export const BUDDY_PREFILL_KEY = "tb_buddy_prefill";
export const BUDDY_PREFILL_EVENT = "tb_buddy_prefill";
export const NAVIGATE_TAB_EVENT = "tb_navigate_tab";

/**
 * Hand this question to Buddy chat, prefilled (not sent). page.tsx
 * listens for NAVIGATE_TAB_EVENT to switch tabs; AIChatView consumes
 * BUDDY_PREFILL_KEY on mount / on BUDDY_PREFILL_EVENT.
 */
export function askAiAboutQuestion(ctx: QuizHelpContext): void {
  if (typeof window === "undefined") return;
  const explanation = genericExplanation(ctx);
  const options = ctx.options
    .map((o, i) => `${i + 1}. ${o}`)
    .join("\n");
  const prompt =
    ctx.lang === "en"
      ? [
          "Please explain this quiz question step by step, in simple words.",
          ctx.subject || ctx.chapter
            ? `Subject/chapter: ${[ctx.subject, ctx.chapter].filter(Boolean).join(" — ")}`
            : "",
          `Question: ${ctx.question}`,
          options ? `Options:\n${options}` : "",
          `My answer: ${ctx.studentAnswer || "(not answered)"}`,
          `Correct answer: ${ctx.correctAnswer || "(unknown)"}`,
          `Explanation shown to me: ${explanation}`,
          ctx.isCorrect
            ? "I got it right — help me understand the rule so I never miss it."
            : "Why is my answer wrong, and how do I solve questions like this?",
        ]
          .filter(Boolean)
          .join("\n")
      : [
          "এই কুইজ প্রশ্নটি সহজ ভাষায় ধাপে ধাপে বুঝিয়ে দাও।",
          ctx.subject || ctx.chapter
            ? `বিষয়/অধ্যায়: ${[ctx.subject, ctx.chapter].filter(Boolean).join(" — ")}`
            : "",
          `প্রশ্ন: ${ctx.question}`,
          options ? `অপশন:\n${options}` : "",
          `আমার উত্তর: ${ctx.studentAnswer || "(উত্তর দিইনি)"}`,
          `সঠিক উত্তর: ${ctx.correctAnswer || "(জানা নেই)"}`,
          `আমাকে দেখানো ব্যাখ্যা: ${explanation}`,
          ctx.isCorrect
            ? "আমি সঠিক উত্তর দিয়েছি — নিয়মটি এমনভাবে বোঝাও যেন আর কখনো ভুল না হয়।"
            : "আমার উত্তর কেন ভুল হলো, আর এই ধরনের প্রশ্ন কীভাবে সমাধান করব?",
        ]
          .filter(Boolean)
          .join("\n");
  try {
    localStorage.setItem(BUDDY_PREFILL_KEY, prompt);
  } catch {}
  window.dispatchEvent(new CustomEvent(NAVIGATE_TAB_EVENT, { detail: "chat" }));
  window.dispatchEvent(new Event(BUDDY_PREFILL_EVENT));
}
