"use client";

import React, { useState } from "react";

interface EmailPasswordAuthFormProps {
  role: "student" | "parent";
  // Receives the signed-in user from /api/auth/login|register so the caller
  // can enter the app immediately instead of forcing a full page reload
  // (the reload used to lose the session -- see api-client.ts).
  onSuccess: (user?: any) => void;
}

export function EmailPasswordAuthForm({ role, onSuccess }: EmailPasswordAuthFormProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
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
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if ((res.status === 503 || res.status === 504) && attempt < maxAttempts) {
        setStatusMessage(`সার্ভার চালু হচ্ছে, আবার চেষ্টা করা হচ্ছে (${attempt}/${maxAttempts})...`);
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
      setError("পাসওয়ার্ড কমপক্ষে ১০ অক্ষরের হতে হবে। (Password must be at least 10 characters.)");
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
        setError(data.error || "অনুরোধ সম্পন্ন করা যায়নি। আবার চেষ্টা করুন।");
        return;
      }
      onSuccess(data.user);
    } catch {
      setError("সার্ভারের সাথে সংযোগ করা যাচ্ছে না। কিছুক্ষণ পর আবার চেষ্টা করুন।");
    } finally {
      setLoading(false);
      setStatusMessage(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex rounded-xl bg-slate-100 p-1 text-sm font-medium">
        <button
          type="button"
          onClick={() => {
            setMode("login");
            setError(null);
          }}
          className={`flex-1 rounded-lg py-2 transition ${
            mode === "login" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
          }`}
        >
          লগইন (Login)
        </button>
        <button
          type="button"
          onClick={() => {
            setMode("register");
            setError(null);
          }}
          className={`flex-1 rounded-lg py-2 transition ${
            mode === "register" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
          }`}
        >
          নিবন্ধন (Register)
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3 text-left">
        {mode === "register" && (
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              নাম (Full Name)
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="তোমার নাম লিখো"
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none"
            />
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            ইমেইল (Email)
          </label>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@example.com"
            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            পাসওয়ার্ড (Password{mode === "register" ? " — min 10 chars" : ""})
          </label>
          <div className="relative">
            <input
              type={showPassword ? "text" : "password"}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••"
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 pr-16 text-sm focus:border-blue-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-500 hover:text-slate-800"
            >
              {showPassword ? "লুকাও" : "দেখো"}
            </button>
          </div>
        </div>

        {statusMessage && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {statusMessage}
          </p>
        )}

        {error && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-xl bg-blue-600 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:opacity-60"
        >
          {loading
            ? "অপেক্ষা করুন..."
            : mode === "login"
              ? "ইমেইল দিয়ে প্রবেশ করুন (Sign In)"
              : "অ্যাকাউন্ট তৈরি করুন (Create Account)"}
        </button>
      </form>
    </div>
  );
}
