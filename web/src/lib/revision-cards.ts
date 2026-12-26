/**
 * Quick Revision cards + daily notes: types and pure helpers.
 *
 * Backend contract:
 *   GET  /revision-cards/daily?limit=&subject=
 *        -> { date, class_level, total, items: [{ id, class_level,
 *             subject, chapter, topic, front, back_points[], colour,
 *             source }] }  (class defaults to the student's own)
 *   POST /revision-cards/{id}/action   { action: "know" | "shaky" }
 *   GET  /daily-notes/today            -> { date, markdown, ... }
 * All reached through the existing BFF proxy (/api/proxy/v1/...).
 *
 * Everything here is pure so it can be unit-tested and so the UI can
 * fall back to cards derived from today's routine when the API is
 * absent — the rail is never empty.
 */

export interface RevisionCard {
  id: string;
  class_level?: number;
  subject: string;
  chapter?: string;
  topic?: string;
  front: string;
  back_points: string[];
  colour: string;
  source?: string;
  /** Optional extra from the backend; enables the study-loop fallback. */
  topic_id?: string;
}

export type DailyNoteStyle = "short" | "bullet" | "example" | "simple_bn";

export interface DailyNotePersonal {
  markdown: string;
  style: DailyNoteStyle;
  generatedBy: string;
  cached: boolean;
  tokensIn: number;
  tokensOut: number;
  costBdt: number;
  isDemoSample: boolean;
  fallbackReason?: string | null;
  quota?: { limit: number; used_today: number; remaining: number };
}

export interface DailyNotes {
  date: string;
  markdown: string;
  enabled?: boolean;
  aiTokens?: number;
  costBdt?: number;
  sizeBytes?: number;
  isDemoSample?: boolean;
  style?: DailyNoteStyle;
  personal?: DailyNotePersonal | null;
}

export interface RoutineTopicLike {
  id?: string;
  subject?: string;
  subject_slug?: string;
  title?: string;
  guidelines?: string;
  task_type?: string;
}

/** OCR-garbled fragment check, mirrors backend sanitize_card
 * (audit 2026-12-26: Quick Revision cards 2-4 garbled backs).
 * Legit English/math backs incl. ___ blanks survive. */
export function isGarbledText(text: string): boolean {
  const t = String(text || "").trim();
  if (!t) return true;
  if (t.includes("�") || t.includes("□")) return true;
  if (/[\u0980-\u09ff]_|(?<=\s)_(?=\s)|_(?=\s|$)/.test(t.replace(/___/g, " "))) return true;
  const symbols = [...t].filter(
    (c) => c.charCodeAt(0) < 128 && !/[A-Za-z0-9\s.,;:!?()[\]'%+\-=*/<>°-]/.test(c),
  ).length;
  if (symbols / Math.max(t.length, 1) > 0.12) return true;
  const latin = t.match(/[A-Za-z]+/g) || [];
  if (/[\u0980-\u09ff]/.test(t) && latin.length >= 6 && !t.includes("=")) {
    const short = latin.filter((w) => w.length <= 3);
    if (short.length / latin.length >= 0.6) return true;
  }
  const words = t.split(/\s+/);
  if (words.length >= 8 && new Set(words).size / words.length < 0.45) return true;
  return false;
}

/** Muted, calm per-subject colours (Style A — colour as a small signal). */
const SUBJECT_COLOURS: Array<[RegExp, string]> = [
  [/গণিত|math/i, "#2e7d52"],
  [/বাংলা|bangla/i, "#b45309"],
  [/english|ইংরেজি/i, "#3d63c4"],
  [/বিজ্ঞান|science|পদার্থ|রসায়ন|জীব/i, "#2b7f96"],
  [/তথ্য|ict|কম্পিউটার/i, "#6d5ba8"],
  [/সমাজ|ইতিহাস|ভূগোল|history|geography/i, "#9a6a2f"],
  [/ধর্ম|religion/i, "#7a7d3a"],
  [/হিসাব|accounting|ব্যবসায়|business|অর্থনীতি|finance/i, "#8a5a44"],
];
const FALLBACK_COLOURS = ["#2e7d52", "#3d63c4", "#2b7f96", "#b45309", "#6d5ba8"];

export function colourForSubject(subject: string, provided?: unknown): string {
  if (typeof provided === "string" && /^#[0-9a-fA-F]{6}$/.test(provided)) {
    return provided;
  }
  const s = subject || "";
  for (const [re, colour] of SUBJECT_COLOURS) if (re.test(s)) return colour;
  let hash = 0;
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  return FALLBACK_COLOURS[hash % FALLBACK_COLOURS.length];
}

/** Coerce an unknown API payload into clean cards; drops unusable rows. */
export function normalizeCards(raw: unknown): RevisionCard[] {
  const envelope = raw as { cards?: unknown; items?: unknown } | null;
  const rawCards = envelope?.items ?? envelope?.cards;
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : Array.isArray(rawCards)
      ? rawCards
      : [];
  const cards: RevisionCard[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const front = String(r.front ?? r.question ?? r.title ?? "").trim();
    if (!front) continue;
    const rawSubject = String(r.subject ?? "").trim();
    // Backend subjects are slugs (higher_math); show them readable.
    const subject = /^[a-z_]+$/.test(rawSubject)
      ? rawSubject.replace(/_/g, " ")
      : rawSubject;
    const backRaw = r.back_points ?? r.backPoints ?? r.back ?? [];
    const back_points = (Array.isArray(backRaw) ? backRaw : [backRaw])
      .map((p: unknown) => String(p ?? "").replace(/ধবনি/g, "ধ্বনি").trim())
      .filter(
        (p: string) =>
          p &&
          !/আবার পড়ে|দেখে নাও|re-?read the (book|textbook)/i.test(p) &&
          !isGarbledText(p),
      );
    if (back_points.length === 0) continue; // re-read/garbled-only back teaches nothing
    if (isGarbledText(front)) continue;
    if (r.chapter && isGarbledText(String(r.chapter))) continue;
    cards.push({
      id: String(r.id ?? `card_${cards.length}`),
      class_level: Number.isFinite(Number(r.class_level)) ? Number(r.class_level) : undefined,
      subject,
      chapter: r.chapter ? String(r.chapter).replace(/ধবনি/g, "ধ্বনি") : undefined,
      topic: r.topic ? String(r.topic).replace(/ধবনি/g, "ধ্বনি") : undefined,
      front: front.replace(/ধবনি/g, "ধ্বনি"),
      back_points,
      colour: colourForSubject(subject, r.colour ?? r.color),
      source: r.source && !/[:]|\.json|graph-/.test(String(r.source)) ? String(r.source) : "NCTB textbook",
      topic_id: r.topic_id ? String(r.topic_id) : undefined,
    });
  }
  return cards;
}

function splitPoints(text: string): string[] {
  return text
    .split(/[।.;\n]+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 3)
    .slice(0, 4);
}

/**
 * Fallback cards from today's routine topics, so the carousel works
 * before/without the backend endpoint. Front asks for recall of the
 * topic; back carries the routine guideline points (or a generic
 * self-check when the routine has none). Never returns an empty list.
 */
export function fallbackCardsFromRoutine(
  tasks: RoutineTopicLike[],
  lang: "bn" | "en",
  limit = 8,
): RevisionCard[] {
  const seen = new Set<string>();
  const cards: RevisionCard[] = [];
  for (const task of tasks || []) {
    const title = String(task?.title ?? "").trim();
    if (!title || seen.has(title)) continue;
    seen.add(title);
    const subject = String(task?.subject ?? "").trim();
    const points = task?.guidelines ? splitPoints(String(task.guidelines)) : [];
    cards.push({
      id: `fallback_${cards.length}_${title.slice(0, 24)}`,
      topic_id: task?.id ? String(task.id) : undefined,
      subject,
      chapter: subject || undefined,
      topic: title,
      front:
        lang === "bn"
          ? `মনে করো: ${title} — মূল কথাগুলো নিজে নিজে বলো।`
          : `Recall: ${title} — say the key points out loud.`,
      back_points:
        points.length > 0
          ? points
          : [
              lang === "bn"
                ? "সংজ্ঞা/মূল সূত্রটা নিজের ভাষায় বলতে পারো?"
                : "Can you state the definition / key formula in your own words?",
              lang === "bn"
                ? "একটা উদাহরণ নিজে বানিয়ে সমাধান করো।"
                : "Make up one example and solve it yourself.",
            ],
      colour: colourForSubject(subject),
      source: lang === "bn" ? "আজকের রুটিন থেকে" : "From today's routine",
    });
    if (cards.length >= limit) break;
  }
  if (cards.length === 0) {
    // API unreachable + no routine topics: a real multi-subject sample
    // deck, never one generic "recall 3 things" card.
    const sample: Array<[string, string, string, string[]]> = [
      ["গণিত", "প্যাটার্ন", "প্যাটার্নের নিয়ম বের করার প্রথম ধাপ কী?",
       ["পদগুলোর পার্থক্য বের করো (পার্থক্য সারি)", "পার্থক্যের নিয়মটাই প্যাটার্নের নিয়ম", "নিয়ম দিয়ে পরের পদ মিলিয়ে যাচাই করো"]],
      ["বিজ্ঞান", "পৃথিবী ও মহাকর্ষ", "মহাকর্ষ বল কাকে বলে?",
       ["দুটি বস্তুর মধ্যে পারস্পরিক আকর্ষণ বলই মহাকর্ষ", "ভর বাড়লে মহাকর্ষ বাড়ে", "দূরত্ব বাড়লে মহাকর্ষ কমে"]],
      ["বাংলা", "ধ্বনি ও বর্ণ", "ধ্বনি আর বর্ণের পার্থক্য বলো।",
       ["ধ্বনি হলো মুখের আওয়াজ", "বর্ণ হলো ধ্বনির লিখিত চিহ্ন", "স্বরধ্বনি ১১টি, ব্যঞ্জনধ্বনি ৩৯টি"]],
      ["English", "Tense", "Yesterday থাকলে কোন tense হবে?",
       ["Past Simple: S + V2", "I saw him yesterday ✓", "I have seen him yesterday ✗"]],
      ["তথ্য ও যোগাযোগ প্রযুক্তি", "কম্পিউটার নেটওয়ার্ক", "LAN আর WAN-এর পার্থক্য বলো।",
       ["LAN: ছোট এলাকার নেটওয়ার্ক (বাসা/অফিস)", "WAN: বড় এলাকা জুড়ে নেটওয়ার্ক", "ইন্টারনেট সবচেয়ে বড় WAN"]],
      ["বাংলাদেশ ও বিশ্বপরিচয়", "মুক্তিযুদ্ধ", "মুক্তিযুদ্ধের সময়কাল ও বিজয় দিবস বলো।",
       ["২৬ মার্চ ১৯৭১ — স্বাধীনতার ঘোষণা", "১৬ ডিসেম্বর ১৯৭১ — বিজয় দিবস"]],
      ["গণিত", "মুনাফা", "সরল মুনাফার সূত্রটা বলো।",
       ["I = Pnr / 100", "P = আসল, n = বছর, r = মুনাফার হার %"]],
      ["বিজ্ঞান", "খাদ্য ও পুষ্টি", "সুষম খাদ্যের ছয় উপাদান কী কী?",
       ["শর্করা, আমিষ, স্নেহ, ভিটামিন, খনিজ লবণ, পানি"]],
    ];
    for (const [subject, chapter, front, back_points] of sample) {
      cards.push({
        id: `fallback_sample_${cards.length}`,
        subject, chapter, topic: chapter, front, back_points,
        colour: colourForSubject(subject),
        source: lang === "bn" ? "নমুনা কার্ড" : "Sample card",
      });
    }
  }
  return cards;
}

export function normalizeDailyNotes(raw: unknown): DailyNotes | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== "object") return null;
  const markdown = String(r.markdown ?? r.content ?? "").trim();
  if (!markdown && r.enabled !== false) return null;
  const p = (r.personal ?? null) as Record<string, unknown> | null;
  const styleRaw = String(r.style ?? p?.style ?? "bullet");
  const style = (["short", "bullet", "example", "simple_bn"].includes(styleRaw)
    ? styleRaw
    : "bullet") as DailyNoteStyle;
  return {
    date: String(r.date ?? new Date().toISOString().slice(0, 10)),
    markdown,
    enabled: r.enabled !== false,
    aiTokens: Number(r.ai_tokens ?? 0),
    costBdt: Number(r.cost_bdt ?? 0),
    sizeBytes: Number(r.size_bytes ?? markdown.length),
    isDemoSample: Boolean(r.is_demo_sample),
    style,
    personal: p
      ? {
          markdown: String(p.markdown ?? ""),
          style,
          generatedBy: String(p.generated_by ?? ""),
          cached: Boolean(p.cached),
          tokensIn: Number(p.tokens_in ?? 0),
          tokensOut: Number(p.tokens_out ?? 0),
          costBdt: Number(p.cost_bdt ?? 0),
          isDemoSample: Boolean(p.is_demo_sample),
          fallbackReason: p.fallback_reason ? String(p.fallback_reason) : null,
          quota: (p.quota as DailyNotePersonal["quota"]) ?? undefined,
        }
      : null,
  };
}

/** Local daily-notes markdown from today's routine (API-absent fallback). */
export function fallbackDailyNotes(
  tasks: RoutineTopicLike[],
  lang: "bn" | "en",
  date = new Date().toISOString().slice(0, 10),
): DailyNotes {
  const lines: string[] = [
    lang === "bn" ? `# আজকের নোট — ${date}` : `# Daily notes — ${date}`,
    "",
  ];
  const items = (tasks || []).filter((t) => String(t?.title ?? "").trim());
  if (items.length === 0) {
    lines.push(
      lang === "bn"
        ? "আজকের রুটিনে এখনো কিছু নেই।"
        : "Nothing on today's routine yet.",
    );
  }
  for (const t of items) {
    lines.push(`## ${t.subject ? `${t.subject} — ` : ""}${t.title}`);
    if (t.guidelines) lines.push("", String(t.guidelines).trim());
    lines.push("");
  }
  return { date, markdown: lines.join("\n").trim() + "\n" };
}
