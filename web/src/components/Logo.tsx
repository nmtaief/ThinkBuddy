import React from "react";

export const Logo: React.FC<{ size?: number }> = ({ size = 40 }) => (
  <svg width={size} height={size} viewBox="0 0 100 100" fill="none" aria-label="ThinkBuddy logo" role="img">
    <path d="M50 18c-6-5-16-4-20 3-8-1-15 5-14 13-7 4-8 14-2 19-2 8 5 15 13 14" stroke="#1e293b" strokeWidth="5" strokeLinecap="round"/>
    <path d="M50 18c6-5 16-4 20 3 8-1 15 5 14 13 7 4 8 14 2 19 2 8-5 15-13 14" stroke="#06b6d4" strokeWidth="5" strokeLinecap="round"/>
    <path d="M20 42c7-4 16-4 22 0M58 42c6-4 15-4 22 0" stroke="#1e293b" strokeWidth="5" strokeLinecap="round"/>
    <path d="M42 46c-7 6-10 14-8 22 2 9 10 15 19 14l12 8-3-12c7-3 11-10 10-18-1-7-5-12-11-15" stroke="#2563eb" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);
