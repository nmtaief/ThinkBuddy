export interface VocabularyUpgrade {
  original_word: string;
  advanced_word: string;
  meaning_bn: string;
  example_sentence: string;
  part_of_speech: string;
  // Backward-compatible aliases for older call sites.
  original: string;
  suggested: string;
}

export interface GrammarCheck {
  issue: string;
  suggestion: string;
  explanation: string;
}

export interface StructureFeedback {
  clarity_bn: string;
  paragraphing_bn: string;
  sentence_variety_bn: string;
}

export interface EnglishWritingFeedback {
  overall_score: number;
  word_count: number;
  sentence_count: number;
  estimated_grade_level: string;
  grammar_checks: GrammarCheck[];
  vocabulary_upgrades: VocabularyUpgrade[];
  structure_feedback: StructureFeedback;
}

interface VocabEntry {
  advanced_word: string;
  meaning_bn: string;
  example_sentence: string;
  part_of_speech: string;
}

export const ADVANCED_VOCABULARY_DICTIONARY: Record<string, VocabEntry> = {
  good: {
    advanced_word: "beneficial",
    meaning_bn: "উপকারী; চমৎকার",
    example_sentence: "Regular reading is beneficial for students.",
    part_of_speech: "adjective",
  },
  bad: {
    advanced_word: "harmful",
    meaning_bn: "ক্ষতিকর",
    example_sentence: "Smoking is harmful to health.",
    part_of_speech: "adjective",
  },
  big: {
    advanced_word: "substantial",
    meaning_bn: "বড়; বিপুল",
    example_sentence: "He made a substantial improvement this year.",
    part_of_speech: "adjective",
  },
  hard: {
    advanced_word: "challenging",
    meaning_bn: "কঠিন; চ্যালেঞ্জিং",
    example_sentence: "The task was challenging but rewarding.",
    part_of_speech: "adjective",
  },
  help: {
    advanced_word: "assist",
    meaning_bn: "সাহায্য করা",
    example_sentence: "Teachers assist students in many ways.",
    part_of_speech: "verb",
  },
  happy: {
    advanced_word: "delighted",
    meaning_bn: "খুব খুশি",
    example_sentence: "She was delighted with the result.",
    part_of_speech: "adjective",
  },
  fast: {
    advanced_word: "swift",
    meaning_bn: "দ্রুত",
    example_sentence: "The swift river flowed downhill.",
    part_of_speech: "adjective",
  },
  important: {
    advanced_word: "crucial",
    meaning_bn: "অত্যন্ত গুরুত্বপূর্ণ",
    example_sentence: "Clean water is crucial for good health.",
    part_of_speech: "adjective",
  },
  use: {
    advanced_word: "utilise",
    meaning_bn: "ব্যবহার করা",
    example_sentence: "We should utilise our time wisely.",
    part_of_speech: "verb",
  },
  make: {
    advanced_word: "create",
    meaning_bn: "তৈরি করা",
    example_sentence: "Trees create oxygen for us.",
    part_of_speech: "verb",
  },
  show: {
    advanced_word: "demonstrate",
    meaning_bn: "প্রদর্শন করা; দেখানো",
    example_sentence: "The experiment demonstrates how heat expands metals.",
    part_of_speech: "verb",
  },
  change: {
    advanced_word: "transform",
    meaning_bn: "পরিবর্তন করা",
    example_sentence: "Education can transform a nation.",
    part_of_speech: "verb",
  },
  very: {
    advanced_word: "extremely",
    meaning_bn: "অত্যন্ত",
    example_sentence: "The river is extremely cold in winter.",
    part_of_speech: "adverb",
  },
  need: {
    advanced_word: "require",
    meaning_bn: "প্রয়োজন হওয়া",
    example_sentence: "Plants require sunlight to grow.",
    part_of_speech: "verb",
  },
  start: {
    advanced_word: "commence",
    meaning_bn: "শুরু করা",
    example_sentence: "The ceremony will commence at ten.",
    part_of_speech: "verb",
  },
  difficult: {
    advanced_word: "arduous",
    meaning_bn: "কঠিন; কষ্টসাধ্য",
    example_sentence: "Climbing the hill was an arduous journey.",
    part_of_speech: "adjective",
  },
  beautiful: {
    advanced_word: "stunning",
    meaning_bn: "অপরূপ সুন্দর",
    example_sentence: "The stunning landscape amazed the visitors.",
    part_of_speech: "adjective",
  },
  think: {
    advanced_word: "consider",
    meaning_bn: "ভাবনা; বিবেচনা করা",
    example_sentence: "We should consider the consequences carefully.",
    part_of_speech: "verb",
  },
  people: {
    advanced_word: "individuals",
    meaning_bn: "ব্যক্তিবর্গ; মানুষজন",
    example_sentence: "Many individuals joined the volunteer programme.",
    part_of_speech: "noun",
  },
  often: {
    advanced_word: "frequently",
    meaning_bn: "ঘন ঘন; প্রায়ই",
    example_sentence: "It rains frequently in July.",
    part_of_speech: "adverb",
  },
};

export function isEnglishWritingSubmission(text: string): boolean {
  const trimmed = (text || "").trim();
  if (!trimmed) return false;
  const asciiLetters = (trimmed.match(/[A-Za-z]/g) || []).length;
  return asciiLetters / Math.max(1, trimmed.length) > 0.6 && trimmed.split(/\s+/).length >= 5;
}

function grammarChecksFor(text: string): GrammarCheck[] {
  const checks: GrammarCheck[] = [];

  // Repeated consecutive word, e.g. "the the".
  const repeated = text.match(/\b(\w+)\s+\1\b/i);
  if (repeated) {
    checks.push({
      issue: `"${repeated[0]}" — the word "${repeated[1]}" is repeated`,
      suggestion: `"${repeated[1]}" (once)`,
      explanation: "একই শব্দ পরপর দুবার লিখলে বাক্যটি ভুল হয়। একটি মুছে দাও।",
    });
  }

  // Lower-case sentence start.
  const sentences = text.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean);
  const lowerStart = sentences.find((s) => /^[a-z]/.test(s));
  if (lowerStart) {
    checks.push({
      issue: "A sentence starts with a small letter",
      suggestion: "Start every sentence with a capital letter",
      explanation: "প্রতিটি বাক্যের প্রথম অক্ষর বড় হাতের (capital) হতে হবে।",
    });
  }

  // a/an before vowel/consonant sounds (simple orthographic check).
  const anError = text.match(/\ban\s+([bcdfghjklmnpqrstvwxyz])/i);
  if (anError) {
    checks.push({
      issue: `"an ${anError[1]}..." — use "a" before consonant sounds`,
      suggestion: `"a ${anError[1]}..."`,
      explanation: "ব্যঞ্জনধ্বনির আগে 'a' বসে, স্বরধ্বনির (a, e, i, o, u) আগে 'an' বসে।",
    });
  }
  const aError = text.match(/\ba\s+([aeiou])/i);
  if (aError) {
    checks.push({
      issue: `"a ${aError[1]}..." — use "an" before vowel sounds`,
      suggestion: `"an ${aError[1]}..."`,
      explanation: "স্বরধ্বনির আগে 'an' বসে, ব্যঞ্জনধ্বনির আগে 'a' বসে।",
    });
  }

  // "i" alone should be capitalised.
  if (/\bi\b/.test(text)) {
    checks.push({
      issue: `The pronoun "i" should be capitalised`,
      suggestion: `"I"`,
      explanation: "নিজের কথা বলতে সবসময় বড় হাতের 'I' লিখতে হয়।",
    });
  }

  // Adverb misuse: verb + adjective where adverb expected ("rains heavy").
  const advError = text.match(/\b(rains|rain|go|goes|went|come|comes|came|walk|walks|run|runs|ran|look|looks|seems)\s+(heavy|easy|good|bad|quick|slow)\b/i);
  if (advError) {
    checks.push({
      issue: `"${advError[0]}" — an adverb is needed after the verb`,
      suggestion: advError[2].toLowerCase() === "heavy" ? advError[0].replace(/heavy/i, "heavily") : advError[0],
      explanation: "ক্রিয়ার বর্ণনা দিতে adverb ব্যবহার করো (যেমন heavy → heavily)।",
    });
  }

  return checks;
}

export function analyzeEnglishWriting(text: string): EnglishWritingFeedback {
  const clean = (text || "").trim();
  const words = clean.split(/\s+/).filter(Boolean);
  const sentences = clean.split(/[.!?]+/).filter((s) => s.trim().length > 0);

  // Vocabulary upgrades: any dictionary word actually used in the text.
  const lowerWords = words.map((w) => w.toLowerCase().replace(/[^a-z'-]/g, ""));
  const vocabulary_upgrades: VocabularyUpgrade[] = [];
  const seen = new Set<string>();
  for (const word of lowerWords) {
    const entry = ADVANCED_VOCABULARY_DICTIONARY[word];
    if (entry && !seen.has(word)) {
      seen.add(word);
      vocabulary_upgrades.push({
        original_word: word,
        advanced_word: entry.advanced_word,
        meaning_bn: entry.meaning_bn,
        example_sentence: entry.example_sentence,
        part_of_speech: entry.part_of_speech,
        original: word,
        suggested: entry.advanced_word,
      });
    }
  }

  const checks = grammarChecksFor(clean);
  const avgSentenceLen = sentences.length ? words.length / sentences.length : 0;
  const base = 6 + Math.min(2, words.length / 20);
  const penalty = checks.length * 0.5;
  const overall_score = Math.min(10, Math.max(1, Math.round((base - penalty) * 10) / 10));

  return {
    overall_score,
    word_count: words.length,
    sentence_count: Math.max(1, sentences.length),
    estimated_grade_level:
      words.length < 60 ? "Class 6-7 / JSC Level" : words.length < 150 ? "Class 8-9 / SSC Level" : "Class 9-10 / SSC Level",
    grammar_checks: checks,
    vocabulary_upgrades,
    structure_feedback: {
      clarity_bn:
        avgSentenceLen >= 8
          ? "বাক্যগুলো যথেষ্ট গোছানো — মূল ভাব পরিষ্কারভাবে বোঝা যাচ্ছে।"
          : "বাক্যগুলো ছোট ও সহজ — প্রতিটি বাক্যে মূল ভাব একটু বিস্তারিত লিখলে লেখা আরও স্পষ্ট হবে।",
      paragraphing_bn:
        sentences.length >= 4
          ? "একাধিক বাক্যে ভাব ধাপে ধাপে সাজানো হয়েছে — আরও লিখলে প্যারাগ্রাফে ভাগ করা যাবে।"
          : "লেখাটি ছোট — শুরু, মূল বক্তব্য ও শেষ মিলিয়ে অন্তত ৫–৬টি বাক্য লেখার চেষ্টা করো।",
      sentence_variety_bn:
        avgSentenceLen >= 10
          ? "বাক্যের দৈর্ঘ্য ভালো — সংযোগকারী শব্দ (because, however, therefore) যোগ করো।"
          : "ছোট বাক্যের পাশাপাশি because / but / and দিয়ে যুক্ত করে বড় বাক্য লেখার অনুশীলন করো।",
    },
  };
}

export function enqueueVocabWordIntoRevision(word: VocabularyUpgrade): boolean {
  if (typeof window === "undefined") return false;
  try {
    const key = "tb_vocab_revision_queue";
    const raw = localStorage.getItem(key);
    const queue: Array<Record<string, string>> = raw ? JSON.parse(raw) : [];
    const advanced = word.advanced_word || word.suggested;
    if (!advanced) return false;
    if (queue.some((item) => item.advanced_word === advanced)) return true;
    queue.push({
      original_word: word.original_word || word.original,
      advanced_word: advanced,
      meaning_bn: word.meaning_bn || "",
      example_sentence: word.example_sentence || "",
      part_of_speech: word.part_of_speech || "",
    });
    localStorage.setItem(key, JSON.stringify(queue));
    return true;
  } catch {
    return false;
  }
}
