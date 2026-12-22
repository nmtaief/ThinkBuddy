#!/usr/bin/env python3
"""Generate the ThinkBuddy revision-card dataset (deterministic, 0 AI tokens).

Reads plain-text/data inputs only:
  * graph export JSON (NCTB books/chapters/chunks, e.g. graph-export-core-v6.json)
  * question-bank JSON files (list of {class_level, subject, chapter,
    question, answer, explanation, format, ...})

Writes one compact JSON dataset:
  {"version": 1, "generated_from": [...], "counts": {...}, "cards": [...]}

Each card has exactly: id, class_level, subject, chapter, topic, front,
back_points (list[str]), colour, source.

Cards are chapter-level for every graph chapter (classes 6-9) plus every
question-bank chapter not already covered (this is what adds class 10 and
any qbank-only chapters), plus strict-quality subsection/topic cards from
graph chunk headings. Back points prefer human question-bank explanations,
then strictly filtered textbook sentences, then subsection headings.
No model/AI call is made anywhere in this script.

Usage:
  python3 generate_revision_cards.py \
      --graph ~/workspace/graph-export-core-v6.json \
      --qbank ~/workspace/qbank6to10/class6_10_qbank.json \
      --qbank ~/workspace/qbank-open/out/nctbench_qbank.json \
      --qbank ~/workspace/qbank-open/out/benqa_qbank.json \
      --out core/revision/data/revision_cards.json
"""

from __future__ import annotations

import argparse
import collections
import hashlib
import json
import re
import sys
import unicodedata
from pathlib import Path

PALETTE = [
    "#2E7D5B", "#2563EB", "#B45309", "#7C3AED", "#BE185D",
    "#0F766E", "#9A3412", "#1D4ED8", "#15803D", "#A21CAF",
    "#0369A1", "#B91C1C",
]

# Headings that carry no revision value on their own.
JUNK_HEADINGS = {
    "ভূমিকা", "সৃজনশীল প্রশ্ন", "অনুশীলনী", "মূল্যায়ন", "নমুনা প্রশ্ন",
    "introduction", "exercise", "exercises", "evaluation", "summary",
    "সারসংক্ষেপ", "শিখনফল", "উদ্দেশ্য", "কাজ", "activity", "activities",
    "একক কাজ", "দলীয় কাজ", "পাঠের উদ্দেশ্য", "বহুনির্বাচনি প্রশ্ন",
    "শব্দার্থ", "কর্ম-অনুশীলন", "মূলভাব", "listening", "reading",
    "writing", "speaking", "vocabulary", "grammar", "keywords",
    "fill in the blanks", "true or false", "match the following",
}
JUNK_SENTENCE_MARKERS = (
    "জাতীয় শিক্ষাক্রম", "পাঠ্যপুস্তক বোর্ড", "সর্বস্বত্ব সংরক্ষিত",
    "প্রথম প্রকাশ", "পরিমার্জিত সংস্করণ", "http", "www.",
    "মতিঝিল", "বিনামূল্যে বিতরণ",
)
DEFINITION_MARKERS = (
    "বলা হয়", "হলো", "হল", "অর্থ", "কাকে বলে", "is called",
    "means", "refers to", " is ", " are ",
)


def norm(text: str) -> str:
    return " ".join(str(text or "").lower().split())


def clean(text: str, limit: int = 240) -> str:
    text = " ".join(str(text or "").split()).strip(" -–—|")
    text = re.sub(r"\s*\(\d*$", "", text).strip()
    if len(text) > limit:
        text = text[:limit].rsplit(" ", 1)[0].rstrip(",;:") + "…"
    return text


def colour_for(subject: str) -> str:
    digest = hashlib.sha256(subject.encode("utf-8")).hexdigest()
    return PALETTE[int(digest[:4], 16) % len(PALETTE)]


def card_id(class_level: int, subject: str, chapter: str, topic: str) -> str:
    raw = f"{class_level}|{subject}|{norm(chapter)}|{norm(topic)}"
    return f"rc-{class_level}-{subject}-{hashlib.sha256(raw.encode()).hexdigest()[:10]}"


def is_english_subject(subject: str) -> bool:
    return subject.startswith("english")


def front_for(subject: str, topic: str) -> str:
    if is_english_subject(subject):
        return f"{topic} — what are the key points to remember?"
    return f"{topic} — এই বিষয়ের মূল পয়েন্টগুলো মনে করো।"


def good_heading(heading: str) -> bool:
    h = clean(heading, 70)
    if not (4 <= len(h) <= 70):
        return False
    if norm(h) in JUNK_HEADINGS:
        return False
    if re.fullmatch(r"[\d\s.\-–—:()]+", h):  # "1.18", "পাঠ-1" digits part
        return False
    if re.match(r"^(পাঠ|অধ্যায়|chapter|unit|lesson|part)[-\s]*\d+$", h, re.I):
        return False
    if h.startswith("chapter-main:"):
        return False
    if "নিম্নরূপ" in h or h.startswith(("এগুলো", "নিচের", "উপরের")):
        return False
    letters = sum(ch.isalpha() for ch in h)
    return letters >= 4 and letters / max(len(h), 1) >= 0.55


def sentence_score(sentence: str) -> int:
    score = 0
    low = sentence.lower()
    for marker in DEFINITION_MARKERS:
        if marker in low:
            score += 3
    if 60 <= len(sentence) <= 160:
        score += 2
    if sentence[0].isupper() or "\u0980" <= sentence[0] <= "\u09ff":
        score += 1
    return score


def extract_sentences(text: str) -> list[str]:
    out: list[str] = []
    for part in re.split(r"[।|\n]|\.\s|(?<=[!?])\s", str(text or "")):
        s = clean(part, 220)
        if not (35 <= len(s) <= 220):
            continue
        if len(s.split()) < 6:
            continue
        if any(marker in s for marker in JUNK_SENTENCE_MARKERS):
            continue
        low = s.lower()
        if "?" in s or low.startswith(("keywords", "read the following",
                                        "look at", "discuss", "make a list",
                                        "imagine", "answer the")):
            continue
        if any(w in s for w in ("করো", "লেখো", "বলো", "পড়ো", "দেখো")):
            continue
        letters = sum(ch.isalpha() for ch in s)
        if letters / max(len(s), 1) < 0.55:
            continue
        if not s[0].isalpha():
            continue
        # OCR garbage guard: long runs without spaces / odd symbol density.
        if max((len(w) for w in s.split()), default=0) > 28:
            continue
        words = s.split()
        caps = sum(1 for w in words if len(w) >= 2 and w.isalpha() and w.isupper())
        if words and caps / len(words) > 0.35:
            continue  # OCR shout-garbage, e.g. "pres AS HL INT NA"
        symbols = sum(not ch.isalnum() and not ch.isspace() for ch in s)
        if symbols / max(len(s), 1) > 0.18:
            continue
        out.append(s)
    return out


def dedupe(points: list[str], limit: int) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for point in points:
        point = clean(point)
        key = re.sub(r"\d+", "#", norm(point))[:90]
        if not point or key in seen:
            continue
        seen.add(key)
        out.append(point)
        if len(out) >= limit:
            break
    return out


def load_qbank(paths: list[Path]) -> list[dict]:
    items: list[dict] = []
    for path in paths:
        data = json.loads(path.read_text(encoding="utf-8"))
        rows = data if isinstance(data, list) else data.get("questions") or []
        for row in rows:
            row = dict(row)
            row["_file"] = path.name
            items.append(row)
    return items


def qbank_points(rows: list[dict], limit: int = 4) -> list[str]:
    """Human explanation/answer facts, best formats first."""
    rank = {"short": 0, "short_answer": 0, "broad": 1, "creative_part": 1,
            "homework": 1, "numerical": 2, "mcq": 3}
    points: list[str] = []
    for row in sorted(rows, key=lambda r: rank.get(str(r.get("format")), 4)):
        explanation = clean(str(row.get("explanation") or ""))
        answer = clean(str(row.get("answer") or ""))
        # MCQ explanations are often just "সঠিক উত্তর: X" — keep the fact,
        # drop the prefix; skip pure restatements with no information.
        explanation = re.sub(r"^(সঠিক উত্তর|correct answer)\s*[:：]\s*", "", explanation, flags=re.I)
        explanation = explanation.replace("প্রত্যাশিত উত্তর:", "").strip()
        explanation = re.sub(r"উদাহরণটি যেন ধারণার সঙ্গে মিলে যায় তা যাচাই করতে হবে।?", "", explanation).strip()
        question = clean(str(row.get("question") or ""), 160)
        if str(row.get("format")) == "mcq" and question and answer:
            candidate = f"প্রশ্ন: {question} — উত্তর: {answer}"
        else:
            candidate = explanation if len(explanation) >= 25 else answer
        if candidate.endswith("?") or candidate.endswith("？"):
            continue
        if candidate and unicodedata.category(candidate[0]).startswith("M"):
            continue  # truncated OCR fragment starting with a vowel sign
        if len(candidate) >= 12 and norm(candidate) not in ("", "none"):
            # Multi-part CQ answers: keep the first informative lines only.
            candidate = " ".join(candidate.split("\n")[:2])
            points.append(candidate)
        if len(points) >= limit * 2:
            break
    return dedupe(points, limit)


def build_cards(graph: dict, qbank: list[dict]) -> list[dict]:
    nodes = graph.get("nodes") or []
    chapters = [n for n in nodes if n.get("type") == "Chapter"]
    chunks = [n.get("properties") or {} for n in nodes if n.get("type") == "Chunk"]

    # Index qbank by (class, subject, normalised chapter).
    qb_by_chapter: dict[tuple, list[dict]] = collections.defaultdict(list)
    for row in qbank:
        chapter = clean(str(row.get("chapter") or ""))
        if not chapter or norm(chapter) == "unmapped":
            continue
        try:
            class_level = int(row.get("class_level"))
        except (TypeError, ValueError):
            continue
        if not 6 <= class_level <= 10:
            continue
        qb_by_chapter[(class_level, str(row.get("subject") or ""), norm(chapter))].append(row)

    # Index chunks by (book_key, chapter_number) and subsection headings.
    chunks_by_chapter: dict[tuple, list[dict]] = collections.defaultdict(list)
    headings_by_chapter: dict[tuple, list[str]] = collections.defaultdict(list)
    subsection_chunks: dict[tuple, list[dict]] = collections.defaultdict(list)
    for props in chunks:
        if props.get("is_front_matter") or props.get("is_toc") or props.get("is_answer_key"):
            continue
        key = (props.get("book_key"), props.get("chapter_number"))
        chunks_by_chapter[key].append(props)
        heading = clean(str(props.get("subsection_id") or ""), 70)
        if good_heading(heading):
            if heading not in headings_by_chapter[key]:
                headings_by_chapter[key].append(heading)
            chapter_title = clean(str(props.get("chapter_title_clean")
                                      or props.get("chapter_title") or ""))
            subsection_chunks[(props.get("class_level"), props.get("subject"),
                               chapter_title, heading)].append(props)

    cards: list[dict] = []
    covered: set[tuple] = set()

    def add(class_level, subject, chapter, topic, points, source):
        points = dedupe(points, 5)
        if not points:
            # Never drop a chapter/topic for thin source text: an honest
            # study prompt beats a missing card (flagged by source field).
            points = [
                f"‘{topic}’ — বইয়ের এই অংশের মূল ধারণা, উদাহরণ আর অনুশীলনী দেখে নাও।"
                if not is_english_subject(subject)
                else f"‘{topic}’ — review the main idea, examples and exercises in the book."
            ]
        if len(points) == 1:
            points.append(
                f"বইয়ের ‘{chapter}’ অংশটি আবার পড়ে মূল ধারণাটি নিজের ভাষায় বলো।"
                if not is_english_subject(subject)
                else f"Re-read ‘{chapter}’ and say the main idea in your own words."
            )
        cards.append({
            "id": card_id(class_level, subject, chapter, topic),
            "class_level": int(class_level),
            "subject": subject,
            "chapter": chapter,
            "topic": topic,
            "front": front_for(subject, topic),
            "back_points": points,
            "colour": colour_for(subject),
            "source": source,
        })
        return True

    # 1) Graph chapter cards (classes 6-9; class 9 books are the 9-10 SSC
    #    books, class 10 chapter coverage comes from the question bank).
    books_with_chapters = collections.Counter(
        (c.get("properties") or {}).get("book_key") for c in chapters)
    for node in sorted(chapters, key=lambda c: (
            (c.get("properties") or {}).get("class_level") or 0,
            (c.get("properties") or {}).get("subject") or "",
            (c.get("properties") or {}).get("chapter_number") or 0)):
        props = node.get("properties") or {}
        class_level = props.get("class_level")
        subject = str(props.get("subject") or "")
        chapter = clean(str(props.get("chapter_title_clean")
                            or props.get("chapter_title") or node.get("name") or ""))
        if not chapter or not subject or not isinstance(class_level, int):
            continue
        if not 6 <= class_level <= 10:
            continue
        # Chapter 0 is a book-title/intro node when real chapters exist.
        if props.get("chapter_number") == 0 and books_with_chapters[props.get("book_key")] > 1:
            continue
        key = (props.get("book_key"), props.get("chapter_number"))
        points: list[str] = []
        points += qbank_points(qb_by_chapter.get((class_level, subject, norm(chapter)), []))
        sentences: list[str] = []
        for chunk in chunks_by_chapter.get(key, []):
            if chunk.get("content_type") == "concept":
                sentences += extract_sentences(str(chunk.get("text") or ""))
        sentences = dedupe(sorted(sentences, key=sentence_score, reverse=True), 4)
        points += sentences
        headings = [h for h in headings_by_chapter.get(key, [])
                    if norm(h) != norm(chapter)][:5]
        if len(headings) >= 2:
            label = "Parts of this chapter" if is_english_subject(subject) else "এই অধ্যায়ের অংশ"
            points.append(f"{label}: " + ", ".join(headings))
        if add(class_level, subject, chapter, chapter, points,
               f"graph-v6:{props.get('book_key')}:ch{props.get('chapter_number')}"):
            covered.add((class_level, subject, norm(chapter)))

    # 2) Question-bank chapter cards not covered above (adds class 10).
    for (class_level, subject, chapter_norm), rows in sorted(qb_by_chapter.items()):
        if (class_level, subject, chapter_norm) in covered or not subject:
            continue
        chapter = clean(str(rows[0].get("chapter") or ""))
        points = qbank_points(rows, limit=5)
        datasets = sorted({str(r.get("source_dataset") or r.get("_file") or "qbank")
                           for r in rows})
        if add(class_level, subject, chapter, chapter, points,
               "qbank:" + ",".join(datasets)):
            covered.add((class_level, subject, chapter_norm))

    # 3) Subsection/topic cards: strict heading + enough clean textbook
    #    sentences in that subsection; capped per chapter to stay compact.
    per_chapter: collections.Counter = collections.Counter()
    for (class_level, subject, chapter, heading), props_list in sorted(
            subsection_chunks.items(),
            key=lambda kv: (kv[0][0] or 0, kv[0][1] or "", kv[0][2] or "", kv[0][3])):
        if not isinstance(class_level, int) or not 6 <= class_level <= 10:
            continue
        if norm(heading) == norm(chapter):
            continue
        chapter_key = (class_level, subject, norm(chapter))
        if per_chapter[chapter_key] >= 6:
            continue
        sentences: list[str] = []
        for props in props_list:
            if props.get("content_type") == "concept":
                sentences += extract_sentences(str(props.get("text") or ""))
        sentences = dedupe(sorted(sentences, key=sentence_score, reverse=True), 4)
        if len(sentences) < 2:
            continue
        if add(class_level, str(subject), chapter, heading, sentences,
               "graph-v6:subsection"):
            per_chapter[chapter_key] += 1

    # Final validation: unique ids, no empty fields.
    seen_ids: set[str] = set()
    unique: list[dict] = []
    for card in cards:
        if card["id"] in seen_ids:
            continue
        seen_ids.add(card["id"])
        unique.append(card)
    for card in unique:
        assert card["id"] and card["subject"] and card["chapter"] and card["topic"]
        assert card["front"] and card["colour"] and card["source"]
        assert 6 <= card["class_level"] <= 10
        assert card["back_points"] and all(p.strip() for p in card["back_points"])
    return unique


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--graph", required=True, type=Path)
    parser.add_argument("--qbank", action="append", default=[], type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()

    graph = json.loads(args.graph.read_text(encoding="utf-8"))
    qbank = load_qbank(args.qbank)
    cards = build_cards(graph, qbank)

    by_class = collections.Counter(c["class_level"] for c in cards)
    by_subject = collections.Counter(c["subject"] for c in cards)
    by_class_subject = collections.Counter(
        f"{c['class_level']}:{c['subject']}" for c in cards)
    payload = {
        "version": 1,
        "generated_from": [args.graph.name] + [p.name for p in args.qbank],
        "counts": {
            "total": len(cards),
            "by_class": {str(k): by_class[k] for k in sorted(by_class)},
            "by_subject": dict(sorted(by_subject.items())),
            "by_class_subject": dict(sorted(by_class_subject.items())),
        },
        "cards": cards,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8")
    print(f"cards={len(cards)} bytes={args.out.stat().st_size}")
    print("by_class", dict(sorted(by_class.items())))
    print("by_subject", dict(sorted(by_subject.items())))
    return 0


if __name__ == "__main__":
    sys.exit(main())
