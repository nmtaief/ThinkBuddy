"use client";

import React from "react";

/**
 * Last-resort boundary for root-layout crashes. Must render its own
 * html/body. Keeps recovery possible instead of a black screen.
 */
export default function GlobalError({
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
          backgroundColor: "#0b1220",
          color: "#e2e8f0",
          fontFamily: "system-ui, sans-serif",
          padding: 24,
        }}
      >
        <div style={{ textAlign: "center", maxWidth: 420 }}>
          <div style={{ fontSize: 32, marginBottom: 8 }}>⚠️</div>
          <h2 style={{ fontSize: 18, fontWeight: 800, marginBottom: 8 }}>
            দুঃখিত — পেজটি লোড হতে ব্যর্থ হয়েছে
          </h2>
          <p style={{ fontSize: 13, color: "#94a3b8", marginBottom: 20 }}>
            Sorry — this page failed to load. Please retry.
          </p>
          <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
            <button
              type="button"
              onClick={() => reset()}
              style={{
                padding: "10px 18px",
                borderRadius: 10,
                fontSize: 13,
                fontWeight: 700,
                backgroundColor: "#2563eb",
                color: "#fff",
                border: "none",
                cursor: "pointer",
              }}
            >
              আবার চেষ্টা করুন (Retry)
            </button>
            <button
              type="button"
              onClick={() => {
                window.location.href = "/";
              }}
              style={{
                padding: "10px 18px",
                borderRadius: 10,
                fontSize: 13,
                fontWeight: 700,
                backgroundColor: "transparent",
                color: "#e2e8f0",
                border: "1px solid #475569",
                cursor: "pointer",
              }}
            >
              হোমে যান (Go Home)
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
