import React, { useState, useEffect } from "react";
import { TodayPayload, StudyTask } from "@/lib/types";
import { Language, translations, toBengaliDigits, L, fmtNum, localizeText } from "@/lib/i18n";
import { CheckCircle2, Circle, RotateCcw } from "lucide-react";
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

  const _hour = new Date().getHours();
  const greeting = lang === "bn"
    ? (_hour < 12 ? "সুপ্রভাত" : _hour < 17 ? "শুভ দুপুর" : "শুভ সন্ধ্যা")
    : (_hour < 12 ? "Good morning" : _hour < 17 ? "Good afternoon" : "Good evening");
  const firstName = (studentName || "").trim().split(/\s+/)[0] || studentName;
  const totalHours = Math.round((_totalMins / 60) * 10) / 10;

  return (
    <div className="tb-today tb-editorial-home">
      {/* Style A · Editorial: calm landing-like home, same data/handlers */}
      <header className="tb-editorial-hero">
        <div className="tb-editorial-hero-copy">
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
        <div className="tb-editorial-mascot">
          <ThinkBuddyMascot
            state={todayMascotState}
            performanceTone={dailyProgressPct >= 75 ? "excellent" : undefined}
            size={112}
            customBubble={todayMascotBubble}
          />
        </div>
      </header>

      <section className="tb-home-summary" aria-label={L(lang, "আজকের সারসংক্ষেপ", "Today at a glance")}>
        <div className="tb-summary-stat">
          <span className="tb-summary-label"><i className="tb-dot tb-dot--green" />{L(lang, "স্ট্রিক", "Streak")}</span>
          <strong>{isExamMode ? L(lang, "চাপ নেই", "No pressure") : `${fmtNum(lang, streakDays)} ${L(lang, "দিন", "days")}`}</strong>
          <small>{isExamMode ? L(lang, "প্রশান্ত মনে রিভিশন করো", "Revise calmly in exam week") : L(lang, "প্রতিদিন একটু করে এগিয়ে যাও", "A little every day adds up")}</small>
        </div>
        {examPlan && (
          <>
            <div className="tb-summary-stat">
              <span className="tb-summary-label"><i className="tb-dot tb-dot--blue" />{examPlan.next_exam ? localizeText(lang, lang === "bn" ? examPlan.next_exam.subject_name_bn : (examPlan.next_exam.subject_name_en || examPlan.next_exam.subject_name_bn)) : L(lang, "টার্গেট পরীক্ষা", "Target Exam")}</span>
              <strong>{lang === "bn" ? examPlan.gap_summary_line_bn : examPlan.gap_summary_line_en}</strong>
            </div>
            <div className="tb-summary-stat tb-summary-stat--quiet">
              <span className="tb-summary-label">{L(lang, "বিশ্রাম", "Rest")}</span>
              <strong>{lang === "bn" ? `ঘুম ${toBengaliNumber(examPlan.sleep_hours)} ঘণ্টা` : `Sleep ${examPlan.sleep_hours}h`}</strong>
              <small>{lang === "bn" ? `বাফার ${toBengaliNumber(examPlan.buffer_hours)} ঘণ্টা` : `Buffer ${examPlan.buffer_hours}h`}</small>
            </div>
          </>
        )}
      </section>

      {examPlan?.feasibility_warning && (
        <section className="tb-home-path">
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
        </section>
      )}


      <div className="tb-editorial-progress" aria-label={L(lang, "আজকের রুটিন", "Today's routine")}>
        <div className="tb-editorial-bar"><i style={{ width: `${dailyProgressPct}%` }} /></div>
        <p>{fmtNum(lang, completedBlocksCount)} {L(lang, "এর মধ্যে", "of")} {fmtNum(lang, totalBlocksCount)} {L(lang, "সম্পন্ন", "done")} · {fmtNum(lang, dailyProgressPct)}%</p>
      </div>

      <section className="tb-editorial-routine">
        <h2 className="tb-editorial-heading">
          {isExamMode ? L(lang, "আজকের গ্যাপ মাইক্রো-প্ল্যান", "Today's gap micro-plan") : L(lang, "আজকের রুটিন", "Today's routine")}
        </h2>
        <div className="tb-editorial-list">
          {useRoutine ? (
            routineTasks.map((task) => {
              const isCompleted = completedTaskIds.has(task.id);
              return (
                <div key={task.id} className={`tb-editorial-row${isCompleted ? " is-done" : ""}`}>
                  <button onClick={() => handleToggle(task)} className="tb-editorial-check" aria-label={L(lang, "সম্পন্ন হিসেবে চিহ্নিত করুন", "Mark as completed")}>
                    {isCompleted ? <CheckCircle2 size={22} /> : <Circle size={22} />}
                  </button>
                  <div className="tb-editorial-row-main">
                    <div className="tb-editorial-row-title" style={{ textDecoration: isCompleted ? "line-through" : "none" }}>{localizeText(lang, task.title)}</div>
                    <div className="tb-editorial-row-sub">
                      {localizeText(lang, task.subject)} · {fmtNum(lang, task.estimated_minutes || 0)} {L(lang, "মি", "min")} · {localizeText(lang, task.task_type)}
                    </div>
                    {task.guidelines && <p className="tb-editorial-row-note">{localizeText(lang, task.guidelines)}</p>}
                  </div>
                  <button
                    type="button"
                    onClick={() => { if (onNavigateTab && task.task_type === "revision") onNavigateTab("revision"); else if (onNavigateTab && task.task_type === "quiz") onNavigateTab("quiz"); else setSelectedStudyTask(task); }}
                    className="tb-editorial-start"
                  >
                    {isCompleted ? L(lang, "আবার দেখো", "Review") : L(lang, "শুরু করো", "Start")}
                  </button>
                </div>
              );
            })
          ) : examPlan && examPlan.blocks.length > 0 ? (
            examPlan.blocks.map((block) => {
              const isCompleted = completedTaskIds.has(block.id);
              return (
                <div key={block.id} className={`tb-editorial-row${isCompleted ? " is-done" : ""}`}>
                  <button onClick={() => handleToggleBlock(block.id)} className="tb-editorial-check" aria-label={L(lang, "সম্পন্ন হিসেবে চিহ্নিত করুন", "Mark as completed")}>
                    {isCompleted ? <CheckCircle2 size={22} /> : <Circle size={22} />}
                  </button>
                  <div className="tb-editorial-row-main">
                    <div className="tb-editorial-row-title" style={{ textDecoration: isCompleted ? "line-through" : "none" }}>
                      {lang === "bn" ? block.chapter_title_bn : localizeText(lang, block.chapter_title_en || block.chapter_title_bn)}
                    </div>
                    <div className="tb-editorial-row-sub">
                      {lang === "bn" ? block.subject_name_bn : localizeText(lang, block.subject_name_en || block.subject_name_bn)} · {block.start_time}–{block.end_time} ({fmtNum(lang, block.duration_minutes)} {L(lang, "মি", "min")}) · {lang === "bn" ? block.type_chip_bn : (block.type_chip_en || block.type_chip_bn)}
                    </div>
                    {block.why_sheet_reason && (
                      <p className="tb-editorial-row-note">{lang === "bn" ? block.why_sheet_reason : (block.why_sheet_reason_en || localizeText(lang, block.why_sheet_reason))}</p>
                    )}
                    {block.math_exercise_label && (
                      <p className="tb-editorial-row-note">
                        {L(lang, "পাঠ্যবইয়ের অনুশীলন:", "Textbook exercise:")} {localizeText(lang, block.math_exercise_label)} {L(lang, "(নমুনা ৩–৫টি বহুনির্বাচনি ও সৃজনশীল প্রশ্ন)", "(sample 3–5 MCQ & creative questions)")}
                      </p>
                    )}
                    <p className="tb-editorial-row-note">
                      {isCompleted ? L(lang, "আলহামদুলিল্লাহ, এই ব্লক সম্পন্ন হয়েছে!", "This block is complete!") : L(lang, "৫০ মিনিট মনোযোগ + ১০ মিনিট বিরতি", "50 minutes focus + 10 minutes break")}
                    </p>
                  </div>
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
                    className="tb-editorial-start"
                  >
                    {isCompleted ? L(lang, "আবার দেখো", "Review") : L(lang, "শুরু করো", "Start")}
                  </button>
                </div>
              );
            })
          ) : (
            <p className="tb-editorial-empty">{t.student.noTasksToday}</p>
          )}
        </div>
      </section>

    </div>
  );
};
