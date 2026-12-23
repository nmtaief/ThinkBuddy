"use client";

import React from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="bn">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "var(--tb-bg, #ffffff)",
          color: "var(--tb-ink, #161613)",
          fontFamily: "system-ui, -apple-system, sans-serif",
          padding: "24px",
        }}
      >
        <div
          style={{
            maxWidth: "460px",
            width: "100%",
            backgroundColor: "var(--tb-surface, #ffffff)",
            border: "1px solid var(--tb-line, #e3e3dd)",
            borderRadius: "16px",
            padding: "28px",
            textAlign: "center",
            boxShadow: "0 10px 25px rgba(15, 23, 42, 0.08)",
          }}
        >
          <h2 style={{ margin: "0 0 8px 0", fontSize: "20px", fontWeight: 700 }}>
            পেজটি লোড হতে সাময়িক সমস্যা হয়েছে
          </h2>
          <p style={{ margin: "0 0 20px 0", fontSize: "14px", color: "var(--tb-muted, #66665f)", lineHeight: 1.6 }}>
            {error?.message || "সার্ভার চালু হচ্ছে অথবা নেটওয়ার্ক সংযোগে বিঘ্ন ঘটেছে। অনুগ্রহ করে আবার চেষ্টা করুন।"}
          </p>
          <button
            type="button"
            onClick={() => reset()}
            style={{
              padding: "10px 20px",
              borderRadius: "10px",
              border: "none",
              backgroundColor: "var(--tb-accent, #175c36)",
              color: "var(--tb-on-accent, #ffffff)",
              fontSize: "14px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            আবার চেষ্টা করুন (Retry)
          </button>
        </div>
      </body>
    </html>
  );
}
