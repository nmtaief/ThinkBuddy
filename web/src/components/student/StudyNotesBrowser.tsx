"use client";

/**
 * Study Notes browser, inside the Revision page after Quick Revision.
 * Real extractive textbook notes from the backend (summaries list +
 * markdown detail); nothing is bundled in the frontend and an empty or
 * failed response is shown honestly instead of fake notes. DeepSeek
 * polish is on-demand per note and cached/free after the first polish.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, Search, Sparkles, X } from "lucide-react";
import { apiClient } from "@/lib/api-client";
import { MathRenderer } from "@/components/MathRenderer";
import { fmtNum, Language } from "@/lib/i18n";
import { storedClassLevel } from "@/lib/qbank-subjects";
import {
  normalizeStudyNoteDetail,
  normalizeStudyNoteSummaries,
  normalizeStudyNotesMeta,
  sourcePagesLabel,
  subjectLabel,
  PolishResult,
  StudyNoteDetail,
  StudyNoteSummary,
  StudyNotesMeta,
} from "@/lib/study-notes";

const PAGE_SIZE = 20;
const CLASS_OPTIONS = [6, 7, 8, 9, 10, 11, 12, 13];

export default function StudyNotesBrowser({
  lang = "bn",
  classLevel,
}: {
  lang?: Language;
  classLevel?: number;
}) {
  const bn = lang === "bn";
  const [cls, setCls] = useState<number>(classLevel || 9);
  const [meta, setMeta] = useState<StudyNotesMeta | null>(null);
  const [subject, setSubject] = useState("");
  const [chapter, setChapter] = useState("");
  const [part, setPart] = useState("");
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [items, setItems] = useState<StudyNoteSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<StudyNoteDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [polish, setPolish] = useState<PolishResult | null>(null);
  const [polishing, setPolishing] = useState(false);
  const [polishError, setPolishError] = useState<string | null>(null);
  const classTouched = useRef(Boolean(classLevel));

  // Default to the student's own class (prop, then stored, then meta).
  useEffect(() => {
    if (classLevel) {
      setCls(classLevel);
      classTouched.current = true;
      return;
    }
    const stored = storedClassLevel();
    if (stored) {
      setCls(stored);
      classTouched.current = true;
    }
  }, [classLevel]);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .getStudyNotesMeta(cls)
      .then((raw) => {
        if (cancelled) return;
        const next = normalizeStudyNotesMeta(raw);
        setMeta(next);
        if (!classTouched.current && next?.default_class) {
          classTouched.current = true;
          setCls(next.default_class);
        }
      })
      .catch(() => {
        if (!cancelled) setMeta(null);
      });
    return () => {
      cancelled = true;
    };
  }, [cls]);

  const load = useCallback(
    async (offset: number, append: boolean) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const raw = await apiClient.getStudyNotes({
          classLevel: cls,
          subject: subject || undefined,
          chapter: chapter || undefined,
          part: part || undefined,
          q: appliedQuery || undefined,
          limit: PAGE_SIZE,
          offset,
        });
        const rows = normalizeStudyNoteSummaries(raw);
        setTotal(Number(raw?.total) || rows.length);
        setItems((prev) => (append ? [...prev, ...rows] : rows));
      } catch (e: any) {
        if (!append) setItems([]);
        setError(
          e?.message ||
            (bn ? "নোট লোড হয়নি। আবার চেষ্টা করো।" : "Notes did not load. Please retry."),
        );
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [cls, subject, chapter, part, appliedQuery, bn],
  );

  useEffect(() => {
    load(0, false);
  }, [load]);

  const subjects = Object.keys(meta?.structure || {}).sort();
  const chapters = subject ? meta?.structure[subject] || [] : [];
  const parts = chapter
    ? chapters.find((c) => c.chapter === chapter)?.parts || []
    : [];

  const openDetail = async (summary: StudyNoteSummary) => {
    setDetailLoading(true);
    setPolish(null);
    setPolishError(null);
    try {
      const raw = await apiClient.getStudyNote(summary.id);
      setDetail(normalizeStudyNoteDetail(raw));
    } catch (e: any) {
      setError(
        e?.message ||
          (bn ? "নোটটি খোলা যায়নি।" : "That note could not be opened."),
      );
    } finally {
      setDetailLoading(false);
    }
  };

  const runPolish = async () => {
    if (!detail || polishing) return;
    setPolishing(true);
    setPolishError(null);
    try {
      const raw = await apiClient.polishStudyNote(detail.id, bn ? "bn" : "en");
      setPolish(raw as PolishResult);
      if (raw && raw.polished === false) {
        setPolishError(
          raw.fallback_reason === "daily_limit_reached"
            ? bn
              ? "আজকের ৫টি ফ্রি পলিশ শেষ। আগের পলিশ করা নোটগুলো ক্যাশ থেকে ফ্রি পাবে।"
              : "Today's 5 free polishes are used up. Already-polished notes stay free from cache."
            : raw.fallback_reason === "demo_cached_only"
              ? bn
                ? "ডেমোতে শুধু আগে পলিশ করা (ক্যাশ) নোট দেখা যায়। মূল নোটটাই দেখানো হচ্ছে।"
                : "Demo shows cached polishes only. Showing the original note."
              : bn
                ? "পলিশ করা যায়নি, মূল নোটটাই দেখানো হচ্ছে।"
                : "Polish unavailable; showing the original note.",
        );
      }
    } catch (e: any) {
      setPolishError(
        e?.message ||
          (bn ? "পলিশ করা যায়নি, মূল নোটটাই দেখানো হচ্ছে।" : "Polish failed; showing the original note."),
      );
    } finally {
      setPolishing(false);
    }
  };

  const selectClass =
    "rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 max-w-full";

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-emerald-600" />
            {bn ? "পড়ার নোট" : "Study Notes"}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {meta
              ? bn
                ? `পাঠ্যবই থেকে তৈরি ${fmtNum(lang, meta.total)}টি আসল নোট (শ্রেণি ৬–১০)। পাতলা অংশে সতর্কতা দেওয়া আছে।`
                : `${meta.total.toLocaleString()} real notes from the textbooks (Classes 6–10). Thin sections are flagged honestly.`
              : bn
                ? "পাঠ্যবই থেকে তৈরি আসল নোট।"
                : "Real notes built from the textbooks."}
            {cls >= 9
              ? bn
                ? " শ্রেণি ৯–১০ একই বই ব্যবহার করে।"
                : " Classes 9–10 share the same books."
              : ""}
          </p>
        </div>
        <span className="text-[11px] font-bold px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
          {bn ? `${fmtNum(lang, total)}টি নোট` : `${total.toLocaleString()} notes`}
        </span>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <select
          aria-label={bn ? "শ্রেণি" : "Class"}
          className={selectClass}
          value={cls}
          onChange={(e) => {
            classTouched.current = true;
            setCls(Number(e.target.value));
            setSubject("");
            setChapter("");
            setPart("");
            setDetail(null);
          }}
        >
          {CLASS_OPTIONS.map((c) => (
            <option key={c} value={c}>
              {c === 13 ? (bn ? "ভর্তি (Admission)" : "Admission") : bn ? `শ্রেণি ${fmtNum(lang, c)}` : `Class ${c}`}
              {c === 9 ? " (9–10)" : c === 10 ? (bn ? " (৯–১০ বই)" : " (9–10 books)") : ""}
            </option>
          ))}
        </select>
        <select
          aria-label={bn ? "বিষয়" : "Subject"}
          className={selectClass}
          value={subject}
          onChange={(e) => {
            setSubject(e.target.value);
            setChapter("");
            setPart("");
          }}
        >
          <option value="">{bn ? "সব বিষয়" : "All subjects"}</option>
          {subjects.map((s) => (
            <option key={s} value={s}>
              {subjectLabel(s, bn ? "bn" : "en")}
            </option>
          ))}
        </select>
        <select
          aria-label={bn ? "অধ্যায়" : "Chapter"}
          className={selectClass}
          value={chapter}
          disabled={!subject}
          onChange={(e) => {
            setChapter(e.target.value);
            setPart("");
          }}
        >
          <option value="">{bn ? "সব অধ্যায়" : "All chapters"}</option>
          {chapters.map((c) => (
            <option key={`${c.chapter_number}-${c.chapter}`} value={c.chapter}>
              {c.chapter_number ? `${c.chapter_number}. ` : ""}
              {c.chapter} ({c.count})
            </option>
          ))}
        </select>
        <select
          aria-label={bn ? "অংশ" : "Part"}
          className={selectClass}
          value={part}
          disabled={!chapter}
          onChange={(e) => setPart(e.target.value)}
        >
          <option value="">{bn ? "সব অংশ" : "All parts"}</option>
          {parts.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <form
          className="flex gap-2 flex-1 min-w-[180px]"
          onSubmit={(e) => {
            e.preventDefault();
            setAppliedQuery(query.trim());
          }}
        >
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={bn ? "নোট খুঁজো…" : "Search notes…"}
            className="flex-1 min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-800 dark:text-slate-100"
          />
          <button
            type="submit"
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white dark:bg-white dark:text-slate-900 text-xs font-bold cursor-pointer"
          >
            <Search className="w-3.5 h-3.5" />
            {bn ? "খুঁজো" : "Search"}
          </button>
        </form>
      </div>

      {error && (
        <div className="text-xs font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl px-3 py-2.5 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => load(0, false)}
            className="underline cursor-pointer shrink-0"
          >
            {bn ? "আবার চেষ্টা" : "Retry"}
          </button>
        </div>
      )}

      {/* Detail */}
      {detail && (
        <article className="border border-emerald-200 dark:border-emerald-900 rounded-2xl p-4 space-y-3 bg-emerald-50/40 dark:bg-emerald-950/20">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                {detail.title}
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {subjectLabel(detail.subject, bn ? "bn" : "en")} · {detail.chapter} ·{" "}
                {detail.part}
                {detail.source_pages.length
                  ? ` · ${sourcePagesLabel(detail.source_pages, bn ? "bn" : "en")}`
                  : ""}
              </p>
            </div>
            <button
              type="button"
              aria-label={bn ? "বন্ধ করো" : "Close note"}
              onClick={() => setDetail(null)}
              className="p-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {detail.thin && (
            <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900 rounded-lg px-3 py-2">
              {bn
                ? "এই অংশের পাঠ্যবইয়ের লেখা কম, তাই নোটটি পাতলা। মূল বইয়ের পৃষ্ঠাটা সরাসরি পড়ে নাও।"
                : "Thin source section: the textbook text for this part is short, so read the source pages directly too."}
            </p>
          )}
          <div className="text-sm leading-relaxed text-slate-800 dark:text-slate-100 [&_h1]:text-base [&_h1]:font-extrabold [&_h2]:text-sm [&_h2]:font-bold [&_h2]:mt-4 [&_ul]:list-disc [&_ul]:pl-5 [&_li]:my-1">
            <MathRenderer content={polish?.polished ? polish.markdown : detail.markdown} />
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={polishing}
              onClick={runPolish}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {polishing
                ? bn
                  ? "পলিশ হচ্ছে…"
                  : "Polishing…"
                : polish?.polished
                  ? polish.cached
                    ? bn
                      ? "পলিশ করা (ক্যাশ — ফ্রি)"
                      : "Polished (cached — free)"
                    : bn
                      ? "পলিশ করা হয়েছে — এরপর ক্যাশ থেকে ফ্রি"
                      : "Polished — free from cache next time"
                  : bn
                    ? "DeepSeek দিয়ে পলিশ করো"
                    : "Polish with DeepSeek"}
            </button>
            {polish?.polished && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {polish.cached
                  ? bn
                    ? "ক্যাশ থেকে এসেছে, কোনো খরচ হয়নি।"
                    : "Served from cache at no cost."
                  : bn
                    ? `আজ বাকি ফ্রি পলিশ: ${fmtNum(lang, polish.quota?.remaining ?? 0)}`
                    : `Free polishes left today: ${polish.quota?.remaining ?? 0}`}
              </span>
            )}
          </div>
          {polishError && (
            <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-200">
              {polishError}
            </p>
          )}
        </article>
      )}
      {detailLoading && (
        <p className="text-xs text-slate-500">{bn ? "নোট খুলছে…" : "Opening note…"}</p>
      )}

      {/* List */}
      {loading ? (
        <p className="text-xs text-slate-500 py-4">
          {bn ? "নোট লোড হচ্ছে…" : "Loading notes…"}
        </p>
      ) : items.length === 0 && !error ? (
        <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
          {bn
            ? "এই ফিল্টারে কোনো নোট নেই। ফিল্টার বদলে আবার দেখো — ভুয়া নোট দেখানো হয় না।"
            : "No study notes match these filters. Try clearing a filter — we never show fake notes."}
        </p>
      ) : (
        <ul className="grid sm:grid-cols-2 gap-2.5">
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => openDetail(item)}
                className="w-full text-left p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 hover:border-emerald-300 dark:hover:border-emerald-800 transition-all cursor-pointer space-y-1.5"
              >
                <span className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950 px-2 py-0.5 rounded-full">
                    {subjectLabel(item.subject, bn ? "bn" : "en")}
                  </span>
                  {item.thin && (
                    <span className="text-[10px] font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950 px-2 py-0.5 rounded-full">
                      {bn ? "পাতলা অংশ" : "Thin section"}
                    </span>
                  )}
                  {item.source_pages.length > 0 && (
                    <span className="text-[11px] text-slate-400">
                      {sourcePagesLabel(item.source_pages, bn ? "bn" : "en")}
                    </span>
                  )}
                </span>
                <span className="block text-[13px] font-bold text-slate-900 dark:text-white leading-snug">
                  {item.title}
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  {item.chapter} · {item.part}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {items.length < total && !loading && (
        <button
          type="button"
          disabled={loadingMore}
          onClick={() => load(items.length, true)}
          className="w-full py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60"
        >
          {loadingMore
            ? bn
              ? "লোড হচ্ছে…"
              : "Loading…"
            : bn
              ? `আরও নোট দেখাও (${fmtNum(lang, items.length)}/${fmtNum(lang, total)})`
              : `Load more notes (${items.length}/${total.toLocaleString()})`}
        </button>
      )}
    </section>
  );
}
