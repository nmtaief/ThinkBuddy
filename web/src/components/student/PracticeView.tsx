"use client";

import React, { useState } from "react";
import { Language } from "@/lib/i18n";
import { ClientConfig } from "@/lib/types";
import { PracticeQuizRunner } from "@/components/student/PracticeQuizRunner";
import { BroadAnswerView } from "@/components/student/BroadAnswerView";
import { HelpCircle, BookOpen, PenLine } from "lucide-react";

export type PracticeMode = "quiz" | "cq" | "written";

/**
 * One Practice panel (Quiz + Written Answer merged).
 * The student first picks what to do:
 *  1. Practice Quiz  — MCQ, instant result
 *  2. CQ ক & খ       — short creative parts, write + check
 *  3. Full CQ / Written Answer — full written questions + model answers
 */
export const PracticeView: React.FC<{
  lang: Language;
  config?: ClientConfig;
  studentId?: string;
  classLevel?: number;
  initialMode?: PracticeMode;
}> = ({ lang, config, studentId, classLevel, initialMode = "quiz" }) => {
  const bn = lang === "bn";
  const [mode, setMode] = useState<PracticeMode>(() => {
    // Routine homework task taps land directly on Homework CQ.
    try {
      const saved = localStorage.getItem("tb_practice_initial_mode");
      if (saved === "written" || saved === "cq" || saved === "quiz") {
        localStorage.removeItem("tb_practice_initial_mode");
        return saved;
      }
    } catch {}
    return initialMode;
  });

  const choices: Array<{
    id: PracticeMode;
    icon: typeof HelpCircle;
    title: string;
    desc: string;
  }> = [
    {
      id: "quiz",
      icon: HelpCircle,
      title: bn ? "প্র্যাকটিস কুইজ" : "Practice Quiz",
      desc: bn ? "MCQ প্রশ্ন, সাথে সাথে ফলাফল" : "MCQ questions, instant result",
    },
    {
      id: "cq",
      icon: BookOpen,
      title: bn ? "সৃজনশীল ক ও খ" : "CQ ক & খ",
      desc: bn ? "ছোট উত্তর লিখে যাচাই করো" : "Write short answers, get checked",
    },
    {
      id: "written",
      icon: PenLine,
      title: bn ? "বাড়ির কাজ CQ" : "Homework CQ",
      desc: bn ? "ক খ গ ঘ — খাতার ছবি আপলোড" : "ক খ গ ঘ — upload notebook picture",
    },
  ];

  return (
    <div className="tb-practice-page">
      <header className="tb-practice-head">
        <h2>{bn ? "অনুশীলন" : "Practice"}</h2>
        <p>
          {bn
            ? "আজ কী অনুশীলন করবে? নিচ থেকে একটা বেছে নাও।"
            : "What do you want to practise today? Pick one below."}
        </p>
      </header>

      <div className="tb-practice-choices" role="tablist" aria-label={bn ? "অনুশীলনের ধরন" : "Practice type"}>
        {choices.map((c) => {
          const Icon = c.icon;
          const active = mode === c.id;
          return (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`practice-${c.id}`}
              className={`tb-practice-choice${active ? " is-active" : ""}`}
              onClick={() => setMode(c.id)}
            >
              <Icon size={22} aria-hidden />
              <span className="tb-practice-choice-title">{c.title}</span>
              <span className="tb-practice-choice-desc">{c.desc}</span>
            </button>
          );
        })}
      </div>

      <div className="tb-practice-body" key={mode}>
        {mode === "written" ? (
          <BroadAnswerView lang={lang} studentId={studentId} classLevel={classLevel} />
        ) : (
          <PracticeQuizRunner
            lang={lang}
            config={config}
            studentId={studentId}
            classLevel={classLevel}
            initialTab={mode === "cq" ? "cq_exam" : "practice"}
            hideModeSelector
          />
        )}
      </div>
    </div>
  );
};
