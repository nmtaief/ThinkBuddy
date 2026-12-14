"use client";

import React, { useState } from "react";
import { Language } from "@/lib/i18n";
import { SessionUser } from "@/lib/types";
import { getCsrfToken } from "@/lib/api-client";

interface ProfileViewProps {
  user: SessionUser;
  lang: Language;
  onSaved: () => void | Promise<void>;
}

const RELIGION_OPTIONS = [
  { value: "islam", bn: "ইসলাম", en: "Islam" },
  { value: "hindu", bn: "হিন্দু", en: "Hindu" },
  { value: "buddhist", bn: "বৌদ্ধ", en: "Buddhist" },
  { value: "christian", bn: "খ্রিস্টান", en: "Christian" },
  { value: "other", bn: "অন্যান্য", en: "Other" },
];

export const ProfileView: React.FC<ProfileViewProps> = ({ user, lang, onSaved }) => {
  const isBn = lang === "bn";
  const [name, setName] = useState(user.name || "");
  const [age, setAge] = useState<string>(user.age ? String(user.age) : "");
  const [religion, setReligion] = useState<string>(user.religion || "");
  const [school, setSchool] = useState<string>(user.school || "");
  const [classLevel, setClassLevel] = useState<number>(user.class_level || 8);
  const [medium, setMedium] = useState<string>(user.medium || "bn");
  const [examDate, setExamDate] = useState<string>("");
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const inputCls =
    "w-full p-3 text-xs sm:text-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800 text-slate-900 dark:text-white";
  const labelCls = "text-xs font-bold text-slate-700 dark:text-slate-300";

  const handleSave = async () => {
    setErrorMsg(null);
    setSavedMsg(null);
    if (!name.trim()) {
      setErrorMsg(isBn ? "অনুগ্রহ করে তোমার নাম দিন।" : "Please enter your full name.");
      return;
    }
    const ageValue = parseInt(age, 10);
    if (!Number.isFinite(ageValue) || ageValue < 5 || ageValue > 30) {
      setErrorMsg(isBn ? "অনুগ্রহ করে সঠিক বয়স দিন (৫-৩০)।" : "Please enter a valid age (5-30).");
      return;
    }
    if (!religion) {
      setErrorMsg(isBn ? "অনুগ্রহ করে ধর্ম নির্বাচন করো।" : "Please select your religion.");
      return;
    }
    setIsSaving(true);
    try {
      const res = await fetch("/api/proxy/students/onboarding", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(getCsrfToken() ? { "x-csrf-token": getCsrfToken() as string } : {}),
        },
        body: JSON.stringify({
          class_level: classLevel,
          medium,
          group: "general",
          school: school.trim() || null,
          name: name.trim(),
          age: ageValue,
          religion,
          selected_subject_slugs: [],
          daily_study_hours: 2.5,
          exam_name: isBn ? "অর্ধবার্ষিক পরীক্ষা (Half-Yearly Exam)" : "Half-Yearly Exam",
          exam_date: examDate || null,
          study_window_start: "18:00",
          study_window_end: "22:00",
          weekly_off_days: ["fri", "sat"],
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        let displayMessage = errText;
        try {
          const parsed = JSON.parse(errText);
          displayMessage =
            parsed?.error?.message || parsed?.message || parsed?.error?.code || errText;
        } catch {}
        throw new Error(displayMessage || `Save failed (${res.status})`);
      }
      setSavedMsg(isBn ? "প্রোফাইল সংরক্ষণ করা হয়েছে।" : "Profile saved.");
      await onSaved();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Save failed. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="w-full max-w-2xl mx-auto p-2 sm:p-4 md:p-6 space-y-6">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-5">
        <h2 className="text-lg font-black text-slate-900 dark:text-white">
          {isBn ? "আমার প্রোফাইল" : "My Profile"}
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {user.name} · {user.role}
          {user.onboarding_completed ? "" : isBn ? " · প্রোফাইল সম্পূর্ণ করুন" : " · complete your profile"}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <label className={labelCls}>{isBn ? "পুরো নাম" : "Full Name"}</label>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
          </div>
          <div className="space-y-2">
            <label className={labelCls}>{isBn ? "বয়স" : "Age"}</label>
            <input
              type="number"
              min={5}
              max={30}
              value={age}
              onChange={(e) => setAge(e.target.value)}
              className={inputCls}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <label className={labelCls}>{isBn ? "ধর্ম" : "Religion"}</label>
            <select value={religion} onChange={(e) => setReligion(e.target.value)} className={inputCls}>
              <option value="">{isBn ? "নির্বাচন করো…" : "Select religion…"}</option>
              {RELIGION_OPTIONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {isBn ? r.bn : r.en}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <label className={labelCls}>{isBn ? "স্কুলের নাম" : "School Name"}</label>
            <input type="text" value={school} onChange={(e) => setSchool(e.target.value)} className={inputCls} />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <label className={labelCls}>{isBn ? "শ্রেণি" : "Class"}</label>
            <select
              value={classLevel}
              onChange={(e) => setClassLevel(parseInt(e.target.value, 10))}
              className={inputCls}
            >
              {[6, 7, 8, 9, 10, 11, 12].map((c) => (
                <option key={c} value={c}>
                  {isBn ? `${c}ম শ্রেণি` : `Class ${c}`}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <label className={labelCls}>{isBn ? "মাধ্যম" : "Medium"}</label>
            <select value={medium} onChange={(e) => setMedium(e.target.value)} className={inputCls}>
              <option value="bn">বাংলা মাধ্যম (Bangla Medium)</option>
              <option value="en">English Version</option>
            </select>
          </div>
        </div>

        <div className="space-y-2">
          <label className={labelCls}>{isBn ? "পরীক্ষার সম্ভাব্য তারিখ" : "Target Exam Date"}</label>
          <input type="date" value={examDate} onChange={(e) => setExamDate(e.target.value)} className={inputCls} />
        </div>

        {errorMsg && (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400">
            {errorMsg}
          </p>
        )}
        {savedMsg && (
          <p role="status" className="text-xs text-emerald-600 dark:text-emerald-400">
            {savedMsg}
          </p>
        )}

        <button
          type="button"
          onClick={handleSave}
          disabled={isSaving}
          className="w-full sm:w-auto px-6 py-3 rounded-xl bg-blue-600 text-white text-sm font-bold shadow-md shadow-blue-500/25 disabled:opacity-60"
        >
          {isSaving ? "..." : isBn ? "প্রোফাইল সংরক্ষণ করো" : "Save Profile"}
        </button>
      </div>
    </div>
  );
};
