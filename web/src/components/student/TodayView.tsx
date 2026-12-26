import React, { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { TodayPayload, StudyTask } from "@/lib/types";
import { Language, translations, toBengaliDigits, L, fmtNum, localizeText } from "@/lib/i18n";
import { CheckCircle2, Circle, RotateCcw, Flame, Target, X } from "lucide-react";
import { AskAiButton } from "@/components/student/AskAiButton";
import { DecodeText } from "@/components/fx/DecodeText";
import { CheckmarkDraw } from "@/components/fx/CheckmarkDraw";
import { DailyNotesCard } from "@/components/student/QuickRevisionCarousel";
import { buildDeepQuestionExplanation } from "@/lib/deep-explanation-engine";
import { StudySessionRoomView } from "@/components/student/StudySessionRoomView";
import { ThinkBuddyMascot, MascotState } from "@/components/student/ThinkBuddyMascot";
import { enqueueCompletedStudySession } from "@/lib/revision-queue-engine";
import { examTimetableEntry } from "@/lib/exam-target";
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

  // Legacy completed ids carried the array index (loop_kind_topic_3);
  // stable ids drop it. Match either so old completions still count.
  const isTaskDone = (id: string) =>
    completedTaskIds.has(id) ||
    Array.from(completedTaskIds).some((x) => x.startsWith(`${id}_`) && /^\d+$/.test(x.slice(id.length + 1)));

  // Backend completion is authoritative: a task the server already
  // marks completed must show done on home even with empty
  // localStorage (new browser / after logout cleared progress keys).
  useEffect(() => {
    const backendDone = (todayData.tasks || [])
      .filter((task: any) => task.status === "completed")
      .map((task: any) => task.id);
    if (!backendDone.length) return;
    setCompletedTaskIds((prev) => {
      if (backendDone.every((id: string) => prev.has(id))) return prev;
      const next = new Set(prev);
      backendDone.forEach((id: string) => next.add(id));
      try {
        const key = `tb_completed_task_ids_${`${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,"0")}-${String(new Date().getDate()).padStart(2,"0")}`}`;
        localStorage.setItem(key, JSON.stringify(Array.from(next)));
      } catch {}
      return next;
    });
  }, [todayData.tasks]);

  // A revision finished on the Revision page ticks today's step in
  // localStorage; re-read it when returning / on performance updates.
  useEffect(() => {
    const reload = () => {
      try {
        const d = new Date();
        const key = `tb_completed_task_ids_${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const stored = JSON.parse(localStorage.getItem(key) || "[]");
        if (Array.isArray(stored)) {
          setCompletedTaskIds((prev) => {
            const next = new Set([...prev, ...stored]);
            return next.size === prev.size ? prev : next;
          });
        }
      } catch {}
    };
    reload();
    window.addEventListener("tb_performance_updated", reload);
    window.addEventListener("tb_study_loop_updated", reload);
    return () => {
      window.removeEventListener("tb_performance_updated", reload);
      window.removeEventListener("tb_study_loop_updated", reload);
    };
  }, []);

  const [selectedStudyTask, setSelectedStudyTask] = useState<StudyTask | null>(null);
  // Daily routine quiz opens a direct-start sheet for that exact topic
  // (never the generic Quiz practice panel).
  const [quizTask, setQuizTask] = useState<StudyTask | null>(null);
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
  const [buddyMoving, setBuddyMoving] = useState(false);
  useEffect(() => {
    const target = buddyTargetRef.current;
    if (target === null || target < 0) return;
    if (buddyDisplayIdx === null || buddyDisplayIdx === target) {
      try { sessionStorage.setItem(buddyStorageKey, String(target)); } catch {}
      if (buddyDisplayIdx === null) setBuddyDisplayIdx(target);
      return;
    }
    setBuddyMoving(true);
    const timer = setTimeout(() => {
      setBuddyDisplayIdx(target);
      try { sessionStorage.setItem(buddyStorageKey, String(target)); } catch {}
    }, 140);
    const stop = setTimeout(() => setBuddyMoving(false), 140 + 1250);
    return () => { clearTimeout(timer); clearTimeout(stop); };
  });
  // Bottom Note/Progress split: drag to resize, persisted, dblclick resets.
  const [bottomRatio, setBottomRatio] = useState<number>(() => {
    if (typeof window !== "undefined") {
      try {
        const v = parseFloat(localStorage.getItem("tb_home_bottom_ratio") || "");
        if (v >= 0.3 && v <= 0.7) return v;
      } catch {}
    }
    return 0.5;
  });
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const saveBottomRatio = useCallback((r: number) => {
    const clamped = Math.max(0.3, Math.min(0.7, r));
    setBottomRatio(clamped);
    try { localStorage.setItem("tb_home_bottom_ratio", String(clamped)); } catch {}
  }, []);
  const onBottomDrag = useCallback((e: React.PointerEvent) => {
    const box = bottomRef.current?.getBoundingClientRect();
    if (!box || box.width < 700) return;
    e.preventDefault();
    const move = (ev: PointerEvent) => saveBottomRatio((ev.clientX - box.left) / box.width);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }, [saveBottomRatio]);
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
    const entry = examTimetableEntry();
    return entry ? [entry] : [];
  });

  const [syllabusList, setSyllabusList] = useState<SubjectSyllabusInput[]>(() => {
    try {
      const topics = JSON.parse(localStorage.getItem("tb_study_loop_topics") || localStorage.getItem("tb_study_loop_scores") || "[]");
      const bySubject = new Map<string, any>();
      (Array.isArray(topics) ? topics : []).forEach((t: any) => {
        const slug = String(t.subject_slug || t.subject || "study");
        if (!bySubject.has(slug)) bySubject.set(slug, { subject_slug: slug, subject_name_bn: t.subject_name_bn || t.subject, subject_name_en: t.subject_name_en, has_remaining_syllabus: false, chapters: [] });
        const num = Number(String(t.id || "").match(/-(\d+)$/)?.[1]) || bySubject.get(slug).chapters.length + 1;
        const status = t.mark === "done" ? "covered" : t.mark === "shaky" ? "partly" : "left";
        if (status !== "covered") bySubject.get(slug).has_remaining_syllabus = true;
        bySubject.get(slug).chapters.push({
          number: num, title_bn: t.title_bn || t.title, title_en: t.title_en, status,
          estimated_hours: 2.0, mastery_score: Math.min(1, Math.max(0, (t.score || 0) / 100)),
          why_sheet_reason: t.answered ? `${t.correct}/${t.answered} correct` : undefined,
        });
      });
      return Array.from(bySubject.values());
    } catch { return []; }
  });

  const [openMini, setOpenMini] = useState<"streak" | "target" | null>(null);
  const [replanState, setReplanState] = useState<"idle" | "busy" | "done" | "error">("idle");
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
        const storedTopics = localStorage.getItem("tb_study_loop_topics");
        if (!storedTopics) {
          const storedSyl = localStorage.getItem("tb_exam_syllabus");
          if (storedSyl) activeSyl = JSON.parse(storedSyl);
        }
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

  // Replan: rebuild today's routine from the study-loop source of truth.
  // The old handler only regenerated the local exam plan, but when routine
  // tasks exist the path renders those tasks and ignores examPlan -- so the
  // click changed invisible state and looked dead. Now: refetch the loop
  // (backend rebuilds the routine from latest scores/marks), persist it and
  // notify the page, which re-reads today's tasks onto the path. Completed
  // work stays completed (completed ids are kept separately). With no
  // setup/routine yet, open Syllabus & Routine so the student can plan.
  const handleReplan = async () => {
    if (replanState === "busy") return;
    setReplanState("busy");
    try {
      const todayStr = `${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,"0")}-${String(new Date().getDate()).padStart(2,"0")}`;
      setExamPlan(generateExamModeDayPlan({
        targetDate: todayStr,
        timetable,
        syllabus: syllabusList,
        studentDailyHours: (typeof window !== "undefined" ? parseFloat(localStorage.getItem("tb_daily_hours") || "") : NaN) || Math.max(0.5, (todayData.remaining_minutes || 120) / 60),
        userChoice,
        frozenCompletedBlocks: examPlan?.blocks,
        now: new Date(),
      }));
      if (!studentId) {
        if (onNavigateTab) { onNavigateTab("onboarding"); setReplanState("idle"); return; }
        throw new Error("no student");
      }
      const res = await fetch(`/api/proxy/students/${studentId}/study-loop`,
        { credentials: "same-origin", signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`study-loop ${res.status}`);
      const json = await res.json().catch(() => null);
      if (!json?.routine?.[0]?.tasks?.length) {
        // No routine setup yet: Replan means go set one up.
        if (onNavigateTab) { onNavigateTab("onboarding"); setReplanState("idle"); return; }
        throw new Error("no routine");
      }
      const { storeLoopPayload } = await import("@/lib/routine-sync");
      storeLoopPayload(json);
      // Page listens for this and re-reads today's tasks onto the path,
      // even when the rebuilt payload happens to be identical.
      window.dispatchEvent(new Event("tb_study_loop_updated"));
      setReplanState("done");
      setTimeout(() => setReplanState((s) => (s === "done" ? "idle" : s)), 5000);
    } catch {
      setReplanState("error");
    }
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

  const routineTasks = todayData.tasks || [];
  const useRoutine = routineTasks.length > 0;
  const completedBlocksCount = Math.min(
    useRoutine
      ? routineTasks.filter((t) => isTaskDone(t.id)).length
      : (examPlan?.blocks || []).filter((b) => isTaskDone(b.id)).length,
    (useRoutine ? routineTasks.length : examPlan?.blocks.length) || 0
  );
  const totalBlocksCount = (useRoutine ? routineTasks.length : examPlan?.blocks.length) || 1;
  // Progress weighted by minutes, not task count (many 10-min tasks done
  // must not show high % while most minutes remain).
  const _blocks: any[] = useRoutine ? routineTasks : (examPlan?.blocks || []);
  const _totalMins = _blocks.reduce((a, b) => a + (b.estimated_minutes || b.duration_minutes || 0), 0);
  const _plannedDoneMins = _blocks.filter((b) => isTaskDone(b.id))
    .reduce((a, b) => a + (b.estimated_minutes || b.duration_minutes || 0), 0);
  // Actual studied minutes only: finishing a 45-min task in 14s must
  // not credit 45 minutes (audit). Same source Progress reads.
  const _doneMins = typeof window !== "undefined"
    ? Math.min(_totalMins || 0, parseInt(localStorage.getItem("tb_study_minutes_today") || "0", 10) || 0)
    : 0;
  const dailyProgressPct = completedBlocksCount === 0 ? 0 : _totalMins > 0 ? Math.round((_doneMins / _totalMins) * 100)
    : Math.round((completedBlocksCount / Math.max(1, totalBlocksCount)) * 100);
  const todayMascotState: MascotState =
    dailyProgressPct >= 75 ? "happy" : completedBlocksCount > 0 ? "idle" : "idle";
  const todayMascotBubble =
    dailyProgressPct === 100
      ? (lang === "bn" ? "আজকের সব পড়া শেষ! সাবাশ! " : "All today's study done! Bravo! ")
      : completedBlocksCount > 0
        ? (lang === "bn"
            ? `সেশন ${toBengaliDigits(completedBlocksCount)} শেষ! চলো সেশন ${toBengaliDigits(completedBlocksCount + 1)} শুরু করি!`
            : `Session ${completedBlocksCount} done! Let's start session ${completedBlocksCount + 1}!`)
        : isExamMode
          ? (lang === "bn" ? "শান্ত মনে শুরু করো, আমি সাথে আছি! " : "Start calm, I'm with you! ")
          : (lang === "bn" ? "আজকের প্রথম সেশন শুরু করো! " : "Let's start today's first session! ");

  const _hour = new Date().getHours();
  const greeting = lang === "bn"
    ? (_hour < 12 ? "সুপ্রভাত" : _hour < 17 ? "শুভ দুপুর" : "শুভ সন্ধ্যা")
    : (_hour < 12 ? "Good morning" : _hour < 17 ? "Good afternoon" : "Good evening");
  const rawFirstName = (studentName || "").trim().split(/\s+/)[0] || studentName;
  // Demo account name is stored in Bangla; keep greeting language consistent.
  const firstName = lang === "en" && rawFirstName === "ডেমো" ? "Demo"
    : lang === "bn" && rawFirstName === "Demo" ? "ডেমো" : rawFirstName;
  const totalHours = Math.round((_totalMins / 60) * 10) / 10;
  const examDaysLeft = todayData.exam_countdown?.exam_date
    ? todayData.exam_countdown.days_left
    : examPlan?.next_exam && examPlan?.hours_to_next_exam !== undefined
      ? Math.max(0, Math.ceil(examPlan.hours_to_next_exam / 24)) : null;
  const targetLabel = todayData.exam_countdown?.exam_date && todayData.exam_countdown.exam_name
    ? localizeText(lang, todayData.exam_countdown.exam_name)
    : examPlan?.next_exam
    ? localizeText(lang, lang === "bn" ? examPlan.next_exam.subject_name_bn : (examPlan.next_exam.subject_name_en || examPlan.next_exam.subject_name_bn))
    : L(lang, "টার্গেট পরীক্ষা", "Target Exam");

  // Curved routine path (approved demo): nodes rise, curve, go left, then
  // right again; Buddy stands on (covers) the current node.
  const pathItems: any[] = _blocks;
  const currentIdx = pathItems.findIndex((b) => !isTaskDone(b.id));
  const buddyIdx = currentIdx === -1 ? pathItems.length - 1 : currentIdx;
  buddyTargetRef.current = buddyIdx;
  const buddyShownIdx = buddyDisplayIdx === null ? buddyIdx
    : Math.max(0, Math.min(buddyDisplayIdx, pathItems.length - 1));
  // Phone geometry: wider x-steps + taller y-steps so 104px labels
  // never collide (desktop spacing overlaps labels at 360-430px).
  const isNarrowPath = pathW > 0 && pathW < 560;
  const POS: [number, number][] = isNarrowPath
    ? [[18,118],[50,58],[82,118],[50,238],[18,358],[50,478],[82,598],[50,718]]
    : [[9,110],[36,58],[63,14],[90,86],[66,300],[38,352],[10,420],[38,640]];
  const cycleH = isNarrowPath ? 780 : 790;
  const nodePos = (i: number): [number, number] => [POS[i % 8][0], POS[i % 8][1] + Math.floor(i / 8) * cycleH];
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
  const pts = pathItems.map((_, i) => { const [x, y] = nodePos(i); return { x: (x / 100) * pathW, y: y + 28 }; });
  const itemTitle = (item: any) => useRoutine ? localizeText(lang, item.title)
    : (lang === "bn" ? item.chapter_title_bn : localizeText(lang, item.chapter_title_en || item.chapter_title_bn));
  const startItem = (item: any) => {
    if (useRoutine) {
      if (onNavigateTab && item.task_type === "revision") onNavigateTab("revision");
      else if (item.task_type === "homework") {
        try { localStorage.setItem("tb_practice_initial_mode", "written"); } catch {}
        if (onNavigateTab) onNavigateTab("practice"); else setSelectedStudyTask(item);
      }
      else if (item.task_type === "quiz") setQuizTask(item);
      else setSelectedStudyTask(item);
    } else {
      setSelectedStudyTask({
        id: item.id, subject: item.subject_name_bn,
        title: `${lang === "bn" ? item.subject_name_bn : localizeText(lang, item.subject_name_en || item.subject_name_bn)}: ${lang === "bn" ? item.chapter_title_bn : localizeText(lang, item.chapter_title_en || item.chapter_title_bn)}`,
        task_type: item.task_type === "remaining_syllabus" ? "study" : "revision",
        estimated_minutes: item.duration_minutes,
        status: isTaskDone(item.id) ? "completed" : "pending",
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
          <h1 className="tb-editorial-title">
            <DecodeText text={`${greeting}${firstName ? `, ${firstName}` : ""}.`} />
          </h1>
          <p className="tb-editorial-meta">
            {fmtNum(lang, totalHours)} {L(lang, "ঘণ্টা", totalHours === 1 ? "hour" : "hours")} · {fmtNum(lang, totalBlocksCount)} {L(lang, "সেশন", "sessions")} · {completedBlocksCount === 0 ? L(lang, "এখনো কিছু শুরু হয়নি", "nothing done yet") : `${fmtNum(lang, completedBlocksCount)} ${L(lang, "শেষ", "done")}`}
          </p>
        </div>
        <div className="tb-home-minis">
          <div className="tb-home-mini-row" role="group" aria-label={L(lang, "স্ট্রিক ও টার্গেট পরীক্ষা", "Streak and target exam")}>
            <button
              type="button"
              onClick={handleReplan}
              disabled={replanState === "busy"}
              aria-busy={replanState === "busy"}
              className={`tb-home-mini tb-home-mini--replan${replanState === "busy" ? " is-busy" : ""}`}
              title={L(lang, "সম্পন্ন কাজ অপরিবর্তিত রেখে নতুন করে শিডিউল তৈরি করুন", "Rebuild the schedule keeping completed work unchanged")}
            >
              <RotateCcw size={16} aria-hidden="true" />
              <span>{replanState === "busy"
                ? L(lang, "বানাচ্ছি…", "Replanning…")
                : lang === "bn" ? "পরিকল্পনা আবার বানাও" : "Replan"}</span>
            </button>
            <button type="button" className={`tb-home-mini tb-home-mini--streak${openMini === "streak" ? " is-open" : ""}`} aria-expanded={openMini === "streak"} aria-label={`${L(lang, "দিনের স্ট্রিক", "Day streak")}: ${fmtNum(lang, streakDays)}`} title={L(lang, "দিনের স্ট্রিক", "Day streak")} onClick={() => setOpenMini(openMini === "streak" ? null : "streak")}>
              <Flame size={18} aria-hidden="true" />
              <span>{fmtNum(lang, streakDays)}</span>
            </button>
            <button type="button" className={`tb-home-mini tb-home-mini--target${openMini === "target" ? " is-open" : ""}`} aria-expanded={openMini === "target"} aria-label={examDaysLeft !== null ? `${targetLabel}: ${fmtNum(lang, examDaysLeft)} ${L(lang, "দিন বাকি", "days left")}` : targetLabel} title={targetLabel} onClick={() => setOpenMini(openMini === "target" ? null : "target")}>
              <Target size={18} aria-hidden="true" />
              <span>{examDaysLeft !== null ? `${fmtNum(lang, examDaysLeft)}${L(lang, "দিন", "d")}` : L(lang, "টার্গেট", "Target")}</span>
            </button>
          </div>
          {(replanState === "done" || replanState === "error") && (
            <p className={`tb-home-replan-status is-${replanState}`} role="status" aria-live="polite">
              {replanState === "done"
                ? L(lang, "আজকের রুটিন নতুন করে বানানো হয়েছে ✓", "Today's routine rebuilt ✓")
                : L(lang, "রুটিন বানানো যায়নি — আবার চেষ্টা করো", "Couldn't rebuild the routine — tap Replan to retry")}
            </p>
          )}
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

      <div className="tb-home-cols">
      <div className="tb-home-progresswrap">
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
        <p>{lang === "bn" ? `${fmtNum(lang, totalBlocksCount)} এর মধ্যে ${fmtNum(lang, completedBlocksCount)} সম্পন্ন` : `${completedBlocksCount} of ${totalBlocksCount} done`} · {fmtNum(lang, dailyProgressPct)}%</p>
      </div>

      </div>
      <section className="tb-editorial-routine" aria-label={isExamMode ? L(lang, "আজকের গ্যাপ মাইক্রো-প্ল্যান", "Today's gap micro-plan") : L(lang, "আজকের রুটিন", "Today's routine")}>
        {pathItems.length === 0 ? (
          <p className="tb-editorial-empty">{t.student.noTasksToday}</p>
        ) : (
          <div className="tb-pathwrap" ref={pathRef} style={{ height: pathHeight }}>
            <svg className="tb-path-svg" viewBox={`0 0 ${pathW} ${pathHeight}`} aria-hidden="true">
              <path d={smooth(pts)} fill="none" stroke="var(--tb-trail)" strokeWidth="4" strokeLinecap="round" strokeDasharray="0.1 11" />
              <path d={smooth(pts.slice(0, buddyIdx + 1))} fill="none" stroke="var(--tb-accent)" strokeWidth="4" strokeLinecap="round" strokeDasharray="0.1 11" opacity="0.75" />
            </svg>
            {pathItems.map((item, i) => {
              const isCompleted = isTaskDone(item.id);
              const isCurrent = i === currentIdx;
              const [x, y] = nodePos(i);
              const title = itemTitle(item);
              const kind = useRoutine
                ? `${localizeText(lang, item.subject)} · ${localizeText(lang, item.task_type)} · ${fmtNum(lang, item.estimated_minutes || 0)} ${L(lang, "মি", "min")}`
                : `${lang === "bn" ? item.subject_name_bn : localizeText(lang, item.subject_name_en || item.subject_name_bn)} · ${item.start_time}–${item.end_time} · ${fmtNum(lang, item.duration_minutes)} ${L(lang, "মি", "min")}`;
              const note = useRoutine ? (item.guidelines ? localizeText(lang, item.guidelines) : "")
                : (item.why_sheet_reason ? (lang === "bn" ? item.why_sheet_reason : (item.why_sheet_reason_en || localizeText(lang, item.why_sheet_reason))) : "");
              const discType = useRoutine ? item.task_type : (item.task_type === "remaining_syllabus" ? "study" : "revision");
              // Ring progress: done = full, upcoming = empty (faint track).
              // No per-session progress is persisted, so the current node's
              // arc shows today's overall completion proportion -- honest
              // day progress, not faked per-session precision.
              const ringFrac = isCompleted ? 1 : isCurrent ? dailyProgressPct / 100 : 0;
              const ringC = 2 * Math.PI * 33;
              return (
                <div key={item.id} data-type={discType} className={`tb-step${isCompleted ? " is-done" : ""}${isCurrent ? " is-current" : ""}${i === buddyShownIdx ? " is-buddy" : ""}${!isCompleted && !isCurrent ? " is-upcoming" : ""}`} style={{ left: `${x}%`, top: y }} onClick={() => startItem(item)}>
                  <button type="button" className="tb-step-circle" onClick={(e) => { e.stopPropagation(); startItem(item); }} aria-label={`${L(lang, "শুরু করো", "Start")}: ${title}`}>
                    <svg className="tb-step-ring" viewBox="0 0 72 72" aria-hidden="true">
                      <circle className="tb-ring-track" cx="36" cy="36" r="33" />
                      <circle className="tb-ring-arc" cx="36" cy="36" r="33" strokeLinecap="round" strokeDasharray={`${(ringC * Math.max(ringFrac, 0.001)).toFixed(1)} ${ringC.toFixed(1)}`} />
                    </svg>
                    <span className="tb-step-num">{isCurrent ? "" : isCompleted ? <CheckmarkDraw size={20} /> : fmtNum(lang, i + 1)}</span>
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
                className={`tb-path-buddy${buddyMoving ? " is-walking" : ""}`}
                role="button"
                tabIndex={0}
                aria-label={`${L(lang, "শুরু করো", "Start")}: ${itemTitle(pathItems[buddyIdx])}`}
                title={itemTitle(pathItems[buddyIdx])}
                style={{ left: `${nodePos(buddyShownIdx)[0]}%`, top: nodePos(buddyShownIdx)[1] + 28 }}
                onClick={() => startItem(pathItems[buddyIdx])}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); startItem(pathItems[buddyIdx]); } }}
              >
                <ThinkBuddyMascot state={todayMascotState} performanceTone={dailyProgressPct >= 75 ? "excellent" : undefined} size={84} showBubble={!buddyMoving} customBubble={todayMascotBubble} lang={lang} />
              </div>
            )}
          </div>
        )}
      </section>
      </div>

      {/* Bottom of home: quick-revision entry (full carousel lives on
          the Revision page), then Today's Note last. */}
      <div
        className="tb-home-bottom"
        ref={bottomRef}
        style={{ "--tb-bottom-ratio": bottomRatio } as React.CSSProperties}
      >
      <div className="tb-home-bottom-main">
      <button
        type="button"
        className="tb-home-rev-entry tb-neu"
        onClick={() => onNavigateTab?.("revision")}
      >
        <span>
          {L(lang, "আজকের পড়া শেষ? ঝটপট রিভিশন দাও", "Finished today's study? Quick revision")}
        </span>
        <span aria-hidden="true">→</span>
      </button>
      <DailyNotesCard
        lang={lang}
        routineTopics={pathItems.map((item: any) => ({
          subject: useRoutine ? localizeText(lang, item.subject) : (lang === "bn" ? item.subject_name_bn : localizeText(lang, item.subject_name_en || item.subject_name_bn)),
          title: itemTitle(item),
          guidelines: useRoutine ? (item.guidelines ? localizeText(lang, item.guidelines) : "") : (item.why_sheet_reason ? (lang === "bn" ? item.why_sheet_reason : (item.why_sheet_reason_en || localizeText(lang, item.why_sheet_reason))) : ""),
          task_type: item.task_type,
        }))}
      />
      </div>
      <div
        className="tb-home-bottom-drag"
        role="separator"
        aria-orientation="vertical"
        aria-label={L(lang, "নোট ও অগ্রগতির আকার বদলাও", "Resize notes and progress")}
        tabIndex={0}
        title={L(lang, "টেনে আকার বদলাও · ডাবল-ক্লিকে রিসেট", "Drag to resize · double-click to reset")}
        onPointerDown={onBottomDrag}
        onDoubleClick={() => saveBottomRatio(0.5)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") { e.preventDefault(); saveBottomRatio(bottomRatio - 0.03); }
          if (e.key === "ArrowRight") { e.preventDefault(); saveBottomRatio(bottomRatio + 0.03); }
        }}
      ><i /></div>
      <aside className="tb-home-progress-card tb-neu" aria-label={L(lang, "আজকের অগ্রগতি", "Today's progress")}>
        <h2>{L(lang, "আজকের অগ্রগতি", "Today's progress")}</h2>
        <div className="tb-home-progress-big">{fmtNum(lang, dailyProgressPct)}%</div>
        <div className="tb-editorial-bar"><i style={{ width: `${dailyProgressPct}%` }} /></div>
        <ul>
          <li><span>{L(lang, "সেশন শেষ", "Sessions done")}</span><strong>{fmtNum(lang, completedBlocksCount)}/{fmtNum(lang, totalBlocksCount)}</strong></li>
          <li><span>{L(lang, "পড়া হয়েছে", "Studied")}</span><strong>{fmtNum(lang, _doneMins)} {L(lang, "মি", "min")}</strong></li>
          <li><span>{L(lang, "বাকি", "Remaining")}</span><strong>{fmtNum(lang, Math.max(0, _totalMins - _doneMins))} {L(lang, "মি", "min")}</strong></li>
          <li><span>{L(lang, "স্ট্রিক", "Streak")}</span><strong>{fmtNum(lang, streakDays)} {L(lang, "দিন", streakDays === 1 ? "day" : "days")}</strong></li>
          {examDaysLeft !== null && <li><span>{targetLabel}</span><strong>{fmtNum(lang, examDaysLeft)} {L(lang, "দিন বাকি", "days left")}</strong></li>}
        </ul>
        <button type="button" className="tb-home-progress-link" onClick={() => onNavigateTab?.("progress")}>
          {L(lang, "সব অগ্রগতি দেখো", "See all progress")} →
        </button>
      </aside>
      </div>

      {quizTask && (
        <DailyQuizSheet
          studentId={studentId}
          task={quizTask}
          lang={lang}
          onClose={(completed, score, seconds) => {
            const doneTask = quizTask;
            setQuizTask(null);
            if (completed && doneTask) {
              handleStudySessionComplete(doneTask.id, Math.max(60, seconds), "", score);
            }
          }}
        />
      )}
    </div>
  );
};


interface DailyQuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  subject?: string;
  chapter?: string;
  level?: string;
}

/**
 * Daily routine quiz: tapping a quiz node on the home path opens this
 * sheet with the topic already selected. Level is always mixed
 * (easy + medium + hard) -- the topic-questions endpoint takes no level
 * filter, so the bank set is naturally mixed. The generic Quiz panel
 * stays for free practice only. Explanations are the pre-added generic
 * ones (zero tokens); Ask AI is opt-in per question. Submitting
 * propagates the score to the study-loop topic (70/30) and, on close,
 * marks the routine task complete so Buddy glides to the next node.
 */
const DailyQuizSheet: React.FC<{
  studentId?: string;
  task: StudyTask;
  lang: Language;
  onClose: (completed: boolean, score: number, seconds: number) => void;
}> = ({ studentId, task, lang, onClose }) => {
  const bn = lang === "bn";
  const [phase, setPhase] = useState<"intro" | "quiz" | "result">("intro");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [questions, setQuestions] = useState<DailyQuizQuestion[]>([]);
  const [scope, setScope] = useState("");
  const [scopeCounts, setScopeCounts] = useState<Record<string, number>>({});
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [score, setScore] = useState(0);
  const [validation, setValidation] = useState<string | null>(null);
  const startedAtRef = useRef<number>(Date.now());
  const submittedRef = useRef(false);

  const chapterTitle = task.chapter_title
    || (task.title.includes("—") ? task.title.split("—").slice(1).join("—").trim() : task.title);
  const topicLabel = localizeText(lang, task.title);
  const subjectLabel = localizeText(lang, task.subject);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const { apiClient } = await import("@/lib/api-client");
      const { storedClassLevel } = await import("@/lib/qbank-subjects");
      const r = await apiClient.getTopicQuestions({
        subject: task.subject,
        chapter: chapterTitle,
        classLevel: storedClassLevel(),
        language: bn ? "bn" : "en",
        limit: 20,
      });
      const items = Array.isArray(r?.items) ? r.items : [];
      setScope(r?.matched_scope || "");
      setScopeCounts(r?.scope_counts || {});
      setQuestions(items.map((q: any) => ({
        id: String(q.id),
        question: q.question,
        options: q.options || [],
        correctIndex: q.correct_index,
        explanation: q.explanation || "",
        subject: q.subject || task.subject,
        chapter: q.chapter || chapterTitle,
        level: q.level,
      })));
      if (items.length === 0) {
        setLoadError(bn
          ? "এই টপিকের জন্য এখনো প্রশ্ন ব্যাংকে নেই। পরে আবার চেষ্টা করো।"
          : "No questions for this topic in the bank yet. Please try again later.");
      }
    } catch (e: any) {
      setLoadError(e?.message || (bn ? "প্রশ্ন লোড হয়নি। আবার চেষ্টা করো।" : "Questions did not load. Please retry."));
    } finally {
      setLoading(false);
    }
  }, [task, chapterTitle, bn]);

  useEffect(() => { load(); }, [load]);

  const close = useCallback(() => {
    onClose(submittedRef.current, score, Math.round((Date.now() - startedAtRef.current) / 1000));
  }, [onClose, score]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  const answeredCount = questions.filter((q) => answers[q.id] !== undefined).length;
  const levelCounts = questions.reduce<Record<string, number>>((acc, q) => {
    if (q.level) acc[q.level] = (acc[q.level] || 0) + 1;
    return acc;
  }, {});
  const exactChapter = scope.startsWith("chapter") || scope.startsWith("exact-chapter");
  const exactCount = Object.entries(scopeCounts)
    .filter(([k]) => k.startsWith("chapter") || k.startsWith("exact-chapter"))
    .reduce((a, [, v]) => a + (Number(v) || 0), 0);
  const mixedCount = Math.max(0, questions.length - exactCount);

  const propagateScore = async (finalScore: number) => {
    try {
      localStorage.setItem("tb_last_quiz_result", JSON.stringify({
        score: finalScore, total: questions.length,
        percentage: Math.round((finalScore / Math.max(1, questions.length)) * 100),
        subject: task.subject, chapter: task.title, timestamp: new Date().toISOString(),
      }));
      window.dispatchEvent(new Event("tb_performance_updated"));
      if (!studentId) return;
      const topics = JSON.parse(localStorage.getItem("tb_study_loop_topics") || "[]");
      const loopId = task.id.startsWith("loop_") ? task.id.slice(5).replace(/^(study|revision|quiz|homework)_/, "").replace(/_\d+$/, "") : "";
      const norm = (x: any) => String(x || "").toLowerCase().replace(/[^a-z0-9\u0980-\u09ff]+/g, " ").trim();
      const topic = topics.find((t: any) => t.id === loopId)
        || topics.find((t: any) => norm(task.title).includes(norm(t.title)) && norm(t.title).length > 2)
        || topics.find((t: any) => norm(t.subject) === norm(task.subject));
      if (!topic) return;
      const { csrfHeaders } = await import("@/lib/api-client");
      const res = await fetch(`/api/proxy/students/${studentId}/study-loop/attempts`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await csrfHeaders()) },
        body: JSON.stringify({
          topic_id: topic.id, kind: "quiz",
          attempt_id: `daily-${task.id}-${new Date().toISOString().slice(0, 10)}`,
          questions: questions.map((q) => ({
            correct: answers[q.id] === q.correctIndex,
            question_id: q.id,
            subject: q.subject || task.subject,
            chapter: q.chapter || chapterTitle,
            stem: (q.question || "").slice(0, 500),
          })),
        }),
      });
      if (res.ok) {
        const json = await res.json().catch(() => null);
        if (json?.topics) {
          localStorage.setItem("tb_study_loop_scores", JSON.stringify(json.topics));
          const { storeLoopPayload } = await import("@/lib/routine-sync");
          storeLoopPayload(json);
        }
        window.dispatchEvent(new Event("tb_study_loop_updated"));
        window.dispatchEvent(new Event("tb_performance_updated"));
      }
    } catch {}
  };

  const submit = () => {
    if (answeredCount === 0) {
      setValidation(bn ? "ফলাফল দেখতে অন্তত ১টি প্রশ্নের উত্তর দাও!" : "Answer at least 1 question to see your result!");
      return;
    }
    const finalScore = questions.filter((q) => answers[q.id] === q.correctIndex).length;
    setScore(finalScore);
    submittedRef.current = true;
    setPhase("result");
    propagateScore(finalScore);
  };

  const scorePct = questions.length ? Math.round((score / questions.length) * 100) : 0;
  const buddyState: MascotState = phase === "result"
    ? scorePct >= 60 ? "happy" : scorePct >= 40 ? "idle" : "sad"
    : "thinking";
  const buddyBubble = phase === "result"
    ? scorePct >= 60
      ? (bn ? "দারুণ! সাবাশ! 🌟" : "Great job! 🌟")
      : scorePct >= 40
        ? (bn ? "ভালো চেষ্টা! ব্যাখ্যাগুলো দেখো" : "Good try! Check the explanations")
        : (bn ? "মন খারাপ কোরো না, ব্যাখ্যা দেখে শিখে নাও" : "Don't feel bad — learn from the explanations")
    : answeredCount === 0
      ? (bn ? "ভাবো, তুমি পারবে!" : "Think — you've got this!")
      : (bn ? `${fmtNum(lang, answeredCount)}টা হয়েছে, এগিয়ে যাও!` : `${answeredCount} done, keep going!`);

  // Portal to <body>: escapes the app shell stacking context so the
  // full-screen quiz truly covers sidebar/header/bottom-nav on desktop
  // and mobile (verified gap 2026-12-23: shell stayed visible).
  useEffect(() => {
    if (phase === "intro") return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [phase]);

  const sheet = (
    <div className={`tb-quizsheet-backdrop${phase !== "intro" ? " is-fullscreen" : ""}`} role="dialog" aria-modal="true" aria-label={topicLabel} onClick={phase === "intro" ? close : undefined}>
      <div className={`tb-quizsheet${phase !== "intro" ? " is-fullscreen" : ""}`} onClick={(e) => e.stopPropagation()}>
        <div className="tb-quizsheet-head">
          {phase !== "intro" && (
            <div className="tb-quizsheet-buddy" aria-hidden="true">
              <ThinkBuddyMascot
                key={`${phase}-${score}`}
                state={buddyState}
                performanceTone={phase === "result" && scorePct >= 75 ? "excellent" : undefined}
                size={64}
                lang={bn ? "bn" : "en"}
                customBubble={buddyBubble}
              />
            </div>
          )}
          <div className="tb-quizsheet-headcopy">
            <div className="tb-quizsheet-eyebrow">{bn ? "আজকের কুইজ" : "Daily quiz"} · {subjectLabel}</div>
            <h2>{topicLabel}</h2>
            {phase !== "intro" && questions.length > 0 && (
              <div className="tb-quizsheet-progress" role="progressbar" aria-valuemin={0} aria-valuemax={questions.length} aria-valuenow={phase === "result" ? questions.length : answeredCount} aria-label={bn ? "কুইজের অগ্রগতি" : "Quiz progress"}>
                <i style={{ width: `${Math.round(((phase === "result" ? questions.length : answeredCount) / questions.length) * 100)}%` }} />
              </div>
            )}
          </div>
          <button type="button" className="tb-quizsheet-x" onClick={close} aria-label={bn ? "বন্ধ করো" : "Close"}>
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        {phase === "intro" && (
          <div className="tb-quizsheet-intro">
            <div className="tb-quizsheet-chips">
              <span>{loading ? "…" : fmtNum(lang, questions.length)} MCQ</span>
              <span>{bn ? "সব লেভেল মিশ্রিত" : "Mixed levels"}{!loading && questions.length > 0
                ? ` · ${bn ? "সহজ" : "easy"} ${fmtNum(lang, levelCounts.easy || 0)} · ${bn ? "মাঝারি" : "medium"} ${fmtNum(lang, levelCounts.medium || 0)} · ${bn ? "কঠিন" : "hard"} ${fmtNum(lang, levelCounts.hard || 0)}`
                : ` · ${bn ? "সহজ + মাঝারি + কঠিন" : "easy + medium + hard"}`}</span>
              {task.estimated_minutes ? <span>{fmtNum(lang, task.estimated_minutes)} {bn ? "মিনিট" : "min"}</span> : null}
            </div>
            {!loading && questions.length > 0 && mixedCount > 0 && (
              <p className="tb-quizsheet-note">
                {exactCount > 0
                  ? (bn
                    ? `${fmtNum(lang, exactCount)}টি এই অধ্যায়ের, বাকি ${fmtNum(lang, mixedCount)}টি তোমার ক্লাসের ${subjectLabel} থেকে মিশ্র প্রশ্ন।`
                    : `${exactCount} from this chapter, ${mixedCount} mixed ${subjectLabel} questions for your class.`)
                  : (bn
                    ? `এই অধ্যায়ের আলাদা প্রশ্নসেট এখনো ব্যাংকে নেই, তাই তোমার ক্লাসের ${subjectLabel} থেকে মিশ্র প্রশ্ন দেওয়া হচ্ছে।`
                    : `No exact chapter set in the bank yet, so this is a mixed ${subjectLabel} set for your class.`)}
              </p>
            )}
            {!loading && questions.length > 0 && questions.length < 20 && (
              <p className="tb-quizsheet-note">
                {bn
                  ? `এই মুহূর্তে ${fmtNum(lang, questions.length)}টি প্রশ্ন পাওয়া গেছে।`
                  : `${questions.length} questions available right now.`}
              </p>
            )}
            {loadError && <p className="tb-quizsheet-error" role="alert">{loadError}</p>}
            <div className="tb-quizsheet-actions">
              {loadError && questions.length === 0 ? (
                <button type="button" className="tb-quizsheet-start" onClick={load} disabled={loading}>
                  {loading ? (bn ? "লোড হচ্ছে…" : "Loading…") : (bn ? "আবার চেষ্টা করো" : "Retry")}
                </button>
              ) : (
                <button
                  type="button"
                  className="tb-quizsheet-start"
                  disabled={loading || questions.length === 0}
                  onClick={() => { startedAtRef.current = Date.now(); setPhase("quiz"); }}
                >
                  {loading ? (bn ? "প্রশ্ন লোড হচ্ছে…" : "Loading questions…") : (bn ? "কুইজ শুরু করো" : "Start quiz")}
                </button>
              )}
              <button type="button" className="tb-quizsheet-ghost" onClick={close}>{bn ? "পরে করবো" : "Later"}</button>
            </div>
          </div>
        )}

        {phase !== "intro" && (
          <div className="tb-quizsheet-body">
            {phase === "result" && (
              <div className="tb-quizsheet-result">
                <strong>{fmtNum(lang, score)}/{fmtNum(lang, questions.length)}</strong>
                <span>{bn ? "আজকের কুইজ শেষ! ব্যাখ্যাগুলো দেখে নাও।" : "Daily quiz done! Review the explanations below."}</span>
              </div>
            )}
            {questions.map((q, qi) => {
              const selected = answers[q.id];
              const isCorrect = selected === q.correctIndex;
              const deep = phase === "result" ? buildDeepQuestionExplanation({
                questionText: q.question, options: q.options, selectedIndex: selected,
                correctIndex: q.correctIndex, baseExplanation: q.explanation,
                subject: q.subject || task.subject, lang: bn ? "bn" : "en",
              }) : null;
              return (
                <div key={q.id} className="tb-quizsheet-q">
                  <div className="tb-quizsheet-qmeta">
                    {bn ? "প্রশ্ন" : "Question"} {fmtNum(lang, qi + 1)}/{fmtNum(lang, questions.length)}
                    {q.level ? ` · ${localizeText(lang, q.level)}` : ""}
                  </div>
                  <p className="tb-quizsheet-qtext">{q.question}</p>
                  <div className="tb-quizsheet-opts">
                    {q.options.map((opt, oi) => {
                      const state = phase === "result"
                        ? oi === q.correctIndex ? " is-correct" : oi === selected ? " is-wrong" : ""
                        : oi === selected ? " is-picked" : "";
                      return (
                        <button
                          key={oi} type="button" disabled={phase === "result"}
                          className={`tb-quizsheet-opt${state}`}
                          aria-pressed={oi === selected}
                          onClick={() => { setValidation(null); setAnswers((prev) => ({ ...prev, [q.id]: oi })); }}
                        >
                          <span className="tb-quizsheet-optnum">{fmtNum(lang, oi + 1)}</span>
                          <span>{opt}</span>
                          {phase === "result" && oi === q.correctIndex && <CheckmarkDraw size={18} />}
                        </button>
                      );
                    })}
                  </div>
                  {phase === "result" && deep && (
                    <div className={`tb-quizsheet-explain${isCorrect ? " is-correct" : " is-wrong"}`}>
                      <div className="tb-quizsheet-react" aria-hidden="true">
                        <ThinkBuddyMascot
                          state={isCorrect ? "happy" : "sad"}
                          size={isCorrect ? 48 : 60}
                          lang={bn ? "bn" : "en"}
                          customBubble={isCorrect
                            ? (bn ? "সাবাশ! সঠিক!" : "Great! Correct!")
                            : selected === undefined
                              ? (bn ? "এটা ছেড়ে দিলে!" : "You skipped this one!")
                              : (bn ? "ইস! ভুল হয়ে গেছে" : "Oops! Missed it")}
                        />
                      </div>
                      <strong>
                        {isCorrect
                          ? (bn ? "সঠিক উত্তর!" : "Correct!")
                          : selected === undefined
                            ? (bn ? "উত্তর দাওনি" : "Skipped")
                            : (bn ? "ঠিক হয়নি" : "Not quite")}
                        {" — "}{q.options[q.correctIndex]}
                      </strong>
                      {deep.whyWrongText && <p>{deep.whyWrongText}</p>}
                      <ul>{deep.stepByStepPoints.map((pt, i) => <li key={i}>{pt}</li>)}</ul>
                      <p className="tb-quizsheet-tip">{deep.memoryTip}</p>
                      <AskAiButton ctx={{
                        question: q.question, options: q.options,
                        studentAnswer: selected !== undefined ? q.options[selected] : null,
                        correctAnswer: q.options[q.correctIndex],
                        explanation: q.explanation,
                        subject: q.subject || task.subject,
                        chapter: q.chapter || chapterTitle,
                        isCorrect, lang: bn ? "bn" : "en",
                      }} />
                    </div>
                  )}
                </div>
              );
            })}
            {validation && <p className="tb-quizsheet-error" role="alert">{validation}</p>}
            <div className="tb-quizsheet-foot">
              {phase === "quiz" ? (
                <>
                  <span>{fmtNum(lang, answeredCount)}/{fmtNum(lang, questions.length)} {bn ? "উত্তর দেওয়া হয়েছে" : "answered"}</span>
                  <button type="button" className="tb-quizsheet-start" onClick={submit}>
                    {bn ? "ফলাফল দেখো" : "See result"}
                  </button>
                </>
              ) : (
                <button type="button" className="tb-quizsheet-start" onClick={close}>
                  {bn ? "শেষ — হোমে ফিরো" : "Done — back home"}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
  return typeof document !== "undefined" ? createPortal(sheet, document.body) : sheet;
};
