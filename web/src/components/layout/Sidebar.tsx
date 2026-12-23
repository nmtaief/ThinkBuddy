"use client";

import React, { useEffect, useState } from "react";
import { Language, translations } from "@/lib/i18n";
import { UserRole } from "@/lib/types";
import {
  Calendar,
  Clock,
  RotateCcw,
  HelpCircle,
  MessageSquare,
  BarChart2,
  Settings,
  Users,
  Sliders,
  Sparkles,
  CheckCircle,
  FileText,
  Bell,
  User,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";

interface SidebarProps {
  role: UserRole;
  currentTab: string;
  onSelectTab: (tab: string) => void;
  lang: Language;
}

export const Sidebar: React.FC<SidebarProps> = ({ role, currentTab, onSelectTab, lang }) => {
  const t = translations[lang];
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try { setCollapsed(localStorage.getItem("tb_sidebar_collapsed") === "1"); } catch {}
  }, []);
  const toggleCollapsed = () => setCollapsed((c) => {
    try { localStorage.setItem("tb_sidebar_collapsed", c ? "0" : "1"); } catch {}
    return !c;
  });

  const studentLinks = [
    { id: "today", label: t.nav.today, icon: Calendar },
    { id: "onboarding", label: lang === "bn" ? "সিলেবাস ও পরীক্ষার রুটিন" : "Syllabus & Routine", icon: Sparkles },
    { id: "plan", label: t.nav.plan, icon: Clock },
    { id: "revision", label: t.nav.revision, icon: RotateCcw },
    { id: "quiz", label: t.nav.quiz, icon: HelpCircle },
    { id: "broad-answer", label: t.student.broadAnswerTitle || "রচনামূলক", icon: FileText },
    { id: "chat", label: t.nav.chat, icon: MessageSquare },
    { id: "progress", label: t.nav.progress, icon: BarChart2 },
    { id: "profile", label: lang === "bn" ? "প্রোফাইল" : "Profile", icon: User },
    { id: "parent", label: lang === "bn" ? "অভিভাবক ভিউ" : "Parent view", icon: Users },
  ];

  const parentLinks = [
    { id: "children", label: t.nav.children, icon: Users },
    { id: "dashboard", label: t.nav.dashboard, icon: BarChart2 },
    { id: "study-setup", label: t.nav.studySetup, icon: Sliders },
    { id: "suggestions", label: t.nav.suggestions, icon: Sparkles },
    { id: "auto-adjustments", label: t.nav.autoAdjustments, icon: CheckCircle },
    { id: "notifications", label: t.nav.notifications || "নোটিফিকেশন", icon: Bell },
  ];

  const links = role === "parent" ? parentLinks : studentLinks;

  return (
    <aside
      className={`sidebar-container${collapsed ? " is-collapsed" : ""}`}
      style={{
        width: collapsed ? 76 : 240,
        transition: "width .3s ease",
        backgroundColor: "var(--color-surface)",
        borderRight: "1px solid var(--color-border)",
        display: "flex",
        flexDirection: "column",
        padding: "24px 12px",
        flexShrink: 0,
      }}
    >
      <button
        type="button"
        onClick={toggleCollapsed}
        aria-expanded={!collapsed}
        aria-label={collapsed ? (lang === "bn" ? "সাইডবার খোলো" : "Open sidebar") : (lang === "bn" ? "সাইডবার বন্ধ করো" : "Collapse sidebar")}
        title={collapsed ? (lang === "bn" ? "সাইডবার খোলো" : "Open sidebar") : (lang === "bn" ? "সাইডবার বন্ধ করো" : "Collapse sidebar")}
        className="tb-sidebar-toggle"
      >
        {collapsed ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}
        {!collapsed && <span>{lang === "bn" ? "বন্ধ করো" : "Collapse"}</span>}
      </button>
      <nav style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
        {links.map((link) => {
          const Icon = link.icon;
          const isActive = currentTab === link.id;
          return (
            <button
              key={link.id}
              data-testid={`nav-${link.id}`}
              onClick={() => onSelectTab(link.id)}
              title={link.label}
              aria-label={link.label}
              className="touch-target"
              style={{
                display: "flex",
                alignItems: "center",
                gap: "var(--space-3)",
                padding: "var(--space-3) var(--space-4)",
                borderRadius: 10,
                backgroundColor: "transparent",
                borderLeft: isActive ? "2px solid var(--tb-accent)" : "2px solid transparent",
                color: isActive ? "var(--tb-ink)" : "var(--tb-muted)",
                fontWeight: isActive ? 600 : 400,
                fontSize: 14.5,
                textAlign: "left",
                width: "100%",
                justifyContent: collapsed ? "center" : "flex-start",
                transition: "all 0.15s ease",
              }}
            >
              <Icon size={18} />
              {!collapsed && <span>{link.label}</span>}
            </button>
          );
        })}
      </nav>
    </aside>
  );
};
