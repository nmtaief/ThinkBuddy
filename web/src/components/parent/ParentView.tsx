"use client";
import React, { useEffect, useState } from "react";
import { Language, fmtNum } from "@/lib/i18n";
import { ProgressCharts, useProgressData } from "@/components/student/ProgressCharts";
import { Users, Trophy, CalendarCheck, RotateCcw, BookOpen } from "lucide-react";

const BLUE = "#2563eb";
const card: React.CSSProperties = { background: "var(--color-surface)", border: "1px solid #bfdbfe", borderRadius: 16, padding: 18 };

/** Blueish parent site/view. Same email+password account: a student
 * account switches here (own id); a parent-role account passes the
 * linked child's id. Real APIs only — no fabricated marks. */
export const ParentView: React.FC<{
  lang: Language; studentId?: string; studentName?: string; isDemo?: boolean;
  onBackToStudent?: () => void;
}> = ({ lang, studentId, studentName, isDemo, onBackToStudent }) => {
  const bn = lang === "bn";
  const { loop, loaded, error, retry } = useProgressData(studentId);
  const [note, setNote] = useState<any>(null);
  useEffect(() => {
    fetch(`/api/proxy/daily-notes/today${studentId ? `?student_id=${studentId}` : ""}`,
      { credentials: "same-origin", signal: AbortSignal.timeout(20000) })
      .then(r => r.ok ? r.json() : null).then(setNote).catch(() => {});
  }, [studentId]);
  const topics: any[] = loop?.topics || [];
  const answered = topics.reduce((a, t) => a + (t.answered || 0), 0);
  const correct = topics.reduce((a, t) => a + (t.correct || 0), 0);
  const measuredPct = (t: any) => (t.answered || 0) > 0 ? Math.round(100 * (t.correct || 0) / t.answered) : null;
  const weak = topics.filter(t => (t.answered || 0) >= 5 && (measuredPct(t) ?? 100) < 50);
  const strong = topics.filter(t => (t.answered || 0) >= 5 && (measuredPct(t) ?? 0) >= 75);
  const todayKey = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" });
  const completion = loop?.today_completion || null;
  const today = (loop?.routine || []).find((d: any) => d.date === todayKey)
    || (loop?.routine || []).find((d: any) => !d.date || d.date >= todayKey)
    || loop?.routine?.[0];
  const due = topics.filter(t => t.revision_due && t.revision_due <= new Date().toISOString().slice(0, 10));
  const lastQuiz: any = null; // backend topics only; local quiz of whoever used this browser must not leak to parent

  return (
    <div style={{ display: "grid", gap: 16, maxWidth: 980, margin: "0 auto" }}>
      <header style={{ ...card, background: "linear-gradient(135deg, rgba(37,99,235,.14), rgba(14,165,233,.06))" }}>
        <h2 style={{ margin: "0 0 4px", display: "flex", gap: 8, alignItems: "center", color: BLUE }}>
          <Users size={22} />{bn ? "অভিভাবক ড্যাশবোর্ড" : "Parent dashboard"}
        </h2>
        <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>
          {studentName ? `${studentName} · ` : ""}
          {loop?.setup?.class_level ? `${bn ? "শ্রেণি" : "Class"} ${fmtNum(lang, loop.setup.class_level)} · ` : ""}
          {bn ? "একই ইমেইল ও পাসওয়ার্ডের অ্যাকাউন্ট থেকে দেখা হচ্ছে।" : "Viewing from the same email + password account."}
          {isDemo ? (bn ? " ডেমো নমুনা ডেটা।" : " Demo sample data.") : ""}
        </p>
        {onBackToStudent && <button className="btn-secondary touch-target" style={{ marginTop: 10 }} onClick={onBackToStudent}>{bn ? "শিক্ষার্থী ভিউতে ফিরো" : "Back to student view"}</button>}
      </header>

      {studentId && !loaded && <div style={card} role="status" aria-busy="true">{bn ? "লোড হচ্ছে…" : "Loading…"}</div>}
      {studentId && loaded && error && !topics.length && (
        <div style={card} role="alert">
          <p style={{ margin: "0 0 10px" }}>{bn ? "ড্যাশবোর্ড লোড করা যায়নি। সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।" : "The dashboard could not be loaded. Check the connection and try again."}</p>
          <button type="button" className="btn-secondary touch-target" onClick={retry}>{bn ? "আবার চেষ্টা করুন" : "Retry"}</button>
        </div>
      )}
      {!studentId && <div style={card}>{bn ? "কোনো শিক্ষার্থী যুক্ত নেই।" : "No student linked yet."}</div>}
      {studentId && loaded && !error && !topics.length && (
        <div style={card}>{bn ? "এখনো রুটিন/কুইজের ডেটা নেই — শিক্ষার্থী সেটআপ ও কুইজ শুরু করলে এখানে অগ্রগতি দেখা যাবে।" : "No routine/quiz data yet — progress appears once the student sets up and takes quizzes."}</div>
      )}

      {loaded && (<>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))", gap: 12 }}>
        <section style={card}>
          <h3 style={{ margin: "0 0 6px", fontSize: 14, display: "flex", gap: 6, alignItems: "center" }}><Trophy size={16} color={BLUE} />{bn ? "কুইজের নম্বর" : "Quiz marks"}</h3>
          <div style={{ fontSize: 24, fontWeight: 800, color: BLUE }}>{answered ? `${fmtNum(lang, correct)}/${fmtNum(lang, answered)}` : "—"}</div>
          <p style={{ fontSize: 12, color: "var(--color-text-muted)", margin: "4px 0 0" }}>
            {answered ? `${fmtNum(lang, Math.round(correct / answered * 100))}% ${bn ? "সঠিক" : "correct"}` : (bn ? "এখনো কুইজ দেয়নি" : "No quizzes yet")}
            {lastQuiz ? ` · ${bn ? "সর্বশেষ" : "Latest"}: ${lastQuiz.subject || ""} ${fmtNum(lang, lastQuiz.score)}/${fmtNum(lang, lastQuiz.total)}` : ""}
          </p>
        </section>
        <section style={card}>
          <h3 style={{ margin: "0 0 6px", fontSize: 14, display: "flex", gap: 6, alignItems: "center" }}><CalendarCheck size={16} color={BLUE} />{bn ? "আজকের রুটিন" : "Today's routine"}</h3>
          <div style={{ fontSize: 24, fontWeight: 800, color: BLUE }}>{today ? `${fmtNum(lang, (today.tasks || []).length)} ${bn ? "কাজ" : "tasks"}` : "—"}</div>
          <p style={{ fontSize: 12, color: "var(--color-text-muted)", margin: "4px 0 0" }}>
            {today ? `${fmtNum(lang, (today.tasks || []).reduce((a: number, t: any) => a + (t.minutes || 0), 0))} ${bn ? "মিনিট" : "minutes"} · ${(today.tasks || []).map((t: any) => t.subject).filter((v: string, i: number, a: string[]) => a.indexOf(v) === i).join(", ")}` : (bn ? "রুটিন সেটআপ হয়নি" : "Routine not set up")}
          </p>
        </section>
        <section style={card}>
          <h3 style={{ margin: "0 0 6px", fontSize: 14, display: "flex", gap: 6, alignItems: "center" }}><CalendarCheck size={16} color={BLUE} />{bn ? "আজ সম্পন্ন" : "Completed today"}</h3>
          <div style={{ fontSize: 24, fontWeight: 800, color: BLUE }}>{completion ? `${fmtNum(lang, completion.sessions_done)}/${fmtNum(lang, completion.sessions_total)}` : "—"}</div>
          <p style={{ fontSize: 12, color: "var(--color-text-muted)", margin: "4px 0 0" }}>
            {completion ? `${fmtNum(lang, completion.minutes)} ${bn ? "মিনিট পড়া হয়েছে" : "min studied"} · ${fmtNum(lang, completion.streak_days)} ${bn ? "দিনের স্ট্রিক" : completion.streak_days === 1 ? "day streak" : "days streak"}` : (bn ? "এখনো সম্পন্নের ডেটা নেই" : "No completion data yet")}
          </p>
        </section>
        <section style={card}>
          <h3 style={{ margin: "0 0 6px", fontSize: 14, display: "flex", gap: 6, alignItems: "center" }}><RotateCcw size={16} color={BLUE} />{bn ? "রিভিশন বাকি" : "Revision due"}</h3>
          <div style={{ fontSize: 24, fontWeight: 800, color: BLUE }}>{fmtNum(lang, due.length)}</div>
          <p style={{ fontSize: 12, color: "var(--color-text-muted)", margin: "4px 0 0" }}>{due.slice(0, 3).map(t => `${t.subject} — ${t.title}`).join("; ") || (bn ? "আজ কিছু বাকি নেই" : "Nothing due today")}</p>
        </section>
      </div>

      <ProgressCharts lang={lang} studentId={studentId} accent={BLUE} />

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(260px,1fr))", gap: 12 }}>
        <section style={card}>
          <h3 style={{ margin: "0 0 8px", fontSize: 14 }}>{bn ? "মনোযোগ দরকার" : "Needs attention"}</h3>
          {weak.length ? weak.slice(0, 6).map((t, i) => <p key={i} style={{ fontSize: 13, margin: "4px 0" }}>{t.subject} — {t.title} · {fmtNum(lang, measuredPct(t) ?? 0)}% · {fmtNum(lang, t.correct || 0)}/{fmtNum(lang, t.answered || 0)}</p>)
            : <p style={{ fontSize: 13, color: "var(--color-text-muted)" }}>{bn ? "দুর্বল টপিক এখনো চিহ্নিত হয়নি।" : "No weak topics identified yet."}</p>}
        </section>
        <section style={card}>
          <h3 style={{ margin: "0 0 8px", fontSize: 14 }}>{bn ? "শক্তিশালী দিক" : "Strengths"}</h3>
          {strong.length ? strong.slice(0, 6).map((t, i) => <p key={i} style={{ fontSize: 13, margin: "4px 0" }}>{t.subject} — {t.title} · {fmtNum(lang, measuredPct(t) ?? 0)}% · {fmtNum(lang, t.correct || 0)}/{fmtNum(lang, t.answered || 0)}</p>)
            : <p style={{ fontSize: 13, color: "var(--color-text-muted)" }}>{bn ? "শক্তিশালী টপিক এখনো চিহ্নিত হয়নি।" : "No strong topics identified yet."}</p>}
        </section>
        <section style={card}>
          <h3 style={{ margin: "0 0 8px", fontSize: 14, display: "flex", gap: 6, alignItems: "center" }}><BookOpen size={15} color={BLUE} />{bn ? "আজকের নোট" : "Today's note"}</h3>
          <p style={{ fontSize: 13, color: "var(--color-text-muted)", margin: 0 }}>
            {note?.title || note?.date || note?.markdown
              ? `${note.title || (bn ? "দৈনিক নোট" : "Daily note")} · ${note.date || ""}${note.is_demo_sample ? (bn ? " · ডেমো নমুনা" : " · demo sample") : ""}`
              : (bn ? "আজকের নোট এখনো তৈরি হয়নি।" : "Today's note is not ready yet.")}
          </p>
        </section>
      </div>
      </>)}
    </div>
  );
};
