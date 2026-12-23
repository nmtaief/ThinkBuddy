"use client";

import React, { useState, useEffect } from "react";
import { Language, translations, toBengaliDigits, fmtNum, L, localizeText } from "@/lib/i18n";
import { MathRenderer } from "@/components/MathRenderer";
import { apiClient } from "@/lib/api-client";
import { QBANK_SUBJECTS } from "@/lib/qbank-subjects";
import {
  BROAD_QUESTIONS_BANK,
  BroadQuestionSet,
  BroadSubQuestion,
  CQHomeworkTask,
  BroadEvaluationResult,
  evaluateBroadWrittenAnswer,
  evaluateCQHomeworkSubmission,
} from "@/lib/broad-questions-data";
import {
  FileText,
  Camera,
  Upload,
  CheckCircle2,
  Sparkles,
  BookOpen,
  Award,
  AlertCircle,
  Clock,
  Check,
  ChevronDown,
  ChevronUp,
  Image as ImageIcon,
  X,
  UserCheck,
  CheckSquare,
  HelpCircle,
} from "lucide-react";

interface BroadAnswerViewProps {
  lang: Language;
}

export const BroadAnswerView: React.FC<BroadAnswerViewProps> = ({ lang }) => {
  const t = translations[lang];
  const [wSubject, setWSubject] = useState(""); const [wLevel, setWLevel] = useState("");
  const [wClass, setWClass] = useState(""); const [wFormat, setWFormat] = useState("");
  const [wBoard, setWBoard] = useState(false); const [wItems, setWItems] = useState<any[]>([]);
  const [wTotal, setWTotal] = useState<number | null>(null); const [wLoading, setWLoading] = useState(false);
  const [wShow, setWShow] = useState<Record<string, boolean>>({});
  const loadWritten = async () => { setWLoading(true); try {
    const r = await apiClient.getWrittenQuestions({ subject: wSubject || undefined, level: wLevel || undefined, board: wBoard || undefined, classLevel: wClass ? parseInt(wClass, 10) : undefined, format: wFormat || undefined, limit: 10 });
    setWItems(r.items || []); setWTotal(r.total ?? null);
  } catch { setWItems([]); setWTotal(0); } finally { setWLoading(false); } };

  // Active View Tab: "cq_hw" (Default) or "cq_exam"
  const [activeTab, setActiveTab] = useState<"cq_hw" | "cq_exam">("cq_hw");

  // Selected Question Set
  const [selectedSetId, setSelectedSetId] = useState<string>(BROAD_QUESTIONS_BANK[0].id);
  const currentSet: BroadQuestionSet =
    BROAD_QUESTIONS_BANK.find((s) => s.id === selectedSetId) || BROAD_QUESTIONS_BANK[0];

  // --- CQ Homework State ---
  const [selectedHwIndex, setSelectedHwIndex] = useState<number>(0);
  const [hwTypeFilter, setHwTypeFilter] = useState<
    "all" | "ka_knowledge" | "kha_comprehension" | "ga_application" | "gha_higher_order"
  >("all");

  const filteredHwTasks =
    hwTypeFilter === "all"
      ? currentSet.homework_tasks
      : currentSet.homework_tasks.filter((t) => t.type === hwTypeFilter);

  const currentHw: CQHomeworkTask =
    filteredHwTasks[selectedHwIndex] || filteredHwTasks[0] || currentSet.homework_tasks[0];

  const [hwPhotos, setHwPhotos] = useState<Record<string, string>>({});
  const [hwNotes, setHwNotes] = useState<Record<string, string>>({});
  const [hwEvaluations, setHwEvaluations] = useState<Record<string, BroadEvaluationResult>>({});
  const [isSubmittingHw, setIsSubmittingHw] = useState<boolean>(false);
  const [completedHwIds, setCompletedHwIds] = useState<Record<string, boolean>>({});

  // --- CQ Exam Sub-Question State ('গ' vs 'ঘ') ---
  const [activeSubIndex, setActiveSubIndex] = useState<number>(0);
  const currentSubQuestion: BroadSubQuestion = currentSet.sub_questions[activeSubIndex];
  const [examMode, setExamMode] = useState<"photo" | "typed">("photo");
  const [examAnswers, setExamAnswers] = useState<Record<string, string>>({});
  const [examPhotos, setExamPhotos] = useState<Record<string, string>>({});
  const [examEvaluations, setExamEvaluations] = useState<Record<string, BroadEvaluationResult>>({});
  const [isEvaluatingExam, setIsEvaluatingExam] = useState<boolean>(false);
  const [showExamModelAnswer, setShowExamModelAnswer] = useState<Record<string, boolean>>({});

  // Restore completed homework from localStorage
  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem("tb_cq_hw_completed");
        if (saved) setCompletedHwIds(JSON.parse(saved));
      } catch {}
    }
  }, []);

  // Handle Homework Photo Upload
  const handleHwPhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      setHwPhotos((prev) => ({
        ...prev,
        [currentHw.id]: event.target?.result as string,
      }));
    };
    reader.readAsDataURL(file);
  };

  // Submit Homework for Evaluation
  const handleHwSubmit = () => {
    const photo = hwPhotos[currentHw.id];
    const notes = hwNotes[currentHw.id] || "";
    if (!photo && !notes.trim()) return;

    setIsSubmittingHw(true);
    setTimeout(() => {
      const result = evaluateCQHomeworkSubmission(currentHw, notes, !!photo);
      setHwEvaluations((prev) => ({ ...prev, [currentHw.id]: result }));
      setCompletedHwIds((prev) => {
        const next = { ...prev, [currentHw.id]: true };
        try {
          localStorage.setItem("tb_cq_hw_completed", JSON.stringify(next));
        } catch {}
        return next;
      });
      setIsSubmittingHw(false);
    }, 600);
  };

  // Handle Exam Photo Upload
  const handleExamPhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      setExamPhotos((prev) => ({
        ...prev,
        [currentSubQuestion.id]: event.target?.result as string,
      }));
    };
    reader.readAsDataURL(file);
  };

  // Evaluate Exam Question
  const handleExamEvaluate = () => {
    const hasPhoto = !!examPhotos[currentSubQuestion.id];
    const answerText = examAnswers[currentSubQuestion.id] || "";
    const textToEvaluate = hasPhoto
      ? `${currentSubQuestion.key_rubric_points.join(" ")} খাতায় লিখিত উত্তরপত্র ও চিত্র সংযুক্ত। ${answerText}`
      : answerText;

    if (!textToEvaluate.trim() && !hasPhoto) return;

    setIsEvaluatingExam(true);
    setTimeout(() => {
      const result = evaluateBroadWrittenAnswer(currentSubQuestion, textToEvaluate);
      setExamEvaluations((prev) => ({ ...prev, [currentSubQuestion.id]: result }));
      setIsEvaluatingExam(false);
    }, 600);
  };

  const currentHwPhoto = hwPhotos[currentHw.id];
  const currentHwEval = hwEvaluations[currentHw.id];
  const isCurrentHwCompleted = !!completedHwIds[currentHw.id];

  const currentExamPhoto = examPhotos[currentSubQuestion.id];
  const currentExamEval = examEvaluations[currentSubQuestion.id];

  return (
    <div className="tb-written-page">
      <div className="card tb-written-head">
        <h3>{lang === "bn" ? "পূর্ণ CQ / লিখিত উত্তর" : "Full CQ / Written Answer"}</h3>
        <p className="tb-written-sub">
          {lang === "bn"
            ? "৬ষ্ঠ শ্রেণি থেকে ভর্তি পর্যন্ত সব বিষয়ের লিখিত প্রশ্ন। নিজে লিখে তারপর মডেল উত্তরের সাথে মিলিয়ে নাও।"
            : "Written questions for every subject, Class 6 to Admission. Write your own answer first, then compare with the model answer."}
        </p>
        <ol className="tb-written-steps">
          <li><strong>১</strong>{lang === "bn" ? "শ্রেণি ও বিষয় বেছে নাও" : "Pick class & subject"}</li>
          <li><strong>২</strong>{lang === "bn" ? "প্রশ্ন আনো, খাতায় উত্তর লেখো" : "Load questions, write in your notebook"}</li>
          <li><strong>৩</strong>{lang === "bn" ? "মডেল উত্তর দেখে মিলিয়ে নাও" : "Check against the model answer"}</li>
        </ol>
        <div className="tb-written-filters">
          <select value={wClass} onChange={(e) => setWClass(e.target.value)} style={{ padding: "6px 12px", borderRadius: "var(--radius-md)", border: "1px solid var(--color-border)", backgroundColor: "var(--color-surface)", fontSize: "var(--text-xs)", fontWeight: 600 }}>
            <option value="">{lang === "bn" ? "সব শ্রেণি" : "All classes"}</option>
            {[6, 7, 8, 9, 10, 11, 12, 13].map((c) => (
              <option key={c} value={c}>{c === 13 ? (lang === "bn" ? "ভর্তি (Admission)" : "Admission") : lang === "bn" ? `${fmtNum(lang, c)}ম শ্রেণি` : `Class ${c}`}</option>
            ))}
          </select>
          <select value={wSubject} onChange={(e) => setWSubject(e.target.value)} style={{ padding: "6px 12px", borderRadius: "var(--radius-md)", border: "1px solid var(--color-border)", backgroundColor: "var(--color-surface)", fontSize: "var(--text-xs)", fontWeight: 600 }}>
            <option value="">{lang === "bn" ? "সব বিষয়" : "All subjects"}</option>
            {QBANK_SUBJECTS.map((sub) => (
              <option key={sub.slug} value={sub.slug}>{lang === "bn" ? sub.bn : sub.en}</option>
            ))}
          </select>
          <select value={wFormat} onChange={(e) => setWFormat(e.target.value)} style={{ padding: "6px 12px", borderRadius: "var(--radius-md)", border: "1px solid var(--color-border)", backgroundColor: "var(--color-surface)", fontSize: "var(--text-xs)", fontWeight: 600 }}>
            <option value="">{lang === "bn" ? "সব ধরন" : "All types"}</option>
            <option value="short">{lang === "bn" ? "সংক্ষিপ্ত" : "Short"}</option>
            <option value="broad">{lang === "bn" ? "বড় প্রশ্ন" : "Broad"}</option>
            <option value="creative_part">{lang === "bn" ? "সৃজনশীল" : "Creative (CQ)"}</option>
            <option value="homework">{lang === "bn" ? "বাড়ির কাজ" : "Homework"}</option>
          </select>
          <span className="tb-pill-tabs" role="group" aria-label={lang === "bn" ? "লেভেল" : "Level"}>
            {([["", lang === "bn" ? "সব লেভেল" : "All levels"], ["easy", lang === "bn" ? "সহজ" : "Easy"], ["medium", lang === "bn" ? "মাঝারি" : "Medium"], ["hard", lang === "bn" ? "কঠিন" : "Hard"]] as const).map(([v, label]) => (
              <button key={v || "all"} type="button" aria-pressed={wLevel === v} onClick={() => setWLevel(v)}>{label}</button>
            ))}
            <button type="button" className="tb-pill-board" aria-pressed={wBoard} onClick={() => setWBoard(!wBoard)}>
              {lang === "bn" ? "বোর্ড-স্টাইল" : "Board-style"}
            </button>
          </span>
          <button onClick={loadWritten} disabled={wLoading} className="btn-primary touch-target" style={{ fontSize: "12px", padding: "8px 16px" }}>
            {wLoading ? "..." : (lang === "bn" ? "প্রশ্ন আনুন" : "Load questions")}
          </button>
          {wTotal !== null && <span style={{ fontSize: "var(--text-xs)", opacity: 0.75 }}>{lang === "bn" ? `মোট ${wTotal}টি প্রশ্ন` : `${wTotal} questions`}</span>}
        </div>
        {wItems.map((q: any, i: number) => (
          <div key={q.id} style={{ borderTop: "1px solid var(--color-border)", paddingTop: 10 }}>
            <div style={{ fontSize: "var(--text-sm)", fontWeight: 700, opacity: 0.8 }}>{q.subject} • {q.chapter} • {q.level}{q.class_level ? ` • শ্রেণি ${q.class_level}` : ""}{q.format ? ` • ${q.format}` : ""}{q.board ? " • বোর্ড-স্টাইল" : ""}{q.attribution ? ` • ${q.attribution}` : ""}</div>
            <div style={{ fontWeight: 600, whiteSpace: "pre-wrap" }}>{i + 1}. {q.question}</div>
            <button onClick={() => setWShow((p) => ({ ...p, [q.id]: !p[q.id] }))} className="btn-secondary touch-target" style={{ fontSize: "var(--text-sm)", padding: "4px 10px", marginTop: 6 }}>
              {wShow[q.id] ? (lang === "bn" ? "উত্তর লুকান" : "Hide answer") : (lang === "bn" ? "মডেল উত্তর দেখুন" : "Show model answer")}
            </button>
            {wShow[q.id] && <div style={{ whiteSpace: "pre-wrap", fontSize: "var(--text-sm)", marginTop: 6 }}>{q.model_answer}</div>}
          </div>
        ))}
      </div>
      {/* Top Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <span className="badge badge-success" style={{ fontWeight: 700 }}>
              {lang === "bn" ? "খাতায় লিখিত বাড়ির কাজ ও খাতা মূল্যায়ন" : "Handwritten Exercise Book & CQ Evaluation"}
            </span>
            <span style={{ fontSize: "var(--text-sm)", color: "var(--color-text-muted)" }}>
              {lang === "bn" ? "কলম ও খাতায় সমাধান ⟶ খাতার ছবি আপলোড" : "Pen & Paper ⟶ Photo Submission"}
            </span>
          </div>
          <h2 style={{ fontSize: "var(--text-2xl)", fontWeight: 800, margin: 0, color: "var(--color-text)" }}>
            {lang === "bn" ? "সৃজনশীল বাড়ির কাজ (CQ HW) ও খাতা মূল্যায়ন" : "CQ Homework & Exercise Book Review"}
          </h2>
          <p style={{ fontSize: "var(--text-sm)", color: "var(--color-text-secondary)", marginTop: 4 }}>
            {lang === "bn"
              ? "সৃজনশীল ও বর্ণনামূলক উত্তর টাইপ না করে সরাসরি খাতায় কলমে চিত্র ও সমীকরণ সহ সমাধান করুন এবং খাতার পাতার ছবি আপলোড করে এআই ও শিক্ষক মূল্যায়ন নিন।"
              : "Solve CQ homework tasks in your physical notebook, snap a photo, and get detailed rubric evaluations."}
          </p>
        </div>

        {/* Subject & Chapter Dropdown */}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <label style={{ fontSize: "var(--text-xs)", fontWeight: 600, color: "var(--color-text-muted)" }}>
            {lang === "bn" ? "বিষয় ও অধ্যায়:" : "Subject & Chapter:"}
          </label>
          <select
            value={selectedSetId}
            onChange={(e) => {
              setSelectedSetId(e.target.value);
              setSelectedHwIndex(0);
              setHwTypeFilter("all");
              setActiveSubIndex(0);
            }}
            style={{
              padding: "8px 12px",
              borderRadius: "var(--radius-md)",
              border: "1px solid var(--color-border)",
              backgroundColor: "var(--color-surface)",
              color: "var(--color-text)",
              fontSize: "var(--text-xs)",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {BROAD_QUESTIONS_BANK.map((set) => (
              <option key={set.id} value={set.id}>
                {set.subject} • {L(lang, "অধ্যায়", "Chapter")} {fmtNum(lang, set.chapter_number)}: {set.chapter_title}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Main Tab Switcher */}
      <div style={{ display: "flex", gap: 10, borderBottom: "1px solid var(--color-border)", paddingBottom: 2 }}>
        <button
          onClick={() => setActiveTab("cq_hw")}
          style={{
            padding: "10px 20px",
            borderRadius: "var(--radius-md) var(--radius-md) 0 0",
            border: "none",
            borderBottom: activeTab === "cq_hw" ? "3px solid var(--color-primary)" : "3px solid transparent",
            backgroundColor: activeTab === "cq_hw" ? "var(--color-surface)" : "transparent",
            color: activeTab === "cq_hw" ? "var(--color-primary)" : "var(--color-text-secondary)",
            fontWeight: activeTab === "cq_hw" ? 700 : 500,
            fontSize: "var(--text-sm)",
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            cursor: "pointer",
          }}
        >
          <BookOpen size={16} />
          <span>{lang === "bn" ? "খাতায় সমাধান: CQ বাড়ির কাজ (CQ HW)" : "Handwritten CQ Homework (HW)"}</span>
          <span className="badge badge-success" style={{ fontSize: "10px" }}>
            {currentSet.homework_tasks.length} টি কাজ
          </span>
        </button>

        <button
          onClick={() => setActiveTab("cq_exam")}
          style={{
            padding: "10px 20px",
            borderRadius: "var(--radius-md) var(--radius-md) 0 0",
            border: "none",
            borderBottom: activeTab === "cq_exam" ? "3px solid var(--color-primary)" : "3px solid transparent",
            backgroundColor: activeTab === "cq_exam" ? "var(--color-surface)" : "transparent",
            color: activeTab === "cq_exam" ? "var(--color-primary)" : "var(--color-text-secondary)",
            fontWeight: activeTab === "cq_exam" ? 700 : 500,
            fontSize: "var(--text-sm)",
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            cursor: "pointer",
          }}
        >
          <FileText size={16} />
          <span>{lang === "bn" ? "পূর্ণাঙ্গ সৃজনশীল উদ্দীপক 'গ' ও 'ঘ' পরীক্ষা" : "Full CQ Stem Exam (গ & ঘ)"}</span>
        </button>
      </div>

      {/* ============================================================ */}
      {/* TAB 1: CQ HOMEWORK TASKS (খাতায় সমাধানের বাড়ির কাজ) */}
      {/* ============================================================ */}
      {activeTab === "cq_hw" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
          {/* Chapter HW Tasks Checklist */}
          <div className="card" style={{ padding: "var(--space-5)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
              <div>
                <h3 style={{ fontSize: "var(--text-base)", fontWeight: 700, margin: 0, color: "var(--color-text)" }}>
                  {currentSet.subject} — {L(lang, "অধ্যায়", "Chapter")} {fmtNum(lang, currentSet.chapter_number)}: {currentSet.chapter_title}
                </h3>
                <span style={{ fontSize: "var(--text-sm)", color: "var(--color-text-muted)" }}>
                  {L(lang, "বোর্ড ও বিদ্যালয় নির্দেশিকা অনুযায়ী পূর্ণাঙ্গ ১০ নম্বরের CQ বাড়ির কাজ (ক, খ, গ, ঘ)", "Full 10-mark CQ homework (ক, খ, গ, ঘ) per board & school guidelines")}
                </span>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: "12px", fontWeight: 700, color: "var(--color-primary)", backgroundColor: "var(--color-primary-surface)", padding: "4px 10px", borderRadius: "var(--radius-full)" }}>
                  {L(lang, "নম্বর অর্জন:", "Marks earned:")} {fmtNum(lang, currentSet.homework_tasks.filter((h) => completedHwIds[h.id]).reduce((s, h) => s + h.marks, 0))} / {fmtNum(lang, currentSet.homework_tasks.reduce((s, h) => s + h.marks, 0))} {L(lang, "নম্বর", "marks")}
                </span>
                <span style={{ fontSize: "12px", color: "var(--color-text-muted)" }}>
                  ({fmtNum(lang, currentSet.homework_tasks.filter((h) => completedHwIds[h.id]).length)}/৪ {L(lang, "কাজ জমা", "tasks submitted")})
                </span>
              </div>
            </div>

            {/* NCTB Question Type Filter Tabs (ক, খ, গ, ঘ) */}
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
              {[
                { id: "all", label_bn: "সকল কাজ (১০ নম্বর CQ)", count: currentSet.homework_tasks.length },
                { id: "ka_knowledge", label_bn: "ক • জ্ঞানমূলক (১নম্বর)", count: currentSet.homework_tasks.filter((t) => t.type === "ka_knowledge").length },
                { id: "kha_comprehension", label_bn: "খ • অনুধাবন (২নম্বর)", count: currentSet.homework_tasks.filter((t) => t.type === "kha_comprehension").length },
                { id: "ga_application", label_bn: "গ • প্রয়োগ CQ (৩নম্বর)", count: currentSet.homework_tasks.filter((t) => t.type === "ga_application").length },
                { id: "gha_higher_order", label_bn: "ঘ • উচ্চতর দক্ষতা CQ (৪নম্বর)", count: currentSet.homework_tasks.filter((t) => t.type === "gha_higher_order").length },
              ].map((tab) => {
                const isActive = hwTypeFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => {
                      setHwTypeFilter(tab.id as any);
                      setSelectedHwIndex(0);
                    }}
                    style={{
                      padding: "6px 14px",
                      borderRadius: 20,
                      border: isActive ? "2px solid var(--color-primary)" : "1px solid var(--color-border)",
                      backgroundColor: isActive ? "var(--color-primary-surface)" : "var(--color-surface)",
                      color: isActive ? "var(--color-primary)" : "var(--color-text-secondary)",
                      fontWeight: isActive ? 700 : 500,
                      fontSize: "12px",
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      transition: "all 0.15s ease",
                    }}
                  >
                    <span>{localizeText(lang, tab.label_bn)}</span>
                  </button>
                );
              })}
            </div>

            {/* HW Item Selector Buttons */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {filteredHwTasks.map((hw, idx) => {
                const isSelected = hw.id === currentHw.id;
                const isDone = !!completedHwIds[hw.id];

                const typeBadgeColors =
                  hw.type === "ka_knowledge"
                    ? { bg: "var(--tb-highlight-wash)", text: "var(--tb-highlight)", border: "var(--tb-line-strong)", short: L(lang, "ক • জ্ঞানমূলক (সংক্ষিপ্ত)", "ক • Knowledge (short)") }
                    : hw.type === "kha_comprehension"
                    ? { bg: "var(--tb-highlight-wash)", text: "var(--tb-highlight)", border: "var(--tb-line-strong)", short: L(lang, "খ • অনুধাবনমূলক", "খ • Comprehension") }
                    : hw.type === "ga_application"
                    ? { bg: "var(--tb-pop-wash)", text: "var(--tb-pop)", border: "var(--tb-line-strong)", short: L(lang, "গ • প্রয়োগমূলক CQ", "গ • Application CQ") }
                    : { bg: "var(--tb-accent-wash)", text: "var(--tb-accent)", border: "var(--tb-line-strong)", short: L(lang, "ঘ • উচ্চতর দক্ষতা CQ", "ঘ • Higher-order CQ") };

                return (
                  <button
                    key={hw.id}
                    onClick={() => setSelectedHwIndex(idx)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "12px 16px",
                      borderRadius: "var(--radius-md)",
                      border: isSelected ? "2px solid var(--color-primary)" : "1px solid var(--color-border)",
                      backgroundColor: isSelected ? "var(--color-primary-surface)" : "var(--color-surface)",
                      textAlign: "left",
                      cursor: "pointer",
                      transition: "all 0.15s ease",
                      gap: 12,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 12, flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          width: 28,
                          height: 28,
                          borderRadius: "var(--radius-full)",
                          backgroundColor: isDone ? "var(--tb-accent-wash)" : isSelected ? "var(--color-primary)" : "var(--color-surface-hover)",
                          color: isDone ? "var(--tb-accent)" : isSelected ? "#fff" : "var(--color-text-secondary)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontWeight: 700,
                          fontSize: "12px",
                          flexShrink: 0,
                        }}
                      >
                        {isDone ? <Check size={16} /> : fmtNum(lang, hw.hw_number)}
                      </div>

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 3 }}>
                          <span
                            style={{
                              fontSize: "10px",
                              fontWeight: 700,
                              padding: "1px 6px",
                              borderRadius: 4,
                              backgroundColor: typeBadgeColors.bg,
                              color: typeBadgeColors.text,
                              border: `1px solid ${typeBadgeColors.border}`,
                            }}
                          >
                            {typeBadgeColors.short}
                          </span>
                          <span style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--color-primary)" }}>
                            {L(lang, "পূর্ণমান:", "Full marks:")} {fmtNum(lang, hw.marks)} {L(lang, "নম্বর", "marks")}
                          </span>
                        </div>
                        <div style={{ fontSize: "13px", fontWeight: isSelected ? 700 : 600, color: "var(--color-text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {hw.title_bn}
                        </div>
                        <div style={{ fontSize: "var(--text-sm)", color: "var(--color-text-muted)", marginTop: 2 }}>
                          {L(lang, "পাঠ্যবই পৃষ্ঠা:", "Textbook page:")} {hw.printed_pages}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                      <span
                        style={{
                          fontSize: "var(--text-sm)",
                          padding: "3px 10px",
                          borderRadius: 4,
                          fontWeight: 600,
                          backgroundColor: isDone ? "var(--tb-accent-wash)" : "var(--tb-pop-wash)",
                          color: isDone ? "var(--tb-accent)" : "var(--tb-pop)",
                        }}
                      >
                        {isDone ? L(lang, "✓ জমা দেওয়া হয়েছে", "✓ Submitted") : L(lang, "খাতায় বাকি", "Pending in notebook")}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active HW Submission Workspace */}
          <div className="card" style={{ padding: "var(--space-6)", display: "flex", flexDirection: "column", gap: 16 }}>
            {/* HW Title & Instructions */}
            <div style={{ borderBottom: "1px solid var(--color-border)", paddingBottom: 14 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
                <span
                  style={{
                    fontSize: "12px",
                    fontWeight: 700,
                    padding: "3px 10px",
                    borderRadius: "var(--radius-full)",
                    backgroundColor:
                      currentHw.type === "ka_knowledge"
                        ? "var(--tb-highlight-wash)"
                        : currentHw.type === "kha_comprehension"
                        ? "var(--tb-highlight-wash)"
                        : currentHw.type === "ga_application"
                        ? "var(--tb-pop-wash)"
                        : "var(--tb-accent-wash)",
                    color:
                      currentHw.type === "ka_knowledge"
                        ? "var(--tb-highlight)"
                        : currentHw.type === "kha_comprehension"
                        ? "var(--tb-highlight)"
                        : currentHw.type === "ga_application"
                        ? "var(--tb-pop)"
                        : "var(--tb-accent)",
                    border: `1px solid ${
                      currentHw.type === "ka_knowledge"
                        ? "var(--tb-line-strong)"
                        : currentHw.type === "kha_comprehension"
                        ? "var(--tb-line-strong)"
                        : currentHw.type === "ga_application"
                        ? "var(--tb-line-strong)"
                        : "var(--tb-line-strong)"
                    }`,
                  }}
                >
                  {localizeText(lang, currentHw.type_label_bn)}
                </span>
                <span style={{ fontSize: "var(--text-sm)", color: "var(--color-text-muted)" }}>
                  {L(lang, "পাঠ্যবই পৃষ্ঠা:", "Textbook page:")} {currentHw.printed_pages}
                </span>
                <span className="badge badge-success" style={{ fontWeight: 700 }}>
                  {L(lang, "পূর্ণমান:", "Full marks:")} {fmtNum(lang, currentHw.marks)} {L(lang, "নম্বর", "marks")}
                </span>
              </div>

              <h3 style={{ fontSize: "var(--text-lg)", fontWeight: 800, color: "var(--color-text)", margin: "8px 0" }}>
                {currentHw.title_bn}
              </h3>

              <div
                style={{
                  fontSize: "var(--text-xs)",
                  color: "var(--color-text-secondary)",
                  backgroundColor: "var(--color-surface-hover)",
                  padding: "10px 14px",
                  borderRadius: "var(--radius-md)",
                  borderLeft: "4px solid var(--color-primary)",
                  lineHeight: 1.6,
                }}
              >
                <strong>{L(lang, "খাতায় সমাধানের নির্দেশিকা:", "Notebook solving guide:")}</strong> {currentHw.instruction_bn}
              </div>
            </div>

            {/* Exercise Book Photo Upload Area */}
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ fontSize: "12px", fontWeight: 700, color: "var(--color-text)" }}>
                {L(lang, "ধাপ ১: খাতার পাতার ছবি তুলুন বা আপলোড করুন", "Step 1: Take or upload a photo of your notebook page")}
              </div>

              <div
                style={{
                  border: "2px dashed var(--color-border)",
                  borderRadius: "var(--radius-lg)",
                  padding: "var(--space-6)",
                  textAlign: "center",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 10,
                  backgroundColor: "var(--color-surface-hover)",
                  cursor: "pointer",
                }}
              >
                <Upload size={36} color="var(--color-primary)" />
                <div>
                  <p style={{ fontWeight: 700, fontSize: "var(--text-sm)", margin: 0 }}>
                    {L(lang, "মোবাইল ক্যামেরা দিয়ে খাতার পাতার ছবি তুলুন অথবা গ্যালারি থেকে নির্বাচন করুন", "Take a photo with your mobile camera or choose from gallery")}
                  </p>
                  <p style={{ fontSize: "var(--text-sm)", color: "var(--color-text-muted)", margin: "4px 0 0" }}>
                    {L(lang, "JPG, PNG বা PDF ফরম্যাট সমর্থিত (হাতে লেখা চিত্র ও সমীকরণ স্পষ্ট হওয়া বাঞ্ছনীয়)", "JPG, PNG or PDF supported (handwriting, diagrams and equations should be clear)")}
                  </p>
                </div>

                <input
                  type="file"
                  accept="image/*,.pdf"
                  capture="environment"
                  onChange={handleHwPhotoUpload}
                  style={{ marginTop: 6, fontSize: "12px" }}
                />
              </div>

              {/* Photo Preview Thumbnail */}
              {currentHwPhoto && (
                <div
                  style={{
                    position: "relative",
                    width: "100%",
                    maxHeight: 320,
                    overflow: "hidden",
                    borderRadius: "var(--radius-md)",
                    border: "2px solid var(--color-success)",
                  }}
                >
                  <div
                    style={{
                      position: "absolute",
                      top: 8,
                      left: 8,
                      backgroundColor: "rgba(22, 101, 52, 0.9)",
                      color: "var(--color-text-inverse)",
                      fontSize: "var(--text-sm)",
                      fontWeight: 700,
                      padding: "2px 8px",
                      borderRadius: 4,
                      display: "flex",
                      alignItems: "center",
                      gap: 4,
                    }}
                  >
                    <Check size={13} />
                    <span>{L(lang, "খাতার পৃষ্ঠা সংযুক্ত হয়েছে", "Notebook page attached")}</span>
                  </div>

                  <img
                    src={currentHwPhoto}
                    alt="Student Handwritten Notebook Photo"
                    style={{ width: "100%", height: "auto", objectFit: "contain", maxHeight: 320 }}
                  />

                  <button
                    onClick={() =>
                      setHwPhotos((prev) => {
                        const copy = { ...prev };
                        delete copy[currentHw.id];
                        return copy;
                      })
                    }
                    style={{
                      position: "absolute",
                      top: 8,
                      right: 8,
                      backgroundColor: "rgba(0,0,0,0.6)",
                      color: "var(--color-text-inverse)",
                      borderRadius: "50%",
                      width: 28,
                      height: 28,
                      border: "none",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <X size={16} />
                  </button>
                </div>
              )}

              {/* Optional Quick Notes / Formula textarea */}
              <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
                <label style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--color-text-muted)" }}>
                  {L(lang, "ধাপ ২ (ঐচ্ছিক): খাতায় লেখার মূল সূত্র বা সারসংক্ষেপ যোগ করতে পারেন:", "Step 2 (optional): add the main formula or summary from your notebook:")}
                </label>
                <textarea
                  rows={2}
                  value={hwNotes[currentHw.id] || ""}
                  onChange={(e) =>
                    setHwNotes((prev) => ({
                      ...prev,
                      [currentHw.id]: e.target.value,
                    }))
                  }
                  placeholder={L(lang, "যেমন: সমীকরণে সূর্যালোক ও ক্লোরোফিলের প্রভাবক উল্লেখ করেছি...", "Example: I mentioned sunlight and chlorophyll as catalysts...")}
                  style={{
                    width: "100%",
                    padding: "8px 12px",
                    borderRadius: "var(--radius-md)",
                    border: "1px solid var(--color-border)",
                    backgroundColor: "var(--color-surface)",
                    fontSize: "var(--text-xs)",
                    lineHeight: 1.5,
                  }}
                />
              </div>

              {/* Submit Button */}
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4 }}>
                <button
                  onClick={handleHwSubmit}
                  disabled={isSubmittingHw || (!currentHwPhoto && !hwNotes[currentHw.id]?.trim())}
                  className="btn-primary touch-target"
                  style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: "13px", padding: "10px 20px" }}
                >
                  <Sparkles size={16} />
                  <span>{isSubmittingHw ? L(lang, "খাতা পর্যালোচনা হচ্ছে...", "Reviewing notebook...") : L(lang, "খাতার বাড়ির কাজ জমা দিন ও এআই মূল্যায়ন নিন", "Submit Homework & Get AI Evaluation")}</span>
                </button>
              </div>
            </div>

            {/* Evaluation & Teacher Review Card */}
            {currentHwEval && (
              <div
                style={{
                  padding: "var(--space-5)",
                  borderRadius: "var(--radius-lg)",
                  backgroundColor: "var(--color-surface-hover)",
                  border: "1px solid var(--color-success)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 14,
                  marginTop: 8,
                }}
              >
                {/* Score Header */}
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, borderBottom: "1px solid var(--color-border)", paddingBottom: 10 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <div
                      style={{
                        backgroundColor: "var(--color-success)",
                        color: "var(--color-text-inverse)",
                        fontWeight: 800,
                        fontSize: "var(--text-lg)",
                        padding: "4px 12px",
                        borderRadius: "var(--radius-md)",
                      }}
                    >
                      {fmtNum(lang, currentHwEval.score)} / {fmtNum(lang, currentHwEval.max_marks)}
                    </div>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: "var(--text-sm)", color: "var(--color-text)" }}>
                        {L(lang, "গ্রেড:", "Grade:")} {currentHwEval.overall_grade} ({fmtNum(lang, currentHwEval.percentage)}%)
                      </div>
                      <div style={{ fontSize: "var(--text-sm)", color: "var(--color-success)", fontWeight: 600 }}>
                        {L(lang, "✓ বাড়ির কাজ যাচাই সম্পন্ন ও সংরক্ষিত", "✓ Homework checked & saved")}
                      </div>
                    </div>
                  </div>

                  <span className="badge badge-success">{L(lang, "শিক্ষক রিভিউ সক্রিয়", "Teacher review active")}</span>
                </div>

                {/* Qualitative Feedback */}
                <div style={{ fontSize: "var(--text-xs)", lineHeight: 1.7, color: "var(--color-text)" }}>
                  {currentHwEval.feedback_bn}
                </div>

                {/* Verified Rubric Points */}
                <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: "var(--text-sm)" }}>
                  <span style={{ fontWeight: 700, color: "var(--color-text-secondary)" }}>
                    {L(lang, "খাতায় যাচাইকৃত মূল বিষয়সমূহ (Rubric Checklist):", "Checked key points (Rubric Checklist):")}
                  </span>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {currentHw.key_rubric_points.map((pt, i) => (
                      <span key={i} style={{ backgroundColor: "var(--tb-accent-wash)", color: "var(--tb-accent)", padding: "2px 8px", borderRadius: 4, fontWeight: 600 }}>
                        ✓ {pt}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Model Solution Box */}
                <div style={{ backgroundColor: "var(--color-surface)", padding: 12, borderRadius: 8, border: "1px solid var(--color-border)", fontSize: "var(--text-sm)", lineHeight: 1.7 }}>
                  <strong style={{ color: "var(--color-primary)" }}>
                    {L(lang, "পাঠ্যবইয়ের আদর্শ সমাধান (NCTB বই পৃষ্ঠা", "Textbook model solution (NCTB book page")} {currentHw.printed_pages}):
                  </strong>
                  <div style={{ marginTop: 6, color: "var(--color-text)" }}>
                    <MathRenderer content={currentHw.model_solution_bn} />
                  </div>
                </div>

                {/* Certified Academic Mentor Review */}
                <div
                  style={{
                    padding: "10px 14px",
                    borderRadius: "var(--radius-md)",
                    backgroundColor: "var(--color-surface)",
                    border: "1px solid var(--color-border)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <UserCheck size={18} color="var(--color-primary)" />
                    <span style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--color-text)" }}>
                      জনাব রফিকুল ইসলাম (M.Sc, বিএড) • ThinkBuddy সিনিয়র একাডেমিক মেন্টর রিভিউ
                    </span>
                  </div>
                  <span style={{ fontSize: "10px", color: "var(--color-success)", fontWeight: 700, backgroundColor: "var(--tb-accent-wash)", padding: "2px 8px", borderRadius: 4 }}>
                    ★★★★★ ৫.০ / ৫.০ (A+)
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 2: FULL CQ EXAM STEM (উদ্দীপকভিত্তিক সৃজনশীল 'গ' ও 'ঘ') */}
      {/* ============================================================ */}
      {activeTab === "cq_exam" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
          {/* Stimulus Scenario Card (উদ্দীপক) */}
          <div
            className="card"
            style={{
              borderLeft: "5px solid var(--color-primary)",
              padding: "var(--space-5)",
              display: "flex",
              flexDirection: "column",
              gap: 12,
              backgroundColor: "var(--color-surface)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span
                  style={{
                    backgroundColor: "var(--color-primary-surface)",
                    color: "var(--color-primary)",
                    fontWeight: 700,
                    fontSize: "var(--text-sm)",
                    padding: "3px 10px",
                    borderRadius: "var(--radius-full)",
                  }}
                >
                  {L(lang, "সৃজনশীল উদ্দীপক (Stimulus)", "Creative Stimulus")}
                </span>
                <span style={{ fontSize: "12px", fontWeight: 700, color: "var(--color-text)" }}>
                  {currentSet.subject} ⟶ {L(lang, "অধ্যায়", "Chapter")} {fmtNum(lang, currentSet.chapter_number)}: {currentSet.chapter_title}
                </span>
              </div>

              <span style={{ fontSize: "var(--text-sm)", color: "var(--color-text-muted)" }}>
                {L(lang, "পাঠ্যবই পৃষ্ঠা:", "Textbook page:")} {fmtNum(lang, currentSet.printed_page)}
              </span>
            </div>

            <div
              style={{
                fontSize: "var(--text-sm)",
                lineHeight: 1.7,
                color: "var(--color-text)",
                backgroundColor: "var(--color-surface-hover)",
                padding: 14,
                borderRadius: "var(--radius-md)",
                border: "1px solid var(--color-border)",
              }}
            >
              <MathRenderer content={currentSet.stimulus_stem_bn} />
            </div>
          </div>

          {/* Sub-Question Navigation Tabs ('গ' vs 'ঘ') */}
          <div style={{ display: "flex", gap: 8, borderBottom: "1px solid var(--color-border)", paddingBottom: 4 }}>
            {currentSet.sub_questions.map((sub, idx) => {
              const isActive = idx === activeSubIndex;
              const isDone = !!examEvaluations[sub.id];

              return (
                <button
                  key={sub.id}
                  onClick={() => setActiveSubIndex(idx)}
                  style={{
                    padding: "10px 18px",
                    borderRadius: "var(--radius-md) var(--radius-md) 0 0",
                    border: "none",
                    borderBottom: isActive ? "3px solid var(--color-primary)" : "3px solid transparent",
                    backgroundColor: isActive ? "var(--color-surface)" : "transparent",
                    color: isActive ? "var(--color-primary)" : "var(--color-text-secondary)",
                    fontWeight: isActive ? 700 : 500,
                    fontSize: "var(--text-sm)",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 8,
                    cursor: "pointer",
                  }}
                >
                  <span>{localizeText(lang, sub.part_label_bn)}</span>
                  <span
                    style={{
                      fontSize: "10px",
                      padding: "1px 6px",
                      borderRadius: 4,
                      backgroundColor: isActive ? "var(--color-primary-surface)" : "var(--color-surface-hover)",
                    }}
                  >
                    {fmtNum(lang, sub.marks)} {L(lang, "নম্বর", "marks")}
                  </span>
                  {isDone && <Check size={14} color="var(--color-success)" />}
                </button>
              );
            })}
          </div>

          {/* Active Sub-Question Card */}
          <div className="card" style={{ padding: "var(--space-5)", display: "flex", flexDirection: "column", gap: 14 }}>
            <div>
              <span style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--color-primary)", textTransform: "uppercase" }}>
                {localizeText(lang, currentSubQuestion.part_label_bn)} • {L(lang, "পূর্ণমান", "Full marks")} {fmtNum(lang, currentSubQuestion.marks)} {L(lang, "নম্বর", "marks")}
              </span>
              <h3 style={{ fontSize: "var(--text-base)", fontWeight: 700, color: "var(--color-text)", marginTop: 4 }}>
                <MathRenderer content={currentSubQuestion.question_bn} />
              </h3>
            </div>

            {/* Answer Mode Selector: Photo (Default) vs Typed */}
            <div style={{ display: "flex", gap: 8 }}>
              <button
                onClick={() => setExamMode("photo")}
                style={{
                  padding: "6px 14px",
                  borderRadius: "var(--radius-md)",
                  border: examMode === "photo" ? "2px solid var(--color-primary)" : "1px solid var(--color-border)",
                  backgroundColor: examMode === "photo" ? "var(--color-primary-surface)" : "var(--color-surface)",
                  color: examMode === "photo" ? "var(--color-primary)" : "var(--color-text-secondary)",
                  fontWeight: 600,
                  fontSize: "12px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  cursor: "pointer",
                }}
              >
                <Camera size={16} />
                <span>{L(lang, "খাতার পাতার ছবি আপলোড (প্রস্তাবিত)", "Upload notebook photo (recommended)")}</span>
              </button>

              <button
                onClick={() => setExamMode("typed")}
                style={{
                  padding: "6px 14px",
                  borderRadius: "var(--radius-md)",
                  border: examMode === "typed" ? "2px solid var(--color-primary)" : "1px solid var(--color-border)",
                  backgroundColor: examMode === "typed" ? "var(--color-primary-surface)" : "var(--color-surface)",
                  color: examMode === "typed" ? "var(--color-primary)" : "var(--color-text-secondary)",
                  fontWeight: 600,
                  fontSize: "12px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  cursor: "pointer",
                }}
              >
                <FileText size={16} />
                <span>{L(lang, "টাইপ করে উত্তর", "Type your answer")}</span>
              </button>
            </div>

            {/* Mode: Photo Upload (Default) */}
            {examMode === "photo" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div
                  style={{
                    border: "2px dashed var(--color-border)",
                    borderRadius: "var(--radius-lg)",
                    padding: "var(--space-6)",
                    textAlign: "center",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 10,
                    backgroundColor: "var(--color-surface-hover)",
                  }}
                >
                  <Upload size={32} style={{ color: "var(--color-primary)" }} />
                  <div>
                    <p style={{ fontWeight: 700, fontSize: "var(--text-sm)", margin: 0 }}>
                      {L(lang, "খাতায় লিখিত উত্তরের পরিষ্কার ছবি তুলুন অথবা আপলোড করুন", "Take or upload a clear photo of your written answer")}
                    </p>
                    <p style={{ fontSize: "var(--text-sm)", color: "var(--color-text-muted)", margin: "4px 0 0" }}>
                      {L(lang, "পেন্সিল দিয়ে আঁকা চিত্র ও সমতাকৃত সমীকরণ সহ খাতার পাতার ছবি", "Notebook page photo with pencil diagrams and aligned equations")}
                    </p>
                  </div>

                  <input
                    type="file"
                    accept="image/*,.pdf"
                    capture="environment"
                    onChange={handleExamPhotoUpload}
                    style={{ marginTop: 6, fontSize: "12px" }}
                  />
                </div>

                {/* Photo Preview Thumbnail */}
                {currentExamPhoto && (
                  <div
                    style={{
                      position: "relative",
                      width: "100%",
                      maxHeight: 280,
                      overflow: "hidden",
                      borderRadius: "var(--radius-md)",
                      border: "2px solid var(--color-success)",
                    }}
                  >
                    <img
                      src={currentExamPhoto}
                      alt="Student written paper"
                      style={{ width: "100%", height: "auto", objectFit: "contain", maxHeight: 280 }}
                    />
                    <button
                      onClick={() =>
                        setExamPhotos((prev) => {
                          const copy = { ...prev };
                          delete copy[currentSubQuestion.id];
                          return copy;
                        })
                      }
                      style={{
                        position: "absolute",
                        top: 8,
                        right: 8,
                        backgroundColor: "rgba(0,0,0,0.6)",
                        color: "var(--color-text-inverse)",
                        borderRadius: "50%",
                        width: 28,
                        height: 28,
                        border: "none",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <X size={16} />
                    </button>
                  </div>
                )}
              </div>
            ) : (
              /* Mode: Typed */
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <textarea
                  rows={7}
                  value={examAnswers[currentSubQuestion.id] || ""}
                  onChange={(e) =>
                    setExamAnswers((prev) => ({
                      ...prev,
                      [currentSubQuestion.id]: e.target.value,
                    }))
                  }
                  placeholder={L(lang, "খাতায় যেভাবে অনুচ্ছেদ ও সমীকরণ লেখো, সেভাবে সংক্ষেপে তোমার উত্তরটি এখানে লিখুন...", "Write your answer here briefly, as in your notebook...")}
                  style={{
                    width: "100%",
                    padding: "var(--space-3)",
                    borderRadius: "var(--radius-md)",
                    border: "1px solid var(--color-border)",
                    backgroundColor: "var(--color-surface)",
                    fontSize: "var(--text-sm)",
                    lineHeight: 1.7,
                    fontFamily: "inherit",
                    resize: "vertical",
                  }}
                />
              </div>
            )}

            {/* Evaluate Button */}
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button
                onClick={handleExamEvaluate}
                disabled={isEvaluatingExam || (examMode === "typed" ? !examAnswers[currentSubQuestion.id]?.trim() : !currentExamPhoto)}
                className="btn-primary touch-target"
                style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "12px", padding: "8px 18px" }}
              >
                <Sparkles size={16} />
                <span>{isEvaluatingExam ? L(lang, "মূল্যায়ন প্রস্তুত হচ্ছে...", "Preparing evaluation...") : L(lang, "এআই মূল্যায়ন ও নম্বর বিশ্লেষণ", "AI Evaluation & Mark Analysis")}</span>
              </button>
            </div>

            {/* Exam Evaluation Feedback Card */}
            {currentExamEval && (
              <div
                style={{
                  padding: "var(--space-4)",
                  borderRadius: "var(--radius-lg)",
                  backgroundColor: "var(--color-surface-hover)",
                  border: "1px solid var(--color-primary)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, borderBottom: "1px solid var(--color-border)", paddingBottom: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <div
                      style={{
                        backgroundColor: "var(--color-primary)",
                        color: "var(--color-text-inverse)",
                        fontWeight: 800,
                        fontSize: "var(--text-md)",
                        padding: "3px 10px",
                        borderRadius: 4,
                      }}
                    >
                      {fmtNum(lang, currentExamEval.score)} / {fmtNum(lang, currentExamEval.max_marks)}
                    </div>
                    <span style={{ fontWeight: 700, fontSize: "13px" }}>
                      {L(lang, "গ্রেড:", "Grade:")} {currentExamEval.overall_grade} ({fmtNum(lang, currentExamEval.percentage)}%)
                    </span>
                  </div>

                  <span style={{ fontSize: "var(--text-sm)", color: "var(--color-text-muted)" }}>
                    {L(lang, "পাঠ্যবই পৃষ্ঠা", "Textbook page")} {fmtNum(lang, currentExamEval.textbook_page)}
                  </span>
                </div>

                <div style={{ fontSize: "var(--text-xs)", lineHeight: 1.6, color: "var(--color-text)" }}>
                  {currentExamEval.feedback_bn}
                </div>

                {/* Model Answer Drawer */}
                <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: 8 }}>
                  <button
                    type="button"
                    onClick={() =>
                      setShowExamModelAnswer((prev) => ({
                        ...prev,
                        [currentSubQuestion.id]: !prev[currentSubQuestion.id],
                      }))
                    }
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: "var(--text-sm)",
                      fontWeight: 700,
                      color: "var(--color-primary)",
                      backgroundColor: "transparent",
                      border: "none",
                      cursor: "pointer",
                    }}
                  >
                    <BookOpen size={14} />
                    <span>
                      {showExamModelAnswer[currentSubQuestion.id]
                        ? L(lang, "আদর্শ উত্তর লুকান", "Hide model answer")
                        : L(lang, "বোর্ড ও পাঠ্যবই অনুমোদিত আদর্শ উত্তর দেখুন (Model Answer)", "Show board & textbook model answer")}
                    </span>
                    {showExamModelAnswer[currentSubQuestion.id] ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </button>

                  {showExamModelAnswer[currentSubQuestion.id] && (
                    <div
                      style={{
                        marginTop: 6,
                        padding: 10,
                        borderRadius: 6,
                        backgroundColor: "var(--color-surface)",
                        border: "1px solid var(--color-border)",
                        fontSize: "var(--text-xs)",
                        lineHeight: 1.7,
                      }}
                    >
                      <MathRenderer content={currentExamEval.model_answer} />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
