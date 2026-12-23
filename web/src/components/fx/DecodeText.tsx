"use client";

import React, { useEffect, useRef, useState } from "react";
import { decodeFrame, graphemes, isScrambleable } from "@/lib/decode-text";

/**
 * Decode-in heading text, once per mount/text change.
 * Latin letters + digits scramble then settle left-to-right; Bangla
 * graphemes are never scrambled (conjuncts stay intact) and fade in.
 * Reduced motion: final text immediately. Screen readers always get
 * the real text via aria-label; the animated copy is aria-hidden.
 */
export function DecodeText({
  text,
  className,
  durationMs = 1500,
}: {
  text: string;
  className?: string;
  durationMs?: number;
}) {
  const [anim, setAnim] = useState<{ forText: string; frame: string; done: boolean } | null>(null);
  const ranFor = useRef<string | null>(null);

  useEffect(() => {
    if (ranFor.current === text) return;
    ranFor.current = text;
    if (
      typeof window === "undefined" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / durationMs);
      setAnim({ forText: text, frame: decodeFrame(text, progress), done: progress >= 1 });
      if (progress < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [text, durationMs]);

  const decoding = anim !== null && anim.forText === text && !anim.done;
  const frame = anim !== null && anim.forText === text ? anim.frame : text;
  // While decoding, wrap non-scrambleable graphemes (Bangla etc.) so
  // they fade; scrambleable ones render as the frame's glyph.
  const parts = graphemes(frame);
  return (
    <span className={className} aria-label={text}>
      <span aria-hidden="true" className="tb-decode">
        {parts.map((p, i) =>
          decoding && !isScrambleable(p) && p.trim() ? (
            <span
              key={i}
              className="tb-decode-fade"
              style={{ animationDelay: `${Math.min(i * 56, 840)}ms` }}
            >
              {p}
            </span>
          ) : (
            <React.Fragment key={i}>{p}</React.Fragment>
          ),
        )}
      </span>
    </span>
  );
}
