"use client";
import React, { useEffect, useState } from "react";
import { Language, fmtNum } from "@/lib/i18n";

/** Shared real-data graphs for student Progress + Parent view.
 * Sources: study-loop topics (score/answered/correct, routine minutes)
 * and progress/history (daily minutes, tasks, quiz_avg). Empty = honest. */
export function useProgressData(studentId?: string) {
  const [loop, setLoop] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!studentId) { setLoaded(true); return; }
    let live = true;
    Promise.allSettled([
      fetch(`/api/proxy/students/${studentId}/study-loop`).then(r => r.ok ? r.json() : null),
      fetch(`/api/proxy/progress/history?student_id=${studentId}&days=30`).then(r => r.ok ? r.json() : []),
    ]).then(([a, b]) => {
      if (!live) return;
      if (a.status === "fulfilled") setLoop(a.value);
      if (b.status === "fulfilled" && Array.isArray(b.value)) setHistory([...b.value].reverse());
      setLoaded(true);
    });
    return () => { live = false; };
  }, [studentId]);
  return { loop, history, loaded };
}

const card: React.CSSProperties = { background: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: 16, padding: 18 };

export const ProgressCharts: React.FC<{ lang: Language; studentId?: string; accent?: string }> = ({ lang, studentId, accent = "#15803d" }) => {
  const bn = lang === "bn";
  const { loop, history, loaded } = useProgressData(studentId);
  const topics: any[] = loop?.topics || [];
  const scored = topics.filter(t => (t.answered || 0) > 0);
  const bySubject = new Map<string, { s: number; n: number; a: number; c: number }>();
  for (const t of topics) {
    const e = bySubject.get(t.subject) || { s: 0, n: 0, a: 0, c: 0 };
    e.s += Number(t.score) || 0; e.n++; e.a += t.answered || 0; e.c += t.correct || 0;
    bySubject.set(t.subject, e);
  }
  const subjects = [...bySubject.entries()].map(([name, e]) => ({ name, mastery: Math.round(e.s / Math.max(1, e.n)), answered: e.a, correct: e.c }));
  const quizDays = history.filter(h => h.quiz_avg != null);
  const routine: any[] = loop?.routine || [];
  const empty = loaded && !topics.length && !history.length;
  if (!loaded) return <div style={card}>{bn ? "গ্রাফ লোড হচ্ছে…" : "Loading graphs…"}</div>;
  if (empty) return <div style={card}>{bn ? "এখনো গ্রাফের ডেটা নেই — কুইজ/রুটিন শুরু করলে এখানে দেখা যাবে।" : "No graph data yet — it appears after quizzes/routine activity."}</div>;

  const W = 560, H = 150, P = 28;
  const line = (pts: number[], max: number) => pts.map((v, i) =>
    `${P + (pts.length < 2 ? (W - 2 * P) / 2 : i * (W - 2 * P) / (pts.length - 1))},${H - P - (Math.min(v, max) / max) * (H - 2 * P)}`).join(" ");

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <section style={card} aria-label={bn ? "কুইজ স্কোরের ধারা" : "Quiz score trend"}>
        <h3 style={{ margin: "0 0 4px", fontSize: 15 }}>{bn ? "কুইজ স্কোরের ধারা" : "Quiz score trend"}</h3>
        {quizDays.length ? (
          <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto" }} role="img">
            {[0, 50, 100].map(v => <g key={v}><line x1={P} x2={W - P} y1={H - P - v / 100 * (H - 2 * P)} y2={H - P - v / 100 * (H - 2 * P)} stroke="var(--color-border)" /><text x={2} y={H - P - v / 100 * (H - 2 * P) + 4} fontSize={10} fill="var(--color-text-muted)">{fmtNum(lang, v)}</text></g>)}
            <polyline points={line(quizDays.map(h => Number(h.quiz_avg) <= 1 ? Number(h.quiz_avg) * 100 : Number(h.quiz_avg)), 100)} fill="none" stroke={accent} strokeWidth={2.5} />
            {quizDays.map((h, i) => { const v = Number(h.quiz_avg) <= 1 ? Number(h.quiz_avg) * 100 : Number(h.quiz_avg); const [x, y] = line([v], 100).split(","); const cx = P + (quizDays.length < 2 ? (W - 2 * P) / 2 : i * (W - 2 * P) / (quizDays.length - 1)); return <circle key={i} cx={cx} cy={y} r={3.5} fill={accent}><title>{h.date}: {fmtNum(lang, Math.round(v))}%</title></circle>; })}
          </svg>
        ) : <p style={{ color: "var(--color-text-muted)", fontSize: 13 }}>{bn ? "দৈনিক কুইজ ইতিহাস এখনো নেই।" : "No daily quiz history yet."}{scored.length ? (bn ? ` এখন পর্যন্ত কুইজে ${fmtNum(lang, scored.reduce((a, t) => a + (t.correct || 0), 0))}/${fmtNum(lang, scored.reduce((a, t) => a + (t.answered || 0), 0))} সঠিক।` : ` So far ${scored.reduce((a, t) => a + (t.correct || 0), 0)}/${scored.reduce((a, t) => a + (t.answered || 0), 0)} correct in quizzes.`) : ""}</p>}
      </section>

      <section style={card} aria-label={bn ? "বিষয়ভিত্তিক দক্ষতা" : "Subject mastery"}>
        <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>{bn ? "বিষয়ভিত্তিক দক্ষতা" : "Subject mastery"}</h3>
        {subjects.length ? subjects.map(s => (
          <div key={s.name} style={{ display: "grid", gridTemplateColumns: "minmax(90px,160px) 1fr 86px", gap: 10, alignItems: "center", marginBottom: 8, fontSize: 13 }}>
            <span>{s.name}</span>
            <span style={{ height: 12, borderRadius: 6, background: "var(--color-surface-hover, #e5e7eb)", overflow: "hidden" }}><span style={{ display: "block", height: "100%", width: `${s.mastery}%`, background: accent, borderRadius: 6 }} /></span>
            <span>{fmtNum(lang, s.mastery)}%{s.answered ? ` · ${fmtNum(lang, s.correct)}/${fmtNum(lang, s.answered)}` : ""}</span>
          </div>
        )) : <p style={{ color: "var(--color-text-muted)", fontSize: 13 }}>{bn ? "রুটিন সেটআপ করলে বিষয়ভিত্তিক দক্ষতা দেখা যাবে।" : "Set up the routine to see subject mastery."}</p>}
      </section>

      <section style={card} aria-label={bn ? "পড়ার মিনিট ও রুটিন" : "Study minutes and routine"}>
        <h3 style={{ margin: "0 0 4px", fontSize: 15 }}>{bn ? "পড়ার মিনিট (দৈনিক) ও আগামী রুটিন" : "Study minutes (daily) & upcoming routine"}</h3>
        {history.length ? (
          <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto" }} role="img">
            {history.slice(-14).map((h, i, arr) => { const max = Math.max(60, ...arr.map(x => x.minutes || 0)); const bw = (W - 2 * P) / arr.length; const bh = (h.minutes || 0) / max * (H - 2 * P); return <rect key={i} x={P + i * bw + 2} y={H - P - bh} width={Math.max(4, bw - 4)} height={bh} rx={3} fill={accent} opacity={0.85}><title>{h.date}: {h.minutes} min, {h.tasks_done}/{h.tasks_total}</title></rect>; })}
          </svg>
        ) : <p style={{ color: "var(--color-text-muted)", fontSize: 13 }}>{bn ? "দৈনিক পড়ার ইতিহাস এখনো জমা হয়নি।" : "No daily study history recorded yet."}</p>}
        {routine.length > 0 && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
            {routine.slice(0, 7).map((d: any, i: number) => {
              const mins = (d.tasks || []).reduce((a: number, t: any) => a + (t.minutes || 0), 0);
              return <span key={i} style={{ fontSize: 12, border: "1px solid var(--color-border)", borderRadius: 999, padding: "4px 10px" }}>{d.date || d.day || (bn ? `দিন ${fmtNum(lang, i + 1)}` : `Day ${i + 1}`)} · {fmtNum(lang, (d.tasks || []).length)} {bn ? "কাজ" : "tasks"} · {fmtNum(lang, mins)} {bn ? "মিনিট" : "min"}</span>;
            })}
          </div>
        )}
      </section>
    </div>
  );
};
