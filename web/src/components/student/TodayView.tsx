import React, { useState, useEffect } from "react";
import { TodayPayload, StudyTask } from "@/lib/types";
import { Language, translations, toBengaliDigits, L, fmtNum, localizeText } from "@/lib/i18n";
import { MathRenderer } from "@/components/MathRenderer";
import {
  CheckCircle2,
  Circle,
  Flame,
  Calendar,
  Clock,
  BookOpen,
  Play,
  Sparkles,
  RotateCcw,
  AlertTriangle,
  Tag,
  HelpCircle,
  ShieldCheck,
  Check,
} from "lucide-react";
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

  const handleToggleBlock = (blockId: string) => {
    setCompletedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(blockId)) next.delete(blockId);
      else next.add(blockId);

      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(`tb_completed_task_ids_${`${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,"0")}-${String(new Date().getDate()).padStart(2,"0")}`}`, JSON.stringify(Array.from(next)));
          localStorage.setItem("tb_completed_tasks_count", String(next.size));
          window.dispatchEvent(new Event("tb_performance_updated"));
        } catch {}
      }
      return next;
    });
    onToggleTask(blockId, completedTaskIds.has(blockId) ? "pending" : "completed");
  };

  const handleToggle = (task: StudyTask) => {
    const nextStatus: StudyTask["status"] = task.status === "completed" ? "pending" : "completed";
    handleToggleBlock(task.id);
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

  return (
    <div className="tb-today" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* 1. Daily Overview Header with Exam Mode Badge */}
      <div
        className="card tb-today-hero"
        style={{
          background: isExamMode
            ? "var(--tb-highlight-wash)"
            : "var(--tb-surface)",
          border: isExamMode ? "1px solid var(--tb-highlight)" : "1px solid var(--color-border)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "var(--space-3)",
          padding: "var(--space-4) var(--space-6)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-4)" }}>
          <ThinkBuddyMascot
            state={todayMascotState}
            performanceTone={dailyProgressPct >= 75 ? "excellent" : undefined}
            size={68}
            customBubble={todayMascotBubble}
          />
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <Sparkles size={16} style={{ color: isExamMode ? "var(--tb-highlight)" : "var(--color-primary)" }} />
              <span
                style={{
                  fontSize: "var(--text-sm)",
                  fontWeight: 800,
                  color: isExamMode ? "var(--tb-highlight)" : "var(--color-primary)",
                  padding: "2px 8px",
                  borderRadius: "12px",
                  backgroundColor: isExamMode ? "var(--tb-highlight-wash)" : "var(--color-primary-surface)",
                }}
              >
                {inlineBadgeLabel}
              </span>
            </div>
            <div style={{ fontSize: "var(--text-lg)", fontWeight: 800, marginTop: 4 }}>
              {lang === "bn" ? "আজকের পড়াশোনার পরিকল্পনা ও অগ্রগতি" : "Today's Study Plan & Progress"}
            </div>
          </div>
        </div>

        {/* Replan Trigger Button */}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button
            onClick={handleReplan}
            className="btn-secondary touch-target"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              fontSize: "var(--text-base)",
              fontWeight: 700,
              padding: "6px 14px",
              borderRadius: "10px",
              cursor: "pointer",
            }}
            title={L(lang, "সম্পন্ন কাজ অপরিবর্তিত রেখে নতুন করে শিডিউল তৈরি করুন", "Rebuild the schedule keeping completed work unchanged")}
          >
            <RotateCcw size={14} />
            <span>{lang === "bn" ? "পরিকল্পনা আবার বানাও" : "Replan"}</span>
          </button>
        </div>
      </div>

      {/* Routine progress, demo/landing app-card style, synced to today's tasks */}
      <div className="tb-score" style={{ margin: 0 }}>
        <div className="tb-score-row">
          <strong>{L(lang, "আজকের রুটিন", "Today's routine")}</strong>
          <span>{fmtNum(lang, completedBlocksCount)}/{fmtNum(lang, totalBlocksCount)} {L(lang, "সম্পন্ন", "done")} · {fmtNum(lang, dailyProgressPct)}%</span>
        </div>
        <div className="tb-bar"><i style={{ width: `${dailyProgressPct}%` }} /></div>
      </div>

      {/* 2. Top Banner: Suspended Streak Pressure & Next-Exam Countdown */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
          gap: "var(--space-4)",
        }}
      >
        {/* Streak card (Empathetic / Suspended during Exam Week) */}
        <div
          className="card"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--space-4)",
            borderLeft: isExamMode ? "4px solid var(--tb-highlight)" : "4px solid var(--color-warning)",
          }}
        >
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: "var(--radius-full)",
              backgroundColor: isExamMode ? "var(--tb-highlight-wash)" : "var(--color-warning-surface)",
              color: isExamMode ? "var(--tb-highlight)" : "var(--color-warning)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <ShieldCheck size={28} />
          </div>
          <div>
            <div style={{ fontSize: "var(--text-sm)", color: "var(--color-text-muted)", fontWeight: 600 }}>
              {isExamMode ? L(lang, "পরীক্ষার মানসিক স্বস্তি (No Streak Guilt)", "Exam calm (No Streak Guilt)") : t.growthMindset.streakBadge}
            </div>
            <div style={{ fontSize: "var(--text-base)", fontWeight: 800, marginTop: 2 }}>
              {isExamMode
                ? L(lang, "পরীক্ষা সপ্তাহে স্ট্রিকের চাপ নেই • প্রশান্ত মনে রিভিশন করো", "No streak pressure in exam week • revise calmly")
                : lang === "bn" ? `${toBengaliDigits(streakDays)} দিন সক্রিয়` : `${streakDays} days active`}
            </div>
          </div>
        </div>

        {/* Next-Exam Countdown & Explicit Gap Summary Line */}
        {examPlan && (
          <div
            className="card"
            style={{
              display: "flex",
              alignItems: "center",
              gap: "var(--space-4)",
              borderLeft: "4px solid var(--color-day-exam)",
            }}
          >
            <div
              style={{
                width: 52,
                height: 52,
                borderRadius: "var(--radius-full)",
                backgroundColor: "var(--color-primary-surface)",
                color: "var(--color-day-exam)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Calendar size={28} />
            </div>
            <div>
              <div style={{ fontSize: "var(--text-sm)", color: "var(--color-text-muted)", fontWeight: 600 }}>
                {examPlan.next_exam ? localizeText(lang, lang === "bn" ? examPlan.next_exam.subject_name_bn : (examPlan.next_exam.subject_name_en || examPlan.next_exam.subject_name_bn)) : L(lang, "টার্গেট পরীক্ষা", "Target Exam")}
              </div>
              <div style={{ fontSize: "var(--text-lg)", fontWeight: 800, color: "var(--color-text)" }}>
                {lang === "bn" ? examPlan.gap_summary_line_bn : examPlan.gap_summary_line_en}
              </div>
              <div style={{ fontSize: "var(--text-sm)", color: "var(--color-text-muted)", marginTop: 2 }}>
                {lang === "bn" ? `ঘুম: ${toBengaliNumber(examPlan.sleep_hours)} ঘণ্টা • বাফার: ${toBengaliNumber(examPlan.buffer_hours)} ঘণ্টা • ৫০মি পড়া + ১০মি বিরতি` : `Sleep: ${examPlan.sleep_hours} hours • Buffer: ${examPlan.buffer_hours} hours • 50 min study + 10 min break`}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 3. Feasibility Warning Alert & 3 Explicit Choices */}
      {examPlan?.feasibility_warning && (
        <div
          className="card"
          style={{
            borderLeft: "4px solid var(--tb-highlight)",
            backgroundColor: "var(--tb-surface)",
            padding: "var(--space-4)",
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-3)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <AlertTriangle size={18} style={{ color: "var(--tb-highlight)" }} />
            <span style={{ fontSize: "var(--text-sm)", fontWeight: 800, color: "var(--tb-highlight)" }}>
              {lang === "bn" ? examPlan.feasibility_warning.message_bn : examPlan.feasibility_warning.message_en}
            </span>
          </div>

          <div style={{ fontSize: "var(--text-sm)", color: "var(--color-text-secondary)" }}>
            {L(lang, "পরীক্ষার আগে সম্পূর্ণ সিলেবাস শেষ করার জন্য নিচের যেকোনো একটি কৌশল নির্বাচন করুন:", "Choose one strategy to finish the syllabus before the exam:")}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 8 }}>
            {examPlan.feasibility_warning.options.map((opt) => (
              <button
                key={opt.id}
                onClick={() => setUserChoice(opt.id)}
                className="touch-target"
                style={{
                  padding: "10px 14px",
                  borderRadius: "8px",
                  border: userChoice === opt.id ? "2px solid var(--tb-highlight)" : "1px solid var(--color-border)",
                  backgroundColor: userChoice === opt.id ? "var(--tb-highlight-wash)" : "var(--color-surface)",
                  textAlign: "left",
                  cursor: "pointer",
                }}
              >
                <div style={{ fontSize: "var(--text-base)", fontWeight: 800, color: "var(--tb-accent)" }}>{lang === "bn" ? opt.title_bn : opt.title_en}</div>
                <div style={{ fontSize: "var(--text-sm)", color: "var(--color-text-muted)", marginTop: 2 }}>
                  {lang === "bn" ? opt.description_bn : opt.description_en}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 4. Blocks List Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <h2 style={{ fontSize: "var(--text-xl)", fontWeight: 700 }}>
            {isExamMode ? L(lang, "আজকের গ্যাপ মাইক্রো-প্ল্যান ব্লকসমূহ", "Today's Gap Micro-Plan Blocks") : t.student.todayHeader}
          </h2>
          <p style={{ fontSize: "var(--text-sm)", color: "var(--color-text-muted)" }}>
            {lang === "bn"
              ? `সম্পন্ন: ${toBengaliDigits(completedBlocksCount)}/${toBengaliDigits(totalBlocksCount)}টি সেশন • নিট পড়ার সময়: ${toBengaliNumber(useRoutine ? Math.round(routineTasks.reduce((a, t) => a + (t.estimated_minutes || 0), 0) / 6) / 10 : examPlan?.net_study_hours || 0)} ঘণ্টা`
              : `Completed: ${completedBlocksCount}/${totalBlocksCount} sessions • Net study time: ${useRoutine ? Math.round(routineTasks.reduce((a, t) => a + (t.estimated_minutes || 0), 0) / 6) / 10 : examPlan?.net_study_hours || 0} hours`}
          </p>
        </div>
      </div>

      {/* 5. Scheduled Study Blocks with Type Chips & Why-Sheet Explanations */}
      <div className="tb-today-list">
                {useRoutine ? (
          routineTasks.map((task) => {
            const isCompleted = completedTaskIds.has(task.id);
            return (
              <div key={task.id} className="tb-today-task" style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)", opacity: isCompleted ? 0.85 : 1 }}>
                <div style={{ display: "flex", alignItems: "flex-start", gap: "var(--space-3)" }}>
                  <button onClick={() => handleToggle(task)} className="touch-target" style={{ padding: 0, color: isCompleted ? "var(--color-success)" : "var(--color-text-muted)" }} aria-label={L(lang, "সম্পন্ন হিসেবে চিহ্নিত করুন", "Mark as completed")}>
                    {isCompleted ? <CheckCircle2 size={24} /> : <Circle size={24} />}
                  </button>
                  <div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                      <span style={{ backgroundColor: "var(--color-primary-surface)", color: "var(--color-primary)", fontSize: "var(--text-sm)", fontWeight: 700, padding: "2px 8px", borderRadius: "6px" }}>{localizeText(lang, task.subject)}</span>
                      <span style={{ fontSize: "var(--text-sm)", fontWeight: 800, padding: "2px 8px", borderRadius: "6px", backgroundColor: "var(--tb-highlight-wash)", color: "var(--tb-highlight)" }}>{localizeText(lang, task.task_type)}</span>
                      <span style={{ fontSize: "var(--text-sm)", color: "var(--color-text-muted)" }}>{fmtNum(lang, task.estimated_minutes || 0)} {L(lang, "মি", "min")}</span>
                    </div>
                    <h3 style={{ fontSize: "var(--text-base)", fontWeight: 700, marginTop: "var(--space-1)", textDecoration: isCompleted ? "line-through" : "none" }}>{localizeText(lang, task.title)}</h3>
                    {task.guidelines && <p style={{ fontSize: "var(--text-base)", color: "var(--color-text-secondary)", marginTop: 4 }}>{localizeText(lang, task.guidelines)}</p>}
                  </div>
                </div>
                <div>
                  <button type="button" onClick={() => { if (onNavigateTab && task.task_type === "revision") onNavigateTab("revision"); else if (onNavigateTab && task.task_type === "quiz") onNavigateTab("quiz"); else setSelectedStudyTask(task); }} className="btn-primary touch-target" style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", fontSize: "var(--text-sm)", padding: "8px 16px", borderRadius: "var(--radius-md)", fontWeight: 700 }}>
                    <Play size={14} /><span>{isCompleted ? L(lang, "সেশন পর্যালোচনা", "Review session") : L(lang, "পড়া ও অনুশীলন শুরু করুন", "Start study & practice")}</span>
                  </button>
                </div>
              </div>
            );
          })
        ) : examPlan && examPlan.blocks.length > 0 ? (
          examPlan.blocks.map((block) => {
            const isCompleted = completedTaskIds.has(block.id);

            // Chip styling
            let chipBg = "var(--tb-highlight-wash)";
            let chipColor = "var(--tb-highlight)";
            if (block.task_type === "remaining_syllabus") {
              chipBg = "var(--tb-wrong-wash)";
              chipColor = "var(--tb-wrong)"; // Crimson for "বাকি সিলেবাস"
            } else if (block.task_type === "needs_practice") {
              chipBg = "var(--tb-pop-wash)";
              chipColor = "var(--tb-pop)"; // Amber for "আরও অনুশীলন"
            } else if (block.task_type === "formula_pass") {
              chipBg = "var(--tb-accent-wash)";
              chipColor = "var(--tb-accent)"; // Emerald for "ফর্মুলা"
            } else if (block.task_type === "light_review") {
              chipBg = "var(--tb-highlight-wash)";
              chipColor = "var(--tb-highlight)"; // Purple for "হালকা রিভিশন"
            }

            return (
              <div
                key={block.id}
                className="tb-today-task"
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "var(--space-3)",
                  opacity: isCompleted ? 0.85 : 1,
                  backgroundColor: isCompleted ? "var(--color-surface-hover)" : "var(--color-surface)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                  <div style={{ display: "flex", alignItems: "flex-start", gap: "var(--space-3)" }}>
                    <button
                      onClick={() => handleToggleBlock(block.id)}
                      className="touch-target"
                      style={{ padding: 0, color: isCompleted ? "var(--color-success)" : "var(--color-text-muted)" }}
                      aria-label={L(lang, "সম্পন্ন হিসেবে চিহ্নিত করুন", "Mark as completed")}
                    >
                      {isCompleted ? <CheckCircle2 size={24} /> : <Circle size={24} />}
                    </button>

                    <div>
                      {/* Meta Line: Subject, Time, and Type Chip */}
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span
                          style={{
                            backgroundColor: "var(--color-primary-surface)",
                            color: "var(--color-primary)",
                            fontSize: "var(--text-sm)",
                            fontWeight: 700,
                            padding: "2px 8px",
                            borderRadius: "6px",
                          }}
                        >
                          {lang === "bn" ? block.subject_name_bn : localizeText(lang, block.subject_name_en || block.subject_name_bn)}
                        </span>

                        {/* Block Type Chip */}
                        <span
                          style={{
                            backgroundColor: chipBg,
                            color: chipColor,
                            fontSize: "var(--text-sm)",
                            fontWeight: 800,
                            padding: "2px 8px",
                            borderRadius: "6px",
                          }}
                        >
                          {lang === "bn" ? block.type_chip_bn : (block.type_chip_en || block.type_chip_bn)}
                        </span>

                        <span
                          style={{
                            fontSize: "var(--text-sm)",
                            color: "var(--color-text-muted)",
                            display: "flex",
                            alignItems: "center",
                            gap: 4,
                            fontFamily: "monospace",
                          }}
                        >
                          <Clock size={12} />
                          {block.start_time} - {block.end_time} ({fmtNum(lang, block.duration_minutes)} {L(lang, "মি", "min")})
                        </span>
                      </div>

                      <h3
                        style={{
                          fontSize: "var(--text-base)",
                          fontWeight: 700,
                          marginTop: "var(--space-1)",
                          textDecoration: isCompleted ? "line-through" : "none",
                        }}
                      >
                        {lang === "bn" ? block.chapter_title_bn : localizeText(lang, block.chapter_title_en || block.chapter_title_bn)}
                      </h3>
                    </div>
                  </div>
                </div>

                {/* Why-Sheet Pedagogic Reason (Rule 6: Explainability) */}
                {block.why_sheet_reason && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "var(--space-2)",
                      fontSize: "var(--text-base)",
                      color: "var(--color-text-secondary)",
                      backgroundColor: "var(--color-surface-hover)",
                      padding: "var(--space-2) var(--space-3)",
                      borderRadius: "var(--radius-sm)",
                      borderLeft: "3px solid var(--tb-highlight)",
                    }}
                  >
                    <HelpCircle size={14} style={{ color: "var(--tb-highlight)", flexShrink: 0 }} />
                    <span>{lang === "bn" ? block.why_sheet_reason : (block.why_sheet_reason_en || localizeText(lang, block.why_sheet_reason))}</span>
                  </div>
                )}

                {/* Math Exercise Reference if applicable */}
                {block.math_exercise_label && (
                  <div style={{ fontSize: "var(--text-base)", color: "var(--color-primary)", fontWeight: 600 }}>
                     {L(lang, "পাঠ্যবইয়ের অনুশীলন:", "Textbook exercise:")} {localizeText(lang, block.math_exercise_label)} {L(lang, "(নমুনা ৩-৫টি বহুনির্বাচনি ও সৃজনশীল প্রশ্ন)", "(sample 3–5 MCQ & creative questions)")}
                  </div>
                )}

                {/* Action Bar */}
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    paddingTop: "var(--space-2)",
                    borderTop: "1px solid var(--color-border)",
                    flexWrap: "wrap",
                    gap: "var(--space-2)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      const studyTaskAdapter: StudyTask = {
                        id: block.id,
                        subject: block.subject_name_bn,
                        title: `${lang === "bn" ? block.subject_name_bn : localizeText(lang, block.subject_name_en || block.subject_name_bn)}: ${lang === "bn" ? block.chapter_title_bn : localizeText(lang, block.chapter_title_en || block.chapter_title_bn)}`,
                        task_type: block.task_type === "remaining_syllabus" ? "study" : "revision",
                        estimated_minutes: block.duration_minutes,
                        status: isCompleted ? "completed" : "pending",
                        guidelines: block.why_sheet_reason,
                        chapter_title: block.chapter_title_bn,
                        book_title: `${lang === "bn" ? block.subject_name_bn : localizeText(lang, block.subject_name_en || block.subject_name_bn)} (NCTB)`,
                        printed_page_start: 1,
                        printed_page_end: 15,
                      };
                      setSelectedStudyTask(studyTaskAdapter);
                    }}
                    className="btn-primary touch-target"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "var(--space-2)",
                      fontSize: "var(--text-sm)",
                      padding: "8px 16px",
                      borderRadius: "var(--radius-md)",
                      fontWeight: 700,
                    }}
                  >
                    <Play size={14} />
                    <span>
                      {isCompleted ? L(lang, "সেশন পর্যালোচনা", "Review session") : L(lang, "পড়া ও অনুশীলন শুরু করুন", "Start study & practice")}
                    </span>
                  </button>

                  <span style={{ fontSize: "var(--text-sm)", color: "var(--color-text-muted)" }}>
                    {isCompleted ? L(lang, "আলহামদুলিল্লাহ, এই ব্লক সম্পন্ন হয়েছে!", "This block is complete!") : L(lang, "৫০ মিনিট মনোযোগ + ১০ মিনিট বিরতি", "50 minutes focus + 10 minutes break")}
                  </span>
                </div>
              </div>
            );
          })
        ) : (
          <div className="card" style={{ textAlign: "center", padding: "var(--space-8)" }}>
            <p style={{ color: "var(--color-text-muted)" }}>{t.student.noTasksToday}</p>
          </div>
        )}
      </div>
    </div>
  );
};
