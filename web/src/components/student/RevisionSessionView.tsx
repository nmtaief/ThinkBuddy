"use client";

import React, { useEffect, useState } from "react";
import {
  RotateCcw,
  CheckCircle2,
  XCircle,
  ArrowRight,
  Sparkles,
  Award,
  ChevronLeft,
  BookOpen,
  Volume2,
  Square,
} from "lucide-react";
import {
  AuthenticRevisionItem,
  getActiveRevisionQueue,
  recordRevisionReviewOutcome,
} from "@/lib/revision-queue-engine";
import { toBengaliDigits, fmtNum, L, localizeText } from "@/lib/i18n";
import { ThinkBuddyMascot } from "@/components/student/ThinkBuddyMascot";
import { useVoiceBuddy } from "@/hooks/useVoiceBuddy";
import { buildDeepQuestionExplanation } from "@/lib/deep-explanation-engine";

interface RevisionSessionViewProps {
  studentId?: string;
  onBackToProgress: () => void;
  lang?: "bn" | "en";
  initialItems?: AuthenticRevisionItem[];
}

export default function RevisionSessionView({
  studentId,
  onBackToProgress,
  lang = "bn",
  initialItems,
}: RevisionSessionViewProps) {
  const [items] = useState<AuthenticRevisionItem[]>(() => {
    if (initialItems && initialItems.length > 0) return initialItems;
    const all = getActiveRevisionQueue();
    const due = all.filter((i) => i.is_due);
    return due.length > 0 ? due : all.slice(0, 5);
  });

  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [score, setScore] = useState(0);
  const [boxTransitions, setBoxTransitions] = useState<
    { id: string; oldBox: number; newBox: number; nextDueDate: string; isCorrect: boolean }[]
  >([]);
  const [isCompleted, setIsCompleted] = useState(false);
  const [revealed, setRevealed] = useState(false);
  // Real bank MCQ per due chapter (exact-chapter scope only), else a
  // revision-card Q/A, else an honest recall self-check. Never the old
  // "Revised / Not yet" pseudo-question.
  const [realQuestions, setRealQuestions] = useState<Record<string, AuthenticRevisionItem["question"]>>({});
  const [questionsLoading, setQuestionsLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { apiClient } = await import("@/lib/api-client");
        const entries = await Promise.all(items.map(async (item) => {
          try {
            const r = await apiClient.getTopicQuestions({
              subject: item.subject_slug || item.subject,
              chapter: item.chapter_title,
              classLevel: item.class_level,
              language: lang === "en" ? "en" : "bn",
              limit: 10,
            });
            const pool = (Array.isArray(r?.items) ? r.items : []).filter(
              (q: any) => Array.isArray(q.options) && q.options.length >= 3
                && Number.isInteger(q.correct_index) && q.correct_index >= 0
                && q.correct_index < q.options.length && q.question);
            if (String(r?.matched_scope || "").startsWith("exact-chapter") && pool.length) {
              const seed = `${item.id}-${new Date().toISOString().slice(0, 10)}`;
              let h = 0; for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
              const q = pool[h % pool.length];
              return [item.id, {
                question_bn: String(q.question),
                options_bn: q.options.map(String),
                correctIndex: q.correct_index,
                explanation_bn: String(q.explanation || ""),
                textbook_page: 0,
              }] as const;
            }
          } catch {}
          try {
            const r = await apiClient.listRevisionCards({
              subject: item.subject_slug || item.subject,
              chapter: item.chapter_title,
              classLevel: item.class_level,
              limit: 5,
            });
            const card = (Array.isArray(r?.items) ? r.items : []).find(
              (c: any) => c.front && Array.isArray(c.back_points) && c.back_points.length
                && !/মূল পয়েন্টগুলো মনে করো/.test(String(c.front)));
            if (card) {
              return [item.id, {
                question_bn: String(card.front),
                options_bn: [],
                correctIndex: -1,
                explanation_bn: card.back_points.map(String).join(" "),
                textbook_page: 0,
              }] as const;
            }
          } catch {}
          return null;
        }));
        if (!cancelled) {
          setRealQuestions(Object.fromEntries(entries.filter(Boolean) as any));
        }
      } finally {
        if (!cancelled) setQuestionsLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentItem = items[currentIndex];
  const currentQuestion = currentItem
    ? realQuestions[currentItem.id] || currentItem.question
    : null;
  const isRecall = !!currentQuestion && currentQuestion.options_bn.length === 0;
  const voice = useVoiceBuddy({
    onTranscriptUpdate: () => {},
    lang: lang === "en" ? "en" : "bn",
  });

  const handleSelectOption = (idx: number) => {
    if (isSubmitted) return;
    setSelectedOption(idx);
  };

  const handleSubmitAnswer = (recallKnown?: boolean) => {
    if (isSubmitted || !currentItem || !currentQuestion) return;
    if (recallKnown === undefined && selectedOption === null) return;
    const isCorrect = recallKnown !== undefined
      ? recallKnown
      : selectedOption === currentQuestion.correctIndex;
    setIsSubmitted(true);

    if (isCorrect) {
      setScore((prev) => prev + 1);
    }

    // Persist real Leitner transition locally + backend-first sync:
    // backend attempt advances/resets ladder and rebuilds routine, so
    // the next /study-loop fetch cannot overwrite the outcome.
    const { transition } = recordRevisionReviewOutcome(currentItem.id, isCorrect);
    if (studentId) {
      (async () => {
        try {
          const { csrfHeaders } = await import("@/lib/api-client");
          const res = await fetch(`/api/proxy/students/${studentId}/study-loop/attempts`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(await csrfHeaders()) },
            body: JSON.stringify({ topic_id: currentItem.id, kind: "revision",
              attempt_id: `rev-${currentItem.id}-${new Date().toISOString().slice(0,10)}-${currentIndex}`,
              questions: [{ correct: isCorrect }] }),
          });
          if (res.ok) {
            const json = await res.json().catch(() => null);
            if (json?.topics) { const { storeLoopPayload } = await import("@/lib/routine-sync"); storeLoopPayload(json); }
            window.dispatchEvent(new Event("tb_study_loop_updated"));
            window.dispatchEvent(new Event("tb_performance_updated"));
          }
        } catch {}
      })();
    }
    setBoxTransitions((prev) => [...prev, transition]);
  };

  const handleNext = () => {
    if (currentIndex + 1 < items.length) {
      setCurrentIndex((prev) => prev + 1);
      setSelectedOption(null);
      setIsSubmitted(false);
      setRevealed(false);
    } else {
      setIsCompleted(true);
    }
  };

  if (!currentItem || items.length === 0) {
    return (
      <div className="max-w-xl mx-auto py-12 px-4 text-center space-y-5">
        <div className="w-16 h-16 bg-emerald-100 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-400 rounded-full flex items-center justify-center mx-auto shadow-md">
          <CheckCircle2 className="w-8 h-8" />
        </div>
        <h2 className="text-xl font-bold text-slate-900 dark:text-white">
          {lang === "bn" ? "আজকের কোনো রিভিশন বাকি নেই!" : "No Revision Items Due Today!"}
        </h2>
        <p className="text-sm text-slate-500">
          {lang === "bn"
            ? "সবগুলো লাইটনার বক্সের নির্ধারিত রিভিশন সম্পন্ন হয়েছে। নতুন অধ্যায় পড়ে রিভিশন কিউ বৃদ্ধি করো।"
            : "All scheduled Leitner box revisions are up to date. Keep studying new chapters to grow your queue."}
        </p>
        <button
          onClick={onBackToProgress}
          className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-xl shadow-md transition-all cursor-pointer"
        >
          {lang === "bn" ? "রিভিশন কিউতে ফিরুন" : "Back to Revision Queue"}
        </button>
      </div>
    );
  }

  if (isCompleted) {
    const revPct = items.length > 0 ? Math.round((score / items.length) * 100) : 0;
    const revBubble =
      revPct >= 80
        ? (lang === "bn"
            ? `চমৎকার রিভিশন! ${fmtNum(lang, score)}/${fmtNum(lang, items.length)} সঠিক! `
            : `Awesome revision! ${score}/${items.length} correct! `)
        : revPct >= 50
          ? (lang === "bn"
              ? `ভালো হয়েছে! ${fmtNum(lang, score)}/${fmtNum(lang, items.length)} সঠিক `
              : `Nice work! ${score}/${items.length} correct `)
          : (lang === "bn"
              ? `ভুলগুলো বক্স ১-এ রাখা হয়েছে — আরেকবার চর্চা করো! `
              : `Missed items moved to Box 1 — keep practicing! `);

    return (
      <div className="max-w-xl mx-auto py-10 px-4 text-center space-y-6">
        <div className="flex justify-center">
          <ThinkBuddyMascot
            state={revPct >= 50 ? "happy" : "thinking"}
            performanceTone={revPct >= 80 ? "excellent" : revPct >= 50 ? "good" : "needs_boost"}
            size={104}
            customBubble={revBubble}
          />
        </div>

        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">
            {lang === "bn" ? "রিভিশন সেশন সম্পন্ন!" : "Revision Session Completed!"}
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            {lang === "bn"
              ? `তুমি ${fmtNum(lang, items.length)}টি প্রশ্নের মধ্যে ${fmtNum(lang, score)}টি সঠিক উত্তর দিয়েছ।`
              : `You scored ${score} out of ${items.length} revision questions.`}
          </p>
        </div>

        {/* Leitner Box Movement Summary */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-left space-y-3 shadow-sm">
          <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wide flex items-center justify-between">
            <span>{lang === "bn" ? "লাইটনার বাক্স স্থানান্তর (Leitner Movement)" : "Leitner Repetition Movement"}</span>
            <span className="text-[11px] text-slate-500 font-normal">
              {lang === "bn" ? "সঠিক ⟶ বক্স বৃদ্ধি • ভুল ⟶ বক্স ১ এ রিসেট" : "Correct ⟶ Next Box • Wrong ⟶ Reset to Box 1"}
            </span>
          </h4>
          <div className="space-y-2">
            {boxTransitions.map((t, idx) => {
              const it = items[idx];
              return (
                <div
                  key={idx}
                  className="flex items-center justify-between text-xs p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800"
                >
                  <div className="flex items-center gap-2">
                    {t.isCorrect ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 flex-shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-500 flex-shrink-0" />
                    )}
                    <div>
                      <div className="font-bold text-slate-800 dark:text-slate-200">
                        {it?.subject}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {it?.chapter_title}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 font-mono text-[11px]">
                      Box {t.oldBox}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                    <span
                      className={`px-2 py-0.5 rounded font-mono text-[11px] font-bold ${
                        t.isCorrect
                          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                          : "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300"
                      }`}
                    >
                      Box {t.newBox}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <button
          onClick={onBackToProgress}
          className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-xl shadow-md transition-all cursor-pointer"
        >
          {lang === "bn" ? "রিভিশন কিউতে ফিরুন" : "Back to Revision Queue"}
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      {/* Header bar */}
      <div className="flex items-center justify-between">
        <button
          onClick={onBackToProgress}
          className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
          {lang === "bn" ? "ফিরে যান" : "Back"}
        </button>

        <div className="flex items-center gap-2">
          <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
            {lang === "bn" ? "প্রশ্ন " : "Question "} {lang === "bn" ? fmtNum(lang, currentIndex + 1) : currentIndex + 1} / {lang === "bn" ? fmtNum(lang, items.length) : items.length}
          </span>
          <span className="text-xs font-semibold px-2 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 flex items-center gap-1">
            <RotateCcw className="w-3 h-3" /> Box {currentItem.box} ({lang === "bn" ? `${fmtNum(lang, currentItem.interval_days)} দিন ব্যবধান` : `${currentItem.interval_days}d interval`})
          </span>
        </div>
      </div>

      {/* Progress tracker bar */}
      <div className="w-full bg-slate-200 dark:bg-slate-800 h-1.5 rounded-full overflow-hidden">
        <div
          className="h-full bg-indigo-600 rounded-full transition-all duration-300"
          style={{ width: `${((currentIndex + 1) / items.length) * 100}%` }}
        />
      </div>

      {/* Question Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-5">
        <div>
          <div className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 mb-1 flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5" />
            {currentItem.subject} • {currentItem.chapter_title}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">
             {currentItem.book_title}{currentItem.printed_page_start > 1 ? ` (${lang === "bn" ? "পৃষ্ঠা" : "Page"} ${lang === "bn" ? fmtNum(lang, currentItem.printed_page_start) : currentItem.printed_page_start}–${lang === "bn" ? fmtNum(lang, currentItem.printed_page_end) : currentItem.printed_page_end})` : ""}
          </div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white leading-relaxed">
            {questionsLoading ? (lang === "bn" ? "প্রশ্ন লোড হচ্ছে…" : "Loading question…") : currentQuestion?.question_bn}
          </h3>
        </div>

        {/* Options */}
        <div className="space-y-2.5">
          {(currentQuestion?.options_bn || []).map((opt, idx) => {
            let stateClass = "border-slate-200 dark:border-slate-800 hover:border-indigo-400";
            if (selectedOption === idx) {
              stateClass = "border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/20";
            }
            if (isSubmitted) {
              if (idx === currentQuestion?.correctIndex) {
                stateClass = "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 font-semibold";
              } else if (selectedOption === idx) {
                stateClass = "border-rose-500 bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200 font-semibold";
              }
            }

            return (
              <button
                key={idx}
                type="button"
                onClick={() => handleSelectOption(idx)}
                disabled={isSubmitted}
                className={`w-full text-left p-3.5 rounded-xl border text-xs sm:text-sm transition-all flex items-center justify-between cursor-pointer ${stateClass}`}
              >
                <span>{opt}</span>
                {isSubmitted && idx === currentQuestion?.correctIndex && (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                )}
                {isSubmitted && selectedOption === idx && idx !== currentQuestion?.correctIndex && (
                  <XCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
                )}
              </button>
            );
          })}
        </div>

        {/* Recall self-check: reveal the answer, then self-report.
            Self-report is never labelled "Incorrect". */}
        {isRecall && !questionsLoading && (
          <div className="space-y-3">
            {!revealed && !isSubmitted ? (
              <button type="button" onClick={() => setRevealed(true)}
                className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-xl cursor-pointer">
                {lang === "bn" ? "উত্তর দেখো" : "Show answer"}
              </button>
            ) : (
              <>
                <div className="rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/60 dark:bg-indigo-950/30 p-4 text-sm leading-relaxed">
                  {currentQuestion?.explanation_bn || (lang === "bn"
                    ? "সংজ্ঞা, মূল সূত্র আর একটা উদাহরণ — এই তিনটা নিজের ভাষায় বলতে পারলেই জানা।"
                    : "Definition, key formula and one example — if you can say all three, you know it.")}
                </div>
                {!isSubmitted && (
                  <div className="flex gap-2">
                    <button type="button" onClick={() => handleSubmitAnswer(false)}
                      className="px-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-xl cursor-pointer">
                      {lang === "bn" ? "এখনো কাঁচা" : "Still shaky"}
                    </button>
                    <button type="button" onClick={() => handleSubmitAnswer(true)}
                      className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-xl cursor-pointer">
                      {lang === "bn" ? "মনে ছিল" : "I knew it"}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Explanation & Textbook Evidence Citation */}
        {isSubmitted && !isRecall && currentQuestion && (() => {
          const deep = buildDeepQuestionExplanation({
            questionText: currentQuestion.question_bn,
            options: currentQuestion.options_bn,
            selectedIndex: selectedOption,
            correctIndex: currentQuestion.correctIndex,
            baseExplanation: currentQuestion.explanation_bn,
            subject: currentItem.subject,
            pageRange: String(currentQuestion.textbook_page || ""),
            lang: lang === "en" ? "en" : "bn",
          });
          const correctOptText = currentQuestion.options_bn[currentQuestion.correctIndex];

          return (
            <div
              className={`rounded-xl border text-xs flex flex-col sm:flex-row items-start gap-4 ${
                deep.isCorrect
                  ? "p-4 bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60"
                  : "p-5 bg-rose-50/70 dark:bg-rose-950/30 border-rose-300 dark:border-rose-800/60"
              }`}
            >
              <ThinkBuddyMascot
                state={voice.isSpeaking ? "speaking" : deep.isCorrect ? "happy" : "sad"}
                mouthLevel={voice.isSpeaking ? voice.mouthLevel : 0}
                size={deep.isCorrect ? 56 : 74}
                customBubble={
                  voice.isSpeaking
                    ? (lang === "bn" ? "শোনো... " : "Listen... ")
                    : deep.isCorrect
                      ? (lang === "bn" ? "সাবাশ! ঠিক হয়েছে! " : "Bravo! Correct! ")
                      : (lang === "bn" ? "ইস! একটু ভুল হয়েছে " : "Oops! Missed it ")
                }
              />
              <div className="flex-1 space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className={`font-bold flex items-center gap-1.5 ${deep.isCorrect ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}`}>
                    <Sparkles className="w-3.5 h-3.5" />
                    {deep.isCorrect
                      ? (lang === "bn" ? "✅ সঠিক উত্তর! পাঠ্যবইয়ের প্রমাণ:" : "✅ Correct! Textbook Evidence:")
                      : (lang === "bn" ? "❌ ভুল উত্তর — চলো বিস্তারিত বুঝে নিই!" : "❌ Incorrect — let's review the textbook explanation!")}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      voice.isSpeaking
                        ? voice.stopSpeaking()
                        : voice.speakText(deep.speechScript, "friendly", lang === "en" ? "en" : "bn")
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-bold cursor-pointer ${
                      voice.isSpeaking
                        ? "bg-rose-600 text-white border-rose-600"
                        : "bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50"
                    }`}
                  >
                    {voice.isSpeaking ? <Square className="w-3 h-3" /> : <Volume2 className="w-3.5 h-3.5" />}
                    {voice.isSpeaking
                      ? (lang === "bn" ? "থামাও" : "Stop")
                      : (lang === "bn" ? " বাডির কণ্ঠে ব্যাখ্যা শুনো" : " Listen to Buddy")}
                  </button>
                </div>

                {deep.whyWrongText && (
                  <p className="text-rose-800 dark:text-rose-200 bg-rose-100/70 dark:bg-rose-900/30 px-3 py-2 rounded-lg leading-relaxed">
                    <strong>{lang === "bn" ? "১. কেন ভুল হলো: " : "1. Why wrong: "}</strong>
                    {deep.whyWrongText}
                  </p>
                )}

                <div className="bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/50 rounded-lg p-3 space-y-1.5">
                  <div className="font-bold text-emerald-800 dark:text-emerald-200">
                    ✅ {lang === "bn" ? "সঠিক উত্তর:" : "Correct Answer:"} {correctOptText}
                  </div>
                  <ul className="list-disc pl-4 space-y-1 text-slate-700 dark:text-slate-200 leading-relaxed">
                    {deep.stepByStepPoints.map((pt, idx) => (
                      <li key={idx}>{pt}</li>
                    ))}
                  </ul>
                </div>

                {currentQuestion.textbook_page > 0 && (
                  <div className="text-[11px] text-indigo-600 dark:text-indigo-400 font-bold flex items-center gap-1">
                     এনসিটিবি পাঠ্যবই পৃষ্ঠা নং {lang === "bn" ? fmtNum(lang, currentQuestion.textbook_page) : currentQuestion.textbook_page}
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* Action Button */}
        <div className="pt-2 flex justify-end">
          {!isSubmitted && !isRecall ? (
            <button
              onClick={() => handleSubmitAnswer()}
              disabled={selectedOption === null || questionsLoading}
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-xs font-semibold rounded-xl shadow-sm transition-all cursor-pointer"
            >
              {lang === "bn" ? "উত্তর যাচাই করো" : "Submit Answer"}
            </button>
          ) : isSubmitted ? (
            <button
              onClick={handleNext}
              className="flex items-center gap-1.5 px-5 py-2.5 bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold rounded-xl shadow-sm transition-all cursor-pointer"
            >
              {currentIndex + 1 < items.length ? (
                <>
                  {lang === "bn" ? "পরবর্তী প্রশ্ন" : "Next Question"}
                  <ArrowRight className="w-3.5 h-3.5" />
                </>
              ) : (
                <>
                  {lang === "bn" ? "ফলাফল ও লাইটনার পরিবর্তন দেখুন" : "View Results & Box Movements"}
                  <Award className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
