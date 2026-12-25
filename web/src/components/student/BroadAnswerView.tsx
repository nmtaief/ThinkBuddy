"use client";

import React, { useEffect, useState } from "react";
import { Language, fmtNum, L } from "@/lib/i18n";
import { MathRenderer } from "@/components/MathRenderer";
import {
  BROAD_QUESTIONS_BANK,
  BroadQuestionSet,
  CQHomeworkTask,
  evaluateCQHomeworkSubmission,
} from "@/lib/broad-questions-data";
import { Camera, Check, Plus, X } from "lucide-react";
import { apiClient } from "@/lib/api-client";
import { QBANK_SUBJECTS, storedClassLevel } from "@/lib/qbank-subjects";

const LETTERS = ["ক", "খ", "গ", "ঘ"];

/**
 * Full CQ = clean Homework CQ only.
 * One chapter, four questions (ক খ গ ঘ). Write in the notebook,
 * upload a picture beside each question, submit, see model answer.
 * "+ Additional CQ" adds another chapter's CQ below.
 */
export const BroadAnswerView: React.FC<{ lang: Language; studentId?: string; classLevel?: number }> = ({ lang, studentId, classLevel }) => {
  const bn = lang === "bn";
  // Instances so the same chapter can be practised again as additional CQ.
  const [instances, setInstances] = useState<Array<{ key: string; setId: string }>>([
    { key: "cq-0", setId: BROAD_QUESTIONS_BANK[0].id },
  ]);
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState<Record<string, boolean>>({});
  const [showModel, setShowModel] = useState<Record<string, boolean>>({});
  // Dynamic Homework CQ (user bug 2026-12-25): subjects/class from the
  // saved setup, questions from the written-question bank for that
  // class+subject. Static Class 8 sets remain only as fallback.
  const [dynSubjects, setDynSubjects] = useState<Array<{ slug: string; label: string }>>([]);
  const [dynClass, setDynClass] = useState<number | undefined>(undefined);
  const [dynSubject, setDynSubject] = useState<string>("");
  const [dynSet, setDynSet] = useState<BroadQuestionSet | null>(null);
  const [dynLoading, setDynLoading] = useState(false);
  const [dynTopics, setDynTopics] = useState<any[]>([]);

  useEffect(() => {
    if (!studentId) return;
    let cancelled = false;
    fetch(`/api/proxy/students/${studentId}/study-loop`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (cancelled || !j) return;
        const cls = j?.setup?.class_level;
        if (cls >= 6 && cls <= 13) setDynClass(cls);
        const topics = Array.isArray(j?.topics) ? j.topics : [];
        setDynTopics(topics);
        const map = new Map<string, string>();
        for (const t of topics) {
          const slug = String(t.subject_slug || t.subject || "");
          if (slug && !map.has(slug)) map.set(slug, String(t.subject || slug));
        }
        // Selected subjects ONLY when a setup exists; the full bank
        // list is fallback for no-setup/demo, never mixed in.
        if (map.size === 0) {
          for (const sub of QBANK_SUBJECTS) map.set(sub.slug, bn ? sub.bn : sub.en);
        }
        const opts = Array.from(map.entries()).map(([slug, label]) => ({ slug, label }));
        setDynSubjects(opts);
        setDynSubject((cur) => cur || opts[0]?.slug || "");
      })
      .catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studentId]);

  const effectiveClass = dynClass || classLevel || storedClassLevel();
  useEffect(() => {
    if (!dynSubject) return;
    let cancelled = false;
    setDynLoading(true);
    // Homework chapter = weakest measured chapter of this subject,
    // else first not-started gap chapter (topics arrive priority-sorted).
    const subjTopics = dynTopics.filter(
      (t: any) => String(t.subject_slug || t.subject || "") === dynSubject
    );
    const hwChapter =
      subjTopics.find((t: any) => t.status === "weak")?.title ||
      subjTopics.find((t: any) => t.mark === "not_started")?.title ||
      subjTopics[0]?.title;
    apiClient.getWrittenQuestions({
      subject: dynSubject,
      classLevel: effectiveClass,
      format: "homework",
      chapter: hwChapter ? String(hwChapter) : undefined,
      limit: 4,
    }).then((r: any) => {
      if (cancelled) return;
      const items = (Array.isArray(r?.items) ? r.items : []).filter((q: any) => (q.question || "").trim());
      if (!items.length) { setDynSet(null); return; }
      const label = dynSubjects.find((x) => x.slug === dynSubject)?.label || dynSubject;
      const types = ["ka_knowledge", "kha_comprehension", "ga_application", "gha_higher_order"] as const;
      setDynSet({
        id: `api-${dynSubject}`,
        subject: label,
        subject_slug: dynSubject,
        chapter_number: 0,
        chapter_title: String(items[0].chapter || label),
        printed_page: 0,
        title_bn: label,
        stimulus_stem_bn: "",
        homework_tasks: items.slice(0, 4).map((q: any, i: number) => ({
          id: `api-hw-${q.id}`,
          hw_number: i + 1,
          type: types[i] || "ga_application",
          type_label_bn: LETTERS[i] || "",
          title_bn: String(q.question),
          marks: i + 1,
          printed_pages: "",
          instruction_bn: "",
          key_rubric_points: [],
          model_solution_bn: String(q.model_answer || q.explanation || ""),
        })),
        sub_questions: [],
      });
      setInstances((prev) => prev.map((inst, i) => (i === 0 ? { ...inst, setId: `api-${dynSubject}` } : inst)));
    }).catch(() => { if (!cancelled) setDynSet(null); })
      .finally(() => { if (!cancelled) setDynLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dynSubject, effectiveClass, dynTopics]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("tb_cq_hw_completed");
      if (saved) setSubmitted(JSON.parse(saved));
    } catch {}
  }, []);

  const setFor = (id: string): BroadQuestionSet =>
    (dynSet && dynSet.id === id ? dynSet : undefined) ||
    BROAD_QUESTIONS_BANK.find((s) => s.id === id) || BROAD_QUESTIONS_BANK[0];

  const addAdditional = () => {
    const used = instances.map((i) => i.setId);
    const next =
      BROAD_QUESTIONS_BANK.find((s) => !used.includes(s.id)) ||
      BROAD_QUESTIONS_BANK[instances.length % BROAD_QUESTIONS_BANK.length];
    setInstances((prev) => [...prev, { key: `cq-${prev.length}-${Date.now()}`, setId: next.id }]);
  };

  const onPhoto = (taskKey: string, file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) =>
      setPhotos((p) => ({ ...p, [taskKey]: e.target?.result as string }));
    reader.readAsDataURL(file);
  };

  const submit = (taskKey: string, task: CQHomeworkTask) => {
    if (!photos[taskKey]) return;
    // Existing local rubric check (placeholder until photo grading).
    evaluateCQHomeworkSubmission(task, "", true);
    setSubmitted((prev) => {
      const next = { ...prev, [taskKey]: true, [task.id]: true };
      try {
        localStorage.setItem("tb_cq_hw_completed", JSON.stringify(next));
      } catch {}
      return next;
    });
    setShowModel((p) => ({ ...p, [taskKey]: true }));
  };

  return (
    <div className="tb-homework-cq">
      <header className="tb-homework-cq-head">
        <div>
          <h3>{bn ? "বাড়ির কাজ CQ" : "Homework CQ"}</h3>
          <p>
            {bn
              ? "খাতায় উত্তর লেখো, প্রতিটা প্রশ্নের পাশে ছবি আপলোড করো।"
              : "Write in your notebook, upload a picture beside each question."}
          </p>
        </div>
        <button type="button" className="btn-secondary touch-target tb-add-cq" onClick={addAdditional}>
          <Plus size={16} aria-hidden /> {bn ? "আরেকটা CQ" : "Additional CQ"}
        </button>
      </header>

      {dynSubjects.length > 0 && (
        <div className="card tb-homework-cq-set">
          <div className="tb-homework-cq-picker">
            <label>
              <span>{bn ? "বিষয়" : "Subject"}{effectiveClass ? ` · ${bn ? "শ্রেণি" : "Class"} ${fmtNum(lang, effectiveClass)}` : ""}</span>
              <select
                value={dynSubject}
                aria-label={bn ? "বিষয় বেছে নাও" : "Choose subject"}
                onChange={(e) => setDynSubject(e.target.value)}
              >
                {dynSubjects.map((sub) => (
                  <option key={sub.slug} value={sub.slug}>{sub.label}</option>
                ))}
              </select>
            </label>
            {dynLoading && <span>{bn ? "প্রশ্ন লোড হচ্ছে..." : "Loading questions..."}</span>}
            {!dynLoading && !dynSet && (
              <span>{bn ? "এই বিষয়ে ব্যাংকে প্রশ্ন নেই — নিচের সেট থেকে বেছে নাও।" : "No bank questions for this subject — pick a set below."}</span>
            )}
          </div>
        </div>
      )}

      {instances.map((inst, instIdx) => {
        const set = setFor(inst.setId);
        const tasks = [...set.homework_tasks]
          .sort((a, b) => a.hw_number - b.hw_number)
          .slice(0, 4);
        return (
          <section key={inst.key} className="card tb-homework-cq-set">
            <div className="tb-homework-cq-picker">
              <label>
                <span>{bn ? "বিষয় ও অধ্যায়" : "Subject & chapter"}</span>
                <select
                  value={inst.setId}
                  aria-label={bn ? "বিষয় ও অধ্যায় বেছে নাও" : "Choose subject and chapter"}
                  onChange={(e) =>
                    setInstances((prev) =>
                      prev.map((p) => (p.key === inst.key ? { ...p, setId: e.target.value } : p)),
                    )
                  }
                >
                  {dynSet && (
                    <option value={dynSet.id}>
                      {dynSet.subject} — {dynSet.chapter_title}
                    </option>
                  )}
                  {BROAD_QUESTIONS_BANK.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.subject} — {L(lang, "অধ্যায়", "Chapter")} {fmtNum(lang, s.chapter_number)}: {s.chapter_title}
                    </option>
                  ))}
                </select>
              </label>
              {instIdx > 0 && (
                <button
                  type="button"
                  className="tb-homework-cq-remove-set"
                  aria-label={bn ? "এই CQ সরাও" : "Remove this CQ"}
                  onClick={() => setInstances((prev) => prev.filter((p) => p.key !== inst.key))}
                >
                  <X size={16} aria-hidden />
                </button>
              )}
            </div>

            <ol className="tb-homework-cq-list">
              {tasks.map((task, i) => {
                const taskKey = `${inst.key}:${task.id}`;
                const photo = photos[taskKey];
                const done = !!submitted[taskKey];
                return (
                  <li key={taskKey} className="tb-homework-cq-item">
                    <span className="tb-homework-cq-letter" aria-hidden>
                      {done ? <Check size={16} /> : LETTERS[i]}
                    </span>
                    <div className="tb-homework-cq-main">
                      <p className="tb-homework-cq-question">{task.title_bn}</p>
                      <div className="tb-homework-cq-actions">
                        <label className="btn-secondary touch-target tb-upload-btn">
                          <Camera size={15} aria-hidden />
                          {photo
                            ? bn ? "ছবি বদলাও" : "Change picture"
                            : bn ? "ছবি আপলোড" : "Upload picture"}
                          <input
                            type="file"
                            accept="image/*"
                            capture="environment"
                            className="tb-upload-input"
                            aria-label={`${LETTERS[i]} — ${bn ? "ছবি আপলোড" : "Upload picture"}`}
                            onChange={(e) => onPhoto(taskKey, e.target.files?.[0])}
                          />
                        </label>
                        {photo && !done && (
                          <button
                            type="button"
                            className="btn-primary touch-target tb-upload-btn"
                            onClick={() => submit(taskKey, task)}
                          >
                            {bn ? "জমা দাও" : "Submit"}
                          </button>
                        )}
                        {done && (
                          <span className="tb-homework-cq-done">
                            <Check size={14} aria-hidden /> {bn ? "জমা হয়েছে" : "Submitted"}
                          </span>
                        )}
                      </div>
                      {photo && (
                        <div className="tb-homework-cq-preview">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={photo} alt={bn ? "খাতার ছবি" : "Notebook picture"} />
                          {!done && (
                            <button
                              type="button"
                              aria-label={bn ? "ছবি সরাও" : "Remove picture"}
                              onClick={() =>
                                setPhotos((p) => {
                                  const copy = { ...p };
                                  delete copy[taskKey];
                                  return copy;
                                })
                              }
                            >
                              <X size={15} aria-hidden />
                            </button>
                          )}
                        </div>
                      )}
                      {done && (
                        <>
                          <button
                            type="button"
                            className="tb-homework-cq-model-toggle"
                            onClick={() => setShowModel((p) => ({ ...p, [taskKey]: !p[taskKey] }))}
                          >
                            {showModel[taskKey]
                              ? bn ? "মডেল উত্তর লুকাও" : "Hide model answer"
                              : bn ? "মডেল উত্তর দেখো" : "Show model answer"}
                          </button>
                          {showModel[taskKey] && (
                            <div className="tb-homework-cq-model">
                              <MathRenderer content={task.model_solution_bn} />
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}

      <button type="button" className="btn-secondary touch-target tb-add-cq tb-add-cq-bottom" onClick={addAdditional}>
        <Plus size={16} aria-hidden /> {bn ? "আরেকটা CQ যোগ করো" : "Add another CQ"}
      </button>
    </div>
  );
};
