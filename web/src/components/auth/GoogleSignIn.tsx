"use client";

import React, { useEffect, useState } from "react";
import { Language } from "@/lib/i18n";
import { Loader2, RefreshCw } from "lucide-react";
import { SessionUser } from "@/lib/types";
import {
  signInWithGoogleFirebase,
  consumeGoogleRedirectIdToken,
  mapFirebaseErrorBn,
} from "@/lib/firebase-client";

interface GoogleSignInProps {
  role: "student" | "parent";
  lang: Language;
  onSuccess: (user: SessionUser) => void;
  onError?: (error: string) => void;
}

const MAX_COLD_START_RETRIES = 3;

export const GoogleSignIn: React.FC<GoogleSignInProps> = ({
  role,
  lang,
  onSuccess,
  onError,
}) => {
  const [isLoading, setIsLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [lastIdToken, setLastIdToken] = useState<string | null>(null);

  const exchangeFirebaseToken = async (idToken: string) => {
    setLastIdToken(idToken);
    let lastErr: Error | null = null;

    for (let attempt = 1; attempt <= MAX_COLD_START_RETRIES; attempt++) {
      try {
        const res = await fetch("/api/auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            role,
            auth_provider: "firebase",
            id_token: idToken,
          }),
        });

        if (res.ok) {
          const data = await res.json();
          if (data.user) {
            setStatusMsg(null);
            onSuccess(data.user);
            return;
          }
          throw new Error(lang === "bn" ? "অবৈধ সেশন উত্তর।" : "Invalid session response");
        }

        const errData = await res.json().catch(() => ({}));
        // Never auto-retry on 4xx (including 429 rate limit or 401 invalid token)
        if (res.status < 500) {
          throw new Error(
            errData.error ||
              (lang === "bn"
                ? "গুগল সাইন-ইন যাচাই ব্যর্থ হয়েছে।"
                : "Google authentication failed.")
          );
        }

        lastErr = new Error(
          errData.error ||
            (lang === "bn"
              ? "সার্ভার চালু হচ্ছে, অনুগ্রহ করে অপেক্ষা করুন।"
              : "Server is waking up, please wait.")
        );
      } catch (err: unknown) {
        lastErr =
          err instanceof Error
            ? err
            : new Error(lang === "bn" ? "নেটওয়ার্ক ত্রুটি।" : "Network error.");
        // If it's a non-retryable client error thrown above, rethrow immediately
        if (
          lastErr.message.includes("অনেকবার চেষ্টা") ||
          lastErr.message.includes("যাচাই ব্যর্থ") ||
          lastErr.message.includes("Invalid")
        ) {
          throw lastErr;
        }
      }

      if (attempt < MAX_COLD_START_RETRIES) {
        const baseDelay = 1200 * Math.pow(2, attempt - 1);
        const jitter = Math.floor(Math.random() * 400);
        setStatusMsg(
          lang === "bn"
            ? `সার্ভার চালু হচ্ছে, আবার চেষ্টা করা হচ্ছে... (${attempt}/${MAX_COLD_START_RETRIES})`
            : `Server is waking up, retrying... (${attempt}/${MAX_COLD_START_RETRIES})`
        );
        await new Promise((r) => setTimeout(r, baseDelay + jitter));
      }
    }

    throw (
      lastErr ||
      new Error(
        lang === "bn"
          ? "সার্ভার সাড়া দিচ্ছে না। কিছুক্ষণ পর আবার চেষ্টা করুন।"
          : "Server did not respond. Please try again."
      )
    );
  };

  useEffect(() => {
    let active = true;
    consumeGoogleRedirectIdToken().then((idToken) => {
      if (active && idToken) {
        setIsLoading(true);
        exchangeFirebaseToken(idToken)
          .catch((err) => {
            setStatusMsg(null);
            if (onError) onError(mapFirebaseErrorBn(err, lang));
          })
          .finally(() => setIsLoading(false));
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleGoogleClick = async () => {
    setIsLoading(true);
    setStatusMsg(null);
    try {
      const idToken = lastIdToken || (await signInWithGoogleFirebase());
      if (idToken) {
        await exchangeFirebaseToken(idToken);
      }
    } catch (err: unknown) {
      setLastIdToken(null);
      setStatusMsg(null);
      if (onError) onError(mapFirebaseErrorBn(err, lang));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
      <button
        type="button"
        onClick={handleGoogleClick}
        disabled={isLoading}
        className="btn-outline touch-target"
        style={{
          width: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: "var(--space-2)",
          padding: "10px 16px",
          borderRadius: "var(--radius-full)",
          fontSize: "var(--text-sm)",
          fontWeight: 600,
        }}
      >
        {isLoading ? (
          <Loader2 size={18} className="animate-spin" />
        ) : (
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            />
            <path
              fill="#34A853"
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            />
            <path
              fill="#FBBC05"
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
            />
            <path
              fill="#EA4335"
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            />
          </svg>
        )}
        <span>
          {statusMsg
            ? statusMsg
            : lang === "bn"
              ? "গুগল দিয়ে প্রবেশ করো (Google Sign-In)"
              : "Sign in with Google"}
        </span>
      </button>
      {statusMsg && !isLoading && (
        <button
          type="button"
          onClick={handleGoogleClick}
          className="btn-secondary"
          style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6, fontSize: "12px" }}
        >
          <RefreshCw size={14} />
          <span>{lang === "bn" ? "আবার চেষ্টা করুন" : "Retry"}</span>
        </button>
      )}
    </div>
  );
};
