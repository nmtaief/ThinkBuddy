"use client";

import React, { useEffect, useRef, useState } from "react";
import { Language } from "@/lib/i18n";
import { Loader2 } from "lucide-react";
import { SessionUser } from "@/lib/types";
import { authClient } from "@/lib/auth/client";
import { setCsrfToken } from "@/lib/api-client";

interface GoogleSignInProps {
  role: "student" | "parent";
  lang: Language;
  onSuccess: (user: SessionUser) => void;
  onError?: (error: string) => void;
}

function mapAuthError(err: unknown, lang: Language): string {
  const message =
    err instanceof Error ? err.message : (err as { message?: string })?.message;
  if (message) return message;
  return lang === "bn"
    ? "গুগল সাইন-ইন ব্যর্থ হয়েছে। আবার চেষ্টা করুন।"
    : "Google sign-in failed. Please try again.";
}

export const GoogleSignIn: React.FC<GoogleSignInProps> = ({
  role,
  lang,
  onSuccess,
  onError,
}) => {
  const [isLoading, setIsLoading] = useState(false);
  const [waitNote, setWaitNote] = useState<string>("");
  const exchangedRef = useRef(false);

  const exchangeNeonToken = async (jwtToken: string) => {
    // Retry transient failures (network abort / 502 / 503 / 504): on Render
    // free tier the backend may be cold-starting (~30-60s) on first hit
    // after idle, and the BFF function may be cut off mid-request. Retrying
    // lets the exchange succeed once the backend is awake. Definitive
    // errors (401 etc.) are not retried.
    // Ride out Render free-tier cold starts (core wake can take 60-120s
    // after spin-down; each BFF attempt runs in its own serverless window).
    // Backoff keeps total gateway hits under the 20/min/IP limit; 429s are
    // never retried.
    const retryDelays = [0, 3000, 6000, 10000, 15000, 20000, 25000, 30000];
    let res: Response | null = null;
    let lastErr: unknown = null;
    for (const delay of retryDelays) {
      if (delay) {
        setWaitNote(
          lang === "bn"
            ? "সার্ভার চালু হচ্ছে — একটু অপেক্ষা করুন (প্রায় ১ মিনিট লাগতে পারে)…"
            : "Server is waking up — please wait (can take ~1 minute)…"
        );
        await new Promise((r) => setTimeout(r, delay));
      }
      try {
        res = await fetch("/api/auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            role,
            auth_provider: "neon",
            id_token: jwtToken,
          }),
        });
        const isLast = delay === retryDelays[retryDelays.length - 1];
        if (!isLast && [502, 503, 504].includes(res.status)) {
          lastErr = new Error(`HTTP ${res.status}`);
          res = null;
          continue;
        }
        break;
      } catch (err) {
        lastErr = err;
        res = null;
      }
    }
    if (!res) {
      throw lastErr instanceof Error
        ? lastErr
        : new Error(
            lang === "bn"
              ? "গুগল সাইন-ইন যাচাই ব্যর্থ হয়েছে।"
              : "Google authentication failed."
          );
    }

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(
        errData.error ||
          (lang === "bn"
            ? "গুগল সাইন-ইন যাচাই ব্যর্থ হয়েছে।"
            : "Google authentication failed.")
      );
    }

    const data = await res.json();
    if (data.csrfToken) {
      setCsrfToken(data.csrfToken);
    }
    if (data.user) {
      onSuccess(data.user);
    } else {
      throw new Error(lang === "bn" ? "অবৈধ সেশন উত্তর।" : "Invalid session response");
    }
  };

  const getNeonJwt = async (): Promise<string | null> => {
    const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
    const tokenFromResult = (r: unknown): unknown => {
      if (!r || typeof r !== "object") return null;
      const data = (r as { data?: Record<string, unknown> | null }).data;
      if (!data || typeof data !== "object") return null;
      const session = data.session as Record<string, unknown> | null | undefined;
      return data.token ?? data.access_token ?? data.accessToken ?? session?.token ?? null;
    };
    const candidates: unknown[] = [];
    try {
      const client = authClient as unknown as {
        getToken?: () => Promise<unknown>;
        getAccessToken?: () => Promise<unknown>;
      };
      if (typeof client.getToken === "function") {
        candidates.push(tokenFromResult(await client.getToken()));
      }
    } catch {}
    try {
      candidates.push(tokenFromResult(await authClient.token()));
    } catch {}
    try {
      let headerJwt: string | null = null;
      const sessionResult = await authClient.getSession({
        fetchOptions: {
          onSuccess: (ctx: { response: Response }) => {
            try {
              headerJwt = ctx.response.headers.get("set-auth-jwt");
            } catch {}
          },
        },
      } as Parameters<typeof authClient.getSession>[0]);
      candidates.push(headerJwt, tokenFromResult(sessionResult));
    } catch {}
    try {
      const client = authClient as unknown as {
        getAccessToken?: () => Promise<unknown>;
      };
      if (typeof client.getAccessToken === "function") {
        candidates.push(tokenFromResult(await client.getAccessToken()));
      }
    } catch {}
    for (const c of candidates) {
      if (typeof c === "string" && JWT_SHAPE.test(c)) return c;
    }
    return null;
  };

  // If a Neon Auth session already exists (e.g. after popup/redirect),
  // exchange it for a ThinkBuddy session once.
  useEffect(() => {
    let active = true;
    (async () => {
      if (exchangedRef.current) return;
      const { data } = await authClient.getSession().catch(() => ({ data: null }));
      if (!active || !data?.user || exchangedRef.current) return;
      exchangedRef.current = true;
      setIsLoading(true);
      try {
        const jwtToken = await getNeonJwt();
        if (jwtToken) await exchangeNeonToken(jwtToken);
      } catch (err) {
        if (onError) onError(mapAuthError(err, lang));
      } finally {
        if (active) setIsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const redirectToGoogle = async (): Promise<boolean> => {
    try {
      const res = await fetch("/api/auth/sign-in/social", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "google",
          callbackURL: `${window.location.origin}/`,
        }),
      });
      const data = await res.json().catch(() => null);
      const url = (data as { url?: string } | null)?.url;
      if (url) {
        window.location.href = url;
        return true;
      }
    } catch {}
    return false;
  };

  const handleGoogleClick = async () => {
    setIsLoading(true);
    try {
      // Mobile browsers (Android Chrome etc.) often block the OAuth popup or
      // the popup never returns a usable session. Go straight to the
      // full-page redirect flow there; the mount effect exchanges on return.
      const isMobileBrowser =
        window.matchMedia("(pointer: coarse)").matches && window.innerWidth < 900;
      if (isMobileBrowser && (await redirectToGoogle())) return;

      const popupFlow = (async () => {
        const { error } = await authClient.signIn.social({
          provider: "google",
          callbackURL: `${window.location.origin}/`,
        });
        if (error) throw error;
        exchangedRef.current = true;
        return getNeonJwt();
      })();
      const timeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("popup_timeout")), 45000)
      );
      const jwtToken = await Promise.race([popupFlow, timeout]);
      if (!jwtToken) {
        // Popup completed but produced no usable JWT (verifier/session mint
        // issue): fall back to the full-page redirect flow; on return the
        // mount effect exchanges the Neon session.
        if (await redirectToGoogle()) return;
        throw new Error(
          lang === "bn"
            ? "সেশন টোকেন পাওয়া যায়নি। আবার চেষ্টা করুন।"
            : "Session token unavailable. Please try again."
        );
      }
      await exchangeNeonToken(jwtToken);
    } catch (err: unknown) {
      if (err instanceof Error && err.message === "popup_timeout") {
        if (await redirectToGoogle()) return;
      }
      if (onError) onError(mapAuthError(err, lang));
    } finally {
      setIsLoading(false);
      setWaitNote("");
    }
  };

  return (
    <>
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
        {lang === "bn" ? "গুগল দিয়ে প্রবেশ করো (Google Sign-In)" : "Sign in with Google"}
      </span>
    </button>
    {waitNote && (
      <p role="status" className="text-center" style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 8 }}>
        {waitNote}
      </p>
    )}
  </>
  );
};
