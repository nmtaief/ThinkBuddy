"use client";
import React, { useEffect, useState } from "react";
import { Language, fmtNum } from "@/lib/i18n";
import { SessionUser } from "@/lib/types";
import { csrfHeaders } from "@/lib/api-client";
import { User, GraduationCap, Target, Flame, Settings2, Users, LogOut } from "lucide-react";

const card: React.CSSProperties = { background: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: 16, padding: 20 };
const row: React.CSSProperties = { display: "flex", justifyContent: "space-between", gap: 12, padding: "9px 0", borderBottom: "1px solid var(--color-border)", fontSize: 14 };

export const ProfileView: React.FC<{
  lang: Language; user: SessionUser; theme: string;
  onToggleLang: () => void; onToggleTheme: () => void; onNavigateTab: (t: string) => void; onLogout?: () => void;
}> = ({ lang, user, theme, onToggleLang, onToggleTheme, onNavigateTab, onLogout }) => {
  const bn = lang === "bn";
  const sid = user.student_id || user.id;
  const [loop, setLoop] = useState<any>(null);
  const [noteStyle, setNoteStyle] = useState("bullet");
  const [msg, setMsg] = useState("");
  const [name, setName] = useState(user.name || "");
  const [group, setGroup] = useState("not_applicable");
  const [examDate, setExamDate] = useState("");
  const [focus, setFocus] = useState("");
  const [focusMsg, setFocusMsg] = useState("");
  const saveProfile = async (patch: any) => {
    try {
      const r = await fetch(`/api/proxy/students/${sid}/profile`, {
        method: "PATCH", credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...(await csrfHeaders()) },
        body: JSON.stringify(patch),
      });
      if (r.ok) setMsg(bn ? "সংরক্ষিত হয়েছে।" : "Saved.");
      else { const j = await r.json().catch(() => ({})); const reason = j?.error?.message || j?.detail?.message || j?.message; setMsg(reason || (bn ? "সংরক্ষণ করা যায়নি।" : "Could not save.")); }
      if (r.ok) setLoop((l: any) => l ? { ...l, setup: { ...l.setup, ...patch } } : l);
    } catch { setMsg(bn ? "সংরক্ষণ করা যায়নি।" : "Could not save."); }
  };
  useEffect(() => {
    fetch(`/api/proxy/students/${sid}/study-loop`).then(r => r.ok ? r.json() : null).then(j => {
      setLoop(j);
      if (j?.setup?.group) setGroup(j.setup.group);
      if (j?.setup?.exam_date) setExamDate(j.setup.exam_date);
      if (j?.setup?.focus_subjects) setFocus(j.setup.focus_subjects.join(", "));
    }).catch(() => {});
    fetch(`/api/proxy/daily-notes/today`).then(r => r.ok ? r.json() : null)
      .then(j => { if (j?.style) setNoteStyle(j.style); }).catch(() => {});
  }, [sid]);
  const setup = loop?.setup || {};
  const storedClass = typeof window !== "undefined"
    ? parseInt(localStorage.getItem("tb_class_level") || "", 10) : NaN;
  const profileClass = setup.class_level || user.class_level
    || (Number.isFinite(storedClass) ? storedClass : null);
  const profileGroup = setup.group || (user as any).group || group;
  const profileHours = setup.daily_hours
    || (typeof window !== "undefined" ? parseFloat(localStorage.getItem("tb_daily_hours") || "") || null : null);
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
        <div style={{ display: "flex", gap: 14, alignItems: "center", margin: "6px 0 12px" }}>
          <span aria-hidden style={{ width: 64, height: 64, borderRadius: "50%", border: "2px solid var(--tb-accent)", background: "var(--tb-wash)", display: "grid", placeItems: "center", fontSize: 26, fontWeight: 800 }}>{(name || "?").trim().charAt(0).toUpperCase()}</span>
          <div style={{ display: "grid", gap: 6, flex: 1, minWidth: 180 }}>
            <label style={{ fontSize: 13 }}>{bn ? "নাম" : "Name"}
              <input value={name} onChange={e => setName(e.target.value)} style={{ display: "block", width: "100%", marginTop: 4, padding: "10px 12px", borderRadius: 10, border: "1px solid var(--color-border)", fontSize: 16, background: "var(--color-surface)" }} /></label>
            <button className="btn-secondary touch-target" style={{ justifySelf: "start" }} onClick={() => name.trim() ? saveProfile({ name: name.trim() }) : setMsg(bn ? "নাম খালি রাখা যাবে না।" : "Name cannot be empty.")}>{bn ? "নাম সংরক্ষণ" : "Save name"}</button>
          </div>
        </div>
        {msg && <p role="status" style={{ fontSize: 13, fontWeight: 700, margin: "4px 0 10px" }}>{msg}</p>}
        <div style={row}><span>{bn ? "শ্রেণি" : "Class"}</span><strong>{profileClass ? fmtNum(lang, profileClass) : "—"}</strong></div>
        <div style={row}><span>{bn ? "গ্রুপ" : "Group"}</span>
          <select value={profileGroup} onChange={e => { setGroup(e.target.value); saveProfile({ group: e.target.value }); }} className="touch-target" style={{ padding: "8px 10px", borderRadius: 10, border: "1px solid var(--color-border)", background: "var(--color-surface)", fontSize: 15 }}>
            <option value="science">{bn ? "বিজ্ঞান" : "Science"}</option>
            <option value="commerce">{bn ? "ব্যবসায় শিক্ষা" : "Commerce"}</option>
            <option value="arts">{bn ? "মানবিক" : "Arts"}</option>
            <option value="not_applicable">{bn ? "প্রযোজ্য নয়" : "Not applicable"}</option>
          </select></div>
        <div style={row}><span>{bn ? "প্রতিদিন পড়া" : "Daily study"}</span><strong>{profileHours ? `${fmtNum(lang, profileHours)} ${bn ? "ঘণ্টা" : "hours"}` : "—"}</strong></div>
        <div style={{ ...row, borderBottom: "none" }}><span style={{ display: "flex", gap: 6, alignItems: "center" }}><Flame size={15} />{bn ? "স্ট্রিক" : "Streak"}</span><strong>{fmtNum(lang, streak)} {bn ? "দিন" : streak === 1 ? "day" : "days"}</strong></div>
        <button className="btn-secondary touch-target" style={{ marginTop: 12 }} onClick={() => onNavigateTab("onboarding")}>
          <GraduationCap size={16} /> {bn ? "শ্রেণি/বিষয়/রুটিন বদলাও" : "Edit class / subjects / routine"}
        </button>
      </section>

      <section style={card}>
        <h3 style={{ margin: "0 0 6px", display: "flex", gap: 8, alignItems: "center" }}><Target size={18} />{bn ? "পরীক্ষার লক্ষ্য" : "Exam target"}</h3>
        <div style={row}><span>{bn ? "পরীক্ষার তারিখ" : "Exam date"}</span>
          <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input type="date" value={examDate} onChange={e => setExamDate(e.target.value)} style={{ padding: "8px 10px", borderRadius: 10, border: "1px solid var(--color-border)", fontSize: 15, background: "var(--color-surface)" }} />
            <button className="btn-secondary touch-target" onClick={() => examDate && saveProfile({ exam_date: examDate })}>{bn ? "বদলাও" : "Edit"}</button>
          </span></div>
        <div style={row}><span>{bn ? "ফোকাস বিষয় (সর্বোচ্চ ২)" : "Focus subjects (max 2)"}</span>
          <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input value={focus} onChange={e => { setFocus(e.target.value); setFocusMsg(""); }} aria-describedby={focusMsg ? "tb-focus-error" : undefined} aria-invalid={!!focusMsg} placeholder={bn ? "গণিত, বিজ্ঞান" : "Math, Science"} style={{ padding: "8px 10px", borderRadius: 10, border: "1px solid var(--color-border)", fontSize: 15, background: "var(--color-surface)" }} />
            <button className="btn-secondary touch-target" onClick={() => { const known = ["গণিত","বিজ্ঞান","পদার্থ","রসায়ন","জীববিজ্ঞান","ইংরেজি","বাংলা","হিসাববিজ্ঞান","ফিন্যান্স","math","science","physics","chemistry","biology","english","bangla","accounting","finance"]; const vals = focus.split(",").map(x => x.trim()).filter(Boolean); if (vals.length > 2) { setFocusMsg(bn ? "সর্বোচ্চ ২টি ফোকাস বিষয় দাও।" : "Choose at most 2 focus subjects."); return; } if (vals.some(v => !known.some(k => v.toLowerCase().includes(k)))) { setFocusMsg(bn ? "ফোকাস বিষয় হিসেবে আসল বিষয়ের নাম দাও (যেমন গণিত, বিজ্ঞান)।" : "Use real subject names for focus (e.g. Math, Science)."); return; } setFocusMsg(""); saveProfile({ focus_subjects: vals }); }}>{bn ? "বদলাও" : "Edit"}</button>
          </span></div>
        {focusMsg && <p id="tb-focus-error" role="alert" style={{ fontSize: 13, fontWeight: 700, color: "#dc2626", margin: "6px 0 0" }}>{focusMsg}</p>}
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
        <a className="btn-primary touch-target" href="/parent" style={{ display: "inline-flex", alignItems: "center", textDecoration: "none" }}>{bn ? "অভিভাবক ভিউ খোলো (/parent)" : "Open parent view (/parent)"}</a>
      </section>
      {onLogout && (
        <button onClick={onLogout} className="touch-target" style={{ width: "100%", padding: "12px 16px", borderRadius: 12, background: "rgba(239,68,68,.08)", color: "#dc2626", border: "1px solid rgba(239,68,68,.25)", fontWeight: 700, display: "flex", gap: 8, alignItems: "center", justifyContent: "center" }}>
          <LogOut size={16} />{bn ? "লগ আউট" : "Log out"}
        </button>
      )}
    </div>
  );
};
