import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  normalizeCards,
  fallbackCardsFromRoutine,
  colourForSubject,
  normalizeDailyNotes,
  fallbackDailyNotes,
} from "../../src/lib/revision-cards.ts";
import { decodeFrame, isScrambleable, graphemes } from "../../src/lib/decode-text.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

test("decode scrambles only Latin/digits; Bangla graphemes stay intact", () => {
  assert.equal(isScrambleable("A"), true);
  assert.equal(isScrambleable("7"), true);
  assert.equal(isScrambleable("ব"), false);
  const text = "শুভ সন্ধ্যা, Rifa 2026.";
  const frame = decodeFrame(text, 0, () => 0);
  // Bangla + punctuation untouched, Latin/digits scrambled (rand=0 -> A/a/0)
  assert.ok(frame.startsWith("শুভ সন্ধ্যা, "));
  assert.ok(frame.endsWith("."));
  assert.notEqual(frame, text);
  assert.equal(decodeFrame(text, 1), text);
  // Conjunct stays one grapheme cluster
  assert.deepEqual(graphemes("ক্ষ"), ["ক্ষ"]);
});

test("normalizeCards coerces the backend contract and drops empty rows", () => {
  const cards = normalizeCards({
    cards: [
      {
        id: 7,
        class_level: 9,
        subject: "সাধারণ গণিত",
        chapter: "অধ্যায় ১",
        topic: "বাস্তব সংখ্যা",
        front: "মূলদ সংখ্যা কাকে বলে?",
        back_points: ["p/q আকারে লেখা যায়", ""],
        colour: "#123abc",
        source: "NCTB",
      },
      { id: "x", front: "   " },
      null,
    ],
  });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].id, "7");
  assert.deepEqual(cards[0].back_points, ["p/q আকারে লেখা যায়"]);
  assert.equal(cards[0].colour, "#123abc");
  assert.deepEqual(normalizeCards(undefined), []);
  assert.deepEqual(normalizeCards({}), []);
  // Backend daily/list envelope is { items: [...] }, not { cards }.
  assert.equal(
    normalizeCards({ date: "2026-12-23", total: 1, items: [{ id: "a", subject: "math", front: "F?", back_points: ["b"] }] }).length,
    1,
  );
});

test("subject colours are muted hex; invalid provided colour is ignored", () => {
  assert.match(colourForSubject("বাংলা"), /^#[0-9a-f]{6}$/);
  assert.match(colourForSubject("Anything", "red;evil"), /^#[0-9a-f]{6}$/);
  assert.equal(colourForSubject("বাংলা", "#abcdef"), "#abcdef");
});

test("fallback cards derive from today's routine and are never empty", () => {
  const cards = fallbackCardsFromRoutine(
    [
      { subject: "সাধারণ গণিত", title: "বাস্তব সংখ্যা", guidelines: "মূলদ সংখ্যার সংজ্ঞা পড়ো। অনুশীলনী করো।" },
      { subject: "বাংলা", title: "সাহিত্য পাঠ" },
      { subject: "বাংলা", title: "সাহিত্য পাঠ" },
    ],
    "bn",
  );
  assert.equal(cards.length, 2);
  assert.ok(cards[0].front.includes("বাস্তব সংখ্যা"));
  assert.ok(cards[0].back_points.length >= 1);
  assert.ok(cards[1].back_points.length >= 1);
  assert.equal(fallbackCardsFromRoutine([], "en").length, 1);
});

test("daily notes normalize + local markdown fallback", () => {
  assert.deepEqual(normalizeDailyNotes({ date: "2026-12-23", markdown: "# Hi" }), {
    date: "2026-12-23",
    markdown: "# Hi",
    enabled: true,
    aiTokens: 0,
    sizeBytes: 4,
    isDemoSample: false,
  });
  assert.equal(normalizeDailyNotes({ markdown: "  " }), null);
  const local = fallbackDailyNotes(
    [{ subject: "Math", title: "Real numbers", guidelines: "Revise definitions." }],
    "en",
    "2026-12-23",
  );
  assert.ok(local.markdown.includes("## Math — Real numbers"));
  assert.ok(local.markdown.endsWith("\n"));
});

test("BFF proxy allow-list covers revision cards + daily notes only as specified", () => {
  const route = fs.readFileSync(
    path.resolve(here, "../../src/app/api/proxy/[...path]/route.ts"),
    "utf-8",
  );
  assert.ok(route.includes("pattern: /^revision-cards\\/daily$/, methods: [\"GET\"]"));
  assert.ok(route.includes("pattern: /^revision-cards\\/[^/]+\\/action$/, methods: [\"POST\"]"));
  assert.ok(route.includes("pattern: /^daily-notes\\/today$/, methods: [\"GET\"]"));
  assert.ok(route.includes("pattern: /^study-notes\\/meta$/, methods: [\"GET\"]"));
  assert.ok(route.includes("pattern: /^study-notes$/, methods: [\"GET\"]"));
  assert.ok(route.includes("pattern: /^study-notes\\/[^/]+\\/polish$/, methods: [\"POST\"]"));
  assert.ok(route.includes("pattern: /^study-notes\\/[^/]+$/, methods: [\"GET\"]"));
});

import {
  normalizeStudyNoteSummaries,
  normalizeStudyNoteDetail,
  normalizeStudyNotesMeta,
  subjectLabel,
  sourcePagesLabel,
} from "../../src/lib/study-notes.ts";

test("study notes summaries/detail/meta normalize the backend contract", () => {
  const summaries = normalizeStudyNoteSummaries({
    total: 2,
    items: [
      { id: "c9-physics-x", class: 9, class_label: "9-10", subject: "physics",
        chapter: "তাপ", chapter_number: 5, part: "তাপমাত্রা", title: "তাপ: তাপমাত্রা",
        source_pages: [80, 81], thin: false, markdown: "must not leak" },
      { id: "", title: "dropped" },
      null,
    ],
  });
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].class_label, "9-10");
  assert.equal("markdown" in summaries[0], false);
  const detail = normalizeStudyNoteDetail({ ...summaries[0], markdown: "# Note" });
  assert.equal(detail.markdown, "# Note");
  const meta = normalizeStudyNotesMeta({
    total: 6792, thin_count: 1343, by_class: { "9": 3582 },
    structure_class: 9,
    structure: { physics: [{ chapter: "তাপ", chapter_number: 5, parts: ["তাপমাত্রা"], count: 3 }] },
    default_class: 9,
  });
  assert.equal(meta.total, 6792);
  assert.equal(meta.structure.physics[0].parts[0], "তাপমাত্রা");
  assert.equal(subjectLabel("bangla_grammar", "en"), "Bangla Grammar");
  assert.equal(sourcePagesLabel([80, 81], "en"), "Textbook pp. 80–81");
  assert.deepEqual(normalizeStudyNoteSummaries(undefined), []);
  assert.equal(normalizeStudyNotesMeta(undefined), null);
});
