"use client";

import { initializeApp, getApps, getApp, FirebaseApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  connectAuthEmulator,
  Auth,
} from "firebase/auth";

let cachedAuth: Auth | null = null;

function getFirebaseConfig() {
  return {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "",
    authDomain:
      process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ||
      `${process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "thinkbuddy-517705"}.firebaseapp.com`,
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "thinkbuddy-517705",
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "",
  };
}

export function getFirebaseAuth(): Auth {
  if (cachedAuth) return cachedAuth;
  const config = getFirebaseConfig();
  if (!config.apiKey) {
    throw new Error(
      "ফায়ারবেস কনফিগার করা হয়নি (NEXT_PUBLIC_FIREBASE_API_KEY অনুপস্থিত)।"
    );
  }
  const app: FirebaseApp = getApps().length ? getApp() : initializeApp(config);
  const auth = getAuth(app);

  const emulatorUrl = process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_URL;
  if (emulatorUrl && typeof window !== "undefined") {
    try {
      connectAuthEmulator(auth, emulatorUrl, { disableWarnings: true });
    } catch {
      // Ignore if already connected
    }
  }
  cachedAuth = auth;
  return auth;
}

export function mapFirebaseErrorBn(err: unknown, lang: "bn" | "en" = "bn"): string {
  const code = (err as { code?: string })?.code || "";
  if (lang === "en") {
    if (code === "auth/popup-closed-by-user") return "Sign-in popup was closed before completing.";
    if (code === "auth/network-request-failed") return "Network error. Please check your internet connection.";
    if (code === "auth/unauthorized-domain") return "This domain is not authorized in Firebase Console.";
    return err instanceof Error ? err.message : "Authentication failed.";
  }
  if (code === "auth/popup-closed-by-user") return "লগইন পপআপটি বন্ধ করা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।";
  if (code === "auth/popup-blocked") return "ব্রাউজার পপআপ ব্লক করেছে; রিডাইরেক্টের মাধ্যমে চেষ্টা করা হচ্ছে...";
  if (code === "auth/network-request-failed") return "ইন্টারনেট সংযোগে সমস্যা হয়েছে। নেটওয়ার্ক যাচাই করে আবার চেষ্টা করুন।";
  if (code === "auth/unauthorized-domain") return "এই ডোমেইনটি Firebase Console-এ অনুমোদিত নয়।";
  if (code === "auth/operation-not-allowed") return "Google সাইন-ইন Firebase Console-এ চালু করা নেই।";
  return err instanceof Error ? err.message : "সাইন-ইন ব্যর্থ হয়েছে। আবার চেষ্টা করুন।";
}

function isMobileBrowser(): boolean {
  if (typeof window === "undefined") return false;
  return window.innerWidth < 768 || /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
}

/**
 * Sign in with Google via popup on desktop, or redirect fallback on mobile / popup-blocked.
 * Returns Firebase ID token when popup completes, or null if redirect was initiated.
 */
export async function signInWithGoogleFirebase(): Promise<string | null> {
  const auth = getFirebaseAuth();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });

  if (isMobileBrowser()) {
    await signInWithRedirect(auth, provider);
    return null;
  }

  try {
    const result = await signInWithPopup(auth, provider);
    return await result.user.getIdToken();
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || "";
    if (code === "auth/popup-blocked" || code === "auth/cancelled-popup-request") {
      await signInWithRedirect(auth, provider);
      return null;
    }
    throw err;
  }
}

/**
 * Consume pending Google redirect result on page load (mobile fallback).
 */
export async function consumeGoogleRedirectIdToken(): Promise<string | null> {
  try {
    const config = getFirebaseConfig();
    if (!config.apiKey) return null;
    const auth = getFirebaseAuth();
    const result = await getRedirectResult(auth);
    if (!result?.user) return null;
    return await result.user.getIdToken();
  } catch {
    return null;
  }
}

export async function firebaseSignOut(): Promise<void> {
  try {
    const config = getFirebaseConfig();
    if (!config.apiKey) return;
    const auth = getFirebaseAuth();
    await signOut(auth);
  } catch {
    // Best-effort sign out
  }
}
