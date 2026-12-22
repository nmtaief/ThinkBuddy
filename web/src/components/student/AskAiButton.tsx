"use client";

import React from "react";
import { Sparkles } from "lucide-react";
import { askAiAboutQuestion, QuizHelpContext } from "@/lib/quiz-help";

/**
 * Per-question opt-in AI help. Shown after answering/reviewing; the
 * generic explanation above it is free, this button is the only path
 * that can spend DeepSeek tokens (and only once the student sends
 * the prefilled message in Buddy chat).
 */
export const AskAiButton: React.FC<{ ctx: QuizHelpContext }> = ({ ctx }) => (
  <button
    type="button"
    onClick={() => askAiAboutQuestion(ctx)}
    className="touch-target"
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 6,
      padding: "6px 14px",
      borderRadius: "var(--radius-full)",
      border: "1px solid var(--color-primary)",
      backgroundColor: "rgba(37, 99, 235, 0.06)",
      color: "var(--color-primary)",
      fontSize: "11px",
      fontWeight: 700,
      cursor: "pointer",
    }}
    title={
      ctx.lang === "bn"
        ? "বাডি চ্যাটে এই প্রশ্নটি পাঠিয়ে ধাপে ধাপে ব্যাখ্যা চাও (শুধু তখনই AI টোকেন খরচ হবে)"
        : "Open Buddy chat with this question for a step-by-step explanation (uses AI tokens only then)"
    }
  >
    <Sparkles size={13} />
    <span>{ctx.lang === "bn" ? "Ask AI (DeepSeek) — বুঝিয়ে দাও" : "Ask AI (DeepSeek)"}</span>
  </button>
);
