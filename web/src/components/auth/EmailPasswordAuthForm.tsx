"use client";

import React, { useState } from "react";
import { Language, L, localizeText } from "@/lib/i18n";

interface EmailPasswordAuthFormProps {
  lang?: Language;
  role: "student" | "parent";
  // Receives the signed-in user from /api/auth/login|register so the caller
  // can enter the app immediately instead of forcing a full page reload
  // (the reload used to lose the session -- see api-client.ts).
  onSuccess: (user?: any) => void;
  initialMode?: "login" | "register";
}

export function EmailPasswordAuthForm({ lang = "bn", role, onSuccess, initialMode = "login" }: EmailPasswordAuthFormProps) {
  const [mode, setMode] = useState<"login" | "register">(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submitWithColdStartRetry(url: string, payload: Record<string, unknown>) {
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let res: Response;
      try {
        res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      } catch (err) {
        if (attempt >= maxAttempts) throw err;
        setStatusMessage(lang === "bn" ? `সার্ভার চালু হচ্ছে, আবার চেষ্টা করা হচ্ছে (${attempt}/${maxAttempts})...` : `Server is starting, retrying (${attempt}/${maxAttempts})...`);
        await new Promise((r) => setTimeout(r, 2000 * attempt));
        continue;
      }

      if ((res.status === 503 || res.status === 504) && attempt < maxAttempts) {
        setStatusMessage(lang === "bn" ? `সার্ভার চালু হচ্ছে, আবার চেষ্টা করা হচ্ছে (${attempt}/${maxAttempts})...` : `Server is starting, retrying (${attempt}/${maxAttempts})...`);
        await new Promise((r) => setTimeout(r, 2000 * attempt));
        continue;
      }
      return res;
    }
    throw new Error("Upstream timeout");
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);

    if (mode === "register" && password.length < 10) {
      setError(L(lang, "পাসওয়ার্ড কমপক্ষে ১০ অক্ষরের হতে হবে।", "Password must be at least 10 characters."));
      return;
    }

    setLoading(true);
    try {
      const url = mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const payload =
        mode === "login" ? { email, password } : { name, email, password, role };
      const res = await submitWithColdStartRetry(url, payload);
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        if (data.code === "USER_NOT_FOUND") {
          setError(L(lang, "এই ইমেইলে কোনো অ্যাকাউন্ট নেই। আগে নিবন্ধন করো।", "User not found. Please register first."));
        } else {
          const msg = typeof data.error === "string" ? data.error : data.error?.message;
          setError(msg ? localizeText(lang, msg) : L(lang, "অনুরোধ সম্পন্ন করা যায়নি। আবার চেষ্টা করুন।", "The request could not be completed. Please try again."));
        }
        setLoading(false);
        setStatusMessage(null);
        return;
      }
      // Success unmounts this form as the app swaps in; don't toggle
      // loading state in the same commit as the tree swap.
      onSuccess(data.user);
    } catch {
      setError(L(lang, "সার্ভারের সাথে সংযোগ করা যাচ্ছে না। কিছুক্ষণ পর আবার চেষ্টা করুন।", "Could not connect to the server. Please try again shortly."));
      setLoading(false);
      setStatusMessage(null);
    }
  }

  return (
    <div className="space-y-4">{/* #34: login card stays white in both themes, so form colours are light-only; dark: variants made labels pale grey on white. */}
      <div className="flex rounded-xl bg-slate-100 p-1 text-base font-medium">
        <button
          type="button" aria-pressed={mode === "login"}
          onClick={() => {
            setMode("login");
            setError(null);
          }}
          className={`flex-1 rounded-lg py-2 transition ${
            mode === "login" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
          }`}
        >
          {L(lang, "লগইন", "Login")}
        </button>
        <button
          type="button" aria-pressed={mode === "register"}
          onClick={() => {
            setMode("register");
            setError(null);
          }}
          className={`flex-1 rounded-lg py-2 transition ${
            mode === "register" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
          }`}
        >
          {L(lang, "নিবন্ধন", "Register")}
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3 text-left" aria-label={mode === "login" ? L(lang, "লগইন", "Login") : L(lang, "নিবন্ধন", "Register")}>
        {mode === "register" && (
          <div>
            <label htmlFor="tb-auth-name" className="mb-1 block text-sm font-medium text-slate-700">
              {L(lang, "নাম", "Full Name")}
            </label>
            <input id="tb-auth-name" autoComplete="name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={L(lang, "তোমার নাম লিখো", "Enter your name")}
              className="w-full rounded-xl border border-slate-200 bg-white text-slate-900 px-3 py-2.5 text-base focus:border-blue-500 focus:outline-none"
            />
          </div>
        )}

        <div>
          <label htmlFor="tb-auth-email" className="mb-1 block text-sm font-medium text-slate-700">
            {L(lang, "ইমেইল", "Email")}
          </label>
          <input id="tb-auth-email" autoComplete="email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@example.com"
            className="w-full rounded-xl border border-slate-200 bg-white text-slate-900 px-3 py-2.5 text-base focus:border-blue-500 focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="tb-auth-password" className="mb-1 block text-sm font-medium text-slate-700">
            {L(lang, "পাসওয়ার্ড", "Password")}{mode === "register" ? L(lang, " — কমপক্ষে ১০ অক্ষর", " — min 10 chars") : ""}
          </label>
          <div className="relative">
            <input id="tb-auth-password" autoComplete={mode === "login" ? "current-password" : "new-password"}
              type={showPassword ? "text" : "password"}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••"
              className="w-full rounded-xl border border-slate-200 bg-white text-slate-900 px-3 py-2.5 pr-16 text-base focus:border-blue-500 focus:outline-none"
            />
            <button
              type="button" aria-pressed={showPassword}
              aria-label={showPassword ? L(lang, "পাসওয়ার্ড লুকাও", "Hide password") : L(lang, "পাসওয়ার্ড দেখো", "Show password")}
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-sm font-medium text-slate-500 hover:text-slate-800"
            >
              {showPassword ? L(lang, "লুকাও", "Hide") : L(lang, "দেখো", "Show")}
            </button>
          </div>
        </div>

        {mode === "login" && (
          <button type="button" className="text-sm font-semibold text-blue-700 underline"
            onClick={async () => {
              if (!email.trim()) { setError(L(lang, "আগে ইমেইল লিখো, তারপর পাসওয়ার্ড রিসেট চাও।", "Enter your email first, then request a reset.")); return; }
              try {
                const r = await fetch("/api/proxy/auth/password/reset-request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
                setStatusMessage(r.ok ? L(lang, "রিসেট লিংক পাঠানো হয়েছে — ইমেইল দেখো।", "Reset link sent — check your email.") : L(lang, "এখন রিসেট পাঠানো যাচ্ছে না। পরে আবার চেষ্টা করো।", "Reset email is unavailable right now. Try again later."));
              } catch { setError(L(lang, "সংযোগ করা যাচ্ছে না।", "Could not connect.")); }
            }}>
            {L(lang, "পাসওয়ার্ড ভুলে গেছো?", "Forgot password?")}
          </button>
        )}
        {statusMessage && (
          <p role="status" aria-live="polite" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            {statusMessage}
          </p>
        )}

        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-xl bg-blue-600 py-3 text-base font-semibold text-white transition hover:bg-blue-700 disabled:opacity-60"
        >
          {loading
            ? L(lang, "অপেক্ষা করুন...", "Please wait...")
            : mode === "login"
              ? L(lang, "ইমেইল দিয়ে প্রবেশ করুন", "Sign In with Email")
              : L(lang, "অ্যাকাউন্ট তৈরি করুন", "Create Account")}
        </button>
      </form>
    </div>
  );
}
