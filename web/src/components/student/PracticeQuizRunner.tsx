"use client";

import React, { useState, useEffect } from "react";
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
import { AlertCircle, CheckCircle, XCircle, ArrowRight, Smartphone, BookOpen, Sparkles, Check, HelpCircle, Volume2, Square } from "lucide-react";
import { CheckmarkDraw } from "@/components/fx/CheckmarkDraw";

interface PracticeQuizRunnerProps {
  lang: Language;
  config?: ClientConfig;
  studentId?: string;
}

export const PracticeQuizRunner: React.FC<PracticeQuizRunnerProps> = ({ lang, config, studentId }) => {
  const t = translations[lang];

  const [activeTab, setActiveTab] = useState<"practice" | "cq_exam" | "assessed_notice">("practice");
  const [attempt, setAttempt] = useState<QuizAttempt | null>(null);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ isCorrect: boolean } | null>(null);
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
  const [cqSubjectFilter, setCqSubjectFilter] = useState<string>("all");
  const [cqTypeFilter, setCqTypeFilter] = useState<string>("all");
  const [cqAnswers, setCqAnswers] = useState<Record<string, string>>({});
  const [cqEvaluations, setCqEvaluations] = useState<Record<string, CQEvaluationResult>>({});
  const [evaluatingCqId, setEvaluatingCqId] = useState<string | null>(null);

  const [quizTopics] = useState<any[]>(() => {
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
  const [selectedTopicId, setSelectedTopicId] = useState<string>("");
  const [qSubject, setQSubject] = useState<string>("");
  const [qLevel, setQLevel] = useState<string>("");
  const [qBoard, setQBoard] = useState<boolean>(false);
  const [qClass, setQClass] = useState<string>("");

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
        classLevel: qClass ? parseInt(qClass, 10) : storedClassLevel(),
        level: qLevel || undefined, board: qBoard || undefined,
      });
      setAttempt(att);
      setFeedback(null);
      setSelectedOption(null);
      setReview(null);
    } catch (e:any) { setQuizError(e?.message || "Quiz start failed. Try again."); } finally {
      setLoading(false);
    }
  };

  const handleAnswer = async () => {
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

      setFeedback({ isCorrect: !!res.is_correct });
      if (res.has_more && res.next_item) {
        setAttempt({ ...attempt, current_item: res.next_item });
        setSelectedOption(null);
      }

      if (!res.has_more) {
        // Finalize attempt
        await apiClient.submitQuizAttempt(attempt.attempt_id, attempt.attempt_token);
        const reviewItems = await apiClient.getQuizReview(attempt.attempt_id);
        setReview(reviewItems);
        setAttempt(null);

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
              await fetch(`/api/proxy/students/${studentId}/study-loop/attempts`, {
                method: "POST",
                headers: { "Content-Type": "application/json", ...(await csrfHeaders()) },
                body: JSON.stringify({
                  topic_id: topic.id,
                  attempt_id: attempt.attempt_id,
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
              }).catch(() => {});
            }
          } catch {}
        }
      }
    } finally {
      setLoading(false);
    }
  };

  const handleEvaluateCq = (question: CQQuestionItem) => {
    const studentAnswer = cqAnswers[question.id] || "";
    if (!studentAnswer.trim()) return;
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

  return (
    <div className="tb-quiz-page" style={{ display: "flex", flexDirection: "column", gap: "var(--space-6)" }}>
      {/* Quiz Mode Selector Header */}
      <div className="tb-quiz-modes" style={{ display: "flex", gap: "var(--space-3)", flexWrap: "wrap" }}>
        <button
          onClick={() => setActiveTab("practice")}
          className={activeTab === "practice" ? "btn-primary touch-target" : "btn-secondary touch-target"}
        >
          {t.student.practiceQuizTitle}
        </button>
        <button
          onClick={() => setActiveTab("cq_exam")}
          className={activeTab === "cq_exam" ? "btn-primary touch-target" : "btn-secondary touch-target"}
          style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
        >
          <BookOpen size={16} />
          <span>{lang === "bn" ? "সৃজনশীল ক ও খ" : "CQ ক & খ"}</span>
        </button>
        <button
          onClick={() => setActiveTab("assessed_notice")}
          className={activeTab === "assessed_notice" ? "btn-primary touch-target" : "btn-secondary touch-target"}
        >
          {t.student.assessedQuizBlockedTitle}
        </button>
      </div>

      {/* CQ Exam Flow with Topic Tagging & Short Answer Evaluation */}
      {activeTab === "cq_exam" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
          {/* Header & Topic Filter Controls */}
          <div className="card" style={{ padding: "var(--space-5)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                  <span className="badge badge-success">
                    {lang === "bn" ? "সৃজনশীল টপিক ম্যাপিং ইঞ্জিন" : "NCTB CQ Topic Mapping"}
                  </span>
                  <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
                    {L(lang, "ক (১ নম্বর) ও খ (২ নম্বর)", "ক (1 mark) & খ (2 marks)")}
                  </span>
                </div>
                <h3 style={{ fontSize: "var(--text-lg)", fontWeight: 700, margin: 0 }}>
                  {lang === "bn" ? "জ্ঞান ও অনুধাবনমূলক সংক্ষিপ্ত উত্তর পরীক্ষা" : "Knowledge & Comprehension Short Answer Exam"}
                </h3>
                <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-secondary)", marginTop: 4 }}>
                  {lang === "bn"
                    ? "প্রতিটি প্রশ্নের সাথে পাঠ্যবইয়ের অধ্যায় ও সুনির্দিষ্ট সাব-টপিক ট্যাগ সংযুক্ত। আপনার উত্তর লিখুন এবং এআই রুব্রিকের মাধ্যমে তাৎক্ষণিক নম্বর যাচাই করুন।"
                    : "Topic-tagged questions with direct NCTB syllabus mapping and criteria-based AI short-answer grading."}
                </p>
              </div>

              {/* Filters */}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <select
                  value={cqSubjectFilter}
                  onChange={(e) => setCqSubjectFilter(e.target.value)}
                  style={{
                    padding: "6px 12px",
                    borderRadius: "var(--radius-md)",
                    border: "1px solid var(--color-border)",
                    backgroundColor: "var(--color-surface)",
                    fontSize: "var(--text-xs)",
                    fontWeight: 600,
                  }}
                >
                  <option value="all">{lang === "bn" ? "সকল বিষয়" : "All Subjects"}</option>
                  {Array.from(new Set(getCQQuestions().map((q) => q.subject))).map((sub) => (
                    <option key={sub} value={sub}>{sub}</option>
                  ))}
                </select>

                <select
                  value={cqTypeFilter}
                  onChange={(e) => setCqTypeFilter(e.target.value)}
                  style={{
                    padding: "6px 12px",
                    borderRadius: "var(--radius-md)",
                    border: "1px solid var(--color-border)",
                    backgroundColor: "var(--color-surface)",
                    fontSize: "var(--text-xs)",
                    fontWeight: 600,
                  }}
                >
                  <option value="all">{lang === "bn" ? "সব ধরনের প্রশ্ন" : "All Types"}</option>
                  <option value="ka_knowledge">{lang === "bn" ? "জ্ঞানমূলক (ক) • ১ নম্বর" : "Knowledge (ক) • 1m"}</option>
                  <option value="kha_comprehension">{lang === "bn" ? "অনুধাবনমূলক (খ) • ২ নম্বর" : "Comprehension (খ) • 2m"}</option>
                </select>
              </div>
            </div>
          </div>

          {/* Questions List */}
          {(() => {
            const questions = getCQQuestions({
              subject: cqSubjectFilter !== "all" ? cqSubjectFilter : undefined,
              type: cqTypeFilter !== "all" ? (cqTypeFilter as any) : undefined,
              language: lang === "en" ? "en" : "bn",
            });

            if (questions.length === 0) {
              return (
                <div className="card" style={{ textAlign: "center", padding: "var(--space-8)" }}>
                  <p style={{ color: "var(--color-text-muted)" }}>
                    {lang === "bn" ? "নির্বাচিত ফিল্টারে কোনো প্রশ্ন পাওয়া যায়নি।" : "No questions found for the selected filter."}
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
                        {q.subject} ⟶ {lang === "bn" ? "অধ্যায়" : "Chapter"} {lang === "bn" ? fmtNum(lang, q.chapter_number) : q.chapter_number}
                      </span>
                      <span style={{ fontSize: "11px", color: "var(--color-text-secondary)", backgroundColor: "var(--color-surface-hover)", padding: "2px 8px", borderRadius: 4 }}>
                        {lang === "bn" ? "টপিক:" : "Topic:"} {q.subtopic_tag}
                      </span>
                    </div>

                    <span style={{ fontSize: "11px", color: "var(--color-text-muted)" }}>
                      {lang === "bn" ? "পাঠ্যবই পৃষ্ঠা:" : "Textbook page:"} {lang === "bn" ? fmtNum(lang, q.printed_page) : q.printed_page}
                    </span>
                  </div>

                  {/* Question Text */}
                  <div style={{ fontSize: "var(--text-md)", fontWeight: 700, color: "var(--color-text)" }}>
                    {idx + 1}. {q.question_bn}
                  </div>

                  {/* Student Answer Textarea */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <textarea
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

                  {/* Evaluation Button */}
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                    <button
                      onClick={() => handleEvaluateCq(q)}
                      disabled={!ans.trim() || isEvaluating}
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
                        <strong style={{ color: "var(--color-primary)" }}>{L(lang, "পাঠ্যবই আদর্শ উত্তর", "Textbook model answer")} ({L(lang, "পৃষ্ঠা", "Page")} {fmtNum(lang, evalRes.textbook_page)}):</strong>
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

      {/* Assessed Quiz Blocking Card */}
      {activeTab === "assessed_notice" && (
        <div
          className="card"
          style={{
            borderLeft: "6px solid var(--color-primary)",
            padding: "var(--space-6)",
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-4)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: "var(--radius-full)",
                backgroundColor: "var(--color-primary-surface)",
                color: "var(--color-primary)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Smartphone size={24} />
            </div>
            <div>
              <h3 style={{ fontSize: "var(--text-lg)", fontWeight: 700 }}>
                {(lang === "bn" ? config?.assessed_quiz_banner?.title_bn : config?.assessed_quiz_banner?.title_en) ||
                  t.student.assessedQuizBlockedTitle}
              </h3>
              <p style={{ fontSize: "var(--text-sm)", color: "var(--color-text-secondary)" }}>
                {(lang === "bn" ? config?.assessed_quiz_banner?.body_bn : config?.assessed_quiz_banner?.body_en) ||
                  "ThinkBuddy অ্যান্ড্রয়েড অ্যাপ শীঘ্রই আসছে। অ্যাপ প্রকাশ না হওয়া পর্যন্ত মূল্যায়ন কুইজ সাময়িকভাবে স্থগিত।"}
              </p>
            </div>
          </div>

          <div
            style={{
              backgroundColor: "var(--color-surface-hover)",
              padding: "var(--space-4)",
              borderRadius: "var(--radius-md)",
              fontSize: "var(--text-sm)",
              lineHeight: 1.6,
            }}
          >
             {L(lang, "মূল্যায়ন কুইজ অ্যাপে পাওয়া যায় — ওয়েবে শুধু অনুশীলনী কুইজ।", "Assessed quiz is in the app — web is practice quiz only.")}
          </div>

          <div>
            <a
              href="https://play.google.com/store/apps/details?id=arc.thinkbuddy.student"
              target="_blank"
              rel="noopener noreferrer"
              className="btn-primary touch-target"
              style={{ display: "inline-flex", gap: "var(--space-2)" }}
            >
              <Smartphone size={18} />
              <span>{t.student.downloadApp}</span>
            </a>
          </div>
        </div>
      )}

      {/* Practice Quiz Flow */}
      {activeTab === "practice" && (
        <div>
          {!attempt && !review && (
            <div className="tb-quiz-filters" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <label style={{ fontSize: "var(--text-xs)", fontWeight: 600 }}>
                {lang === "bn" ? "টপিক:" : "Topic:"}
              </label>
              <select value={selectedTopicId} onChange={(e) => setSelectedTopicId(e.target.value)}
                style={{ padding: "6px 12px", borderRadius: "var(--radius-md)", border: "1px solid var(--color-border)", backgroundColor: "var(--color-surface)", fontSize: "var(--text-xs)", fontWeight: 600 }}>
                <option value="">{lang === "bn" ? "সব টপিক" : "All topics"}</option>
                {quizTopics.map((t) => (
                  <option key={t.id} value={t.id}>{t.subject} — {t.title}</option>
                ))}
              </select>
              <select value={qClass} onChange={(e) => setQClass(e.target.value)} style={{ padding: "6px 12px", borderRadius: "var(--radius-md)", border: "1px solid var(--color-border)", backgroundColor: "var(--color-surface)", fontSize: "var(--text-xs)", fontWeight: 600 }}>
                <option value="">{lang === "bn" ? "আমার শ্রেণি" : "My class"}</option>
                {[6, 7, 8, 9, 10, 11, 12, 13].map((c) => (
                  <option key={c} value={c}>{c === 13 ? (lang === "bn" ? "ভর্তি (Admission)" : "Admission") : lang === "bn" ? `${fmtNum(lang, c)}ম শ্রেণি` : `Class ${c}`}</option>
                ))}
              </select>
              <select value={qSubject} onChange={(e) => setQSubject(e.target.value)} style={{ padding: "6px 12px", borderRadius: "var(--radius-md)", border: "1px solid var(--color-border)", backgroundColor: "var(--color-surface)", fontSize: "var(--text-xs)", fontWeight: 600 }}>
                <option value="">{lang === "bn" ? "সব বিষয় (৬-১০)" : "All subjects (6-10)"}</option>
                {QBANK_SUBJECTS.map((sub) => (
                  <option key={sub.slug} value={sub.slug}>{lang === "bn" ? sub.bn : sub.en}</option>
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
              {quizError && <p style={{color:"var(--tb-wrong)",fontSize:"var(--text-sm)",marginBottom:12}}>{quizError}</p>}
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
                      প্রশ্ন {lang === "bn" ? fmtNum(lang, attempt.current_item.position) : attempt.current_item.position}
                      {attempt.total_items ? ` / ${lang === "bn" ? fmtNum(lang, attempt.total_items) : attempt.total_items}` : ""}
                    </span>
                    <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
                      {L(lang, "অনুশীলনী মোড", "Practice Mode")}
                    </span>
                  </div>
                  <div style={{ fontSize: "var(--text-lg)", fontWeight: 600 }}>
                    <MathRenderer content={attempt.current_item.question_text} />
                  </div>
                </div>
              </div>

              {/* Options */}
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                {attempt.current_item.options.map((opt) => {
                  const isSelected = selectedOption === opt.id;
                  return (
                    <button
                      key={opt.id}
                      onClick={() => setSelectedOption(opt.id)}
                      className="touch-target tb-quiz-option"
                      style={{
                        padding: "var(--space-3) var(--space-4)",
                        borderRadius: "var(--radius-md)",
                        border: isSelected ? "2px solid var(--color-primary)" : "1px solid var(--color-border)",
                        backgroundColor: isSelected ? "var(--color-primary-surface)" : "var(--color-surface)",
                        textAlign: "left",
                        justifyContent: "flex-start",
                        fontWeight: isSelected ? 600 : 400,
                      }}
                    >
                      <MathRenderer content={opt.text} />
                    </button>
                  );
                })}
              </div>

              {/* Immediate Feedback in Practice Mode */}
              {feedback && (
                <div
                  style={{
                    padding: "var(--space-3)",
                    borderRadius: "var(--radius-md)",
                    backgroundColor: feedback.isCorrect
                      ? "var(--color-success-surface)"
                      : "var(--color-danger-surface)",
                    color: feedback.isCorrect ? "var(--color-success)" : "var(--color-danger)",
                    display: "flex",
                    alignItems: "center",
                    gap: "var(--space-2)",
                  }}
                >
                  {feedback.isCorrect ? <CheckmarkDraw size={22} /> : <XCircle size={20} />}
                  <span>{feedback.isCorrect ? L(lang, "সঠিক উত্তর! অভিনন্দন!", "Correct answer! Well done!") : L(lang, "ভুল হয়েছে, সঠিক ব্যাখ্যাটি পর্যালোচনা করো।", "Not quite — review the correct explanation.")}</span>
                </div>
              )}

              {/* Submit / Next Button */}
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  onClick={handleAnswer}
                  disabled={!selectedOption || loading}
                  className="btn-primary touch-target"
                  style={{ display: "inline-flex", gap: "var(--space-2)" }}
                >
                  <span>{loading ? L(lang, "যাচাই হচ্ছে...", "Checking...") : L(lang, "উত্তর জমা দিন", "Submit Answer")}</span>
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
