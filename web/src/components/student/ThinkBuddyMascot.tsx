"use client";

import React, { useEffect, useState, useId, useCallback, useRef } from "react";

/** Easy-to-change placeholder name shown under the mascot. */
export const MASCOT_NAME = "বাডি (Buddy)";

export type MascotState =
  | "idle"
  | "listening"
  | "thinking"
  | "speaking"
  | "happy"
  | "sad"
  | "confused";

export interface ThinkBuddyMascotProps {
  state: MascotState;
  /** Normalized 0..1 mouth openness driven by AnalyserNode or fallback loop */
  mouthLevel?: number;
  /** Normalized 0..1 mic volume for the listening pulse ring */
  micLevel?: number;
  /** Optional size in px (default 88) */
  size?: number;
  /** Show Bangla status caption & AI-voice disclaimer under the mascot */
  showCaption?: boolean;
  /** Show speech bubble above mascot (default true) */
  showBubble?: boolean;
  /** Optional custom text to display in speech bubble */
  customBubble?: string;
  /** Optional performance mood badge (adds celebratory sparkles on excellent) */
  performanceTone?: "excellent" | "good" | "needs_boost";
  className?: string;
  lang?: "bn" | "en";
  onClick?: () => void;
}

const STATE_CAPTIONS: Record<MascotState, { bn: string; bubble?: string }> = {
  idle: { bn: "প্রস্তুত আছি", bubble: "কী জানতে চাও?" },
  listening: { bn: "মন দিয়ে শুনছি...", bubble: "বলো, শুনছি..." },
  thinking: { bn: "উত্তর ভাবছি...", bubble: "একটু ভাবছি..." },
  speaking: { bn: "বুঝিয়ে বলছি...", bubble: "শোনো মন দিয়ে!" },
  happy: { bn: "দারুণ হয়েছে!", bubble: "দারুণ! 🌟" },
  sad: { bn: "মন খারাপ কোরো না!", bubble: "ইস! একটু ভুল হয়ে গেছে 😢" },
  confused: { bn: "আবার বলবে?", bubble: "ঠিক বুঝিনি 🤔" },
};

const STATE_CAPTIONS_EN: Record<MascotState, { bn: string; bubble?: string }> = {
  idle: { bn: "Ready", bubble: "What do you want to know?" },
  listening: { bn: "Listening...", bubble: "Go on, I'm listening..." },
  thinking: { bn: "Thinking...", bubble: "Let me think..." },
  speaking: { bn: "Explaining...", bubble: "Listen carefully!" },
  happy: { bn: "Great job!", bubble: "Great!" },
  sad: { bn: "Don't feel bad!", bubble: "Oops, a small mistake" },
  confused: { bn: "Say that again?", bubble: "I didn't quite get that" },
};

const INTERACTIVE_BUBBLES_EN = [
  "What do you want to know? I'm ready!",
  "Ask me any hard math problem!",
  "What new thing will you learn today?",
  "Tap the mic and talk to me directly!",
  "You're studying well, keep going!",
  "Tell me the chapter or page number!",
];

const INTERACTIVE_BUBBLES = [
  "কী জানতে চাও? আমি প্রস্তুত! 💡",
  "যেকোনো কঠিন অঙ্ক আমাকে বলো! 📐",
  "আজ নতুন কী শিখতে চাও? 🚀",
  "মাইক চেপে সরাসরি কথা বলতে পারো! 🎙️",
  "তুমি খুব ভালো পড়ছো, এগিয়ে চলো! 🌟",
  "বইয়ের অধ্যায় বা পৃষ্ঠা নম্বর জানাও! 📚",
];

const REDUCED_MOTION_ICONS: Record<MascotState, string> = {
  idle: "😊",
  listening: "🎙️",
  thinking: "💡",
  speaking: "🔊",
  happy: "🎉",
  sad: "😢",
  confused: "🤔",
};

/**
 * 3D Duolingo-style Interactive Mascot for ThinkBuddy.
 * Features:
 * - 3D Volumetric claymorphic styling with rich radial gradients & specular highlights
 * - Expressive glossy 3D eyes with natural blinking and state reactions
 * - Reactive mouth opening dynamically driven by AnalyserNode (voice output)
 * - Sound wave pulse aura driven by micLevel (voice input)
 * - Interactive tap/click animations with rotating encouraging Bangla study tips
 * - Pure SVG + GPU-accelerated CSS animations for 60 FPS performance on all mobile phones
 */
export function ThinkBuddyMascot({
  state,
  mouthLevel = 0,
  micLevel = 0,
  size = 84,
  showCaption = false,
  showBubble = true,
  customBubble,
  performanceTone,
  className = "",
  lang,
  onClick,
}: ThinkBuddyMascotProps) {
  const [reducedMotion, setReducedMotion] = useState(false);
  const [tabHidden, setTabHidden] = useState(false);
  const [isBlinking, setIsBlinking] = useState(false);
  const [isTapped, setIsTapped] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [bubbleIndex, setBubbleIndex] = useState(0);
  const [gaze, setGaze] = useState({ x: 0, y: 0 });
  const mascotRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const gradientId = useId().replace(/:/g, "");

  // Prefers-reduced-motion & visibility handling
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onMq = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", onMq);

    const onVis = () => setTabHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", onVis);

    return () => {
      mq.removeEventListener("change", onMq);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  // Natural spontaneous blinking loop
  useEffect(() => {
    if (reducedMotion || tabHidden) return;
    const interval = setInterval(() => {
      setIsBlinking(true);
      setTimeout(() => setIsBlinking(false), 160);
    }, 3800);
    return () => clearInterval(interval);
  }, [reducedMotion, tabHidden]);

  // Smooth 60 FPS cursor tracking (eyes & subtle 3D head tilt follow pointer)
  useEffect(() => {
    if (typeof window === "undefined" || reducedMotion || tabHidden) {
      setGaze({ x: 0, y: 0 });
      return;
    }

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      if (rafRef.current !== null) return;

      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        const el = mascotRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;

        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const nx = Math.tanh((e.clientX - cx) / 220);
        const ny = Math.tanh((e.clientY - cy) / 200);

        setGaze((prev) =>
          Math.abs(prev.x - nx) < 0.02 && Math.abs(prev.y - ny) < 0.02
            ? prev
            : { x: nx, y: ny }
        );
      });
    };

    const onPointerLeave = () => setGaze({ x: 0, y: 0 });

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("mouseleave", onPointerLeave);

    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("mouseleave", onPointerLeave);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [reducedMotion, tabHidden]);

  // Click handler: bounce & cycle inspiring study phrases
  const handleMascotClick = useCallback(() => {
    setIsTapped(true);
    setBubbleIndex((prev) => (prev + 1) % 6);
    setTimeout(() => setIsTapped(false), 450);
    if (onClick) onClick();
  }, [onClick]);

  const clampedMouth = Math.max(0, Math.min(1, mouthLevel));
  const clampedMic = Math.max(0, Math.min(1, micLevel));
  const uiLang = lang ?? (typeof document !== "undefined" && document.documentElement.lang === "en" ? "en" : "bn");
  const caption = uiLang === "en" ? STATE_CAPTIONS_EN[state] : STATE_CAPTIONS[state];
  const bubbles = uiLang === "en" ? INTERACTIVE_BUBBLES_EN : INTERACTIVE_BUBBLES;
  const pauseAnim = reducedMotion || tabHidden;

  // Mouth openness: closed 2px -> wide open 14px
  const mouthHeight = state === "speaking" ? 2 + clampedMouth * 12 : state === "happy" ? 7 : 2.5;
  const mouthWidth = state === "speaking" ? 14 + clampedMouth * 6 : 14;
  const ringScale = state === "listening" && !pauseAnim ? 1 + clampedMic * 0.35 : 1;

  // Eye pupil & 3D parallax offsets driven by cursor
  const pupilOffsetX = pauseAnim
    ? 0
    : state === "thinking"
      ? 2 + gaze.x * 2.4
      : gaze.x * 4.2;
  const pupilOffsetY = pauseAnim
    ? 0
    : state === "thinking"
      ? -4 + gaze.y * 2.2
      : gaze.y * 4.0;
  const tiltY = pauseAnim ? 0 : gaze.x * (isHovered ? 13 : 6);
  const tiltX = pauseAnim ? 0 : -gaze.y * (isHovered ? 11 : 5);
  const isPerkedUp = isTapped || isHovered || state === "happy" || performanceTone === "excellent";

  // Dynamic speech bubble text
  const currentBubbleText =
    customBubble ||
    (state === "idle"
      ? bubbles[bubbleIndex % bubbles.length]
      : caption.bubble || caption.bn);

  return (
    <div
      className={`group relative flex flex-col items-center select-none ${className}`}
      aria-label={`${uiLang === "en" ? "Buddy" : MASCOT_NAME} - ${caption.bn}`}
      style={{ minWidth: Math.min(size, 72) }}
    >
      {/* 3D Duolingo-style Floating Speech Bubble */}
      {showBubble && (
        <div
          onClick={handleMascotClick}
          className={`tb-mascot-bubble mb-1.5 cursor-pointer rounded-2xl px-3 py-1 text-center shadow-md border backdrop-blur-sm transition-all duration-300 ${
            isTapped ? "scale-105" : "hover:scale-102"
          }`}
          style={{
            backgroundColor: "var(--tb-surface)",
            borderColor: state === "sad" ? "var(--tb-wrong)" : "var(--tb-line)",
            maxWidth: "min(190px, 62vw)",
            textWrap: "balance",
            boxShadow: state === "sad"
              ? "0 4px 14px -2px rgba(244, 63, 94, 0.16), 0 2px 6px -1px rgba(0, 0, 0, 0.06)"
              : "0 4px 14px -2px rgba(16, 185, 129, 0.18), 0 2px 6px -1px rgba(0, 0, 0, 0.06)",
          }}
          title={uiLang === "en" ? "Tap Buddy!" : "বাডিকে স্পর্শ করো!"}
        >
          <span className="text-[13px] font-bold tracking-tight leading-tight block" style={{ color: "var(--tb-ink)" }}>
            {currentBubbleText}
          </span>
          {/* Triangle pointer */}
          <div
            className="absolute left-1/2 -bottom-1.5 h-0 w-0 -translate-x-1/2 border-x-[5px] border-x-transparent border-t-[6px] drop-shadow-sm"
            style={{ borderTopColor: "var(--tb-surface)" }}
          />
        </div>
      )}

      {/* Mascot Artwork Container */}
      <div
        ref={mascotRef}
        onClick={handleMascotClick}
        onPointerEnter={() => setIsHovered(true)}
        onPointerLeave={() => setIsHovered(false)}
        className={`relative flex items-center justify-center cursor-pointer transition-transform duration-200 ease-out ${
          isTapped
            ? "scale-110 -translate-y-2"
            : pauseAnim
              ? ""
              : isHovered
                ? "scale-105 -translate-y-0.5"
                : ""
        }`}
        style={{
          width: size,
          height: size,
          transform: pauseAnim
            ? undefined
            : `perspective(420px) rotateX(${tiltX.toFixed(2)}deg) rotateY(${tiltY.toFixed(2)}deg)`,
        }}
        title={uiLang === "en" ? "Buddy – move your mouse or tap!" : "বাডি (Buddy) – মাউস নাড়াও বা ট্যাপ করো!"}
      >
        {/* Listening Sound-wave Aura Rings */}
        {state === "listening" && !pauseAnim && (
          <>
            <div
              className="absolute inset-0 rounded-full bg-emerald-400/20 transition-transform duration-150 animate-ping"
              style={{ transform: `scale(${ringScale * 1.15})` }}
            />
            <div
              className="absolute inset-1 rounded-full bg-emerald-500/25 transition-transform duration-100"
              style={{ transform: `scale(${ringScale})` }}
            />
          </>
        )}

        {reducedMotion ? (
          /* Accessibility Fallback */
          <div
            className="flex items-center justify-center rounded-full bg-gradient-to-br from-emerald-100 to-teal-200 border-2 border-emerald-500 text-3xl shadow-lg"
            style={{ width: size * 0.85, height: size * 0.85 }}
            role="img"
            aria-label={caption.bn}
          >
            {REDUCED_MOTION_ICONS[state]}
          </div>
        ) : (
          /* === 3D VOLUMETRIC DUOLINGO-STYLE SVG === */
          <svg
            viewBox="0 0 120 120"
            width={size}
            height={size}
            className={`overflow-visible transition-all duration-300 ${
              pauseAnim
                ? ""
                : state === "speaking"
                  ? "animate-[bounce_1.2s_infinite]"
                  : state === "happy"
                    ? "animate-[bounce_0.6s_infinite]"
                    : "animate-[pulse_4s_ease-in-out_infinite]"
            }`}
          >
            <defs>
              {/* 3D Volumetric Body Gradient (Light from Top-Left) */}
              <radialGradient
                id={`body3D-${gradientId}`}
                cx="38%"
                cy="32%"
                r="68%"
                fx="32%"
                fy="25%"
              >
                <stop offset="0%" stopColor="#6EE7B7" />
                <stop offset="28%" stopColor="#10B981" />
                <stop offset="72%" stopColor="#059669" />
                <stop offset="100%" stopColor="#047857" />
              </radialGradient>

              {/* 3D Volumetric Belly Patch Gradient */}
              <radialGradient
                id={`belly3D-${gradientId}`}
                cx="50%"
                cy="28%"
                r="72%"
              >
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="55%" stopColor="#F0FDF4" />
                <stop offset="100%" stopColor="#D1FAE5" />
              </radialGradient>

              {/* Rosy Cheek Blush */}
              <radialGradient
                id={`cheek3D-${gradientId}`}
                cx="50%"
                cy="50%"
                r="50%"
              >
                <stop offset="0%" stopColor="#FB7185" stopOpacity="0.55" />
                <stop offset="100%" stopColor="#FB7185" stopOpacity="0" />
              </radialGradient>

              {/* 3D Glossy Forehead Highlight */}
              <linearGradient
                id={`glossHighlight-${gradientId}`}
                x1="0%"
                y1="0%"
                x2="0%"
                y2="100%"
              >
                <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.75" />
                <stop offset="70%" stopColor="#FFFFFF" stopOpacity="0.15" />
                <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
              </linearGradient>

              {/* 3D Beak / Mouth Gradient */}
              <radialGradient
                id={`beak3D-${gradientId}`}
                cx="40%"
                cy="30%"
                r="70%"
              >
                <stop offset="0%" stopColor="#FDE68A" />
                <stop offset="45%" stopColor="#F59E0B" />
                <stop offset="100%" stopColor="#B45309" />
              </radialGradient>

              {/* 3D Deep Pupil Gradient */}
              <radialGradient
                id={`pupil3D-${gradientId}`}
                cx="35%"
                cy="35%"
                r="65%"
              >
                <stop offset="0%" stopColor="#065F46" />
                <stop offset="70%" stopColor="#064E3B" />
                <stop offset="100%" stopColor="#022C22" />
              </radialGradient>

              {/* Thinking Lightbulb Glow */}
              <radialGradient
                id={`bulbGlow-${gradientId}`}
                cx="50%"
                cy="50%"
                r="50%"
              >
                <stop offset="0%" stopColor="#FEF08A" />
                <stop offset="60%" stopColor="#FACC15" />
                <stop offset="100%" stopColor="#EAB308" />
              </radialGradient>

              {/* Soft Ambient Ground Shadow */}
              <radialGradient
                id={`groundShadow-${gradientId}`}
                cx="50%"
                cy="50%"
                r="50%"
              >
                <stop offset="0%" stopColor="rgba(4, 120, 87, 0.35)" />
                <stop offset="100%" stopColor="rgba(4, 120, 87, 0)" />
              </radialGradient>

              {/* 3D Drop Filter */}
              <filter id={`drop3D-${gradientId}`} x="-20%" y="-20%" width="140%" height="140%">
                <feDropShadow dx="0" dy="4" stdDeviation="3" floodColor="#064E3B" floodOpacity="0.25" />
              </filter>
            </defs>

            {/* Ground Contact Shadow (Squashes with jump) */}
            <ellipse
              cx="60"
              cy="114"
              rx={state === "happy" || isTapped ? 24 : 32}
              ry="5"
              fill={`url(#groundShadow-${gradientId})`}
            />

            {/* Little 3D Rounded Orange Feet */}
            <ellipse cx="46" cy="110" rx="9" ry="4.5" fill={`url(#beak3D-${gradientId})`} />
            <ellipse cx="74" cy="110" rx="9" ry="4.5" fill={`url(#beak3D-${gradientId})`} />

            {/* Cute 3D Side Wings (Flippers) */}
            <g>
              {/* Left Wing */}
              <path
                d={
                  isPerkedUp
                    ? "M24 54 C12 40, 8 62, 22 74 C26 76, 28 66, 24 54 Z"
                    : state === "sad"
                      ? "M24 68 C14 78, 16 92, 26 90 C28 89, 28 80, 24 68 Z"
                      : state === "listening"
                        ? "M22 62 C10 60, 12 78, 24 82 C28 82, 28 72, 22 62 Z"
                        : "M24 64 C14 66, 15 82, 26 84 C28 84, 28 76, 24 64 Z"
                }
                fill={`url(#body3D-${gradientId})`}
                filter={`url(#drop3D-${gradientId})`}
                className="transition-all duration-300"
              />
              {/* Right Wing */}
              <path
                d={
                  isPerkedUp
                    ? "M96 54 C108 40, 112 62, 98 74 C94 76, 92 66, 96 54 Z"
                    : state === "sad"
                      ? "M96 68 C106 78, 104 92, 94 90 C92 89, 92 80, 96 68 Z"
                      : state === "thinking"
                        ? "M96 66 C106 58, 102 46, 88 56 C86 58, 92 64, 96 66 Z"
                        : "M96 64 C106 66, 105 82, 94 84 C92 84, 92 76, 96 64 Z"
                }
                fill={`url(#body3D-${gradientId})`}
                filter={`url(#drop3D-${gradientId})`}
                className="transition-all duration-300"
              />
            </g>

            {/* Celebratory Golden Sparkles when Happy or High Score */}
            {(state === "happy" || performanceTone === "excellent") && !pauseAnim && (
              <g className="animate-pulse">
                <path d="M12 24 L14 19 L16 24 L21 26 L16 28 L14 33 L12 28 L7 26 Z" fill="#FACC15" />
                <path d="M104 20 L105.5 16 L107 20 L111 21.5 L107 23 L105.5 27 L104 23 L100 21.5 Z" fill="#FBBF24" />
                <circle cx="98" cy="36" r="2.2" fill="#34D399" />
                <circle cx="20" cy="40" r="2" fill="#60A5FA" />
              </g>
            )}

            {/* Main 3D Chubby Body Shape */}
            <path
              d="M60 18 C86 18, 102 38, 102 70 C102 96, 85 108, 60 108 C35 108, 18 96, 18 70 C18 38, 34 18, 60 18 Z"
              fill={`url(#body3D-${gradientId})`}
              filter={`url(#drop3D-${gradientId})`}
            />

            {/* 3D Glossy Forehead Dome Highlight (Clay Sheen) */}
            <path
              d="M38 24 C46 20, 74 20, 82 24 C72 32, 48 32, 38 24 Z"
              fill={`url(#glossHighlight-${gradientId})`}
            />

            {/* 3D Creamy Belly Patch */}
            <ellipse
              cx="60"
              cy="76"
              rx="32"
              ry="26"
              fill={`url(#belly3D-${gradientId})`}
            />

            {/* Rosy 3D Cheek Blushes */}
            <circle cx="34" cy="74" r="8" fill={`url(#cheek3D-${gradientId})`} />
            <circle cx="86" cy="74" r="8" fill={`url(#cheek3D-${gradientId})`} />

            {/* Thinking State: 3D Glowing Lightbulb Antenna */}
            {state === "thinking" && (
              <g className="animate-pulse">
                <circle cx="60" cy="8" r="8" fill={`url(#bulbGlow-${gradientId})`} />
                <path d="M57 14 L63 14 L61 18 L59 18 Z" fill="#92400E" />
                {/* Glow rays */}
                <line x1="60" y1="-2" x2="60" y2="1" stroke="#FBBF24" strokeWidth="2" strokeLinecap="round" />
                <line x1="51" y1="2" x2="53" y2="4" stroke="#FBBF24" strokeWidth="2" strokeLinecap="round" />
                <line x1="69" y1="2" x2="67" y2="4" stroke="#FBBF24" strokeWidth="2" strokeLinecap="round" />
              </g>
            )}

            {/* Head Crest / Little Cute Antenna (When not thinking) */}
            {state !== "thinking" && (
              <path
                d="M58 18 C58 11, 62 11, 62 18 Z"
                fill="#059669"
                stroke="#047857"
                strokeWidth="1.5"
              />
            )}

            {/* === 3D BIG EXPRESSIVE EYES === */}
            {state === "happy" ? (
              /* Joyful Arch Eyes (^_^) */
              <g stroke="#064E3B" strokeWidth="3.5" strokeLinecap="round" fill="none">
                <path d="M35 56 Q45 44 55 56" />
                <path d="M65 56 Q75 44 85 56" />
              </g>
            ) : (
              <g>
                {/* Left Eye Sclera (White) */}
                <ellipse
                  cx="45"
                  cy={state === "listening" ? 56 : 58}
                  rx="12"
                  ry={isBlinking ? "1" : "14"}
                  fill="#FFFFFF"
                  filter={`url(#drop3D-${gradientId})`}
                  className="transition-all duration-100"
                />
                {/* Right Eye Sclera (White) */}
                <ellipse
                  cx="75"
                  cy={state === "confused" ? 55 : state === "listening" ? 56 : 58}
                  rx="12"
                  ry={isBlinking ? "1" : "14"}
                  fill="#FFFFFF"
                  filter={`url(#drop3D-${gradientId})`}
                  className="transition-all duration-100"
                />

                {!isBlinking && (
                  <g
                    style={{
                      transform: `translate(${pupilOffsetX.toFixed(2)}px, ${pupilOffsetY.toFixed(2)}px)`,
                      transition: "transform 85ms ease-out",
                    }}
                  >
                    {/* Left 3D Pupil */}
                    <circle
                      cx={45}
                      cy={58}
                      r={state === "listening" || isHovered ? 7.3 : 6.5}
                      fill={`url(#pupil3D-${gradientId})`}
                    />
                    {/* Right 3D Pupil */}
                    <circle
                      cx={75}
                      cy={58}
                      r={state === "listening" || isHovered ? 7.3 : 6.5}
                      fill={`url(#pupil3D-${gradientId})`}
                    />

                    {/* Left Eye Glossy Highlights (Signature Pixar/Duolingo Shine) */}
                    <circle
                      cx={43}
                      cy={55}
                      r="2.6"
                      fill="#FFFFFF"
                    />
                    <circle
                      cx={47.5}
                      cy={59.5}
                      r="1.2"
                      fill="#FFFFFF"
                    />

                    {/* Right Eye Glossy Highlights */}
                    <circle
                      cx={73}
                      cy={55}
                      r="2.6"
                      fill="#FFFFFF"
                    />
                    <circle
                      cx={77.5}
                      cy={59.5}
                      r="1.2"
                      fill="#FFFFFF"
                    />
                  </g>
                )}
              </g>
            )}

            {/* Expressive Eyebrows */}
            {state === "confused" ? (
              <g stroke="#065F46" strokeWidth="2.5" strokeLinecap="round" fill="none">
                <path d="M36 46 Q44 49 52 47" />
                <path d="M68 44 Q76 39 84 43" />
              </g>
            ) : state === "sad" ? (
              <g>
                <g stroke="#065F46" strokeWidth="2.5" strokeLinecap="round" fill="none">
                  <path d="M35 49 Q43 45 51 42" />
                  <path d="M69 42 Q77 45 85 49" />
                </g>
                {/* Cute shimmering blue teardrop */}
                <path
                  d="M84 68 C84 68, 89 75, 84 78 C79 75, 84 68, 84 68 Z"
                  fill="#60A5FA"
                  opacity="0.9"
                />
              </g>
            ) : (
              <g stroke="#065F46" strokeWidth="2" strokeLinecap="round" fill="none" opacity="0.6">
                <path d="M37 46 Q44 43 51 46" />
                <path d="M69 46 Q76 43 83 46" />
              </g>
            )}

            {/* === 3D BEAK & DYNAMIC TALKING MOUTH === */}
            {state === "speaking" ? (
              /* Talking Mouth with Open Beak & Tongue */
              <g>
                {/* Upper Beak */}
                <path
                  d="M50 72 Q60 66 70 72 L60 68 Z"
                  fill={`url(#beak3D-${gradientId})`}
                  filter={`url(#drop3D-${gradientId})`}
                />
                {/* Open Mouth Cavity (height scaled with clampedMouth) */}
                <ellipse
                  cx="60"
                  cy="75"
                  rx={mouthWidth / 2}
                  ry={mouthHeight / 2}
                  fill="#881337"
                />
                {/* Cute Pink Tongue */}
                <path
                  d={`M54 ${75 + mouthHeight * 0.15} Q60 ${76 + mouthHeight * 0.45} 66 ${75 + mouthHeight * 0.15} Z`}
                  fill="#FB7185"
                />
                {/* Lower Beak Edge */}
                <path
                  d={`M52 ${74 + mouthHeight * 0.3} Q60 ${78 + mouthHeight * 0.5} 68 ${74 + mouthHeight * 0.3} Z`}
                  fill={`url(#beak3D-${gradientId})`}
                />
              </g>
            ) : state === "sad" ? (
              /* Gentle Sad / Sympathetic Beak */
              <path
                d="M50 75 Q60 68 70 75 Q60 76 50 75 Z"
                fill={`url(#beak3D-${gradientId})`}
                filter={`url(#drop3D-${gradientId})`}
              />
            ) : (
              /* Closed Cute 3D Golden Beak / Smile */
              <path
                d="M50 71 Q60 66 70 71 Q60 81 50 71 Z"
                fill={`url(#beak3D-${gradientId})`}
                filter={`url(#drop3D-${gradientId})`}
              />
            )}
          </svg>
        )}
      </div>

      {/* Optional Bangla Status Caption & AI-voice Label */}
      {showCaption && (
        <div className="mt-1 flex flex-col items-center text-center">
          <span className="text-xs font-semibold text-slate-800">{uiLang === "en" ? "Buddy" : MASCOT_NAME}</span>
          <span className="text-xs font-medium text-emerald-700">{caption.bn}</span>
          <span className="mt-0.5 text-xs text-slate-400">{uiLang === "en" ? "AI-generated voice" : "এআই-জেনারেটেড কণ্ঠ"}</span>
        </div>
      )}
    </div>
  );
}

/**
 * 3D Duolingo-style Mini Mascot Avatar for assistant chat responses.
 */
export function StaticMascotAvatar({ size = 32 }: { size?: number }) {
  const gradientId = useId().replace(/:/g, "");

  return (
    <svg
      viewBox="0 0 120 120"
      width={size}
      height={size}
      className="shrink-0 overflow-visible rounded-full"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={`miniBody3D-${gradientId}`} cx="38%" cy="32%" r="68%">
          <stop offset="0%" stopColor="#6EE7B7" />
          <stop offset="35%" stopColor="#10B981" />
          <stop offset="100%" stopColor="#047857" />
        </radialGradient>
        <radialGradient id={`miniBelly3D-${gradientId}`} cx="50%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#D1FAE5" />
        </radialGradient>
        <radialGradient id={`miniBeak3D-${gradientId}`} cx="40%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#FDE68A" />
          <stop offset="60%" stopColor="#F59E0B" />
          <stop offset="100%" stopColor="#B45309" />
        </radialGradient>
        <radialGradient id={`miniPupil3D-${gradientId}`} cx="35%" cy="35%" r="65%">
          <stop offset="0%" stopColor="#065F46" />
          <stop offset="100%" stopColor="#022C22" />
        </radialGradient>
      </defs>

      {/* 3D Round Body */}
      <circle cx="60" cy="60" r="54" fill={`url(#miniBody3D-${gradientId})`} />
      {/* 3D Belly */}
      <ellipse cx="60" cy="74" rx="34" ry="24" fill={`url(#miniBelly3D-${gradientId})`} />
      {/* Cheeks */}
      <circle cx="32" cy="68" r="6" fill="#FB7185" opacity="0.45" />
      <circle cx="88" cy="68" r="6" fill="#FB7185" opacity="0.45" />

      {/* Eyes */}
      <ellipse cx="44" cy="54" rx="10" ry="12" fill="#FFFFFF" />
      <ellipse cx="76" cy="54" rx="10" ry="12" fill="#FFFFFF" />
      <circle cx="44" cy="54" r="5.5" fill={`url(#miniPupil3D-${gradientId})`} />
      <circle cx="76" cy="54" r="5.5" fill={`url(#miniPupil3D-${gradientId})`} />
      <circle cx="42" cy="51.5" r="2.2" fill="#FFFFFF" />
      <circle cx="74" cy="51.5" r="2.2" fill="#FFFFFF" />

      {/* Cute Beak */}
      <path d="M52 66 Q60 62 68 66 Q60 74 52 66 Z" fill={`url(#miniBeak3D-${gradientId})`} />
    </svg>
  );
}
