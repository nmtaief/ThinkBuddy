"use client";

/**
 * Heading text. Previously this scramble-decoded Latin letters for
 * 1.5s on every mount; on phones (and in judges' first seconds) that
 * read as garbled/overlapping text — "Good eknvlja Ldey",
 * "Revision Queue & Leitnej Penie" — and the changing glyph widths
 * made headings jump between one and two lines. Headings now render
 * their real text immediately. Buddy's answer decode effect is
 * separate (lib/decode-text) and unchanged.
 */
export function DecodeText({
  text,
  className,
}: {
  text: string;
  className?: string;
  durationMs?: number;
}) {
  return <span className={className}>{text}</span>;
}
