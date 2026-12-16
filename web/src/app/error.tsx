"use client";

import React from "react";

/**
 * Route-level error boundary: a render crash in any tab shows a recoverable
 * panel instead of Next.js' black global-error screen.
 */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        backgroundColor: "var(--color-bg)",
      }}
    >
      <div
        className="card"
        style={{ maxWidth: 420, width: "100%", textAlign: "center", padding: "var(--space-8)" }}
      >
        <div style={{ fontSize: 32, marginBottom: 8 }}>⚠️</div>
        <h2 style={{ fontSize: 18, fontWeight: 800, marginBottom: 8 }}>
          দুঃখিত — এই অংশটি লোড হতে ব্যর্থ হয়েছে
        </h2>
        <p style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 16 }}>
          Sorry — this section failed to load. Your data is safe; please retry.
        </p>
        {error?.digest && (
          <p style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 16 }}>
            Error ID: {error.digest}
          </p>
        )}
        <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
          <button
            type="button"
            onClick={() => reset()}
            className="btn-primary"
            style={{ padding: "10px 18px", borderRadius: 10, fontSize: 13, fontWeight: 700 }}
          >
            আবার চেষ্টা করুন (Retry)
          </button>
          <button
            type="button"
            onClick={() => {
              window.location.href = "/";
            }}
            className="btn-outline"
            style={{ padding: "10px 18px", borderRadius: 10, fontSize: 13, fontWeight: 700 }}
          >
            হোমে যান (Go Home)
          </button>
        </div>
      </div>
    </div>
  );
}
