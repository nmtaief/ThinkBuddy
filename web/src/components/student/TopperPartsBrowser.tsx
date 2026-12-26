"use client";

/**
 * Topper Parts entry inside Revision / Study Notes: chapters split
 * into one-day broad-point parts, each with a pre-made topper note
 * (0 AI tokens). The API existed with no UI entry point, so students
 * could never reach it.
 */
import React, { useCallback, useEffect, useState } from "react";
import { Layers, X, CheckCircle2 } from "lucide-react";
import { apiClient } from "@/lib/api-client";
import { MathRenderer } from "@/components/MathRenderer";
import { fmtNum, Language } from "@/lib/i18n";
import { QBANK_SUBJECTS, storedClassLevel } from "@/lib/qbank-subjects";

const CLASS_OPTIONS = [6, 7, 8, 9, 10, 11, 12, 13];
const PAGE_SIZE = 25;

export default function TopperPartsBrowser({
  lang = "bn",
  classLevel,
}: {
  lang?: Language;
  classLevel?: number;
}) {
  const bn = lang === "bn";
  const [open, setOpen] = useState(false);
  const [cls, setCls] = useState<number>(classLevel || storedClassLevel() || 9);
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<any | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [doneIds, setDoneIds] = useState<Record<string, boolean>>({});
  // Filter/search/pagination (audit 2026-12-26: 460 parts capped at
  // the first 50, Islam/ICT unreachable). Subject facets come from
  // the API response; search is debounced server-side `q`.
  const [subject, setSubject] = useState("");
  const [subjects, setSubjects] = useState<Array<{ subject: string; count: number }>>([]);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);

  useEffect(() => {
    if (classLevel) setCls(classLevel);
  }, [classLevel]);

  useEffect(() => {
    const id = setTimeout(() => { setSearch(searchInput.trim()); setPage(0); }, 350);
    return () => clearTimeout(id);
  }, [searchInput]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const raw = await apiClient.getTopperParts({
        classLevel: cls,
        subject: subject || undefined,
        search: search || undefined,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      });
      setItems(Array.isArray(raw?.items) ? raw.items : []);
      setTotal(Number(raw?.total) || 0);
      if (Array.isArray(raw?.subjects) && raw.subjects.length) {
        setSubjects(raw.subjects);
      }
    } catch (e: any) {
      setItems([]);
      setError(e?.message || (bn ? "টপার পার্ট লোড হয়নি।" : "Topper parts did not load."));
    } finally {
      setLoading(false);
    }
  }, [cls, bn, subject, search, page]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  const openPart = async (part: any) => {
    setDetailLoading(true);
    try {
      const raw = await apiClient.getTopperPart(part.part_id, bn ? "bn" : "en");
      setDetail(raw);
    } catch (e: any) {
      setError(e?.message || (bn ? "নোটটি খোলা যায়নি।" : "That note could not be opened."));
    } finally {
      setDetailLoading(false);
    }
  };

  const markStudied = async (partId: string) => {
    try {
      await apiClient.postTopperPartProgress(partId, "studied");
      setDoneIds((p) => ({ ...p, [partId]: true }));
    } catch {}
  };

  const selectClass =
    "rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 max-w-full";
  const subjectLabel = (slug: string) => {
    const known = QBANK_SUBJECTS.find((s) => s.slug === slug);
    return known ? (bn ? known.bn : known.en) : slug.replace(/_/g, " ");
  };
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rangeStart = total === 0 ? 0 : page * PAGE_SIZE + 1;
  const rangeEnd = Math.min(total, page * PAGE_SIZE + items.length);

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <Layers className="w-4 h-4 text-emerald-600" />
            {bn ? "টপার পার্টস — একদিনের পড়া" : "Topper Parts — one-day study parts"}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {bn
              ? "প্রতিটি অধ্যায় ছোট ছোট পার্টে ভাগ করা, প্রতিটির জন্য তৈরি টপার নোট।"
              : "Every chapter split into small parts, each with a ready topper note."}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="btn-primary touch-target"
          style={{ fontSize: 12, padding: "8px 16px" }}
        >
          {open ? (bn ? "বন্ধ করো" : "Close") : (bn ? "পার্টস দেখো" : "Open parts")}
        </button>
      </div>

      {open && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2 items-center">
            <select
              aria-label={bn ? "শ্রেণি" : "Class"}
              className={selectClass}
              value={cls}
              onChange={(e) => { setCls(parseInt(e.target.value, 10)); setSubject(""); setPage(0); }}
            >
              {CLASS_OPTIONS.map((c) => (
                <option key={c} value={c}>
                  {c === 13 ? (bn ? "ভর্তি (Admission)" : "Admission") : bn ? `${fmtNum(lang, c)}ম শ্রেণি` : `Class ${c}`}
                </option>
              ))}
            </select>
            <select
              aria-label={bn ? "বিষয়" : "Subject"}
              className={selectClass}
              value={subject}
              onChange={(e) => { setSubject(e.target.value); setPage(0); }}
            >
              <option value="">{bn ? "সব বিষয়" : "All subjects"}</option>
              {subjects.map((s) => (
                <option key={s.subject} value={s.subject}>
                  {subjectLabel(s.subject)} ({fmtNum(lang, s.count)})
                </option>
              ))}
            </select>
            <input
              type="search"
              aria-label={bn ? "পার্ট খোঁজো" : "Search parts"}
              placeholder={bn ? "অধ্যায় / টপিক খোঁজো…" : "Search chapter / topic…"}
              className={selectClass}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
            <span className="text-[11px] font-bold px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
              {bn ? `${fmtNum(lang, total)}টি পার্ট` : `${total.toLocaleString()} parts`}
            </span>
          </div>
          {loading && <p className="text-xs text-slate-500">{bn ? "লোড হচ্ছে…" : "Loading…"}</p>}
          {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
          {!loading && !error && items.length === 0 && (
            <p className="text-xs text-slate-500">
              {subject || search
                ? (bn ? "এই ফিল্টারে কোনো পার্ট মেলেনি।" : "No parts match this filter.")
                : (bn ? "এই শ্রেণির জন্য এখনো পার্ট নেই।" : "No parts for this class yet.")}
            </p>
          )}
          <div className="space-y-2">
            {items.map((p: any) => (
              <button
                key={p.part_id}
                type="button"
                onClick={() => openPart(p)}
                className="w-full text-left rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3 hover:border-emerald-400 transition-colors"
              >
                <span className="flex items-center justify-between gap-3">
                  <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                    {p.title || `${p.chapter} — Part ${p.part_index}`}
                  </span>
                  {(doneIds[p.part_id] || p.progress?.status === "done") && (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  )}
                </span>
                <span className="block text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {p.book_name || subjectLabel(String(p.subject || ""))}
                  {p.minutes ? ` · ${fmtNum(lang, p.minutes)} ${bn ? "মিনিট" : "min"}` : ""}
                  {Array.isArray(p.broad_points) && p.broad_points.length
                    ? ` · ${p.broad_points.filter(Boolean).join(", ")}`
                    : ""}
                </span>
              </button>
            ))}
          </div>
          {total > PAGE_SIZE && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {bn
                  ? `${fmtNum(lang, rangeStart)}–${fmtNum(lang, rangeEnd)} / ${fmtNum(lang, total)}`
                  : `${rangeStart}–${rangeEnd} of ${total}`}
              </span>
              <span className="flex items-center gap-2">
                <button
                  type="button"
                  className="btn-secondary touch-target"
                  style={{ fontSize: 12, padding: "6px 12px" }}
                  disabled={loading || page <= 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                >
                  {bn ? "আগের" : "Previous"}
                </button>
                <span className="text-[11px] font-bold">
                  {fmtNum(lang, page + 1)}/{fmtNum(lang, pageCount)}
                </span>
                <button
                  type="button"
                  className="btn-secondary touch-target"
                  style={{ fontSize: 12, padding: "6px 12px" }}
                  disabled={loading || page + 1 >= pageCount}
                  onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                >
                  {bn ? "পরের" : "Next"}
                </button>
              </span>
            </div>
          )}
        </div>
      )}

      {(detail || detailLoading) && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={detail?.title || "Topper part"}
          style={{
            position: "fixed", inset: 0, zIndex: 10001,
            backgroundColor: "rgba(0,0,0,0.45)",
            display: "flex", alignItems: "flex-end", justifyContent: "center",
          }}
          onClick={() => setDetail(null)}
        >
          <div
            className="tb-topper-sheet bg-white dark:bg-slate-900"
            style={{
              width: "100%", maxWidth: 760, maxHeight: "88vh", overflowY: "auto",
              borderRadius: "20px 20px 0 0", padding: 20,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                {detail?.title || (bn ? "লোড হচ্ছে…" : "Loading…")}
              </h3>
              <button
                type="button"
                aria-label={bn ? "বন্ধ করো" : "Close"}
                onClick={() => setDetail(null)}
                className="touch-target"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {detail?.markdown ? (
              <div className="mt-3 text-sm leading-relaxed">
                <MathRenderer content={String(detail.markdown)} />
              </div>
            ) : (
              <p className="text-xs text-slate-500 mt-3">{bn ? "লোড হচ্ছে…" : "Loading…"}</p>
            )}
            {detail?.part_id && (
              <button
                type="button"
                onClick={() => markStudied(detail.part_id)}
                className="btn-primary touch-target mt-4"
                style={{ fontSize: 12, padding: "8px 16px" }}
              >
                {doneIds[detail.part_id]
                  ? (bn ? "পড়া হয়েছে ✓" : "Studied ✓")
                  : (bn ? "পড়া শেষ — রিভিশনে রাখো" : "Mark studied — schedule revision")}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
