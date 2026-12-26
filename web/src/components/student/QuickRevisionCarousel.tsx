"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, NotebookPen } from "lucide-react";
import { Language, L, fmtNum } from "@/lib/i18n";
import { apiClient, csrfHeaders } from "@/lib/api-client";
import {
  RevisionCard,
  RoutineTopicLike,
  fallbackCardsFromRoutine,
  fallbackDailyNotes,
  normalizeCards,
  normalizeDailyNotes,
  DailyNotes,
  DailyNoteStyle,
} from "@/lib/revision-cards";
import { DecodeText } from "@/components/fx/DecodeText";
import { CheckmarkDraw } from "@/components/fx/CheckmarkDraw";

/**
 * Quick Revision carousel — lives on the Revision page (user direction
 * 2026-12-23: not on the homepage; circular path stays topmost there).
 *
 * Cards come from GET /v1/revision-cards/daily via the BFF proxy
 * (student's own class by default); if it returns nothing the rail shows
 * fallback cards derived from today's routine, so it is never empty.
 * Know / Still shaky POST to /v1/revision-cards/{id}/action; on failure
 * the mark stays local and, when the card carries a topic_id, is also
 * recorded through the existing study-loop attempts call.
 */
export function QuickRevisionRail({
  lang,
  studentId,
  routineTopics,
}: {
  lang: Language;
  studentId?: string;
  routineTopics: RoutineTopicLike[];
}) {
  // Routine identity changes on replan; key on its titles so the
  // fallback deck refreshes without resetting on every render.
  const routineKey = routineTopics.map((t) => t.title).join("|");
  const fallback = useMemo(
    () => fallbackCardsFromRoutine(routineTopics, lang),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [routineKey, lang],
  );
  const [apiCards, setApiCards] = useState<RevisionCard[] | null>(null);
  const [cardsSettled, setCardsSettled] = useState(false);
  const cardsLoading = !cardsSettled && !(apiCards && apiCards.length > 0);
  // Other-track guard (tour: Accounting cards for a science student).
  // Whitelist matching breaks on Bangla/English subject-name variants,
  // so drop only known commerce/arts subjects absent from the routine.
  const routineText = routineTopics.map((t) => String(t.subject || "").toLowerCase()).join(" ");
  const otherTrack = /accounting|finance|business|হিসাববিজ্ঞান|ফাইন্যান্স|ব্যবসায়/;
  const guardedApi = (apiCards || []).filter((c) =>
    !(routineText && otherTrack.test(String(c.subject || "").toLowerCase())
      && !otherTrack.test(routineText)));
  const cards = guardedApi.length > 0 ? guardedApi : cardsSettled ? fallback : [];

  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [marks, setMarks] = useState<Record<string, "know" | "shaky">>({});
  const [justKnown, setJustKnown] = useState<string | null>(null);
  const [dragX, setDragX] = useState(0);
  const dragRef = useRef<{ startX: number; startY: number; dx: number; moved: boolean; locked: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const suppressClickUntil = useRef(0);
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = (attempt: number) => {
      apiClient
        .getRevisionCards({ limit: 12 })
        .then((raw) => {
          if (cancelled) return;
          const normalized = normalizeCards(raw);
          if (normalized.length > 0) {
            setApiCards(normalized);
            setCardsSettled(true);
            setIndex(0);
            setFlipped(false);
          } else if (attempt === 0) {
            timer = setTimeout(() => load(1), 1500);
          } else {
            setCardsSettled(true);
          }
        })
        .catch(() => {
          // Stale session / server waking: one retry before fallback deck.
          if (cancelled) return;
          if (attempt === 0) timer = setTimeout(() => load(1), 1500);
          else setCardsSettled(true);
        });
    };
    load(0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  useEffect(
    () => () => {
      if (advanceTimer.current) clearTimeout(advanceTimer.current);
    },
    [],
  );

  const safeIndex = Math.min(index, Math.max(0, cards.length - 1));
  const card = cards[safeIndex];
  const knownCount = cards.filter((c) => marks[c.id] === "know").length;

  const go = useCallback(
    (dir: 1 | -1) => {
      setFlipped(false);
      setDragX(0);
      setIndex((i) => {
        const next = i + dir;
        return next < 0 ? cards.length - 1 : next >= cards.length ? 0 : next;
      });
    },
    [cards.length],
  );

  // Leitner move in the local scored topics the Revision Queue
  // reads (audit 2026-12-26: ratings did not update boxes; demo
  // and fallback cards never reach a stored server topic).
  // know = promote one box, shaky = Box 1; ladder 7/16/30/45d.
  const applyLocalLeitner = useCallback(
    (c: RevisionCard, action: "know" | "shaky", topicId?: string | null, serverBox?: number | null, serverDue?: string | null) => {
      try {
        const LADDER = [7, 16, 30, 45];
        const norm = (v: unknown) =>
          String(v || "").toLowerCase().replace(/[^0-9a-z\u0980-\u09ff]+/g, " ").trim();
        for (const key of ["tb_study_loop_scores", "tb_study_loop_topics"]) {
          const topics = JSON.parse(localStorage.getItem(key) || "[]");
          if (!Array.isArray(topics) || !topics.length) continue;
          const wantId = topicId || c.topic_id;
          const topic =
            topics.find((t: any) => wantId && String(t.id) === String(wantId)) ||
            topics.find(
              (t: any) =>
                norm(t.title) &&
                (norm(t.title) === norm(c.chapter) || norm(t.title) === norm(c.topic)),
            );
          if (!topic) continue;
          const step =
            serverBox && serverBox >= 1 && serverBox <= 4
              ? serverBox - 1
              : action === "know"
                ? Math.min(3, (topic.revision_step || 0) + 1)
                : 0;
          topic.revision_step = step;
          topic.leitner_box = step + 1;
          if (serverDue) {
            topic.revision_due = String(serverDue).slice(0, 10);
          } else {
            const due = new Date();
            due.setDate(due.getDate() + LADDER[step]);
            topic.revision_due = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`;
          }
          topic.last_card_action = action;
          localStorage.setItem(key, JSON.stringify(topics));
        }
        window.dispatchEvent(new Event("tb_study_loop_updated"));
        window.dispatchEvent(new Event("tb_performance_updated"));
      } catch {
        /* local queue mirror unavailable */
      }
    },
    [],
  );

  const recordMark = useCallback(
    async (c: RevisionCard, action: "know" | "shaky") => {
      try {
        const res: any = await apiClient.postRevisionCardAction(c.id, action);
        applyLocalLeitner(c, action, res?.topic_id, res?.leitner_box, res?.revision_due);
        return;
      } catch {
        applyLocalLeitner(c, action);
        /* Endpoint absent / failed: local Leitner move applied. */
      }
      // Existing study-loop attempt call, when the card knows its topic.
      if (studentId && c.topic_id) {
        try {
          await fetch(`/api/proxy/students/${studentId}/study-loop/attempts`, {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", ...(await csrfHeaders()) },
            body: JSON.stringify({
              topic_id: c.topic_id,
              kind: "revision",
              attempt_id: `rev-card-${c.id}-${new Date().toISOString().slice(0, 10)}`,
              questions: [{ correct: action === "know" }],
            }),
          });
        } catch {
          /* local-only mark */
        }
      }
    },
    [studentId, applyLocalLeitner],
  );

  const mark = (action: "know" | "shaky") => {
    if (!card) return;
    setMarks((m) => ({ ...m, [card.id]: action }));
    void recordMark(card, action);
    if (action === "know") {
      setJustKnown(card.id);
      advanceTimer.current = setTimeout(() => {
        setJustKnown(null);
        go(1);
      }, 650);
    } else {
      go(1);
    }
  };

  const onPointerDown = (e: React.PointerEvent) => {
    dragRef.current = { startX: e.clientX, startY: e.clientY, dx: 0, moved: false, locked: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.locked) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    // Direction lock: a mostly-vertical touch is page scroll, not a
    // card drag. Without this the card shakes sideways while the
    // page scrolls under the finger.
    if (!d.moved && Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
      d.locked = true;
      setDragX(0);
      setDragging(false);
      return;
    }
    d.dx = dx;
    if (Math.abs(d.dx) > 8) {
      d.moved = true;
      setDragging(true);
      setDragX(d.dx);
    }
  };
  const onPointerUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    if (!d) return;
    if (d.moved) suppressClickUntil.current = Date.now() + 250;
    if (d.dx <= -60) go(1);
    else if (d.dx >= 60) go(-1);
    else setDragX(0);
  };

  if (cardsLoading) {
    return (
      <aside className="tb-revrail" aria-label={L(lang, "ঝটপট রিভিশন", "Quick revision")} aria-busy="true">
        <div className="tb-revrail-head">
          <h2 className="tb-revrail-title">
            <DecodeText text={L(lang, "ঝটপট রিভিশন", "Quick revision")} />
          </h2>
        </div>
        <div className="tb-revstage">
          <div className="tb-revcard tb-revcard--top tb-neu tb-skeleton" aria-hidden="true">
            <span className="tb-skeleton-line" style={{ display: "block", width: "32%" }} />
            <span className="tb-skeleton-line" style={{ display: "block", width: "88%" }} />
            <span className="tb-skeleton-line" style={{ display: "block", width: "64%" }} />
          </div>
        </div>
      </aside>
    );
  }

  if (!card) return null;

  const behind = [1, 2]
    .map((offset) => cards[(safeIndex + offset) % cards.length])
    .filter((c, i, arr) => cards.length > i + 1 && c && c.id !== card.id && arr.indexOf(c) === i);

  return (
    <aside className="tb-revrail" aria-label={L(lang, "ঝটপট রিভিশন", "Quick revision")}>
      <div className="tb-revrail-head">
        <h2 className="tb-revrail-title">
          <DecodeText text={L(lang, "ঝটপট রিভিশন", "Quick revision")} />
        </h2>
        <div className="tb-revrail-nav">
          <span className="tb-revrail-count" aria-live="polite">
            {fmtNum(lang, safeIndex + 1)}/{fmtNum(lang, cards.length)}
            {knownCount > 0
              ? ` · ${fmtNum(lang, knownCount)} ${L(lang, "জানা", "known")}`
              : ""}
          </span>
          <button
            type="button"
            className="tb-revrail-arrow tb-neu"
            onClick={() => go(-1)}
            aria-label={L(lang, "আগের কার্ড", "Previous card")}
          >
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="tb-revrail-arrow tb-neu"
            onClick={() => go(1)}
            aria-label={L(lang, "পরের কার্ড", "Next card")}
          >
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div
        className="tb-revstage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {behind.map((c, i) => (
          <div
            key={`${c.id}-behind-${i}`}
            className="tb-revcard tb-revcard--behind"
            aria-hidden="true"
            style={
              {
                "--rev-colour": c.colour,
                transform: `translate(${(i + 1) * 10}px, ${(i + 1) * 10}px) scale(${1 - (i + 1) * 0.035})`,
                zIndex: 2 - i,
                opacity: 1 - (i + 1) * 0.22,
              } as React.CSSProperties
            }
          >
            <span className="tb-revcard-subject">{c.subject}</span>
          </div>
        ))}

        <div
          key={card.id}
          className={`tb-revcard tb-revcard--top tb-neu${dragging ? " is-dragging" : ""}`}
          role="button"
          tabIndex={0}
          aria-pressed={flipped}
          aria-label={`${card.subject ? `${card.subject}. ` : ""}${flipped ? card.back_points.join(". ") : card.front}. ${L(lang, "উল্টাতে চাপ দাও", "Press to flip")}`}
          style={
            {
              "--rev-colour": card.colour,
              transform: dragX
                ? `translateX(${dragX}px) rotate(${dragX / 42}deg)`
                : undefined,
              zIndex: 3,
            } as React.CSSProperties
          }
          onClick={() => {
            if (Date.now() < suppressClickUntil.current) return;
            setFlipped((f) => !f);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setFlipped((f) => !f);
            } else if (e.key === "ArrowRight") go(1);
            else if (e.key === "ArrowLeft") go(-1);
          }}
        >
          <div className={`tb-revflip${flipped ? " is-flipped" : ""}`}>
            <div className="tb-revface tb-revface--front" aria-hidden={flipped}>
              <span className="tb-revcard-subject">{card.subject}</span>
              {(card.chapter || card.topic) && (
                <span className="tb-revcard-meta">
                  {[card.chapter, card.topic].filter(Boolean).join(" · ")}
                </span>
              )}
              <p className="tb-revcard-front">{card.front}</p>
              <span className="tb-revcard-hint">
                {L(lang, "উত্তর দেখতে কার্ডে চাপ দাও", "Tap the card to see the answer")}
              </span>
            </div>
            <div className="tb-revface tb-revface--back" aria-hidden={!flipped}>
              <span className="tb-revcard-subject">{card.subject}</span>
              <ul className="tb-revcard-points">
                {card.back_points.map((point, i) => (
                  <li key={i}>{point}</li>
                ))}
              </ul>
              {card.source && !/qbank:|\.json|graph-v/.test(card.source) && <span className="tb-revcard-source">{card.source}</span>}
            </div>
          </div>
          {marks[card.id] && (
            <span className={`tb-revcard-mark is-${marks[card.id]}`}>
              {marks[card.id] === "know" ? (
                <>
                  <CheckmarkDraw size={14} /> {L(lang, "জানা", "Known")}
                </>
              ) : (
                L(lang, "এখনো কাঁচা", "Still shaky")
              )}
            </span>
          )}
        </div>
      </div>

      <div className="tb-revrail-actions">
        <button
          type="button"
          className="tb-revbtn tb-revbtn--shaky tb-neu"
          onClick={() => mark("shaky")}
        >
          {L(lang, "এখনো কাঁচা", "Still shaky")}
        </button>
        <button
          type="button"
          className="tb-revbtn tb-revbtn--know tb-neu"
          onClick={() => mark("know")}
        >
          {justKnown === card.id ? (
            <CheckmarkDraw size={18} />
          ) : marks[card.id] === "know" ? (
            <CheckmarkDraw size={18} />
          ) : null}
          {L(lang, "জানি", "Know it")}
        </button>
      </div>

      <div className="tb-revrail-dots" aria-hidden="true">
        {cards.map((c, i) => (
          <i
            key={c.id}
            className={`${i === safeIndex ? "is-active" : ""}${marks[c.id] === "know" ? " is-known" : marks[c.id] === "shaky" ? " is-shaky" : ""}`}
          />
        ))}
      </div>
    </aside>
  );
}


/** Safe mini-markdown renderer for Today's Note (no raw HTML injection).
 * Supports headings, bullets, checklists, numbered lists, quotes,
 * bold/italic/code, hr and <details> answer appendix. */
function inlineMd(text: string, keyPrefix: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    const key = `${keyPrefix}-${i}`;
    if (part.startsWith("**") && part.endsWith("**"))
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2)
      return <em key={key}>{part.slice(1, -1)}</em>;
    if (part.startsWith("`") && part.endsWith("`"))
      return <code key={key}>{part.slice(1, -1)}</code>;
    return <React.Fragment key={key}>{part}</React.Fragment>;
  });
}

export function NoteMarkdown({ markdown }: { markdown: string }) {
  const blocks: React.ReactNode[] = [];
  const lines = (markdown || "").split("\n");
  let list: string[] = [];
  let listKind: "ul" | "ol" | "check" | null = null;
  let details: string[] | null = null;
  let summary = "Answers";
  const flushList = () => {
    if (!list.length || !listKind) return;
    const items = list.map((item, i) => (
      <li key={i} className={listKind === "check" ? "tb-note-check" : undefined}>
        {listKind === "check" ? <span aria-hidden="true">☐ </span> : null}
        {inlineMd(item, `li${blocks.length}-${i}`)}
      </li>
    ));
    blocks.push(listKind === "ol"
      ? <ol key={blocks.length}>{items}</ol>
      : <ul key={blocks.length}>{items}</ul>);
    list = []; listKind = null;
  };
  lines.forEach((raw, idx) => {
    const line = raw.trimEnd();
    const t = line.trim();
    if (details !== null) {
      if (t.startsWith("</details>")) {
        blocks.push(
          <details key={blocks.length} className="tb-note-answers">
            <summary>{summary}</summary>
            <NoteMarkdown markdown={details.join("\n")} />
          </details>);
        details = null;
      } else if (t.startsWith("<summary>")) {
        summary = t.replace(/<\/?summary>/g, "");
      } else details.push(raw);
      return;
    }
    if (t.startsWith("<details>")) { flushList(); details = []; return; }
    if (!t) { flushList(); return; }
    if (t === "---") { flushList(); blocks.push(<hr key={blocks.length} />); return; }
    const head = t.match(/^(#{1,4})\s+(.*)$/);
    if (head) {
      flushList();
      const level = head[1].length;
      const Tag = (`h${Math.min(level + 2, 6)}`) as "h3" | "h4" | "h5" | "h6";
      blocks.push(<Tag key={blocks.length}
        className={`tb-note-h tb-note-h${level}`}>
        {inlineMd(head[2], `h${idx}`)}</Tag>);
      return;
    }
    if (t.startsWith("> ")) {
      flushList();
      blocks.push(<blockquote key={blocks.length}>
        {inlineMd(t.slice(2), `q${idx}`)}</blockquote>);
      return;
    }
    const check = t.match(/^- \[ \]\s+(.*)$/);
    const bullet = t.match(/^[-*•]\s+(.*)$/);
    const numbered = t.match(/^\d+[.)]\s+(.*)$/);
    if (check || bullet || numbered) {
      const kind = check ? "check" : numbered ? "ol" : "ul";
      if (listKind && listKind !== kind) flushList();
      listKind = kind;
      list.push((check || bullet || numbered)![1]);
      return;
    }
    flushList();
    blocks.push(<p key={blocks.length}>{inlineMd(t, `p${idx}`)}</p>);
  });
  flushList();
  return <div className="tb-note-md">{blocks}</div>;
}

/**
 * Today's notes — very bottom of the homepage, after the circular path.
 * Base note deterministic (0 tokens) + capped DeepSeek personal layer
 * (weakness focus / extra practice / skip strong, style preference).
 * On/off + style stored per student (PUT /v1/daily-notes/settings).
 */
export function DailyNotesCard({
  lang,
  routineTopics,
}: {
  lang: Language;
  routineTopics: RoutineTopicLike[];
}) {
  const routineKey = routineTopics.map((t) => t.title).join("|");
  const local = useMemo(
    () => fallbackDailyNotes(routineTopics, lang),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [routineKey, lang],
  );
  const [remote, setRemote] = useState<DailyNotes | null>(null);
  const [enabled, setEnabled] = useState<boolean>(() => {
    try { return localStorage.getItem("tb_daily_notes_enabled") !== "0"; }
    catch { return true; }
  });
  const [saving, setSaving] = useState(false);
  const [style, setStyle] = useState<DailyNoteStyle>(() => {
    try {
      const v = localStorage.getItem("tb_daily_note_style");
      return v === "short" || v === "example" || v === "simple_bn" ? v : "bullet";
    } catch { return "bullet"; }
  });
  const notes = remote ?? local;
  const personal = notes.personal;
  const [personalOpen, setPersonalOpen] = useState(false);

  const chooseStyle = async (next: DailyNoteStyle) => {
    setStyle(next);
    try { localStorage.setItem("tb_daily_note_style", next); } catch {}
    setSaving(true);
    try {
      await apiClient.setDailyNoteStyle(next);
      const raw = await apiClient.getDailyNotes(next);
      setRemote(normalizeDailyNotes(raw));
    } catch { /* local style still applies */ }
    setSaving(false);
  };

  const toggle = async () => {
    const next = !enabled;
    setEnabled(next);
    try { localStorage.setItem("tb_daily_notes_enabled", next ? "1" : "0"); } catch {}
    setSaving(true);
    try {
      await apiClient.setDailyNotesEnabled(next);
      if (next) {
        const raw = await apiClient.getDailyNotes();
        setRemote(normalizeDailyNotes(raw));
      }
    } catch { /* local toggle still applies */ }
    setSaving(false);
  };

  useEffect(() => {
    let cancelled = false;
    apiClient
      .getDailyNotes()
      .then((raw) => {
        if (cancelled) return;
        const n = normalizeDailyNotes(raw);
        setRemote(n);
        if (n && n.enabled === false) setEnabled(false);
        if (n?.style) setStyle(n.style);
      })
      .catch(() => {
        /* API absent yet — local routine note stays. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const download = () => {
    const full = personal?.markdown
      ? `${notes.markdown}\n\n---\n\n${personal.markdown}\n`
      : notes.markdown;
    const blob = new Blob([full], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `thinkbuddy-notes-${notes.date}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="tb-dailynotes tb-neu">
      <div className="tb-dailynotes-head">
        <span className="tb-dailynotes-title">
          <NotebookPen size={16} aria-hidden="true" />
          {L(lang, "আজকের নোট", "Today's notes")}
        </span>
        <span className="tb-dailynotes-actions">
          {enabled && notes.markdown && (
            <button
              type="button"
              className="tb-dailynotes-download"
              onClick={download}
              aria-label={L(lang, "নোট ডাউনলোড করো (.md)", "Download notes (.md)")}
            >
              <Download size={15} aria-hidden="true" /> .md
            </button>
          )}
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            disabled={saving}
            className={`tb-note-toggle${enabled ? " is-on" : ""}`}
            onClick={toggle}
            aria-label={L(lang, "আজকের নোট চালু/বন্ধ", "Daily notes on/off")}
          >
            <i />
          </button>
        </span>
      </div>
      <p className="tb-dailynotes-cost">
        {personal?.markdown
          ? personal.isDemoSample
            ? L(lang, "বেস নোট ফ্রি · ব্যক্তিগত স্তর: ডেমো নমুনা (০ টোকেন)",
                    "Base note free · personal layer: demo sample (0 tokens)")
            : personal.cached
              ? L(lang, "বেস নোট ফ্রি · ব্যক্তিগত স্তর ক্যাশ থেকে (০ টোকেন)",
                      "Base note free · personal layer cached (0 tokens)")
              : L(lang,
                  `বেস নোট ফ্রি · ব্যক্তিগত স্তর ${fmtNum(lang, personal.tokensIn + personal.tokensOut)} টোকেন · ৳${personal.costBdt.toFixed(2)}`,
                  `Base note free · personal layer ${personal.tokensIn + personal.tokensOut} tokens · ৳${personal.costBdt.toFixed(2)}`)
          : L(lang, "খরচ: ০ AI টোকেন · ফ্রি", "Cost: 0 AI tokens · free")}
        {notes.isDemoSample ? L(lang, " · ডেমো নমুনা", " · demo sample") : ""}
      </p>
      {enabled && (
        <div className="tb-note-styles" role="group"
             aria-label={L(lang, "নোটের স্টাইল", "Note style")}>
          {([
            ["short", "ছোট", "Short"],
            ["bullet", "বুলেট", "Bullet"],
            ["example", "উদাহরণ", "Examples"],
            ["simple_bn", "সহজ বাংলা", "Simple Bangla"],
          ] as Array<[DailyNoteStyle, string, string]>).map(([value, bn, en]) => (
            <button key={value} type="button" disabled={saving}
                    aria-pressed={style === value}
                    className={`tb-note-style${style === value ? " is-active" : ""}`}
                    onClick={() => chooseStyle(value)}>
              {L(lang, bn, en)}
            </button>
          ))}
        </div>
      )}
      {enabled && personal?.markdown && (
        <div className="tb-note-personal">
          <p className="tb-note-personal-title">
            {L(lang, "তোমার জন্য ব্যক্তিগত স্তর", "Personal layer for you")}
          </p>
          <div className={`tb-dailynotes-body${personalOpen ? "" : " is-compact"}`}><NoteMarkdown markdown={personal.markdown} /></div>
          <button type="button" className="tb-note-expand" aria-expanded={personalOpen}
                  onClick={() => setPersonalOpen((v) => !v)}>
            {personalOpen ? L(lang, "কম দেখাও", "Show less") : L(lang, "আরো দেখাও", "Show more")}
          </button>
        </div>
      )}
      {enabled ? (
        <details className="tb-dailynotes-details" open>
          <summary>{L(lang, "নোট দেখো", "View notes")}</summary>
          <div className="tb-dailynotes-body"><NoteMarkdown markdown={notes.markdown} /></div>
        </details>
      ) : (
        <p className="tb-dailynotes-off">
          {L(lang, "নোট বন্ধ আছে। চালু করলেই আজকের নোট তৈরি হবে।",
             "Notes are off. Turn on to generate today's note.")}
        </p>
      )}
    </div>
  );
}
