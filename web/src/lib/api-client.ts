import {
  ClientConfig,
  SessionUser,
  StudyTask,
  TodayPayload,
  PlanDay,
  StudySetup,
  AISuggestion,
  AutoAdjustment,
  StudentChangeRequest,
  QuizAttempt,
  QuizReviewItem,
  ChatMessage,
  ChildSummary,
  UploadedStudyNote,
} from "./types";

let currentCsrfToken: string | null = null;

export function setCsrfToken(token: string | null) {
  currentCsrfToken = token;
}

export function getCsrfToken(): string | null {
  return currentCsrfToken;
}

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});

  if (currentCsrfToken && ["POST", "PUT", "PATCH", "DELETE"].includes(options.method || "GET")) {
    headers.set("x-csrf-token", currentCsrfToken);
  }

  // Derive form factor from viewport if in browser
  if (typeof window !== "undefined") {
    const width = window.innerWidth;
    const formFactor = width < 600 ? "phone" : width < 840 ? "tablet" : "desktop";
    headers.set("x-client-form-factor", formFactor);
  }

  const res = await fetch(`/api/proxy/${endpoint}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined") {
      if ("serviceWorker" in navigator && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: "AUTH_401_PURGE" });
      }
      if ("caches" in window) {
        try {
          const keys = await window.caches.keys();
          await Promise.all(keys.map((k) => window.caches.delete(k)));
        } catch {
          // Ignore cache deletion error
        }
      }
    }

    let errorData = { message: "Request failed" };
    try {
      errorData = await res.json();
    } catch {
      // Non-json error
    }
    const err = new Error(errorData.message || `HTTP ${res.status}`);
    (err as unknown as { status: number; data: unknown }).status = res.status;
    (err as unknown as { status: number; data: unknown }).data = errorData;
    throw err;
  }

  return res.json() as Promise<T>;
}

/**
 * Normalize the core TodayHomePayload (study/revision/homework/quiz task
 * buckets, exam_countdown_days map, streak) into the web TodayPayload shape
 * (merged tasks[], exam_countdown object, streak_days). Without this, fresh
 * accounts (no localStorage plan override) crash TodayView on tasks.length.
 */
function normalizeTodayPayload(raw: any, studentId: string): TodayPayload {
  if (!raw || typeof raw !== "object") throw new Error("invalid today payload");
  if (Array.isArray(raw.tasks)) {
    return raw as TodayPayload;
  }
  const mapStatus = (s: string): "pending" | "completed" | "skipped" =>
    s === "done" || s === "completed" ? "completed" : s === "skipped" ? "skipped" : "pending";
  const mapType = (t: string): StudyTask["task_type"] => {
    if (t === "broad") return "broad_question";
    if (t === "review_quiz") return "quiz";
    return (["study", "revision", "homework", "quiz"].includes(t) ? t : "study") as StudyTask["task_type"];
  };
  const mapTask = (t: any): StudyTask => ({
    id: String(t.id),
    subject: t.subject || t.refs?.subject || "",
    title: t.refs?.title || t.refs?.chapter_title || t.refs?.book_title || t.subject || t.type || "Study task",
    task_type: mapType(t.type || "study"),
    estimated_minutes: t.est_minutes ?? t.estimated_minutes ?? 30,
    status: mapStatus(t.status || "todo"),
    guidelines: t.refs?.guidelines,
    book_title: t.refs?.book_title,
    chapter_title: t.refs?.chapter_title,
    printed_page_start: t.refs?.printed_page_start,
    printed_page_end: t.refs?.printed_page_end,
    chapter_part: t.refs?.chapter_part,
    chapter_total_parts: t.refs?.chapter_total_parts,
  });
  const buckets = [
    ...(raw.study_tasks || []),
    ...(raw.revision_tasks || []),
    ...(raw.homework_tasks || []),
    ...(raw.quiz_tasks || []),
  ];
  const tasks = buckets.map(mapTask);
  let examCountdown: TodayPayload["exam_countdown"];
  const countdowns = raw.exam_countdown_days || raw.exam_countdownDays;
  if (countdowns && typeof countdowns === "object") {
    const entries = Object.entries(countdowns).filter(([, v]) => typeof v === "number") as [string, number][];
    if (entries.length > 0) {
      entries.sort((a, b) => a[1] - b[1]);
      const [subject, days] = entries[0];
      const examDate = new Date(Date.now() + days * 86400000).toISOString().split("T")[0];
      examCountdown = { exam_name: subject, days_left: days, exam_date: examDate };
    }
  } else if (raw.exam_countdown) {
    examCountdown = raw.exam_countdown;
  }
  return {
    student_id: raw.student_id || studentId,
    date: raw.date || new Date().toISOString().split("T")[0],
    day_type: raw.day_type || "school_day",
    streak_days: raw.streak_days ?? raw.streak ?? 0,
    tasks_completed_count: tasks.filter((t) => t.status === "completed").length,
    tasks_total_count: tasks.length,
    remaining_minutes: tasks
      .filter((t) => t.status === "pending")
      .reduce((acc, t) => acc + (t.estimated_minutes || 0), 0),
    exam_countdown: examCountdown,
    tasks,
  };
}

export const apiClient = {
  // Config
  async getConfig(): Promise<ClientConfig> {
    const defaultLimits = {
      daily_minutes_min: 15,
      daily_minutes_max: 360,
      max_block_minutes: 90,
    };
    const defaultObservances = [
      {
        id: "obs_eid",
        name_bn: "পবিত্র ঈদুল ফিতর",
        name_en: "Eid-ul-Fitr",
        start_date: "2026-03-20",
        end_date: "2026-03-23",
      },
      {
        id: "obs_puja",
        name_bn: "শারদীয় দুর্গোৎসব",
        name_en: "Durga Puja",
        start_date: "2026-10-18",
        end_date: "2026-10-22",
      },
    ];

    try {
      const data = await request<Partial<ClientConfig>>("client/config");
      return {
        min_supported_version: data.min_supported_version || "1.0.0",
        quiz_security_mode: data.quiz_security_mode || "assessed_app_only",
        features: {
          rag_chat_enabled: true,
          parent_dashboard_enabled: true,
          notifications_enabled: true,
          progress_mastery_enabled: true,
          ...(data.features || {}),
        },
        limits: data.limits || defaultLimits,
        observance_catalog: data.observance_catalog || defaultObservances,
        assessed_quiz_banner: data.assessed_quiz_banner || {
          title_bn: "ThinkBuddy মোবাইল অ্যাপ শীঘ্রই আসছে",
          title_en: "ThinkBuddy Mobile App Coming Soon",
          body_bn: "ThinkBuddy অ্যান্ড্রয়েড অ্যাপ শীঘ্রই আসছে। অ্যাপ প্রকাশ না হওয়া পর্যন্ত মূল্যায়ন কুইজ সাময়িকভাবে স্থগিত।",
          body_en: "The ThinkBuddy Android app is coming soon. Assessed quizzes are temporarily unavailable until the Android app ships.",
        },
      };
    } catch {
      // Default offline / test config
      return {
        min_supported_version: "1.0.0",
        quiz_security_mode: "assessed_app_only",
        features: {
          rag_chat_enabled: true,
          parent_dashboard_enabled: true,
          notifications_enabled: true,
          progress_mastery_enabled: true,
        },
        limits: defaultLimits,
        observance_catalog: defaultObservances,
        assessed_quiz_banner: {
          title_bn: "ThinkBuddy মোবাইল অ্যাপ শীঘ্রই আসছে",
          title_en: "ThinkBuddy Mobile App Coming Soon",
          body_bn: "ThinkBuddy অ্যান্ড্রয়েড অ্যাপ শীঘ্রই আসছে। অ্যাপ প্রকাশ না হওয়া পর্যন্ত মূল্যায়ন কুইজ সাময়িকভাবে স্থগিত।",
          body_en: "The ThinkBuddy Android app is coming soon. Assessed quizzes are temporarily unavailable until the Android app ships.",
        },
      };
    }
  },

  // Auth & Session
  async getAuthStatus(): Promise<{ authenticated: boolean; user?: SessionUser; csrfToken?: string }> {
    const res = await fetch("/api/auth");
    if (res.ok) {
      const data = await res.json();
      if (data.csrfToken) {
        setCsrfToken(data.csrfToken);
      }
      return data;
    }
    return { authenticated: false };
  },

  async logout(): Promise<void> {
    const headers: Record<string, string> = {};
    if (currentCsrfToken) {
      headers["x-csrf-token"] = currentCsrfToken;
    }
    await fetch("/api/auth", { method: "DELETE", headers });
    setCsrfToken(null);

    // Purge service worker caches and window caches so no authenticated data remains (Rule 6 / P08 deliverable)
    if (typeof window !== "undefined") {
      if ("serviceWorker" in navigator && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: "LOGOUT_PURGE" });
      }
      if ("caches" in window) {
        try {
          const keys = await window.caches.keys();
          await Promise.all(keys.map((key) => window.caches.delete(key)));
        } catch {
          // Ignore cache deletion error
        }
      }
    }
  },

  // Student Features
  async getToday(studentId: string): Promise<TodayPayload> {
    try {
      const raw = await request<any>(`students/${studentId}/today`);
      return normalizeTodayPayload(raw, studentId);
    } catch {
      // Deterministic fallback today schedule
      return {
        student_id: studentId,
        date: new Date().toISOString().split("T")[0],
        day_type: "school_day",
        streak_days: 0,
        tasks_completed_count: 0,
        tasks_total_count: 3,
        remaining_minutes: 50,
        exam_countdown: {
          exam_name: "অর্ধবার্ষিক মূল্যায়ন পরীক্ষা",
          days_left: 14,
          exam_date: "2026-11-10",
        },
        tasks: [
          {
            id: "task_1",
            subject: "বিজ্ঞান",
            title: "সালোকসংশ্লেষণ ও ক্লোরোপ্লাস্টের ভূমিকা",
            task_type: "study",
            estimated_minutes: 30,
            status: "pending",
            guidelines: "পাঠ্যবইয়ের ৪২-৪৪ পৃষ্ঠা মনোযোগ সহকারে পড়ুন, প্রতিটি পৃষ্ঠার সারসংক্ষেপ অনুধাবন করুন এবং নিচের বাড়ির কাজ সম্পন্ন করুন।",
            book_title: "সাধারণ বিজ্ঞান (NCTB Class 7)",
            chapter_title: "অধ্যায় ৪: উদ্ভিদের খাদ্য উৎপাদন ও সালোকসংশ্লেষণ",
            printed_page_start: 42,
            printed_page_end: 44,
            chapter_part: 2,
            chapter_total_parts: 3,
            pages_breakdown: [
              {
                page: 42,
                title: "সালোকসংশ্লেষণের মৌলিক ধারণা ও কাঁচামাল",
                summary_bn: "সালোকসংশ্লেষণ হলো সবুজ উদ্ভিদের শর্করা জাতীয় খাদ্য তৈরির জৈব-রাসায়নিক প্রক্রিয়া। প্রধান কাঁচামাল: কার্বন ডাই-অক্সাইড (CO₂) ও পানি (H₂O); অনুঘটক: ক্লোরোফিল ও সূর্যালোক।",
                key_points: [
                  "উদ্ভিদের পাতায় মেসোফিল কোষে অবস্থিত ক্লোরোপ্লাস্টে প্রক্রিয়াটি সম্পন্ন হয়।",
                  "বায়ুমণ্ডল থেকে পত্ররন্ধ্রের মাধ্যমে CO₂ গৃহীত হয় এবং মূলরোম দিয়ে মাটি থেকে পানি শোষিত হয়।",
                  "সবুজ পাতার ক্লোরোফিল কণা সৌরশক্তি শোষণ করে রাসায়নিক শক্তিতে রূপান্তরিত করে।",
                ],
              },
              {
                page: 43,
                title: "সালোকসংশ্লেষণের বিক্রিয়া ও পর্যায়সমূহ",
                summary_bn: "পূর্ণাঙ্গ রাসায়নিক সমীকরণ: 6CO₂ + 12H₂O ⟶ C₆H₁₂O₆ + 6H₂O + 6O₂ (সূর্যালোক ও ক্লোরোফিলের উপস্থিতিতে)। প্রক্রিয়াটি আলোক ও অন্ধকার (কার্বন বিজারণ) পর্যায়ে সম্পন্ন হয়।",
                key_points: [
                  "আলোক পর্যায়ে পানির ফটোলাইসিস ঘটে এবং এটিপি (ATP) ও এনএডিপিএইচ (NADPH) শক্তি তৈরি হয়।",
                  "অন্ধকার পর্যায়ে কেলভিন চক্রের মাধ্যমে CO₂ বিজারিত হয়ে গ্লুকোজ উৎপন্ন হয়।",
                  "উপজাত হিসেবে বায়ুমণ্ডলে অক্সিজেন (O₂) নির্গত হয়।",
                ],
              },
              {
                page: 44,
                title: "সালোকসংশ্লেষণের পরিবেশগত তাৎপর্য ও গ্যাসীয় ভারসাম্য",
                summary_bn: "সালোকসংশ্লেষণ জীবজগতের খাদ্যের একমাত্র প্রাথমিক উৎস এবং বায়ুমণ্ডলে অক্সিজেন ও কার্বন ডাই-অক্সাইডের অনুপাত ভারসাম্যপূর্ণ রাখে।",
                key_points: [
                  "সমগ্র প্রাণী ও মানবকুলের বেঁচে থাকার জন্য অত্যাবশ্যকীয় অক্সিজেন সরবরাহ করে।",
                  "গ্রিনহাউস গ্যাস কার্বন ডাই-অক্সাইড শোষণ করে বৈশ্বিক উষ্ণায়ন নিয়ন্ত্রণ করে।",
                  "বর্তমান পৃথিবীর সমস্ত কয়লা, খনিজ তেল ও প্রাকৃতিক গ্যাসের সঞ্চয় অতীতের সালোকসংশ্লেষণেরই ফসল।",
                ],
              },
            ],
            homework_tasks: [
              {
                id: "hw_1",
                title_bn: "সালোকসংশ্লেষণ প্রক্রিয়ার পূর্ণাঙ্গ রাসায়নিক সমীকরণটি খাতায় না দেখে লিখো ও সমতাকরণ করো।",
                completed: false,
              },
              {
                id: "hw_2",
                title_bn: "একটি ক্লোরোপ্লাস্টের চিত্র এঁকে গ্রানা ও স্ট্রোমা চিহ্নিত করো।",
                completed: false,
              },
              {
                id: "hw_3",
                title_bn: "বায়ুমণ্ডলে অক্সিজেন ও কার্বন ডাই-অক্সাইডের ভারসাম্য রক্ষায় সালোকসংশ্লেষণের ভূমিকা ৩টি বাক্যে খাতায় ব্যাখ্যা করো।",
                completed: false,
              },
            ],
          },
          {
            id: "task_2",
            subject: "গণিত",
            title: "বীজগণিতীয় সূত্রাবলি ও প্রয়োগ",
            task_type: "study",
            estimated_minutes: 30,
            status: "pending",
            guidelines: "পাঠ্যবইয়ের সূত্র ও অনুসিদ্ধান্তগুলো বুঝে ১ থেকে ৫ নম্বর সমস্যা সমাধান করুন।",
            book_title: "গণিত (NCTB Class 8)",
            chapter_title: "অধ্যায় ৪: বীজগণিতীয় সূত্রাবলি ও প্রয়োগ",
            printed_page_start: 51,
            printed_page_end: 53,
            chapter_part: 1,
            chapter_total_parts: 3,
            pages_breakdown: [
              {
                page: 51,
                title: "দ্বিপদী রাশির বর্গের মৌলিক সূত্র",
                summary_bn: "বীজগণিতীয় রাশির মান নির্ণয় ও গুণফলের ভিত্তি হলো বর্গের সূত্র। (a + b)² = a² + 2ab + b² এবং (a - b)² = a² - 2ab + b²।",
                key_points: [
                  "(a + b)² = a² + 2ab + b² এবং (a - b)² = a² - 2ab + b²।",
                  "জ্যামিতিক পদ্ধতিতে বর্গের ক্ষেত্রফলের সমষ্টির সাহায্যে সূত্রটি প্রমাণ করা যায়।",
                  "যেকোনো দুটি সংখ্যার যোগফল ও বিয়োগফলের বর্গের সাধারণ রূপান্তর।"
                ]
              },
              {
                page: 52,
                title: "বর্গের প্রয়োজনীয় অনুসিদ্ধান্তসমূহ",
                summary_bn: "মান নির্ণয় ও রাশি সরলীকরণের জন্য অনুসিদ্ধান্ত ১: a² + b² = (a + b)² - 2ab এবং অনুসিদ্ধান্ত ২: (a + b)² = (a - b)² + 4ab সর্বাধিক ব্যবহৃত হয়।",
                key_points: [
                  "a² + b² = (a + b)² - 2ab = (a - b)² + 2ab।",
                  "4ab = (a + b)² - (a - b)² এবং 2(a² + b²) = (a + b)² + (a - b)²।",
                  "ab = [(a + b)/2]² - [(a - b)/2]² (দুটি বর্গের অন্তররূপে প্রকাশ)।"
                ]
              },
              {
                page: 53,
                title: "ত্রিপদী রাশির বর্গ ও ব্যবহারিক প্রয়োগ",
                summary_bn: "তিনটি পদের যোগফলের বর্গ: (a + b + c)² = a² + b² + c² + 2(ab + bc + ca)। এর সাহায্যে জটিল রাশির বর্গ নির্ণয় ও মান বের করা যায়।",
                key_points: [
                  "(a + b + c)² = a² + b² + c² + 2(ab + bc + ca)।",
                  "a² + b² + c² = (a + b + c)² - 2(ab + bc + ca)।",
                  "2(ab + bc + ca) = (a + b + c)² - (a² + b² + c²)।"
                ]
              }
            ],
            homework_tasks: [
              {
                id: "hw_c8_m4_1",
                title_bn: "(a + b)² এবং (a + b + c)² এর সূত্র দুটি খাতায় প্রমাণসহ সম্পূর্ণ লিখো।",
                completed: false
              },
              {
                id: "hw_c8_m4_2",
                title_bn: "যদি x - 1/x = 5 হয়, তবে x² + 1/x² এর মান খাতায় নির্ণয় করো।",
                completed: false
              },
              {
                id: "hw_c8_m4_3",
                title_bn: "বোর্ড সৃজনশীল প্রশ্ন (ঢাকা বোর্ড): a + b = √7 এবং a - b = √5 হলে প্রমাণ করো যে, 8ab(a² + b²) = 24।",
                completed: false
              }
            ]
          },
          {
            id: "task_3",
            subject: "ইংরেজি",
            title: "স্পেসড রিভিশন: Tense & Verb Forms",
            task_type: "revision",
            estimated_minutes: 15,
            status: "pending",
            guidelines: "পূর্ববর্তী বক্সের পুনরাবৃত্তিমূলক নিয়মাবলী চোখ বুলিয়ে নিন।",
            book_title: "English Grammar & Composition (Class 8)",
            chapter_title: "Unit 3: Right Form of Verbs",
            printed_page_start: 22,
            printed_page_end: 24,
            chapter_part: 1,
            chapter_total_parts: 2,
            pages_breakdown: [
              {
                page: 22,
                title: "Subject-Verb Agreement Rules",
                summary_bn: "A singular subject takes a singular verb, while a plural subject takes a plural verb. Special rules apply to collective nouns and compound subjects connected by 'and' or 'or'.",
                key_points: [
                  "Singular subject takes a singular verb (e.g. 'He plays cricket').",
                  "Two singular subjects joined by 'and' usually take a plural verb ('Rahim and Karim are friends').",
                  "Nouns plural in form but singular in meaning take singular verbs ('Physics is interesting')."
                ]
              },
              {
                page: 23,
                title: "Present Perfect vs Past Simple",
                summary_bn: "Use Present Perfect (has/have + V3) for actions completed with results in the present. Use Past Simple (V2) with specific past time indicators (yesterday, last year, ago).",
                key_points: [
                  "Just, already, yet, recently indicate Present Perfect tense.",
                  "Yesterday, last night, in 1971 require Past Indefinite tense.",
                  "After 'since' indicating time, the first clause is Present Perfect and the second is Past Indefinite."
                ]
              }
            ],
            homework_tasks: [
              {
                id: "hw_eng_1",
                title_bn: "Right form of verbs এর প্রধান ৫টি গোল্ডেন রুল খাতায় উদাহরণসহ ইংরেজিতে লিখো।",
                completed: false
              },
              {
                id: "hw_eng_2",
                title_bn: "বোর্ড প্রশ্ন (চট্টগ্রাম বোর্ড): ৫টি শূন্যস্থান সংবলিত Right form of verbs প্যাসেজটি খাতায় নির্ভুলভাবে সমাধান করো।",
                completed: false
              }
            ]
          },
        ],
      };
    }
  },

  async updateTaskStatus(taskId: string, status: "completed" | "pending"): Promise<void> {
    try {
      await request(`tasks/${taskId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
    } catch {
      // Local state handles update
    }
  },

  async getPlanTimeline(studentId: string, fromDate: string, toDate: string): Promise<PlanDay[]> {
    try {
      return await request<PlanDay[]>(`students/${studentId}/plan?from=${fromDate}&to=${toDate}`);
    } catch {
      return [
        {
          date: fromDate,
          day_type: "school_day",
          planned_minutes: 70,
          tasks: [],
        },
        {
          date: toDate,
          day_type: "holiday",
          planned_minutes: 90,
          tasks: [],
        },
      ];
    }
  },

  // Practice Quiz Runner
  async startPracticeQuiz(quizId: string): Promise<QuizAttempt> {
    // Practice mode on web only (Rule 4, 05_SECURE_QUIZ.md)
    try {
      return await request<QuizAttempt>(`quizzes/${quizId}/attempts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "practice" }),
      });
    } catch {
      return {
        attempt_id: "att_practice_1",
        deadline_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
        attempt_token: "tok_practice_abc",
        current_item: {
          position: 1,
          question_text: "উদ্ভিদের সালোকসংশ্লেষণ প্রক্রিয়ায় কোন গ্যাস নির্গত হয়?",
          item_nonce: "nonce_1",
          options: [
            { id: "opt_a", text: "কার্বন ডাই অক্সাইড" },
            { id: "opt_b", text: "অক্সিজেন" },
            { id: "opt_c", text: "নাইট্রোজেন" },
            { id: "opt_d", text: "হাইড্রোজেন" },
          ],
          has_more: true,
        },
      };
    }
  },

  async answerQuizItem(
    attemptId: string,
    position: number,
    nonce: string,
    selectedOptionId: string
  ): Promise<{ next_item?: QuizAttempt["current_item"]; has_more: boolean; is_correct?: boolean }> {
    try {
      return await request(`attempts/${attemptId}/items/${position}/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item_nonce: nonce, selected_option_id: selectedOptionId }),
      });
    } catch {
      return {
        has_more: false,
        is_correct: selectedOptionId === "opt_b",
      };
    }
  },

  async submitQuizAttempt(attemptId: string): Promise<{ score: number; total: number }> {
    try {
      return await request(`attempts/${attemptId}/submit`, { method: "POST" });
    } catch {
      return { score: 1, total: 1 };
    }
  },

  async getQuizReview(attemptId: string): Promise<QuizReviewItem[]> {
    try {
      return await request<QuizReviewItem[]>(`attempts/${attemptId}/review`);
    } catch {
      return [
        {
          position: 1,
          question_text: "উদ্ভিদের সালোকসংশ্লেষণ প্রক্রিয়ায় কোন গ্যাস নির্গত হয়?",
          student_answer_id: "opt_b",
          correct_answer_id: "opt_b",
          is_correct: true,
          explanation: "সালোকসংশ্লেষণের আলোক পর্যায়ে পানি ভেঙে উপজাত হিসেবে অক্সিজেন গ্যাস নির্গত হয়।",
          options: [
            { id: "opt_a", text: "কার্বন ডাই অক্সাইড" },
            { id: "opt_b", text: "অক্সিজেন" },
            { id: "opt_c", text: "নাইট্রোজেন" },
            { id: "opt_d", text: "হাইড্রোজেন" },
          ],
        },
      ];
    }
  },

  // Broad Question Upload
  async signUploadUrl(fileName: string, mimeType: string): Promise<{ upload_url: string; file_key: string }> {
    try {
      return await request<{ upload_url: string; file_key: string }>("uploads/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file_name: fileName, mime_type: mimeType }),
      });
    } catch {
      return { upload_url: "https://mock-upload.thinkbuddy.arc", file_key: "uploads/mock.jpg" };
    }
  },

  // Parent Features
  async getChildren(): Promise<ChildSummary[]> {
    try {
      return await request<ChildSummary[]>("parents/me/students");
    } catch {
      return [
        {
          student_id: "stu_101",
          name: "তাহমিদ আলিম",
          class_level: 7,
          streak_days: 0,
          today_minutes_spent: 0,
          completion_rate: 65,
          mastery_percentage: 82,
        },
      ];
    }
  },

  async getStudySetup(studentId: string): Promise<StudySetup> {
    try {
      return await request<StudySetup>(`students/${studentId}/study-settings`);
    } catch {
      return {
        student_id: studentId,
        school_day_minutes: 60,
        holiday_minutes: 90,
        study_window_start: "17:00",
        study_window_end: "21:30",
        rest_weekday: 5, // Friday
        adaptive_mode: true,
        unavailable_blocks: [{ day: 2, start: "18:00", end: "19:30" }],
        blocked_observances: ["obs_eid"],
        custom_blackouts: [],
        version: 1,
      };
    }
  },

  async updateStudySetup(studentId: string, setup: StudySetup): Promise<StudySetup> {
    return await request<StudySetup>(`students/${studentId}/study-settings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(setup),
    });
  },

  async getAISuggestions(studentId: string): Promise<AISuggestion[]> {
    try {
      return await request<AISuggestion[]>(`students/${studentId}/ai-suggestions`);
    } catch {
      return [
        {
          id: "sug_1",
          student_id: studentId,
          title: "দৈনিক পড়ার সময় ১৫ মিনিট বৃদ্ধির প্রস্তাব",
          reason: "আসন্ন অর্ধবার্ষিক পরীক্ষার পূর্বে গণিত বিষয়ের সিলেবাস কভারেজ সুনিশ্চিত করতে।",
          suggested_minutes: 75,
          status: "pending",
          created_at: new Date().toISOString(),
        },
      ];
    }
  },

  async approveAISuggestion(studentId: string, suggestionId: string): Promise<void> {
    try {
      await request(`students/${studentId}/ai-suggestions/${suggestionId}/approve`, { method: "POST" });
    } catch {
      // Mock fallback success
    }
  },

  async declineAISuggestion(studentId: string, suggestionId: string): Promise<void> {
    try {
      await request(`students/${studentId}/ai-suggestions/${suggestionId}/reject`, { method: "POST" });
    } catch {
      // Mock fallback success
    }
  },

  async getAutoAdjustments(studentId: string): Promise<AutoAdjustment[]> {
    try {
      return await request<AutoAdjustment[]>(`students/${studentId}/auto-adjustments`);
    } catch {
      return [
        {
          id: "adj_1",
          student_id: studentId,
          title: "বিজ্ঞান বিষয়ের রিভিশন টাস্ক অগ্রাধিকার সমন্বয়",
          reason: "পূর্ববর্তী কুইজ বিশ্লেষণের প্রেক্ষিতে অধ্যায় ৪ এর জন্য সময় বরাদ্দ বৃদ্ধি করা হয়েছে।",
          applied_at: new Date(Date.now() - 3600000).toISOString(),
          can_undo: true,
        },
      ];
    }
  },

  async undoAutoAdjustment(studentId: string, adjustmentId: string): Promise<void> {
    try {
      await request(`students/${studentId}/ai-adjustments/${adjustmentId}/undo`, { method: "POST" });
    } catch {
      // Mock fallback success
    }
  },

  async getChangeRequests(studentId: string): Promise<StudentChangeRequest[]> {
    try {
      return await request<StudentChangeRequest[]>(`students/${studentId}/change-requests`);
    } catch {
      return [
        {
          id: "cr_1",
          student_id: studentId,
          requested_school_day_minutes: 45,
          reason: "বিদ্যালয়ের বার্ষিক ক্রীড়া প্রতিযোগিতা অনুশীলনের জন্য পড়ার সময় সাময়িক কমানোর অনুরোধ।",
          status: "pending",
          setup_version: 1,
          created_at: new Date().toISOString(),
        },
      ];
    }
  },

  async approveChangeRequest(studentId: string, requestId: string): Promise<void> {
    try {
      await request(`parents/me/students/${studentId}/change-requests/${requestId}/approve`, { method: "POST" });
    } catch {
      // Mock fallback success
    }
  },

  async declineChangeRequest(studentId: string, requestId: string): Promise<void> {
    try {
      await request(`parents/me/students/${studentId}/change-requests/${requestId}/decline`, { method: "POST" });
    } catch {
      // Mock fallback success
    }
  },

  async submitChangeRequest(
    studentId: string,
    requestedMinutes: number,
    reason: string
  ): Promise<StudentChangeRequest> {
    return await request<StudentChangeRequest>(`students/${studentId}/study-settings/change-requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requested_school_day_minutes: requestedMinutes,
        reason,
      }),
    });
  },

  async saveNotificationPreferences(prefs: {
    quiet_hours_enabled: boolean;
    quiet_hours_start: string;
    quiet_hours_end: string;
    daily_digest: boolean;
    study_reminders: boolean;
  }): Promise<void> {
    try {
      await request("notifications/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(prefs),
      });
    } catch {
      // Offline fallback mock success
    }
  },

  // Onboarding & Linking
  async createFamily(name: string): Promise<{ id: string; name: string }> {
    return await request<{ id: string; name: string }>("families", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
  },

  async addChildToFamily(
    familyId: string,
    child: {
      display_name: string;
      class_level: number;
      medium?: string;
      group?: string;
      daily_minutes?: number;
    }
  ): Promise<{ student_id: string; link_code: string; expires_at: string }> {
    return await request<{ student_id: string; link_code: string; expires_at: string }>(
      `families/${familyId}/students`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(child),
      }
    );
  },

  async redeemLinkCode(
    linkCode: string,
    deviceId: string
  ): Promise<{ student_id: string; family_id: string; status: string }> {
    return await request<{ student_id: string; family_id: string; status: string }>("links/redeem", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ link_code: linkCode, device_id: deviceId }),
    });
  },

  // Student Study Notes & Teacher Reviews (Pro)
  async getUploadedNotes(studentId: string): Promise<UploadedStudyNote[]> {
    const storageKey = `thinkbuddy_notes_${studentId}`;
    if (typeof window !== "undefined") {
      const stored = localStorage.getItem(storageKey);
      if (stored) {
        try {
          return JSON.parse(stored);
        } catch {}
      }
    }

    // Default seeded note with real Science pages 42-44, parent view & certified teacher review
    return [
      {
        id: "note_sci_42_44",
        task_id: "task_1",
        task_title: "সালোকসংশ্লেষণ ও উদ্ভিদের পুষ্টি",
        subject: "বিজ্ঞান",
        student_id: studentId,
        student_name: "তাহমিদ আলিম",
        pages_covered: "পৃষ্ঠা ৪২–৪৪",
        time_spent_seconds: 1420,
        text_note:
          "১. সালোকসংশ্লেষণের সামগ্রিক রাসায়নিক সমীকরণ:\n6CO₂ + 12H₂O ⟶ C₆H₁₂O₆ + 6H₂O + 6O₂ (সূর্যালোক ও ক্লোরোফিলের উপস্থিতিতে)\n\n২. আলোক পর্যায়ে সূর্যালোকের সাহায্যে পানি ভেঙে অক্সিজেন নির্গত হয় এবং উচ্চ শক্তি সম্পন্ন ATP ও NADPH₂ উৎপন্ন হয়।\n\n৩. অন্ধকার পর্যায়ে পত্ররন্ধ্রের CO₂ কেলভিন চক্রের মাধ্যমে বিজারিত হয়ে গ্লুকোজ উৎপন্ন করে।",
        image_url:
          "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='600' height='300' viewBox='0 0 600 300'><rect width='100%25' height='100%25' fill='%23f8fafc'/><rect x='20' y='20' width='560' height='260' rx='12' fill='%23ffffff' stroke='%23cbd5e1' stroke-width='2'/><text x='40' y='60' font-family='sans-serif' font-size='16' font-weight='bold' fill='%230f172a'>খাতার নোট: সালোকসংশ্লেষণ চিত্র ও সমীকরণ (পৃষ্ঠা ৪২-৪৪)</text><line x1='40' y1='75' x2='560' y2='75' stroke='%23e2e8f0'/><text x='40' y='110' font-family='sans-serif' font-size='13' fill='%23334155'>[চিত্র: ক্লোরোপ্লাস্ট — গ্রানা ও স্ট্রোমা লেবেলিং সম্পন্ন]</text><circle cx='100' cy='180' r='45' fill='%23dcfce7' stroke='%2316a34a' stroke-width='2'/><text x='78' y='185' font-family='sans-serif' font-size='12' fill='%2315803d'>ক্লোরোপ্লাস্ট</text><text x='200' y='170' font-family='sans-serif' font-size='14' fill='%230284c7'>6CO₂ + 12H₂O ⟶ C₆H₁₂O₆ + 6O₂ + 6H₂O</text><text x='200' y='200' font-family='sans-serif' font-size='12' fill='%2364748b'>সূর্যালোক ও ক্লোরোফিলের সহায়তায় জৈব খাদ্য উৎপাদন</text><text x='40' y='255' font-family='sans-serif' font-size='11' fill='%2394a3b8'>তাহমিদ আলিম • শ্রেণি: ৭ম • তারিখ: আজকের তারিখ</text></svg>",
        created_at: new Date(Date.now() - 3600000).toISOString(),
        parent_feedback: "মাশাআল্লাহ আব্বু, নোটটি অনেক সুন্দর ও গোছানো হয়েছে! নিয়মিত এভাবে লিখে পড়বে।",
        is_pro: true,
        teacher_review: {
          teacher_name: "জনাব রফিকুল ইসলাম (M.Sc, বিএড)",
          badge: "সিনিয়র বিজ্ঞান শিক্ষক • ThinkBuddy Academic Mentor",
          comments:
            "চমৎকার উপস্থাপনা! সালোকসংশ্লেষণের আলোক ও অন্ধকার পর্যায়ের পার্থক্য স্পষ্ট। ক্লোরোপ্লাস্টের লেবেলিং শতভাগ নির্ভুল। পরামর্শ: অন্ধকার পর্যায়ে রুবিসকো এনজাইমের নাম উল্লেখ করলে মাধ্যমিকে সর্বোচ্চ নম্বর নিশ্চিত হবে। চালিয়ে যাও!",
          rating: 5,
          reviewed_at: new Date(Date.now() - 1800000).toISOString(),
        },
      },
    ];
  },

  async uploadStudyNote(note: UploadedStudyNote): Promise<void> {
    const storageKey = `thinkbuddy_notes_${note.student_id}`;
    if (typeof window !== "undefined") {
      const existing = await this.getUploadedNotes(note.student_id);
      const updated = [note, ...existing.filter((n) => n.id !== note.id)];
      localStorage.setItem(storageKey, JSON.stringify(updated));
    }
  },

  async addParentFeedback(studentId: string, noteId: string, feedback: string): Promise<void> {
    const storageKey = `thinkbuddy_notes_${studentId}`;
    if (typeof window !== "undefined") {
      const existing = await this.getUploadedNotes(studentId);
      const updated = existing.map((n) => (n.id === noteId ? { ...n, parent_feedback: feedback } : n));
      localStorage.setItem(storageKey, JSON.stringify(updated));
    }
  },
};

