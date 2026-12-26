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
  Bell,
  User,
  PanelLeftClose,
  PanelLeftOpen,
  Crown,
  X,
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
  const [showPackages, setShowPackages] = useState(false);
  useEffect(() => {
    try { setCollapsed(localStorage.getItem("tb_sidebar_collapsed") === "1"); } catch {}
  }, []);
  const toggleCollapsed = () => setCollapsed((c) => {
    try { localStorage.setItem("tb_sidebar_collapsed", c ? "0" : "1"); } catch {}
    return !c;
  });

  // Syllabus & Routine setup is NOT a sidebar panel: it opens as the
  // first-login onboarding wizard and from Plan -> Replan.
  // Quiz + Written Answer are one Practice panel.
  const studentLinks = [
    { id: "today", label: t.nav.today, icon: Calendar },
    { id: "plan", label: t.nav.plan, icon: Clock },
    { id: "revision", label: t.nav.revision, icon: RotateCcw },
    { id: "practice", label: lang === "bn" ? "অনুশীলন" : "Practice", icon: HelpCircle },
    { id: "chat", label: t.nav.chat, icon: MessageSquare },
    { id: "progress", label: t.nav.progress, icon: BarChart2 },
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
      <button
        type="button"
        data-testid="nav-subscription"
        onClick={() => setShowPackages(true)}
        title={lang === "bn" ? "সাবস্ক্রিপশন প্যাকেজ" : "Subscription packages"}
        aria-label={lang === "bn" ? "সাবস্ক্রিপশন প্যাকেজ" : "Subscription packages"}
        className="touch-target"
        style={{
          display: "flex",
          alignItems: "center",
          gap: "var(--space-3)",
          padding: "var(--space-3) var(--space-4)",
          borderRadius: 10,
          backgroundColor: "transparent",
          border: "none",
          borderLeft: "2px solid transparent",
          color: "var(--tb-muted)",
          fontWeight: 400,
          fontSize: 14.5,
          textAlign: "left",
          width: "100%",
          justifyContent: collapsed ? "center" : "flex-start",
          marginTop: "auto",
          cursor: "pointer",
        }}
      >
        <Crown size={18} />
        {!collapsed && <span>{lang === "bn" ? "সাবস্ক্রিপশন প্যাকেজ" : "Subscription"}</span>}
      </button>
      {showPackages && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lang === "bn" ? "সাবস্ক্রিপশন প্যাকেজ" : "Subscription packages"}
          onClick={() => setShowPackages(false)}
          style={{
            position: "fixed",
            inset: 0,
            backgroundColor: "rgba(0,0,0,0.45)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: "var(--color-surface)",
              color: "var(--tb-ink)",
              border: "1px solid var(--color-border)",
              borderRadius: 16,
              padding: 24,
              maxWidth: 560,
              width: "100%",
              maxHeight: "90vh",
              overflowY: "auto",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
              <h2 style={{ margin: 0, fontSize: 20 }}>
                {lang === "bn" ? "সাবস্ক্রিপশন প্যাকেজ" : "Subscription packages"}
              </h2>
              <button
                type="button"
                onClick={() => setShowPackages(false)}
                aria-label={lang === "bn" ? "বন্ধ করো" : "Close"}
                style={{ background: "none", border: "none", cursor: "pointer", color: "var(--tb-muted)", display: "flex" }}
              >
                <X size={20} />
              </button>
            </div>
            {[
              { name: "Basic", price: "৳49", bn: "সব strength/weakness ফিচার, অল্প AI ক্রেডিট", en: "All strength/weakness features, a little AI credit" },
              { name: "Pro", price: "৳149", bn: "AI দিয়ে আপলোড করা হোমওয়ার্ক রিচেক", en: "AI rechecks uploaded homework" },
              { name: "Plus", price: "৳499", bn: "আরও প্রাণবন্ত কথা বলা AI", en: "A livelier talking AI" },
            ].map((tier) => (
              <div
                key={tier.name}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 16,
                  padding: "14px 0",
                  borderTop: "1px solid var(--color-border)",
                }}
              >
                <div>
                  <div style={{ fontWeight: 600 }}>{tier.name}</div>
                  <div style={{ color: "var(--tb-muted)", fontSize: 14 }}>{lang === "bn" ? tier.bn : tier.en}</div>
                </div>
                <div style={{ fontWeight: 700, whiteSpace: "nowrap" }}>
                  {tier.price}
                  <span style={{ color: "var(--tb-muted)", fontWeight: 400, fontSize: 13 }}>
                    {lang === "bn" ? "/মাস" : "/month"}
                  </span>
                </div>
              </div>
            ))}
            <p style={{ color: "var(--tb-muted)", fontSize: 14, marginBottom: 0 }}>
              {lang === "bn"
                ? "পেইড সাবস্ক্রিপশন এখনো চালু হয়নি—শীঘ্রই আসছে। ডেমো ও ফ্রি অ্যাকাউন্ট এখনই খোলা আছে।"
                : "Paid subscription is not available yet—coming soon. The demo and free account are open now."}
            </p>
          </div>
        </div>
      )}
    </aside>
  );
};
