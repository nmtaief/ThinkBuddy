/**
 * Real study notes contract (backend core/revision/study_notes.py):
 *   GET  /study-notes/meta?class_level=   -> coverage + filter structure
 *   GET  /study-notes?class_level=&subject=&chapter=&part=&q=&limit=&offset=
 *                                         -> { total, items: [summary] }
 *   GET  /study-notes/{id}                -> full note with markdown
 *   POST /study-notes/{id}/polish {lang}  -> DeepSeek polish, cached/free
 * Summaries never carry markdown; the dataset is never bundled here.
 */

export interface StudyNoteSummary {
  id: string;
  class: number;
  class_label: string;
  subject: string;
  book_name?: string;
  chapter: string;
  chapter_number: number | null;
  part: string;
  title: string;
  source_pages: number[];
  thin: boolean;
  generic_part?: boolean;
  language?: string;
}

export interface StudyNoteDetail extends StudyNoteSummary {
  markdown: string;
  version?: number;
}

export interface StudyNotesChapter {
  chapter: string;
  chapter_number: number | null;
  parts: string[];
  count: number;
}

export interface StudyNotesMeta {
  total: number;
  thin_count: number;
  by_class: Record<string, number>;
  class_labels: Record<string, string>;
  shared_class_note?: string;
  subjects_by_class: Record<string, string[]>;
  structure_class: number | null;
  structure: Record<string, StudyNotesChapter[]>;
  default_class: number | null;
  is_demo_sample?: boolean;
}

export interface PolishResult {
  id: string;
  polished: boolean;
  cached: boolean;
  markdown: string;
  model: string | null;
  lang: string;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  cost_bdt: number;
  quota?: { limit: number; used_today: number; remaining: number };
  is_demo_sample?: boolean;
  fallback_reason: string | null;
}

// Subject labels mirror web/src/lib/qbank-subjects.ts (+ notes-only
// subjects). Kept local so this module stays pure and unit-testable
// under node --test (extensionless imports do not resolve there).
const SUBJECT_LABELS: Record<string, { bn: string; en: string }> = {
  math: { bn: "সাধারণ গণিত", en: "General Math" },
  higher_math: { bn: "উচ্চতর গণিত", en: "Higher Math" },
  science: { bn: "সাধারণ বিজ্ঞান", en: "General Science" },
  physics: { bn: "পদার্থবিজ্ঞান", en: "Physics" },
  chemistry: { bn: "রসায়ন", en: "Chemistry" },
  biology: { bn: "জীববিজ্ঞান", en: "Biology" },
  bangla: { bn: "বাংলা", en: "Bangla" },
  english: { bn: "ইংরেজি", en: "English" },
  ict: { bn: "তথ্য ও যোগাযোগ প্রযুক্তি", en: "ICT" },
  bgs: { bn: "বাংলাদেশ ও বিশ্বপরিচয়", en: "Bangladesh & Global Studies" },
  islam: { bn: "ইসলাম ও নৈতিক শিক্ষা", en: "Islam & Moral Education" },
  history: { bn: "ইতিহাস", en: "History" },
  civics: { bn: "পৌরনীতি", en: "Civics" },
  geography: { bn: "ভূগোল", en: "Geography" },
  economics: { bn: "অর্থনীতি", en: "Economics" },
  accounting: { bn: "হিসাববিজ্ঞান", en: "Accounting" },
  finance: { bn: "ফিন্যান্স ও ব্যাংকিং", en: "Finance & Banking" },
  business: { bn: "ব্যবসায় উদ্যোগ", en: "Business Entrepreneurship" },
  agriculture: { bn: "কৃষি শিক্ষা", en: "Agricultural Studies" },
  home_science: { bn: "গার্হস্থ্য বিজ্ঞান", en: "Home Science" },
  bangla_grammar: { bn: "বাংলা ব্যাকরণ", en: "Bangla Grammar" },
  english_grammar: { bn: "ইংরেজি ব্যাকরণ", en: "English Grammar" },
  arts: { bn: "চারু ও কারুকলা", en: "Arts & Crafts" },
  career: { bn: "জীবন ও জীবিকা", en: "Life & Livelihood" },
  physical_education: { bn: "শারীরিক শিক্ষা", en: "Physical Education" },
};

export function subjectLabel(slug: string, lang: "bn" | "en"): string {
  const known = SUBJECT_LABELS[slug];
  if (known) return lang === "bn" ? known.bn : known.en;
  return slug.replace(/_/g, " ");
}

function asSummary(raw: any): StudyNoteSummary | null {
  if (!raw || typeof raw !== "object" || !raw.id || !raw.title) return null;
  return {
    id: String(raw.id),
    class: Number(raw.class) || 0,
    class_label: String(raw.class_label || raw.class || ""),
    subject: String(raw.subject || ""),
    book_name: raw.book_name ? String(raw.book_name) : undefined,
    chapter: String(raw.chapter || ""),
    chapter_number:
      raw.chapter_number === null || raw.chapter_number === undefined
        ? null
        : Number(raw.chapter_number),
    part: String(raw.part || ""),
    title: String(raw.title),
    source_pages: Array.isArray(raw.source_pages)
      ? raw.source_pages.map(Number).filter((n: number) => Number.isFinite(n))
      : [],
    thin: Boolean(raw.thin),
    generic_part: Boolean(raw.generic_part),
    language: raw.language ? String(raw.language) : undefined,
  };
}

export function normalizeStudyNoteSummaries(raw: unknown): StudyNoteSummary[] {
  const items = Array.isArray((raw as any)?.items) ? (raw as any).items : [];
  return items.map(asSummary).filter(Boolean) as StudyNoteSummary[];
}

export function normalizeStudyNoteDetail(raw: unknown): StudyNoteDetail | null {
  const summary = asSummary(raw);
  if (!summary) return null;
  return {
    ...summary,
    markdown: String((raw as any)?.markdown || ""),
    version: Number((raw as any)?.version) || undefined,
  };
}

export function normalizeStudyNotesMeta(raw: unknown): StudyNotesMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as any;
  const structure: Record<string, StudyNotesChapter[]> = {};
  if (r.structure && typeof r.structure === "object") {
    for (const [subject, chapters] of Object.entries<any>(r.structure)) {
      if (!Array.isArray(chapters)) continue;
      structure[subject] = chapters
        .filter((c) => c && typeof c === "object" && c.chapter)
        .map((c) => ({
          chapter: String(c.chapter),
          chapter_number:
            c.chapter_number === null || c.chapter_number === undefined
              ? null
              : Number(c.chapter_number),
          parts: Array.isArray(c.parts) ? c.parts.map(String) : [],
          count: Number(c.count) || 0,
        }));
    }
  }
  return {
    total: Number(r.total) || 0,
    thin_count: Number(r.thin_count) || 0,
    by_class: r.by_class && typeof r.by_class === "object" ? r.by_class : {},
    class_labels:
      r.class_labels && typeof r.class_labels === "object" ? r.class_labels : {},
    shared_class_note: r.shared_class_note ? String(r.shared_class_note) : undefined,
    subjects_by_class:
      r.subjects_by_class && typeof r.subjects_by_class === "object"
        ? r.subjects_by_class
        : {},
    structure_class:
      r.structure_class === null || r.structure_class === undefined
        ? null
        : Number(r.structure_class),
    structure,
    default_class:
      r.default_class === null || r.default_class === undefined
        ? null
        : Number(r.default_class),
    is_demo_sample: Boolean(r.is_demo_sample),
  };
}

export function sourcePagesLabel(pages: number[], lang: "bn" | "en"): string {
  if (!pages.length) return "";
  const range =
    pages.length > 1 ? `${pages[0]}–${pages[pages.length - 1]}` : `${pages[0]}`;
  return lang === "bn" ? `পাঠ্যবই পৃষ্ঠা ${range}` : `Textbook pp. ${range}`;
}
