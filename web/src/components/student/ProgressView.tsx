"use client";

import { DecodeText } from "@/components/fx/DecodeText";

import React, { useState, useEffect } from "react";
import { Language, translations, toBengaliDigits, fmtNum, L, localizeText } from "@/lib/i18n";
import { ThinkBuddyMascot, MascotState } from "@/components/student/ThinkBuddyMascot";
import {
  CheckCircle2,
  RotateCcw,
  AlertTriangle,
  Flame,
  Award,
  BookOpen,
  ArrowRight,
  Sparkles,
  TrendingUp,
  Brain,
  Clock,
} from "lucide-react";
import RevisionSessionView from "./RevisionSessionView";
import { getActiveRevisionQueue } from "@/lib/revision-queue-engine";
import { loadStoredRoutine, storeLoopPayload, isSelectedTopic } from "@/lib/routine-sync";
import { ProgressCharts } from "./ProgressCharts";

interface ProgressViewProps {
  lang: Language;
  studentId?: string;
  onNavigateToRevision?: () => void;
}

interface ChapterMastery {
  subject: string;
  chapter: string;
  score: number;
  confidence: number;
  state: "mastered" | "in_progress" | "needs_practice" | "not_enough_data";
  mark?: string;
  revision_due?: string | null;
  box: number;
  answered?: number;
  correct?: number;
  score_delta?: number | null;
}

interface LastQuizResult {
  score: number;
  total: number;
  percentage: number;
  subject: string;
  chapter?: string;
  timestamp: string;
}

export const ProgressView: React.FC<ProgressViewProps> = ({ lang, studentId, onNavigateToRevision }) => {
  const t = translations[lang];
  const [inRevisionSession, setInRevisionSession] = useState(false);
  const [dueRevisionCount, setDueRevisionCount] = useState(0);
  const goRevision = () => { if (onNavigateToRevision) onNavigateToRevision(); else setInRevisionSession(true); };
  const goPractice = () => { try { localStorage.setItem("tb_practice_initial_mode", "quiz"); } catch {} window.dispatchEvent(new CustomEvent("tb_navigate_tab", { detail: "practice" })); };
  const [coachTipIdx, setCoachTipIdx] = useState(0);
  const [streakDays, setStreakDays] = useState(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("tb_streak_days");
      return saved !== null ? parseInt(saved, 10) || 0 : 0;
    }
    return 0;
  });
  const [studyMinutesToday, setStudyMinutesToday] = useState(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("tb_study_minutes_today");
      return saved !== null ? parseInt(saved, 10) || 0 : 0;
    }
    return 0;
  });
  const [tasksCompleted, setTasksCompleted] = useState(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("tb_completed_tasks_count");
      return saved !== null ? parseInt(saved, 10) || 0 : 0;
    }
    return 0;
  });
  const [totalTasks, setTotalTasks] = useState(() => loadStoredRoutine()[0]?.tasks?.length || 0);
  const [dailyGoalMin, setDailyGoalMin] = useState<number | null>(() => {
    if (typeof window === "undefined") return null;
    const routine = loadStoredRoutine()[0];
    const routineMin = (routine?.tasks || []).reduce((a, t) => a + (t.minutes || 0), 0);
    if (routineMin > 0) return routineMin;
    if (routine?.planned_minutes) return routine.planned_minutes;
    const h = parseFloat(localStorage.getItem("tb_daily_hours") || "");
    return h > 0 ? Math.round(h * 60) : null;
  });
  const [routineTotalMin, setRoutineTotalMin] = useState(() =>
    (loadStoredRoutine()[0]?.tasks || []).reduce((a, t) => a + (t.minutes || 0), 0));
  const [lastQuizResult, setLastQuizResult] = useState<LastQuizResult | null>(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem("tb_last_quiz_result");
        if (raw) return JSON.parse(raw);
      } catch {}
    }
    return null;
  });

  // Active mastery items derived dynamically from authentic revision queue & curriculum dataset
  const [masteryItems, setMasteryItems] = useState<ChapterMastery[]>(() => {
    const queue = getActiveRevisionQueue();
    return queue.map((item) => ({
      subject: item.subject,
      chapter: item.chapter_title,
      score: 0,
      confidence: 0,
      state: "not_enough_data" as const,
      box: item.box,
    }));
  });

  useEffect(() => {
    const syncPerformance = () => {
      if (typeof window === "undefined") return;
      setDueRevisionCount(getActiveRevisionQueue().filter((i) => i.is_due).length);
      const savedStreak = localStorage.getItem("tb_streak_days");
      if (savedStreak !== null) setStreakDays(parseInt(savedStreak, 10) || 0);
      const savedMins = localStorage.getItem("tb_study_minutes_today");
      if (savedMins !== null) setStudyMinutesToday(parseInt(savedMins, 10) || 0);
      const savedTasks = localStorage.getItem("tb_completed_tasks_count");
      if (savedTasks !== null) setTasksCompleted(parseInt(savedTasks, 10) || 0);
      const savedHours = parseFloat(localStorage.getItem("tb_daily_hours") || "");
      const routineToday0 = loadStoredRoutine()[0];
      const routineMin0 = (routineToday0?.tasks || []).reduce((a: number, t: any) => a + (t.minutes || 0), 0);
      if (routineMin0 > 0) setDailyGoalMin(routineMin0);
      else if (routineToday0?.planned_minutes) setDailyGoalMin(routineToday0.planned_minutes);
      else if (savedHours > 0) setDailyGoalMin(Math.round(savedHours * 60));
      setRoutineTotalMin((routineToday0?.tasks || []).reduce((a, t) => a + (t.minutes || 0), 0));
      try {
        const done = JSON.parse(localStorage.getItem(`tb_completed_task_ids_${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,"0")}-${String(new Date().getDate()).padStart(2,"0")}`) || "[]");
        const routineToday = loadStoredRoutine()[0];
        if (Array.isArray(done)) { const total = routineToday?.tasks?.length || 0; setTotalTasks(total);
          const validIds = new Set<string>();
          const seenIds = new Map<string, number>();
          (routineToday?.tasks || []).forEach((t: any, i: number) => {
            const base = `loop_${t.kind}_${t.topic_id}`;
            const n = (seenIds.get(base) || 0) + 1; seenIds.set(base, n);
            validIds.add(n > 1 ? `${base}_${n}` : base);
            validIds.add(`${base}_${i}`); // legacy index id
          });
          const doneToday = new Set(done.filter((id: string) => validIds.has(id))
            .map((id: string) => id.replace(/_\d+$/, ""))).size;
          setTasksCompleted(total ? Math.min(doneToday, total) : 0); }
      } catch {}
      try {
        const rawQuiz = localStorage.getItem("tb_last_quiz_result");
        if (rawQuiz) setLastQuizResult(JSON.parse(rawQuiz));
      } catch {}
      // Study Loop topic scores are the measured truth when present:
      // quiz/check/revision attempts propagate here immediately.
      try {
        const rawScores = localStorage.getItem("tb_study_loop_scores");
        const topics = rawScores ? JSON.parse(rawScores) : [];
        if (Array.isArray(topics) && topics.length > 0) {
          const seen = new Set<string>();
          setMasteryItems(
            topics
              .filter((t: any) => isSelectedTopic(t))
              .filter((t: any) => {
                const key = `${t.subject}|${t.title}`.toLowerCase();
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
              })
              .map((t: any) => ({
                subject: t.subject,
                chapter: t.title,
                // Topic score (70% old + 30% latest), same bands as
                // routine: weak <50, improving 50-75, strong >75.
                // Raw correct/answered here disagreed with routine.
                score: Math.round(t.score ?? ((t.answered||0) > 0 ? 100*(t.correct||0)/(t.answered||1) : 0)),
                confidence: Math.min(1, (t.answered || 0) / 20),
                state: (t.answered||0) < 5 ? "not_enough_data" : (t.score ?? 0) > 75 ? "mastered" : (t.score ?? 0) < 50 ? "needs_practice" : "in_progress",
                mark: t.mark,
                revision_due: t.revision_due || null,
                box: Math.min(4, (t.revision_step || 0) + 1),
                answered: t.answered || 0,
                correct: t.correct || 0,
                score_delta: typeof t.score_delta === "number" ? t.score_delta : null,
              }))
          );
          const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" });
          setDueRevisionCount(topics.filter((t: any) => t.revision_due && String(t.revision_due) <= todayStr).length);
          return;
        }
      } catch {}
      const queue = getActiveRevisionQueue();
      setMasteryItems(
        queue.map((item) => ({
          subject: item.subject,
          chapter: item.chapter_title,
          score: 0,
          confidence: 0,
          state: "not_enough_data" as const,
          box: item.box,
        }))
      );
    };
    let fetching = false;
    const fetchLoop = () => { if (studentId && !fetching) { fetching = true;
      fetch(`/api/proxy/students/${studentId}/study-loop`)
        .then(async (r) => {
          if (r.status === 404) { // no setup: stale subjects must not linger
            ["tb_study_loop_scores","tb_study_loop_topics","tb_study_loop_routine","tb_active_schedule"].forEach((k)=>localStorage.removeItem(k));
            setMasteryItems([]); return null;
          }
          return r.ok ? r.json() : null;
        })
        .then((json) => { if (json?.topics) { storeLoopPayload(json); syncPerformance(); } })
        .catch(() => {}).finally(() => { fetching = false; });
    } };
    syncPerformance(); fetchLoop();
    const onUpdate = () => { syncPerformance(); fetchLoop(); };
    window.addEventListener("tb_performance_updated", onUpdate);
    window.addEventListener("tb_study_loop_updated", onUpdate);
    window.addEventListener("storage", syncPerformance);
    return () => {
      window.removeEventListener("tb_performance_updated", onUpdate);
      window.removeEventListener("tb_study_loop_updated", onUpdate);
      window.removeEventListener("storage", syncPerformance);
    };
  }, [studentId]);

  if (inRevisionSession) {
    return (
      <RevisionSessionView
        studentId={studentId}
        lang={lang}
        onBackToProgress={() => setInRevisionSession(false)}
      />
    );
  }

  const weakTopics = masteryItems.filter((i) => i.state === "needs_practice");
  const gapTopics = masteryItems.filter((i) => (i.mark === "not_started" || i.mark === "shaky") && !(i.answered || 0));
  const masteredTopics = masteryItems.filter((i) => i.state === "mastered");
  const measured = masteryItems.filter((m) => m.state !== "not_enough_data");
  // Overall must move as soon as any topic is measured: topics with
  // answered questions count even before the 5-question confidence bar,
  // otherwise a real quiz left Overall Mastery stuck at 0%.
  const scored = masteryItems.filter((m) => (m.answered || 0) > 0);
  const overallMastery = scored.length
    ? Math.round(scored.reduce((a, m) => a + m.score, 0) / scored.length)
    : 0;
  // Signed quality change (not quantity): weak attempts pull this
  // negative, strong attempts push it positive/green.
  const _deltas = scored.map((m) => m.score_delta).filter((d): d is number => typeof d === "number");
  const qualityDelta = _deltas.length ? Math.round((_deltas.reduce((a, d) => a + d, 0) / _deltas.length) * 10) / 10 : null;
  const totalAnswered = masteryItems.reduce((a, m) => a + (m.answered || 0), 0);
  const totalCorrect = masteryItems.reduce((a, m) => a + (m.correct || 0), 0);
  // Same formula as Today (actual studied minutes / today's routine
  // minutes), not task-count %, which disagreed with the home ring.
  const taskCompletionPct = tasksCompleted === 0 ? 0 : routineTotalMin > 0
    ? Math.min(100, Math.round((Math.min(studyMinutesToday, routineTotalMin) / routineTotalMin) * 100))
    : Math.min(100, Math.round((tasksCompleted / Math.max(1, totalTasks)) * 100));

  // Derive Buddy's dynamic performance & results reaction
  const buddyState: MascotState =
    (lastQuizResult && lastQuizResult.percentage >= 75) || overallMastery > 75 || streakDays >= 3
      ? "happy"
      : weakTopics.length > 0 || (lastQuizResult && lastQuizResult.percentage < 50)
        ? "thinking"
        : "idle";

  const buddyTone: "excellent" | "good" | "needs_boost" =
    (lastQuizResult && lastQuizResult.percentage >= 80) || overallMastery >= 80
      ? "excellent"
      : overallMastery >= 60
        ? "good"
        : "needs_boost";

  const performanceInsightsBn: string[] = [
    lastQuizResult
      ? lastQuizResult.percentage >= 75
        ? `সর্বশেষ কুইজে ${fmtNum(lang, lastQuizResult.score)}/${fmtNum(lang, lastQuizResult.total)} (${fmtNum(lang, lastQuizResult.percentage)}%) পেয়েছো — চমৎকার! `
        : `সর্বশেষ কুইজে ${fmtNum(lang, lastQuizResult.score)}/${fmtNum(lang, lastQuizResult.total)} হয়েছে — একটু অনুশীলনেই ১০০% হবে! `
      : !scored.length
        ? "এখনো দক্ষতার ডেটা নেই — প্রথম কুইজ দিলেই এখানে দেখা যাবে! "
        : overallMastery > 75
          ? `তোমার সামগ্রিক দক্ষতা ${fmtNum(lang, overallMastery)}% — দারুণ এগোচ্ছো! `
          : `সামগ্রিক দক্ষতা ${fmtNum(lang, overallMastery)}% — আজই রিভিশন দিয়ে আরও এগিয়ে যাও! `,
    weakTopics.length > 0
      ? `${weakTopics[0].subject}-এর "${weakTopics[0].chapter}"-এ একটু বেশি মনোযোগ দাও! `
      : "সব অধ্যায়েই দারুণ ভারসাম্য রয়েছে — চালিয়ে যাও! ",
    streakDays > 0
      ? `${fmtNum(lang, streakDays)} দিনের ধারাবাহিকতা বজায় আছে — প্রতিদিন ৩০ মিনিট পড়ো! `
      : "আজ থেকে তোমার পড়াশোনার স্ট্রিক শুরু করো! ✨",
  ];

  const performanceInsightsEn: string[] = [
    lastQuizResult
      ? lastQuizResult.percentage >= 75
        ? `Awesome ${lastQuizResult.score}/${lastQuizResult.total} (${lastQuizResult.percentage}%) in your latest quiz! `
        : `Scored ${lastQuizResult.score}/${lastQuizResult.total} last quiz — a quick review will boost it! `
      : !scored.length
        ? "No mastery data yet — take your first quiz and it will show here! "
        : overallMastery > 75
          ? `Overall mastery is ${overallMastery}% — keep shining! `
          : `Overall mastery is ${overallMastery}% — start today's revision to level up! `,
    weakTopics.length > 0
      ? `Let's practice ${weakTopics[0].subject}: ${weakTopics[0].chapter}! `
      : "Great mastery balance across all chapters! ",
    streakDays > 0
      ? `${streakDays}-day study streak active! Keep it going! `
      : "Start your daily study streak today! ✨",
  ];

  const activeInsights = lang === "bn" ? performanceInsightsBn : performanceInsightsEn;
  const activeBubble = activeInsights[coachTipIdx % activeInsights.length];

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2">
        <div>
          <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            <DecodeText text={lang === "bn" ? "শেখার অগ্রগতি ও ধারাবাহিকতা" : "Learning Progress & Streaks"} />
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1">
            {lang === "bn"
              ? "তোমার অধ্যয়ন ধারাবাহিকতা, দুর্বল অধ্যায়সমূহ ও স্পেসড রিপিটেশন রিভিশন"
              : "Track your study streaks, subject mastery, and spaced repetition revision"}
          </p>
        </div>

        {/* Spaced Revision Quick Action */}
        <button
          onClick={goRevision}
          className="flex items-center gap-2 px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-xl shadow-md hover:shadow-lg transition-all self-start sm:self-auto cursor-pointer"
        >
          <RotateCcw className="w-4 h-4" />
          {lang === "bn" ? `আজকের রিভিশন শুরু করো (${fmtNum(lang, dueRevisionCount)}টি বাকি)` : `Start Daily Revision (${dueRevisionCount} Due)`}
        </button>
      </div>

      {/* Buddy Performance & Results Coach Banner */}
      <div className=" border border-emerald-200 dark:border-emerald-800/60 rounded-2xl p-5 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row items-center gap-4 text-center sm:text-left">
          <ThinkBuddyMascot
            state={buddyState}
            performanceTone={buddyTone}
            size={96}
            customBubble={activeBubble}
            onClick={() => setCoachTipIdx((prev) => prev + 1)}
          />
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200">
              <Sparkles className="w-3 h-3" />
              {lang === "bn" ? "বাডির পারফরম্যান্স বিশ্লেষণ" : "Buddy Performance Coach"}
            </div>
            <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
              {lastQuizResult
                ? lang === "bn"
                  ? `সর্বশেষ ফলাফল: ${lastQuizResult.subject} (${fmtNum(lang, lastQuizResult.score)}/${fmtNum(lang, lastQuizResult.total)})`
                  : `Latest Result: ${lastQuizResult.subject} (${lastQuizResult.score}/${lastQuizResult.total})`
                : !scored.length
                  ? (lang === "bn" ? "সামগ্রিক দক্ষতা: এখনো ডেটা নেই" : "Overall Mastery: No data yet")
                  : lang === "bn"
                    ? `সামগ্রিক দক্ষতা: ${fmtNum(lang, overallMastery)}% • ${fmtNum(lang, masteredTopics.length)}টি অধ্যায় আয়ত্তে`
                    : `Overall Mastery: ${overallMastery}% • ${masteredTopics.length} Chapters Mastered`}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 max-w-xl">
              {activeBubble}{" "}
              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                ({lang === "bn" ? "নতুন পরামর্শ পেতে বাডিকে ট্যাপ করো" : "Tap Buddy for next tip"})
              </span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={goPractice}
          className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all flex items-center gap-1.5 cursor-pointer shrink-0"
        >
          <TrendingUp className="w-3.5 h-3.5" />
          {lang === "bn" ? "দক্ষতা বাড়াও" : "Boost Score"}
        </button>
      </div>

      {/* Hero Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Streak card */}
        <div className="bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 rounded-2xl p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-amber-900 dark:text-amber-200 uppercase tracking-wide">
              {lang === "bn" ? "অধ্যয়ন ধারাবাহিকতা" : "Study Streak"}
            </span>
            <Flame className="w-5 h-5 text-amber-500 fill-amber-500 animate-pulse" />
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold text-amber-700 dark:text-amber-300 mt-2">
            {lang === "bn" ? fmtNum(lang, streakDays) : streakDays} {lang === "bn" ? "দিন" : streakDays === 1 ? "Day" : "Days"}
          </div>
          <p className="text-xs text-amber-800 dark:text-amber-200/90 mt-1.5 font-medium">
            {lang === "bn" ? "দারুণ ধারাবাহিকতা! প্রতিদিন পড়লে স্মৃতিশক্তি বাড়ে।" : "Keep it up! Daily study strengthens long-term memory."}
          </p>
        </div>

        {/* Study Time Today */}
        <div className="bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wide">
              {lang === "bn" ? "আজকের পড়ার সময়" : "Study Time Today"}
            </span>
            <Clock className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mt-2">
            {lang === "bn" ? fmtNum(lang, studyMinutesToday) : studyMinutesToday} {lang === "bn" ? "মিনিট" : "min"}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 font-medium">
            {dailyGoalMin ? (lang === "bn" ? `দৈনিক লক্ষ্য: ${fmtNum(lang, dailyGoalMin)} মিনিট` : `Daily goal: ${dailyGoalMin} min`) : (lang === "bn" ? "দৈনিক লক্ষ্য সেট করা হয়নি" : "Daily goal not set yet")}
          </p>
        </div>

        {/* Tasks completed */}
        <div className="bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wide">
              {lang === "bn" ? "আজকের কাজ সম্পন্ন" : "Tasks Done"}
            </span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mt-2">
            {lang === "bn" ? fmtNum(lang, tasksCompleted) : tasksCompleted} / {lang === "bn" ? fmtNum(lang, totalTasks) : totalTasks}
          </div>
          <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-1.5 font-bold">
            {lang === "bn" ? `${fmtNum(lang, taskCompletionPct)}% কাজ শেষ হয়েছে` : `${taskCompletionPct}% completed`}
          </p>
        </div>

        {/* Overall Mastery */}
        <div className="bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wide">
              {lang === "bn" ? "সামগ্রিক দক্ষতা" : "Overall Mastery"}
            </span>
            <Brain className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold text-indigo-600 dark:text-indigo-400 mt-2">
            {scored.length ? `${lang === "bn" ? fmtNum(lang, overallMastery) : overallMastery}%` : (lang === "bn" ? "ডেটা নেই" : "No data yet")}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 font-medium">
            {masteredTopics.length} {lang === "bn" ? "টি অধ্যায় আয়ত্তে" : "chapters mastered"}
            {totalAnswered > 0 && (lang === "bn"
              ? ` • কুইজে ${fmtNum(lang, totalCorrect)}/${fmtNum(lang, totalAnswered)} সঠিক`
              : ` • quiz ${totalCorrect}/${totalAnswered} correct`)}
          </p>
          {qualityDelta !== null && (
            <p className={`text-xs mt-1 font-bold ${qualityDelta > 0 ? "text-emerald-600 dark:text-emerald-400" : qualityDelta < 0 ? "text-rose-600 dark:text-rose-400" : "text-slate-500"}`}>
              {qualityDelta > 0 ? "▲ +" : qualityDelta < 0 ? "▼ " : ""}{lang === "bn" ? fmtNum(lang, qualityDelta) : qualityDelta}% {lang === "bn" ? "মান অনুযায়ী পরিবর্তন (পরিমাণ নয়)" : "quality change (not quantity)"}
            </p>
          )}
        </div>
      </div>

      <ProgressCharts lang={lang} studentId={studentId} />

      {/* Weak Points Alert Banner */}
      {weakTopics.length > 0 && (
        <div className="p-5 rounded-2xl bg-rose-50/90 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 shadow-sm space-y-4">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-rose-600 flex-shrink-0" />
            <h3 className="text-xs font-extrabold text-rose-900 dark:text-rose-200 uppercase tracking-wider">
              {lang === "bn" ? "বিশেষ নজর প্রয়োজন (Needs Practice Topics)" : "Needs Practice Topics"}
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {weakTopics.map((topic, idx) => (
              <div
                key={idx}
                className="p-4 bg-white dark:bg-slate-800 rounded-xl border border-rose-200 dark:border-rose-900/60 flex items-center justify-between shadow-sm"
              >
                <div>
                  <span className="text-xs font-bold text-rose-600 dark:text-rose-400">
                    {topic.subject}
                  </span>
                  <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                    {topic.chapter}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {lang === "bn" ? "বর্তমান স্কোর: " : "Current score: "}
                    <strong className="text-slate-700 dark:text-slate-200">
                      {lang === "bn" ? fmtNum(lang, topic.score) : topic.score}%
                    </strong> • Box {topic.box}
                  </div>
                </div>

                <button
                  onClick={goPractice}
                  className="px-3 py-1.5 text-xs font-bold text-rose-700 dark:text-rose-200 bg-rose-100 dark:bg-rose-900/60 hover:bg-rose-200 dark:hover:bg-rose-800 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shadow-sm"
                >
                  {lang === "bn" ? "অনুশীলন" : "Practice"}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {gapTopics.length > 0 && (
        <div className="p-5 rounded-2xl bg-sky-50/90 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-900/60 shadow-sm space-y-3">
          <h3 className="text-xs font-extrabold text-sky-900 dark:text-sky-200 uppercase tracking-wider">
            {lang === "bn" ? `এখনো শুরু হয়নি (${fmtNum(lang, gapTopics.length)}টি অধ্যায়)` : `Not started yet (${gapTopics.length} chapters)`}
          </h3>
          <p className="text-xs text-sky-800 dark:text-sky-200/90">
            {Array.from(gapTopics.reduce((m, g) => m.set(g.subject, (m.get(g.subject) || 0) + 1), new Map<string, number>()).entries())
              .map(([subject, count]) => `${subject}: ${lang === "bn" ? fmtNum(lang, count) : count}`).join(" • ")}
          </p>
        </div>
      )}

      {/* Full Chapter Mastery List */}
      <div className="bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-2xl p-6 shadow-sm space-y-4">
        <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-indigo-500" />
          {lang === "bn" ? "অধ্যায়ভিত্তিক বিস্তারিত দক্ষতা" : "Chapter-by-Chapter Mastery Breakdown"}
        </h3>

        <div className="space-y-3">
          {masteryItems.map((item, idx) => {
            let badgeClass = "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800";
            let label = t.growthMindset.mastered;

            if (item.state === "in_progress") {
              badgeClass = "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800";
              label = lang === "bn" ? "উন্নতি হচ্ছে" : "Improving";
            } else if (item.state === "needs_practice") {
              badgeClass = "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 border border-rose-300 dark:border-rose-800";
              label = t.growthMindset.needsPractice;
            } else if (item.state === "not_enough_data") {
              badgeClass = "bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600";
              label = t.growthMindset.notEnoughData;
            }

            return (
              <div
                key={idx}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:border-slate-300 dark:hover:border-slate-600 transition-all shadow-sm"
              >
                <div>
                  <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400">
                    {item.subject}
                  </span>
                  <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                    {item.chapter}
                  </h4>
                  <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                    <span>
                      {lang === "bn" ? "লাইটনার বাক্স: " : "Leitner Box: "}
                      <strong className="text-slate-800 dark:text-slate-200">
                        {lang === "bn" ? fmtNum(lang, item.box) : item.box} / {lang === "bn" ? "৪" : "4"}
                      </strong>
                    </span>
                    {(item.answered || 0) > 0 ? (
                      <span>
                        {lang === "bn" ? "দক্ষতা: " : "Mastery: "}
                        <strong className="text-slate-800 dark:text-slate-200">
                          {lang === "bn" ? fmtNum(lang, item.score) : item.score}%
                        </strong> ({lang === "bn" ? fmtNum(lang, item.correct || 0) : item.correct || 0}/{lang === "bn" ? fmtNum(lang, item.answered || 0) : item.answered || 0})
                      </span>
                    ) : (
                      <span>{lang === "bn" ? "যথেষ্ট ডেটা নেই — কুইজ দিলে % আসবে" : "Not enough data — % after a quiz"}</span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 self-start sm:self-auto">
                  {typeof item.score_delta === "number" && item.score_delta !== 0 && (
                    <span className={`text-xs font-extrabold ${item.score_delta > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                      {item.score_delta > 0 ? "▲ +" : "▼ "}{lang === "bn" ? fmtNum(lang, item.score_delta) : item.score_delta}%
                    </span>
                  )}
                  <span className={`px-3 py-1 rounded-full text-xs font-bold ${badgeClass}`}>
                    {label}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
