/**
 * English Writing & Vocabulary Enhancement Engine
 * Evaluates grammar, structure, and suggests contextual advanced vocabulary upgrades
 * Integrates directly with the Leitner Revision Queue & Notes
 */

import { AuthenticRevisionItem, LEITNER_INTERVALS, getActiveRevisionQueue } from "./revision-queue-engine";

export interface VocabularyUpgrade {
  original_word: string;
  advanced_word: string;
  part_of_speech: string;
  meaning_bn: string;
  meaning_en: string;
  example_sentence: string;
}

export interface WritingGrammarCheck {
  type: "grammar" | "spelling" | "structure" | "style";
  issue: string;
  suggestion: string;
  explanation: string;
}

export interface EnglishWritingFeedback {
  word_count: number;
  sentence_count: number;
  estimated_grade_level: string;
  overall_score: number; // out of 10
  grammar_checks: WritingGrammarCheck[];
  vocabulary_upgrades: VocabularyUpgrade[];
  structure_feedback: {
    clarity_bn: string;
    coherence_bn: string;
    flow_bn: string;
  };
  revised_exemplar_text?: string;
}

/**
 * Vocabulary database with contextual academic synonyms and Bangla definitions
 */
export const ADVANCED_VOCABULARY_DICTIONARY: Record<
  string,
  {
    advanced: string;
    pos: string;
    meaning_bn: string;
    meaning_en: string;
    example: string;
  }
> = {
  good: {
    advanced: "exemplary",
    pos: "adjective",
    meaning_bn: "অনুকরণীয়, চমৎকার বা আদর্শ",
    meaning_en: "Serving as a desirable model; outstandingly good",
    example: "The student demonstrated exemplary dedication towards mastering the curriculum.",
  },
  bad: {
    advanced: "detrimental",
    pos: "adjective",
    meaning_bn: "ক্ষতিকর বা অনিষ্টকর",
    meaning_en: "Tending to cause harm or damage",
    example: "Excessive screen time before exams has a detrimental effect on concentration.",
  },
  big: {
    advanced: "substantial",
    pos: "adjective",
    meaning_bn: "বিশাল, উল্লেখযোগ্য বা তাৎপর্যপূর্ণ",
    meaning_en: "Of considerable importance, size, or worth",
    example: "Regular spaced revision yields a substantial improvement in long-term memory.",
  },
  important: {
    advanced: "paramount / crucial",
    pos: "adjective",
    meaning_bn: "সর্বোচ্চ গুরুত্বপূর্ণ বা অত্যাবশ্যকীয়",
    meaning_en: "More important than anything else; supreme",
    example: "Maintaining an active daily study routine is of paramount importance for academic success.",
  },
  hard: {
    advanced: "arduous",
    pos: "adjective",
    meaning_bn: "কঠিন, শ্রমসাধ্য বা কষ্টকর",
    meaning_en: "Involving or requiring strenuous effort; difficult and tiring",
    example: "Preparing for the board exam is an arduous journey that rewards perseverance.",
  },
  help: {
    advanced: "facilitate",
    pos: "verb",
    meaning_bn: "সহজতর করা বা সহায়তা প্রদান করা",
    meaning_en: "Make an action or process easy or easier",
    example: "The Leitner 5-box system facilitates efficient recall of scientific terms.",
  },
  happy: {
    advanced: "elated / delighted",
    pos: "adjective",
    meaning_bn: "পরম আনন্দিত বা উল্লাসিত",
    meaning_en: "Ecstatically happy and enthusiastic",
    example: "The whole family was elated upon hearing the excellent examination results.",
  },
  many: {
    advanced: "myriad / abundant",
    pos: "adjective",
    meaning_bn: "অসংখ্য বা অগনিত",
    meaning_en: "A countless or extremely great number",
    example: "There are myriad benefits to practicing creative broad questions consistently.",
  },
  problem: {
    advanced: "dilemma / impediment",
    pos: "noun",
    meaning_bn: "বাধা, প্রতিবন্ধকতা বা উভয়সংকট",
    meaning_en: "A hindrance or obstruction in doing something",
    example: "Procrastination is the primary impediment to completing weekly revision targets.",
  },
  show: {
    advanced: "illustrate / demonstrate",
    pos: "verb",
    meaning_bn: "পরিস্ফুট করা বা স্পষ্ট করে দেখানো",
    meaning_en: "Explain or make something clear using examples or charts",
    example: "The textbook diagrams illustrate the complex phases of cell division clearly.",
  },
  beautiful: {
    advanced: "picturesque / aesthetic",
    pos: "adjective",
    meaning_bn: "নয়ননন্দন, মনোমুগ্ধকর",
    meaning_en: "Visually attractive, pleasing in appearance",
    example: "Cox's Bazar offers picturesque scenery along Bangladesh's coastline.",
  },
  fast: {
    advanced: "expeditious",
    pos: "adjective",
    meaning_bn: "দ্রুতগতিসম্পন্ন ও কার্যকর",
    meaning_en: "Done with speed and efficiency",
    example: "Digital e-governance ensures expeditious delivery of government citizen services.",
  },
  think: {
    advanced: "contemplate / ponder",
    pos: "verb",
    meaning_bn: "গভীরভাবে ভাবা বা পর্যালোচনা করা",
    meaning_en: "Think about something carefully over a period of time",
    example: "Students should ponder the core message of the comprehension passage before answering.",
  },
  very: {
    advanced: "exceedingly / remarkably",
    pos: "adverb",
    meaning_bn: "অত্যন্ত বা লক্ষণীয় মাত্রায়",
    meaning_en: "To a very great or remarkable extent",
    example: "The student presented an exceedingly well-structured essay on environmental conservation.",
  },
  make: {
    advanced: "construct / formulate",
    pos: "verb",
    meaning_bn: "তৈরি বা প্রণয়ন করা",
    meaning_en: "Formulate or create something by systematic planning",
    example: "Students should formulate a consistent daily revision schedule to reinforce concepts.",
  },
  stop: {
    advanced: "cease / terminate",
    pos: "verb",
    meaning_bn: "বন্ধ বা সমাপ্ত করা",
    meaning_en: "Come or bring to an end",
    example: "Authorities must take prompt action to cease illicit tree felling in forested areas.",
  },
};

/**
 * Analyze an English paragraph/essay for grammar, structure, and vocabulary upgrades
 */
export function analyzeEnglishWriting(text: string): EnglishWritingFeedback {
  const trimmed = (text || "").trim();
  if (!trimmed) {
    return {
      word_count: 0,
      sentence_count: 0,
      estimated_grade_level: "N/A",
      overall_score: 0,
      grammar_checks: [],
      vocabulary_upgrades: [],
      structure_feedback: {
        clarity_bn: "কোনো লেখা পাওয়া যায়নি। অনুগ্রহ করে প্যারাগ্রাফ বা বাক্য পেস্ট করো।",
        coherence_bn: "",
        flow_bn: "",
      },
    };
  }

  const words = trimmed.split(/\s+/).filter((w) => w.length > 0);
  const sentences = trimmed.split(/[.!?]+/).filter((s) => s.trim().length > 0);
  const wordCount = words.length;
  const sentenceCount = Math.max(1, sentences.length);
  const avgWordsPerSentence = Math.round(wordCount / sentenceCount);

  // 1. Identify Vocabulary Upgrades
  const detectedUpgrades: VocabularyUpgrade[] = [];
  const lowerWords = words.map((w) => w.toLowerCase().replace(/[^a-z]/g, ""));
  const seenOriginal = new Set<string>();

  for (const w of lowerWords) {
    if (ADVANCED_VOCABULARY_DICTIONARY[w] && !seenOriginal.has(w)) {
      seenOriginal.add(w);
      const entry = ADVANCED_VOCABULARY_DICTIONARY[w];
      detectedUpgrades.push({
        original_word: w,
        advanced_word: entry.advanced,
        part_of_speech: entry.pos,
        meaning_bn: entry.meaning_bn,
        meaning_en: entry.meaning_en,
        example_sentence: entry.example,
      });
      if (detectedUpgrades.length >= 5) break;
    }
  }

  // 2. Automated Grammar & Syntax Heuristics
  const grammarChecks: WritingGrammarCheck[] = [];

  // Check 1: Subject-Verb Agreement with 'he/she/it'
  if (/\b(he|she|it)\s+(go|do|have|write|read|play|make|want)\b/i.test(trimmed)) {
    grammarChecks.push({
      type: "grammar",
      issue: "Subject-Verb Agreement (Third Person Singular)",
      suggestion: "Third-person singular subjects (He/She/It) require an '-s' or '-es' on present simple verbs.",
      explanation: "বাক্যে 'He/She/It' এর পর ভার্বের সাথে 's/es' যোগ করা আবশ্যক (যেমন: He writes, She goes)।",
    });
  }

  // Check 2: Double negatives
  if (/\b(don't|doesn't|didn't|cannot)\s+.*?\b(no|nothing|nowhere|never)\b/i.test(trimmed)) {
    grammarChecks.push({
      type: "grammar",
      issue: "Double Negative",
      suggestion: "Avoid using two negative words in the same clause (e.g. use 'anything' instead of 'nothing').",
      explanation: "ইংরেজি বাক্যে একই সাথে দুটি নেতিবাচক শব্দ ব্যবহার ব্যাকরণগতভাবে ভুল।",
    });
  }

  // Check 3: Sentence Variety & Run-on sentences
  if (avgWordsPerSentence > 28) {
    grammarChecks.push({
      type: "structure",
      issue: "Long or Run-on Sentences",
      suggestion: "Some sentences exceed 25 words. Consider breaking them into two concise sentences with coordinating conjunctions.",
      explanation: "বাক্যগুলো অতিরিক্ত দীর্ঘ হলে বক্তব্য অস্পষ্ট হতে পারে; বাক্যগুলোকে ভেঙে সরল বাক্যে লিখলে পাঠযোগ্যতা বাড়ে।",
    });
  }

  // Check 4: Capitalization at sentence beginnings
  const uncapitalized = sentences.some((s) => /^[a-z]/.test(s.trim()));
  if (uncapitalized) {
    grammarChecks.push({
      type: "style",
      issue: "Sentence Capitalization",
      suggestion: "Ensure every sentence begins with a capital letter.",
      explanation: "প্রতিটি বাক্যের প্রথম অক্ষর ক্যাপিটাল লেটার (Capital Letter) হওয়া আবশ্যক।",
    });
  }

  // 3. Scoring & Grade Level
  let score = 7.5;
  if (grammarChecks.length === 0) score += 1.5;
  else score = Math.max(5.0, score - grammarChecks.length * 0.8);
  if (detectedUpgrades.length >= 3) score += 1.0;
  score = Math.min(10.0, Math.round(score * 10) / 10);

  const gradeLevel =
    avgWordsPerSentence > 16 && detectedUpgrades.length > 2
      ? "Advanced (Class 9-10 / SSC Level)"
      : avgWordsPerSentence > 10
      ? "Intermediate (Class 7-8 / JSC Level)"
      : "Elementary (Foundational)";

  return {
    word_count: wordCount,
    sentence_count: sentenceCount,
    estimated_grade_level: gradeLevel,
    overall_score: score,
    grammar_checks: grammarChecks,
    vocabulary_upgrades: detectedUpgrades,
    structure_feedback: {
      clarity_bn:
        grammarChecks.length === 0
          ? "বাক্যের ভাব ও অর্থ অত্যন্ত স্পষ্ট। ব্যাকরণগত বিভ্রান্তি নেই।"
          : "মূল ভাব বোঝা যাচ্ছে, তবে চিহ্নিত ব্যাকরণগত দিকগুলো সংশোধন করলে লেখাটি আরও সমৃদ্ধ হবে।",
      coherence_bn:
        wordCount > 60
          ? "ধারাবাহিক বাক্যবিন্যাস ও বক্তব্য সুসংহত রয়েছে।"
          : "প্যারাগ্রাফটিতে আরেকটু বিশদ উদাহরণ বা ব্যাখ্যামূলক বাক্য যোগ করলে অনুচ্ছেদ পূর্ণাঙ্গ রূপ পাবে।",
      flow_bn:
        "উন্নত শব্দচয়ন (Vocabulary Upgrades) ব্যবহার করলে সাধারণ লেখার তুলনায় বোর্ড ও প্রাতিষ্ঠানিক পরীক্ষায় সর্বোচ্চ নম্বর নিশ্চিত হবে।",
    },
  };
}

/**
 * Detects whether a submitted text is an English paragraph, essay, or sentence
 */
export function isEnglishWritingSubmission(text: string): boolean {
  if (!text || text.trim().length < 15) return false;
  const words = text.trim().split(/\s+/);
  const englishWords = words.filter((w) => /^[a-zA-Z',.!?";:-]+$/.test(w));
  return englishWords.length / words.length >= 0.7 && englishWords.length >= 6;
}

/**
 * Save an upgraded vocabulary word into the student's authentic Leitner Revision Queue
 */
export function enqueueVocabWordIntoRevision(vocab: VocabularyUpgrade): boolean {
  if (typeof window === "undefined") return false;

  try {
    const queue = getActiveRevisionQueue(8);
    const existingIdx = queue.findIndex((it) => it.id === `vocab_${vocab.advanced_word}`);

    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 1); // Box 1: review tomorrow
    const dueDateStr = dueDate.toISOString().split("T")[0];

    const newVocabItem: AuthenticRevisionItem = {
      id: `vocab_${vocab.advanced_word}`,
      subject: "English",
      chapter_title: `Vocabulary Booster: ${vocab.advanced_word} (${vocab.meaning_bn})`,
      chapter_number: 1,
      class_level: 8,
      book_title: "English Grammar & Composition (Class 8)",
      printed_page_start: 35,
      printed_page_end: 38,
      box: 1,
      due_date: dueDateStr,
      is_due: true,
      interval_days: LEITNER_INTERVALS[1],
      last_reviewed_at: new Date().toISOString(),
      question: {
        id: `q_vocab_${vocab.advanced_word}`,
        question_bn: `What is the meaning and correct usage of the word "${vocab.advanced_word}" (${vocab.part_of_speech})?`,
        question_en: `What is the meaning of "${vocab.advanced_word}"?`,
        options_bn: [
          `${vocab.meaning_bn} (Example: ${vocab.example_sentence})`,
          `Opposite of ${vocab.original_word}`,
          "A generic grammatical article",
          "None of the above",
        ],
        correctIndex: 0,
        explanation_bn: `"${vocab.advanced_word}" হলো "${vocab.original_word}" এর উন্নত রূপ। বাংলা অর্থ: ${vocab.meaning_bn}। উদাহরণ: "${vocab.example_sentence}"`,
        textbook_page: 35,
      },
    };

    let updatedQueue: AuthenticRevisionItem[];
    if (existingIdx >= 0) {
      updatedQueue = [...queue];
      updatedQueue[existingIdx] = newVocabItem;
    } else {
      updatedQueue = [newVocabItem, ...queue];
    }

    localStorage.setItem("tb_revision_queue", JSON.stringify(updatedQueue));
    return true;
  } catch (err) {
    console.error("Failed to enqueue vocabulary word into revision queue:", err);
    return false;
  }
}
