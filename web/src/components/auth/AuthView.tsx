"use client";

import React, { useState } from "react";
import { Language, L } from "@/lib/i18n";
import { Moon, Sun, Globe } from "lucide-react";
import { Logo } from "@/components/Logo";
import { EmailPasswordAuthForm } from "@/components/auth/EmailPasswordAuthForm";
import { ThinkBuddyMascot } from "@/components/student/ThinkBuddyMascot";
import { SessionUser } from "@/lib/types";

interface AuthViewProps {
  lang: Language;
  theme: "light" | "dark";
  onToggleLang: () => void;
  onToggleTheme: () => void;
  onLogin: (role: "student" | "parent", displayName: string) => Promise<void>;
  onGoogleSuccess?: (user: SessionUser) => void;
  onOpenFirebaseModal: () => void;
}

/* Unauthenticated home = the approved unslop demo, exactly:
   sticky hairline nav, Newsreader hero, meet-Buddy card with the
   exact animated mascot, app preview card, stats strip, loop,
   then the real login (email/password + judges' demo) in a demo card. */
export const AuthView: React.FC<AuthViewProps> = ({
  lang,
  theme,
  onToggleLang,
  onToggleTheme,
  onGoogleSuccess,
}) => {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const demoLogin = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const r = await fetch("/api/auth/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "student" }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Demo login failed");
      if (onGoogleSuccess && d.user) onGoogleSuccess(d.user);
      else window.location.reload();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Demo login failed");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh", backgroundColor: "var(--tb-bg)", color: "var(--tb-ink)" }}>
      {isLoading && (
        <div role="status" aria-label="Loading demo" style={{ position: "fixed", inset: 0, zIndex: 9999, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16, backgroundColor: "var(--tb-bg)", color: "var(--tb-ink)" }}>
          <Logo size={96} />
          <div aria-hidden="true" style={{ width: 36, height: 36, borderRadius: "50%", border: "4px solid var(--tb-line)", borderTopColor: "var(--tb-accent)", animation: "tb-spin 0.8s linear infinite" }} />
          <div style={{ fontSize: 15, fontWeight: 600, color: "var(--tb-muted)" }}>{L(lang, "ডেমো লোড হচ্ছে...", "Loading demo...")}</div>
          <style>{`@keyframes tb-spin { to { transform: rotate(360deg); } }`}</style>
        </div>
      )}

      <header className="tb-header">
        <div className="tb-wrap tb-nav">
          <a className="tb-wordmark" href="#top">
            <Logo size={38} />
            ThinkBuddy<span className="dot">.</span>
          </a>
          <nav aria-label="Main">
            <a href="#login">{L(lang, "বাডি", "Buddy")}</a>
            <a href="#login">{L(lang, "রুটিন", "Routine")}</a>
            <a href="#login">{L(lang, "কুইজ", "Quiz")}</a>
            <a href="#subjects">{L(lang, "বিষয়সমূহ", "Subjects")}</a>
            <a href="#loop">{L(lang, "কীভাবে কাজ করে", "How it works")}</a>
          </nav>
          <div className="tb-nav-tools">
            <button onClick={onToggleLang} className="btn-secondary" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Globe size={15} />
              <span>{lang === "bn" ? "English" : "বাংলা"}</span>
            </button>
            <button onClick={onToggleTheme} className="btn-secondary" style={{ width: 40, height: 40, padding: 0, display: "inline-flex", alignItems: "center", justifyContent: "center" }} aria-label="Toggle theme">
              {theme === "light" ? <Moon size={17} /> : <Sun size={17} />}
            </button>
            <a className="tb-btn tb-btn-small" href="#login">{L(lang, "পড়া শুরু করো", "Start studying")}</a>
          </div>
        </div>
      </header>

      <main id="top">
        <div className="tb-hero">
          <div className="tb-wrap tb-hero-grid">
            <div>
              <span className="tb-mono">{L(lang, "৬ষ্ঠ–১০ম শ্রেণি · এনসিটিবি সিলেবাস", "Class 6–10 · NCTB syllabus")}</span>
              <h1>
                {lang === "bn" ? <>অধ্যায়টি পড়ো।<br /><em>প্রমাণ</em> করো শিখেছো।</> : <>Study the chapter.<br /><em>Prove</em> you learned it.</>}
              </h1>
              <p className="tb-lede">
                {L(lang, "ThinkBuddy তোমার পাঠ্যবইকে দৈনিক রুটিনে বদলে দেয়: বাডির সাথে টপিক শেখো, ২০টি প্রশ্নের উত্তর দাও, অগ্রগতি দেখো। বাংলায় বা ইংরেজিতে, লেখায় বা কণ্ঠে।", "ThinkBuddy turns your textbook into a daily routine: learn a topic with Buddy, answer 20 questions on it, and watch your progress update. In Bangla or English, by text or voice.")}
              </p>
              <div className="tb-hero-cta">
                <a className="tb-btn" href="#login">
                  {L(lang, "ThinkBuddy খোলো", "Open ThinkBuddy")}
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
                </a>
                <a className="tb-btn tb-btn-ghost" href="#loop">{L(lang, "কীভাবে কাজ করে", "How it works")}</a>
              </div>
              <p className="tb-hero-note">
                {L(lang, "তুমি যে এনসিটিবি বই পড়ো তার উপরেই তৈরি — বাড়তি কিছু কেনার নেই, সিলেবাসের বাইরে কিছু নেই।", "Built on the NCTB books you already study from — nothing extra to buy, nothing off-syllabus.")}
              </p>
              <div className="tb-meet">
                <ThinkBuddyMascot state="idle" size={92} customBubble={L(lang, "আজকের প্রথম সেশন শুরু করো! ✦", "Let's start today's first session! ✦")} lang={lang} />
                <div>
                  <span className="tb-mono">{L(lang, "বাডির সাথে পরিচিত হও", "Meet Buddy")}</span>
                  <strong>{L(lang, "তোমার পাঠ্যবই সঙ্গী।", "Your textbook companion.")}</strong>
                  <p>{L(lang, "বাডি অধ্যায় বুঝিয়ে দেয়, তোমার ২০টি উত্তর যাচাই করে, আগামীকালের রুটিন সাজিয়ে দেয়।", "Buddy explains the chapter, checks your 20 answers, and adjusts tomorrow's routine.")}</p>
                </div>
              </div>
            </div>

            <div className="tb-app" aria-label="Preview of today's routine in ThinkBuddy">
              <div className="tb-app-bar">
                <span className="tb-dot" /><span className="tb-dot" /><span className="tb-dot" />
                <span className="tb-mono">{L(lang, "আজ · মঙ্গলবার", "Today · Tuesday")}</span>
              </div>
              <div className="tb-app-body">
                <div className="tb-app-mascot">
                  <ThinkBuddyMascot state="idle" size={74} customBubble={L(lang, "আজকের প্রথম সেশন শুরু করো! ✦", "Let's start today's first session! ✦")} lang={lang} />
                  <div className="tb-app-mascot-copy">
                    <span className="tb-mono">{L(lang, "নিয়মিত অধ্যয়ন", "Regular Study")}</span>
                    <strong>{L(lang, "আজকের পড়ার পরিকল্পনা ও অগ্রগতি", "Today's Study Plan & Progress")}</strong>
                  </div>
                </div>
                <div className="tb-app-head">
                  <strong>{L(lang, "আজকের রুটিন", "Today's routine")}</strong>
                  <span>{L(lang, "৪টির মধ্যে ৩টি সম্পন্ন", "3 of 4 done")}</span>
                </div>
                <div className="tb-task done">
                  <span className="tb-check">✓</span>
                  <div>
                    <div className="tb-task-title">{L(lang, "গণিত — বীজগণিতীয় রাশি", "Mathematics — Algebraic expressions")}</div>
                    <div className="tb-task-sub">{L(lang, "অধ্যায় ৩ · বাডির সাথে পড়া", "Chapter 3 · Study with Buddy")}</div>
                  </div>
                  <div className="tb-task-meta">{L(lang, "২৫ মি", "25 min")}</div>
                </div>
                <div className="tb-task done">
                  <span className="tb-check">✓</span>
                  <div>
                    <div className="tb-task-title">{L(lang, "মাস্টারি কুইজ — বীজগণিতীয় রাশি", "Mastery quiz — Algebraic expressions")}</div>
                    <div className="tb-task-sub">{L(lang, "২০টি প্রশ্ন · স্কোর ১৭/২০", "20 questions · Scored 17/20")}</div>
                  </div>
                  <div className="tb-task-meta">85%</div>
                </div>
                <div className="tb-task done">
                  <span className="tb-check">✓</span>
                  <div>
                    <div className="tb-task-title">{L(lang, "ইংরেজি — Narration", "English — Narration")}</div>
                    <div className="tb-task-sub">{L(lang, "ব্যাকরণ · লিখিত অনুশীলন", "Grammar · Written practice")}</div>
                  </div>
                  <div className="tb-task-meta">{L(lang, "২০ মি", "20 min")}</div>
                </div>
                <div className="tb-task">
                  <span className="tb-check" />
                  <div>
                    <div className="tb-task-title">{L(lang, "বিজ্ঞান — বল ও চাপ", "Science — Force and pressure")}</div>
                    <div className="tb-task-sub">{L(lang, "অধ্যায় ৫ · পরবর্তী", "Chapter 5 · Up next")}</div>
                  </div>
                  <div className="tb-task-meta">{L(lang, "৩০ মি", "30 min")}</div>
                </div>
              </div>
              <div className="tb-score">
                <div className="tb-score-row">
                  <strong>Algebraic expressions</strong>
                  <span>{L(lang, "৮৫% দক্ষতা", "85% mastery")}</span>
                </div>
                <div className="tb-bar"><i style={{ width: "85%" }} /></div>
                <p>{L(lang, "শক্তিশালী। বাডি এই টপিক সাপ্তাহিক রিভিশনে পাঠায়, বিজ্ঞান এগিয়ে আনে।", "Strong. Buddy moves this topic to weekly revision and brings Science forward.")}</p>
              </div>
            </div>
          </div>
        </div>

        <div className="tb-stats">
          <div className="tb-wrap tb-stats-grid">
            <div className="tb-stat"><b>67</b><span>{L(lang, "জ্ঞানভাণ্ডারে এনসিটিবি বই", "NCTB books in the knowledge base")}</span></div>
            <div className="tb-stat"><b>14,283</b><span>{L(lang, "বোর্ড ও অনুশীলনী প্রশ্ন, অধ্যায় অনুযায়ী", "Board and practice questions, mapped to chapters")}</span></div>
            <div className="tb-stat"><b>20</b><span>{L(lang, "প্রতিটি টপিকের পর MCQ", "MCQs after every topic you study")}</span></div>
            <div className="tb-stat"><b>6–10</b><span>{L(lang, "শ্রেণি, বাংলা ও ইংরেজি মাধ্যম", "Classes covered, Bangla and English medium")}</span></div>
          </div>
        </div>

        <section className="tb-section" id="login">
          <div className="tb-wrap tb-login-grid">
            <div>
              <div className="tb-section-head" style={{ marginBottom: 0 }}>
                <span className="tb-mono">{L(lang, "পড়া শুরু করো", "Start studying")}</span>
                <h2>{L(lang, "সবকিছু এক জায়গায়, বাধা ছাড়াই।", "Everything in one place, nothing in the way.")}</h2>
                <p>
                  {L(lang, "বাডি, রুটিন, কুইজ, লিখিত অনুশীলন ও বাড়ির কাজ — লগইন করলেই আজকের রুটিন তৈরি।", "Buddy, routine, quiz, written practice and homework — log in and today's routine is already waiting.")}
                </p>
              </div>
            </div>
            <div className="tb-login-card">
              <h2 style={{ fontSize: 28, lineHeight: 1.2, margin: "0 0 6px" }}>
                {lang === "bn" ? "ThinkBuddy-তে স্বাগতম" : "Welcome to ThinkBuddy"}
              </h2>
              <p style={{ fontSize: 14.5, color: "var(--tb-muted)", marginBottom: 22 }}>
                {lang === "bn" ? "ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করো" : "Log in with email and password"}
              </p>
              <EmailPasswordAuthForm
                lang={lang}
                role="student"
                onSuccess={(newUser) => {
                  if (onGoogleSuccess && newUser) onGoogleSuccess(newUser);
                  else window.location.reload();
                }}
              />
              {process.env.NEXT_PUBLIC_DEMO_MODE === "true" && (
                <div className="tb-demo-box">
                  <span className="tb-mono" style={{ color: "var(--tb-pop)", display: "block", marginBottom: 10 }}>
                    {lang === "bn" ? "ডেমো লগইন (বিচারকদের জন্য)" : "Demo Login (for judges)"}
                  </span>
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={demoLogin}
                    className="tb-btn"
                    style={{ width: "100%" }}
                  >
                    {isLoading ? "..." : lang === "bn" ? "ডেমো শিক্ষার্থী হিসেবে প্রবেশ" : "Enter as Demo Student"}
                  </button>
                  {error && (
                    <div role="alert" style={{ marginTop: 10, fontSize: 13, fontWeight: 600, color: "var(--tb-wrong)" }}>
                      {error}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="tb-section tb-loop" id="loop">
          <div className="tb-wrap">
            <div className="tb-section-head">
              <span className="tb-mono">{L(lang, "কীভাবে কাজ করে", "How it works")}</span>
              <h2>{L(lang, "একই চক্র, প্রতিদিন।", "One loop, repeated daily.")}</h2>
            </div>
            <div className="tb-steps">
              <div className="tb-step">
                <span className="num">01</span>
                <h3>{L(lang, "বাডির সাথে পড়ো", "Study with Buddy")}</h3>
                <p>{L(lang, "পাঠ্যবইয়ের ভিতরেই থাকা ব্যাখ্যাসহ অধ্যায়টি পড়ো, তোমার ভাষায়।", "Read the chapter with an explanation that stays inside your textbook, in your language.")}</p>
              </div>
              <div className="tb-step">
                <span className="num">02</span>
                <h3>{L(lang, "কুইজ দাও", "Take the quiz")}</h3>
                <p>{L(lang, "ঠিক সেই টপিকের উপর ২০টি MCQ, ভুল উত্তরে ব্যাখ্যাসহ।", "20 MCQs on that exact topic, with an explanation for every answer you miss.")}</p>
              </div>
              <div className="tb-step">
                <span className="num">03</span>
                <h3>{L(lang, "অগ্রগতি দেখো", "See your progress")}</h3>
                <p>{L(lang, "অধ্যায় অনুযায়ী দক্ষতা, জমা দেওয়ার সাথে সাথে হালনাগাদ।", "Mastery per chapter, updated the moment you submit — no waiting, no guessing.")}</p>
              </div>
              <div className="tb-step">
                <span className="num">04</span>
                <h3>{L(lang, "আগামীকাল সাজিয়ে নেয়", "Tomorrow adjusts")}</h3>
                <p>{L(lang, "তোমার স্কোর, বাড়ির কাজ ও দুর্বল জায়গা অনুযায়ী রুটিন রাতেই নতুন করে সাজে।", "The routine rebuilds overnight around your score, homework and weak spots.")}</p>
              </div>
            </div>
          </div>
        </section>

        <section className="tb-section" id="subjects" style={{ paddingTop: 64 }}>
          <div className="tb-wrap">
            <div className="tb-section-head">
              <span className="tb-mono">{L(lang, "বিষয়সমূহ", "Subjects")}</span>
              <h2>{L(lang, "পুরো সিলেবাস, অধ্যায় অনুযায়ী।", "Your whole syllabus, chapter by chapter.")}</h2>
              <p>{L(lang, "গণিত, বিজ্ঞান, বাংলা, ইংরেজি, বাংলাদেশ ও বিশ্বপরিচয়, ICT ও আরও — এনসিটিবি বই অনুযায়ী, বোর্ড প্রশ্ন বোর্ড, বছর ও কঠিনতা অনুযায়ী চিহ্নিত।", "Mathematics, Science, Bangla, English, BGS, ICT and more — mapped to the NCTB books, board questions labelled by board, year and difficulty.")}</p>
            </div>
            <a className="tb-btn" href="#login">{L(lang, "পড়া শুরু করো", "Start studying")}</a>
          </div>
        </section>
      </main>

      <footer>
        <div className="tb-wrap">
          <div className="tb-foot">
            <span className="tb-wordmark" style={{ fontSize: 16 }}>
              <Logo size={36} />
              ThinkBuddy<span className="dot">.</span>
            </span>
            <span>{L(lang, "ThinkBuddy © 2026 · ৬ষ্ঠ–১০ম শ্রেণি · এনসিটিবি সিলেবাস", "ThinkBuddy © 2026 · Class 6–10 · NCTB syllabus")}</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
