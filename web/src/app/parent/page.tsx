"use client";
import React, { useEffect, useState } from "react";
import { ParentView } from "@/components/parent/ParentView";
import { Language } from "@/lib/i18n";

/** Separate parent site at /parent: parent logs in here with the same
 * email + password as the student account, straight to the blueish
 * parent dashboard. Not a student sidebar panel. */
export default function ParentPage() {
  const [lang, setLang] = useState<Language>(() =>
    typeof document !== "undefined" && document.documentElement.lang === "en" ? "en" : "bn");
  const logout = async () => {
    try { await fetch("/api/auth", { method: "DELETE", credentials: "same-origin" }); } catch {}
    setUser(null);
  };
  const bn = lang === "bn";
  const [user, setUser] = useState<any>(null);
  const [checked, setChecked] = useState(false);
  const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch("/api/auth", { credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(15000) })
      .then(r => r.ok ? r.json() : null)
      .then(j => { if (j?.authenticated && j.user) setUser(j.user); })
      .catch(() => {}).finally(() => setChecked(true));
  }, []);
  const login = async (demo = false) => {
    setBusy(true); setErr("");
    try {
      const r = await fetch(demo ? "/api/auth/demo" : "/api/auth/login", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(demo ? { role: "student" } : { email, password }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.user) throw new Error(j.error || "Login failed");
      setUser(j.user);
    } catch (e: any) { setErr(e.message || "Login failed"); }
    setBusy(false);
  };
  const sid = user?.active_child_id || user?.student_id || user?.id;
  return (
    <main style={{ minHeight: "100dvh", padding: "24px 16px 48px", background: "linear-gradient(180deg, var(--tb-highlight-wash), transparent 320px)" }}>
      <div style={{ maxWidth: 980, margin: "0 auto", display: "grid", gap: 16 }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <strong style={{ fontSize: 20 }}>ThinkBuddy<span style={{ color: "var(--tb-highlight)" }}>.</span> {bn ? "অভিভাবক" : "Parent"}</strong>
          <nav style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <button type="button" className="btn-secondary touch-target" aria-label={bn ? "Switch to English" : "বাংলায় যান"}
              onClick={() => setLang(bn ? "en" : "bn")}>{bn ? "English" : "বাংলা"}</button>
            <a href="/" style={{ fontSize: 14 }}>{bn ? "শিক্ষার্থী সাইট" : "Student site"}</a>
            {user && <button type="button" className="btn-secondary touch-target" onClick={logout}>{bn ? "লগআউট" : "Log out"}</button>}
          </nav>
        </header>
        {!checked ? (
          <div className="tb-skeleton-home" role="status" aria-busy="true" aria-label={bn ? "লোড হচ্ছে" : "Loading"}>
            <div className="tb-skeleton-box"><div className="tb-skeleton-line w40" /><div className="tb-skeleton-line tall w80" /></div>
            <div className="tb-skeleton-box"><div className="tb-skeleton-line" /><div className="tb-skeleton-line w60" /></div>
          </div>) : user ? (
          <ParentView lang={lang} studentId={sid} studentName={user.name} isDemo={!!user.is_demo} />
        ) : (
          <section style={{ background: "var(--color-surface)", border: "1px solid var(--tb-line)", borderRadius: 16, padding: 24, maxWidth: 440, margin: "24px auto", width: "100%", display: "grid", gap: 12 }}>
            <h1 style={{ margin: 0, fontSize: 22, color: "var(--tb-highlight)" }}>{bn ? "অভিভাবক লগইন" : "Parent login"}</h1>
            <p style={{ margin: 0, fontSize: 14, color: "var(--color-text-muted)" }}>
              {bn ? "শিক্ষার্থীর একই ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন।" : "Log in with the student's same email and password."}
            </p>
            <label style={{ display: "grid", gap: 6, fontSize: 14 }}>{bn ? "ইমেইল" : "Email"}
              <input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email"
                style={{ padding: "12px", borderRadius: 10, border: "1px solid var(--color-border)", fontSize: 16 }} /></label>
            <label style={{ display: "grid", gap: 6, fontSize: 14 }}>{bn ? "পাসওয়ার্ড" : "Password"}
              <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password"
                onKeyDown={e => e.key === "Enter" && login()}
                style={{ padding: "12px", borderRadius: 10, border: "1px solid var(--color-border)", fontSize: 16 }} /></label>
            {err && <p role="alert" style={{ color: "var(--tb-wrong)", fontSize: 14, margin: 0 }}>{err}</p>}
            <button className="btn-primary touch-target" disabled={busy} onClick={() => login()}>
              {busy ? "…" : bn ? "লগইন" : "Log in"}</button>
            <button className="btn-secondary touch-target" disabled={busy} onClick={() => login(true)}>
              {bn ? "ডেমো অভিভাবক ভিউ" : "Demo parent view"}</button>
          </section>
        )}
      </div>
    </main>
  );
}
