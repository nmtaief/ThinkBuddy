"use client";

import React, { useEffect, useState } from "react";
import { Globe } from "lucide-react";
import { Language, L } from "@/lib/i18n";
import { Logo } from "@/components/Logo";
import { EmailPasswordAuthForm } from "@/components/auth/EmailPasswordAuthForm";

/** Separate login page at /login (user direction 2026-12-25): the
 * landing page carries Start / Login buttons only, no form at the
 * bottom. Start links here with ?mode=register, Login plain.
 * Already signed in? Go straight into the app instead of trapping
 * the user on a login form. */
export default function LoginPage() {
  const [lang, setLang] = useState<Language>(() =>
    typeof document !== "undefined" && document.documentElement.lang === "en" ? "en" : "bn");
  const [mode, setMode] = useState<"login" | "register">("login");
  const [checked, setChecked] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("tb_lang") as Language | null;
      if (saved === "bn" || saved === "en") {
        setLang(saved);
        document.documentElement.lang = saved;
      }
      if (new URLSearchParams(window.location.search).get("mode") === "register") {
        setMode("register");
      }
    } catch {}
    fetch("/api/auth", { credentials: "same-origin", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.authenticated && j.user) window.location.replace("/");
        else setChecked(true);
      })
      .catch(() => setChecked(true));
  }, []);

  const toggleLang = () => {
    setLang((prev) => {
      const next = prev === "bn" ? "en" : "bn";
      document.documentElement.lang = next;
      try { localStorage.setItem("tb_lang", next); } catch {}
      return next;
    });
  };

  const demoLogin = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const r = await fetch("/api/auth/demo", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "student" }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Demo login failed");
      window.location.replace("/");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Demo login failed");
      setIsLoading(false);
    }
  };

  return (
    <div className="tb-cb tb-night tb-login-page">
      <div className="tb-wrap">
        <header className="tb-night-nav">
          <a className="tb-night-brand" href="/"><span className="tile"><Logo size={38} /></span>ThinkBuddy.</a>
          <div className="tb-night-ctas">
            <button type="button" onClick={toggleLang} className="tb-poster-lang">
              <Globe size={15} /><span>{lang === "bn" ? "English" : "বাংলা"}</span>
            </button>
            <a className="tb-night-btn tb-night-btn-ghost" href="/">{L(lang, "হোমে ফিরো", "Back home")}</a>
          </div>
        </header>

        <main className="tb-login-main">
          {!checked ? (
            <div className="tb-skeleton-home" role="status" aria-busy="true" aria-label={L(lang, "লোড হচ্ছে", "Loading")}>
              <div className="tb-skeleton-box"><div className="tb-skeleton-line w40" /><div className="tb-skeleton-line tall w80" /></div>
            </div>
          ) : (
            <div className="tb-login-card">
              <h1 style={{ fontSize: 28, lineHeight: 1.2, margin: "0 0 6px", color: "#0e3b2c", fontFamily: "inherit" }}>
                {mode === "register"
                  ? L(lang, "ThinkBuddy শুরু করো", "Start with ThinkBuddy")
                  : L(lang, "ThinkBuddy-তে স্বাগতম", "Welcome to ThinkBuddy")}
              </h1>
              <p style={{ fontSize: 14.5, color: "#4f635a", marginBottom: 22 }}>
                {L(lang, "ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করো। অভিভাবকও একই অ্যাকাউন্টে লগইন করে প্রোফাইল থেকে অভিভাবক ভিউ দেখতে পারবেন", "Log in with email and password. Parents use the same account, then open Parent view from Profile")}
              </p>
              <EmailPasswordAuthForm
                key={mode}
                initialMode={mode}
                lang={lang}
                role="student"
                onSuccess={() => window.location.replace("/")}
              />
              {error && <p role="alert" style={{ color: "#b3261e", fontSize: 14 }}>{error}</p>}
              {process.env.NEXT_PUBLIC_DEMO_MODE === "true" && (
                <div className="tb-demo-box">
                  <span style={{ display: "block", marginBottom: 10, fontSize: 13, fontWeight: 700, color: "#b34d0d" }}>{L(lang, "ডেমো লগইন", "Demo login")}</span>
                  <button type="button" disabled={isLoading} onClick={demoLogin} className="tb-night-btn tb-night-btn-dark" style={{ width: "100%" }}>
                    {isLoading ? "..." : L(lang, "ডেমো শিক্ষার্থী হিসেবে প্রবেশ", "Enter as Demo Student")}
                  </button>
                </div>
              )}
              <p style={{ fontSize: 14, color: "#4f635a", marginTop: 18, textAlign: "center" }}>
                <a href="/parent" style={{ color: "#0e3b2c", fontWeight: 700 }}>{L(lang, "অভিভাবকদের জন্য আলাদা পেজ", "Separate page for parents")}</a>
              </p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
