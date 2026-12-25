"use client";

import React, { useState, useEffect, useRef, useMemo } from "react";
import { StudyTask, PageStudyBreakdown, HomeworkTask } from "@/lib/types";
import { Language, translations, toBengaliDigits, fmtNum, L, localizeText } from "@/lib/i18n";
import {
  enrichStudyTaskWithCurriculumData,
  getStudyBreakdownForTask,
  StudySessionQuizQuestion,
} from "@/lib/curriculum-study-engine";
import { ThinkBuddyMascot, MascotState } from "@/components/student/ThinkBuddyMascot";
import { useVoiceBuddy } from "@/hooks/useVoiceBuddy";
import { buildDeepQuestionExplanation } from "@/lib/deep-explanation-engine";
import { AskAiButton } from "@/components/student/AskAiButton";
import {
  Clock,
  Play,
  Pause,
  RotateCcw,
  CheckCircle2,
  Circle,
  BookOpen,
  ArrowLeft,
  FileText,
  HelpCircle,
  Award,
  Sparkles,
  Save,
  Check,
  Flame,
  Layers,
  ListTodo,
  CheckSquare,
  ShieldCheck,
  Star,
  RefreshCw,
  Upload,
  GraduationCap,
  Volume2,
  Square,
} from "lucide-react";

interface StudySessionRoomViewProps {
  studentId?: string;
  task: StudyTask;
  lang: Language;
  studentName?: string;
  onBack: () => void;
  onComplete: (taskId: string, timeSpentSeconds: number, note: string, quizScore: number) => void;
}

interface PageStudyState {
  page: number;
  completed: boolean;
  timeTakenSeconds?: number;
}

export const StudySessionRoomView: React.FC<StudySessionRoomViewProps> = ({
  studentId,
  task,
  lang,
  studentName = "তাহমিদ আলিম",
  onBack,
  onComplete,
}) => {
  const t = translations[lang];

  // Stopwatch state
  const [secondsElapsed, setSecondsElapsed] = useState(0);
  const [isRunning, setIsRunning] = useState(true);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    if (isRunning) {
      timerRef.current = setInterval(() => {
        setSecondsElapsed((prev) => prev + 1);
      }, 1000);
    } else if (timerRef.current) {
      clearInterval(timerRef.current);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isRunning]);

  const toggleStopwatch = () => setIsRunning((prev) => !prev);
  const resetStopwatch = () => {
    setIsRunning(false);
    setSecondsElapsed(0);
  };

  const formatTimer = (totalSeconds: number) => {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    const formatted = `${String(mins).padStart(2, "0")} : ${String(secs).padStart(2, "0")}`;
    return lang === "bn" ? fmtNum(lang, formatted) : formatted;
  };

  // Dynamically resolve authentic NCTB curriculum pages & board homework tasks
  const enrichedTask = useMemo(() => {
    return enrichStudyTaskWithCurriculumData(task);
  }, [task]);

  const curriculumData = useMemo(() => {
    let derivedChapter = 1;
    const numMatch = task.title.match(/অধ্যায়\s*(\d+)|Chapter\s*(\d+)|Unit\s*(\d+)|(\d+)/i);
    if (numMatch) {
      derivedChapter = parseInt(numMatch[1] || numMatch[2] || numMatch[3] || numMatch[4], 10) || 1;
    }
    return getStudyBreakdownForTask({
      subjectSlug: task.subject,
      subjectName: task.subject,
      chapterNumber: derivedChapter,
      chapterTitle: task.title,
      part: task.chapter_part || 1,
      totalParts: task.chapter_total_parts || 3,
    });
  }, [task]);

  const chapterPart = enrichedTask.chapter_part || 1;
  const chapterTotalParts = enrichedTask.chapter_total_parts || 3;
  const defaultPagesBreakdown: PageStudyBreakdown[] = enrichedTask.pages_breakdown || [];
  const defaultHomework: HomeworkTask[] = enrichedTask.homework_tasks || [];

  const startPage = defaultPagesBreakdown[0]?.page || enrichedTask.printed_page_start || 1;
  const endPage = defaultPagesBreakdown[defaultPagesBreakdown.length - 1]?.page || enrichedTask.printed_page_end || startPage;

  // Track page study progress & split times
  const [pagesProgress, setPagesProgress] = useState<PageStudyState[]>(() =>
    defaultPagesBreakdown.map((p) => ({
      page: p.page,
      completed: false,
    }))
  );

  useEffect(() => {
    setPagesProgress(
      defaultPagesBreakdown.map((p) => ({
        page: p.page,
        completed: false,
      }))
    );
  }, [task]);

  const handleTogglePage = (pageNumber: number) => {
    setPagesProgress((prev) =>
      prev.map((item) => {
        if (item.page === pageNumber) {
          const willComplete = !item.completed;
          return {
            ...item,
            completed: willComplete,
            timeTakenSeconds: willComplete ? secondsElapsed : item.timeTakenSeconds,
          };
        }
        return item;
      })
    );
  };

  const [homeworkList, setHomeworkList] = useState<HomeworkTask[]>(() => defaultHomework);

  useEffect(() => {
    setHomeworkList(defaultHomework);
  }, [task]);

  const handleToggleHomework = (hwId: string) => {
    setHomeworkList((prev) =>
      prev.map((hw) => (hw.id === hwId ? { ...hw, completed: !hw.completed } : hw))
    );
  };

  // Homework = real creative (CQ) questions from the written bank for
  // this subject/chapter; the curriculum placeholder tasks remain only
  // as a fallback when the bank has nothing for this chapter.
  const [hwFromBank, setHwFromBank] = useState(false);
  const [hwSubmissions, setHwSubmissions] = useState<
    Record<string, { name: string; at: string; dataUrl?: string }>
  >(() => {
    if (typeof window === "undefined") return {};
    try {
      return JSON.parse(localStorage.getItem("tb_hw_submissions") || "{}");
    } catch { return {}; }
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { apiClient } = await import("@/lib/api-client");
        const { storedClassLevel } = await import("@/lib/qbank-subjects");
        const chapterTitle = task.title.includes("—")
          ? task.title.split("—").slice(1).join("—").trim()
          : task.title;
        let submitted: Record<string, unknown> = {};
        try { submitted = JSON.parse(localStorage.getItem("tb_hw_submissions") || "{}"); } catch {}
        for (const format of ["creative_part", "homework"]) {
          const r = await apiClient.getWrittenQuestions({
            subject: task.subject,
            chapter: chapterTitle,
            classLevel: storedClassLevel(),
            format,
            limit: 3,
          });
          const items = (Array.isArray(r?.items) ? r.items : [])
            .filter((q: any) => (q.question || "").trim());
          if (!cancelled && items.length > 0) {
            setHwFromBank(true);
            setHomeworkList(items.map((q: any) => ({
              id: `cq_${q.id}`,
              title_bn: q.question,
              completed: !!submitted[`cq_${q.id}`],
            })));
            return;
          }
        }
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [task]);

  // Answer upload placeholder: preview + local persistence only.
  // No AI/fake grading -- checking comes later (token-heavy).
  const handleHwUpload = (hwId: string, file: File | undefined) => {
    if (!file) return;
    const save = (dataUrl?: string) => {
      const entry = { name: file.name, at: new Date().toISOString(), dataUrl };
      setHwSubmissions((prev) => {
        const next = { ...prev, [hwId]: entry };
        try {
          localStorage.setItem("tb_hw_submissions", JSON.stringify(next));
        } catch {
          // Photo too large for localStorage: keep the submission
          // record (name/time) without the image bytes.
          try {
            localStorage.setItem("tb_hw_submissions", JSON.stringify({
              ...next, [hwId]: { name: entry.name, at: entry.at },
            }));
          } catch {}
        }
        return next;
      });
      setHomeworkList((prev) =>
        prev.map((hw) => (hw.id === hwId ? { ...hw, completed: true } : hw))
      );
    };
    if (file.type.startsWith("image/")) {
      const reader = new FileReader();
      reader.onload = () => save(typeof reader.result === "string" ? reader.result : undefined);
      reader.onerror = () => save(undefined);
      reader.readAsDataURL(file);
    } else {
      save(undefined);
    }
  };

  // Class level detection: Class 6/7 are strictly School Assessments (No Board exams in Bangladesh)
  const classMatch = (task.subject || "").match(/^c(\d+)_/i) || (task.title || "").match(/শ্রেণি\s*(\d+)|Class\s*(\d+)/i);
  const classLevelNum = classMatch ? parseInt(classMatch[1] || classMatch[2], 10) : 8;
  const isSchoolExamOnly = classLevelNum <= 7;

  // Post-Study Mastery Check Quiz (20 bank MCQs)
  const [quizStarted, setQuizStarted] = useState(false);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>({});
  const [quizSubmitted, setQuizSubmitted] = useState(false);
  const [quizScore, setQuizScore] = useState(0);
  const [quizValidationMsg, setQuizValidationMsg] = useState<string | null>(null);
  const [isRefreshingQuiz, setIsRefreshingQuiz] = useState(false);
  const resultsCardRef = useRef<HTMLDivElement | null>(null);
  const questionRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [speakingQuestionId, setSpeakingQuestionId] = useState<string | null>(null);

  const voice = useVoiceBuddy({
    onTranscriptUpdate: () => {},
    lang: lang === "en" ? "en" : "bn",
  });

  useEffect(() => {
    if (!voice.isSpeaking) {
      setSpeakingQuestionId(null);
    }
  }, [voice.isSpeaking]);

  const handleToggleSpeakExplanation = (qId: string, script: string) => {
    if (voice.isSpeaking && speakingQuestionId === qId) {
      voice.stopSpeaking();
      setSpeakingQuestionId(null);
      return;
    }
    setSpeakingQuestionId(qId);
    voice.speakText(script, "friendly", lang === "en" ? "en" : "bn");
  };

  const initialQuestions: StudySessionQuizQuestion[] = useMemo(() => {
    return curriculumData.quiz_questions && curriculumData.quiz_questions.length > 0
      ? curriculumData.quiz_questions
      : [];
  }, [curriculumData]);

  const [quizQuestions, setQuizQuestions] = useState<StudySessionQuizQuestion[]>(initialQuestions);

  const [bankScope, setBankScope] = useState<string>("");
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { apiClient } = await import("@/lib/api-client");
        const { storedClassLevel } = await import("@/lib/qbank-subjects");
        const chapterTitle = task.title.includes("—")
          ? task.title.split("—").slice(1).join("—").trim()
          : task.title;
        const r = await apiClient.getTopicQuestions({
          subject: task.subject,
          chapter: chapterTitle,
          classLevel: storedClassLevel(),
          language: lang === "en" ? "en" : "bn",
          limit: 20,
        });
        const items = Array.isArray(r?.items) ? r.items : [];
        if (!cancelled && items.length > 0) {
          setBankScope(r.matched_scope || "");
          setQuizQuestions(items.map((q: any) => ({
            id: q.id,
            question_bn: q.question,
            question_en: q.question,
            options_bn: q.options || [],
            options_en: q.options || [],
            correctIndex: q.correct_index,
            explanation_bn: q.explanation || "",
            explanation_en: q.explanation || "",
            subject: q.subject || task.subject,
            chapter: q.chapter || chapterTitle,
          })));
          setSelectedAnswers({});
          setQuizSubmitted(false);
          setQuizScore(0);
          return;
        }
      } catch {}
      const fallback = curriculumData.quiz_questions || [];
      if (!cancelled && fallback.length > 0) {
        setQuizQuestions(fallback);
        setSelectedAnswers({});
        setQuizSubmitted(false);
        setQuizScore(0);
      }
    })();
    return () => { cancelled = true; };
  }, [task, curriculumData]);

  const handleRefreshQuiz = async () => {
    // Honest refresh: a fresh random set of 20 from the question bank
    // (server orders randomly); if it somehow returns the identical
    // set, ask once more. The local curriculum generator (count 20,
    // new seed) is only a fallback -- no AI generation, no tokens.
    setIsRefreshingQuiz(true);
    const applySet = (questions: StudySessionQuizQuestion[]) => {
      setQuizQuestions(questions);
      setSelectedAnswers({});
      setQuizSubmitted(false);
      setQuizScore(0);
      setQuizValidationMsg(null);
      setQuizStarted(true);
    };
    try {
      const { apiClient } = await import("@/lib/api-client");
      const { storedClassLevel } = await import("@/lib/qbank-subjects");
      const chapterTitle = task.title.includes("—")
        ? task.title.split("—").slice(1).join("—").trim()
        : task.title;
      const currentIds = new Set(quizQuestions.map((q) => q.id));
      for (let attempt = 0; attempt < 2; attempt++) {
        const r = await apiClient.getTopicQuestions({
          subject: task.subject,
          chapter: chapterTitle,
          classLevel: storedClassLevel(),
          language: lang === "en" ? "en" : "bn",
          limit: 20,
        });
        const items = Array.isArray(r?.items) ? r.items : [];
        if (items.length === 0) break;
        const sameSet =
          items.length === currentIds.size &&
          items.every((q: any) => currentIds.has(q.id));
        if (sameSet && attempt === 0) continue;
        setBankScope(r.matched_scope || "");
        applySet(items.map((q: any) => ({
          id: q.id,
          question_bn: q.question,
          question_en: q.question,
          options_bn: q.options || [],
          options_en: q.options || [],
          correctIndex: q.correct_index,
          explanation_bn: q.explanation || "",
          explanation_en: q.explanation || "",
          subject: q.subject || task.subject,
          chapter: q.chapter || chapterTitle,
        })));
        return;
      }
      throw new Error("bank empty");
    } catch {
      try {
        const res = await fetch("/api/curriculum/quiz", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            subject: task.subject,
            chapterTitle: task.title,
            classLevel: classLevelNum,
            startPage,
            endPage,
            count: 20,
            seed: Date.now(),
          }),
        });
        const data = await res.json();
        if (data.success && data.data?.questions) {
          setBankScope("");
          applySet(data.data.questions);
        }
      } catch (err) {
        console.error("Quiz refresh error:", err);
      }
    } finally {
      setIsRefreshingQuiz(false);
    }
  };

  const handleSelectAnswer = (qId: string, optIndex: number) => {
    if (quizSubmitted) return;
    setQuizValidationMsg(null);
    setSelectedAnswers((prev) => ({ ...prev, [qId]: optIndex }));
  };

  const answeredCount = quizQuestions.filter((q) => selectedAnswers[q.id] !== undefined).length;
  const unansweredItems = quizQuestions
    .map((q, idx) => ({ id: q.id, number: idx + 1 }))
    .filter((item) => selectedAnswers[item.id] === undefined);

  const handleSubmitQuiz = async () => {
    if (quizQuestions.length === 0) return;
    if (answeredCount === 0) {
      setQuizValidationMsg(
        lang === "bn"
          ? "ফলাফল দেখতে অন্তত ১টি প্রশ্নের উত্তর নির্বাচন করো!"
          : "Please select at least 1 answer before viewing results!"
      );
      const firstId = quizQuestions[0]?.id;
      if (firstId) {
        questionRefs.current[firstId]?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return;
    }

    let score = 0;
    quizQuestions.forEach((q) => {
      if (selectedAnswers[q.id] === q.correctIndex) {
        score += 1;
      }
    });
    setQuizScore(score);
    setQuizSubmitted(true);
    setQuizValidationMsg(null);

    if (typeof window !== "undefined") {
      try {
        const percentage = Math.round((score / Math.max(1, quizQuestions.length)) * 100);
        localStorage.setItem(
          "tb_last_quiz_result",
          JSON.stringify({
            score,
            total: quizQuestions.length,
            percentage,
            subject: task.subject,
            chapter: task.title,
            timestamp: new Date().toISOString(),
          })
        );
        window.dispatchEvent(new Event("tb_performance_updated"));
        // Mastery propagation: session quiz must move the topic score
        // (70/30) and Progress, not only the last-quiz banner.
        if (studentId) {
          try {
            const topics = JSON.parse(localStorage.getItem("tb_study_loop_topics") || "[]");
            const loopId = task.id.startsWith("loop_") ? task.id.slice(5).replace(/^(study|revision|quiz)_/, "").replace(/_\d+$/, "") : "";
            const norm = (x:any)=>String(x||"").toLowerCase().replace(/[^a-z0-9\u0980-\u09ff]+/g," ").trim();
            const topic = topics.find((t:any)=>t.id===loopId) ||
              topics.find((t:any)=>norm(task.title).includes(norm(t.title)) && norm(t.title).length>2) ||
              topics.find((t:any)=>norm(t.subject)===norm(task.subject));
            if (topic) {
              const { csrfHeaders } = await import("@/lib/api-client");
              const res = await fetch(`/api/proxy/students/${studentId}/study-loop/attempts`, {
                method: "POST",
                headers: { "Content-Type": "application/json", ...(await csrfHeaders()) },
                body: JSON.stringify({
                  topic_id: topic.id, kind: "quiz",
                  attempt_id: `session-${task.id}-${new Date().toISOString().slice(0,10)}`,
                  questions: quizQuestions.map((q:any)=>({ correct: selectedAnswers[q.id] === q.correctIndex })),
                }),
              });
              if (res.ok) {
                const json = await res.json().catch(()=>null);
                if (json?.topics) {
                  localStorage.setItem("tb_study_loop_scores", JSON.stringify(json.topics));
                  const { storeLoopPayload } = await import("@/lib/routine-sync");
                  storeLoopPayload(json);
                }
                window.dispatchEvent(new Event("tb_study_loop_updated"));
                window.dispatchEvent(new Event("tb_performance_updated"));
              }
            }
          } catch {}
        }
      } catch {}
    }

    setTimeout(() => {
      resultsCardRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
  };

  const handleRetakeQuiz = () => {
    setSelectedAnswers({});
    setQuizSubmitted(false);
    setQuizScore(0);
    setQuizValidationMsg(null);
  };

  const [finishError, setFinishError] = useState("");
  const [lesson, setLesson] = useState<{ title: string; lines: string[] } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const q = encodeURIComponent(String(task.title || "").replace(/^.*—\s*/, ""));
    fetch(`/api/proxy/study-notes?q=${q}&limit=3`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then(async (j) => {
        const first = j?.items?.[0];
        if (!first?.id || cancelled) return;
        const d = await fetch(`/api/proxy/study-notes/${encodeURIComponent(first.id)}`, { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null));
        if (cancelled || !d?.markdown) return;
        const lines = String(d.markdown).split("\n").map((x: string) => x.replace(/^[-#*\s]+/, "").trim()).filter((x: string) => x.length > 18).slice(0, 12);
        if (lines.length) setLesson({ title: d.part || d.chapter || task.title, lines });
      }).catch(() => {});
    return () => { cancelled = true; };
  }, [task.title]);
  const handleFinishSession = () => {
    if (secondsElapsed < 60 && !quizSubmitted && pagesProgress.every((p) => !p.completed)) {
      setFinishError(lang === "bn" ? "আগে নোটটা পড়ো বা কুইজ দাও — তারপর সেশন শেষ করো।" : "Read the note or take the quiz first, then finish.");
      return;
    }
    onComplete(task.id, secondsElapsed, "", quizSubmitted ? quizScore : answeredCount);
  };

  const completedPagesCount = pagesProgress.filter((p) => p.completed).length;
  const completedHwCount = homeworkList.filter((h) => h.completed).length;

  // Derived Buddy performance & progress reactions
  const quizPct = quizQuestions.length > 0 ? Math.round((quizScore / quizQuestions.length) * 100) : 0;
  const resultMascotState: MascotState = !quizSubmitted
    ? answeredCount === quizQuestions.length && quizQuestions.length > 0
      ? "happy"
      : answeredCount > 0
        ? "thinking"
        : "idle"
    : quizPct >= 50
      ? "happy"
      : "sad";

  const resultPerformanceTone: "excellent" | "good" | "needs_boost" | undefined = !quizSubmitted
    ? undefined
    : quizPct >= 80
      ? "excellent"
      : quizPct >= 50
        ? "good"
        : "needs_boost";

  const resultBubble = !quizSubmitted
    ? answeredCount === quizQuestions.length && quizQuestions.length > 0
      ? (lang === "bn" ? "সব উত্তর দেওয়া শেষ! ফলাফল দেখো! " : "All answered! Click to view score! ")
      : answeredCount > 0
        ? (lang === "bn"
            ? `${fmtNum(lang, answeredCount)}/${fmtNum(lang, quizQuestions.length)} উত্তর দিয়েছো, দারুণ! `
            : `${answeredCount}/${quizQuestions.length} answered, keep going! `)
        : (lang === "bn" ? "প্রশ্নগুলো পড়ে সঠিক উত্তর বাছাই করো! " : "Pick your answers below! ")
    : quizPct >= 80
      ? (lang === "bn"
          ? `অসাধারণ! ${fmtNum(lang, quizScore)}/${fmtNum(lang, quizQuestions.length)} (${fmtNum(lang, quizPct)}%)! `
          : `Awesome! ${quizScore}/${quizQuestions.length} (${quizPct}%)! `)
      : quizPct >= 50
        ? (lang === "bn"
            ? `ভালো করেছো! স্কোর ${fmtNum(lang, quizScore)}/${fmtNum(lang, quizQuestions.length)} `
            : `Good job! Scored ${quizScore}/${quizQuestions.length} `)
        : (lang === "bn"
            ? `চিন্তা নেই (${fmtNum(lang, quizScore)}/${fmtNum(lang, quizQuestions.length)})! ব্যাখ্যাগুলো পড়ি `
            : `Keep practicing (${quizScore}/${quizQuestions.length})! Let's review `);

  const totalChecklistItems = defaultPagesBreakdown.length + homeworkList.length + 1;
  const doneChecklistItems = completedPagesCount + completedHwCount + (quizSubmitted ? 1 : 0);
  const sessionProgressPct = Math.round((doneChecklistItems / Math.max(1, totalChecklistItems)) * 100);
  const progressMascotState: MascotState =
    sessionProgressPct >= 80 || (quizSubmitted && quizPct >= 70)
      ? "happy"
      : doneChecklistItems > 0 || secondsElapsed >= 30
        ? "idle"
        : "idle";
  const progressBubble =
    sessionProgressPct === 100
      ? (lang === "bn" ? "সেশন ১০০% সম্পন্ন! চমৎকার! " : "100% session complete! Amazing! ")
      : quizSubmitted
        ? (lang === "bn"
            ? `কুইজ স্কোর ${fmtNum(lang, quizScore)}/${fmtNum(lang, quizQuestions.length)}! সেশন শেষ করতে পারো `
            : `Quiz score ${quizScore}/${quizQuestions.length}! Ready to finish `)
        : doneChecklistItems > 0
          ? (lang === "bn"
              ? `দারুণ! অগ্রগতি ${fmtNum(lang, sessionProgressPct)}% সম্পন্ন হয়েছে `
              : `Great pace! ${sessionProgressPct}% progress done `)
          : (lang === "bn"
              ? "পৃষ্ঠা পড়ে টিক দাও, আমি সাথে আছি! "
              : "Check off pages as you read! ");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-6)" }}>
      {/* Top Header Navigation */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "var(--space-3)" }}>
        <button
          onClick={onBack}
          className="btn-secondary touch-target"
          style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", fontSize: "var(--text-sm)" }}
        >
          <ArrowLeft size={16} />
          <span>{lang === "bn" ? "আজকের রুটিনে ফিরে যান" : "Back to Today"}</span>
        </button>

        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
          <span
            className="badge"
            style={{
              backgroundColor: "var(--color-primary-surface)",
              color: "var(--color-primary)",
              display: "flex",
              alignItems: "center",
              gap: 6,
              padding: "6px 12px",
              borderRadius: "var(--radius-full)",
              fontSize: "var(--text-xs)",
              fontWeight: 700,
            }}
          >
          </span>

          <span
            className="badge"
            style={{
              backgroundColor: "rgba(16, 185, 129, 0.12)",
              color: "var(--color-success)",
              display: "flex",
              alignItems: "center",
              gap: 6,
              padding: "6px 12px",
              borderRadius: "var(--radius-full)",
              fontSize: "var(--text-xs)",
              fontWeight: 700,
            }}
          >
            <ShieldCheck size={14} />
            <span>{lang === "bn" ? "NCTB পাঠ্যবই নোট" : "NCTB textbook note"}</span>
          </span>
        </div>
      </div>



      {/* Chapter 3-Part Chunking & Textbook Citation Card */}
      <div
        className="card"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "var(--space-4)",
          backgroundColor: "var(--color-surface)",
          border: "1px solid var(--color-border)",
          padding: "var(--space-5)",
          borderRadius: "var(--radius-lg)",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>
            <span
              className="badge"
              style={{
                backgroundColor: "var(--color-primary-surface)",
                color: "var(--color-primary)",
                fontWeight: 700,
                fontSize: "var(--text-xs)",
              }}
            >
              {task.subject}
            </span>

            {/* Pedagogical Chunking Badge (3 Parts standard, max 4) */}
            <span
              className="badge"
              style={{
                backgroundColor: "rgba(245, 158, 11, 0.12)",
                color: "var(--color-warning)",
                fontWeight: 700,
                fontSize: "var(--text-xs)",
                display: "flex",
                alignItems: "center",
                gap: 5,
              }}
            >
              <Layers size={13} />
              <span>
                {lang === "bn"
                  ? `অধ্যায় বিভাজন: অংশ ${fmtNum(lang, chapterPart)} / ${fmtNum(lang, chapterTotalParts)}`
                  : `Chapter Chunk: Part ${chapterPart} of ${chapterTotalParts}`}
              </span>
            </span>

            <span
              style={{
                fontSize: "var(--text-xs)",
                color: "var(--color-text-muted)",
              }}
            >
              {lang === "bn"
                ? "(অধ্যায় ৩ ভাগে বিন্যস্ত, অতিরিক্ত বোঝা পরিহার্য)"
                : "(3 balanced parts per chapter, avoiding cognitive overload)"}
            </span>
          </div>

          <h1 style={{ fontSize: "var(--text-2xl)", fontWeight: 800, margin: 0 }}>
            {task.title}
          </h1>

          {/* Rule 8: Printed Textbook Page Citation */}
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "var(--space-2)",
              fontSize: "var(--text-sm)",
              color: "var(--color-text-secondary)",
            }}
          >
            <BookOpen size={16} />
            <span style={{ fontWeight: 600 }}>
              {task.book_title || "সাধারণ বিজ্ঞান (NCTB)"} — {t.student.printedPage}:{" "}
              <strong style={{ color: "var(--color-primary)" }}>
                {lang === "bn"
                  ? `${fmtNum(lang, task.printed_page_start || 42)} – ${fmtNum(lang, task.printed_page_end || 44)}`
                  : `${task.printed_page_start || 42} – ${task.printed_page_end || 44}`}
              </strong>
            </span>
          </div>
        </div>

        {/* Live Digital Stopwatch */}
        <div
          style={{
            backgroundColor: "var(--color-bg)",
            border: "2px solid var(--color-border)",
            borderRadius: "var(--radius-xl)",
            padding: "var(--space-4) var(--space-6)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "var(--space-2)",
            minWidth: 200,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "var(--text-xs)", color: "var(--color-text-muted)", fontWeight: 600 }}>
            <Clock size={14} />
            <span>{lang === "bn" ? "অধ্যয়ন স্টপওয়াচ" : "Study Stopwatch"}</span>
          </div>

          <div
            style={{
              fontSize: "var(--text-3xl)",
              fontFamily: "monospace",
              fontWeight: 800,
              color: isRunning ? "var(--color-primary)" : "var(--color-text-secondary)",
              letterSpacing: 2,
            }}
          >
            {formatTimer(secondsElapsed)}
          </div>

          <div style={{ display: "flex", gap: "var(--space-2)", marginTop: "var(--space-1)" }}>
            <button
              onClick={toggleStopwatch}
              className="btn-primary touch-target"
              style={{
                padding: "6px 14px",
                fontSize: "var(--text-xs)",
                display: "flex",
                alignItems: "center",
                gap: 4,
              }}
            >
              {isRunning ? <Pause size={13} /> : <Play size={13} />}
              <span>{isRunning ? (lang === "bn" ? "বিরতি" : "Pause") : (lang === "bn" ? "চালু" : "Resume")}</span>
            </button>

            <button
              onClick={resetStopwatch}
              className="btn-secondary touch-target"
              style={{
                padding: "6px 10px",
                fontSize: "var(--text-xs)",
              }}
              title={lang === "bn" ? "রিসেট করুন" : "Reset Timer"}
            >
              <RotateCcw size={13} />
            </button>
          </div>
        </div>
      </div>

      {lesson && (
        <div className="card" style={{ padding: "var(--space-6)" }}>
          <h2 style={{ fontSize: "var(--text-lg)", fontWeight: 700, marginTop: 0 }}>{lang === "bn" ? "আজকের পাঠ" : "Today's lesson"} — {lesson.title}</h2>
          <ul style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 8, fontSize: "var(--text-sm)", lineHeight: 1.7 }}>
            {lesson.lines.map((line, i) => <li key={i}>{line}</li>)}
          </ul>
        </div>
      )}
      {finishError && <p role="alert" style={{ color: "var(--tb-wrong)", fontWeight: 700 }}>{finishError}</p>}
      {/* SECTION 1: Page-by-Page Progress with Immediate Summary on Each Page */}
      <div className="card" style={{ padding: "var(--space-6)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "var(--space-4)", flexWrap: "wrap", gap: "var(--space-2)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
            <BookOpen size={20} style={{ color: "var(--color-primary)" }} />
            <h2 style={{ fontSize: "var(--text-lg)", fontWeight: 700, margin: 0 }}>
              {lang === "bn" ? "পৃষ্ঠাভিত্তিক অধ্যয়ন ও সারসংক্ষেপ" : "Page-by-Page Study & Immediate Summaries"}
            </h2>
          </div>

          <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", fontWeight: 600 }}>
            {lang === "bn"
              ? `সম্পন্ন: ${fmtNum(lang, completedPagesCount)} / ${fmtNum(lang, defaultPagesBreakdown.length)} পৃষ্ঠা`
              : `Completed: ${completedPagesCount} / ${defaultPagesBreakdown.length} Pages`}
          </span>
        </div>

        <p style={{ fontSize: "var(--text-sm)", color: "var(--color-text-secondary)", marginBottom: "var(--space-4)" }}>
          {lang === "bn"
            ? "পাঠ্যবইয়ের পৃষ্ঠাগুলো ক্রমানুসারে পড়ুন। প্রতিটি পৃষ্ঠা পড়া শেষ হলে টিক দিন; সাথে সাথে ঐ পৃষ্ঠার মূল সারসংক্ষেপ ও গুরুত্বপূর্ণ পয়েন্ট উন্মুক্ত হবে।"
            : "Read the textbook pages sequentially. Tick off each page upon reading to instantly unlock its key takeaways and summaries."}
        </p>

        {/* Page List */}
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
          {defaultPagesBreakdown.map((pageItem) => {
            const pageState = pagesProgress.find((p) => p.page === pageItem.page);
            const isCompleted = !!pageState?.completed;

            return (
              <div
                key={pageItem.page}
                style={{
                  border: isCompleted ? "1.5px solid var(--color-success)" : "1px solid var(--color-border)",
                  borderRadius: "var(--radius-lg)",
                  padding: "var(--space-4)",
                  backgroundColor: isCompleted ? "rgba(16, 185, 129, 0.03)" : "var(--color-surface)",
                  transition: "all 0.2s ease",
                }}
              >
                {/* Page Reading Header & Action */}
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "var(--space-3)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
                    <button
                      onClick={() => handleTogglePage(pageItem.page)}
                      className="touch-target"
                      style={{
                        padding: 0,
                        color: isCompleted ? "var(--color-success)" : "var(--color-text-muted)",
                        background: "none",
                        border: "none",
                        cursor: "pointer",
                      }}
                      aria-label="Toggle Page Reading"
                    >
                      {isCompleted ? <CheckCircle2 size={26} /> : <Circle size={26} />}
                    </button>

                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
                        <span
                          className="badge"
                          style={{
                            backgroundColor: "var(--color-primary-surface)",
                            color: "var(--color-primary)",
                            fontSize: "var(--text-xs)",
                            fontWeight: 700,
                          }}
                        >
                          {lang === "bn" ? `পৃষ্ঠা ${fmtNum(lang, pageItem.page)}` : `Page ${pageItem.page}`}
                        </span>
                        <h3 style={{ fontSize: "var(--text-base)", fontWeight: 700, margin: 0 }}>
                          {pageItem.title}
                        </h3>
                      </div>
                    </div>
                  </div>

                  {/* Split time badge */}
                  <div>
                    {isCompleted ? (
                      <span
                        className="badge"
                        style={{
                          backgroundColor: "rgba(16, 185, 129, 0.12)",
                          color: "var(--color-success)",
                          fontSize: "var(--text-xs)",
                          fontWeight: 700,
                          padding: "4px 10px",
                        }}
                      >
                        ✓ {lang === "bn" ? "সময়:" : "Time:"}{" "}
                        {formatTimer(pageState?.timeTakenSeconds || secondsElapsed)}
                      </span>
                    ) : (
                      <button
                        onClick={() => handleTogglePage(pageItem.page)}
                        className="btn-secondary touch-target"
                        style={{ padding: "4px 12px", fontSize: "var(--text-xs)", fontWeight: 600 }}
                      >
                        {lang === "bn" ? `পৃষ্ঠা ${fmtNum(lang, pageItem.page)} পড়া শেষ` : `Mark Read`}
                      </button>
                    )}
                  </div>
                </div>

                {/* Immediate Page Summary (Revealed upon completing page reading) */}
                {isCompleted && (
                  <div
                    style={{
                      marginTop: "var(--space-4)",
                      paddingTop: "var(--space-4)",
                      borderTop: "1px dashed var(--color-border)",
                      animation: "fadeIn 0.3s ease-in-out",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: "var(--space-2)" }}>
                      <FileText size={15} style={{ color: "var(--color-primary)" }} />
                      <span style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--color-primary)" }}>
                        {lang === "bn"
                          ? `পৃষ্ঠা ${fmtNum(lang, pageItem.page)} এর মূল সারসংক্ষেপ ও টেকঅ্যাওয়ে:`
                          : `Page ${pageItem.page} Key Takeaways & Summary:`}
                      </span>
                    </div>

                    <p style={{ fontSize: "var(--text-sm)", color: "var(--color-text)", fontWeight: 500, lineHeight: 1.6, margin: "0 0 var(--space-2) 0" }}>
                      {pageItem.summary_bn}
                    </p>

                    <ul style={{ margin: 0, paddingLeft: "var(--space-5)", fontSize: "var(--text-xs)", color: "var(--color-text-secondary)", lineHeight: 1.7 }}>
                      {pageItem.key_points.map((pt, idx) => (
                        <li key={idx}>{pt}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* SECTION 2: Homework (বাড়ির কাজ / HW) Placed Directly Below Page Summaries */}
      <div className="card" style={{ padding: "var(--space-6)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "var(--space-4)", flexWrap: "wrap", gap: "var(--space-2)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
            <ListTodo size={20} style={{ color: "var(--color-warning)" }} />
            <div>
              <h2 style={{ fontSize: "var(--text-lg)", fontWeight: 700, margin: 0 }}>
                {lang === "bn"
                  ? `পৃষ্ঠা ${fmtNum(lang, startPage)}–${fmtNum(lang, endPage)} এর উপর বাড়ির কাজ (Homework / HW)`
                  : `Homework Tasks on Pages ${startPage}–${endPage}`}
              </h2>
              <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
                {hwFromBank
                  ? (lang === "bn" ? "প্রশ্ন ব্যাংক থেকে সৃজনশীল (CQ) প্রশ্ন — খাতায় সমাধান করে উত্তরের ছবি/ফাইল জমা দাও" : "Creative (CQ) questions from the question bank — solve in your notebook and upload your answer")
                  : (lang === "bn" ? "পড়ার পর খাতায় নিজে সমাধান করে টিক দিন" : "Solve in exercise book and check off")}
              </span>
            </div>
          </div>

          <span
            className="badge"
            style={{
              backgroundColor: "rgba(245, 158, 11, 0.12)",
              color: "var(--color-warning)",
              fontSize: "var(--text-xs)",
              fontWeight: 700,
            }}
          >
            {lang === "bn"
              ? `HW সম্পন্ন: ${fmtNum(lang, completedHwCount)} / ${fmtNum(lang, homeworkList.length)}`
              : `Done: ${completedHwCount} / ${homeworkList.length}`}
          </span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
          {homeworkList.map((hw, idx) => (
            <div
              key={hw.id}
              onClick={() => handleToggleHomework(hw.id)}
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "var(--space-3)",
                padding: "var(--space-3) var(--space-4)",
                borderRadius: "var(--radius-md)",
                backgroundColor: hw.completed ? "rgba(16, 185, 129, 0.05)" : "var(--color-surface)",
                border: hw.completed ? "1px solid var(--color-success)" : "1px solid var(--color-border)",
                cursor: "pointer",
                userSelect: "none",
              }}
            >
              <div style={{ paddingTop: 2, color: hw.completed ? "var(--color-success)" : "var(--color-text-muted)" }}>
                {hw.completed ? <CheckSquare size={20} /> : <Circle size={20} />}
              </div>
              <div style={{ flex: 1 }}>
                <span
                  style={{
                    fontSize: "var(--text-sm)",
                    fontWeight: 600,
                    textDecoration: hw.completed ? "line-through" : "none",
                    color: hw.completed ? "var(--color-text-muted)" : "var(--color-text)",
                  }}
                >
                  <strong style={{ color: "var(--color-primary)" }}>
                    {lang === "bn" ? `বাড়ির কাজ ${fmtNum(lang, idx + 1)}: ` : `HW ${idx + 1}: `}
                  </strong>
                  {hw.title_bn}
                </span>
                <div
                  onClick={(e) => e.stopPropagation()}
                  style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}
                >
                  {hwSubmissions[hw.id] ? (
                    <>
                      {hwSubmissions[hw.id].dataUrl && (
                        <img
                          src={hwSubmissions[hw.id].dataUrl}
                          alt={lang === "bn" ? "জমা দেওয়া উত্তরের ছবি" : "Submitted answer photo"}
                          style={{ maxWidth: 260, maxHeight: 200, objectFit: "contain", borderRadius: "var(--radius-md)", border: "1px solid var(--color-success)" }}
                        />
                      )}
                      <span style={{ fontSize: "11px", fontWeight: 700, color: "var(--color-success)" }}>
                        ✓ {lang === "bn"
                          ? `জমা দেওয়া হয়েছে (${hwSubmissions[hw.id].name}) — মূল্যায়ন পরে আসছে`
                          : `Submitted (${hwSubmissions[hw.id].name}) — grading coming later`}
                      </span>
                    </>
                  ) : (
                    <span style={{ fontSize: "11px", color: "var(--color-text-muted)" }}>
                      {lang === "bn" ? "খাতায় লিখে উত্তরের ছবি/ফাইল আপলোড করো (মূল্যায়ন পরে আসছে):" : "Write in your notebook, then upload a photo/file of your answer (grading coming later):"}
                    </span>
                  )}
                  <label
                    style={{
                      display: "inline-flex", alignItems: "center", gap: 6,
                      fontSize: "11px", fontWeight: 700, color: "var(--color-primary)",
                      cursor: "pointer", width: "fit-content",
                    }}
                  >
                    <Upload size={13} />
                    <span>{hwSubmissions[hw.id]
                      ? (lang === "bn" ? "আবার আপলোড করো" : "Upload again")
                      : (lang === "bn" ? "উত্তর আপলোড করো" : "Upload answer")}</span>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      capture="environment"
                      style={{ display: "none" }}
                      onChange={(e) => {
                        handleHwUpload(hw.id, e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                  </label>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* SECTION 2.5: High-Yield Notes & Strategy */}
      <div className="card" style={{ padding: "var(--space-6)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", marginBottom: "var(--space-4)" }}>
          <Sparkles size={20} style={{ color: "var(--color-primary)" }} />
          <div>
            <h2 style={{ fontSize: "var(--text-lg)", fontWeight: 700, margin: 0 }}>
              {isSchoolExamOnly
                ? (lang === "bn" ? "অধ্যায়ের গুরুত্বপূর্ণ নোট ও বিদ্যালয় মূল্যায়ন প্রস্তুতি" : "Chapter Key Notes & School Assessment Strategy")
                : (lang === "bn" ? "অধ্যায়ের গুরুত্বপূর্ণ নোট ও বোর্ড পরীক্ষার প্রস্তুতি" : "Chapter Key Notes & Board Exam Strategy")}
            </h2>
            <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
              {isSchoolExamOnly
                ? (lang === "bn" ? "শ্রেণি ৬ ও ৭ এর বিদ্যালয়ভিত্তিক বার্ষিক ও ধারাবাহিক মূল্যায়ন প্রস্তুতি" : "School continuous and annual exam preparation for class 6 & 7")
                : (lang === "bn" ? "পরীক্ষার আগে দ্রুত রিভিশনের জন্য মূল তত্ত্ব, সূত্র ও টিপস" : "Core takeaways, key formulas, and high-yield board exam tips")}
            </span>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "var(--space-4)" }}>
          <div style={{ padding: "var(--space-4)", borderRadius: "var(--radius-md)", backgroundColor: "rgba(37, 99, 235, 0.04)", border: "1px solid rgba(37, 99, 235, 0.15)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: "var(--space-2)", color: "var(--color-primary)", fontWeight: 700, fontSize: "var(--text-sm)" }}>
              <BookOpen size={16} />
              <span>{lang === "bn" ? "মূল তত্ত্ব ও ফর্মুলা সামারি" : "Core Concepts & Formula Summary"}</span>
            </div>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: "var(--text-xs)", lineHeight: 1.7, color: "var(--color-text-secondary)" }}>
              <li><strong>{L(lang, "পাঠ্যবইয়ের পরিধি:", "Textbook scope:")}</strong> {enrichedTask.chapter_title} ({L(lang, "পৃষ্ঠা", "Page")} {fmtNum(lang, startPage)}–{fmtNum(lang, endPage)})</li>
              {curriculumData.notes?.core_concepts?.slice(0, 3).map((concept, idx) => (
                <li key={idx}><strong>{L(lang, "মূল পয়েন্ট", "Key point")} {fmtNum(lang, idx + 1)}:</strong> {concept}</li>
              ))}
              {curriculumData.notes?.key_formulas_or_reactions?.slice(0, 2).map((formula, idx) => (
                <li key={`f-${idx}`} style={{ color: "var(--color-primary)", fontWeight: 600 }}>{formula}</li>
              ))}
              <li><strong>{L(lang, "স্ব-মূল্যায়ন:", "Self-check:")}</strong> {lang === "bn" ? `উপরের ${fmtNum(lang, homeworkList.length)}টি বাড়ির কাজ খাতায় সমাধান করে টিক দাও।` : `Solve the ${homeworkList.length} homework tasks above in your notebook and tick them off.`}</li>
            </ul>
          </div>

          <div style={{ padding: "var(--space-4)", borderRadius: "var(--radius-md)", backgroundColor: "rgba(16, 185, 129, 0.04)", border: "1px solid rgba(16, 185, 129, 0.15)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: "var(--space-2)", color: "var(--color-success)", fontWeight: 700, fontSize: "var(--text-sm)" }}>
              <Award size={16} />
              <span>
                {isSchoolExamOnly
                  ? (lang === "bn" ? "বিদ্যালয় ধারাবাহিক ও সামষ্টিক মূল্যায়ন টিপস" : "School Assessment Scoring Tips")
                  : (lang === "bn" ? "বোর্ড পরীক্ষার সৃজনশীল (CQ) টিপস" : "Board Exam CQ Scoring Tips")}
              </span>
            </div>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: "var(--text-xs)", lineHeight: 1.7, color: "var(--color-text-secondary)" }}>
              {(curriculumData.notes?.exam_strategy_tips || curriculumData.notes?.board_exam_tips || []).map((tip, idx) => (
                <li key={idx}>{tip}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {/* SECTION 3: Post-Study Mastery Check Quiz (Dynamic & AI Handled) */}
      <div className="card" style={{ padding: "var(--space-6)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "var(--space-4)", flexWrap: "wrap", gap: "var(--space-3)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
            <HelpCircle size={20} style={{ color: "var(--color-primary)" }} />
            <div>
              <h2 style={{ fontSize: "var(--text-lg)", fontWeight: 700, margin: 0 }}>
                {lang === "bn" ? "শিখন মূল্যায়ন কুইজ (Mastery Check)" : "Post-Study Mastery Check Quiz"}
              </h2>
              <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
                {bankScope
                  ? (lang === "bn"
                    ? `প্রশ্ন ব্যাংক থেকে এই ${bankScope.startsWith("chapter") ? "অধ্যায়ের" : "বিষয়ের"} ${fmtNum(lang, quizQuestions.length)}টি বহুনির্বাচনি — স্কোরে তোমার অগ্রগতি মাপা হবে`
                    : `${quizQuestions.length} bank MCQs for this ${bankScope.startsWith("chapter") ? "chapter" : "subject"} — score updates your progress`)
                  : (lang === "bn"
                    ? `পৃষ্ঠা ${fmtNum(lang, startPage)}–${fmtNum(lang, endPage)} এর ধারণার ওপর ${fmtNum(lang, quizQuestions.length)}টি দ্রুত বহুনির্বাচনি প্রশ্ন`
                    : `${quizQuestions.length} quick MCQs on pages ${startPage}–${endPage}`)}
              </span>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>
            {/* Fresh bank question set (no AI generation) */}
            <button
              onClick={handleRefreshQuiz}
              disabled={isRefreshingQuiz}
              className="btn-secondary touch-target"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontSize: "var(--text-xs)",
                padding: "6px 12px",
                borderRadius: "var(--radius-full)",
                border: "1px solid var(--color-primary)",
                color: "var(--color-primary)",
                backgroundColor: "rgba(37, 99, 235, 0.05)",
              }}
              title={lang === "bn" ? "প্রশ্ন ব্যাংক থেকে এই অধ্যায়ের নতুন ২০টি প্রশ্ন আনুন" : "Load a fresh set of 20 bank MCQs for this chapter"}
            >
              <RefreshCw size={13} className={isRefreshingQuiz ? "spin-slow" : undefined} />
              <span>
                {isRefreshingQuiz
                  ? (lang === "bn" ? "নতুন প্রশ্ন আনছি..." : "Loading new set...")
                  : (lang === "bn" ? "নতুন প্রশ্ন সেট (২০টি)" : "New question set (20)")}
              </span>
            </button>

            {!quizStarted ? (
              <button
                onClick={() => setQuizStarted(true)}
                className="btn-primary touch-target"
                style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "var(--text-xs)", padding: "8px 16px" }}
              >
                <Play size={14} />
                <span>{lang === "bn" ? "কুইজ শুরু করুন" : "Start Mastery Quiz"}</span>
              </button>
            ) : (
              <span style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--color-primary)" }}>
                {lang === "bn" ? `${fmtNum(lang, quizQuestions.length)}টি প্রশ্ন • মান ১ করে` : `${quizQuestions.length} Questions • 1 mark each`}
              </span>
            )}
          </div>
        </div>

        {quizStarted && (
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-6)" }}>
            {quizQuestions.map((q, qIndex) => {
              const selectedOpt = selectedAnswers[q.id];

              return (
                <div
                  key={q.id}
                  ref={(el) => {
                    questionRefs.current[q.id] = el;
                  }}
                  style={{
                    backgroundColor: "var(--color-bg)",
                    border: "1px solid var(--color-border)",
                    borderRadius: "var(--radius-lg)",
                    padding: "var(--space-4)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "baseline", gap: "var(--space-2)", marginBottom: "var(--space-3)" }}>
                    <span
                      style={{
                        backgroundColor: "var(--color-primary-surface)",
                        color: "var(--color-primary)",
                        fontWeight: 800,
                        fontSize: "var(--text-xs)",
                        padding: "2px 8px",
                        borderRadius: "var(--radius-full)",
                      }}
                    >
                      {lang === "bn" ? `প্রশ্ন ${fmtNum(lang, qIndex + 1)}` : `Q${qIndex + 1}`}
                    </span>
                    <h3 style={{ fontSize: "var(--text-base)", fontWeight: 700, margin: 0 }}>
                      {lang === "bn" ? q.question_bn : (q.question_en || q.question_bn)}
                    </h3>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                    {(lang === "bn" ? q.options_bn : (q.options_en || q.options_bn)).map((optText, optIdx) => {
                      const isSelected = selectedOpt === optIdx;
                      const isCorrect = q.correctIndex === optIdx;

                      let borderColor = "var(--color-border)";
                      let bgColor = "var(--color-surface)";

                      if (quizSubmitted) {
                        if (isCorrect) {
                          borderColor = "var(--color-success)";
                          bgColor = "rgba(16, 185, 129, 0.1)";
                        } else if (isSelected && !isCorrect) {
                          borderColor = "var(--color-error)";
                          bgColor = "rgba(239, 68, 68, 0.1)";
                        }
                      } else if (isSelected) {
                        borderColor = "var(--color-primary)";
                        bgColor = "var(--color-primary-surface)";
                      }

                      return (
                        <button
                          key={optIdx}
                          type="button"
                          onClick={() => handleSelectAnswer(q.id, optIdx)}
                          className="touch-target"
                          style={{
                            textAlign: "left",
                            padding: "var(--space-3) var(--space-4)",
                            borderRadius: "var(--radius-md)",
                            border: `1.5px solid ${borderColor}`,
                            backgroundColor: bgColor,
                            cursor: quizSubmitted ? "default" : "pointer",
                            fontSize: "var(--text-sm)",
                            fontWeight: isSelected ? 700 : 500,
                            color: "var(--color-text)",
                            display: "flex",
                            alignItems: "center",
                            gap: "var(--space-3)",
                          }}
                        >
                          <span
                            style={{
                              width: 22,
                              height: 22,
                              borderRadius: "50%",
                              border: `1.5px solid ${isSelected ? "var(--color-primary)" : "var(--color-border)"}`,
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontSize: "var(--text-xs)",
                              fontWeight: 700,
                              backgroundColor: isSelected ? "var(--color-primary)" : "transparent",
                              color: isSelected ? "var(--color-text-inverse)" : "var(--color-text-muted)",
                            }}
                          >
                            {lang === "bn" ? fmtNum(lang, optIdx + 1) : optIdx + 1}
                          </span>
                          <span>{optText}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Buddy Happy/Sad Reaction, Voice Bekkha & In-Depth Explanation after submit */}
                  {quizSubmitted && (() => {
                    const optionsList = lang === "bn" ? q.options_bn : (q.options_en || q.options_bn);
                    const deep = buildDeepQuestionExplanation({
                      questionText: lang === "bn" ? q.question_bn : (q.question_en || q.question_bn),
                      options: optionsList,
                      selectedIndex: selectedOpt,
                      correctIndex: q.correctIndex,
                      baseExplanation: lang === "bn" ? q.explanation_bn : (q.explanation_en || q.explanation_bn),
                      subject: task.subject,
                      pageRange: `${startPage}–${endPage}`,
                      lang: lang === "en" ? "en" : "bn",
                    });
                    const correctText = optionsList[q.correctIndex];
                    const isThisSpeaking = voice.isSpeaking && speakingQuestionId === q.id;

                    if (deep.isCorrect) {
                      return (
                        <div
                          style={{
                            marginTop: "var(--space-3)",
                            padding: "var(--space-4)",
                            borderRadius: "var(--radius-lg)",
                            backgroundColor: "rgba(16, 185, 129, 0.08)",
                            border: "1.5px solid rgba(16, 185, 129, 0.35)",
                            display: "flex",
                            alignItems: "flex-start",
                            gap: "var(--space-3)",
                            flexWrap: "wrap",
                          }}
                        >
                          <ThinkBuddyMascot
                            state={isThisSpeaking ? "speaking" : "happy"}
                            mouthLevel={isThisSpeaking ? voice.mouthLevel : 0}
                            size={60}
                            customBubble={
                              isThisSpeaking
                                ? (lang === "bn" ? "ব্যাখ্যা শোনাচ্ছি... " : "Speaking... ")
                                : (lang === "bn" ? "সাবাশ! সঠিক উত্তর! " : "Bravo! Spot on! ")
                            }
                          />
                          <div style={{ flex: 1, minWidth: 230, display: "flex", flexDirection: "column", gap: 6 }}>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                              <div style={{ fontSize: "var(--text-xs)", fontWeight: 800, color: "var(--color-success)" }}>
                                {lang === "bn"
                                  ? `✅ সঠিক উত্তর (${fmtNum(lang, q.correctIndex + 1)}): ${correctText}`
                                  : `✅ Correct Answer (${q.correctIndex + 1}): ${correctText}`}
                              </div>
                              <button
                                type="button"
                                onClick={() => handleToggleSpeakExplanation(q.id, deep.speechScript)}
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 5,
                                  padding: "5px 12px",
                                  borderRadius: "var(--radius-full)",
                                  border: "1px solid rgba(16, 185, 129, 0.45)",
                                  backgroundColor: isThisSpeaking ? "var(--tb-accent)" : "var(--tb-surface)",
                                  color: isThisSpeaking ? "var(--color-text-inverse)" : "var(--tb-accent)",
                                  fontSize: "11px",
                                  fontWeight: 700,
                                  cursor: "pointer",
                                }}
                              >
                                {isThisSpeaking ? <Square size={12} /> : <Volume2 size={13} />}
                                <span>
                                  {isThisSpeaking
                                    ? (lang === "bn" ? "থামাও" : "Stop")
                                    : (lang === "bn" ? "বাডির কণ্ঠে ব্যাখ্যা শুনো" : "Listen to Buddy")}
                                </span>
                              </button>
                            </div>
                            <ul style={{ margin: 0, paddingLeft: 18, fontSize: "var(--text-xs)", color: "var(--color-text-secondary)", lineHeight: 1.65 }}>
                              {deep.stepByStepPoints.map((pt, idx) => (
                                <li key={idx}>{pt}</li>
                              ))}
                            </ul>
                            <div style={{ fontSize: "11px", color: "var(--tb-accent)", fontWeight: 600 }}>
                               {deep.memoryTip}
                            </div>
                            <AskAiButton ctx={{
                              question: lang === "bn" ? q.question_bn : (q.question_en || q.question_bn),
                              options: optionsList,
                              studentAnswer: selectedOpt !== undefined ? optionsList[selectedOpt] : null,
                              correctAnswer: correctText,
                              explanation: lang === "bn" ? q.explanation_bn : (q.explanation_en || q.explanation_bn),
                              subject: q.subject || task.subject,
                              chapter: q.chapter || task.title,
                              isCorrect: true,
                              lang: lang === "en" ? "en" : "bn",
                            }} />
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div
                        style={{
                          marginTop: "var(--space-4)",
                          padding: "var(--space-5)",
                          borderRadius: "var(--radius-xl)",
                          background: "var(--tb-wrong-wash)",
                          border: "1px solid var(--tb-wrong)",
                          display: "flex",
                          alignItems: "flex-start",
                          gap: "var(--space-4)",
                          flexWrap: "wrap",
                        }}
                      >
                        <ThinkBuddyMascot
                          state={isThisSpeaking ? "speaking" : "sad"}
                          mouthLevel={isThisSpeaking ? voice.mouthLevel : 0}
                          size={78}
                          customBubble={
                            isThisSpeaking
                              ? (lang === "bn" ? "মন দিয়ে শুনো... " : "Listen closely... ")
                              : deep.wasAnswered
                                ? (lang === "bn" ? "ইস! একটু ভুল হয়ে গেছে " : "Oops! Not quite right ")
                                : (lang === "bn" ? "উত্তর দাওনি! চলো শিখে নিই " : "Skipped! Let's learn it ")
                          }
                        />
                        <div style={{ flex: 1, minWidth: 250, display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                            <div style={{ fontSize: "var(--text-sm)", fontWeight: 800, color: "var(--tb-wrong)" }}>
                              {deep.wasAnswered
                                ? (lang === "bn" ? "❌ তোমার উত্তরটি সঠিক হয়নি — চলো বিস্তারিত বুঝে নিই!" : "❌ Not quite right — let's break it down!")
                                : (lang === "bn" ? "⏭ এই প্রশ্নটির উত্তর দেওয়া হয়নি — সঠিক সমাধান দেখে নাও!" : "⏭ Unanswered — check the solution below!")}
                            </div>

                            <button
                              type="button"
                              onClick={() => handleToggleSpeakExplanation(q.id, deep.speechScript)}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 6,
                                padding: "6px 14px",
                                borderRadius: "var(--radius-full)",
                                border: "1px solid rgba(220, 38, 38, 0.4)",
                                backgroundColor: isThisSpeaking ? "var(--tb-wrong)" : "var(--tb-surface)",
                                color: isThisSpeaking ? "var(--color-text-inverse)" : "var(--tb-wrong)",
                                fontSize: "11px",
                                fontWeight: 700,
                                cursor: "pointer",
                                boxShadow: "0 2px 6px rgba(0,0,0,0.06)",
                              }}
                            >
                              {isThisSpeaking ? <Square size={12} /> : <Volume2 size={14} />}
                              <span>
                                {isThisSpeaking
                                  ? (lang === "bn" ? "থামাও" : "Stop Voice")
                                  : (lang === "bn" ? " বাডির কণ্ঠে ব্যাখ্যা শুনো" : " Hear Buddy Explain")}
                              </span>
                            </button>
                          </div>

                          {deep.whyWrongText && (
                            <div
                              style={{
                                padding: "10px 12px",
                                borderRadius: "var(--radius-md)",
                                backgroundColor: "rgba(239, 68, 68, 0.09)",
                                border: "1px solid rgba(239, 68, 68, 0.28)",
                                fontSize: "var(--text-xs)",
                                color: "var(--tb-wrong)",
                                lineHeight: 1.65,
                              }}
                            >
                              <strong>{lang === "bn" ? "১. কেন ভুল হলো: " : "1. Why your choice was wrong: "}</strong>
                              {deep.whyWrongText}
                            </div>
                          )}

                          <div
                            style={{
                              padding: "12px 14px",
                              borderRadius: "var(--radius-md)",
                              backgroundColor: "rgba(16, 185, 129, 0.1)",
                              border: "1px solid rgba(16, 185, 129, 0.35)",
                              fontSize: "var(--text-xs)",
                              color: "var(--tb-accent)",
                              lineHeight: 1.65,
                            }}
                          >
                            <div style={{ fontWeight: 800, marginBottom: 6 }}>
                              {lang === "bn"
                                ? `✅ সঠিক উত্তর (${fmtNum(lang, q.correctIndex + 1)}): ${correctText}`
                                : `✅ Correct Answer (${q.correctIndex + 1}): ${correctText}`}
                            </div>
                            <div style={{ fontWeight: 700, marginBottom: 4 }}>
                              {lang === "bn" ? "২. ধাপে ধাপে বিস্তারিত ব্যাখ্যা:" : "2. Step-by-step In-Depth Explanation:"}
                            </div>
                            <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4 }}>
                              {deep.stepByStepPoints.map((pt, idx) => (
                                <li key={idx}>{pt}</li>
                              ))}
                            </ul>
                          </div>

                          <div
                            style={{
                              padding: "8px 12px",
                              borderRadius: "var(--radius-md)",
                              backgroundColor: "rgba(245, 158, 11, 0.1)",
                              border: "1px solid rgba(245, 158, 11, 0.3)",
                              fontSize: "11px",
                              color: "var(--tb-pop)",
                              fontWeight: 600,
                              lineHeight: 1.55,
                            }}
                          >
                             <strong>{lang === "bn" ? "৩. মনে রাখার কৌশল: " : "3. Memory Tip: "}</strong>
                            {deep.memoryTip}
                          </div>
                          <AskAiButton ctx={{
                            question: lang === "bn" ? q.question_bn : (q.question_en || q.question_bn),
                            options: optionsList,
                            studentAnswer: selectedOpt !== undefined ? optionsList[selectedOpt] : null,
                            correctAnswer: correctText,
                            explanation: lang === "bn" ? q.explanation_bn : (q.explanation_en || q.explanation_bn),
                            subject: q.subject || task.subject,
                            chapter: q.chapter || task.title,
                            isCorrect: false,
                            lang: lang === "en" ? "en" : "bn",
                          }} />
                        </div>
                      </div>
                    );
                  })()}
                </div>
              );
            })}

            {/* Quiz Submit Button & Feedback */}
            {!quizSubmitted ? (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "var(--space-3)",
                  padding: "var(--space-4)",
                  borderRadius: "var(--radius-lg)",
                  backgroundColor: "var(--color-bg)",
                  border: "1px solid var(--color-border)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "var(--space-3)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
                    <ThinkBuddyMascot
                      state={resultMascotState}
                      size={64}
                      customBubble={resultBubble}
                    />
                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                      <div style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--color-text)" }}>
                        {lang === "bn"
                          ? `উত্তর দেওয়া হয়েছে: ${fmtNum(lang, answeredCount)} / ${fmtNum(lang, quizQuestions.length)}টি প্রশ্ন`
                          : `Answered: ${answeredCount} / ${quizQuestions.length} questions`}
                      </div>
                      {unansweredItems.length > 0 && (
                        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 4, fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
                          <span>{lang === "bn" ? "বাকি প্রশ্ন:" : "Unanswered:"}</span>
                          {unansweredItems.slice(0, 6).map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() =>
                                questionRefs.current[item.id]?.scrollIntoView({ behavior: "smooth", block: "center" })
                              }
                              style={{
                                padding: "2px 7px",
                                borderRadius: "var(--radius-full)",
                                border: "1px solid var(--color-border)",
                                backgroundColor: "var(--color-surface)",
                                color: "var(--color-primary)",
                                fontWeight: 700,
                                fontSize: "11px",
                                cursor: "pointer",
                              }}
                              title={lang === "bn" ? `প্রশ্ন ${fmtNum(lang, item.number)}-এ যান` : `Jump to Q${item.number}`}
                            >
                              {lang === "bn" ? fmtNum(lang, item.number) : item.number}
                            </button>
                          ))}
                          {unansweredItems.length > 6 && (
                            <span>+{lang === "bn" ? fmtNum(lang, unansweredItems.length - 6) : unansweredItems.length - 6}</span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleSubmitQuiz}
                    className="btn-primary touch-target"
                    style={{
                      padding: "12px 24px",
                      fontSize: "var(--text-sm)",
                      fontWeight: 700,
                      cursor: "pointer",
                      opacity: answeredCount === 0 ? 0.85 : 1,
                    }}
                  >
                    {lang === "bn" ? "ফলাফল ও ব্যাখ্যা দেখুন" : "Submit Answers & View Score"}
                  </button>
                </div>

                {quizValidationMsg && (
                  <div
                    role="alert"
                    style={{
                      padding: "8px 12px",
                      borderRadius: "var(--radius-md)",
                      backgroundColor: "rgba(245, 158, 11, 0.12)",
                      border: "1px solid rgba(245, 158, 11, 0.35)",
                      color: "var(--tb-pop)",
                      fontSize: "var(--text-xs)",
                      fontWeight: 700,
                    }}
                  >
                    ⚠ {quizValidationMsg}
                  </div>
                )}
              </div>
            ) : (
              <div
                ref={resultsCardRef}
                style={{
                  backgroundColor: quizPct >= 50 ? "rgba(16, 185, 129, 0.08)" : "rgba(245, 158, 11, 0.08)",
                  border: `1.5px solid ${quizPct >= 50 ? "var(--color-success)" : "var(--color-warning)"}`,
                  borderRadius: "var(--radius-xl)",
                  padding: "var(--space-5)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "var(--space-3)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "var(--space-4)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "var(--space-4)" }}>
                    <ThinkBuddyMascot
                      state={resultMascotState}
                      performanceTone={resultPerformanceTone}
                      size={88}
                      customBubble={resultBubble}
                    />
                    <div>
                      <h3 style={{ fontSize: "var(--text-lg)", fontWeight: 800, margin: 0 }}>
                        {lang === "bn" ? "শিখন মূল্যায়ন সম্পন্ন!" : "Mastery Assessment Completed!"}
                      </h3>
                      <div style={{ fontSize: "var(--text-sm)", color: "var(--color-text-secondary)", marginTop: 2 }}>
                        {lang === "bn" ? "তোমার অর্জিত স্কোর: " : "Your Score: "}
                        <strong style={{ color: quizPct >= 50 ? "var(--color-success)" : "var(--color-warning)", fontSize: "var(--text-base)" }}>
                          {lang === "bn"
                            ? `${fmtNum(lang, quizScore)} / ${fmtNum(lang, quizQuestions.length)} (${fmtNum(lang, quizPct)}%)`
                            : `${quizScore} / ${quizQuestions.length} (${quizPct}%)`}
                        </strong>
                      </div>
                      <p style={{ fontSize: "var(--text-sm)", color: "var(--color-text)", margin: "6px 0 0 0", lineHeight: 1.6 }}>
                        {quizScore === quizQuestions.length
                          ? (lang === "bn" ? "অসাধারণ দক্ষতা! সবগুলো প্রশ্নের সঠিক উত্তর দিয়েছো।" : "Outstanding! You got every question right.")
                          : quizPct >= 70
                          ? (lang === "bn" ? "চমৎকার প্রচেষ্টা! নিয়মিত চর্চায় তোমার দক্ষতা আরও বৃদ্ধি পাবে।" : "Great effort! Continuous practice will strengthen your mastery.")
                          : (lang === "bn" ? "ভালো চেষ্টা করেছো! উপরের প্রতিটি প্রশ্নের ব্যাখ্যা দেখে আবার অনুশীলন করো।" : "Good try! Review the explanations above and try again.")}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleRetakeQuiz}
                    className="btn-secondary touch-target"
                    style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "var(--text-xs)", fontWeight: 700 }}
                  >
                    <RotateCcw size={14} />
                    <span>{lang === "bn" ? "আবার কুইজ দাও" : "Retake Quiz"}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Final Action Bar */}
      <div
        className="card"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "var(--space-4)",
          padding: "var(--space-5)",
          backgroundColor: "var(--color-surface)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
          <ThinkBuddyMascot
            state={progressMascotState}
            performanceTone={sessionProgressPct >= 80 ? "excellent" : undefined}
            size={66}
            customBubble={progressBubble}
          />
          <div>
            <div style={{ fontSize: "var(--text-sm)", fontWeight: 700 }}>
              {lang === "bn" ? "আজকের অধ্যয়ন অগ্রগতি" : "Today's Study Progress"}
            </div>
            <div style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
              {lang === "bn"
                ? `মোট অধ্যয়নকৃত সময়: ${formatTimer(secondsElapsed)} • পৃষ্ঠা ${fmtNum(lang, completedPagesCount)}/${fmtNum(lang, defaultPagesBreakdown.length)} • অগ্রগতি ${fmtNum(lang, sessionProgressPct)}%`
                : `Total Time Spent: ${formatTimer(secondsElapsed)} • Pages ${completedPagesCount}/${defaultPagesBreakdown.length} • Progress ${sessionProgressPct}%`}
            </div>
          </div>
        </div>

        <button
          onClick={handleFinishSession}
          className="btn-primary touch-target"
          style={{
            padding: "12px 28px",
            fontSize: "var(--text-sm)",
            fontWeight: 800,
            borderRadius: "var(--radius-lg)",
            backgroundColor: "var(--color-success)",
            borderColor: "var(--color-success)",
          }}
        >
          {lang === "bn" ? "আজকের সেশন সম্পন্ন করুন (Finish)" : "Complete Today's Session"}
        </button>
      </div>
    </div>
  );
};
