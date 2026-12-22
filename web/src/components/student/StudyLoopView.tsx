"use client";
import React, { useCallback, useEffect, useState } from "react";

/** Study Loop v1: set up -> study -> measure -> score -> rebuild routine.
 * Scores/routine come from fixed backend formulas; AI only teaches in Buddy. */
type Task = { topic_id: string; subject: string; title: string; kind: string;
  minutes: number; score: number; status: string; reason: string };
type Topic = { id: string; subject: string; title: string; mark: string;
  score: number; answered: number; correct: number; status: string;
  revision_due?: string | null };
type Payload = { setup: any; topics: Topic[];
  routine: { date: string; planned_minutes: number; exam_fortnight: boolean; tasks: Task[] }[] };

const DEFAULT_TOPICS = [
  "Math | Trigonometry | shaky",
  "Math | Sets | done",
  "Science | Cell | not_started",
  "English | Grammar | shaky",
].join("\n");

export const StudyLoopView: React.FC<{ studentId: string }> = ({ studentId }) => {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [classLevel, setClassLevel] = useState(9);
  const [examDate, setExamDate] = useState("");
  const [dailyHours, setDailyHours] = useState(2);
  const [focus, setFocus] = useState("Math");
  const [topicsText, setTopicsText] = useState(DEFAULT_TOPICS);
  const base = `/api/proxy/students/${studentId}/study-loop`;

  const call = useCallback(async (path: string, method: string, body?: any) => {
    const res = await fetch(path, { method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error?.message || "Study loop request failed");
    setData(json); setError("");
    return json;
  }, []);

  useEffect(() => { call(base, "GET").catch(() => {}); }, [base, call]);

  const setup = async () => {
    const topics = topicsText.split("\n").map((l) => l.trim()).filter(Boolean)
      .map((line, i) => {
        const [subject, title, mark] = line.split("|").map((s) => s.trim());
        return { id: `${subject}-${title}-${i}`.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
          subject: subject || "General", title: title || subject || "Topic",
          mark: ["not_started", "done", "shaky"].includes(mark) ? mark : "not_started",
          exam_importance: 1.0 };
      });
    try {
      await call(`${base}/setup`, "PUT", {
        class_level: classLevel, exam_date: examDate, daily_hours: dailyHours,
        focus_subjects: focus.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 2),
        topics });
    } catch (e: any) { setError(e.message); }
  };

  const studied = (topic_id: string) =>
    call(`${base}/studied`, "POST", { topic_id }).catch((e) => setError(e.message));

  // Quick 5-question check/quiz entry: correct count out of 5 (full quiz
  // runner can post per-question difficulty/time/hints to the same endpoint).
  const check = (topic_id: string, correct: number) =>
    call(`${base}/attempts`, "POST", { topic_id, kind: "check",
      questions: Array.from({ length: 5 }, (_, i) => ({ correct: i < correct })) })
      .catch((e) => setError(e.message));

  const today = data?.routine?.[0];
  return (
    <section className="rounded-2xl border p-4 space-y-4">
      <div>
        <h2 className="font-bold text-lg">Study Loop</h2>
        <p className="text-sm opacity-80">
          Set up → study → measure → score each topic → rebuild routine.
          Score = 70% old + 30% latest attempt. Under 5 questions: not enough data.
        </p>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-sm">
        <label>Class<input type="number" min={1} max={12} value={classLevel}
          onChange={(e) => setClassLevel(+e.target.value)} className="w-full border rounded p-2" /></label>
        <label>Exam date<input type="date" value={examDate}
          onChange={(e) => setExamDate(e.target.value)} className="w-full border rounded p-2" /></label>
        <label>Daily hours<input type="number" step={0.5} min={0.5} max={12} value={dailyHours}
          onChange={(e) => setDailyHours(+e.target.value)} className="w-full border rounded p-2" /></label>
        <label>Focus (max 2)<input value={focus} onChange={(e) => setFocus(e.target.value)}
          className="w-full border rounded p-2" placeholder="Math, English" /></label>
      </div>
      <label className="block text-sm">Syllabus — one per line: Subject | Chapter | not_started / done / shaky
        <textarea value={topicsText} onChange={(e) => setTopicsText(e.target.value)}
          rows={5} className="w-full border rounded p-2 mt-1" /></label>
      <button onClick={setup} disabled={!examDate}
        className="rounded-full bg-emerald-600 text-white px-4 py-2 disabled:opacity-40">
        Save setup &amp; build routine</button>

      {today && (
        <div>
          <h3 className="font-semibold">Today · {today.planned_minutes} min
            {today.exam_fortnight ? " · exam fortnight: revision + mock focus" : ""}</h3>
          <ul className="space-y-2 mt-2">
            {today.tasks.map((t, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2 border rounded p-2 text-sm">
                <span className="font-medium capitalize">{t.kind}</span>
                <span>{t.minutes} min</span><span>{t.reason}</span>
                <span className="opacity-70">score {Math.round(t.score)} · {t.status.replace(/_/g, " ")}</span>
                <button className="underline" onClick={() => studied(t.topic_id)}>Studied ✓</button>
              </li>))}
          </ul>
        </div>
      )}
      {data && (
        <div>
          <h3 className="font-semibold">Topic scores</h3>
          <ul className="space-y-1 mt-2 text-sm">
            {data.topics.map((t) => (
              <li key={t.id} className="flex flex-wrap gap-2 items-center">
                <span>{t.subject} · {t.title}</span>
                <b>{t.status === "not_enough_data" ? "not enough data" : Math.round(t.score)}</b>
                <span className="opacity-70">{t.correct}/{t.answered} correct
                  {t.revision_due ? ` · revise ${t.revision_due}` : ""}</span>
                <span>5Q check:</span>
                {[0, 1, 2, 3, 4, 5].map((n) => (
                  <button key={n} className="border rounded px-1" onClick={() => check(t.id, n)}>{n}</button>))}
              </li>))}
          </ul>
          <p className="text-xs opacity-70 mt-2">
            Revision after studying: 1, 3, 7, 16 days. Missed work spreads over later
            days. Daily split ≈ 50% weak/new · 30% revision · 20% quiz.</p>
        </div>
      )}
    </section>
  );
};
