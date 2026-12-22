import React, { useState, useEffect, useRef, useCallback } from "react";
import { TodayPayload, StudyTask } from "@/lib/types";
import { Language, translations, toBengaliDigits, L, fmtNum, localizeText } from "@/lib/i18n";
import { CheckCircle2, Circle, RotateCcw, Flame, Target } from "lucide-react";
import { StudySessionRoomView } from "@/components/student/StudySessionRoomView";
import { ThinkBuddyMascot, MascotState } from "@/components/student/ThinkBuddyMascot";
import { enqueueCompletedStudySession } from "@/lib/revision-queue-engine";
import {
  detectPlannerPhase,
  generateExamModeDayPlan,
  ExamTimetableEntry,
  SubjectSyllabusInput,
  DayGapPlan,
  ScheduledStudyBlock,
  toBengaliNumber,
} from "@/lib/exam-mode-engine";

interface TodayViewProps {
  studentId?: string;
  todayData: TodayPayload;
  lang: Language;
  studentName?: string;
  onToggleTask: (taskId: string, newStatus: "completed" | "pending") => void;
  onNavigateTab?: (tab: string) => void;
}

export const TodayView: React.FC<TodayViewProps> = ({
  studentId,
  todayData,
  lang,
  studentName = "তাহমিদ আলিম",
  onToggleTask,
  onNavigateTab,
}) => {
  const t = translations[lang];

  // Completed task ids
  const [completedTaskIds, setCompletedTaskIds] = useState<Set<string>>(() => {
    if (typeof window !== "undefined") {
      try {
        const stored = localStorage.getItem(`tb_completed_task_ids_${`${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,"0")}-${String(new Date().getDate()).padStart(2,"0")}`}`);
        if (stored) return new Set(JSON.parse(stored));
      } catch {}
    }
    return new Set();
  });

  const [selectedStudyTask, setSelectedStudyTask] = useState<StudyTask | null>(null);
  // Buddy's shown node lags the real current node by one beat, so when a
  // session is completed inside (or elsewhere) and home is revisited, Buddy
  // glides from the previous node to the new current node instead of jumping.
  const buddyStorageKey = `tb_buddy_path_idx_${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,"0")}-${String(new Date().getDate()).padStart(2,"0")}`;
  const [buddyDisplayIdx, setBuddyDisplayIdx] = useState<number | null>(() => {
    if (typeof window !== "undefined") {
      try {
        const stored = sessionStorage.getItem(buddyStorageKey);
        if (stored !== null) { const n = parseInt(stored, 10); if (!Number.isNaN(n)) return n; }
      } catch {}
    }
    return null;
  });
  const buddyTargetRef = useRef<number | null>(null);
  useEffect(() => {
    const target = buddyTargetRef.current;
    if (target === null || target < 0) return;
    if (buddyDisplayIdx === null || buddyDisplayIdx === target) {
      try { sessionStorage.setItem(buddyStorageKey, String(target)); } catch {}
      if (buddyDisplayIdx === null) setBuddyDisplayIdx(target);
      return;
    }
    const timer = setTimeout(() => {
      setBuddyDisplayIdx(target);
      try { sessionStorage.setItem(buddyStorageKey, String(target)); } catch {}
    }, 140);
    return () => clearTimeout(timer);
  });
  const [pathW, setPathW] = useState(900);
  const pathRo = useRef<ResizeObserver | null>(null);
  const pathRef = useCallback((el: HTMLDivElement | null) => {
    pathRo.current?.disconnect(); pathRo.current = null;
    if (!el) return;
    setPathW(el.clientWidth || 900);
    const ro = new ResizeObserver(() => setPathW(el.clientWidth || 900));
    ro.observe(el); pathRo.current = ro;
  }, []);

  const [streakDays, setStreakDays] = useState<number>(() => {
    if (typeof window !== "undefined") {
      const s = localStorage.getItem("tb_streak_days");
      if (s !== null) return parseInt(s, 10) || 0;
    }
    return todayData.streak_days || 0;
  });

  // Timetable and Syllabus state
  const [timetable, setTimetable] = useState<ExamTimetableEntry[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const stored = localStorage.getItem("tb_exam_timetable");
        if (stored) return JSON.parse(stored);
      } catch {}
    }
    const examDate = typeof window !== "undefined" ? localStorage.getItem("tb_exam_date") : null;
    return examDate ? [{
        id: "tt_wizard_exam",
        series: "school_exam" as const,
        subject_slug: "exam",
        subject_name_bn: (typeof window !== "undefined" && localStorage.getItem("tb_exam_name")) || "টার্গেট পরীক্ষা",
        subject_name_en: "Target Exam",
        date: examDate,
        start_time: "10:00",
        end_time: "13:00",
        marks_weight: 100,
      }] : [];
  });

  const [syllabusList, setSyllabusList] = useState<SubjectSyllabusInput[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const stored = localStorage.getItem("tb_exam_syllabus");
        if (stored) return JSON.parse(stored);
      } catch {}
    }
    try {
      const topics = JSON.parse(localStorage.getItem("tb_study_loop_scores") || localStorage.getItem("tb_study_loop_topics") || "[]");
      const bySubject = new Map<string, any>();
      (Array.isArray(topics) ? topics : []).forEach((t: any) => {
        if (!bySubject.has(t.subject)) bySubject.set(t.subject, { subject_slug: String(t.subject || "").toLowerCase(), has_remaining_syllabus: true, chapters: [] });
        bySubject.get(t.subject).chapters.push({
          number: bySubject.get(t.subject).chapters.length + 1,
          title_bn: t.title, status: t.mark === "done" ? "done" : t.mark === "shaky" ? "partly" : "left",
          estimated_hours: 2.0, mastery_score: Math.min(1, Math.max(0, (t.score || 0) / 100)),
          why_sheet_reason: t.answered ? `${t.correct}/${t.answered} correct` : undefined,
        });
      });
      return Array.from(bySubject.values());
    } catch { return []; }
  });

  const [openMini, setOpenMini] = useState<"streak" | "target" | null>(null);
  const [userChoice, setUserChoice] = useState<"raise_hours" | "prioritize" | "skim_only" | undefined>();
  const [examPlan, setExamPlan] = useState<DayGapPlan | null>(null);

  // Sync timetable and syllabus changes
  const reloadExamPlan = () => {
    const todayStr = `${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,"0")}-${String(new Date().getDate()).padStart(2,"0")}`;
    let activeTt = timetable;
    let activeSyl = syllabusList;

    if (typeof window !== "undefined") {
      try {
        const storedTt = localStorage.getItem("tb_exam_timetable");
        if (storedTt) activeTt = JSON.parse(storedTt);
        const storedSyl = localStorage.getItem("tb_exam_syllabus");
        if (storedSyl) activeSyl = JSON.parse(storedSyl);
      } catch {}
    }

    setTimetable(activeTt);
    setSyllabusList(activeSyl);

    const generated = generateExamModeDayPlan({
      targetDate: todayStr,
      timetable: activeTt,
      syllabus: activeSyl,
      studentDailyHours: (typeof window !== "undefined" ? parseFloat(localStorage.getItem("tb_daily_hours") || "") : NaN) || Math.max(0.5, (todayData.remaining_minutes || 120) / 60),
      userChoice,
      now: new Date(),
    });

    setExamPlan(generated);
  };

  useEffect(() => {
    reloadExamPlan();

    const handleUpdate = () => reloadExamPlan();
    window.addEventListener("tb_exam_plan_updated", handleUpdate);
    window.addEventListener("storage", handleUpdate);
    return () => {
      window.removeEventListener("tb_exam_plan_updated", handleUpdate);
      window.removeEventListener("storage", handleUpdate);
    };
  }, [userChoice]);

  // Phase detection
  const currentPhase = detectPlannerPhase(timetable, new Date());
  const isExamMode = currentPhase.is_exam_mode;

  // Single Replan Handler (Freezes completed blocks)
  const handleReplan = () => {
    if (!examPlan) return;
    const todayStr = `${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,"0")}-${String(new Date().getDate()).padStart(2,"0")}`;
    const replanned = generateExamModeDayPlan({
      targetDate: todayStr,
      timetable,
      syllabus: syllabusList,
      studentDailyHours: (typeof window !== "undefined" ? parseFloat(localStorage.getItem("tb_daily_hours") || "") : NaN) || Math.max(0.5, (todayData.remaining_minutes || 120) / 60),
      userChoice,
      frozenCompletedBlocks: examPlan.blocks,
      now: new Date(),
    });
    setExamPlan(replanned);
  };


  const handleStudySessionComplete = (
    taskId: string,
    timeSpentSeconds: number,
    note: string,
    quizScore: number
  ) => {
    setCompletedTaskIds((prev) => {
      const next = new Set(prev);
      next.add(taskId);
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(`tb_completed_task_ids_${`${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,"0")}-${String(new Date().getDate()).padStart(2,"0")}`}`, JSON.stringify(Array.from(next)));
          localStorage.setItem("tb_completed_tasks_count", String(next.size));

          const prevMins = parseInt(localStorage.getItem("tb_study_minutes_today") || "0", 10) || 0;
          const addedMins = Math.max(1, Math.round(timeSpentSeconds / 60));
          localStorage.setItem("tb_study_minutes_today", String(prevMins + addedMins));

          const prevStreak = parseInt(localStorage.getItem("tb_streak_days") || "0", 10) || 0;
          if (prevStreak === 0) {
            localStorage.setItem("tb_streak_days", "1");
            setStreakDays(1);
          }

          window.dispatchEvent(new Event("tb_performance_updated"));
        } catch {}
      }
      return next;
    });

    onToggleTask(taskId, "completed");
    setSelectedStudyTask(null);
  };

  if (selectedStudyTask) {
    return (
      <StudySessionRoomView
        studentId={studentId}
        task={selectedStudyTask}
        lang={lang}
        studentName={studentName}
        onBack={() => setSelectedStudyTask(null)}
        onComplete={handleStudySessionComplete}
      />
    );
  }

  // Determine badge label
  let inlineBadgeLabel = lang === "bn" ? currentPhase.badge_label_bn : currentPhase.badge_label_en;
  if (examPlan?.hours_to_next_exam !== undefined && examPlan.hours_to_next_exam <= 24 && examPlan.next_exam) {
    inlineBadgeLabel = lang === "bn"
      ? `পরীক্ষার আগের দিন: ${examPlan.next_exam.subject_name_bn}`
      : `Day before exam: ${localizeText(lang, examPlan.next_exam.subject_name_en || examPlan.next_exam.subject_name_bn)}`;
  }

  const routineTasks = todayData.tasks || [];
  const useRoutine = routineTasks.length > 0;
  const completedBlocksCount = Math.min(
    useRoutine
      ? routineTasks.filter((t) => completedTaskIds.has(t.id)).length
      : (examPlan?.blocks || []).filter((b) => completedTaskIds.has(b.id)).length,
    (useRoutine ? routineTasks.length : examPlan?.blocks.length) || 0
  );
  const totalBlocksCount = (useRoutine ? routineTasks.length : examPlan?.blocks.length) || 1;
  // Progress weighted by minutes, not task count (many 10-min tasks done
  // must not show high % while most minutes remain).
  const _blocks: any[] = useRoutine ? routineTasks : (examPlan?.blocks || []);
  const _totalMins = _blocks.reduce((a, b) => a + (b.estimated_minutes || b.duration_minutes || 0), 0);
  const _doneMins = _blocks.filter((b) => completedTaskIds.has(b.id))
    .reduce((a, b) => a + (b.estimated_minutes || b.duration_minutes || 0), 0);
  const dailyProgressPct = _totalMins > 0 ? Math.round((_doneMins / _totalMins) * 100)
    : Math.round((completedBlocksCount / Math.max(1, totalBlocksCount)) * 100);
  const todayMascotState: MascotState =
    dailyProgressPct >= 75 ? "happy" : completedBlocksCount > 0 ? "idle" : "idle";
  const todayMascotBubble =
    dailyProgressPct === 100
      ? (lang === "bn" ? "আজকের সব পড়া শেষ! সাবাশ! " : "All today's study done! Bravo! ")
      : completedBlocksCount > 0
        ? (lang === "bn"
            ? `${toBengaliDigits(completedBlocksCount)}/${toBengaliDigits(totalBlocksCount)} সেশন শেষ! দারুণ! `
            : `${completedBlocksCount}/${totalBlocksCount} sessions done! `)
        : isExamMode
          ? (lang === "bn" ? "শান্ত মনে শুরু করো, আমি সাথে আছি! " : "Start calm, I'm with you! ")
          : (lang === "bn" ? "আজকের প্রথম সেশন শুরু করো! " : "Let's start today's first session! ");

  const _hour = new Date().getHours();
  const greeting = lang === "bn"
    ? (_hour < 12 ? "সুপ্রভাত" : _hour < 17 ? "শুভ দুপুর" : "শুভ সন্ধ্যা")
    : (_hour < 12 ? "Good morning" : _hour < 17 ? "Good afternoon" : "Good evening");
  const firstName = (studentName || "").trim().split(/\s+/)[0] || studentName;
  const totalHours = Math.round((_totalMins / 60) * 10) / 10;
  const examDaysLeft = examPlan?.hours_to_next_exam !== undefined
    ? Math.max(0, Math.ceil(examPlan.hours_to_next_exam / 24)) : null;
  const targetLabel = examPlan?.next_exam
    ? localizeText(lang, lang === "bn" ? examPlan.next_exam.subject_name_bn : (examPlan.next_exam.subject_name_en || examPlan.next_exam.subject_name_bn))
    : L(lang, "টার্গেট পরীক্ষা", "Target Exam");

  // Curved routine path (approved demo): nodes rise, curve, go left, then
  // right again; Buddy stands on (covers) the current node.
  const pathItems: any[] = _blocks;
  const currentIdx = pathItems.findIndex((b) => !completedTaskIds.has(b.id));
  const buddyIdx = currentIdx === -1 ? pathItems.length - 1 : currentIdx;
  buddyTargetRef.current = buddyIdx;
  const buddyShownIdx = buddyDisplayIdx === null ? buddyIdx
    : Math.max(0, Math.min(buddyDisplayIdx, pathItems.length - 1));
  const POS: [number, number][] = [[13,96],[35,56],[57,24],[79,76],[60,300],[38,340],[16,392],[38,600]];
  const nodePos = (i: number): [number, number] => [POS[i % 8][0], POS[i % 8][1] + Math.floor(i / 8) * 760];
  const pathHeight = pathItems.length ? nodePos(pathItems.length - 1)[1] + 200 : 0;
  const smooth = (pts: {x:number;y:number}[]) => {
    if (pts.length < 2) return "";
    let d = `M${pts[0].x} ${pts[0].y}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      d += ` C${(p1.x + (p2.x - p0.x) / 6).toFixed(1)} ${(p1.y + (p2.y - p0.y) / 6).toFixed(1)}, ${(p2.x - (p3.x - p1.x) / 6).toFixed(1)} ${(p2.y - (p3.y - p1.y) / 6).toFixed(1)}, ${p2.x} ${p2.y}`;
    }
    return d;
  };
  const pts = pathItems.map((_, i) => { const [x, y] = nodePos(i); return { x: (x / 100) * pathW, y: y + 22 }; });
  const itemTitle = (item: any) => useRoutine ? localizeText(lang, item.title)
    : (lang === "bn" ? item.chapter_title_bn : localizeText(lang, item.chapter_title_en || item.chapter_title_bn));
  const startItem = (item: any) => {
    if (useRoutine) {
      if (onNavigateTab && item.task_type === "revision") onNavigateTab("revision");
      else if (onNavigateTab && item.task_type === "quiz") onNavigateTab("quiz");
      else setSelectedStudyTask(item);
    } else {
      setSelectedStudyTask({
        id: item.id, subject: item.subject_name_bn,
        title: `${lang === "bn" ? item.subject_name_bn : localizeText(lang, item.subject_name_en || item.subject_name_bn)}: ${lang === "bn" ? item.chapter_title_bn : localizeText(lang, item.chapter_title_en || item.chapter_title_bn)}`,
        task_type: item.task_type === "remaining_syllabus" ? "study" : "revision",
        estimated_minutes: item.duration_minutes,
        status: completedTaskIds.has(item.id) ? "completed" : "pending",
        guidelines: item.why_sheet_reason, chapter_title: item.chapter_title_bn,
        book_title: `${lang === "bn" ? item.subject_name_bn : localizeText(lang, item.subject_name_en || item.subject_name_bn)} (NCTB)`,
        printed_page_start: 1, printed_page_end: 15,
      } as StudyTask);
    }
  };

  return (
    <div className="tb-today tb-editorial-home">
      {/* Style A · Editorial: calm landing-like home, same data/handlers */}
      <header className="tb-home-head">
        <div className="tb-home-head-copy">
          <p className="tb-editorial-eyebrow">{inlineBadgeLabel}</p>
          <h1 className="tb-editorial-title">
            {greeting}{firstName ? `, ${firstName}` : ""}.<br />
            {lang === "bn" ? "আজকের দিনটা সহজ।" : "Today is simple."}
          </h1>
          <p className="tb-editorial-meta">
            {fmtNum(lang, totalHours)} {L(lang, "ঘণ্টা", totalHours === 1 ? "hour" : "hours")} · {fmtNum(lang, totalBlocksCount)} {L(lang, "সেশন", "sessions")} · {completedBlocksCount === 0 ? L(lang, "এখনো কিছু শুরু হয়নি", "nothing done yet") : `${fmtNum(lang, completedBlocksCount)} ${L(lang, "শেষ", "done")}`}
          </p>
          <button
            onClick={handleReplan}
            className="tb-editorial-textlink"
            title={L(lang, "সম্পন্ন কাজ অপরিবর্তিত রেখে নতুন করে শিডিউল তৈরি করুন", "Rebuild the schedule keeping completed work unchanged")}
          >
            <RotateCcw size={14} />
            <span>{lang === "bn" ? "পরিকল্পনা আবার বানাও" : "Replan"}</span>
          </button>
        </div>
        <div className="tb-home-minis">
          <div className="tb-home-mini-row" role="group" aria-label={L(lang, "স্ট্রিক ও টার্গেট পরীক্ষা", "Streak and target exam")}>
            <button type="button" className={`tb-home-mini tb-home-mini--streak${openMini === "streak" ? " is-open" : ""}`} aria-expanded={openMini === "streak"} aria-label={`${L(lang, "দিনের স্ট্রিক", "Day streak")}: ${fmtNum(lang, streakDays)}`} title={L(lang, "দিনের স্ট্রিক", "Day streak")} onClick={() => setOpenMini(openMini === "streak" ? null : "streak")}>
              <Flame size={18} aria-hidden="true" />
              <span>{fmtNum(lang, streakDays)}</span>
            </button>
            <button type="button" className={`tb-home-mini tb-home-mini--target${openMini === "target" ? " is-open" : ""}`} aria-expanded={openMini === "target"} aria-label={examDaysLeft !== null ? `${targetLabel}: ${fmtNum(lang, examDaysLeft)} ${L(lang, "দিন বাকি", "days left")}` : targetLabel} title={targetLabel} onClick={() => setOpenMini(openMini === "target" ? null : "target")}>
              <Target size={18} aria-hidden="true" />
              <span>{examDaysLeft !== null ? `${fmtNum(lang, examDaysLeft)}${L(lang, "দিন", "d")}` : L(lang, "টার্গেট", "Target")}</span>
            </button>
          </div>
          {openMini === "streak" && (
            <p className="tb-home-mini-detail">
              <strong>{isExamMode ? L(lang, "চাপ নেই", "No pressure") : `${fmtNum(lang, streakDays)} ${L(lang, "দিনের স্ট্রিক", "day streak")}`}</strong>
              <span>{isExamMode ? L(lang, "প্রশান্ত মনে রিভিশন করো", "Revise calmly in exam week") : L(lang, "প্রতিদিন একটু করে এগিয়ে যাও", "A little every day adds up")}</span>
            </p>
          )}
          {openMini === "target" && (
            <p className="tb-home-mini-detail">
              <strong>{targetLabel}{examDaysLeft !== null ? ` · ${fmtNum(lang, examDaysLeft)} ${L(lang, "দিন বাকি", "days left")}` : ""}</strong>
              <span>{fmtNum(lang, totalHours)} {L(lang, "ঘণ্টা", totalHours === 1 ? "hour" : "hours")} · {fmtNum(lang, totalBlocksCount)} {L(lang, "সেশন আজ", "sessions today")}</span>
            </p>
          )}
        </div>
      </header>

      {examPlan?.feasibility_warning && (
        <div className="tb-home-path">
          <div className="tb-home-path-head">
            <span className="tb-summary-label"><i className="tb-dot tb-dot--blue" />{L(lang, "পরিকল্পনা", "Your plan")}</span>
            <h2>{L(lang, "সময় কম, পথ বেছে নাও", "Time is tight — choose a path")}</h2>
            <p>{lang === "bn" ? examPlan.feasibility_warning.message_bn : examPlan.feasibility_warning.message_en}</p>
          </div>
          <div className="tb-home-path-options">
            {examPlan.feasibility_warning.options.map((opt) => (
              <button key={opt.id} type="button" onClick={() => setUserChoice(opt.id)} className={`tb-home-path-option${userChoice === opt.id ? " is-chosen" : ""}`} aria-pressed={userChoice === opt.id}>
                <strong>{lang === "bn" ? opt.title_bn : opt.title_en}</strong>
                <span>{lang === "bn" ? opt.description_bn : opt.description_en}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="tb-editorial-progress" aria-label={L(lang, "আজকের রুটিন", "Today's routine")}>
        <div className="tb-editorial-bar"><i style={{ width: `${dailyProgressPct}%` }} /></div>
        <p>{fmtNum(lang, completedBlocksCount)} {L(lang, "এর মধ্যে", "of")} {fmtNum(lang, totalBlocksCount)} {L(lang, "সম্পন্ন", "done")} · {fmtNum(lang, dailyProgressPct)}%</p>
      </div>

      <section className="tb-editorial-routine">
        <h2 className="tb-editorial-heading">
          {isExamMode ? L(lang, "আজকের গ্যাপ মাইক্রো-প্ল্যান", "Today's gap micro-plan") : L(lang, "আজকের রুটিন", "Today's routine")}
        </h2>
        {pathItems.length > 0 && (
          <p className="tb-path-hint">{L(lang, "বাডি বা বৃত্তে ট্যাপ করলেই সেশন শুরু হবে", "Tap Buddy or a circle to start")}</p>
        )}
        {pathItems.length === 0 ? (
          <p className="tb-editorial-empty">{t.student.noTasksToday}</p>
        ) : (
          <div className="tb-pathwrap" ref={pathRef} style={{ height: pathHeight }}>
            <svg className="tb-path-svg" viewBox={`0 0 ${pathW} ${pathHeight}`} aria-hidden="true">
              <path d={smooth(pts)} fill="none" stroke="var(--tb-line-strong)" strokeWidth="1.5" strokeLinecap="round" />
              <path d={smooth(pts.slice(0, buddyIdx + 1))} fill="none" stroke="var(--tb-accent)" strokeWidth="1.5" strokeLinecap="round" opacity="0.55" />
            </svg>
            {pathItems.map((item, i) => {
              const isCompleted = completedTaskIds.has(item.id);
              const isCurrent = i === currentIdx;
              const [x, y] = nodePos(i);
              const title = itemTitle(item);
              const kind = useRoutine
                ? `${localizeText(lang, item.subject)} · ${localizeText(lang, item.task_type)} · ${fmtNum(lang, item.estimated_minutes || 0)} ${L(lang, "মি", "min")}`
                : `${lang === "bn" ? item.subject_name_bn : localizeText(lang, item.subject_name_en || item.subject_name_bn)} · ${item.start_time}–${item.end_time} · ${fmtNum(lang, item.duration_minutes)} ${L(lang, "মি", "min")}`;
              const note = useRoutine ? (item.guidelines ? localizeText(lang, item.guidelines) : "")
                : (item.why_sheet_reason ? (lang === "bn" ? item.why_sheet_reason : (item.why_sheet_reason_en || localizeText(lang, item.why_sheet_reason))) : "");
              return (
                <div key={item.id} className={`tb-step${isCompleted ? " is-done" : ""}${isCurrent ? " is-current" : ""}${i === buddyIdx ? " is-buddy" : ""}${!isCompleted && !isCurrent ? " is-upcoming" : ""}`} style={{ left: `${x}%`, top: y }} onClick={() => startItem(item)}>
                  <button type="button" className="tb-step-circle" onClick={(e) => { e.stopPropagation(); startItem(item); }} aria-label={`${L(lang, "শুরু করো", "Start")}: ${title}`}>
                    {isCurrent ? "" : isCompleted ? "✓" : fmtNum(lang, i + 1)}
                  </button>
                  <div className="tb-step-text">
                    <div className="tb-step-kind">{kind}</div>
                    <div className="tb-step-title">{title}</div>
                  </div>
                </div>
              );
            })}
            {buddyIdx >= 0 && (
              <div
                className="tb-path-buddy"
                role="button"
                tabIndex={0}
                aria-label={`${L(lang, "শুরু করো", "Start")}: ${itemTitle(pathItems[buddyIdx])}`}
                title={itemTitle(pathItems[buddyIdx])}
                style={{ left: `${nodePos(buddyShownIdx)[0]}%`, top: nodePos(buddyShownIdx)[1] + 22 }}
                onClick={() => startItem(pathItems[buddyIdx])}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); startItem(pathItems[buddyIdx]); } }}
              >
                <ThinkBuddyMascot state={todayMascotState} performanceTone={dailyProgressPct >= 75 ? "excellent" : undefined} size={72} customBubble={todayMascotBubble} />
              </div>
            )}
          </div>
        )}
      </section>

    </div>
  );
};
