"use client";

import React, { useState } from "react";
import { Language, translations } from "@/lib/i18n";
import { UserRole } from "@/lib/types";
import {
  Calendar, RotateCcw, HelpCircle, MessageSquare, BarChart2, Users,
  Sliders, MoreHorizontal, User, Sparkles, Clock, FileText, Bell, CheckCircle, X,
} from "lucide-react";

interface BottomNavProps {
  role: UserRole;
  currentTab: string;
  onSelectTab: (tab: string) => void;
  lang: Language;
}

export const BottomNav: React.FC<BottomNavProps> = ({ role, currentTab, onSelectTab, lang }) => {
  const t = translations[lang];
  const [moreOpen, setMoreOpen] = useState(false);
  const bn = lang === "bn";

  const studentLinks = [
    { id: "today", label: t.nav.today, icon: Calendar },
    { id: "revision", label: t.nav.revision, icon: RotateCcw },
    { id: "quiz", label: t.nav.quiz, icon: HelpCircle },
    { id: "chat", label: t.nav.chat, icon: MessageSquare },
  ];
  // Phone users could not reach Syllabus & Routine, Plan or Written at
  // all (sidebar is hidden on phones): they live behind More.
  const studentMore = [
    { id: "onboarding", label: bn ? "সিলেবাস ও রুটিন" : "Syllabus & Routine", icon: Sparkles },
    { id: "plan", label: t.nav.plan, icon: Clock },
    { id: "broad-answer", label: t.nav.broadAnswer, icon: FileText },
    { id: "progress", label: t.nav.progress, icon: BarChart2 },
    { id: "profile", label: bn ? "প্রোফাইল" : "Profile", icon: User },
    { id: "parent", label: bn ? "অভিভাবক" : "Parent", icon: Users },
  ];

  const parentLinks = [
    { id: "children", label: t.nav.children, icon: Users },
    { id: "dashboard", label: t.nav.dashboard, icon: BarChart2 },
    { id: "study-setup", label: t.nav.studySetup, icon: Sliders },
  ];
  const parentMore = [
    { id: "suggestions", label: t.nav.suggestions, icon: Sparkles },
    { id: "auto-adjustments", label: t.nav.autoAdjustments, icon: CheckCircle },
    { id: "notifications", label: t.nav.notifications, icon: Bell },
  ];

  const links = role === "parent" ? parentLinks : studentLinks;
  const moreLinks = role === "parent" ? parentMore : studentMore;
  const moreActive = moreLinks.some((l) => l.id === currentTab);

  const pick = (id: string) => {
    setMoreOpen(false);
    onSelectTab(id);
  };

  return (
    <>
      {moreOpen && (
        <div
          role="dialog"
          aria-label={bn ? "আরও" : "More"}
          style={{
            position: "fixed", left: 12, right: 12,
            bottom: "calc(76px + env(safe-area-inset-bottom, 0px))",
            backgroundColor: "var(--color-surface)",
            border: "1px solid var(--color-border)",
            borderRadius: 16, padding: 12, zIndex: 10000,
            boxShadow: "0 12px 32px rgba(0,0,0,0.18)",
            display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8,
          }}
        >
          {moreLinks.map((link) => {
            const Icon = link.icon;
            const isActive = currentTab === link.id;
            return (
              <button
                key={link.id}
                data-testid={`bottom-nav-more-${link.id}`}
                onClick={() => pick(link.id)}
                className="touch-target"
                style={{
                  display: "flex", alignItems: "center", gap: 10,
                  padding: "12px 14px", borderRadius: 12, textAlign: "left",
                  border: "1px solid var(--color-border)",
                  backgroundColor: isActive ? "var(--color-primary-surface)" : "transparent",
                  color: isActive ? "var(--color-primary)" : "var(--color-text)",
                  fontSize: "var(--text-sm)", fontWeight: isActive ? 700 : 500,
                }}
              >
                <Icon size={19} />
                <span>{link.label}</span>
              </button>
            );
          })}
        </div>
      )}
      <nav
        className="bottom-nav-mobile"
        style={{
          position: "fixed",
          bottom: 0,
          left: 0,
          right: 0,
          backgroundColor: "var(--color-surface)",
          borderTop: "1px solid var(--color-border)",
          display: "flex",
          justifyContent: "space-around",
          alignItems: "flex-start",
          paddingTop: 8,
          height: "calc(64px + env(safe-area-inset-bottom, 0px))",
          zIndex: 9999,
          boxShadow: "none",
        }}
      >
        {links.map((link) => {
          const Icon = link.icon;
          const isActive = currentTab === link.id;
          return (
            <button
              key={link.id}
              data-testid={`bottom-nav-${link.id}`}
              onClick={() => pick(link.id)}
              className="touch-target"
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 2,
                padding: "4px 8px",
                color: isActive ? "var(--color-primary)" : "var(--color-text-muted)",
                fontSize: "var(--text-xs)",
                fontWeight: isActive ? 600 : 400,
                flex: 1,
              }}
            >
              <Icon size={19} />
              <span>{link.label}</span>
            </button>
          );
        })}
        <button
          data-testid="bottom-nav-more"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((v) => !v)}
          className="touch-target"
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 2,
            padding: "4px 8px",
            color: moreActive || moreOpen ? "var(--color-primary)" : "var(--color-text-muted)",
            fontSize: "var(--text-xs)",
            fontWeight: moreActive || moreOpen ? 600 : 400,
            flex: 1,
          }}
        >
          {moreOpen ? <X size={19} /> : <MoreHorizontal size={19} />}
          <span>{bn ? "আরও" : "More"}</span>
        </button>
      </nav>
    </>
  );
};
