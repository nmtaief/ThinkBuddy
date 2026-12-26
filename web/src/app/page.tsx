"use client";

import React, { useState, useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { Navbar } from "@/components/layout/Navbar";
import { Sidebar } from "@/components/layout/Sidebar";
import { BottomNav } from "@/components/layout/BottomNav";
import { TodayView } from "@/components/student/TodayView";
import { PracticeView, PracticeMode } from "@/components/student/PracticeView";
import { AIChatView } from "@/components/student/AIChatView";
import { ProgressView } from "@/components/student/ProgressView";
import RevisionQueueView from "@/components/student/RevisionQueueView";
import PlanTimelineView from "@/components/student/PlanTimelineView";
import { StudentChangeRequestView } from "@/components/student/StudentChangeRequestView";
import { StudySetupEditorView } from "@/components/parent/StudySetupEditorView";
import { ParentSuggestionsView } from "@/components/parent/ParentSuggestionsView";
import { ParentOnboardingView } from "@/components/parent/ParentOnboardingView";
import { NotificationPreferencesView } from "@/components/parent/NotificationPreferencesView";
import { ProfileView } from "@/components/student/ProfileView";
import { SubscriptionView } from "@/components/student/SubscriptionView";
import { ParentView } from "@/components/parent/ParentView";
import { StudentOnboardingWizard } from "@/components/student/StudentOnboardingWizard";
import { FirebaseSignInModal } from "@/components/auth/FirebaseSignInModal";
import { AuthView } from "@/components/auth/AuthView";
import { Logo } from "@/components/Logo";
import { Language, translations } from "@/lib/i18n";
import { apiClient, csrfHeaders } from "@/lib/api-client";
import { storeLoopPayload } from "@/lib/routine-sync";
import { enrichStudyTaskWithCurriculumData } from "@/lib/curriculum-study-engine";
import { SessionUser, ClientConfig, TodayPayload, ChildSummary, StudyTask } from "@/lib/types";
import { applyTheme, initialTheme, readStoredTheme, Theme } from "@/lib/theme";
import { clearUserProgressStorage } from "@/lib/storage-keys";
import { examCountdown as syncedExamCountdown } from "@/lib/exam-target";


/** Local starter plan so Today is never blank (judge/demo first-run). */
function buildFallbackToday(studentId: string, isDemo = false): TodayPayload {
  if (!isDemo) {
    // Real account, no setup/backend tasks yet: honest empty day.
    // (Tour bug: "Do later" left profile blank yet a seeded routine ran.)
    return {
      student_id: studentId,
      date: new Date().toISOString().split("T")[0],
      day_type: "school_day", streak_days: 0,
      tasks_completed_count: 0, tasks_total_count: 0,
      remaining_minutes: 0, exam_countdown: syncedExamCountdown(),
      tasks: [],
    };
  }
  const seed: Array<Pick<StudyTask, "subject" | "title" | "task_type" | "estimated_minutes" | "guidelines">> = [
    {
      subject: "সাধারণ গণিত",
      title: "অধ্যায় ১: বাস্তব সংখ্যা — মূল ধারণা ও অনুশীলনী",
      task_type: "study",
      estimated_minutes: 45,
      guidelines: "মূলদ ও অমূলদ সংখ্যার সংজ্ঞা পড়ো, তারপর অনুশীলনীর অঙ্কগুলো নিজে সমাধান করো।",
    },
    {
      subject: "সাধারণ বিজ্ঞান",
      title: "খাদ্য ও পুষ্টি — সুষম খাদ্যের উপাদান রিভিশন",
      task_type: "revision",
      estimated_minutes: 30,
      guidelines: "ছয়টি খাদ্য উপাদান ও ভিটামিনের অভাবে হওয়া রোগগুলো ঝালাই করো।",
    },
    {
      subject: "বাংলা",
      title: "সাহিত্য পাঠ — গদ্যাংশের মূলভাব লেখা",
      task_type: "study",
      estimated_minutes: 30,
      guidelines: "গদ্যাংশটি দুবার পড়ে মূলভাব নিজের ভাষায় ৫ বাক্যে লেখো।",
    },
    {
      subject: "তথ্য ও যোগাযোগ প্রযুক্তি",
      title: "সংখ্যা পদ্ধতি — বাইনারি রূপান্তর অনুশীলন",
      task_type: "quiz",
      estimated_minutes: 20,
      guidelines: "দশমিক থেকে বাইনারি ও বাইনারি থেকে দশমিকে রূপান্তরের ১০টি অঙ্ক করো।",
    },
  ];
  const tasks = seed.map((t, i) =>
    enrichStudyTaskWithCurriculumData({
      id: `task_fallback_${i}`,
      status: "pending",
      ...t,
    } as StudyTask)
  );
  return {
    student_id: studentId,
    date: new Date().toISOString().split("T")[0],
    day_type: "school_day",
    streak_days: 1,
    tasks_completed_count: 0,
    tasks_total_count: tasks.length,
    remaining_minutes: tasks.reduce((s, t) => s + (t.estimated_minutes || 0), 0),
    exam_countdown: syncedExamCountdown(),
    tasks,
  };
}

/** Maps backend TodayHomePayload (study/quiz/revision/homework lists) to the UI TodayPayload. */
function normalizeTodayPayload(raw: any, studentId: string, isDemo = false): TodayPayload {
  if (!raw || typeof raw !== "object") return buildFallbackToday(studentId, isDemo);

  // Already in UI shape (local schedule / mock).
  if (Array.isArray(raw.tasks)) return raw as TodayPayload;

  const typeLabel: Record<string, string> = {
    study: "নতুন পড়া",
    revision: "রিভিশন",
    quiz: "কুইজ অনুশীলন",
    review_quiz: "কুইজ অনুশীলন",
    homework: "বাড়ির কাজ",
  };
  const toTask = (t: any): StudyTask => {
    const type = String(t?.type || "study");
    const taskType = type === "revision" ? "revision" : type === "quiz" || type === "review_quiz" ? "quiz" : "study";
    const refs = (t?.refs || {}) as Record<string, any>;
    return enrichStudyTaskWithCurriculumData({
      id: String(t?.id || `task_${Math.random()}`),
      subject: String(t?.subject || "সাধারণ পাঠ"),
      title: String(refs.title_bn || refs.chapter_title_bn || refs.title || `${t?.subject || ""} — ${typeLabel[type] || "পড়া"}`),
      task_type: taskType as StudyTask["task_type"],
      estimated_minutes: Number(t?.est_minutes || t?.estimated_minutes || 30),
      status: t?.status === "done" || t?.status === "completed" ? "completed" : "pending",
      guidelines: String(refs.guidelines || ""),
    } as StudyTask);
  };

  const studyT = (raw.study_tasks || []).map(toTask);
  const quizT = (raw.quiz_tasks || []).map(toTask);
  const revT = (raw.revision_tasks || []).map(toTask);
  const hwT = (raw.homework_tasks || []).map(toTask);
  // পড়বো → কুইজ দিব: each study task is followed immediately by its
  // own quiz (same subject), then a revision break, then the next pair.
  const merged: StudyTask[] = [];
  for (const st of studyT) {
    merged.push(st);
    const qi = quizT.findIndex((q: StudyTask) => q.subject === st.subject);
    if (qi >= 0) merged.push(quizT.splice(qi, 1)[0]);
    if (revT.length) merged.push(revT.shift());
  }
  while (quizT.length || revT.length) {
    if (quizT.length) merged.push(quizT.shift());
    if (revT.length) merged.push(revT.shift());
  }
  merged.push(...hwT);

  if (merged.length === 0) return buildFallbackToday(studentId, isDemo);

  const completed = merged.filter((t) => t.status === "completed").length;
  const countdownVals = raw.exam_countdown_days && typeof raw.exam_countdown_days === "object"
    ? Object.values(raw.exam_countdown_days).map((v: any) => Number(v)).filter(Number.isFinite)
    : [];
  const countdownDays = countdownVals.length ? Math.min(...countdownVals) : null;
  return {
    student_id: studentId,
    date: String(raw.date || new Date().toISOString().split("T")[0]),
    day_type: "school_day",
    streak_days: Number(raw.streak || 1),
    tasks_completed_count: completed,
    tasks_total_count: merged.length,
    remaining_minutes: merged.reduce((s, t) => s + (t.estimated_minutes || 0), 0),
    exam_countdown: (() => { const s = syncedExamCountdown();
      if (s.exam_date || countdownDays === null) return s;
      const d = new Date(); d.setDate(d.getDate() + countdownDays);
      return { ...s, days_left: countdownDays, exam_date: d.toISOString().split("T")[0] }; })(),
    tasks: merged,
  };
}

async function withStudyLoopTasks(td:any, sid:string, prefetched?:any){
  try{
    let json=prefetched;
    if(json===undefined){
      const res=await fetch(`/api/proxy/students/${sid}/study-loop`,{credentials:"same-origin"});
      if(!res.ok) return td; json=await res.json();
    }
    if(!json) return td; storeLoopPayload(json); const day=json?.routine?.[0];
    if(!day?.tasks?.length) return td;
    // Stable task id (kind+topic+occurrence), NOT array index: a
    // replan/reorder must not move a completed checkmark onto a
    // different slot or lose the completion count (audit P0-3/P1-2).
    const seenTaskIds=new Map<string,number>();
    const tasks=day.tasks.map((t:any)=>{const base=`loop_${t.kind}_${t.topic_id}`;const n=(seenTaskIds.get(base)||0)+1;seenTaskIds.set(base,n);return enrichStudyTaskWithCurriculumData({id:n>1?`${base}_${n}`:base,subject:t.subject,title:`${t.subject} — ${t.title}`,task_type:t.kind==="revision"?"revision":t.kind==="quiz"?"quiz":t.kind==="homework"?"homework":"study",estimated_minutes:t.minutes,status:t.status==="completed"?"completed":"pending",guidelines:t.reason} as StudyTask);});
    return {...td,tasks,tasks_total_count:tasks.length,tasks_completed_count:json?.today_completion?.sessions_done ?? tasks.filter((t:any)=>t.status==="completed").length,remaining_minutes:tasks.reduce((a:number,t:any)=>a+(t.estimated_minutes||0),0),exam_countdown: syncedExamCountdown().exam_date ? syncedExamCountdown() : td.exam_countdown};
  }catch{return td;}
}
function HomeSkeleton({ lang }: { lang: string }) {
  return (
    <div className="tb-skeleton-home" role="status" aria-label={lang === "bn" ? "লোড হচ্ছে" : "Loading"}>
      <div className="tb-skeleton-box">
        <div className="tb-skeleton-line w40" />
        <div className="tb-skeleton-line tall w80" />
        <div className="tb-skeleton-line w60" />
        <div className="tb-skeleton-circle" />
      </div>
      <div className="tb-skeleton-box"><div className="tb-skeleton-line w40" /><div className="tb-skeleton-line" /></div>
      <div className="tb-skeleton-box">
        <div className="tb-skeleton-line w40" />
        <div className="tb-skeleton-line" /><div className="tb-skeleton-line" /><div className="tb-skeleton-line w80" />
      </div>
    </div>
  );
}

// Setup wizard is not a tab/panel: first-login onboarding + Plan -> Replan.
// Quiz + Written Answer merged into the one Practice panel.
const STUDENT_TABS = ["today", "plan", "revision", "practice",
  "chat", "progress", "profile", "parent", "change-request", "subscription"];
const LEGACY_STUDENT_TABS: Record<string, string> = {
  quiz: "practice", "broad-answer": "practice", onboarding: "plan",
};
const PARENT_TABS = ["children", "dashboard", "study-setup", "suggestions",
  "auto-adjustments", "change-requests", "notifications"];

export default function Home() {
  const [lang, setLang] = useState<Language>(() => (typeof document !== "undefined" && document.documentElement.lang === "en" ? "en" : "bn"));
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [isBooting, setIsBooting] = useState(true);
  const [isFirebaseModalOpen, setFirebaseModalOpen] = useState(false);
  const [config, setConfig] = useState<ClientConfig>({
    min_supported_version: "1.0.0",
    quiz_security_mode: "assessed_app_only",
    features: {
      rag_chat_enabled: true,
      parent_dashboard_enabled: true,
      notifications_enabled: true,
      progress_mastery_enabled: true,
    },
    limits: {
      daily_minutes_min: 15,
      daily_minutes_max: 360,
      max_block_minutes: 90,
    },
    observance_catalog: [
      {
        id: "obs_eid",
        name_bn: "পবিত্র ঈদুল ফিতর",
        name_en: "Eid-ul-Fitr",
        start_date: "2026-03-20",
        end_date: "2026-03-23",
      },
    ],
  });
  const [currentTab, setCurrentTab] = useState<string>("today");
  const [showSetup, setShowSetup] = useState(false);
  const [practiceMode, setPracticeMode] = useState<PracticeMode>("quiz");

  // Single navigation entry: legacy ids and the setup wizard are
  // intercepted here so no sidebar/panel entry for them exists.
  useEffect(() => {
    const onNav = (e: Event) => { const tab = (e as CustomEvent).detail; if (typeof tab === "string") setCurrentTab(tab as any); };
    window.addEventListener("tb_navigate_tab", onNav);
    return () => window.removeEventListener("tb_navigate_tab", onNav);
  }, []);
  const handleSelectTab = (tab: string) => {
    if (tab === "onboarding") { setShowSetup(true); return; }
    if (tab === "quiz") { setPracticeMode("quiz"); setCurrentTab("practice"); return; }
    if (tab === "broad-answer") { setPracticeMode("written"); setCurrentTab("practice"); return; }
    setCurrentTab(tab);
  };

  // #27 Refresh/Back keep your place: the tab lives in ?tab= (read on
  // boot below). First sync replaces (no extra history entry), later
  // tab changes push, and Back/Forward (popstate) restores the tab.
  const tabUrlReadyRef = useRef(false);
  useEffect(() => {
    if (isBooting || !user) return;
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get("tab") === currentTab) { tabUrlReadyRef.current = true; return; }
      url.searchParams.set("tab", currentTab);
      if (tabUrlReadyRef.current) window.history.pushState(null, "", url);
      else { window.history.replaceState(null, "", url); tabUrlReadyRef.current = true; }
    } catch {}
  }, [currentTab, isBooting, user]);
  useEffect(() => {
    const onPop = () => {
      const tabParam = new URLSearchParams(window.location.search).get("tab");
      if (!tabParam) return;
      const mapped = LEGACY_STUDENT_TABS[tabParam] || tabParam;
      if (STUDENT_TABS.includes(mapped) || PARENT_TABS.includes(mapped)) {
        if (tabParam === "broad-answer") setPracticeMode("written");
        if (tabParam === "quiz") setPracticeMode("quiz");
        setCurrentTab(mapped);
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Mock domain data
  const [todayData, setTodayData] = useState<TodayPayload | null>(null);
  const [childrenList, setChildrenList] = useState<ChildSummary[]>([]);
  const [activeChildId, setActiveChildId] = useState<string>("");

  // Load config & auth on startup
  useEffect(() => {
    async function init() {
      // Config and auth are independent: a slow/failed config fetch (backend
      // cold start) must not skip the auth check and dump a logged-in user
      // back on the login screen after a reload.
      // #28: config and auth are independent; fetching them in
      // sequence added a full backend round trip to every boot.
      const [cfg, authResult] = await Promise.all([
        apiClient.getConfig().catch(() => null),
        apiClient.getAuthStatus().catch(() => ({ authenticated: false })),
      ]);
      if (cfg) setConfig(cfg);
      const authStatus: { authenticated: boolean; user?: SessionUser } = authResult;

      if (authStatus.authenticated && authStatus.user) {
        setUser(authStatus.user);
        setCurrentTab(authStatus.user.role === "parent" ? "dashboard" : "today");
      } else {
        // No auto-login / mock-user fallback here. The old fallback silently
        // replaced a real email/demo session with a fake student whenever the
        // auth check failed, and made the login page (incl. the judges' demo
        // button) unreachable on first load. Unauthenticated = AuthView,
        // where demo login is an explicit button.
        setUser(null);
      }

      const tabParam = new URLSearchParams(window.location.search).get("tab");
      if (tabParam && authStatus.authenticated && authStatus.user) {
        const valid = authStatus.user.role === "parent" ? PARENT_TABS : STUDENT_TABS;
        const mapped = LEGACY_STUDENT_TABS[tabParam] || tabParam;
        if (tabParam === "broad-answer") setPracticeMode("written");
        // Invalid ?tab= must fall back, never render a blank page.
        setCurrentTab(valid.includes(mapped) ? mapped
          : authStatus.user.role === "parent" ? "dashboard" : "today");
      }
    }
    init().finally(() => {
      setIsBooting(false);
      // Boot succeeded: re-arm the error boundary's one-shot DOM recovery.
      try { sessionStorage.removeItem("tb_dom_recover"); } catch {}
    });
  }, []);


  // Tab/login/logout must start at the top: the landing scroll position
  // used to carry into Today/Profile, hiding the header/greeting.
  useEffect(() => {
    try { window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior }); } catch { window.scrollTo(0, 0); }
  }, [currentTab, user?.id, showSetup]);

  // Ask AI (DeepSeek) buttons in quiz review hand off to Buddy chat
  // via this event (prefill itself rides localStorage, see quiz-help).
  useEffect(() => {
    const onNavigate = (e: Event) => {
      const tab = (e as CustomEvent).detail;
      if (typeof tab === "string" && tab
          && (STUDENT_TABS.includes(tab) || PARENT_TABS.includes(tab)
              || tab in LEGACY_STUDENT_TABS)) {
        handleSelectTab(tab);
      }
    };
    window.addEventListener("tb_navigate_tab", onNavigate);
    return () => window.removeEventListener("tb_navigate_tab", onNavigate);
  }, []);

  useEffect(() => {
    const syncExam = () => {
      // Class sync (user bug 2026-12-25): setup saved Class 9-10 but
      // the session user still carried the register-time class, so
      // Buddy/Revision/Practice kept answering Class 8. The wizard
      // mirrors the saved class to tb_class_level; adopt it live.
      try {
        const savedClass = parseInt(localStorage.getItem("tb_class_level") || "", 10);
        if (savedClass >= 6 && savedClass <= 13) {
          setUser((u) => (u && u.role === "student" && !u.is_demo && u.class_level !== savedClass
            ? { ...u, class_level: savedClass, onboarding_completed: true }
            : u));
        }
      } catch {}
      setTodayData((td:any)=> td ? {...td, exam_countdown: syncedExamCountdown().exam_date ? syncedExamCountdown() : td.exam_countdown} : td);
      if (user?.role === "student") {
        const sid = user.student_id || user.id;
        setTodayData((td:any)=>{ if (td) withStudyLoopTasks(td, sid).then(setTodayData); return td; });
      }
    };
    window.addEventListener("tb_study_loop_updated", syncExam);
    return () => window.removeEventListener("tb_study_loop_updated", syncExam);
  }, [user]);
  // First login: a new student (no routine setup yet) gets the setup
  // wizard immediately, panel by panel. Demo and students who already
  // have a routine never see it forced; "Do later" is remembered.
  useEffect(() => {
    if (!user || user.role !== "student" || user.is_demo) return;
    const sid = user.student_id || user.id;
    try {
      if (localStorage.getItem(`tb_setup_seen_${sid}`) === "1") return;
      if (localStorage.getItem("tb_student_onboarding_done") === "true"
          && user.onboarding_completed) return;
    } catch {}
    let cancelled = false;
    fetch(`/api/proxy/students/${sid}/study-loop`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (cancelled) return;
        const hasSetup = Boolean(json?.setup?.exam_date)
          || (Array.isArray(json?.topics) && json.topics.length > 0);
        if (!hasSetup && !user.onboarding_completed) setShowSetup(true);
      })
      .catch(() => {
        if (!cancelled && user.onboarding_completed === false) setShowSetup(true);
      });
    return () => { cancelled = true; };
  }, [user]);

  // Load tab data
  useEffect(() => {
    if (!user) return;
    async function loadData() {
      if (user?.role === "student") {
        const sid = user.student_id || user.id;
        let td: TodayPayload | null = null;
        // #28: Today (2.7-3.8s live) and study-loop (2.6s) used to
        // run back-to-back; start both together.
        const loopPromise = fetch(`/api/proxy/students/${sid}/study-loop`, { credentials: "same-origin" })
          .then((r) => (r.ok ? r.json() : null)).catch(() => null);
        try {
          const rawToday = await apiClient.getToday(sid);
          td = normalizeTodayPayload(rawToday, sid, !!user.is_demo);
        } catch {
          td = buildFallbackToday(sid, !!user.is_demo);
        }

        // Check if student has activated a custom day-by-day plan in localStorage
        try {
          const rawSched = typeof window !== "undefined" ? localStorage.getItem("tb_active_schedule") : null;
          if (rawSched) {
            const sched = JSON.parse(rawSched);
            const dayMap = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
            const todayId = dayMap[new Date().getDay()];
            const todayPlan = sched.find((d: any) => d.day_id === todayId) || sched[0];
            if (todayPlan) {
              const customTasks: any[] = [];
              if (todayPlan.is_weekend && todayPlan.special_revision_block_minutes) {
                customTasks.push(
                  enrichStudyTaskWithCurriculumData({
                    id: "task_mega_rev",
                    subject: "মেগা স্পেসড রিভিশন",
                    title: "সাপ্তাহিক লাইটনার বক্স রিভিশন ও প্র্যাকটিস টেস্ট",
                    task_type: "revision",
                    estimated_minutes: todayPlan.special_revision_block_minutes,
                    status: "pending",
                    guidelines: "সারা সপ্তাহের সব অধ্যায়ের রিভিশন ও কুইজ সম্পন্ন করো।",
                  })
                );
              }
              (todayPlan.items || []).forEach((it: any, idx: number) => {
                // Never one giant subject block on the path: split each
                // subject into study / revision / quiz nodes (50/30/20
                // minutes from the schedule item) so the cycle stays a
                // cycle even for a one-subject day.
                const total = Number(it.total_minutes) || 0;
                const studyM = Number(it.study_minutes) || Math.round(total * 0.5);
                const revM = Number(it.revision_minutes) || Math.round(total * 0.3);
                const quizM = Number(it.quiz_minutes) || Math.max(0, total - studyM - revM);
                const parts: Array<["study" | "revision" | "quiz", string, number]> = [
                  ["study", "নতুন পড়া", studyM],
                  ["quiz", "কুইজ অনুশীলন", quizM],
                  ["revision", "স্পেসড রিভিশন", revM],
                ];
                for (const [kind, label, mins] of parts) {
                  if (mins <= 0) continue;
                  customTasks.push(
                    enrichStudyTaskWithCurriculumData({
                      id: `task_${it.subject_slug}_${idx}_${kind}`,
                      subject: it.subject_name_bn,
                      title: `${it.subject_name_bn} - ${label}`,
                      task_type: kind,
                      estimated_minutes: mins,
                      status: "pending",
                      guidelines: ` পড়া: ${studyM} মি • রিভিশন: ${revM} মি • কুইজ: ${quizM} মি`,
                    })
                  );
                }
              });
              const savedStreak = typeof window !== "undefined" ? localStorage.getItem("tb_streak_days") : null;
              const currentStreak = savedStreak !== null ? parseInt(savedStreak, 10) || 0 : 0;
              td = {
                student_id: user.student_id || user.id,
                date: new Date().toISOString().split("T")[0],
                day_type: todayPlan.is_weekend ? "holiday" : "school_day",
                streak_days: currentStreak,
                tasks_completed_count: 0,
                tasks_total_count: customTasks.length,
                remaining_minutes: customTasks.reduce((acc, t) => acc + (t.estimated_minutes || 0), 0),
                exam_countdown: td?.exam_countdown?.exam_date ? td.exam_countdown : syncedExamCountdown(),
                tasks: customTasks,
              };
            }
          }
        } catch {}

        if (td) setTodayData(await withStudyLoopTasks(td, sid, await loopPromise));
      } else if (user?.role === "parent") {
        try {
          const kids = await apiClient.getChildren();
          setChildrenList(kids);
          // Reload must select a real linked child, never a stale id.
          if (kids.length > 0
              && !kids.some((k: any) => k.student_id === activeChildId)) {
            setActiveChildId(kids[0].student_id);
          }
          if (kids.length === 0) setActiveChildId("");
        } catch {
          setChildrenList([]);
          setActiveChildId("");
        }
      }
    }
    loadData();
  }, [user, activeChildId]);

    // Restore user preferences
  useEffect(() => {
    try {
      const restoredTheme = readStoredTheme(); // light default
      setTheme(restoredTheme);
      applyTheme(restoredTheme);

      const savedLang = localStorage.getItem("tb_lang") as Language | null;
      if (savedLang) {
        setLang(savedLang);
        document.documentElement.lang = savedLang;
      }
    } catch {}
  }, []);

  const toggleLang = () => {
    setLang((prev) => {
      const next = prev === "bn" ? "en" : "bn";
      if (typeof document !== "undefined") {
        document.documentElement.lang = next;
      }
      try {
        localStorage.setItem("tb_lang", next);
      } catch {}
      return next;
    });
  };

  // Dark-mode circular wipe from the toggle button (View Transitions
  // API); falls back to a gentle crossfade, and to an instant switch
  // under prefers-reduced-motion.
  const toggleTheme = (event?: { clientX?: number; clientY?: number }) => {
    const next = theme === "light" ? "dark" : "light";
    const apply = () => {
      setTheme(next);
      applyTheme(next, { persist: true, updateMeta: true });
    };
    if (typeof document === "undefined") {
      apply();
      return;
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const startViewTransition = (document as any).startViewTransition?.bind(document);
    if (!reduced && typeof startViewTransition === "function") {
      const x = event?.clientX || window.innerWidth - 48;
      const y = event?.clientY || 32;
      const r = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y),
      );
      const root = document.documentElement;
      root.style.setProperty("--tb-wipe-x", `${x}px`);
      root.style.setProperty("--tb-wipe-y", `${y}px`);
      root.style.setProperty("--tb-wipe-r", `${r}px`);
      root.classList.add("tb-theme-wipe");
      const transition = startViewTransition(() => flushSync(apply));
      const cleanup = () => root.classList.remove("tb-theme-wipe");
      transition?.finished?.then(cleanup).catch(cleanup);
    } else if (!reduced) {
      document.documentElement.classList.add("tb-theme-fading");
      requestAnimationFrame(() => requestAnimationFrame(apply));
      window.setTimeout(
        () => document.documentElement.classList.remove("tb-theme-fading"),
        400,
      );
    } else {
      apply();
    }
  };

  const handleLogin = async (role: "student" | "parent", displayName: string) => {
    const res = await apiClient.login(role, displayName);
    setUser(res.user);
    if (role === "parent") {
      const kids = await apiClient.getChildren();
      setChildrenList(kids);
      if (kids.length > 0) {
        setActiveChildId(kids[0].student_id);
      }
      setCurrentTab("dashboard");
    } else {
      const sid = res.user.student_id || res.user.id;
      try {
        const rawToday = await apiClient.getToday(sid);
        setTodayData(normalizeTodayPayload(rawToday, sid, !!res.user.is_demo));
      } catch {
        setTodayData(buildFallbackToday(sid, !!res.user.is_demo));
      }
      setCurrentTab("today");
    }
  };

  const handleLogout = async () => {
    try {
      await apiClient.logout();
    } catch {
      // Even if the server call fails, clear the local UI state; the session
      // cookie (if it survived) is the only thing a reload could restore.
    } finally {
      // Next student/demo on this browser must not inherit subjects/scores.
      clearUserProgressStorage();
      setUser(null);
      setTodayData(null);
      setChildrenList([]);
      setActiveChildId("");
      setCurrentTab("today");
    }
  };

  const handleToggleTask = async (taskId: string, newStatus: "completed" | "pending") => {
    // Routine tasks from topic scores: completing one records "studied",
    // which advances the 7/16/30/45 revision ladder and rebuilds the routine.
    if (taskId.startsWith("loop_") && user) {
      if (newStatus !== "completed") return; // no backend undo; never PATCH synthetic id
      const rest = taskId.slice(5).replace(/_\d+$/, "");
      const kind = ["study","revision","quiz"].find((k) => rest.startsWith(k + "_")) || "study";
      const topicId = kind && rest.startsWith(kind + "_") ? rest.slice(kind.length + 1) : rest;
      if (kind === "quiz") return; // quiz runner/session records the attempt
      try {
        const isRev = kind === "revision";
        const res = await fetch(`/api/proxy/students/${user.student_id || user.id}/study-loop/${isRev ? "attempts" : "studied"}`, {
          method: "POST", credentials: "same-origin",
          headers: { "Content-Type": "application/json", ...(await csrfHeaders()) },
          body: JSON.stringify(isRev
            ? { topic_id: topicId, kind: "revision", attempt_id: `rev-task-${topicId}-${new Date().toISOString().slice(0,10)}`, questions: [{ correct: true }] }
            : { topic_id: topicId, kind, minutes: (todayData?.tasks||[]).find((t:any)=>t.id===taskId)?.estimated_minutes || undefined }),
        });
        if (res.ok) {
          const json = await res.json().catch(() => ({}));
          storeLoopPayload(json);
          window.dispatchEvent(new Event("tb_study_loop_updated"));
          window.dispatchEvent(new Event("tb_performance_updated"));
        }
      } catch {}
      return;
    }
    await apiClient.updateTaskStatus(taskId, newStatus);
  };

  if (isBooting) {
    return <main style={{ minHeight: "100vh", backgroundColor: "var(--color-bg)" }}><HomeSkeleton lang={lang} /></main>;
  }

  // If unauthenticated, show secure login portal (Parent / Student login)
  if (!user) {
    return (
      <>
        <AuthView
          lang={lang}
          theme={theme}
          onToggleLang={toggleLang}
          onToggleTheme={toggleTheme}
          onLogin={handleLogin}
          onGoogleSuccess={(newUser) => {
            setUser(newUser);
            if (newUser.role === "parent") {
              setCurrentTab("dashboard");
            } else {
              setCurrentTab("today");
            }
          }}
          onOpenFirebaseModal={() => setFirebaseModalOpen(true)}
        />
        <FirebaseSignInModal
          isOpen={isFirebaseModalOpen}
          onClose={() => setFirebaseModalOpen(false)}
          onSuccess={(newUser) => {
            setUser(newUser);
            if (newUser.role === "parent") {
              setCurrentTab("dashboard");
            } else {
              setCurrentTab("today");
            }
          }}
          lang={lang}
        />
      </>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", minHeight: "100vh" }}>
      <Navbar
        user={user}
        lang={lang}
        onToggleLang={toggleLang}
        theme={theme}
        onToggleTheme={toggleTheme}
        onLogout={handleLogout}
        onOpenProfile={() => setCurrentTab("profile")}
      />

      {user.is_demo && (
        <div
          role="status"
          style={{
            backgroundColor: "var(--tb-wash)",
            color: "var(--tb-ink)",
            borderBottom: "1px solid var(--tb-line)",
            textAlign: "center",
            fontSize: "var(--text-xs)",
            fontWeight: 500,
            padding: "var(--space-2) var(--space-4)",
          }}
        >
          {lang === "bn"
            ? " ডেমো মোড — বিচারকদের জন্য তৈরি নমুনা অ্যাকাউন্ট। আপনার পরিবর্তন সংরক্ষিত হবে না।"
            : " Demo mode — sample judge account. Your changes will not be saved."}
        </div>
      )}


      <div className="app-container">
        {user && (
          <Sidebar
            role={user.role}
            currentTab={currentTab}
            onSelectTab={handleSelectTab}
            lang={lang}
          />
        )}

        <main className="content-area">
          <h1 style={{ position: "absolute", width: 1, height: 1, padding: 0, margin: -1, overflow: "hidden", clip: "rect(0, 0, 0, 0)", border: 0 }}>
            ThinkBuddy Smart Learning Platform
          </h1>
          {user?.role === "student" && !STUDENT_TABS.includes(currentTab) && todayData && (
            <TodayView
              studentId={user.student_id || user.id}
              todayData={todayData}
              lang={lang}
              studentName={user.name}
              onToggleTask={handleToggleTask}
              onNavigateTab={handleSelectTab}
            />
          )}
          {user?.role === "parent" && !PARENT_TABS.includes(currentTab) && (
            <div className="card" style={{ textAlign: "center", padding: "var(--space-8)" }}>
              <button onClick={() => setCurrentTab("dashboard")} className="btn-primary touch-target">
                {lang === "bn" ? "ড্যাশবোর্ডে যাও" : "Go to dashboard"}
              </button>
            </div>
          )}
          {/* STUDENT VIEWS */}
          {user?.role === "student" && (
            <>
              {showSetup && (
                <div className="tb-setup-overlay" role="dialog" aria-modal="true"
                  aria-label={lang === "bn" ? "পড়ার রুটিন সেটআপ" : "Study routine setup"}>
                  <div className="tb-setup-shell">
                    <div className="tb-setup-bar">
                      <span>{lang === "bn" ? "তোমার রুটিন বানাও" : "Build your routine"}</span>
                      <div className="tb-setup-tools">
                      <div className="tb-lang-toggle" role="group" aria-label="Language / ভাষা">
                        <button type="button" className={lang === "bn" ? "is-on" : ""} aria-pressed={lang === "bn"}
                          onClick={() => { setLang("bn"); document.documentElement.lang = "bn"; try { localStorage.setItem("tb_lang", "bn"); } catch {} }}>বাংলা</button>
                        <button type="button" className={lang === "en" ? "is-on" : ""} aria-pressed={lang === "en"}
                          onClick={() => { setLang("en"); document.documentElement.lang = "en"; try { localStorage.setItem("tb_lang", "en"); } catch {} }}>English</button>
                      </div>
                      <button type="button" className="tb-setup-later touch-target"
                        onClick={() => {
                          try { localStorage.setItem(`tb_setup_seen_${user.student_id || user.id}`, "1"); } catch {}
                          setShowSetup(false);
                        }}>
                        {lang === "bn" ? "পরে করবো" : "Do later"}
                      </button>
                      </div>
                    </div>
                    <StudentOnboardingWizard
                      lang={lang}
                      studentId={user.student_id || user.id}
                      initialClass={user.class_level}
                      initialGroup={(user as any).group}
                      initialMedium={user.medium}
                      onComplete={() => {
                        try {
                          localStorage.setItem(`tb_setup_seen_${user.student_id || user.id}`, "1");
                          localStorage.setItem("tb_student_onboarding_done", "true");
                          const savedClass = parseInt(localStorage.getItem("tb_class_level") || "", 10);
                          if (savedClass >= 6 && savedClass <= 13) {
                            setUser((u) => (u ? { ...u, class_level: savedClass, onboarding_completed: true } : u));
                          }
                        } catch {}
                        setShowSetup(false);
                        setCurrentTab("today");
                        window.dispatchEvent(new Event("tb_study_loop_updated"));
                      }}
                    />
                  </div>
                </div>
              )}
              {currentTab === "today" && !todayData && <HomeSkeleton lang={lang} />}
              {currentTab === "today" && todayData && (
                <TodayView
                  studentId={user.student_id || user.id}
                  todayData={todayData}
                  lang={lang}
                            studentName={user.name}
                  onToggleTask={handleToggleTask}
                  onNavigateTab={handleSelectTab}
                />
              )}
              {currentTab === "plan" && (
                <PlanTimelineView
                  todayData={todayData}
                  lang={lang}
                  onNavigateTab={handleSelectTab}
                />
              )}
              {currentTab === "practice" && (
                <PracticeView key={practiceMode} lang={lang} config={config}
                  studentId={user.student_id || user.id} classLevel={user.class_level} initialMode={practiceMode} />
              )}
              {currentTab === "chat" && (user.is_demo ? (
                <section className="app-card" style={{ maxWidth: 560, margin: "48px auto", padding: 32, textAlign: "center" }}>
                  <h2 style={{ margin: "0 0 10px" }}>
                    {lang === "bn" ? "বাডি ব্যবহার করতে লগইন করো" : "Login to use Buddy"}
                  </h2>
                  <p style={{ margin: "0 0 20px", color: "var(--color-text-muted, #5b6b5f)", lineHeight: 1.6 }}>
                    {lang === "bn"
                      ? "ডেমো মোডে রুটিন, প্র্যাকটিস, রিভিশন আর নোট দেখা যাবে। AI Buddy ব্যবহার করতে নিজের অ্যাকাউন্টে লগইন বা সাইন আপ করো।"
                      : "Demo mode can explore routine, practice, revision and notes. Log in or sign up with your own account to use AI Buddy."}
                  </p>
                  <button type="button" className="btn-primary touch-target" onClick={handleLogout}>
                    {lang === "bn" ? "লগইন / সাইন আপ" : "Login / Sign up"}
                  </button>
                </section>
              ) : (
                <AIChatView lang={lang} initialClass={user.class_level} isDemo={false} />
              ))}
              {currentTab === "progress" && <ProgressView lang={lang} studentId={user.student_id || user.id} onNavigateToRevision={() => setCurrentTab("revision")} />}
              {currentTab === "revision" && (
                <RevisionQueueView
                  lang={lang}
                  classLevel={user.class_level}
                  studentId={user.student_id || user.id}
                  onNavigateToToday={() => setCurrentTab("today")}
                />
              )}
              {currentTab === "profile" && (
                <ProfileView lang={lang} user={user} theme={theme}
                  onToggleLang={toggleLang} onToggleTheme={() => toggleTheme()}
                  onNavigateTab={handleSelectTab} onLogout={handleLogout} />
              )}
              {currentTab === "subscription" && <SubscriptionView lang={lang} />}
              {currentTab === "change-request" && (
                <StudentChangeRequestView
                  studentId={user.student_id || user.id}
                  lang={lang}
                />
              )}
            </>
          )}

          {/* PARENT VIEWS */}
          {user?.role === "parent" && (
            <>
              {currentTab === "children" && <ParentOnboardingView lang={lang} />}
              {currentTab === "dashboard" && (
                childrenList.length > 0 ? (
                  <>
                    {childrenList.length > 1 && (
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
                        {childrenList.map((c: any) => (
                          <button key={c.student_id} onClick={() => setActiveChildId(c.student_id)}
                            className={c.student_id === activeChildId ? "btn-primary touch-target" : "btn-secondary touch-target"}>
                            {c.name}
                          </button>
                        ))}
                      </div>
                    )}
                    <ParentView lang={lang} studentId={activeChildId}
                      studentName={childrenList.find((c: any) => c.student_id === activeChildId)?.name} />
                  </>
                ) : (
                  <div className="card" style={{ textAlign: "center", padding: "var(--space-8)" }}>
                    <p style={{ color: "var(--color-text-muted)", marginBottom: "var(--space-4)" }}>
                      {lang === "bn" ? "কোনো শিক্ষার্থীর প্রোফাইল যুক্ত করা নেই।" : "No student linked to this parent account yet."}
                    </p>
                    <button
                      onClick={() => setCurrentTab("children")}
                      className="btn-primary touch-target"
                    >
                      {lang === "bn" ? "শিক্ষার্থী যুক্ত করুন" : "Link Student Profile"}
                    </button>
                  </div>
                )
              )}
              {currentTab === "study-setup" && config && (
                <StudySetupEditorView
                  studentId={activeChildId}
                  config={config}
                  lang={lang}
                />
              )}
              {(currentTab === "suggestions" ||
                currentTab === "auto-adjustments" ||
                currentTab === "change-requests") && (
                <ParentSuggestionsView
                  studentId={activeChildId}
                  lang={lang}
                />
              )}
              {currentTab === "notifications" && (
                <NotificationPreferencesView lang={lang} />
              )}
            </>
          )}
        </main>
      </div>

      {user && (
        <BottomNav
          role={user.role}
          currentTab={currentTab}
          onSelectTab={handleSelectTab}
          lang={lang}
        />
      )}

      <FirebaseSignInModal
        isOpen={isFirebaseModalOpen}
        onClose={() => setFirebaseModalOpen(false)}
        onSuccess={(newUser) => {
          setUser(newUser);
          if (newUser.role === "parent") {
            setCurrentTab("dashboard");
          } else {
            setCurrentTab("today");
          }
        }}
        lang={lang}
      />
    </div>
  );
}

