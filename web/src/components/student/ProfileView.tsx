"use client";
import React, { useEffect, useState } from "react";
import { Language, fmtNum } from "@/lib/i18n";
import { SessionUser } from "@/lib/types";
import { csrfHeaders } from "@/lib/api-client";
import { User, GraduationCap, Target, Flame, Settings2, Users } from "lucide-react";

const card: React.CSSProperties = { background: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: 16, padding: 20 };
const row: React.CSSProperties = { display: "flex", justifyContent: "space-between", gap: 12, padding: "9px 0", borderBottom: "1px solid var(--color-border)", fontSize: 14 };

export const ProfileView: React.FC<{
  lang: Language; user: SessionUser; theme: string;
  onToggleLang: () => void; onToggleTheme: () => void; onNavigateTab: (t: string) => void;
}> = ({ lang, user, theme, onToggleLang, onToggleTheme, onNavigateTab }) => {
  const bn = lang === "bn";
  const sid = user.student_id || user.id;
  const [loop, setLoop] = useState<any>(null);
  const [noteStyle, setNoteStyle] = useState("bullet");
  const [msg, setMsg] = useState("");
  useEffect(() => {
    fetch(`/api/proxy/students/${sid}/study-loop`).then(r => r.ok ? r.json() : null).then(setLoop).catch(() => {});
    fetch(`/api/proxy/daily-notes/today`).then(r => r.ok ? r.json() : null)
      .then(j => { if (j?.style) setNoteStyle(j.style); }).catch(() => {});
  }, [sid]);
  const setup = loop?.setup || {};
  const subjects: string[] = setup.selected_subject_names || [];
  const streak = typeof window !== "undefined" ? Number(localStorage.getItem("tb_streak_days") || 0) : 0;
  const saveStyle = async (style: string) => {
    setNoteStyle(style);
    try {
      const r = await fetch(`/api/proxy/daily-notes/settings`, {
        method: "PUT", credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...(await csrfHeaders()) },
        body: JSON.stringify({ style }),
      });
      setMsg(r.ok ? (bn ? "নোটের ধরন সংরক্ষিত হয়েছে।" : "Note style saved.") : (bn ? "সংরক্ষণ করা যায়নি।" : "Could not save."));
    } catch { setMsg(bn ? "সংরক্ষণ করা যায়নি।" : "Could not save."); }
  };
  return (
    <div style={{ display: "grid", gap: 16, maxWidth: 860, margin: "0 auto" }}>
      <section style={card}>
        <h2 style={{ margin: "0 0 4px", display: "flex", gap: 8, alignItems: "center" }}><User size={20} />{bn ? "প্রোফাইল" : "Profile"}</h2>
        <p style={{ color: "var(--color-text-muted)", fontSize: 13, marginTop: 0 }}>
          {user.is_demo ? (bn ? "ডেমো শিক্ষার্থী (বিচারকদের নমুনা)" : "Demo student (judges' sample)") : (bn ? "তোমার শিক্ষার্থী প্রোফাইল" : "Your student profile")}
        </p>
        <div style={row}><span>{bn ? "নাম" : "Name"}</span><strong>{user.name}</strong></div>
        <div style={row}><span>{bn ? "শ্রেণি" : "Class"}</span><strong>{setup.class_level || user.class_level ? fmtNum(lang, setup.class_level || user.class_level) : "—"}</strong></div>
        <div style={row}><span>{bn ? "বিষয়" : "Subjects"}</span><strong style={{ textAlign: "right" }}>{subjects.length ? subjects.join(", ") : "—"}</strong></div>
        <div style={row}><span>{bn ? "প্রতিদিন পড়া" : "Daily study"}</span><strong>{setup.daily_hours ? `${fmtNum(lang, setup.daily_hours)} ${bn ? "ঘণ্টা" : "hours"}` : "—"}</strong></div>
        <div style={{ ...row, borderBottom: "none" }}><span style={{ display: "flex", gap: 6, alignItems: "center" }}><Flame size={15} />{bn ? "স্ট্রিক" : "Streak"}</span><strong>{fmtNum(lang, streak)} {bn ? "দিন" : "days"}</strong></div>
        <button className="btn-secondary touch-target" style={{ marginTop: 12 }} onClick={() => onNavigateTab("onboarding")}>
          <GraduationCap size={16} /> {bn ? "শ্রেণি/বিষয়/রুটিন বদলাও" : "Edit class / subjects / routine"}
        </button>
      </section>

      <section style={card}>
        <h3 style={{ margin: "0 0 6px", display: "flex", gap: 8, alignItems: "center" }}><Target size={18} />{bn ? "পরীক্ষার লক্ষ্য" : "Exam target"}</h3>
        <div style={row}><span>{bn ? "পরীক্ষার তারিখ" : "Exam date"}</span><strong>{setup.exam_date || "—"}</strong></div>
        <div style={row}><span>{bn ? "ফোকাস বিষয়" : "Focus subjects"}</span><strong>{(setup.focus_subjects || []).join(", ") || "—"}</strong></div>
        {setup.admission_candidate && <>
          <div style={row}><span>{bn ? "ভর্তি ট্র্যাক" : "Admission track"}</span><strong>{setup.target_track || "—"}</strong></div>
          <div style={{ ...row, borderBottom: "none" }}><span>{bn ? "লক্ষ্য বিশ্ববিদ্যালয়" : "Target university"}</span><strong>{setup.target_university || "—"}</strong></div>
        </>}
      </section>

      <section style={card}>
        <h3 style={{ margin: "0 0 10px", display: "flex", gap: 8, alignItems: "center" }}><Settings2 size={18} />{bn ? "সেটিংস" : "Settings"}</h3>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <button className="btn-secondary touch-target" onClick={onToggleLang}>{bn ? "ভাষা: বাংলা → English" : "Language: English → বাংলা"}</button>
          <button className="btn-secondary touch-target" onClick={onToggleTheme}>{bn ? `থিম: ${theme === "dark" ? "ডার্ক" : "লাইট"}` : `Theme: ${theme}`}</button>
          <label style={{ fontSize: 13 }}>{bn ? "নোটের ধরন" : "Note style"}{" "}
            <select value={noteStyle} onChange={e => saveStyle(e.target.value)} className="touch-target" style={{ padding: "8px 10px", borderRadius: 10, border: "1px solid var(--color-border)", background: "var(--color-surface)" }}>
              <option value="short">{bn ? "ছোট" : "Short"}</option>
              <option value="bullet">{bn ? "বুলেট" : "Bullet"}</option>
              <option value="example">{bn ? "উদাহরণ" : "Examples"}</option>
              <option value="simple_bn">{bn ? "সহজ বাংলা" : "Simple Bangla"}</option>
            </select>
          </label>
        </div>
        {msg && <p role="status" style={{ fontSize: 13, color: "var(--color-text-muted)" }}>{msg}</p>}
      </section>

      <section style={{ ...card, borderColor: "#bfdbfe", background: "linear-gradient(180deg, rgba(59,130,246,.08), transparent)" }}>
        <h3 style={{ margin: "0 0 6px", display: "flex", gap: 8, alignItems: "center" }}><Users size={18} />{bn ? "অভিভাবক ভিউ" : "Parent view"}</h3>
        <p style={{ fontSize: 13, color: "var(--color-text-muted)", marginTop: 0 }}>
          {bn ? "একই ইমেইল ও পাসওয়ার্ডের অ্যাকাউন্ট থেকেই অভিভাবক অগ্রগতি, কুইজের নম্বর ও রুটিন দেখতে পারবেন।" : "Parents use this same email + password account to see progress, quiz marks and routine."}
        </p>
        <button className="btn-primary touch-target" onClick={() => onNavigateTab("parent")}>{bn ? "অভিভাবক ভিউ খোলো" : "Open parent view"}</button>
      </section>
    </div>
  );
};
