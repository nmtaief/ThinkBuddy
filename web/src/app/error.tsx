"use client";

import React, { useEffect } from "react";

/* Route-level error boundary. A DOM NotFoundError (removeChild/insertBefore)
   means something outside React — typically browser auto-translate or an
   extension — rewrote React-owned nodes, so the tree can no longer be
   patched. The session cookie is already set at that point (e.g. demo
   login succeeded), so one clean reload lands the user in the app instead
   of stranding them on an error card. Guarded to a single auto-reload. */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const domMismatch =
    error?.name === "NotFoundError" ||
    /removeChild|insertBefore|not a child of this node/i.test(error?.message || "");

  useEffect(() => {
    if (!domMismatch) return;
    try {
      if (sessionStorage.getItem("tb_dom_recover")) return;
      sessionStorage.setItem("tb_dom_recover", "1");
    } catch {
      return;
    }
    window.location.reload();
  }, [domMismatch]);

  return (
    <main
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "var(--tb-bg, #f4f7f2)",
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
          {domMismatch
            ? "পেজটি আবার লোড হচ্ছে…"
            : "সার্ভার চালু হচ্ছে অথবা নেটওয়ার্ক সংযোগে বিঘ্ন ঘটেছে। অনুগ্রহ করে আবার চেষ্টা করুন।"}
        </p>
        <button
          type="button"
          onClick={() => {
            try {
              sessionStorage.removeItem("tb_dom_recover");
            } catch {}
            if (domMismatch) window.location.reload();
            else reset();
          }}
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
    </main>
  );
}
