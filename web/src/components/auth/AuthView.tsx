"use client";

import React, { useState } from "react";
import { Language, translations } from "@/lib/i18n";
import { Moon, Sun, Globe } from "lucide-react";
import { Logo } from "@/components/Logo";
import { EmailPasswordAuthForm } from "@/components/auth/EmailPasswordAuthForm";
import { SessionUser } from "@/lib/types";

interface AuthViewProps {
  lang: Language;
  theme: "light" | "dark";
  onToggleLang: () => void;
  onToggleTheme: () => void;
  onLogin: (role: "student" | "parent", displayName: string) => Promise<void>;
  onGoogleSuccess?: (user: SessionUser) => void;
  onOpenFirebaseModal: () => void;
}

export const AuthView: React.FC<AuthViewProps> = ({
  lang,
  theme,
  onToggleLang,
  onToggleTheme,
  onGoogleSuccess,
}) => {
  const t = translations[lang];
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", backgroundColor: "var(--color-bg)", color: "var(--color-text)" }}>
      {isLoading && (
        <div role="status" aria-label="Loading demo" style={{ position: "fixed", inset: 0, zIndex: 9999, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16, backgroundColor: "var(--color-bg)", color: "var(--color-text)" }}>
          <Logo size={96} />
          <div aria-hidden="true" style={{ width: 36, height: 36, borderRadius: "50%", border: "4px solid var(--color-border)", borderTopColor: "var(--color-primary)", animation: "tb-spin 0.8s linear infinite" }} />
          <div style={{ fontSize: 15, fontWeight: 600, color: "var(--color-text-muted)" }}>ডেমো লোড হচ্ছে... / Loading demo...</div>
          <style>{`@keyframes tb-spin { to { transform: rotate(360deg); } }`}</style>
        </div>
      )}
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "var(--space-4) var(--space-6)", borderBottom: "1px solid var(--color-border)", backgroundColor: "var(--color-surface)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
          <Logo size={44} />
          <div>
            <div style={{ fontWeight: 800, fontSize: "var(--text-xl)" }}>{t.app.title}</div>
            <div style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>{t.app.tagline}</div>
          </div>
        </div>
        <div style={{ display: "flex", gap: "var(--space-2)" }}>
          <button onClick={onToggleLang} className="btn-secondary touch-target" style={{ display: "flex", gap: "var(--space-1)", fontSize: "var(--text-sm)" }}>
            <Globe size={16} /><span>{lang === "bn" ? "English" : "বাংলা"}</span>
          </button>
          <button onClick={onToggleTheme} className="btn-secondary touch-target" style={{ width: 44, height: 44, padding: 0 }}>
            {theme === "light" ? <Moon size={18} /> : <Sun size={18} />}
          </button>
        </div>
      </header>

      <main style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: "var(--space-6)" }}>
        <div className="card" style={{ width: "100%", maxWidth: 440, padding: "var(--space-8)", boxShadow: "var(--shadow-lg)", borderRadius: "var(--radius-xl)", backgroundColor: "var(--color-surface)" }}>
          <div style={{ textAlign: "center", marginBottom: "var(--space-6)" }}>
            <h1 style={{ fontSize: "var(--text-2xl)", fontWeight: 800 }}>
              {lang === "bn" ? "ThinkBuddy-তে স্বাগতম" : "Welcome to ThinkBuddy"}
            </h1>
            <p style={{ fontSize: "var(--text-sm)", color: "var(--color-text-muted)", marginTop: "var(--space-1)" }}>
              {lang === "bn" ? "ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করো" : "Log in with email and password"}
            </p>
          </div>

          <EmailPasswordAuthForm
            role="student"
            onSuccess={(newUser) => {
              if (onGoogleSuccess && newUser) onGoogleSuccess(newUser);
              else window.location.reload();
            }}
          />

          {process.env.NEXT_PUBLIC_DEMO_MODE === "true" && (
            <div style={{ marginTop: "var(--space-6)", padding: "var(--space-4)", borderRadius: "var(--radius-lg)", border: "1px dashed var(--color-primary)", backgroundColor: "var(--color-primary-surface)", textAlign: "center" }}>
              <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--color-primary)", marginBottom: "var(--space-2)" }}>
                {lang === "bn" ? "ডেমো লগইন (বিচারকদের জন্য)" : "Demo Login (for judges)"}
              </div>
              <button
                type="button"
                disabled={isLoading}
                onClick={async () => {
                  setIsLoading(true);
                  setError(null);
                  try {
                    const r = await fetch("/api/auth/demo", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ role: "student" }),
                    });
                    const d = await r.json().catch(() => ({}));
                    if (!r.ok) throw new Error(d.error || "Demo login failed");
                    if (onGoogleSuccess && d.user) onGoogleSuccess(d.user);
                    else window.location.reload();
                  } catch (e: unknown) {
                    setError(e instanceof Error ? e.message : "Demo login failed");
                  } finally {
                    setIsLoading(false);
                  }
                }}
                className="btn-outline touch-target"
                style={{ width: "100%", fontSize: "var(--text-sm)", fontWeight: 700 }}
              >
                {isLoading ? "..." : lang === "bn" ? "ডেমো শিক্ষার্থী হিসেবে প্রবেশ" : "Enter as Demo Student"}
              </button>
              {error && <div role="alert" style={{ marginTop: "var(--space-2)", fontSize: "var(--text-xs)", fontWeight: 600, color: "var(--color-danger, #b91c1c)" }}>{error}</div>}
            </div>
          )}
        </div>
      </main>

      <footer style={{ textAlign: "center", padding: "var(--space-4)", fontSize: "var(--text-xs)", color: "var(--color-text-muted)", borderTop: "1px solid var(--color-border)" }}>
        ThinkBuddy &copy; 2026
      </footer>
    </div>
  );
};
