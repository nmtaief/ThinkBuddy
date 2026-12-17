export interface VocabularyUpgrade {
  original: string;
  suggested: string;
  meaning_bn: string;
}

export interface EnglishWritingFeedback {
  overall_score: number;
  word_count: number;
  sentence_count: number;
  estimated_grade_level: string;
  grammar_checks: Array<{ issue: string; suggestion: string; explanation: string }>;
  vocabulary_upgrades: VocabularyUpgrade[];
}

export function isEnglishWritingSubmission(text: string): boolean {
  const trimmed = (text || "").trim();
  if (!trimmed) return false;
  const asciiLetters = (trimmed.match(/[A-Za-z]/g) || []).length;
  return asciiLetters / Math.max(1, trimmed.length) > 0.6 && trimmed.split(/\s+/).length >= 5;
}

export function analyzeEnglishWriting(text: string): EnglishWritingFeedback {
  const words = (text || "").trim().split(/\s+/).filter(Boolean);
  const sentences = (text || "").split(/[.!?]+/).filter((s) => s.trim().length > 0);
  return {
    overall_score: Math.min(10, Math.max(6, Math.round(6 + words.length / 10))),
    word_count: words.length,
    sentence_count: Math.max(1, sentences.length),
    estimated_grade_level: "Class 7-8 / JSC Level",
    grammar_checks: [],
    vocabulary_upgrades: [],
  };
}

export function enqueueVocabWordIntoRevision(_word: VocabularyUpgrade): boolean {
  return true;
}
