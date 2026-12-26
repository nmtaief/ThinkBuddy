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
  const [dynChapter, setDynChapter] = useState<string>("");
  // Every fetched chapter set, keyed `dyn|<subject>|<chapter title>`,
  // so Homework CQ offers ALL setup chapters (audit 2026-12-26: only
  // the 4 fixed static chapters were reachable), not one per subject.
  const [dynSets, setDynSets] = useState<Record<string, BroadQuestionSet>>({});
  const [dynLoading, setDynLoading] = useState(false);
  const [dynTopics, setDynTopics] = useState<any[]>([]);

  useEffect(() => {
    if (!studentId) {
      // No setup/demo: full bank subject list (incl. the 5 subjects
      // Practice omitted) so chapters can still be picked by subject.
      const opts = QBANK_SUBJECTS.map((sub) => ({ slug: sub.slug, label: bn ? sub.bn : sub.en }));
      setDynSubjects(opts);
      setDynSubject((cur) => cur || opts[0]?.slug || "");
      return;
    }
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
  const chaptersFor = (slug: string) => {
    const seen = new Set<string>();
    return dynTopics.filter((t: any) => {
      if (String(t.subject_slug || t.subject || "") !== slug) return false;
      const title = String(t.title || "");
      if (!title || seen.has(title)) return false;
      seen.add(title);
      return true;
    });
  };
  const dynId = (slug: string, chapter: string) => `dyn|${slug}|${chapter}`;

  const fetchSet = async (slug: string, chapterTitle: string): Promise<BroadQuestionSet | null> => {
    const id = dynId(slug, chapterTitle);
    if (dynSets[id]) return dynSets[id];
    const r: any = await apiClient.getWrittenQuestions({
      subject: slug,
      classLevel: effectiveClass,
      format: "homework",
      chapter: chapterTitle || undefined,
      limit: 4,
    }).catch(() => null);
    const items = (Array.isArray(r?.items) ? r.items : []).filter((q: any) => (q.question || "").trim());
    if (!items.length) return null;
    const label =
      dynSubjects.find((x) => x.slug === slug)?.label ||
      QBANK_SUBJECTS.find((x) => x.slug === slug)?.[bn ? "bn" : "en"] ||
      slug;
    const topic = dynTopics.find(
      (t: any) => String(t.subject_slug || t.subject || "") === slug && String(t.title || "") === chapterTitle
    );
    const types = ["ka_knowledge", "kha_comprehension", "ga_application", "gha_higher_order"] as const;
    const set: BroadQuestionSet = {
      id,
      subject: label,
      subject_slug: slug,
      // Real chapter number/page only; 0 = unknown and never printed.
      chapter_number: Number(topic?.chapter_number || items[0].chapter_number || 0) || 0,
      chapter_title: String(chapterTitle || items[0].chapter || label),
      printed_page: Number(items[0].printed_page || 0) || 0,
      title_bn: label,
      stimulus_stem_bn: "",
      homework_tasks: items.slice(0, 4).map((q: any, i: number) => ({
        id: `api-hw-${q.id}`,
        hw_number: i + 1,
        type: types[i] || "ga_application",
        type_label_bn: LETTERS[i] || "",
        title_bn: String(q.question),
        marks: i + 1,
        printed_pages: q.printed_page ? String(q.printed_page) : "",
        instruction_bn: "",
        key_rubric_points: [],
        model_solution_bn: String(q.model_answer || q.explanation || ""),
      })),
      sub_questions: [],
    };
    setDynSets((prev) => ({ ...prev, [id]: set }));
    return set;
  };

  // Default chapter per subject: weakest measured, else first
  // not-started, else first chapter. Student can pick any other.
  useEffect(() => {
    if (!dynSubject) return;
    const chapters = chaptersFor(dynSubject);
    if (chapters.length && !chapters.some((t: any) => String(t.title) === dynChapter)) {
      const pick =
        chapters.find((t: any) => t.status === "weak")?.title ||
        chapters.find((t: any) => t.mark === "not_started")?.title ||
        chapters[0]?.title;
      if (pick) setDynChapter(String(pick));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dynSubject, dynTopics]);

  useEffect(() => {
    if (!dynSubject) return;
    // Wait for the default chapter pick instead of racing a
    // subject-level fetch against the chapter fetch.
    if (!dynChapter && chaptersFor(dynSubject).length) return;
    let cancelled = false;
    setDynLoading(true);
    fetchSet(dynSubject, dynChapter).then((set) => {
      if (cancelled || !set) return;
      setInstances((prev) => prev.map((inst, i) => (i === 0 ? { ...inst, setId: set.id } : inst)));
    }).finally(() => { if (!cancelled) setDynLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dynSubject, dynChapter, effectiveClass]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("tb_cq_hw_completed");
      if (saved) setSubmitted(JSON.parse(saved));
    } catch {}
  }, []);

  const setFor = (id: string): BroadQuestionSet =>
    dynSets[id] ||
    BROAD_QUESTIONS_BANK.find((s) => s.id === id) || BROAD_QUESTIONS_BANK[0];

  const pickInstanceSet = async (key: string, setId: string) => {
    setInstances((prev) => prev.map((p) => (p.key === key ? { ...p, setId } : p)));
    if (setId.startsWith("dyn|")) {
      const [, slug, ...rest] = setId.split("|");
      const set = await fetchSet(slug, rest.join("|"));
      if (!set) {
        // Honest fallback: static set, never another chapter's CQ
        // relabelled as the picked chapter.
        setInstances((prev) =>
          prev.map((p) => (p.key === key ? { ...p, setId: BROAD_QUESTIONS_BANK[0].id } : p))
        );
      }
    }
  };

  const addAdditional = async () => {
    const used = new Set(instances.map((i) => i.setId));
    // Next unused chapter: same subject first, then other subjects.
    const ordered = [
      ...chaptersFor(dynSubject).map((t: any) => ({ slug: dynSubject, title: String(t.title) })),
      ...dynSubjects
        .filter((s) => s.slug !== dynSubject)
        .flatMap((s) => chaptersFor(s.slug).map((t: any) => ({ slug: s.slug, title: String(t.title) }))),
    ];
    for (const cand of ordered) {
      const id = dynId(cand.slug, cand.title);
      if (used.has(id)) continue;
      const set = await fetchSet(cand.slug, cand.title);
      if (set) {
        setInstances((prev) => [...prev, { key: `cq-${prev.length}-${Date.now()}`, setId: set.id }]);
        return;
      }
    }
    const next =
      BROAD_QUESTIONS_BANK.find((s) => !used.has(s.id)) ||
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
                onChange={(e) => { setDynSubject(e.target.value); setDynChapter(""); }}
              >
                {dynSubjects.map((sub) => (
                  <option key={sub.slug} value={sub.slug}>{sub.label}</option>
                ))}
              </select>
            </label>
            {chaptersFor(dynSubject).length > 0 && (
              <label>
                <span>{bn ? "অধ্যায়" : "Chapter"}</span>
                <select
                  value={dynChapter}
                  aria-label={bn ? "অধ্যায় বেছে নাও" : "Choose chapter"}
                  onChange={(e) => setDynChapter(e.target.value)}
                >
                  {chaptersFor(dynSubject).map((t: any) => (
                    <option key={String(t.id || t.title)} value={String(t.title)}>
                      {t.chapter_number ? `${L(lang, "অধ্যায়", "Chapter")} ${fmtNum(lang, t.chapter_number)}: ` : ""}{t.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {dynLoading && <span>{bn ? "প্রশ্ন লোড হচ্ছে..." : "Loading questions..."}</span>}
            {!dynLoading && dynSubject && !dynSets[dynId(dynSubject, dynChapter)] && (
              <span>{bn ? "এই অধ্যায়ে ব্যাংকে প্রশ্ন নেই — অন্য অধ্যায় বা নিচের সেট বেছে নাও।" : "No bank questions for this chapter — pick another chapter or a set below."}</span>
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
                  onChange={(e) => void pickInstanceSet(inst.key, e.target.value)}
                >
                  {dynSubjects.map((sub) => {
                    const chapters = chaptersFor(sub.slug);
                    if (!chapters.length) return null;
                    return (
                      <optgroup key={sub.slug} label={sub.label}>
                        {chapters.map((t: any) => (
                          <option key={dynId(sub.slug, String(t.title))} value={dynId(sub.slug, String(t.title))}>
                            {sub.label} — {t.chapter_number ? `${L(lang, "অধ্যায়", "Chapter")} ${fmtNum(lang, t.chapter_number)}: ` : ""}{t.title}
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                  <optgroup label={bn ? "নমুনা সেট" : "Sample sets"}>
                    {BROAD_QUESTIONS_BANK.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.subject} — {L(lang, "অধ্যায়", "Chapter")} {fmtNum(lang, s.chapter_number)}: {s.chapter_title}
                      </option>
                    ))}
                  </optgroup>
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
