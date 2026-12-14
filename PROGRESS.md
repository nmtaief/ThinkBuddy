# ThinkBuddy Progress

## Step 1: Firebase Google Sign-In & Server Verification
- **Status:** DONE (pending PR #9 CI & merge)
- **Branch:** `feat/step1-firebase-auth`
- **Done:**
  - Removed `FakeAuthProvider` & mock JWT/dev login from `core/auth/provider.py`, `web/src/components/auth/FirebaseSignInModal.tsx`, and `web/src/app/api/auth/route.ts`.
  - Implemented `FirebaseAuthProvider` using `firebase-admin` (verifies signature, issuer, audience, expiry, revocation) + `set_firebase_custom_claims` + `ADMIN_ALLOWLIST_EMAILS`.
  - Added onboarding & Bangla consent columns (`class_level`, `medium`, `exam_type`, `consent_chat_analysis`, `consent_drive_backup`, `onboarding_completed`) to `users` via reversible Alembic migration `0030_step1_firebase_auth_onboarding.py` + `POST /v1/auth/onboarding` (core + gateway).
  - Implemented `web/src/lib/firebase-client.ts` (`signInWithPopup` + mobile `signInWithRedirect` fallback + Bangla error mapping).
  - Wrote `docs/auth_setup.md` (manual console steps, no secrets).
  - Added Step 1 gate tests in `tests/test_step1_firebase_auth.py`.
- **Assumptions:**
  - Live Firebase Auth Emulator E2E requires `FIREBASE_AUTH_EMULATOR_HOST` running in CI/local; unit/gate tests verify forged/expired/wrong-audience/401/admin-allowlist with `firebase_admin` and `TestClient`.
  - Existing privacy/export/delete endpoints in `core/privacy/` remain intact.
- **Files Touched:**
  - `pyproject.toml`, `core/common/config.py`, `core/auth/provider.py`, `core/auth/models.py`, `core/auth/router.py`, `gateway/router.py`
  - `migrations/versions/0030_step1_firebase_auth_onboarding.py`
  - `web/package.json`, `web/package-lock.json`, `web/src/lib/firebase-client.ts`, `web/src/components/auth/FirebaseSignInModal.tsx`, `web/src/app/api/auth/route.ts`
  - `docs/auth_setup.md`, `tests/test_step1_firebase_auth.py`, `PROGRESS.md`
- **Next:** Commit on `feat/step1-firebase-auth`, open PR, and verify "ThinkBuddy CI" green.
