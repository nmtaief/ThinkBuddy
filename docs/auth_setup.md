# ThinkBuddy Firebase Authentication Setup Guide

This document describes the manual Google Cloud & Firebase Console steps required for **Step 1 (Firebase Google Sign-In + Server Verification)**. Never commit client secrets or service account JSON files to git.

---

## 1. Firebase Project & Google Provider
1. Open [Firebase Console](https://console.firebase.google.com/) and select project **`thinkbuddy-517705`**.
2. Go to **Authentication → Sign-in method**.
3. Enable **Google** as a sign-in provider:
   - Set **Project support email** to your team/admin email.
   - Under **Web SDK configuration**, link the Web OAuth Client ID (`845445635201-5fvnnbiikk65hgpjp3febl1lm53kehg4.apps.googleusercontent.com`) and its secret from Google Cloud Console (stored only in your deployment secrets, never in git).
4. Click **Save**.

---

## 2. OAuth Consent Screen (Google Cloud Console)
1. Open [Google Cloud Console → APIs & Services → OAuth consent screen](https://console.cloud.google.com/apis/credentials/consent) for project `thinkbuddy-517705`.
2. Choose **External** (or Internal if Workspace-only) and fill in:
   - **App name:** `ThinkBuddy`
   - **User support email:** your support email
   - **Authorized domain:** `thinkbuddy-web.vercel.app` (and `firebaseapp.com`)
   - **Developer contact information:** your team email
3. Add scopes: `openid`, `email`, `profile` (and `https://www.googleapis.com/auth/drive.appdata` only when Drive backup consent is enabled).
4. If the app is in **Testing** mode, add test student/parent/admin emails under **Test users**, or click **Publish App** for production.

---

## 3. Authorized Domains (No Wildcards)
In **Firebase Console → Authentication → Settings → Authorized domains**, add **exact** hostnames only (never use `*` wildcards):
- `localhost` (local development)
- `127.0.0.1` (local emulator)
- `thinkbuddy-web.vercel.app` (Vercel production)
- Your custom production domain (if configured)

In **Google Cloud Console → Credentials → OAuth 2.0 Client IDs**, add exact **Authorized JavaScript origins**:
- `http://localhost:3000`
- `https://thinkbuddy-web.vercel.app`

And exact **Authorized redirect URIs**:
- `https://thinkbuddy-517705.firebaseapp.com/__/auth/handler`
- `https://thinkbuddy-web.vercel.app/__/auth/handler`

---

## 4. Environment Variables (`.env` / Vercel / Backend)
Set these in your backend `.env` and Vercel Project Settings (never commit real values):

### Backend (`core` / `gateway`)
```env
FIREBASE_PROJECT_ID=thinkbuddy-517705
FIREBASE_CREDENTIALS_JSON=/path/to/service-account.json
ADMIN_ALLOWLIST_EMAILS=admin@thinkbuddy.org
# Optional for local/CI emulator testing:
# FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
```

### Web (`web/.env.local` / Vercel)
```env
NEXT_PUBLIC_ENABLE_FIREBASE_AUTH=true
NEXT_PUBLIC_FIREBASE_API_KEY=<your-firebase-web-api-key>
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=thinkbuddy-517705.firebaseapp.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=thinkbuddy-517705
NEXT_PUBLIC_FIREBASE_APP_ID=<your-firebase-web-app-id>
```
