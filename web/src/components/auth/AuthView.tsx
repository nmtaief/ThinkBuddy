"use client";

import React, { useState } from "react";
import { Language, L } from "@/lib/i18n";
import { Globe } from "lucide-react";
import { Logo } from "@/components/Logo";
import { ThinkBuddyMascot } from "@/components/student/ThinkBuddyMascot";
import { LANDING_SCREENS } from "@/components/auth/landingScreens";
import { SessionUser } from "@/lib/types";

interface AuthViewProps {
  lang: Language;
  theme: "light" | "dark";
  onToggleLang: () => void;
  onToggleTheme: (event?: { clientX?: number; clientY?: number }) => void;
  onLogin: (role: "student" | "parent", displayName: string) => Promise<void>;
  onGoogleSuccess?: (user: SessionUser) => void;
  onOpenFirebaseModal: () => void;
}

/* Khanmigo-structure landing with user-approved copy (2026-12-25).
   B "Night Study" look kept; real screenshots, real login/demo/parent
   routes, Bangla/English toggle covering every section. */
export const AuthView: React.FC<AuthViewProps> = ({ lang, onToggleLang, onGoogleSuccess }) => {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [screen, setScreen] = useState(0);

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
      setIsLoading(false);
    }
  };

  const screens = [
    {
      tab: L(lang, "আজ", "Today"),
      alt: "Real screenshot: Today study path with Buddy on the first step, Math Munafa study then quiz",
      title: L(lang, "প্রথম ধাপ থেকেই শুরু করো", "Just start at step one"),
      body: L(lang, "Buddy তোমার দৈনিক পথ ধরে এগিয়ে নেয়। অধ্যায়টা পড়ো, ছোট একটা কুইজ দাও, তারপর সহজে পরের বিষয়ে যাও।", "Buddy guides your daily path. Read the chapter, crush a quick quiz, and move smoothly to the next subject."),
    },
    {
      tab: L(lang, "রিভিশন", "Revision"),
      alt: "Real screenshot: Revision Queue and Leitner Boxes with Quick revision card",
      title: L(lang, "ভুলে যাওয়ার আগেই রিভিশন দাও", "Revise right before you forget"),
      body: L(lang, "ঝটপট রিভিশন বিষয় মিশিয়ে দুর্বল বা মেয়াদ পেরোনো অধ্যায় নিজে থেকেই তুলে আনে—দরকার হলে লক্ষ্যভিত্তিক বাড়ির কাজও যোগ করে।", "Quick Revision mixes your subjects and pulls up weak or overdue chapters automatically—even adding targeted homework where you need it most."),
    },
    {
      tab: L(lang, "প্র্যাকটিস", "Practice"),
      alt: "Real screenshot: Practice screen with Practice Quiz, CQ and Homework CQ",
      title: L(lang, "খুঁজতে হবে না, সরাসরি প্র্যাকটিস", "Practice, without the hunt"),
      body: L(lang, "MCQ, CQ (ক ও খ) আর Homework CQ তোমার ক্লাস ও বিষয় অনুযায়ী আগেই ছাঁটা থাকে।", "MCQs, CQ (ক ও খ), and Homework CQs are already filtered to your class and subjects."),
    },
  ];

  const features: [string, string][] = [
    [L(lang, "দুর্বল জায়গা চিহ্নিত করো", "Pinpoint weak spots"), L(lang, "প্রতিটি কুইজ তোমার বিষয়ভিত্তিক স্কোর হালনাগাদ করে। কোনো অধ্যায়ে আটকালে ThinkBuddy নিজে থেকেই সেটাকে রুটিন ও রিভিশনে বেশি সময় দেয়।", "Every quiz updates your topic score. Struggling with a chapter? ThinkBuddy automatically gives it extra routine and revision time.")],
    [L(lang, "আসল অগ্রগতি, শুধু ঘণ্টা নয়", "Real progress, not just hours"), L(lang, "তোমার স্কোর দেখায় তুমি আসলে কতটা জানো—শুধু কতক্ষণ স্ক্রিনের দিকে তাকিয়ে ছিলে তা নয়।", "Your score reflects how well you actually know the material—not just how long you stared at the screen.")],
    [L(lang, "লিখে বা মুখে জিজ্ঞেস করো", "Type or just ask"), L(lang, "কোনো ধারণায় আটকেছো? Buddy-কে ভয়েসে বা লিখে, বাংলা বা ইংরেজিতে জিজ্ঞেস করো।", "Stuck on a concept? Ask Buddy by voice or text, in Bangla or English.")],
  ];

  const parentChecks = [
    L(lang, "আসল পড়া ও কুইজের চেষ্টা থেকে অগ্রগতি মাপা হয়", "Real progress tracked from actual study and quiz attempts"),
    L(lang, "দুর্বল, উন্নতিশীল ও শক্তিশালী অধ্যায়ের পরিষ্কার ভাগ", "Clear breakdown of weak, improving, and strong chapters"),
    L(lang, "দৈনিক রুটিন ও আসন্ন রিভিশনের লাইভ ভিউ", "Live view of daily routines and upcoming revisions"),
    L(lang, "শিক্ষার্থীর তথ্য নিরাপদে অ্যাকাউন্টে সিঙ্ক থাকে", "Student data stays safely synced to their account"),
    L(lang, "ফুটারে স্বচ্ছ Privacy Policy ও Terms", "Transparent Privacy Policy and Terms right in the footer"),
  ];

  const coverage: [string, string][] = [
    [L(lang, "Class 6–8", "Class 6–8"), L(lang, "বাংলা, ইংরেজি, গণিত, বিজ্ঞান, BGS, ICT, ধর্ম ও তোমার বেছে নেওয়া ঐচ্ছিক বিষয়।", "Bangla, English, Math, Science, BGS, ICT, Religion, and your chosen electives.")],
    [L(lang, "Class 9–10", "Class 9–10"), L(lang, "Science, Commerce ও Arts বিভাগ আর মূল বিষয়—তোমার বিভাগ অনুযায়ী সাজানো।", "Science, Commerce, and Arts tracks plus core subjects—tailored to your exact group.")],
    [L(lang, "Class 11–12", "Class 11–12"), L(lang, "অফিসিয়াল NCTB বইয়ের ওপর পূর্ণ HSC প্রস্তুতি, নতুন ব্যাখ্যা ও প্র্যাকটিস সেটসহ।", "Full HSC prep built on official NCTB books, paired with fresh explanations and practice sets.")],
    [L(lang, "Admission", "Admission"), L(lang, "৪০টি বিশ্ববিদ্যালয় ও ১৬টি ট্র্যাক জুড়ে লক্ষ্যভিত্তিক ভর্তি প্রস্তুতি।", "Targeted university admission prep spanning 40 universities and 16 tracks.")],
  ];

  const faqs: [string, string][] = [
    [L(lang, "সত্যিই কি বিনামূল্যে?", "Is it really free?"), L(lang, "হ্যাঁ, বিনামূল্যে শুরু করে ডেমো এখনই দেখতে পারো (Buddy-র সঙ্গে কথা বলতে শুধু ফ্রি অ্যাকাউন্ট লাগবে)। পেইড প্ল্যান এখনো চালু হয়নি, তাই লুকানো দাম বা হঠাৎ পেওয়াল নেই।", "Yes, you can jump in for free and explore the demo right away (you’ll just need a free account to chat with Buddy). Paid plans aren't live yet, so no surprise paywalls or hidden pricing.")],
    [L(lang, "আমার সন্তানের তথ্য কি নিরাপদ?", "Is my child’s data safe?"), L(lang, "অ্যাকাউন্টের তথ্য শুধু রুটিন, অগ্রগতি ও রিভিশন সেশনের পর সেশন সিঙ্ক রাখতেই সংরক্ষিত থাকে। সাইন আপের আগে পুরো Privacy Policy পড়ে নিতে পারো।", "Account data is saved strictly to keep routines, progress, and revisions synced across sessions. You can review our full Privacy Policy before signing up.")],
    [L(lang, "বাংলা মাধ্যম নাকি English version?", "Bangla medium or English version?"), L(lang, "দুটোই। ThinkBuddy বাংলা মাধ্যম ও NCTB English version—দুই ধরনের শিক্ষার্থীর জন্যই তৈরি। বাংলা বা Banglish-এ জিজ্ঞেস করলে Buddy পরিষ্কার বাংলায় উত্তর দেয়; ইংরেজিতে জিজ্ঞেস করলে ইংরেজিতে।", "Both. ThinkBuddy is built for both Bangla medium and NCTB English version students. Ask in Bangla or Banglish, and Buddy replies in clean Bangla; ask in English, and it replies in English.")],
    [L(lang, "Admission-এ কী আছে?", "What’s included in Admission?"), L(lang, "HSC-পরবর্তী বিশ্ববিদ্যালয় ভর্তি প্রস্তুতি প্রধান ট্র্যাকগুলো জুড়ে—Class 6–12-এ ব্যবহৃত একই অ্যাকাউন্টেই।", "Post-HSC university admission prep across major tracks—all inside the same account you used for Class 6–12.")],
    [L(lang, "Buddy কি কখনো পৃষ্ঠা নম্বর বানিয়ে বলে?", "Does Buddy ever make up page numbers?"), L(lang, "কখনোই না। প্রতিটি উদ্ধৃতি যাচাই করা বইয়ের বিষয়বস্তু থেকেই আসে। বইয়ে না থাকলে Buddy সেটা বলেই দেয়।", "Never. Every citation is pulled directly from verified textbook content. If it’s not in the book, Buddy says so.")],
  ];

  const tiers: { name: string; price: string; tag: string; points: string[]; featured?: boolean }[] = [
    {
      name: "Basic",
      price: "৳49",
      tag: L(lang, "প্রতিদিনের পড়ার জন্য", "For everyday study"),
      points: [
        L(lang, "ব্যক্তিগত রুটিন ও রিভিশন", "Personal routine and revision"),
        L(lang, "Practice Quiz, CQ ক ও খ", "Practice Quiz, CQ ক ও খ"),
        L(lang, "Buddy-র বইভিত্তিক উত্তর", "Buddy textbook answers"),
        L(lang, "অভিভাবক ভিউ", "Parent view"),
      ],
    },
    {
      name: "Pro",
      price: "৳147",
      tag: L(lang, "Basic-এর ৩ গুণ · বেশি Buddy, বেশি প্র্যাকটিস", "3× Basic · more Buddy, more practice"),
      featured: true,
      points: [
        L(lang, "Basic-এর সবকিছু", "Everything in Basic"),
        L(lang, "Buddy ব্যবহারের সীমা ৩ গুণ", "3× Buddy usage limit"),
        L(lang, "দুর্বল অধ্যায়ে অতিরিক্ত হোমওয়ার্ক", "Extra homework for weak chapters"),
        L(lang, "Homework CQ ও বিস্তারিত অগ্রগতি", "Homework CQ and detailed progress"),
      ],
    },
    {
      name: "Plus",
      price: "৳441",
      tag: L(lang, "Pro-এর ৩ গুণ · পরীক্ষা ও ভর্তির জন্য সর্বোচ্চ", "3× Pro · maximum for exams and admission"),
      points: [
        L(lang, "Pro-এর সবকিছু", "Everything in Pro"),
        L(lang, "Buddy ব্যবহারের সীমা আরও ৩ গুণ", "Another 3× Buddy usage limit"),
        L(lang, "HSC ও Admission পূর্ণ প্রস্তুতি", "Full HSC and Admission prep"),
        L(lang, "সবার আগে নতুন ফিচার", "New features first"),
      ],
    },
  ];

  return (
    <div className="tb-cb tb-night" style={{ minHeight: "100vh" }}>
      {isLoading && (
        <div role="status" aria-label="Loading demo" style={{ position: "fixed", inset: 0, zIndex: 9999, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16, backgroundColor: "#151c18", color: "#e9f0eb" }}>
          <Logo size={96} />
          <div aria-hidden="true" style={{ width: 36, height: 36, borderRadius: "50%", border: "4px solid #2e3d34", borderTopColor: "#9fe8bb", animation: "tb-spin 0.8s linear infinite" }} />
          <div style={{ fontSize: 15, fontWeight: 600 }}>{L(lang, "ডেমো লোড হচ্ছে...", "Loading demo...")}</div>
          <style>{`@keyframes tb-spin { to { transform: rotate(360deg); } }`}</style>
        </div>
      )}

      <div className="tb-wrap">
        <header className="tb-night-nav">
          <a className="tb-night-brand" href="#top"><span className="tile"><Logo size={38} /></span>ThinkBuddy.</a>
          <nav aria-label="Main">
            <a href="#students">{L(lang, "শিক্ষার্থীদের জন্য", "For students")}</a>
            <a href="#parents">{L(lang, "অভিভাবকদের জন্য", "For parents")}</a>
            <a href="#buddy">{L(lang, "Buddy যেভাবে কাজ করে", "How Buddy works")}</a>
            <a href="#coverage">{L(lang, "কভারেজ", "Coverage")}</a>
            <a href="#pricing">{L(lang, "দাম", "Pricing")}</a>
            <a href="#faq">FAQ</a>
          </nav>
          <div className="tb-night-ctas">
            <button type="button" onClick={onToggleLang} className="tb-poster-lang">
              <Globe size={15} /><span>{lang === "bn" ? "English" : "বাংলা"}</span>
            </button>
            <a className="tb-night-btn tb-night-btn-ghost" href="/login">{L(lang, "লগইন", "Login")}</a>
            <button type="button" className="tb-night-btn tb-night-btn-primary" disabled={isLoading} onClick={demoLogin}>{L(lang, "ডেমো দেখো", "Explore demo")}</button>
          </div>
        </header>

        <main id="top">
          {/* 1 · Hero */}
          <div className="tb-night-hero tb-khan-hero">
            <div className="tb-khan-hero-copy">
              <p className="tb-night-eyebrow">{L(lang, "NCTB · বাংলা মাধ্যম ও English Version", "NCTB · Bangla Medium & English Version")}</p>
              <h1>{L(lang, "আজ রাতে স্মার্টভাবে পড়ো।", "Study smarter tonight.")}<br /><em>{L(lang, "পরীক্ষার দিনে সেরা ফল করো।", "Ace it on exam day.")}</em></h1>
              <p className="tb-night-lede">{L(lang, "স্কুল থেকে ফিরে ThinkBuddy খুললেই তোমার গেম প্ল্যান তৈরি—নির্দিষ্ট অধ্যায়, সময় বাঁধা সেশন, আর মনে গেঁথে নিতে ছোট কুইজ। কোনো অনুমান নয়। শুধু শুরু করো।", "Open ThinkBuddy after school and your game plan is already waiting—exact chapters, timed sessions, and quick quizzes to lock it in. Zero guesswork. Just hit start.")}</p>
              <div className="tb-night-hero-ctas">
                <a className="tb-night-btn tb-night-btn-primary" href="/login?mode=register">{L(lang, "বিনামূল্যে শুরু করো", "Start for free")}</a>
                <button type="button" className="tb-night-btn tb-night-btn-ghost" disabled={isLoading} onClick={demoLogin}>{L(lang, "ডেমো দেখো", "Explore demo")}</button>
              </div>
              <p className="tb-night-fine">{L(lang, "ডেমো মোডে রুটিন, রিভিশন ও প্র্যাকটিস দেখো। Buddy ব্যবহারে লগইন করো।", "Try the routine, revision, and practice in demo mode. Log in to unlock Buddy.")}</p>
              {error && <p role="alert" className="tb-poster-error">{error}</p>}
            </div>
            <figure className="tb-khan-hero-phone">
              <div className="tb-night-phone">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={LANDING_SCREENS[0]} alt={screens[0].alt} className="on" loading="eager" />
              </div>
              <figcaption>{L(lang, "আসল অ্যাপের স্ক্রিন — কোনো মকআপ নয়।", "Real app screen — zero mockups.")}</figcaption>
            </figure>
          </div>

          {/* 2 · Proof / stats bar */}
          <div className="tb-night-stats tb-khan-stats">
            <div className="tb-night-stat"><b>71</b><span>{L(lang, "অফিসিয়াল NCTB বই ভিতরে আছে", "Official NCTB textbooks built in")}</span></div>
            <div className="tb-night-stat"><b>14,283</b><span>{L(lang, "অনুশীলনীর প্রশ্ন তৈরি", "Practice questions ready to go")}</span></div>
            <div className="tb-night-stat"><b>Class 6 → Admission</b><span>{L(lang, "পুরো যাত্রার জন্য এক অ্যাকাউন্ট", "One account for the whole journey")}</span></div>
            <div className="tb-night-stat"><b>CQ (ক ও খ)</b><span>{L(lang, "সৃজনশীল প্রশ্নও আছে", "Creative questions included")}</span></div>
          </div>
          <p className="tb-night-fine tb-khan-source">{L(lang, "ThinkBuddy জ্ঞানভাণ্ডার (v11) থেকে লাইভ মোট, ২৫ ডিসেম্বর ২০২৬-এ যাচাই করা।", "Live totals from the ThinkBuddy knowledge base (v11), verified Dec 25, 2026.")}</p>

          {/* 3 · For students */}
          <section className="tb-night-section" id="students">
            <p className="tb-night-eyebrow">{L(lang, "শিক্ষার্থীদের জন্য", "For Students")}</p>
            <h2>{L(lang, "আজ রাতের পরিকল্পনা।", "Tonight’s plan.")}<br />{L(lang, "আগামীকালের আত্মবিশ্বাস।", "Tomorrow’s confidence.")}</h2>
            <p className="tb-night-muted tb-night-section-lead">{L(lang, "তোমার রুটিন তোমার বিষয়ের সঙ্গে খাপ খায়, কঠিন ও সহজ বিষয়ের ভারসাম্য রাখে, আর একবারে এক অধ্যায়েই মন দেয়। স্মৃতি ম্লান হতে শুরু করলেই স্মার্ট রিভিশন হাজির হয়।", "Your routine adapts to your subjects, balances tough and easy topics, and focuses on one chapter at a time. Smart revision kicks in right when your memory starts to fade.")}</p>
            <div className="tb-night-tabs" role="tablist" aria-label="App screens">
              {screens.map((s, i) => (
                <button key={s.tab} type="button" role="tab" aria-selected={screen === i} className={screen === i ? "on" : ""} onClick={() => setScreen(i)}>{s.tab}</button>
              ))}
            </div>
            <div className="tb-night-screens">
              <div className="tb-night-phone">
                {screens.map((s, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={s.tab} src={LANDING_SCREENS[i]} alt={s.alt} className={screen === i ? "on" : ""} loading={i === 0 ? "eager" : "lazy"} />
                ))}
              </div>
              <div className="tb-night-cap">
                <div className="tag">{screens[screen].tab}</div>
                <h3>{screens[screen].title}</h3>
                <p>{screens[screen].body}</p>
              </div>
            </div>
            <div className="tb-night-rows">
              {features.map(([title, body]) => (
                <div className="tb-night-row" key={title}><b>{title}</b><p>{body}</p></div>
              ))}
            </div>
          </section>

          {/* 4 · For parents */}
          <section className="tb-night-section" id="parents">
            <p className="tb-night-eyebrow">{L(lang, "অভিভাবকদের জন্য", "For Parents")}</p>
            <h2>{L(lang, "কোনটা হচ্ছে—", "Know what’s clicking—")}<br />{L(lang, "আর কোনটায় সাহায্য লাগবে, জানো।", "and what needs help.")}</h2>
            <p className="tb-night-muted tb-night-section-lead">{L(lang, "একই অ্যাকাউন্ট দিয়ে আলাদা /parent ড্যাশবোর্ডে লগইন করো। আসল কুইজের চেষ্টা থেকে তৈরি রিয়েল-টাইম তথ্য পাও, অনুমান নয়।", "Log into the dedicated /parent dashboard using the same account. Get real-time insights built from actual quiz attempts, never guesswork.")}</p>
            <ul className="tb-night-check tb-khan-checks">
              {parentChecks.map((c) => (
                <li key={c}><span className="what">✓ {c}</span></li>
              ))}
            </ul>
            <div className="tb-night-hero-ctas" style={{ justifyContent: "flex-start" }}>
              <a className="tb-night-btn tb-night-btn-primary" href="/parent">{L(lang, "অভিভাবক ভিউ খোলো", "Open Parent View")}</a>
            </div>
          </section>

          {/* 5 · How Buddy works */}
          <section className="tb-night-section" id="buddy">
            <p className="tb-night-eyebrow">{L(lang, "Buddy-র সঙ্গে পরিচিত হও", "Meet Buddy")}</p>
            <h2>{L(lang, "যেকোনো কিছু জিজ্ঞেস করো। নির্দিষ্ট পৃষ্ঠা নম্বর পাও—", "Ask anything. Get the exact page number—")}<br />{L(lang, "অথবা সৎভাবে “জানি না” শোনো।", "or an honest \"I don't know.\"")}</h2>
            <p className="tb-night-muted tb-night-section-lead">{L(lang, "Buddy সরাসরি তোমার NCTB বই থেকে উত্তর আনে। প্রশ্নটা বইয়ে না থাকলে বানিয়ে না বলে আগেই জানিয়ে দেয়।", "Buddy pulls answers straight from your NCTB textbooks. If a question isn't in the book, Buddy tells you upfront instead of making things up.")}</p>
            <div className="tb-night-glass tb-night-tonight">
              <div>
                <h3>{L(lang, "বই থেকে উত্তর", "Textbook-backed answer")}</h3>
                <div className="tb-night-ask">
                  <div className="tb-night-mascot"><ThinkBuddyMascot state="idle" size={52} lang={lang} /></div>
                  <div>
                    <p className="q">নিউটনের তৃতীয় সূত্রটা সহজ করে বুঝিয়ে দাও।</p>
                    <p className="a">তুমি দেয়ালে ধাক্কা দিলে দেয়ালও তোমাকে সমান জোরে উল্টো দিকে ধাক্কা দেয়। প্রতিটি ক্রিয়ার সমান ও বিপরীত প্রতিক্রিয়া থাকে।<br /><span className="cite">পদার্থবিজ্ঞান · অধ্যায় ৩ · পৃষ্ঠা ৮৫</span></p>
                  </div>
                </div>
              </div>
              <div>
                <h3>{L(lang, "বইয়ের বাইরের প্রশ্ন", "Outside the textbook")}</h3>
                <div className="tb-night-ask">
                  <div>
                    <p className="q">{L(lang, "সিলেবাসের বাইরের একটি প্রশ্ন", "A question outside the syllabus")}</p>
                    <p className="a">{L(lang, "Buddy পরিষ্কারভাবে বলে দেয় এটা সাধারণ জ্ঞান—বানানো পৃষ্ঠা নম্বর নেই, ভুয়া বইয়ের উদ্ধৃতি নেই।", "Buddy clearly flags it as general knowledge—no made-up page numbers, no fake textbook citations.")}<br /><span className="cite">{L(lang, "কোনো হ্যালুসিনেশন নয়।", "Zero hallucinations.")}</span></p>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 6 · Coverage */}
          <section className="tb-night-section" id="coverage">
            <p className="tb-night-eyebrow">{L(lang, "পূর্ণ কভারেজ", "Full Coverage")}</p>
            <h2>{L(lang, "প্রতিটি ক্লাস। এক অ্যাকাউন্ট।", "Every class. One account.")}</h2>
            <div className="tb-khan-table-wrap">
              <table className="tb-khan-table">
                <thead>
                  <tr><th scope="col">{L(lang, "স্তর", "Level")}</th><th scope="col">{L(lang, "ভিতরে যা আছে", "What’s Inside")}</th></tr>
                </thead>
                <tbody>
                  {coverage.map(([level, inside]) => (
                    <tr key={level}><th scope="row">{level}</th><td>{inside}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="tb-night-muted">{L(lang, "সেটআপে ক্লাস ও বিভাগ বেছে নিলেই নির্দিষ্ট বিষয়ের তালিকা খুলে যায়।", "Exact subject lists unlock as soon as you pick your class and group during setup.")}</p>
          </section>


          {/* 6b · Pricing */}
          <section className="tb-night-section" id="pricing">
            <p className="tb-night-eyebrow">{L(lang, "সাবস্ক্রিপশন", "Subscription")}</p>
            <h2>{L(lang, "তিনটি প্ল্যান। প্রতিটি আগেরটির তিন গুণ।", "Three plans. Each one triple the last.")}</h2>
            <p className="tb-night-muted tb-night-section-lead">{L(lang, "Basic দিয়ে শুরু করো, দরকার হলে Pro বা Plus-এ ওঠো। ডেমো ও ফ্রি অ্যাকাউন্ট এখনই খোলা আছে; পেইড সাবস্ক্রিপশন এখনো চালু হয়নি—শীঘ্রই আসছে।", "Start with Basic, step up to Pro or Plus when you need more. The demo and free account are open now; paid subscription is not available yet—coming soon.")}</p>
            <div className="tb-khan-tiers">
              {tiers.map((t) => (
                <article key={t.name} className={t.featured ? "tb-khan-tier featured" : "tb-khan-tier"}>
                  {t.featured && <span className="tb-khan-tier-badge">{L(lang, "সবচেয়ে জনপ্রিয়", "Most popular")}</span>}
                  <h3>{t.name}</h3>
                  <p className="tb-khan-price">{t.price}<span>{L(lang, " / মাস", " / month")}</span></p>
                  <p className="tb-night-muted">{t.tag}</p>
                  <ul className="tb-night-check">
                    {t.points.map((pt) => (
                      <li key={pt}><span className="what">✓ {pt}</span></li>
                    ))}
                  </ul>
                  <a className={t.featured ? "tb-night-btn tb-night-btn-primary" : "tb-night-btn tb-night-btn-ghost"} href="/login?mode=register">{L(lang, "বিনামূল্যে শুরু করো", "Start for free")}</a>
                </article>
              ))}
            </div>
          </section>

          {/* 7 · FAQ */}
          <section className="tb-night-section" id="faq">
            <p className="tb-night-eyebrow">FAQ</p>
            <h2>{L(lang, "অভিভাবকদের জন্য সংক্ষিপ্ত উত্তর।", "Quick answers for parents.")}</h2>
            <div className="tb-khan-faq">
              {faqs.map(([q, a]) => (
                <details key={q}>
                  <summary>{q}</summary>
                  <p>{a}</p>
                </details>
              ))}
            </div>
          </section>

          {/* 8 · Final CTA */}
          <section className="tb-night-section tb-night-start" id="start">
            <h2>{L(lang, "রাতের খাবারের আগেই আজকের পড়ার পরিকল্পনা ঠিক করো।", "Set tonight’s study plan before dinner.")}</h2>
            <p className="tb-night-muted tb-night-section-lead" style={{ margin: "0 auto" }}>{L(lang, "বিনামূল্যে শুরু করো, অথবা আগে ডেমোটা ঘুরে দেখো।", "Jump in for free, or take the demo for a spin first.")}</p>
            <div className="tb-night-hero-ctas">
              <a className="tb-night-btn tb-night-btn-primary" href="/login?mode=register">{L(lang, "বিনামূল্যে শুরু করো", "Start for free")}</a>
              <button type="button" disabled={isLoading} onClick={demoLogin} className="tb-night-btn tb-night-btn-ghost">
                {isLoading ? "..." : L(lang, "ডেমো দেখো", "Explore demo")}
              </button>
            </div>
          </section>

          <footer className="tb-night-footer">
            <span>{L(lang, "ThinkBuddy · বাংলাদেশের NCTB শিক্ষার্থীদের জন্য তৈরি", "ThinkBuddy · Made for NCTB students in Bangladesh")}</span>
            <span className="tb-khan-footer-links">
              <a href="/privacy">Privacy</a>
              <a href="/terms">Terms</a>
              <a href="/parent">{L(lang, "অভিভাবক", "Parents")}</a>
              <a href="/login">{L(lang, "লগইন", "Login")}</a>
            </span>
          </footer>
        </main>
      </div>
    </div>
  );
};
