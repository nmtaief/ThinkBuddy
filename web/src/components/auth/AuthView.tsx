"use client";

import React, { useState } from "react";
import { Language, L } from "@/lib/i18n";
import { Globe } from "lucide-react";
import { Logo } from "@/components/Logo";
import { EmailPasswordAuthForm } from "@/components/auth/EmailPasswordAuthForm";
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

/* B "Night Study" landing, approved by the user 2026-12-25 with real
   screenshots from the live demo account. Real login, register, demo and
   parent routes are wired in place of the demo file's placeholder links. */
export const AuthView: React.FC<AuthViewProps> = ({ lang, onToggleLang, onGoogleSuccess }) => {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [screen, setScreen] = useState(0);
  const goRegister = () => { setAuthMode("register"); document.getElementById("login")?.scrollIntoView({ behavior: "smooth" }); };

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

  const tonight: [string, string][] = [
    [L(lang, "গণিত — মুনাফা", "Math — মুনাফা"), L(lang, "পড়া · ৪৫ মিনিট", "Study · 45 min")],
    [L(lang, "গণিত — মুনাফা", "Math — মুনাফা"), L(lang, "কুইজ · ১২ মিনিট", "Quiz · 12 min")],
    [L(lang, "বিজ্ঞান — খাদ্য ও পুষ্টি", "Science — খাদ্য ও পুষ্টি"), L(lang, "রিভিশন · ১৫ মিনিট", "Revision · 15 min")],
    [L(lang, "ICT — সংখ্যা পদ্ধতি", "ICT — সংখ্যা পদ্ধতি"), L(lang, "পড়া · ১৫ মিনিট", "Study · 15 min")],
  ];

  const screens = [
    {
      tab: L(lang, "আজ", "Today"),
      alt: "Real screenshot: Today study path with Buddy on the first step, Math Munafa study then quiz",
      title: L(lang, "Buddy তোমার পরের ধাপেই দাঁড়িয়ে।", "Buddy stands on your next step."),
      body: L(lang, "পথটাই আজ রাতের রুটিন, পরপর সাজানো। Buddy-তে চাপ দিলেই সেশন শুরু। শেষ হলে সে হেঁটে পরের বৃত্তে যায়। আগে পড়া, তারপর একই অধ্যায়ের কুইজ, যাতে আজই বোঝা যায় কোনটা আটকায়নি।", "The path is tonight's routine, in order. Tap Buddy and the session starts. Finish it and he walks to the next circle. Study first, quiz the same chapter straight after, so you find out today what did not stick."),
    },
    {
      tab: L(lang, "রিভিশন", "Revision"),
      alt: "Real screenshot: Revision Queue and Leitner Boxes with Quick revision card",
      title: L(lang, "পুরনো বিষয় ভুলে যাওয়ার আগেই ফিরে আসে।", "Old topics come back before you forget them."),
      body: L(lang, "ঝটপট রিভিশন কার্ড নির্দিষ্ট ব্যবধানে ফিরে আসে। কোনোটা এখনো দুর্বল বললে সেটা তাড়াতাড়ি ফেরে। জানা বললে কিছুদিন আর বিরক্ত করে না। কার্ডে না হলে একই পাতায় নোট আর টপার পার্টস আছে।", "Quick revision cards return on a spaced schedule. Mark one Still shaky and it comes back sooner. Mark it known and it leaves you alone for a while. Notes and topper parts sit on the same page when a card is not enough."),
    },
    {
      tab: L(lang, "প্র্যাকটিস", "Practice"),
      alt: "Real screenshot: Practice screen with Practice Quiz, CQ and Homework CQ",
      title: L(lang, "অনুশীলনের তিনটি উপায়। ব্যস।", "Three ways to practise. That is all."),
      body: L(lang, "MCQ-র জন্য Practice Quiz, সৃজনশীল প্রশ্নের জন্য CQ ক ও খ, স্কুলের বাড়ির কাজ যাচাইয়ে Homework CQ। বিষয় বেছে নাও, অধ্যায় বেছে নাও, শুরু করো। দশটা মেনু ঘাঁটতে হয় না।", "Practice Quiz for MCQs, CQ ক ও খ for creative questions, Homework CQ when the school homework needs checking. Pick a subject, pick a chapter, start. No ten menus deep."),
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
            <a href="#screens">{L(lang, "অ্যাপের ভিতরে", "Inside the app")}</a>
            <a href="#how">{L(lang, "যেভাবে কাজ করে", "How it works")}</a>
            <a href="/parent">{L(lang, "অভিভাবকদের জন্য", "For parents")}</a>
          </nav>
          <div className="tb-night-ctas">
            <button type="button" onClick={onToggleLang} className="tb-poster-lang">
              <Globe size={15} /><span>{lang === "bn" ? "English" : "বাংলা"}</span>
            </button>
            <button type="button" className="tb-night-btn tb-night-btn-primary" disabled={isLoading} onClick={demoLogin}>{L(lang, "ডেমো দেখো", "Try the demo")}</button>
          </div>
        </header>

        <main id="top">
          <div className="tb-night-hero">
            <p className="tb-night-eyebrow">{L(lang, "ষষ্ঠ শ্রেণি থেকে ভর্তি · বাংলা মাধ্যম · English version", "Class 6 to Admission · Bangla medium · English version")}</p>
            <h1>{L(lang, "আজ রাতে পড়ো।", "Study tonight.")}<br /><em>{L(lang, "পরীক্ষার হলে মনে পড়বে।", "Remember on exam day.")}</em></h1>
            <p className="tb-night-lede">{L(lang, "স্কুল থেকে ফিরে ThinkBuddy খুললেই আজ রাতের তালিকা তৈরি: কোন অধ্যায়, কত মিনিট, আর ঠিক পরেই ছোট একটা কুইজ। পরিকল্পনা করতে হয় না। প্রথম ধাপ থেকে শুরু করলেই হলো।", "Open ThinkBuddy after school and tonight's list is already made: which chapter, how many minutes, and a short quiz right after. No planning. Just start at step one.")}</p>
            <div className="tb-night-hero-ctas">
              <button type="button" className="tb-night-btn tb-night-btn-primary" onClick={goRegister}>{L(lang, "বিনামূল্যে শুরু করো", "Start free")}</button>
              <a className="tb-night-btn tb-night-btn-ghost" href="#screens">{L(lang, "আসল অ্যাপটা দেখো ↓", "See the real app ↓")}</a>
            </div>
            <p className="tb-night-fine">{L(lang, "উত্তর আসে তোমার NCTB বই থেকে, পৃষ্ঠা নম্বরসহ। বইয়ে না থাকলে Buddy সেটা বলেই দেয়, অনুমান করে না।", "Answers come from your NCTB book, page number included. If the book does not cover it, Buddy says so instead of guessing.")}</p>
            {error && <p role="alert" className="tb-poster-error">{error}</p>}

            <div className="tb-night-glass tb-night-tonight">
              <div>
                <h3>{L(lang, "আজ রাতে, পরপর", "Tonight, in order")}</h3>
                <p className="tb-night-muted">{L(lang, "ডেমো অ্যাকাউন্টের একটা আসল সন্ধ্যা। পড়ো, তারপর তাজা থাকতেই একই অধ্যায়ের কুইজ দাও।", "A real evening from the demo account. Study, then quiz the same chapter while it is still fresh.")}</p>
                <ul className="tb-night-check">
                  {tonight.map(([what, when], i) => (
                    <li key={i}><span className="what">{what}</span><span className="when">{when}</span></li>
                  ))}
                </ul>
              </div>
              <div>
                <h3>{L(lang, "Buddy-কে জিজ্ঞেস করো, বই থেকে উত্তর পাও", "Ask Buddy, get the book")}</h3>
                <div className="tb-night-ask">
                  <div className="tb-night-mascot"><ThinkBuddyMascot state="idle" size={52} lang={lang} /></div>
                  <div>
                    <p className="q">নিউটনের তৃতীয় সূত্রটা সহজ করে বুঝিয়ে দাও।</p>
                    <p className="a">তুমি দেয়ালে ধাক্কা দিলে দেয়ালও তোমাকে সমান জোরে উল্টো দিকে ধাক্কা দেয়। প্রতিটি ক্রিয়ার সমান ও বিপরীত প্রতিক্রিয়া থাকে।<br /><span className="cite">পদার্থবিজ্ঞান · অধ্যায় ৩ · পৃষ্ঠা ৮৫</span></p>
                  </div>
                </div>
                <p className="tb-night-muted">{L(lang, "লিখে বা বলে, দুভাবেই প্রশ্ন করা যায়। Buddy বাংলা আর ইংরেজি, মেশানো প্রশ্নও বোঝে।", "Type it or say it. Buddy takes questions in Bangla and English, mixed together too.")}</p>
              </div>
            </div>

            <div className="tb-night-stats">
              <div className="tb-night-stat"><b>71</b><span>{L(lang, "NCTB বই ভিতরে আছে", "NCTB books inside")}</span></div>
              <div className="tb-night-stat"><b>14,283</b><span>{L(lang, "অনুশীলনীর প্রশ্ন", "practice questions")}</span></div>
              <div className="tb-night-stat"><b>6 → Admission</b><span>{L(lang, "এক অ্যাকাউন্টেই পুরো পথ", "one account, all the way")}</span></div>
              <div className="tb-night-stat"><b>ক ও খ</b><span>{L(lang, "সৃজনশীল প্রশ্নও আছে", "creative questions included")}</span></div>
            </div>
          </div>

          <section className="tb-night-section" id="screens">
            <p className="tb-night-eyebrow">{L(lang, "আসল স্ক্রিনশট · ডেমো অ্যাকাউন্ট · ফোন", "Real screenshots · demo account · phone")}</p>
            <h2>{L(lang, "এটাই আসল অ্যাপ।", "This is the actual app.")}<br />{L(lang, "সাজানো কিছু নয়।", "Nothing staged.")}</h2>
            <p className="tb-night-muted tb-night-section-lead">{L(lang, "লাইভ সাইট থেকে ফোনে তোলা। প্রতি সন্ধ্যায় শিক্ষার্থীরা যে তিনটি পর্দা খোলে, সেগুলোই দেখো।", "Captured from the live site on a phone. Tap through the three screens students open every evening.")}</p>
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
          </section>

          <section className="tb-night-section" id="how">
            <h2>{L(lang, "একটা সন্ধ্যা যেভাবে যায়", "How an evening goes")}</h2>
            <div className="tb-night-rows">
              <div className="tb-night-row"><b>{L(lang, "১ · পথ ধরে এগোও", "1 · Follow the path")}</b><p>{L(lang, "তোমার ক্লাস, বিভাগ আর পরীক্ষার তারিখ দিয়ে রুটিন তৈরি হয়। দুর্বল অধ্যায় বেশি সময় পায়। একদিন বাদ গেলে কাজটা ছড়িয়ে দেওয়া হয়, একদিনে চাপিয়ে দেওয়া হয় না।", "Your class, group and exam date build the routine. Weak chapters get more time. Missed a day? The plan spreads the work out instead of piling it on.")}</p></div>
              <div className="tb-night-row"><b>{L(lang, "২ · আটকালে জিজ্ঞেস করো", "2 · Ask when stuck")}</b><p>{L(lang, "Buddy ThinkBuddy-র ভিতরের ৭১টি NCTB বই থেকে উত্তর দেয়, অধ্যায় আর পৃষ্ঠাসহ। সাধারণত ছোট উত্তর, চাইলে বড় করে।", "Buddy answers from the 71 NCTB books inside ThinkBuddy and shows the chapter and page. Short answer by default, longer when you ask.")}</p></div>
              <div className="tb-night-row"><b>{L(lang, "৩ · অভিভাবকরাও দেখতে পারেন", "3 · Parents can look in")}</b><p>{L(lang, "আলাদা অভিভাবক ভিউতে পড়ার দিন, শেষ করা অধ্যায় আর বারবার পিছিয়ে যাওয়া বিষয় দেখা যায়। একই লগইন, আলাদা অ্যাকাউন্ট সামলাতে হয় না।", "A separate parent view shows study days, finished chapters and the topics that keep slipping. Same login, no extra account to manage.")}</p></div>
            </div>
          </section>

          <section className="tb-night-section" id="login">
            <div className="tb-login-grid">
              <div>
                <h2>{L(lang, "পড়া শুরু করো", "Start studying")}</h2>
                <p className="tb-night-muted tb-night-section-lead">{L(lang, "ক্লাস ও বিষয় বেছে নিলেই আজকের পরিকল্পনা দেখতে পাবে।", "Pick your class and subjects to see today's plan.")}</p>
              </div>
              <div className="tb-login-card">
                <h2 style={{ fontSize: 28, lineHeight: 1.2, margin: "0 0 6px", color: "#0e3b2c" }}>{lang === "bn" ? "ThinkBuddy-তে স্বাগতম" : "Welcome to ThinkBuddy"}</h2>
                <p style={{ fontSize: 14.5, color: "#4f635a", marginBottom: 22 }}>
                  {lang === "bn" ? "ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করো। অভিভাবকও একই অ্যাকাউন্টে লগইন করে প্রোফাইল থেকে অভিভাবক ভিউ দেখতে পারবেন" : "Log in with email and password. Parents use the same account, then open Parent view from Profile"}
                </p>
                <EmailPasswordAuthForm
                  key={authMode}
                  initialMode={authMode}
                  lang={lang}
                  role="student"
                  onSuccess={(newUser) => {
                    if (onGoogleSuccess && newUser) onGoogleSuccess(newUser);
                    else window.location.reload();
                  }}
                />
                {process.env.NEXT_PUBLIC_DEMO_MODE === "true" && (
                  <div className="tb-demo-box">
                    <span style={{ display: "block", marginBottom: 10, fontSize: 13, fontWeight: 700, color: "#b34d0d" }}>{lang === "bn" ? "ডেমো লগইন" : "Demo login"}</span>
                    <button type="button" disabled={isLoading} onClick={demoLogin} className="tb-night-btn tb-night-btn-dark" style={{ width: "100%" }}>
                      {isLoading ? "..." : lang === "bn" ? "ডেমো শিক্ষার্থী হিসেবে প্রবেশ" : "Enter as Demo Student"}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </section>

          <footer className="tb-night-footer">
            <span>{L(lang, "ThinkBuddy · বাংলাদেশের NCTB শিক্ষার্থীদের জন্য তৈরি", "ThinkBuddy · Made for NCTB students in Bangladesh")}</span>
            <span>{L(lang, "ডেমো অ্যাকাউন্ট খোলা আছে। Buddy ব্যবহারে লগইন করো।", "Demo account is open. Login to use Buddy.")}</span>
          </footer>
        </main>
      </div>
    </div>
  );
};
