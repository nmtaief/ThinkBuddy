"use client";
import React, { useEffect, useState } from "react";
import { Language, fmtNum } from "@/lib/i18n";

/** Shared measured-only graphs for student Progress + Parent view.
 * Mastery % = correct/answered from real quiz/revision attempts ONLY.
 * Seeded setup scores (30/45/70 guesses used for routine priority)
 * are NEVER shown as mastery. No attempts = "Not enough data". */
export function useProgressData(studentId?: string) {
  const [loop, setLoop] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  useEffect(() => {
    if (!studentId) { setLoaded(true); return; }
    let live = true;
    setLoaded(false); setError(false);
    // Hard timeout: a hung proxy/backend must surface an error + retry,
    // never an indefinite Loading… (audit P0, /parent).
    const timed = (url: string) => fetch(url, { credentials: "same-origin", signal: AbortSignal.timeout(20000) });
    Promise.allSettled([
      timed(`/api/proxy/students/${studentId}/study-loop`).then(r => r.ok ? r.json() : Promise.reject(new Error(String(r.status)))),
      timed(`/api/proxy/progress/history?student_id=${studentId}&days=30`).then(r => r.ok ? r.json() : []),
    ]).then(([a, b]) => {
      if (!live) return;
      if (a.status === "fulfilled") setLoop(a.value); else setError(true);
      if (b.status === "fulfilled" && Array.isArray(b.value)) setHistory([...b.value].reverse());
      setLoaded(true);
    });
    return () => { live = false; };
  }, [studentId, retryTick]);
  return { loop, history, loaded, error, retry: () => setRetryTick(t => t + 1) };
}

const card: React.CSSProperties = { background: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: 18, padding: 22 };
const pct = (c: number, a: number) => a > 0 ? Math.round(100 * c / a) : null;

export const ProgressCharts: React.FC<{ lang: Language; studentId?: string; accent?: string }> = ({ lang, studentId, accent = "#15803d" }) => {
  const bn = lang === "bn";
  const { loop, history, loaded, error, retry } = useProgressData(studentId);
  const [openSubject, setOpenSubject] = useState<string | null>(null);
  const topics: any[] = loop?.topics || [];
  const measuredTopics = topics.filter(t => (t.answered || 0) > 0);
  const bySubject = new Map<string, { a: number; c: number; chapters: any[] }>();
  for (const t of topics) {
    const e = bySubject.get(t.subject) || { a: 0, c: 0, chapters: [] };
    e.a += t.answered || 0; e.c += t.correct || 0; e.chapters.push(t);
    bySubject.set(t.subject, e);
  }
  const subjects = [...bySubject.entries()].map(([name, e]) => ({
    name, mastery: pct(e.c, e.a), answered: e.a, correct: e.c,
    chapters: e.chapters.map(t => ({ title: t.title, mastery: pct(t.correct || 0, t.answered || 0), answered: t.answered || 0, correct: t.correct || 0 }))
      .sort((x, y) => (y.answered - x.answered) || String(x.title).localeCompare(String(y.title))),
  })).sort((x, y) => y.answered - x.answered);
  const quizDays = history.filter(h => h.quiz_avg != null);
  const routine: any[] = loop?.routine || [];
  if (!loaded) return (
    <div className="tb-skeleton-home" role="status" aria-busy="true" aria-label={bn ? "লোড হচ্ছে" : "Loading"}>
      <div className="tb-skeleton-box"><div className="tb-skeleton-line w40" /><div className="tb-skeleton-line tall w80" /><div className="tb-skeleton-line w60" /></div>
      <div className="tb-skeleton-box"><div className="tb-skeleton-line w40" /><div className="tb-skeleton-line" /><div className="tb-skeleton-line w80" /></div>
    </div>);
  if (error && !topics.length) return (
    <div style={card} role="alert">
      <p style={{ margin: "0 0 10px" }}>{bn ? "অগ্রগতি লোড করা যায়নি। সংযোগ পরীক্ষা করে আবার চেষ্টা করো।" : "Progress could not be loaded. Check the connection and try again."}</p>
      <button type="button" className="btn-secondary touch-target" onClick={retry}>{bn ? "আবার চেষ্টা করো" : "Retry"}</button>
    </div>);
  if (!topics.length && !history.length) return <div style={card}>{bn ? "এখনো কোনো মাপা ডেটা নেই — কুইজ দিলে এখানে আসল অগ্রগতি দেখা যাবে।" : "No measured data yet — real progress appears here after quizzes."}</div>;

  const W = 720, H = 230, P = 36;
  const line = (pts: number[], max: number) => pts.map((v, i) =>
    `${P + (pts.length < 2 ? (W - 2 * P) / 2 : i * (W - 2 * P) / (pts.length - 1))},${H - P - (Math.min(v, max) / max) * (H - 2 * P)}`).join(" ");
  const noData = bn ? "যথেষ্ট ডেটা নেই" : "Not enough data";

  return (
    <div style={{ display: "grid", gap: 18 }}>
      <section style={card} aria-label={bn ? "বিষয়ভিত্তিক দক্ষতা" : "Subject mastery"}>
        <h3 style={{ margin: "0 0 4px", fontSize: 18 }}>{bn ? "বিষয়ভিত্তিক দক্ষতা" : "Subject mastery"}</h3>
        <p style={{ margin: "0 0 14px", fontSize: 13, color: "var(--color-text-muted)" }}>
          {bn ? "শুধু আসল কুইজ/রিভিশনের উত্তর থেকে মাপা। বিষয়ে ট্যাপ করলে অধ্যায়ভিত্তিক দেখাবে।" : "Measured only from real quiz/revision answers. Tap a subject for chapter-by-chapter breakdown."}
        </p>
        {subjects.length ? subjects.map(s => (
          <div key={s.name} style={{ marginBottom: 14 }}>
            <button type="button" className="tb-mastery-row" onClick={() => setOpenSubject(openSubject === s.name ? null : s.name)} aria-expanded={openSubject === s.name}
              style={{ width: "100%", display: "grid", gridTemplateColumns: "minmax(110px,200px) 1fr 130px", gap: 14, alignItems: "center", fontSize: 15, background: "none", border: "none", cursor: "pointer", color: "inherit", textAlign: "left", padding: "6px 0", minHeight: 44 }}>
              <span className="tb-mastery-name" style={{ fontWeight: 700 }}>{s.name} {openSubject === s.name ? "▾" : "▸"}</span>
              <span className="tb-mastery-bar" style={{ height: 20, borderRadius: 10, background: "var(--color-surface-hover, #e5e7eb)", overflow: "hidden" }}>
                {s.mastery != null && <span style={{ display: "block", height: "100%", width: `${s.mastery}%`, background: accent, borderRadius: 10 }} />}
              </span>
              <span>{s.mastery != null ? `${fmtNum(lang, s.mastery)}% · ${fmtNum(lang, s.correct)}/${fmtNum(lang, s.answered)}` : noData}</span>
            </button>
            {openSubject === s.name && (
              <div style={{ margin: "6px 0 4px 12px", padding: "12px 14px", borderLeft: `3px solid ${accent}`, display: "grid", gap: 10 }}>
                {s.chapters.map((ch, i) => (
                  <div key={i} className="tb-mastery-chrow" style={{ display: "grid", gridTemplateColumns: "minmax(120px,1fr) minmax(90px,220px) 120px", gap: 12, alignItems: "center", fontSize: 14 }}>
                    <span>{ch.title}</span>
                    <span style={{ height: 14, borderRadius: 7, background: "var(--color-surface-hover, #e5e7eb)", overflow: "hidden" }}>
                      {ch.mastery != null && <span style={{ display: "block", height: "100%", width: `${ch.mastery}%`, background: accent, borderRadius: 7 }} />}
                    </span>
                    <span>{ch.mastery != null ? `${fmtNum(lang, ch.mastery)}% · ${fmtNum(lang, ch.correct)}/${fmtNum(lang, ch.answered)}` : noData}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )) : <p style={{ color: "var(--color-text-muted)", fontSize: 14 }}>{noData}</p>}
        {!measuredTopics.length && <p style={{ fontSize: 13, color: "var(--color-text-muted)" }}>{bn ? "০টি অধ্যায় মাপা হয়েছে — প্রথম কুইজের পর % আসবে।" : "0 chapters measured — percentages appear after the first quiz."}</p>}
      </section>

      <section style={card} aria-label={bn ? "কুইজ স্কোরের ধারা" : "Quiz score trend"}>
        <h3 style={{ margin: "0 0 8px", fontSize: 18 }}>{bn ? "কুইজ স্কোরের ধারা" : "Quiz score trend"}</h3>
        {quizDays.length ? (
          <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto" }} role="img">
            {[0, 50, 100].map(v => <g key={v}><line x1={P} x2={W - P} y1={H - P - v / 100 * (H - 2 * P)} y2={H - P - v / 100 * (H - 2 * P)} stroke="var(--color-border)" /><text x={2} y={H - P - v / 100 * (H - 2 * P) + 4} fontSize={12} fill="var(--color-text-muted)">{fmtNum(lang, v)}</text></g>)}
            <polyline points={line(quizDays.map(h => Number(h.quiz_avg) <= 1 ? Number(h.quiz_avg) * 100 : Number(h.quiz_avg)), 100)} fill="none" stroke={accent} strokeWidth={3} />
            {quizDays.map((h, i) => { const v = Number(h.quiz_avg) <= 1 ? Number(h.quiz_avg) * 100 : Number(h.quiz_avg); const cy = H - P - v / 100 * (H - 2 * P); const cx = P + (quizDays.length < 2 ? (W - 2 * P) / 2 : i * (W - 2 * P) / (quizDays.length - 1)); return <circle key={i} cx={cx} cy={cy} r={4.5} fill={accent}><title>{h.date}: {fmtNum(lang, Math.round(v))}%</title></circle>; })}
          </svg>
        ) : <p style={{ color: "var(--color-text-muted)", fontSize: 14 }}>{noData}{measuredTopics.length ? (bn ? ` — এখন পর্যন্ত কুইজে ${fmtNum(lang, measuredTopics.reduce((a, t) => a + (t.correct || 0), 0))}/${fmtNum(lang, measuredTopics.reduce((a, t) => a + (t.answered || 0), 0))} সঠিক।` : ` — so far ${measuredTopics.reduce((a, t) => a + (t.correct || 0), 0)}/${measuredTopics.reduce((a, t) => a + (t.answered || 0), 0)} correct in quizzes.`) : ""}</p>}
      </section>

      <section style={card} aria-label={bn ? "আগামী ৭ দিনের পড়ার পরিকল্পনা" : "Next 7 days study plan"}>
        <h3 style={{ margin: "0 0 4px", fontSize: 18 }}>{bn ? "আগামী ৭ দিনের পড়ার পরিকল্পনা" : "Next 7 days study plan"}</h3>
        <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--color-text-muted)" }}>{bn ? "প্রতিদিন কয়টি কাজ ও কত মিনিট পড়া রুটিনে রাখা আছে।" : "How many study tasks and minutes your routine has planned each day."}</p>
        {history.some(h => (h.minutes || 0) > 0) && (
          <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", marginBottom: 12 }} role="img" aria-label={bn ? "দৈনিক পড়ার মিনিট" : "Daily study minutes"}>
            {history.slice(-14).map((h, i, arr) => { const max = Math.max(60, ...arr.map(x => x.minutes || 0)); const bw = (W - 2 * P) / arr.length; const bh = (h.minutes || 0) / max * (H - 2 * P); return <rect key={i} x={P + i * bw + 2} y={H - P - bh} width={Math.max(5, bw - 4)} height={bh} rx={3} fill={accent} opacity={0.85}><title>{h.date}: {h.minutes} min, {h.tasks_done}/{h.tasks_total}</title></rect>; })}
          </svg>
        )}
        {routine.length ? (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: 10 }}>
            {routine.slice(0, 7).map((d: any, i: number) => {
              const mins = (d.tasks || []).reduce((a: number, t: any) => a + (t.minutes || 0), 0);
              const subs = [...new Set((d.tasks || []).map((t: any) => t.subject).filter(Boolean))].slice(0, 3).join(", ");
              return (
                <div key={i} style={{ border: "1px solid var(--color-border)", borderRadius: 14, padding: "12px 14px" }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{d.date || d.day || (bn ? `দিন ${fmtNum(lang, i + 1)}` : `Day ${i + 1}`)}</div>
                  <div style={{ fontSize: 20, fontWeight: 800, margin: "4px 0" }}>{fmtNum(lang, mins)} {bn ? "মিনিট" : "min"}</div>
                  <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>{fmtNum(lang, (d.tasks || []).length)} {bn ? "টি কাজ" : "tasks"}{subs ? ` · ${subs}` : ""}</div>
                </div>
              );
            })}
          </div>
        ) : <p style={{ color: "var(--color-text-muted)", fontSize: 14 }}>{bn ? "রুটিন তৈরি হলে আগামী দিনের পরিকল্পনা এখানে দেখা যাবে।" : "Your upcoming plan appears here once the routine is set up."}</p>}
      </section>
    </div>
  );
};
