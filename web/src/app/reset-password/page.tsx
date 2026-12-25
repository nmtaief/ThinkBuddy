"use client";

import React, { useEffect, useState } from "react";

/** Landing page for the forgot-password email link
 * (/reset-password?token=...). Before this page existed the reset
 * email had nowhere to land even if a provider was configured. */
export default function ResetPasswordPage() {
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      setToken(new URLSearchParams(window.location.search).get("token") || "");
    } catch {}
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setMessage("");
    if (!token) {
      setError("Reset link is missing its token. Request a new link from the login page. / রিসেট লিংকে টোকেন নেই। লগইন পেজ থেকে নতুন লিংক চাও।");
      return;
    }
    if (password.length < 10) {
      setError("Password must be at least 10 characters. / পাসওয়ার্ড কমপক্ষে ১০ অক্ষরের হতে হবে।");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match. / দুটি পাসওয়ার্ড মিলছে না।");
      return;
    }
    setBusy(true);
    try {
      const r = await fetch("/api/proxy/auth/password/reset-confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, new_password: password }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok) {
        setMessage("Password changed. Redirecting to login… / পাসওয়ার্ড বদলানো হয়েছে। লগইনে যাচ্ছো…");
        setTimeout(() => window.location.replace("/login"), 1200);
      } else {
        setError(
          j?.detail?.message ||
            j?.error?.message ||
            "Reset failed. The link may have expired — request a new one. / রিসেট হয়নি। লিংকের মেয়াদ শেষ হতে পারে — নতুন লিংক চাও।"
        );
      }
    } catch {
      setError("Could not connect. / সংযোগ করা যাচ্ছে না।");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ maxWidth: 420, margin: "10vh auto", padding: 24, fontFamily: "system-ui, sans-serif" }}>
      <h1 style={{ fontSize: 24, marginBottom: 8 }}>Reset password / পাসওয়ার্ড রিসেট</h1>
      <p style={{ color: "#555", marginBottom: 20 }}>
        Set a new password for your ThinkBuddy account. / তোমার ThinkBuddy অ্যাকাউন্টের নতুন পাসওয়ার্ড দাও।
      </p>
      <form onSubmit={submit} style={{ display: "grid", gap: 14 }}>
        <label>
          New password / নতুন পাসওয়ার্ড
          <input
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            style={{ display: "block", width: "100%", marginTop: 6, padding: "10px 12px", borderRadius: 10, border: "1px solid #ccc" }}
          />
        </label>
        <label>
          Confirm password / আবার পাসওয়ার্ড
          <input
            type="password"
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            style={{ display: "block", width: "100%", marginTop: 6, padding: "10px 12px", borderRadius: 10, border: "1px solid #ccc" }}
          />
        </label>
        {message && <p style={{ color: "#166534" }}>{message}</p>}
        {error && <p style={{ color: "#b91c1c" }}>{error}</p>}
        <button
          type="submit"
          disabled={busy}
          style={{ padding: "12px 16px", borderRadius: 10, border: 0, background: "#2563eb", color: "#fff", fontWeight: 600 }}
        >
          {busy ? "Please wait… / অপেক্ষা করো…" : "Set new password / নতুন পাসওয়ার্ড সেট করো"}
        </button>
        <a href="/login" style={{ textAlign: "center" }}>Back to login / লগইনে ফিরে যাও</a>
      </form>
    </main>
  );
}
