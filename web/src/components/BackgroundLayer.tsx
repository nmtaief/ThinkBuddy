/**
 * A+E animated background (user-chosen demo mix): drifting soft
 * green/blue/teal blobs + faint subject doodles, fixed behind every page.
 * Transform/opacity only, pointer-events none, stopped under
 * prefers-reduced-motion (see globals.css .tb-bglayer rules).
 */
const DOODLES: Array<[string, string, number, number, number, number]> = [
  ["d-book", "", 6, 8, 64, -8],
  ["d-pi", "blue", 86, 6, 52, 6],
  ["d-flask", "teal", 14, 58, 58, 5],
  ["d-atom", "blue", 78, 52, 72, -6],
  ["d-root", "", 44, 4, 46, 4],
  ["d-globe", "teal", 92, 78, 60, -9],
  ["d-sigma", "blue", 30, 84, 48, 7],
  ["d-ruler", "teal", 58, 88, 66, -12],
  ["d-book", "blue", 66, 26, 42, 9],
  ["d-flask", "", 3, 86, 46, -7],
  ["d-root", "teal", 38, 38, 40, -4],
  ["d-atom", "", 94, 34, 46, 8],
];

export default function BackgroundLayer() {
  return (
    <div className="tb-bglayer" aria-hidden="true">
      <span className="tb-blob tb-blob-1" />
      <span className="tb-blob tb-blob-2" />
      <span className="tb-blob tb-blob-3" />
      <svg width="0" height="0" style={{ position: "absolute" }}>
        <defs>
          <symbol id="d-book" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" /><path d="M4 18V5.5" /><path d="M8.5 7.5h7" /></symbol>
          <symbol id="d-flask" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M10 3h4" /><path d="M11 3v5.2L5.6 17a2 2 0 0 0 1.8 3h9.2a2 2 0 0 0 1.8-3L13 8.2V3" /><path d="M8.2 14.5h7.6" /></symbol>
          <symbol id="d-pi" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M4 6h16" /><path d="M9 6c0 5-.8 9.5-2.2 13.5" /><path d="M15.5 6v12c0 1 .8 1.8 2 1.8" /></symbol>
          <symbol id="d-atom" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4"><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" /><ellipse cx="12" cy="12" rx="10" ry="4.2" /><ellipse cx="12" cy="12" rx="10" ry="4.2" transform="rotate(60 12 12)" /><ellipse cx="12" cy="12" rx="10" ry="4.2" transform="rotate(120 12 12)" /></symbol>
          <symbol id="d-globe" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="12" r="9" /><path d="M3 12h18" /><path d="M12 3c2.7 2.6 4 5.7 4 9s-1.3 6.4-4 9c-2.7-2.6-4-5.7-4-9s1.3-6.4 4-9z" /></symbol>
          <symbol id="d-ruler" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><rect x="3" y="9" width="18" height="6.5" rx="1" /><path d="M7 9v3M11 9v3.8M15 9v3M19 9v3.8" /></symbol>
          <symbol id="d-root" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 13h3l3.5 7L14 5h7" /></symbol>
          <symbol id="d-sigma" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M18 5H8l6 7-6 7h10" /></symbol>
        </defs>
      </svg>
      {DOODLES.map(([id, tone, left, top, size, rot], i) => (
        <span
          key={i}
          className={`tb-doodle${tone ? ` tb-doodle-${tone}` : ""}`}
          style={{
            left: `${left}%`,
            top: `${top}%`,
            width: size,
            height: size,
            ["--r" as string]: `${rot}deg`,
            animationDuration: `${19 + (i % 5) * 3.5}s`,
            animationDelay: `${-i * 2.7}s`,
          }}
        >
          <svg aria-hidden="true"><use href={`#${id}`} /></svg>
        </span>
      ))}
    </div>
  );
}
