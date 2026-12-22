/**
 * Bangla-safe text-decode helpers (pure, unit-tested).
 *
 * Only Latin letters and ASCII digits scramble. Bangla (and every other
 * script) is never scrambled: conjuncts / matras must not be broken apart,
 * so those graphemes simply fade in (handled by DecodeText + CSS).
 */

const LATIN_OR_DIGIT = /^[A-Za-z0-9]$/;
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const LOWER = "abcdefghijklmnopqrstuvwxyz";
const DIGITS = "0123456789";

export function isScrambleable(ch: string): boolean {
  return LATIN_OR_DIGIT.test(ch);
}

/** Split into grapheme clusters when the platform supports it. */
export function graphemes(text: string): string[] {
  const Segmenter = (
    globalThis as { Intl?: { Segmenter?: typeof Intl.Segmenter } }
  ).Intl?.Segmenter;
  if (typeof Segmenter === "function") {
    try {
      const seg = new Segmenter(undefined, { granularity: "grapheme" });
      return Array.from(seg.segment(text), (s) => s.segment);
    } catch {
      /* fall through */
    }
  }
  return Array.from(text);
}

function scrambleChar(ch: string, rand: () => number): string {
  const pool = /[0-9]/.test(ch) ? DIGITS : ch === ch.toUpperCase() ? UPPER : LOWER;
  return pool[Math.floor(rand() * pool.length) % pool.length];
}

/**
 * One decode frame. `progress` 0..1 reveals scrambleable characters
 * left-to-right; unrevealed Latin/digits show a random same-class glyph,
 * everything else (Bangla, spaces, punctuation) is always the real glyph.
 */
export function decodeFrame(
  text: string,
  progress: number,
  rand: () => number = Math.random,
): string {
  const parts = graphemes(text);
  const scrambleableIdx = parts
    .map((p, i) => (isScrambleable(p) ? i : -1))
    .filter((i) => i >= 0);
  const revealCount = Math.floor(
    Math.max(0, Math.min(1, progress)) * scrambleableIdx.length,
  );
  const revealed = new Set(scrambleableIdx.slice(0, revealCount));
  return parts
    .map((p, i) => {
      if (!isScrambleable(p) || revealed.has(i) || progress >= 1) return p;
      return scrambleChar(p, rand);
    })
    .join("");
}
