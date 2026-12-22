"use client";

import React from "react";

/**
 * Animated SVG checkmark: the stroke draws itself (dashoffset) once
 * on mount. Used on done path nodes, correct quiz options and the
 * revision "Know" action. Reduced motion renders it fully drawn
 * (CSS in globals.css). Decorative — callers carry the label.
 */
export function CheckmarkDraw({
  size = 18,
  className,
  strokeWidth = 3,
}: {
  size?: number;
  className?: string;
  strokeWidth?: number;
}) {
  return (
    <svg
      className={`tb-check-draw${className ? ` ${className}` : ""}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M4.5 12.5 L9.5 17.5 L19.5 6.5"
        pathLength={1}
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
