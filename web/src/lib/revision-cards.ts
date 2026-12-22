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
  subject?: string;
  title?: string;
  guidelines?: string;
  task_type?: string;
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
      .map((p: unknown) => String(p ?? "").trim())
      .filter(Boolean);
    cards.push({
      id: String(r.id ?? `card_${cards.length}`),
      class_level: Number.isFinite(Number(r.class_level)) ? Number(r.class_level) : undefined,
      subject,
      chapter: r.chapter ? String(r.chapter) : undefined,
      topic: r.topic ? String(r.topic) : undefined,
      front,
      back_points,
      colour: colourForSubject(subject, r.colour ?? r.color),
      source: r.source ? String(r.source) : undefined,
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
    cards.push({
      id: "fallback_generic",
      subject: lang === "bn" ? "রিভিশন" : "Revision",
      front:
        lang === "bn"
          ? "আজ যা পড়লে, তার সবচেয়ে গুরুত্বপূর্ণ ৩টা কথা মনে করো।"
          : "Recall the 3 most important things from today's study.",
      back_points: [
        lang === "bn"
          ? "বই বন্ধ করে নিজের ভাষায় বলো — আটকে গেলে সেটাই আবার পড়ো।"
          : "Say them with the book closed — whatever you miss is what to re-read.",
      ],
      colour: colourForSubject(""),
      source: lang === "bn" ? "আজকের রুটিন থেকে" : "From today's routine",
    });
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
