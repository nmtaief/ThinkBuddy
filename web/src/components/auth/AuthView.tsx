"use client";

import React, { useEffect, useRef, useState } from "react";
import { Language, L } from "@/lib/i18n";
import { Moon, Sun, Globe } from "lucide-react";
import { Logo } from "@/components/Logo";
import { EmailPasswordAuthForm } from "@/components/auth/EmailPasswordAuthForm";
import { ThinkBuddyMascot } from "@/components/student/ThinkBuddyMascot";
import { SessionUser } from "@/lib/types";


/* Odometer: counts up once when visible; static under reduced-motion. */
const CountUp: React.FC<{ value: number; suffix?: string; lang?: Language }> = ({ value, suffix = "", lang = "en" }) => {
  const [shown, setShown] = useState(value);
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const el = ref.current; if (!el) return;
    let raf = 0; let started = false;
    const io = new IntersectionObserver((entries) => {
      if (!entries[0].isIntersecting || started) return;
      started = true; io.disconnect();
      const t0 = performance.now();
      const tick = (t: number) => {
        const k = Math.min(1, (t - t0) / 900);
        setShown(Math.round(value * (1 - Math.pow(1 - k, 3))));
        if (k < 1) raf = requestAnimationFrame(tick);
      };
      setShown(0); raf = requestAnimationFrame(tick);
    }, { threshold: 0.4 });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [value]);
  return <b ref={ref}>{shown.toLocaleString(lang === "bn" ? "bn-BD" : "en-US")}{suffix}</b>;
};

/* Typewriter: real example questions Buddy can answer; static if reduced-motion. */
const TypewriterPrompts: React.FC<{ lang: Language }> = ({ lang }) => {
  const prompts = lang === "bn"
    ? ["ক্লাস ৯ গণিতের ৯.২ এর ৪ নং করে দাও", "পদার্থবিজ্ঞান অধ্যায় ৩ সহজ করে বোঝাও", "অষ্টম শ্রেণির বিজ্ঞান, পৃষ্ঠা ৪২ বোঝাও"]
    : ["Solve Class 9 Math exercise 9.2, question 4", "Explain Physics chapter 3 simply", "Explain Class 8 Science, page 42"];
  const [text, setText] = useState(prompts[0]);
  useEffect(() => {
    if (typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let pi = 0, ci = prompts[0].length, deleting = true, timer = 0;
    const step = () => {
      const full = prompts[pi];
      if (deleting) { ci -= 1; if (ci <= 0) { deleting = false; pi = (pi + 1) % prompts.length; ci = 0; } }
      else { ci += 1; if (ci >= full.length) { deleting = true; timer = window.setTimeout(step, 2200); setText(full); return; } }
      setText(prompts[pi].slice(0, Math.max(0, ci)));
      timer = window.setTimeout(step, deleting ? 24 : 55);
    };
    timer = window.setTimeout(step, 2200);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]);
  return (
    <p className="tb-typewriter" aria-label={prompts[0]}>
      <span className="tb-mono">{L(lang, "বাডিকে জিজ্ঞেস করো", "Ask Buddy")}</span>
      <span aria-hidden="true">{text}</span><span className="caret" aria-hidden="true" />
    </p>
  );
};

const SUBJECT_SLIDES: { bn: string; en: string; bnNote: string; enNote: string }[] = [
  { bn: "গণিত", en: "Mathematics", bnNote: "বীজগণিত, জ্যামিতি, ত্রিকোণমিতি — অনুশীলনী ধরে ধরে।", enNote: "Algebra, geometry, trigonometry — exercise by exercise." },
  { bn: "বিজ্ঞান", en: "Science", bnNote: "কোষ থেকে বল ও চাপ, অধ্যায় অনুযায়ী ব্যাখ্যা।", enNote: "From cells to force and pressure, chapter by chapter." },
  { bn: "বাংলা", en: "Bangla", bnNote: "গদ্য, পদ্য ও ব্যাকরণ, সৃজনশীল প্রশ্নসহ।", enNote: "Prose, poetry and grammar, with creative questions." },
  { bn: "ইংরেজি", en: "English", bnNote: "Grammar, narration ও writing practice।", enNote: "Grammar, narration and writing practice." },
  { bn: "পদার্থবিজ্ঞান", en: "Physics", bnNote: "SSC বিজ্ঞান বিভাগের বোর্ড-স্টাইল প্রশ্ন।", enNote: "Board-style questions for SSC Science." },
  { bn: "রসায়ন", en: "Chemistry", bnNote: "সমীকরণ ও হিসাব, ধাপে ধাপে সমাধান।", enNote: "Equations and calculations, solved step by step." },
  { bn: "জীববিজ্ঞান", en: "Biology", bnNote: "চিত্র ও বর্ণনামূলক প্রশ্নের প্রস্তুতি।", enNote: "Diagrams and descriptive-question preparation." },
  { bn: "ICT", en: "ICT", bnNote: "সংখ্যা পদ্ধতি থেকে প্রোগ্রামিংয়ের ভিত্তি।", enNote: "Number systems to programming basics." },
  { bn: "বাংলাদেশ ও বিশ্বপরিচয়", en: "BGS", bnNote: "ইতিহাস, ভূগোল ও নাগরিক শিক্ষা একসাথে।", enNote: "History, geography and civics together." },
];

interface AuthViewProps {
  lang: Language;
  theme: "light" | "dark";
  onToggleLang: () => void;
  onToggleTheme: (event?: { clientX?: number; clientY?: number }) => void;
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
  const [selectedSubject, setSelectedSubject] = useState<string | null>(null);
  const [todayLabel, setTodayLabel] = useState<string | null>(null);
  useEffect(() => {
    try {
      const day = new Intl.DateTimeFormat(lang === "bn" ? "bn-BD" : "en-GB", { weekday: "long", timeZone: "Asia/Dhaka" }).format(new Date());
      setTodayLabel(day);
    } catch { setTodayLabel(null); }
  }, [lang]);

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
      // On success this whole view unmounts as the app swaps in; keep the
      // loading overlay up through the swap instead of removing it in the
      // same commit (a removeChild race crashed demo login for some users).
      if (onGoogleSuccess && d.user) onGoogleSuccess(d.user);
      else window.location.reload();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Demo login failed");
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
              <span className="tb-mono">{L(lang, "৬ষ্ঠ শ্রেণি–ভর্তি · এনসিটিবি + HSC সিলেবাস", "Class 6–Admission · NCTB + HSC syllabus")}</span>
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
              <TypewriterPrompts lang={lang} />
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
                <span className="tb-mono">{todayLabel ? `${L(lang, "আজ", "Today")} · ${todayLabel}` : L(lang, "আজ", "Today")}</span>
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
                  <div className="tb-task-meta">{L(lang, "৮৫%", "85%")}</div>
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
                  <strong>{L(lang, "বীজগণিতীয় রাশি", "Algebraic expressions")}</strong>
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
            <div className="tb-stat"><CountUp value={71} lang={lang} /><span>{L(lang, "জ্ঞানভাণ্ডারে এনসিটিবি বই", "NCTB books in the knowledge base")}</span></div>
            <div className="tb-stat"><CountUp value={14283} lang={lang} /><span>{L(lang, "বোর্ড ও অনুশীলনী প্রশ্ন, অধ্যায় অনুযায়ী", "Board and practice questions, mapped to chapters")}</span></div>
            <div className="tb-stat"><CountUp value={20} lang={lang} /><span>{L(lang, "প্রতিটি টপিকের পর MCQ", "MCQs after every topic you study")}</span></div>
            <div className="tb-stat"><b>{L(lang, "৬–ভর্তি", "6–Admission")}</b><span>{L(lang, "শ্রেণি ৬ থেকে HSC ও বিশ্ববিদ্যালয় ভর্তি", "Class 6 through HSC and university admission")}</span></div>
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
                {selectedSubject && (
                  <p className="tb-selected-subject" role="status">
                    {L(lang, `তুমি বেছে নিয়েছো: ${selectedSubject} — লগইনের পর এই বিষয় থেকে শুরু করো।`, `You picked ${selectedSubject} — start with it after login.`)}
                  </p>
                )}
              </div>
            </div>
            <div className="tb-login-card">
              <h2 style={{ fontSize: 28, lineHeight: 1.2, margin: "0 0 6px" }}>
                {lang === "bn" ? "ThinkBuddy-তে স্বাগতম" : "Welcome to ThinkBuddy"}
              </h2>
              <p style={{ fontSize: 14.5, color: "var(--tb-muted)", marginBottom: 22 }}>
                {lang === "bn" ? "ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করো — অভিভাবকও একই অ্যাকাউন্টে লগইন করে প্রোফাইল থেকে অভিভাবক ভিউ দেখতে পারবেন" : "Log in with email and password — parents use the same account, then open Parent view from Profile"}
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
            <div className="tb-subject-slider" role="list" aria-label={L(lang, "বিষয়সমূহ", "Subjects")}
              onScroll={(e) => { const el = e.currentTarget; const bar = el.parentElement?.querySelector(".tb-slider-progress i") as HTMLElement | null; if (bar && el.scrollWidth > el.clientWidth) bar.style.transform = `translateX(${(el.scrollLeft / (el.scrollWidth - el.clientWidth)) * 455}%)`; }}>
              {SUBJECT_SLIDES.map((s, i) => (
                <a key={s.en} role="listitem" className="tb-subject-slide" href="#login"
                  onClick={() => { const name = lang === "bn" ? s.bn : s.en; setSelectedSubject(name); try { sessionStorage.setItem("tb_subject_intent", s.en); } catch { /* private mode */ } }}>
                  <span className="tb-mono">{lang === "bn" ? (i + 1).toLocaleString("bn-BD", { minimumIntegerDigits: 2 }) : String(i + 1).padStart(2, "0")}</span>
                  <strong>{lang === "bn" ? s.bn : s.en}</strong>
                  <p>{lang === "bn" ? s.bnNote : s.enNote}</p>
                  <span className="tb-subject-next">{L(lang, "অধ্যায় দেখো, দুর্বল জায়গা থেকে শুরু করো →", "See chapters, start from your weak spot →")}</span>
                </a>
              ))}
            </div>
            <div className="tb-slider-progress" aria-hidden="true"><i /></div>
            <p className="tb-slider-hint">{L(lang, "সব ৯টি বিষয় দেখতে পাশে সোয়াইপ করো →", "Swipe sideways to see all 9 subjects →")}</p>
            <p style={{ marginTop: 28 }}>
              <a className="tb-btn" href="#login">{L(lang, "পড়া শুরু করো", "Start studying")}</a>
            </p>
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
            <span>{L(lang, "ThinkBuddy © 2026 · ৬ষ্ঠ শ্রেণি–ভর্তি · এনসিটিবি + HSC সিলেবাস", "ThinkBuddy © 2026 · Class 6–Admission · NCTB + HSC syllabus")}</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
