"use client";

import React, { useState, useEffect, useRef } from "react";
import { QuizAttempt, QuizReviewItem, ClientConfig } from "@/lib/types";
import { Language, translations, toBengaliDigits, fmtNum, L, localizeText } from "@/lib/i18n";
import { apiClient, csrfHeaders } from "@/lib/api-client";
import { QBANK_SUBJECTS, storedClassLevel } from "@/lib/qbank-subjects";
import { MathRenderer } from "@/components/MathRenderer";
import { getCQQuestions, evaluateCQAnswer, CQQuestionItem, CQEvaluationResult } from "@/lib/cq-topic-mapping";
import { ThinkBuddyMascot } from "@/components/student/ThinkBuddyMascot";
import { AskAiButton } from "@/components/student/AskAiButton";
import { genericExplanation } from "@/lib/quiz-help";
import { useVoiceBuddy } from "@/hooks/useVoiceBuddy";
import { AlertCircle, CheckCircle, XCircle, ArrowRight, BookOpen, Sparkles, Check, HelpCircle, Volume2, Square, Camera, X } from "lucide-react";
import { CheckmarkDraw } from "@/components/fx/CheckmarkDraw";

interface PracticeQuizRunnerProps {
  lang: Language;
  config?: ClientConfig;
  studentId?: string;
  classLevel?: number;
  initialTab?: "practice" | "cq_exam";
  hideModeSelector?: boolean;
}

export const PracticeQuizRunner: React.FC<PracticeQuizRunnerProps> = ({ lang, studentId, classLevel, initialTab = "practice", hideModeSelector = false }) => {
  const t = translations[lang];

  const [activeTab, setActiveTab] = useState<"practice" | "cq_exam">(initialTab);
  const [attempt, setAttempt] = useState<QuizAttempt | null>(null);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    isCorrect: boolean;
    correctOptionId?: string | null;
    correctAnswerText?: string | null;
    explanation?: string | null;
  } | null>(null);
  const [pendingNext, setPendingNext] = useState<any>(null);
  // Last question answered: feedback/explanation stays on screen while
  // submit+review finalize in the background; "See results" then opens
  // the (usually already-ready) review instead of a frozen spinner.
  const [awaitingReview, setAwaitingReview] = useState(false);
  const finalizeRef = useRef<Promise<any> | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  useEffect(() => {
    if (!attempt?.deadline_at) { setSecondsLeft(null); return; }
    const tick = () => setSecondsLeft(Math.max(0, Math.round((new Date(attempt.deadline_at!).getTime() - Date.now()) / 1000)));
    tick(); const id = setInterval(tick, 1000); return () => clearInterval(id);
  }, [attempt?.deadline_at]);
  const [review, setReview] = useState<QuizReviewItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [quizError, setQuizError] = useState("");
  const [speakingPos, setSpeakingPos] = useState<number | null>(null);

  const voice = useVoiceBuddy({
    onTranscriptUpdate: () => {},
    lang: lang === "en" ? "en" : "bn",
  });

  useEffect(() => {
    if (!voice.isSpeaking) {
      setSpeakingPos(null);
    }
  }, [voice.isSpeaking]);

  const handleToggleSpeak = (pos: number, text: string) => {
    if (voice.isSpeaking && speakingPos === pos) {
      voice.stopSpeaking();
      setSpeakingPos(null);
      return;
    }
    setSpeakingPos(pos);
    voice.speakText(text, "friendly", lang === "en" ? "en" : "bn");
  };

  // CQ Exam Module State
  const [cqSubjectFilter, setCqSubjectFilter] = useState<string>("");
  const [cqChapterFilter, setCqChapterFilter] = useState<string>("");
  const [cqTypeFilter, setCqTypeFilter] = useState<string>("all");
  const [cqAnswers, setCqAnswers] = useState<Record<string, string>>({});
  const [cqEvaluations, setCqEvaluations] = useState<Record<string, CQEvaluationResult>>({});
  const [evaluatingCqId, setEvaluatingCqId] = useState<string | null>(null);
  const [cqPhotos, setCqPhotos] = useState<Record<string, string>>({});
  const [cqPhotoSubmitted, setCqPhotoSubmitted] = useState<Record<string, boolean>>({});

  const [quizTopics, setQuizTopics] = useState<any[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved = JSON.parse(localStorage.getItem("tb_study_loop_topics") || "[]");
      const seen = new Set<string>();
      return (Array.isArray(saved) ? saved : []).filter((t: any) => {
        const key = `${t.subject}|${t.title}`.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    } catch { return []; }
  });
  const [setupClass, setSetupClass] = useState<number | undefined>(undefined);
  const [selectedTopicId, setSelectedTopicId] = useState<string>("");
  const [qSubject, setQSubject] = useState<string>("");
  const [qLevel, setQLevel] = useState<string>("");
  const [qBoard, setQBoard] = useState<boolean>(false);
  const [qClass, setQClass] = useState<string>("");
  const [apiCq, setApiCq] = useState<any[] | null>(null);
  const [cqLoading, setCqLoading] = useState(false);

  // Dynamic Practice (user bug 2026-12-25): subjects/chapters/class
  // come from the saved study-loop setup on the server, not only a
  // possibly stale localStorage mirror from an older setup/class.
  useEffect(() => {
    if (!studentId) return;
    let cancelled = false;
    fetch(`/api/proxy/students/${studentId}/study-loop`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (cancelled || !j) return;
        const cls = j?.setup?.class_level;
        if (cls >= 6 && cls <= 13) {
          setSetupClass(cls);
          try { localStorage.setItem("tb_class_level", String(cls)); } catch {}
        }
        const topics = Array.isArray(j?.topics) ? j.topics : [];
        if (topics.length) {
          const seen = new Set<string>();
          setQuizTopics(topics.filter((t: any) => {
            const key = `${t.subject}|${t.title}`.toLowerCase();
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          }));
          try { localStorage.setItem("tb_study_loop_topics", JSON.stringify(topics)); } catch {}
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [studentId]);

  const effectiveClass = qClass ? parseInt(qClass, 10)
    : setupClass || classLevel || storedClassLevel();

  const startQuiz = async () => {
    setLoading(true); setQuizError("");
    try {
      const topic = quizTopics.find((t) => t.id === selectedTopicId);
      const att = await apiClient.startPracticeQuiz(studentId || "", {
        language: lang === "en" ? "en" : "bn",
        // Topic judges that chapter: bank matching is subject+chapter+
        // class (topic id is not a bank concept, so never send it as one).
        subject: qSubject || topic?.subject_slug || topic?.subject || undefined,
        chapter: topic?.title || undefined,
        classLevel: effectiveClass,
        level: qLevel || undefined, board: qBoard || undefined,
      });
      setAttempt(att);
      setFeedback(null);
      setSelectedOption(null);
      setReview(null);
      setAwaitingReview(false);
      finalizeRef.current = null;
    } catch (e:any) { setQuizError(e?.message || "Quiz start failed. Try again."); } finally {
      setLoading(false);
    }
  };

  const handleAnswer = async () => {
    if (attempt && awaitingReview) {
      // Feedback/explanation for the last question was readable while
      // submit+review ran in the background; open the review now.
      setLoading(true);
      try {
        if (!finalizeRef.current) {
          // Retry after a failed finalize (submit is idempotent).
          const attemptId = attempt.attempt_id;
          const attemptToken = attempt.attempt_token;
          finalizeRef.current = (async () => {
            await apiClient.submitQuizAttempt(attemptId, attemptToken);
            return apiClient.getQuizReview(attemptId);
          })();
        }
        const reviewItems = await finalizeRef.current;
        if (reviewItems) { setReview(reviewItems); setAttempt(null); }
        setAwaitingReview(false); setFeedback(null); setSelectedOption(null);
      } catch (e: any) {
        finalizeRef.current = null; // next tap retries (submit is idempotent)
        setQuizError(e?.message || (lang === "bn" ? "ফলাফল লোড হয়নি। আবার চেষ্টা করো।" : "Results did not load. Try again."));
      } finally { setLoading(false); }
      return;
    }
    if (attempt && pendingNext) {
      setAttempt({ ...attempt, current_item: pendingNext });
      setPendingNext(null); setFeedback(null); setSelectedOption(null); setQuizError("");
      return;
    }
    if (!attempt || !selectedOption) return;
    setLoading(true);
    try {
      const res = await apiClient.answerQuizItem(
        attempt.attempt_id,
        attempt.current_item.position,
        attempt.current_item.item_nonce,
        selectedOption,
        attempt.attempt_token
      );

      setFeedback({
        isCorrect: !!res.is_correct,
        correctOptionId: res.correct_option_id,
        correctAnswerText: res.correct_answer_text,
        explanation: res.explanation,
      });
      if (res.has_more && res.next_item) {
        // Stay on this question showing feedback; Next advances.
        setPendingNext(res.next_item);
      }

      if (!res.has_more) {
        // Last question: keep its feedback/explanation on screen and
        // finalize (submit -> review) in the background. The old flow
        // chained answer+submit+review+study-loop before showing
        // anything, so the last check felt like a long freeze.
        setAwaitingReview(true);
        const attemptId = attempt.attempt_id;
        const attemptToken = attempt.attempt_token;
        finalizeRef.current = (async () => {
        await apiClient.submitQuizAttempt(attemptId, attemptToken);
        const reviewItems = await apiClient.getQuizReview(attemptId);

        if (typeof window !== "undefined" && reviewItems.length > 0) {
          try {
            const correctCount = reviewItems.filter((item: QuizReviewItem) => item.is_correct).length;
            const percentage = Math.round((correctCount / reviewItems.length) * 100);
            localStorage.setItem(
              "tb_last_quiz_result",
              JSON.stringify({
                score: correctCount,
                total: reviewItems.length,
                percentage,
                subject: lang === "bn" ? "অনুশীলনী কুইজ" : "Practice Quiz",
                timestamp: new Date().toISOString(),
              })
            );
            window.dispatchEvent(new Event("tb_performance_updated"));
            // Propagate score to Study Loop topic -> Progress/routine.
            const norm = (x:any)=>String(x||"").toLowerCase().replace(/[^a-z0-9\u0980-\u09ff]+/g," ").trim();
            const topic = quizTopics.find((t) => t.id === selectedTopicId) ||
              quizTopics.find((t) => reviewItems.some((r: any) =>
                (t.concept_id && r.concept_id === t.concept_id) ||
                (t.chapter_id && r.chapter_id === t.chapter_id) ||
                (r.concept_id && norm(t.title).includes(norm(r.concept_id))) ||
                (r.concept_id && norm(t.id).includes(norm(r.concept_id))))) ||
              // All-topics quiz: still measure against the weakest topic
              // so Progress/mastery moves instead of silently dropping.
              [...quizTopics].sort((a,b)=>(a.score??45)-(b.score??45))[0];
            if (studentId && topic) {
              // Fire-and-forget: Progress propagation must not delay
              // the review the student is waiting to see.
              csrfHeaders().then((csrf) => fetch(`/api/proxy/students/${studentId}/study-loop/attempts`, {
                method: "POST",
                headers: { "Content-Type": "application/json", ...csrf },
                body: JSON.stringify({
                  topic_id: topic.id,
                  attempt_id: attemptId,
                  kind: "quiz",
                  questions: reviewItems.map((r: QuizReviewItem) => ({
                    correct: !!r.is_correct,
                    subject: topic.subject_slug || topic.subject,
                    chapter: topic.title,
                    stem: (r.question_text || "").slice(0, 500),
                  })),
                }),
              }).then((r) => (r.ok ? r.json() : null)).then((json) => {
                if (json?.topics) {
                  localStorage.setItem("tb_study_loop_scores", JSON.stringify(json.topics));
                  window.dispatchEvent(new Event("tb_study_loop_updated"));
                  window.dispatchEvent(new Event("tb_performance_updated"));
                }
              })).catch(() => {});
            }
          } catch {}
        }
        return reviewItems;
        })();
        // Avoid an unhandled rejection if the student leaves before
        // tapping "See results"; the tap handler still sees the error.
        finalizeRef.current.catch(() => {});
      }
    } catch (e: any) {
      // Never strand the student on question 1 with no message.
      const expired = /deadline|expired/i.test(String(e?.message || ""));
      setQuizError(expired
        ? (lang === "bn" ? "সময় শেষ হয়ে গেছে। নতুন করে কুইজ শুরু করো।" : "Time is up. Start a new quiz to continue.")
        : e?.message || (lang === "bn" ? "উত্তর জমা হয়নি। আবার চেষ্টা করো।" : "Answer was not submitted. Try again."));
      if (expired) { setAttempt(null); setFeedback(null); setPendingNext(null); setAwaitingReview(false); }
    } finally {
      setLoading(false);
    }
  };

  const handleCqPhoto = (id: string, file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => setCqPhotos((p) => ({ ...p, [id]: e.target?.result as string }));
    reader.readAsDataURL(file);
  };

  const handleEvaluateCq = (question: CQQuestionItem) => {
    const studentAnswer = cqAnswers[question.id] || "";
    if (!studentAnswer.trim() && !cqPhotos[question.id]) return;
    if (!studentAnswer.trim()) {
      // Photo-only: submitted placeholder, no fake AI marks.
      setCqPhotoSubmitted((p) => ({ ...p, [question.id]: true }));
      return;
    }
    setEvaluatingCqId(question.id);
    setTimeout(() => {
      const res = evaluateCQAnswer(question, studentAnswer);
      setCqEvaluations((prev) => ({ ...prev, [question.id]: res }));
      // CQ score propagates to the matching study-loop topic once.
      if (studentId && !cqEvaluations[question.id]) {
        const topic = quizTopics.find((t) =>
          question.subtopic_tag && String(t.title || "").toLowerCase().includes(question.subtopic_tag.toLowerCase()));
        if (topic) {
          csrfHeaders().then((csrf) => fetch(`/api/proxy/students/${studentId}/study-loop/attempts`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...csrf },
            body: JSON.stringify({ topic_id: topic.id, kind: "quiz",
              attempt_id: `cq-${question.id}`,
              questions: [{ correct: res.is_full_marks }] }),
          })).then((r) => (r.ok ? r.json() : null)).then((json) => {
            if (json?.topics) {
              localStorage.setItem("tb_study_loop_scores", JSON.stringify(json.topics));
              window.dispatchEvent(new Event("tb_study_loop_updated"));
            }
          }).catch(() => {});
        }
      }
      setEvaluatingCqId(null);
    }, 400);
  };

  // Simple flow: subject -> chapter -> start. Class/level/board/type
  // stay hidden under "More options" with sensible defaults.
  // Selected subjects first, then every question-bank subject: the
  // picker must never hide a subject the student selected in setup.
  const quizSubjectOptions = (() => {
    const map = new Map<string, string>();
    for (const t of quizTopics) {
      const slug = String(t.subject_slug || t.subject || "");
      if (slug && !map.has(slug)) map.set(slug, String(t.subject || slug));
    }
    for (const s of QBANK_SUBJECTS) {
      if (!map.has(s.slug)) map.set(s.slug, lang === "bn" ? s.bn : s.en);
    }
    return Array.from(map.entries()).map(([slug, label]) => ({ slug, label }));
  })();
  const quizChapterTopics = quizTopics.filter((t: any) => !qSubject || (t.subject_slug || t.subject) === qSubject);
  const cqAll = getCQQuestions({ language: lang === "en" ? "en" : "bn" });
  const cqSubject = cqSubjectFilter || quizSubjectOptions[0]?.slug || "";
  const cqSubjectLabel = quizSubjectOptions.find((s) => s.slug === cqSubject)?.label || cqSubject;
  const cqChapterTopics = quizTopics.filter((t: any) => (t.subject_slug || t.subject) === cqSubject);
  const cqChapter = cqChapterFilter;
  const selectStyle: React.CSSProperties = { width: "100%", minHeight: 48, padding: "10px 12px", borderRadius: "var(--radius-md)", border: "1px solid var(--color-border)", backgroundColor: "var(--color-surface)", fontSize: "var(--text-sm)", fontWeight: 600 };
  const stepLabel: React.CSSProperties = { display: "block", fontSize: "var(--text-xs)", fontWeight: 700, marginBottom: 6, color: "var(--color-text-secondary)" };

  // CQ ক & খ from the real written-question bank for the student's
  // own class/subject/chapter; static bank only as offline fallback.
  useEffect(() => {
    if (activeTab !== "cq_exam" || !cqSubject) return;
    let cancelled = false;
    setCqLoading(true);
    const chapterTitle = cqChapterTopics.find((t: any) => t.id === cqChapter)?.title;
    apiClient.getWrittenQuestions({
      subject: cqSubject,
      chapter: chapterTitle || undefined,
      classLevel: effectiveClass,
      format: "creative_part",
      limit: 10,
    }).then((r: any) => {
      if (cancelled) return;
      const items = (Array.isArray(r?.items) ? r.items : []).filter((q: any) => (q.question || "").trim());
      setApiCq(items.length ? items : null);
    }).catch(() => { if (!cancelled) setApiCq(null); })
      .finally(() => { if (!cancelled) setCqLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, cqSubject, cqChapter, effectiveClass, lang]);

  return (
    <div className="tb-quiz-page" style={{ display: "flex", flexDirection: "column", gap: "var(--space-6)" }}>
      {/* Quiz Mode Selector Header (hidden inside the Practice panel,
          which owns the three-way choice) */}
      {!hideModeSelector && (
      <div className="tb-quiz-modes" style={{ display: "flex", gap: "var(--space-3)", flexWrap: "wrap" }}>
        <button aria-pressed={activeTab === "practice"}
          onClick={() => setActiveTab("practice")}
          className={activeTab === "practice" ? "btn-primary touch-target" : "btn-secondary touch-target"}
        >
          {t.student.practiceQuizTitle}
        </button>
        <button aria-pressed={activeTab === "cq_exam"}
          onClick={() => setActiveTab("cq_exam")}
          className={activeTab === "cq_exam" ? "btn-primary touch-target" : "btn-secondary touch-target"}
          style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
        >
          <BookOpen size={16} />
          <span>{lang === "bn" ? "সৃজনশীল ক ও খ" : "CQ ক & খ"}</span>
        </button>
      </div>
      )}

      {/* CQ Exam Flow with Topic Tagging & Short Answer Evaluation */}
      {activeTab === "cq_exam" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
          {/* Header & Topic Filter Controls */}
          <div className="card" style={{ padding: "var(--space-5)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
              <div>
                <h3 style={{ fontSize: "var(--text-lg)", fontWeight: 700, margin: 0 }}>
                  {lang === "bn" ? "সৃজনশীল ক ও খ" : "CQ ক & খ"}
                </h3>
                <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-secondary)", marginTop: 4 }}>
                  {lang === "bn" ? "উত্তর লেখো অথবা খাতার ছবি আপলোড করো।" : "Write the answer or upload a notebook picture."}
                </p>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 10, width: "100%" }}>
                <div>
                  <label className="tb-step-label" style={stepLabel}>{lang === "bn" ? "১. বিষয়" : "1. Subject"}</label>
                  <select value={cqSubject} aria-label={lang === "bn" ? "বিষয়" : "Subject"} onChange={(e) => { setCqSubjectFilter(e.target.value); setCqChapterFilter(""); }} style={selectStyle}>
                    {quizSubjectOptions.map((sub) => <option key={sub.slug} value={sub.slug}>{sub.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="tb-step-label" style={stepLabel}>{lang === "bn" ? "২. অধ্যায়" : "2. Chapter"}</label>
                  <select value={cqChapter} aria-label={lang === "bn" ? "অধ্যায়" : "Chapter"} onChange={(e) => setCqChapterFilter(e.target.value)} style={selectStyle}>
                    <option value="">{lang === "bn" ? "সব অধ্যায়" : "All chapters"}</option>
                    {cqChapterTopics.map((t: any) => <option key={t.id} value={t.id}>{t.title}</option>)}
                  </select>
                </div>
                <details style={{ alignSelf: "end" }}>
                  <summary style={{ cursor: "pointer", fontSize: "var(--text-xs)", fontWeight: 600, padding: "12px 4px" }}>{lang === "bn" ? "আরও অপশন" : "More options"}</summary>
                  <select value={cqTypeFilter} onChange={(e) => setCqTypeFilter(e.target.value)} style={selectStyle} aria-label={lang === "bn" ? "প্রশ্নের ধরন" : "Question type"}>
                    <option value="all">{lang === "bn" ? "ক ও খ দুটোই" : "Both ক & খ"}</option>
                    <option value="ka_knowledge">{lang === "bn" ? "শুধু ক" : "Only ক"}</option>
                    <option value="kha_comprehension">{lang === "bn" ? "শুধু খ" : "Only খ"}</option>
                  </select>
                </details>
              </div>
            </div>
          </div>

          {/* Questions List */}
          {(() => {
            // Real chapter number/page only (audit: Chapter 0 / page 0).
            // Selected topic carries chapter_number; bank item may too.
            const selectedCqTopic = cqChapterTopics.find((t: any) => t.id === cqChapter);
            const parseChapterNo = (v: any): number => {
              const n = Number(v);
              if (Number.isFinite(n) && n > 0) return n;
              const text = String(v || "").replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d)));
              const m = text.match(/(?:chapter|অধ্যায়|অধ্যায়|unit|lesson|পাঠ)\s*[-:]?\s*(\d+)/i);
              return m ? parseInt(m[1], 10) : 0;
            };
            const apiQuestions = (apiCq || []).flatMap((q: any) => {
              const parts = Array.isArray(q.parts) && q.parts.length
                ? q.parts.filter((pt: any) => pt.part === "ক" || pt.part === "খ")
                : [{ part: "ক", marks: 1, text: q.question }];
              return parts.map((pt: any, pi: number) => ({
                id: `api-${q.id}-${pi}`,
                subject: cqSubjectLabel,
                chapter_number:
                  parseChapterNo(q.chapter_number) ||
                  parseChapterNo(selectedCqTopic?.chapter_number) ||
                  parseChapterNo(q.chapter) ||
                  parseChapterNo(selectedCqTopic?.title),
                subtopic_tag: String(q.chapter || selectedCqTopic?.title || cqSubjectLabel),
                printed_page: Number(q.printed_page || q.page || 0) || 0,
                type: pt.part === "খ" ? "kha_comprehension" as const : "ka_knowledge" as const,
                type_label_bn: pt.part === "খ" ? "খ (অনুধাবন)" : "ক (জ্ঞান)",
                marks: pt.marks || (pt.part === "খ" ? 2 : 1),
                question_bn: pt.text,
                keywords: [] as string[],
                key_rubric_points: [] as string[],
                model_answer_bn: String(q.model_answer || q.explanation || ""),
              }));
            }).filter((q: any) => cqTypeFilter === "all" || q.type === cqTypeFilter);
            const questions = apiQuestions.length ? apiQuestions : getCQQuestions({
              subject: cqSubjectLabel || undefined,
              type: cqTypeFilter !== "all" ? (cqTypeFilter as any) : undefined,
              language: lang === "en" ? "en" : "bn",
            });

            if (questions.length === 0) {
              return (
                <div className="card" style={{ textAlign: "center", padding: "var(--space-8)" }}>
                  <p style={{ color: "var(--color-text-muted)" }}>
                    {cqLoading
                      ? (lang === "bn" ? "প্রশ্ন লোড হচ্ছে..." : "Loading questions...")
                      : (lang === "bn" ? "এই অধ্যায়ে প্রশ্ন নেই। অন্য অধ্যায় বেছে নাও।" : "No questions in this chapter. Pick another chapter.")}
                  </p>
                </div>
              );
            }

            return questions.map((q, idx) => {
              const evalRes = cqEvaluations[q.id];
              const isEvaluating = evaluatingCqId === q.id;
              const ans = cqAnswers[q.id] || "";

              return (
                <div key={q.id} className="card" style={{ display: "flex", flexDirection: "column", gap: 12, padding: "var(--space-5)" }}>
                  {/* Inline Topic Tagging Header */}
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span
                        className="badge"
                        style={{
                          backgroundColor: q.type === "ka_knowledge" ? "var(--tb-highlight-wash)" : "var(--tb-highlight-wash)",
                          color: q.type === "ka_knowledge" ? "var(--tb-highlight)" : "var(--tb-highlight)",
                          fontWeight: 700,
                          fontSize: "11px",
                        }}
                      >
                        {q.type_label_bn} • {lang === "bn" ? fmtNum(lang, q.marks) : q.marks} {lang === "bn" ? "নম্বর" : "mark"}
                      </span>
                      <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--color-primary)" }}>
                        {q.subject}
                        {q.chapter_number > 0
                          ? <> ⟶ {lang === "bn" ? "অধ্যায়" : "Chapter"} {fmtNum(lang, q.chapter_number)}</>
                          : q.subtopic_tag && q.subtopic_tag !== q.subject
                            ? <> ⟶ {q.subtopic_tag}</>
                            : null}
                      </span>
                      {q.chapter_number > 0 && q.subtopic_tag && (
                        <span style={{ fontSize: "11px", color: "var(--color-text-secondary)", backgroundColor: "var(--color-surface-hover)", padding: "2px 8px", borderRadius: 4 }}>
                          {lang === "bn" ? "টপিক:" : "Topic:"} {q.subtopic_tag}
                        </span>
                      )}
                    </div>

                    {q.printed_page > 0 && (
                      <span style={{ fontSize: "11px", color: "var(--color-text-muted)" }}>
                        {lang === "bn" ? "পাঠ্যবই পৃষ্ঠা:" : "Textbook page:"} {fmtNum(lang, q.printed_page)}
                      </span>
                    )}
                  </div>

                  {/* Question Text */}
                  <div style={{ fontSize: "var(--text-md)", fontWeight: 700, color: "var(--color-text)" }}>
                    {idx + 1}. {q.question_bn}
                  </div>

                  {/* Student Answer Textarea */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <textarea
                      aria-label={lang === "bn" ? "তোমার উত্তর" : "Your answer"}
                      value={ans}
                      onChange={(e) => setCqAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                      placeholder={lang === "bn" ? "খাতায় উত্তর যেভাবে লেখো, সেভাবে সংক্ষেপে তোমার উত্তরটি এখানে টাইপ করো..." : "Write your concise short answer here..."}
                      rows={3}
                      style={{
                        width: "100%",
                        padding: "10px 14px",
                        borderRadius: "var(--radius-md)",
                        border: "1px solid var(--color-border)",
                        backgroundColor: "var(--color-surface)",
                        fontSize: "var(--text-sm)",
                        lineHeight: 1.5,
                        resize: "vertical",
                      }}
                    />
                  </div>

                  {/* Photo upload beside the answer */}
                  <div className="tb-cq-photo-row">
                    <label className="btn-secondary touch-target tb-upload-btn">
                      <Camera size={15} aria-hidden />
                      {cqPhotos[q.id] ? (lang === "bn" ? "ছবি বদলাও" : "Change picture") : (lang === "bn" ? "ছবি আপলোড" : "Upload picture")}
                      <input type="file" accept="image/*" capture="environment" className="tb-upload-input"
                        aria-label={lang === "bn" ? "ছবি আপলোড" : "Upload picture"}
                        onChange={(e) => handleCqPhoto(q.id, e.target.files?.[0])} />
                    </label>
                    {cqPhotoSubmitted[q.id] && (
                      <span className="tb-homework-cq-done"><Check size={14} aria-hidden /> {lang === "bn" ? "ছবি জমা হয়েছে" : "Picture submitted"}</span>
                    )}
                  </div>
                  {cqPhotos[q.id] && (
                    <div className="tb-cq-photo-preview">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={cqPhotos[q.id]} alt={lang === "bn" ? "খাতার ছবি" : "Notebook picture"} />
                      <button type="button" aria-label={lang === "bn" ? "ছবি সরাও" : "Remove picture"}
                        onClick={() => { setCqPhotos((p) => { const c = { ...p }; delete c[q.id]; return c; }); setCqPhotoSubmitted((p) => ({ ...p, [q.id]: false })); }}>
                        <X size={15} aria-hidden />
                      </button>
                    </div>
                  )}

                  {/* Evaluation Button */}
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                    <button
                      onClick={() => handleEvaluateCq(q)}
                      disabled={(!ans.trim() && !cqPhotos[q.id]) || isEvaluating}
                      className="btn-primary touch-target"
                      style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "12px", padding: "8px 16px" }}
                    >
                      <Sparkles size={16} />
                      <span>{isEvaluating ? L(lang, "মূল্যায়ন হচ্ছে...", "Evaluating...") : L(lang, "এআই মূল্যায়ন ও নম্বর যাচাই", "AI Evaluation & Mark Check")}</span>
                    </button>
                  </div>

                  {/* Immediate AI Feedback & Criteria Breakdown */}
                  {evalRes && (
                    <div
                      style={{
                        padding: "var(--space-4)",
                        borderRadius: "var(--radius-md)",
                        backgroundColor: evalRes.is_full_marks ? "var(--color-success-surface)" : "var(--color-surface-hover)",
                        border: `1px solid ${evalRes.is_full_marks ? "var(--color-success)" : "var(--color-border)"}`,
                        display: "flex",
                        flexDirection: "column",
                        gap: 10,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          {evalRes.is_full_marks ? <CheckCircle size={20} color="var(--color-success)" /> : <AlertCircle size={20} color="var(--tb-pop)" />}
                          <span style={{ fontWeight: 700, fontSize: "var(--text-sm)" }}>
                            {L(lang, "প্রাপ্ত নম্বর:", "Score:")} {fmtNum(lang, evalRes.score)} / {fmtNum(lang, evalRes.max_marks)}
                          </span>
                        </div>
                        <span style={{ fontSize: "11px", fontWeight: 600, color: evalRes.is_full_marks ? "var(--color-success)" : "var(--tb-pop)" }}>
                          {evalRes.is_full_marks ? L(lang, "✓ পূর্ণ নম্বর অর্জিত", "✓ Full marks") : L(lang, "আংশিক মূল্যায়ন", "Partial evaluation")}
                        </span>
                      </div>

                      <p style={{ fontSize: "var(--text-xs)", margin: 0, lineHeight: 1.6, color: "var(--color-text)" }}>
                        {evalRes.feedback_bn}
                      </p>

                      {/* Rubric Points */}
                      <div style={{ fontSize: "11px", display: "flex", flexDirection: "column", gap: 4 }}>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                          <span style={{ fontWeight: 600, color: "var(--color-text-secondary)" }}>{L(lang, "শনাক্তকৃত কী-ওয়ার্ড:", "Detected keywords:")}</span>
                          {evalRes.matched_keywords.length > 0 ? (
                            evalRes.matched_keywords.map((k, i) => (
                              <span key={i} style={{ backgroundColor: "var(--tb-accent-wash)", color: "var(--tb-accent)", padding: "1px 6px", borderRadius: 4, fontWeight: 600 }}>
                                ✓ {k}
                              </span>
                            ))
                          ) : (
                            <span style={{ color: "var(--color-text-muted)" }}>{L(lang, "কোনোটি মেলেনি", "None matched")}</span>
                          )}
                        </div>

                        {evalRes.missing_keywords.length > 0 && (
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                            <span style={{ fontWeight: 600, color: "var(--tb-pop)" }}>{L(lang, "অনুপস্থিত বা আবশ্যক পয়েন্ট:", "Missing / required points:")}</span>
                            {evalRes.missing_keywords.map((k, i) => (
                              <span key={i} style={{ backgroundColor: "var(--tb-pop-wash)", color: "var(--tb-pop)", padding: "1px 6px", borderRadius: 4 }}>
                                ⚠ {k}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Model Answer Drawer */}
                      <div style={{ backgroundColor: "var(--color-surface)", padding: 10, borderRadius: 6, border: "1px solid var(--color-border)", fontSize: "11px", lineHeight: 1.6 }}>
                        <strong style={{ color: "var(--color-primary)" }}>{L(lang, "পাঠ্যবই আদর্শ উত্তর", "Textbook model answer")}{evalRes.textbook_page > 0 ? <> ({L(lang, "পৃষ্ঠা", "Page")} {fmtNum(lang, evalRes.textbook_page)})</> : null}:</strong>
                        <div style={{ marginTop: 4, color: "var(--color-text)" }}>{evalRes.model_answer}</div>
                      </div>
                    </div>
                  )}
                </div>
              );
            });
          })()}
        </div>
      )}

      {/* Practice Quiz Flow */}
      {activeTab === "practice" && (
        <div>
          {!attempt && !review && (
            <div className="card" style={{ padding: "var(--space-5)", display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))", gap: 12, alignItems: "end" }}>
              <div>
                <label className="tb-step-label" style={stepLabel}>{lang === "bn" ? "১. বিষয় বেছে নাও" : "1. Choose subject"}</label>
                <select value={qSubject} aria-label={lang === "bn" ? "বিষয়" : "Subject"} onChange={(e) => { setQSubject(e.target.value); setSelectedTopicId(""); }} style={selectStyle}>
                  <option value="">{lang === "bn" ? "সব বিষয়" : "All subjects"}</option>
                  {quizSubjectOptions.map((sub) => <option key={sub.slug} value={sub.slug}>{sub.label}</option>)}
                </select>
              </div>
              <div>
                <label className="tb-step-label" style={stepLabel}>{lang === "bn" ? "২. অধ্যায় বেছে নাও" : "2. Choose chapter"}</label>
                <select value={selectedTopicId} aria-label={lang === "bn" ? "অধ্যায়" : "Chapter"} onChange={(e) => setSelectedTopicId(e.target.value)} style={selectStyle} disabled={!quizChapterTopics.length}>
                  <option value="">{lang === "bn" ? "সব অধ্যায়" : "All chapters"}</option>
                  {quizChapterTopics.map((t: any) => <option key={t.id} value={t.id}>{t.title}</option>)}
                </select>
              </div>
              <details>
                <summary style={{ cursor: "pointer", fontSize: "var(--text-xs)", fontWeight: 600, padding: "12px 4px" }}>{lang === "bn" ? "আরও অপশন" : "More options"}</summary>
                <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingTop: 8 }}>
                  <select value={qClass} onChange={(e) => setQClass(e.target.value)} style={selectStyle} aria-label={lang === "bn" ? "শ্রেণি" : "Class"}>
                    <option value="">{lang === "bn" ? "আমার শ্রেণি" : "My class"}</option>
                    {[6, 7, 8, 9, 10, 11, 12, 13].map((c) => (
                      <option key={c} value={c}>{c === 13 ? (lang === "bn" ? "ভর্তি (Admission)" : "Admission") : lang === "bn" ? `${fmtNum(lang, c)}ম শ্রেণি` : `Class ${c}`}</option>
                    ))}
                  </select>
                  <span className="tb-pill-tabs" role="group" aria-label={lang === "bn" ? "লেভেল" : "Level"}>
                    {([["", lang === "bn" ? "সব লেভেল" : "All levels"], ["easy", lang === "bn" ? "সহজ" : "Easy"], ["medium", lang === "bn" ? "মাঝারি" : "Medium"], ["hard", lang === "bn" ? "কঠিন" : "Hard"]] as const).map(([v, label]) => (
                      <button key={v || "all"} type="button" aria-pressed={qLevel === v} onClick={() => setQLevel(v)}>{label}</button>
                    ))}
                    <button type="button" className="tb-pill-board" aria-pressed={qBoard} onClick={() => setQBoard(!qBoard)}>
                      {lang === "bn" ? "বোর্ড-স্টাইল" : "Board-style"}
                    </button>
                  </span>
                </div>
              </details>
            </div>
          )}
          {!attempt && !review && (
            <div className="card tb-quiz-startcard" style={{ textAlign: "center", padding: "var(--space-8)" }}>
              <div style={{ display: "flex", justifyContent: "center", marginBottom: "var(--space-4)" }}>
                <ThinkBuddyMascot
                  state="idle"
                  size={84}
                  customBubble={lang === "bn" ? "চলো কুইজ দিয়ে পড়া ঝালাই করে নিই! " : "Let's test our knowledge with a quiz! "}
                />
              </div>
              <h3 style={{ fontSize: "var(--text-xl)", fontWeight: 700, marginBottom: "var(--space-2)" }}>
                {t.student.practiceQuizTitle}
              </h3>
              <p
                style={{
                  color: "var(--color-text-secondary)",
                  marginBottom: "var(--space-5)",
                  maxWidth: 540,
                  margin: "0 auto var(--space-5)",
                }}
              >
                {t.student.practiceQuizNotice}
              </p>
              {quizError && <p role="alert" style={{color:"var(--tb-wrong)",fontSize:"var(--text-sm)",marginBottom:12}}>{quizError}</p>}
              <button onClick={startQuiz} disabled={loading} className="btn-primary touch-target">
                {loading ? L(lang, "শুরু হচ্ছে...", "Starting...") : L(lang, "অনুশীলন শুরু করুন", "Start Practice")}
              </button>
            </div>
          )}

          {/* Active Question Item */}
          {attempt && (
            <div className="card" style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
              {/* Duolingo Mascot Question Coaching Banner */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "var(--space-4)",
                  padding: "var(--space-3) var(--space-4)",
                  borderRadius: "var(--radius-lg)",
                  backgroundColor: feedback
                    ? feedback.isCorrect
                      ? "rgba(16, 185, 129, 0.1)"
                      : "rgba(239, 68, 68, 0.08)"
                    : "rgba(16, 185, 129, 0.05)",
                  border: feedback
                    ? feedback.isCorrect
                      ? "1px solid rgba(16, 185, 129, 0.3)"
                      : "1px solid rgba(239, 68, 68, 0.2)"
                    : "1px solid rgba(16, 185, 129, 0.15)",
                }}
              >
                <ThinkBuddyMascot
                  state={
                    loading
                      ? "thinking"
                      : feedback
                      ? feedback.isCorrect
                        ? "happy"
                        : "sad"
                      : selectedOption
                      ? "thinking"
                      : "idle"
                  }
                  size={76}
                  customBubble={
                    loading
                      ? (lang === "bn" ? "উত্তর যাচাই করছি... ⏳" : "Checking answer...")
                      : feedback
                      ? feedback.isCorrect
                        ? (lang === "bn" ? " দারুণ! সঠিক উত্তর! +১০" : " Awesome! Correct! +10")
                        : (lang === "bn" ? " মন খারাপ কোরো না, আবার চেষ্টা করো!" : " Keep going, try again!")
                      : selectedOption
                      ? (lang === "bn" ? "নিশ্চিত? উত্তর জমা দাও! " : "Confident? Submit answer! ")
                      : (lang === "bn" ? "সঠিক উত্তরটি বাছাই করো " : "Choose the right option ")
                  }
                />
                <div style={{ flex: 1 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                    <span className="badge badge-success">
                      {lang === "bn" ? "প্রশ্ন" : "Question"} {lang === "bn" ? fmtNum(lang, attempt.current_item.position) : attempt.current_item.position}
                      {attempt.total_items ? ` / ${lang === "bn" ? fmtNum(lang, attempt.total_items) : attempt.total_items}` : ""}
                    </span>
                    <span style={{ fontSize: "var(--text-xs)", color: secondsLeft !== null && secondsLeft < 60 ? "var(--tb-wrong)" : "var(--color-text-muted)", fontWeight: 700 }}>
                      {L(lang, "অনুশীলনী মোড", "Practice Mode")}
                      {secondsLeft !== null && ` · ${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`}
                    </span>
                  </div>
                  <div style={{ fontSize: "var(--text-lg)", fontWeight: 600 }}>
                    <MathRenderer content={attempt.current_item.question_text} />
                  </div>
                </div>
              </div>

              {/* Options */}
              <div role="radiogroup" aria-label={lang === "bn" ? "উত্তরের অপশন" : "Answer options"} style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                {attempt.current_item.options.map((opt) => {
                  const isSelected = selectedOption === opt.id;
                  // After answering, mark the correct option green and
                  // a wrong pick red right here -- not only in the
                  // end-of-quiz review 19 questions later.
                  const isCorrectOpt = !!feedback && !!feedback.correctOptionId && opt.id === feedback.correctOptionId;
                  const isWrongPick = !!feedback && isSelected && !feedback.isCorrect;
                  return (
                    <button
                      key={opt.id}
                      role="radio"
                      aria-checked={isSelected}
                      aria-label={isCorrectOpt ? `${opt.text} (${lang === "bn" ? "সঠিক উত্তর" : "correct answer"})` : opt.text}
                      disabled={!!pendingNext || !!feedback}
                      onClick={() => setSelectedOption(opt.id)}
                      className="touch-target tb-quiz-option"
                      style={{
                        padding: "var(--space-3) var(--space-4)",
                        borderRadius: "var(--radius-md)",
                        border: isCorrectOpt
                          ? "2px solid var(--color-success)"
                          : isWrongPick
                            ? "2px solid var(--color-danger)"
                            : isSelected ? "2px solid var(--color-primary)" : "1px solid var(--color-border)",
                        backgroundColor: isCorrectOpt
                          ? "var(--color-success-surface)"
                          : isWrongPick
                            ? "var(--color-danger-surface)"
                            : isSelected ? "var(--color-primary-surface)" : "var(--color-surface)",
                        textAlign: "left",
                        justifyContent: "flex-start",
                        fontWeight: isSelected || isCorrectOpt ? 600 : 400,
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      <MathRenderer content={opt.text} />
                      {isCorrectOpt && <Check size={18} aria-hidden style={{ marginLeft: "auto", color: "var(--color-success)", flexShrink: 0 }} />}
                      {isWrongPick && <X size={18} aria-hidden style={{ marginLeft: "auto", color: "var(--color-danger)", flexShrink: 0 }} />}
                    </button>
                  );
                })}
              </div>

              {/* Immediate Feedback in Practice Mode */}
              {feedback && (
                <div
                  role="status"
                  aria-live="polite"
                  style={{
                    padding: "var(--space-3)",
                    borderRadius: "var(--radius-md)",
                    backgroundColor: feedback.isCorrect
                      ? "var(--color-success-surface)"
                      : "var(--color-danger-surface)",
                    color: feedback.isCorrect ? "var(--color-success)" : "var(--color-danger)",
                    display: "flex",
                    alignItems: "flex-start",
                    gap: "var(--space-2)",
                  }}
                >
                  {feedback.isCorrect ? <CheckmarkDraw size={22} /> : <XCircle size={20} />}
                  <div style={{ flex: 1 }}>
                    <div>{feedback.isCorrect ? L(lang, "সঠিক উত্তর! অভিনন্দন!", "Correct answer! Well done!") : L(lang, "ভুল হয়েছে — সঠিক উত্তরটি সবুজে চিহ্নিত।", "Not quite — the correct option is marked green.")}</div>
                    {!feedback.isCorrect && feedback.correctAnswerText && (
                      <div style={{ fontWeight: 700, marginTop: 4 }}>
                        {lang === "bn" ? "সঠিক উত্তর: " : "Correct answer: "}
                        <MathRenderer content={feedback.correctAnswerText} />
                      </div>
                    )}
                    {feedback.explanation && (
                      <div style={{ marginTop: 4, color: "var(--color-text)" }}>
                        <strong>{lang === "bn" ? "ব্যাখ্যা: " : "Explanation: "}</strong>
                        <MathRenderer content={feedback.explanation} />
                      </div>
                    )}
                  </div>
                </div>
              )}

              {quizError && <p role="alert" style={{ color: "var(--tb-wrong)", fontSize: "var(--text-sm)", margin: 0 }}>{quizError}</p>}
              {/* Submit / Next Button */}
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  onClick={handleAnswer}
                  disabled={(!selectedOption && !pendingNext && !awaitingReview) || loading}
                  className="btn-primary touch-target"
                  style={{ display: "inline-flex", gap: "var(--space-2)" }}
                >
                  <span>{loading ? L(lang, "যাচাই হচ্ছে...", "Checking...") : awaitingReview ? L(lang, "ফলাফল দেখো", "See results") : pendingNext ? L(lang, "পরের প্রশ্ন", "Next question") : L(lang, "উত্তর জমা দিন", "Submit Answer")}</span>
                  <ArrowRight size={18} />
                </button>
              </div>
            </div>
          )}

          {/* Review Summary */}
          {review && (() => {
            const correctCount = review.filter((item) => item.is_correct).length;
            const totalCount = review.length || 1;
            const scorePct = Math.round((correctCount / totalCount) * 100);
            const reviewState = scorePct >= 50 ? "happy" : "thinking";
            const reviewTone = scorePct >= 80 ? "excellent" : scorePct >= 50 ? "good" : "needs_boost";
            const reviewBubble =
              scorePct >= 80
                ? (lang === "bn"
                    ? `অসাধারণ! ${fmtNum(lang, correctCount)}/${fmtNum(lang, totalCount)} (${fmtNum(lang, scorePct)}%)! `
                    : `Awesome! ${correctCount}/${totalCount} (${scorePct}%)! `)
                : scorePct >= 50
                  ? (lang === "bn"
                      ? `ভালো করেছো! ${fmtNum(lang, correctCount)}/${fmtNum(lang, totalCount)} সঠিক! `
                      : `Nice effort! ${correctCount}/${totalCount} correct! `)
                  : (lang === "bn"
                      ? `মন খারাপ কোরো না (${fmtNum(lang, correctCount)}/${fmtNum(lang, totalCount)})! চলো ব্যাখ্যাগুলো পড়ি `
                      : `Keep going (${correctCount}/${totalCount})! Let's check explanations `);

            return (
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
              <div
                className="card"
                style={{
                  backgroundColor: scorePct >= 50 ? "var(--color-success-surface)" : "rgba(245, 158, 11, 0.08)",
                  border: `1px solid ${scorePct >= 50 ? "var(--color-success)" : "var(--color-warning)"}`,
                  textAlign: "center",
                  padding: "var(--space-6)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "center", marginBottom: "var(--space-3)" }}>
                  <ThinkBuddyMascot
                    state={reviewState}
                    performanceTone={reviewTone}
                    size={110}
                    customBubble={reviewBubble}
                  />
                </div>
                <h3 style={{ fontSize: "var(--text-xl)", fontWeight: 700, marginTop: "var(--space-2)" }}>
                  {L(lang, "অনুশীলনী কুইজ সমাপ্ত!", "Practice quiz complete!")} • {fmtNum(lang, correctCount)}/{fmtNum(lang, totalCount)} ({fmtNum(lang, scorePct)}%)
                </h3>
                <p style={{ color: "var(--color-text-secondary)" }}>
                  {L(lang, "নিচে আপনার প্রতিটি প্রশ্নের উত্তর ও ব্যাখ্যা পর্যালোচনা করুন।", "Review every question, answer and explanation below.")}
                </p>
              </div>

              {review.map((item) => (
                <div key={item.position} className="card" style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span className="badge badge-success">
                      প্রশ্ন {lang === "bn" ? fmtNum(lang, item.position) : item.position}
                    </span>
                    <span className={item.is_correct ? "badge badge-success" : "badge badge-danger"}>
                      {item.is_correct ? L(lang, "সঠিক", "Correct") : L(lang, "ভুল", "Wrong")}
                    </span>
                  </div>

                  <div style={{ fontWeight: 600 }}>
                    <MathRenderer content={item.question_text} />
                  </div>

                  {(() => {
                    const topic = quizTopics.find((t) => t.id === selectedTopicId);
                    const helpCtx = {
                      question: item.question_text,
                      options: (item.options || []).map((o) => o.text),
                      studentAnswer: item.selected_answer_text || null,
                      correctAnswer: item.correct_answer_text || null,
                      explanation: item.explanation || "",
                      subject: topic?.subject || qSubject || null,
                      chapter: topic?.title || null,
                      isCorrect: item.is_correct,
                      lang: (lang === "en" ? "en" : "bn") as "bn" | "en",
                    };
                    const explanationText = genericExplanation(helpCtx);
                    const isThisSpeaking = voice.isSpeaking && speakingPos === item.position;
                    const speechText = item.is_correct
                      ? (lang === "bn"
                          ? `সাবাশ! প্রশ্ন ${fmtNum(lang, item.position)} সঠিক হয়েছে। ব্যাখ্যা: ${explanationText}`
                          : `Great job on question ${item.position}! Explanation: ${explanationText}`)
                      : (lang === "bn"
                          ? `মন খারাপ কোরো না! প্রশ্ন ${fmtNum(lang, item.position)} এর সঠিক ব্যাখ্যা শোনো: ${explanationText}`
                          : `Don't worry! Here is the explanation for question ${item.position}: ${explanationText}`);

                    return (
                    <div
                      style={{
                        backgroundColor: item.is_correct ? "rgba(16, 185, 129, 0.08)" : "rgba(239, 68, 68, 0.07)",
                        border: item.is_correct ? "1.5px solid rgba(16, 185, 129, 0.35)" : "2px solid rgba(239, 68, 68, 0.35)",
                        padding: item.is_correct ? "var(--space-3)" : "var(--space-4)",
                        borderRadius: "var(--radius-lg)",
                        fontSize: "var(--text-sm)",
                        color: "var(--color-text-secondary)",
                        display: "flex",
                        alignItems: "center",
                        gap: "var(--space-3)",
                        flexWrap: "wrap",
                      }}
                    >
                      <ThinkBuddyMascot
                        state={isThisSpeaking ? "speaking" : item.is_correct ? "happy" : "sad"}
                        mouthLevel={isThisSpeaking ? voice.mouthLevel : 0}
                        size={item.is_correct ? 54 : 74}
                        customBubble={
                          isThisSpeaking
                            ? (lang === "bn" ? "শোনো... " : "Listening... ")
                            : item.is_correct
                              ? (lang === "bn" ? "সাবাশ! সঠিক! " : "Great! Correct! ")
                              : (lang === "bn" ? "ইস! ভুল হয়ে গেছে " : "Oops! Missed it ")
                        }
                      />
                      <div style={{ flex: 1, minWidth: 220 }}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6, marginBottom: 4 }}>
                          <div style={{ fontWeight: 700, color: item.is_correct ? "var(--color-success)" : "var(--tb-wrong)" }}>
                            {item.is_correct
                              ? (lang === "bn" ? "✅ সঠিক উত্তর দিয়েছো!" : "✅ Correct Answer!")
                              : (lang === "bn" ? "❌ ভুল উত্তর — চলো সঠিক ব্যাখ্যাটি দেখি!" : "❌ Incorrect — let's review why!")}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleToggleSpeak(item.position, speechText)}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 5,
                              padding: "4px 10px",
                              borderRadius: "var(--radius-full)",
                              border: `1px solid ${item.is_correct ? "rgba(16, 185, 129, 0.45)" : "rgba(220, 38, 38, 0.4)"}`,
                              backgroundColor: isThisSpeaking ? (item.is_correct ? "var(--tb-accent)" : "var(--tb-wrong)") : "var(--tb-surface)",
                              color: isThisSpeaking ? "var(--color-text-inverse)" : (item.is_correct ? "var(--tb-accent)" : "var(--tb-wrong)"),
                              fontSize: "11px",
                              fontWeight: 700,
                              cursor: "pointer",
                            }}
                          >
                            {isThisSpeaking ? <Square size={11} /> : <Volume2 size={13} />}
                            <span>
                              {isThisSpeaking
                                ? (lang === "bn" ? "থামাও" : "Stop")
                                : (lang === "bn" ? " ব্যাখ্যা শুনো" : " Listen")}
                            </span>
                          </button>
                        </div>
                        {(item.selected_answer_text || item.correct_answer_text) && (
                          <div style={{ fontSize: "var(--text-xs)", marginBottom: 4 }}>
                            {item.selected_answer_text && (
                              <div>{lang === "bn" ? "তোমার উত্তর: " : "Your answer: "}<MathRenderer content={item.selected_answer_text} /></div>
                            )}
                            {item.correct_answer_text && (
                              <div style={{ fontWeight: 700, color: "var(--color-success)" }}>
                                {lang === "bn" ? "সঠিক উত্তর: " : "Correct answer: "}<MathRenderer content={item.correct_answer_text} />
                              </div>
                            )}
                          </div>
                        )}
                        <div>
                           <strong>{lang === "bn" ? "ব্যাখ্যা:" : "Explanation:"}</strong> <MathRenderer content={explanationText} />
                        </div>
                        <div style={{ marginTop: 8 }}>
                          <AskAiButton ctx={helpCtx} />
                        </div>
                      </div>
                    </div>
                    );
                  })()}
                </div>
              ))}

              <button onClick={() => setReview(null)} className="btn-secondary touch-target">
                {L(lang, "নতুন কুইজ নিন", "Take a New Quiz")}
              </button>
            </div>
            );
          })()}
        </div>
      )}
    </div>
  );
};
