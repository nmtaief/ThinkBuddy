#!/usr/bin/env python3
"""
ThinkBuddy study-notes dataset generator (deterministic, 0 AI tokens).

Source : graph-export-core-v6.json (graph v6, 67 books); path from
         $STUDY_NOTES_GRAPH or ~/workspace/graph-export-core-v6.json.
Output : core/revision/data/study_notes_c{6,7,8,9}.json.gz.b64 shards
         (base64-wrapped gzip JSON: the GitHub snapshot push used for
         this repo is UTF-8-only, so binary .gz cannot be committed
         through it; the backend decodes lazily, one class shard at a
         time) + study_notes_manifest.json (summaries index + filter
         structure, no markdown). $STUDY_NOTES_OUT_DIR overrides the
         output directory; a full study_notes.json + REPORT.md are
         also written there for inspection (not committed).

Method (extractive only — nothing is invented):
  * Body chunks only: front-matter / TOC / answer-key chunks are excluded
    and counted in the report.
  * One note per contiguous subsection run inside a book, in source order:
    (effective_chapter, chapter_title, subsection_id) constant across
    consecutive chunks. Contiguous runs (not global grouping) so a generic
    propagated label such as "ভূমিকা"/"Activity" never merges disjoint
    page ranges into one fake part.
  * Runs longer than 16 chunks are split into 12-chunk windows
    ("part 1 of n") so a note stays readable; every chunk is still covered
    exactly once (asserted).
  * Sentences are extracted verbatim from chunk text after conservative
    OCR cleanup (replacement-char removal, page-furniture removal,
    whitespace collapse). No paraphrasing, no invented facts/formulas.
  * Sections are filled by deterministic cue scoring:
    key concepts / definitions-formulas-rules / worked example or
    practice questions / common mistakes (source caution sentences only,
    otherwise a clearly labelled generic study warning) / quick revision.
  * Thin sections (<4 usable sentences, <500 source chars, a single chunk
    with <6 usable sentences, or no extractable key-concept/definition
    sentence) are flagged `thin: true` with an honest in-note banner.
  * source_pages are the graph's true_page_* (textbook page numbers);
    the graph's printed_page values are kept separately as
    source_pages_graph_printed.
  * Class 9 books are the shared 9-10 (SSC) books; graph v6 has no
    separate class-10 books. Notes keep class=9 and class_label="9-10".
"""
import base64
import collections
import gzip
import hashlib
import hashlib
import json
import os
import re
import statistics
import unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
GRAPH = os.environ.get("STUDY_NOTES_GRAPH") or os.path.expanduser(
    "~/workspace/graph-export-core-v6.json")
OUT_DIR = os.environ.get("STUDY_NOTES_OUT_DIR") or os.path.join(
    REPO, "core", "revision", "data")
OUT_JSON = os.path.join(OUT_DIR, "study_notes.json")
OUT_GZ = os.path.join(OUT_DIR, "study_notes.json.gz")
OUT_REPORT = os.path.join(OUT_DIR, "study_notes_REPORT.md")

MAX_RUN = 16        # split runs longer than this ...
WINDOW = 12         # ... into windows of this many chunks
GENERIC_PARTS = {
    "ভূমিকা", "অনুশীলন", "অনুশীলনী", "দলগত কাজ", "কাজ", "মূল্যায়ন",
    "Activity", "Grammar", "Exercise", "Introduction", "পাঠের উদ্দেশ্য",
    "শিখনফল", "সৃজনশীল প্রশ্ন", "বহুনির্বাচনি প্রশ্ন", "সংক্ষিপ্ত উত্তর প্রশ্ন",
}
FURNITURE = [
    r"ফর্মা\s*(নং\s*)?[-–]?\s*[০-৯0-9]+[^।\n]{0,40}",
    r"Forma\s*[-–]?\s*\d+[^\n.]{0,50}",
    r"জাতীয় শিক্ষাক্রম ও পাঠ্যপুস্তক বোর্ড[^\n।]{0,30}",
    r"গণপ্রজাতন্ত্রী বাংলাদেশ সরকার কর্তৃক বিনামূল্যে বিতরণের জন্য",
    r"প্রকাশক কর্তৃক সর্বস্বত্ব সংরক্ষিত",
]
DEF_CUES = [
    "বলে", "বলা হয়", "বলতে", "অর্থ হলো", "অর্থ হচ্ছে", "কে বলে",
    "হলো", "হচ্ছে", "বোঝায়", "সংজ্ঞা", "সূত্র", "নিয়ম", "নির্ণয় করা হয়",
    "নামে পরিচিত", "হিসেবে ধরা হয়", "গঠিত", "নির্ভর করে", "সমান হয়",
    "is called", "are called", "means", "refers to", "is defined",
    "is known as", "formula", "rule is", "is a ", "are the ",
]
CAUTION_CUES = [
    "সাবধান", "ভুল হয়", "ভুল হতে", "মনে রাখ", "লক্ষ রাখ", "খেয়াল রাখ",
    "লক্ষ করো", "মনে রাখো", "careful", "do not", "must not", "note that",
    "common mistake", "avoid",
]
EXAMPLE_CUES = ["উদাহরণ", "example", "সমাধান", "solution"]
# Learning-outcome and instruction sentences are not study content.
NON_CONTENT = ["পারবে", "পাঠ শেষে", "শিখনফল", "discuss in groups",
               "look at the", "read the text", "answer the following",
               "answer questions", "work in pairs", "work in groups",
               "নির্ণয় করো", "উত্তর দাও", "প্রশ্নের উত্তর", "সংক্ষিপ্ত-উত্তর",
               "বহুনির্বাচনি", "সৃজনশীল প্রশ্ন", "বের করো"]
QUESTION_START = re.compile(r"^\s*([কখগঘঙ]\s*[.)]|[a-eA-E]\s*[.)]|[০-৯0-9]+\s*[.)])\s*")


UNITS = {"m", "kg", "cm", "mm", "km", "s", "n", "j", "w", "pa", "hz", "si",
         "g", "l", "ml", "v", "a", "k", "c", "mol", "cd"}


def clean_text(text, language="bn"):
    text = unicodedata.normalize("NFC", text or "")
    text = text.replace("\ufffd", " ").replace("৷", "।").replace("©", " ")
    for pat in FURNITURE:
        text = re.sub(pat, " ", text)
    # In this OCR corpus "|" and newlines are overwhelmingly sentence/line
    # terminators (Bengali danda misread), not table separators.
    # Keep "|" as a soft boundary marker: split_sentences only breaks on it
    # when a segment is too long (in story text it is a danda, in math/tables
    # it is a line/table separator). Newlines are plain line wraps.
    text = text.replace("|", " \x01 ").replace("\n", " ")
    text = text.replace("\u200c", "").replace("\u200d", "")
    text = re.sub(r"\s+", " ", text)
    if language == "bn":
        # Drop short Latin OCR-gibberish tokens (WN, gf, Bh...) but keep
        # capitalised names and unit symbols.
        def _drop(m):
            tok = m.group(0)
            if tok.lower() in UNITS or (tok[:1].isupper() and tok[1:].islower()):
                return tok
            return " " if len(tok) <= 3 else tok
        text = re.sub(r"\b[A-Za-z]{1,3}\b", _drop, text)
        text = re.sub(r"\s+", " ", text)
    return text.strip()


def split_sentences(text):
    # Split on Bengali danda / ? / ! and on ". " before a capital/Bengali letter.
    parts = re.split(r"(?<=[।?!])\s+|(?<=\.)\s+(?=[A-Zঅ-হ])|\s+\*\s+", text)
    out = []
    for p in parts:
        if len(p) > 340 and "\x01" in p:
            sub = [q.strip() for q in p.split("\x01") if q.strip()]
            # re-merge tiny fragments with the following piece
            merged = []
            for q in sub:
                if merged and len(merged[-1]) < 40:
                    merged[-1] = merged[-1] + " " + q
                else:
                    merged.append(q)
            out.extend(merged)
        else:
            out.append(p.replace("\x01", " "))
    return [re.sub(r"\s+", " ", p).strip(" -*•\t") for p in out if p.strip(" -*•\t।")]


def junk_ratio(s):
    if not s:
        return 1.0
    # Bengali vowel signs are combining marks (category M), not alnum —
    # counting them as junk would reject almost every Bengali sentence.
    junk = sum(1 for ch in s
               if unicodedata.category(ch)[0] not in "LMN"
               and not ch.isspace()
               and ch not in "।.,;:?!()[]{}%+-×÷=<>°/:'\"$^_–—")
    return junk / len(s)


def latin_ratio(s):
    alpha = [ch for ch in s if ch.isalpha()]
    if not alpha:
        return 0.0
    return sum(1 for ch in alpha if ord(ch) < 128) / len(alpha)


def usable(s, language):
    if not (28 <= len(s) <= 360):
        return False
    if junk_ratio(s) > 0.18:
        return False
    digits = sum(1 for ch in s if ch.isdigit() or ch in "০১২৩৪৫৬৭৮৯")
    if digits / len(s) > 0.38:
        return False
    # In a Bengali book, a mostly-Latin sentence is usually OCR garbage
    # (figure labels, broken tables) unless it is a clean formula line.
    if language == "bn" and latin_ratio(s) > 0.55 and "=" not in s:
        return False
    if language == "bn" and len(re.findall(r"\b[A-Za-z]{2,}\b", s)) >= 6 \
            and latin_ratio(s) > 0.30:
        return False
    if re.search(r"(.)\1{5,}", s):
        return False
    # MCQ option strings: ক. ... খ. ... গ. ...
    if len(re.findall(r"[কখগঘ]\s*[.)]", s)) >= 3 and "?" not in s:
        return False
    if s.startswith(("চিত্র", "Figure", "Fig.")) and len(s) < 90:
        return False
    return True


def norm_key(s):
    return re.sub(r"[^a-z0-9অ-হা-ৌ০-৯]+", "", s.lower())[:120]


def score_sentence(s, title_words, content_type):
    sc = 0.0
    low = s.lower()
    for cue in DEF_CUES:
        if cue in low:
            sc += 3.0
    for cue in CAUTION_CUES:
        if cue in low:
            sc += 1.5
    if "=" in s and len(s) < 200:
        sc += 2.0
    if any(ch.isdigit() for ch in s):
        sc += 0.6
    words = set(re.findall(r"[a-z]+|[অ-হ][া-ৌঅ-হ]*", low))
    sc += 1.2 * len(words & title_words)
    if 60 <= len(s) <= 220:
        sc += 1.0
    if content_type == "concept":
        sc += 1.0
    if "?" in s or s.endswith("?"):
        sc -= 8.0
    if any(cue in low for cue in NON_CONTENT):
        sc -= 8.0
    if re.match(r"^(ও|এবং|কিন্তু|আর)\s", s):
        sc -= 1.5
    if QUESTION_START.match(s):
        sc -= 2.0
    sc -= 6.0 * junk_ratio(s)
    return sc


def pick(candidates, n, used_keys):
    """candidates: list of (score, order, sentence). Return in source order."""
    chosen = []
    for sc, order, s in sorted(candidates, key=lambda x: -x[0]):
        k = norm_key(s)
        if k in used_keys:
            continue
        # near-duplicate: one is a long prefix of the other
        if any(k[:80] == u[:80] for u in used_keys):
            continue
        used_keys.add(k)
        chosen.append((order, s))
        if len(chosen) >= n:
            break
    return [s for _, s in sorted(chosen)]


def extract_formulas(texts):
    out, seen = [], set()
    for t in texts:
        for m in re.findall(r"\$([^$]{3,80})\$", t):
            f = m.strip()
            if "=" not in f and "^" not in f and "\\frac" not in f:
                continue
            if junk_ratio(f) > 0.25 or not re.search(r"[A-Za-z]", f):
                continue
            k = re.sub(r"\s+", "", f)
            if k not in seen:
                seen.add(k)
                out.append(f)
    return out[:6]


def page_label(pages):
    if not pages:
        return "?"
    if len(pages) == 1 or pages[0] == pages[-1]:
        return str(pages[0])
    return f"{pages[0]}–{pages[-1]}"


def build_note(run, part_suffix=""):
    first = run[0]
    cls = first["class_level"]
    subject = first["subject"]
    chapter_no = first.get("effective_chapter")
    chapter_title = (first.get("chapter_title_clean") or first.get("chapter_title") or "").strip()
    sub_title = (first.get("subsection_title") or "").strip()
    sub_id = str(first.get("subsection_id") or "").strip()
    part = sub_title or sub_id or chapter_title
    generic = part in GENERIC_PARTS or first.get("subsection_source") == "chapter_main"
    if first.get("subsection_source") == "chapter_main" and part == chapter_title:
        part_display = f"{part} (chapter opening)"
    else:
        part_display = part
    if part_suffix:
        part_display = f"{part_display} — {part_suffix}"

    pages = sorted({p for c in run for p in range(c["true_page_start"], c["true_page_end"] + 1)})
    pages_graph = sorted({c["printed_page"] for c in run})
    title = part_display
    if generic or title == chapter_title:
        title = f"{chapter_title}: {part_display} (pp. {page_label(pages)})"

    language = first.get("language") or "bn"
    title_words = set(re.findall(r"[a-z]+|[অ-হ][া-ৌঅ-হ]*",
                                 (chapter_title + " " + part).lower()))
    sentences = []   # (order, sentence, content_type)
    order = 0
    raw_texts = []
    for c in run:
        raw_texts.append(c["text"])
        for s in split_sentences(clean_text(c["text"], language)):
            order += 1
            if chapter_title and s.startswith(chapter_title):
                s = re.sub(r"^" + re.escape(chapter_title) + r"\s*[০-৯0-9.]*\s*", "", s)
            if usable(s, language):
                sentences.append((order, s, c["content_type"]))
    # dedupe exact/near duplicates from chunk overlap, keep first occurrence
    seen, prefixes, uniq = set(), set(), []
    for o, s, ct in sentences:
        k = norm_key(s)
        if k in seen or k[:80] in prefixes:
            continue
        seen.add(k)
        prefixes.add(k[:80])
        uniq.append((o, s, ct))
    deduped, token_sets = [], []
    for o, s, ct in uniq:
        toks = set(re.findall(r"[a-z]+|[অ-হ][া-ৌঅ-হ]*|[0-9০-৯]+", s.lower()))
        if any(toks and len(toks & prev) / max(1, len(toks | prev)) > 0.82
               for prev in token_sets):
            continue
        token_sets.append(toks)
        deduped.append((o, s, ct))
    sentences = deduped
    source_chars = sum(len(c["text"]) for c in run)
    thin = len(sentences) < 4 or source_chars < 500 or (len(run) == 1 and len(sentences) < 6)

    def cands(types, extra_filter=None):
        out = []
        for o, s, ct in sentences:
            if ct not in types:
                continue
            if extra_filter and not extra_filter(s):
                continue
            out.append((score_sentence(s, title_words, ct), o, s))
        return out

    used = set()
    def clean_cand(s):
        return ("?" not in s and not QUESTION_START.match(s)
                and not any(cue in s.lower() for cue in NON_CONTENT))
    defs = pick(cands({"concept", "worked_example"},
                      lambda s: clean_cand(s) and (any(cue in s.lower() for cue in DEF_CUES)
                      or ("=" in s and len(s) < 200) or s.count("—") >= 2)), 4, used)
    formulas = extract_formulas(raw_texts)
    key_concepts = pick(cands({"concept"}, clean_cand), 5, used)
    if len(key_concepts) < 3:   # top up from any content type
        key_concepts += pick(cands({"worked_example"}, clean_cand),
                             3 - len(key_concepts), used)
    examples = pick(cands({"worked_example"}, clean_cand), 3, set(used))
    questions = pick([(score_sentence(s, title_words, ct), o, s)
                      for o, s, ct in sentences
                      if ct == "exercise_question" and ("?" in s or QUESTION_START.match(s))],
                     3, set())
    cautions = pick(cands({"concept", "worked_example"},
                          lambda s: any(cue in s.lower() for cue in CAUTION_CUES)), 3, set())
    revision_pool = cands({"concept", "worked_example"}, clean_cand)
    revision = pick(revision_pool, 4, set(used))
    if len(revision) < 3:
        revision += [s for s in (defs + key_concepts) if s not in revision][:3 - len(revision)]

    if not key_concepts and not defs:
        thin = True

    def bullet(s):
        s = s.strip()
        return f"- {s}" if s.endswith(("।", ".", "?", "!")) else f"- {s}।" if language == "bn" else f"- {s}."

    def shorten(s, limit=150):
        if len(s) <= limit:
            return s
        cut = s[:limit]
        for sep in ("।", ";", ",", " "):
            i = cut.rfind(sep)
            if i > 60:
                return cut[:i].strip() + "…"
        return cut.strip() + "…"

    lines = [f"# {title}", ""]
    chap_label = f"Chapter {chapter_no}: {chapter_title}" if chapter_no else f"Chapter: {chapter_title}"
    lines.append(f"**Class {cls}{' (9–10 shared)' if cls == 9 else ''} · {subject} · {chap_label} · Part: {part_display}**")
    lines.append("")
    if thin:
        lines.append(f"> ⚠️ Thin source section: only {len(run)} chunk(s) / {len(sentences)} usable "
                     f"sentence(s) in the graph for this part. Read textbook pp. {page_label(pages)} directly; "
                     f"this note only carries what the source text supports.")
        lines.append("")
    lines.append("## Key concepts")
    lines += [bullet(s) for s in key_concepts] or ["- (No clean concept sentence could be extracted from the source text for this part.)"]
    lines += ["", "## Definitions, formulas & rules"]
    if defs:
        lines += [bullet(s) for s in defs]
    if formulas:
        lines += [f"- `${f}`" for f in formulas if f not in " ".join(defs)]
    if not defs and not formulas:
        lines.append("- (No definition/formula/rule sentence was found in the source text for this part — none invented.)")
    if examples or questions:
        lines += ["", "## Worked example / important questions (from the book)"]
        lines += [bullet(s) for s in examples]
        lines += [bullet(s) for s in questions]
    lines += ["", "## Common mistakes"]
    if cautions:
        lines += [bullet(s) for s in cautions]
    else:
        if subject in {"math", "higher_math", "physics", "chemistry", "science", "biology", "accounting", "finance", "economics"}:
            warn = "re-check signs, units and each arithmetic step before finalising an answer"
        elif subject in {"english", "english_grammar", "bangla_grammar"}:
            warn = "re-read the rule and test it on one sentence of your own before moving on"
        else:
            warn = "do not memorise names/dates alone — tie each point back to the chapter part it came from"
        lines.append(f"- ⚠️ Generic study warning (not from the textbook): {warn}.")
    lines += ["", "## Quick revision"]
    lines += [bullet(shorten(s)) for s in revision] or ["- (Nothing extractable — use the source pages below.)"]
    lines += ["", f"**Source pages:** textbook pp. {page_label(pages)} "
                  f"({first['book_name']}; graph printed_page {page_label(pages_graph)}; {len(run)} chunk(s))"]
    markdown = "\n".join(lines) + "\n"

    digest = hashlib.sha256(
        f"{first['book_key']}|{chapter_no}|{chapter_title}|{sub_id}|{run[0]['seq_index']}|{part_suffix}".encode()
    ).hexdigest()[:10]
    return {
        "id": f"c{cls}-{subject}-{digest}",
        "class": cls,
        "class_label": "9-10" if cls == 9 else str(cls),
        "subject": subject,
        "book_key": first["book_key"],
        "book_name": first["book_name"],
        "chapter": chapter_title,
        "chapter_number": chapter_no,
        "part": part_display,
        "title": title,
        "markdown": markdown,
        "source_pages": pages,
        "source_pages_graph_printed": pages_graph,
        "thin": thin,
        "generic_part": generic,
        "chunk_count": len(run),
        "seq_range": [run[0]["seq_index"], run[-1]["seq_index"]],
        "subsection_sources": sorted({c.get("subsection_source") or "" for c in run}),
        "language": language,
        "_has_def": bool(defs or formulas),
        "_has_example": bool(examples or questions),
        "_has_caution": bool(cautions),
        "_usable_sentences": len(sentences),
    }


SUMMARY_KEYS = ("id", "class", "class_label", "subject", "book_name",
                "chapter", "chapter_number", "part", "title",
                "source_pages", "thin", "generic_part", "language")


def write_shards(notes, version=1):
    """Per-class gzip shards (base64 text) + manifest with summaries.

    The backend (core/revision/study_notes.py) loads the manifest once
    for meta/list/search and lazily decodes a single class shard for a
    note detail, so the 26 MB dataset never sits in RAM whole and is
    never bundled into the frontend.
    """
    os.makedirs(OUT_DIR, exist_ok=True)
    by_class = collections.defaultdict(list)
    for n in notes:
        by_class[n["class"]].append(n)
    summaries, structure, shards = [], {}, {}
    for cls in sorted(by_class):
        rows = by_class[cls]
        payload = {"dataset": "thinkbuddy-study-notes", "version": version,
                   "class": cls, "class_label": rows[0]["class_label"],
                   "note_count": len(rows), "notes": rows}
        raw = json.dumps(payload, ensure_ascii=False,
                         separators=(",", ":")).encode("utf-8")
        gz = gzip.compress(raw, compresslevel=9, mtime=0)
        name = f"study_notes_c{cls}.json.gz.b64"
        with open(os.path.join(OUT_DIR, name), "w", encoding="ascii") as f:
            f.write(base64.encodebytes(gz).decode("ascii"))
        shards[str(cls)] = {
            "file": name, "encoding": "base64+gzip+json",
            "notes": len(rows), "gzip_bytes": len(gz),
            "sha256_gzip": hashlib.sha256(gz).hexdigest(),
        }
        subjects = {}
        for n in rows:
            summaries.append({k: n.get(k) for k in SUMMARY_KEYS})
            chapters = subjects.setdefault(n["subject"], {})
            key = f"{n['chapter_number']}|{n['chapter']}"
            entry = chapters.setdefault(key, {
                "chapter": n["chapter"],
                "chapter_number": n["chapter_number"],
                "parts": [], "count": 0})
            entry["count"] += 1
            if n["part"] not in entry["parts"]:
                entry["parts"].append(n["part"])
        structure[str(cls)] = {s: list(ch.values())
                               for s, ch in sorted(subjects.items())}
    manifest = {
        "dataset": "thinkbuddy-study-notes", "version": version,
        "generated_from": "graph-export-core-v6.json (graph v6)",
        "method": "deterministic extractive, 0 AI tokens; "
                  "see scripts/generate_study_notes.py docstring",
        "note_count": len(notes),
        "thin_count": sum(1 for n in notes if n["thin"]),
        "by_class": {str(c): len(by_class[c]) for c in sorted(by_class)},
        "class_labels": {"6": "6", "7": "7", "8": "8",
                         "9": "9-10", "10": "9-10"},
        "shared_class_note": "Class 9 books are the shared 9-10 SSC "
                             "books; class 10 uses the class 9 shard.",
        "shards": shards, "structure": structure, "summaries": summaries,
    }
    with open(os.path.join(OUT_DIR, "study_notes_manifest.json"),
              "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, separators=(",", ":"))
    return shards


def main():
    with open(GRAPH, encoding="utf-8") as f:
        graph = json.load(f)
    chunks = [n["properties"] for n in graph["nodes"] if n["type"] == "Chunk"]
    excluded = collections.Counter()
    body = []
    for c in chunks:
        if c.get("is_front_matter"):
            excluded["front_matter"] += 1
        elif c.get("is_toc"):
            excluded["toc"] += 1
        elif c.get("is_answer_key"):
            excluded["answer_key"] += 1
        else:
            body.append(c)

    notes, covered = [], 0
    by_book = collections.defaultdict(list)
    for c in body:
        by_book[c["book_key"]].append(c)
    split_runs = 0
    for book_key in sorted(by_book):
        cs = sorted(by_book[book_key], key=lambda x: x["seq_index"])
        runs, cur, cur_key = [], [], None
        for c in cs:
            key = (c.get("effective_chapter"),
                   c.get("chapter_title_clean") or c.get("chapter_title"),
                   c.get("subsection_id"))
            if key != cur_key and cur:
                runs.append(cur)
                cur = []
            cur.append(c)
            cur_key = key
        if cur:
            runs.append(cur)
        for run in runs:
            if len(run) > MAX_RUN:
                windows = [run[i:i + WINDOW] for i in range(0, len(run), WINDOW)]
                split_runs += 1
                for i, w in enumerate(windows, 1):
                    notes.append(build_note(w, f"part {i} of {len(windows)}"))
                    covered += len(w)
            else:
                notes.append(build_note(run))
                covered += len(run)
    assert covered == len(body), (covered, len(body))
    assert len({n["id"] for n in notes}) == len(notes), "duplicate ids"
    notes.sort(key=lambda n: (n["class"], n["subject"], n["chapter_number"] or 999,
                              n["seq_range"][0]))

    agg = {
        "with_definition_or_formula": sum(n["_has_def"] for n in notes),
        "with_example_or_questions": sum(n["_has_example"] for n in notes),
        "with_source_caution": sum(n["_has_caution"] for n in notes),
    }
    for n in notes:
        for k in [k for k in n if k.startswith("_")]:
            del n[k]

    payload = {
        "dataset": "thinkbuddy-study-notes",
        "version": 1,
        "generated_from": "graph-export-core-v6.json (graph v6)",
        "method": "deterministic extractive, 0 AI tokens; see generate_notes.py docstring",
        "note_count": len(notes),
        "notes": notes,
    }
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    with open(OUT_JSON, "rb") as f_in, gzip.open(OUT_GZ, "wb", compresslevel=9) as f_out:
        f_out.write(f_in.read())

    os.makedirs(OUT_DIR, exist_ok=True)
    shards = write_shards(notes, version=payload["version"])
    print(f"shards={ {k: v['notes'] for k, v in shards.items()} }")
    write_report(graph, chunks, body, excluded, notes, agg, split_runs)
    print(f"notes={len(notes)} body_chunks={len(body)} excluded={dict(excluded)}")
    print(f"json={os.path.getsize(OUT_JSON)/1e6:.2f} MB gz={os.path.getsize(OUT_GZ)/1e6:.2f} MB")
    print(f"thin={sum(n['thin'] for n in notes)} generic={sum(n['generic_part'] for n in notes)} agg={agg}")


def write_report(graph, chunks, body, excluded, notes, agg, split_runs):
    sizes = [len(n["markdown"]) for n in notes]
    by_class = collections.Counter(n["class"] for n in notes)
    by_class_subject = collections.Counter((n["class"], n["subject"]) for n in notes)
    thin_by_class = collections.Counter(n["class"] for n in notes if n["thin"])
    books = sorted({c["book_key"] for c in body})
    # chapter-number gaps per book (effective_chapter labels present)
    gaps = []
    for bk in books:
        eff = sorted({c["effective_chapter"] for c in body
                      if c["book_key"] == bk and c.get("effective_chapter")})
        none_n = sum(1 for c in body if c["book_key"] == bk and not c.get("effective_chapter"))
        missing = [i for i in range(1, (max(eff) + 1) if eff else 1) if i not in eff]
        if missing or none_n:
            gaps.append((bk, eff, missing, none_n))
    ocr_bad = sum(1 for c in body if c.get("language") == "bn"
                  and len(re.findall(r"\b[A-Za-z]{1,3}\b", c["text"])) >= 5)
    sub_conf = collections.Counter(c.get("subsection_confidence") for c in body)
    sub_src = collections.Counter(c.get("subsection_source") for c in body)

    # deterministic samples: first non-thin, definition-bearing note per class
    # for a few representative subjects
    wanted = [(6, "math"), (7, "science"), (8, "english"), (9, "physics"), (9, "bangla")]
    samples = []
    for cls, subj in wanted:
        cand = [n for n in notes if n["class"] == cls and n["subject"] == subj
                and not n["thin"] and not n["generic_part"]
                and "No definition/formula" not in n["markdown"]
                and 900 <= len(n["markdown"]) <= 2600] or \
               [n for n in notes if n["class"] == cls and n["subject"] == subj
                and not n["thin"] and 900 <= len(n["markdown"]) <= 2600]
        if cand:
            samples.append(cand[len(cand) // 3])

    L = []
    L.append("# ThinkBuddy study notes — dataset report\n")
    L.append(f"- Source: graph v6 (`graph-export-core-v6.json`), {graph['node_count']} nodes / "
             f"{graph['edge_count']} edges, {len(graph['books'])} books, {len(chunks)} chunks.")
    L.append(f"- Body chunks used: **{len(body)}**; excluded: "
             + ", ".join(f"{k}={v}" for k, v in sorted(excluded.items()))
             + " (front matter / TOC / answer keys are not study content).")
    L.append(f"- **Notes generated: {len(notes)}** (one per contiguous subsection run; "
             f"{split_runs} over-long runs split into 12-chunk windows). "
             f"Every body chunk is covered exactly once (asserted in the generator).")
    L.append(f"- Markdown size per note: avg {statistics.mean(sizes):.0f} chars, "
             f"median {statistics.median(sizes):.0f}, min {min(sizes)}, max {max(sizes)}.")
    L.append(f"- Dataset file: `study_notes.json` {os.path.getsize(OUT_JSON)/1e6:.2f} MB; "
             f"`study_notes.json.gz` {os.path.getsize(OUT_GZ)/1e6:.2f} MB (gzip, actual).")
    L.append(f"- Thin notes: **{sum(n['thin'] for n in notes)}** "
             f"({100*sum(n['thin'] for n in notes)/len(notes):.1f}%) — flagged `thin:true` with an in-note banner "
             "(<4 usable sentences, <500 source chars, single chunk with <6 usable sentences, "
             "or no extractable key-concept/definition sentence).")
    L.append(f"- Generic part labels (ভূমিকা/Activity/Grammar/chapter-opening…): "
             f"{sum(n['generic_part'] for n in notes)} notes "
             f"({100*sum(n['generic_part'] for n in notes)/len(notes):.1f}%).")
    L.append(f"- With extracted definition/formula/rule: {agg['with_definition_or_formula']} "
             f"({100*agg['with_definition_or_formula']/len(notes):.1f}%); "
             f"with worked-example/practice questions: {agg['with_example_or_questions']} "
             f"({100*agg['with_example_or_questions']/len(notes):.1f}%); "
             f"with source-grounded caution (else labelled generic warning): {agg['with_source_caution']} "
             f"({100*agg['with_source_caution']/len(notes):.1f}%).")
    L.append("- Method: deterministic extractive only, 0 AI tokens. Sentences are verbatim "
             "from chunk text after conservative OCR cleanup; nothing paraphrased or invented. "
             "See `generate_notes.py` docstring.\n")

    L.append("## Counts by class\n")
    L.append("| Class | Notes | Thin |")
    L.append("|---|---|---|")
    for cls in sorted(by_class):
        label = "9 (9–10 shared SSC)" if cls == 9 else str(cls)
        L.append(f"| {label} | {by_class[cls]} | {thin_by_class[cls]} |")
    L.append(f"| **Total** | **{len(notes)}** | **{sum(n['thin'] for n in notes)}** |\n")

    L.append("## Counts by class / subject\n")
    L.append("| Class | Subject | Notes | Thin |")
    L.append("|---|---|---|---|")
    thin_cs = collections.Counter((n["class"], n["subject"]) for n in notes if n["thin"])
    for (cls, subj), cnt in sorted(by_class_subject.items()):
        L.append(f"| {cls} | {subj} | {cnt} | {thin_cs[(cls, subj)]} |")
    L.append("")

    L.append("## Coverage gaps & honesty notes\n")
    L.append("- **No separate class-10 books in graph v6**: class 9 books are the shared "
             "9–10 SSC books, so notes carry `class: 9`, `class_label: \"9-10\"`. "
             "A class-10 student gets the same notes; there is no class-10-only content to add.")
    L.append(f"- Subsection label quality in source chunks: confidence {dict(sub_conf)}; "
             f"source {dict(sub_src)}. Most labels are propagated, so some part titles are "
             "approximate (truncated headings, generic labels). Notes keep the graph label "
             "and add page ranges to generic titles instead of inventing a better title.")
    L.append(f"- OCR damage: {ocr_bad} Bengali body chunks contain 5+ short Latin gibberish "
             f"tokens ({100*ocr_bad/len(body):.1f}% of body chunks; figure labels / broken "
             "tables). Short gibberish tokens are stripped in cleanup and sentences that stay "
             "garbled are filtered out rather than repaired by guessing. Bengali conjuncts are "
             "also sometimes misread, so extracted sentences should be spot-checked against "
             "the source pages before student-facing use.")
    L.append("- Formula nodes in the graph (4,512) are mostly OCR fragments, so formulas in "
             "notes come only from clean `$...$` spans and definition/rule sentences in chunk "
             "text. Some real formulas written as images/tables will be missing — the note "
             "says so instead of inventing one.")
    L.append("- Chapter-number label gaps (effective_chapter as stored in graph v6). "
             "A missing label does NOT prove missing content — several books use "
             "unit/lesson numbering and the content is included under its stored label:")
    for bk, eff, missing, none_n in gaps:
        bits = []
        if missing:
            shown = missing[:8] + (["…"] if len(missing) > 8 else [])
            bits.append(f"no chunks labelled chapter {shown}")
        if none_n:
            bits.append(f"{none_n} chunks with no effective_chapter (unit/lesson books, mainly English)")
        eff_shown = eff[:14] + (["…"] if len(eff) > 14 else [])
        L.append(f"  - `{bk}`: chapters present {eff_shown}; " + "; ".join(bits) + ".")
    L.append("- Literature/story parts (Bangla/English readers) extract narrative sentences; "
             "they are source-faithful but less 'note-like' than science/math parts. "
             "Thin flags and source pages are the honest signal there.")
    L.append("")

    L.append("## Sample notes (5, across classes)\n")
    for n in samples:
        L.append(f"### Sample — class {n['class_label']}, {n['subject']}, id `{n['id']}`, thin={n['thin']}\n")
        L.append("```markdown")
        L.append(n["markdown"].rstrip())
        L.append("```\n")

    with open(OUT_REPORT, "w", encoding="utf-8") as f:
        f.write("\n".join(L))


if __name__ == "__main__":
    main()
