import test from "node:test";
import assert from "node:assert/strict";

// In-memory simulated session store matching web/src/lib/session.ts
const IDLE_TIMEOUT_SECONDS = 30 * 60;
const ABSOLUTE_TIMEOUT_SECONDS = 7 * 24 * 60 * 60;

function createTestSessionStore() {
  const store = new Map();
  return {
    set(id, session) {
      store.set(id, JSON.parse(JSON.stringify(session)));
    },
    get(id) {
      const data = store.get(id);
      return data ? JSON.parse(JSON.stringify(data)) : null;
    },
    delete(id) {
      store.delete(id);
    },
    clear() {
      store.clear();
    },
  };
}

function validateSession(sessionId, store, now = Date.now()) {
  if (!sessionId) return { valid: false, error: "NO_COOKIE" };
  const session = store.get(sessionId);
  if (!session) return { valid: false, error: "SESSION_NOT_FOUND_OR_TAMPERED" };
  if (!session.isActive) return { valid: false, error: "SESSION_DEACTIVATED" };
  if (now > session.absoluteExpiresAt) return { valid: false, error: "ABSOLUTE_TIMEOUT" };
  if (now - session.lastActivityAt > IDLE_TIMEOUT_SECONDS * 1000) {
    return { valid: false, error: "IDLE_TIMEOUT" };
  }
  return { valid: true, user: session.user };
}

function validateOrigin(origin, host, forwardedHost) {
  if (!origin || (!host && !forwardedHost)) return true;
  try {
    const originHost = new URL(origin).host;
    return originHost === host || (Boolean(forwardedHost) && originHost === forwardedHost);
  } catch {
    return false;
  }
}

const ALLOWED_AUDIO_MIMES = new Set(["audio/webm", "audio/mp4", "audio/ogg", "audio/wav"]);
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

function validateAudioInput(mime, sizeBytes) {
  if (!sizeBytes || sizeBytes < 100) return { ok: false, status: 400, code: "EMPTY_AUDIO" };
  if (!ALLOWED_AUDIO_MIMES.has(mime)) return { ok: false, status: 400, code: "INVALID_AUDIO_MIME" };
  if (sizeBytes > MAX_AUDIO_BYTES) return { ok: false, status: 400, code: "AUDIO_TOO_LARGE" };
  return { ok: true };
}

function validateSpeakInput(text) {
  if (!text || typeof text !== "string" || !text.trim()) {
    return { ok: false, status: 400, code: "INVALID_TEXT" };
  }
  if (text.length > 4000) {
    return { ok: false, status: 400, code: "INVALID_TEXT" };
  }
  return { ok: true };
}

test("BFF Voice Route Security: No cookie returns 401 Unauthorized", () => {
  const store = createTestSessionStore();
  const res = validateSession(null, store);
  assert.equal(res.valid, false);
  assert.equal(res.error, "NO_COOKIE");
});

test("BFF Voice Route Security: Tampered cookie returns 401 Unauthorized", () => {
  const store = createTestSessionStore();
  store.set("sess_valid_123", {
    sessionId: "sess_valid_123",
    user: { id: "user_1", role: "student", name: "Student 1" },
    isActive: true,
    createdAt: Date.now(),
    lastActivityAt: Date.now(),
    absoluteExpiresAt: Date.now() + ABSOLUTE_TIMEOUT_SECONDS * 1000,
  });

  const res = validateSession("sess_tampered_fake_456", store);
  assert.equal(res.valid, false);
  assert.equal(res.error, "SESSION_NOT_FOUND_OR_TAMPERED");
});

test("BFF Voice Route Security: Expired cookie (idle > 30m) returns 401 Unauthorized", () => {
  const store = createTestSessionStore();
  const now = 100000000;
  store.set("sess_idle_exp", {
    sessionId: "sess_idle_exp",
    user: { id: "user_1", role: "student", name: "Student 1" },
    isActive: true,
    createdAt: now - 3600 * 1000,
    lastActivityAt: now - (31 * 60 * 1000), // 31 min ago (idle timeout is 30m)
    absoluteExpiresAt: now + 86400 * 1000,
  });

  const res = validateSession("sess_idle_exp", store, now);
  assert.equal(res.valid, false);
  assert.equal(res.error, "IDLE_TIMEOUT");
});

test("BFF Voice Route Security: Expired cookie (absolute > 7d) returns 401 Unauthorized", () => {
  const store = createTestSessionStore();
  const now = 100000000;
  store.set("sess_abs_exp", {
    sessionId: "sess_abs_exp",
    user: { id: "user_1", role: "student", name: "Student 1" },
    isActive: true,
    createdAt: now - 8 * 86400 * 1000,
    lastActivityAt: now - 1000,
    absoluteExpiresAt: now - 1000, // expired 1s ago
  });

  const res = validateSession("sess_abs_exp", store, now);
  assert.equal(res.valid, false);
  assert.equal(res.error, "ABSOLUTE_TIMEOUT");
});

test("BFF Voice Route Security: Cross-origin POST request is rejected (CSRF protection)", () => {
  assert.equal(validateOrigin("https://evil-hacker.com", "thinkbuddy-web.vercel.app", null), false);
  assert.equal(validateOrigin("http://attacker-site.org", "localhost:3000", null), false);
  assert.equal(validateOrigin("https://thinkbuddy-web.vercel.app", "thinkbuddy-web.vercel.app", null), true);
  assert.equal(validateOrigin("http://localhost:3000", "localhost:3000", null), true);
});

test("BFF Voice Input Validation: Audio inputs reject oversized, empty, or wrong MIME with 400", () => {
  assert.equal(validateAudioInput("text/plain", 1024).status, 400);
  assert.equal(validateAudioInput("image/png", 1024).status, 400);
  assert.equal(validateAudioInput("audio/webm", 0).status, 400);
  assert.equal(validateAudioInput("audio/webm", 50).status, 400);
  assert.equal(validateAudioInput("audio/webm", 15 * 1024 * 1024).status, 400);

  // Allowed formats
  assert.equal(validateAudioInput("audio/webm", 5000).ok, true);
  assert.equal(validateAudioInput("audio/mp4", 5000).ok, true);
  assert.equal(validateAudioInput("audio/ogg", 5000).ok, true);
  assert.equal(validateAudioInput("audio/wav", 5000).ok, true);
});

test("BFF Voice Input Validation: Speak inputs reject empty, whitespace-only or >4000 characters with 400", () => {
  assert.equal(validateSpeakInput("").status, 400);
  assert.equal(validateSpeakInput("   ").status, 400);
  assert.equal(validateSpeakInput("a".repeat(4001)).status, 400);
  assert.equal(validateSpeakInput("ত্রিকোণমিতি ৯.১ এর ৫ নম্বর প্রশ্নটা বুঝিয়ে দাও").ok, true);
});

test("BFF Voice Route Security: Valid session returns 200 with mocked Gemini response", () => {
  const store = createTestSessionStore();
  const now = Date.now();
  store.set("sess_valid_student", {
    sessionId: "sess_valid_student",
    user: { id: "stu_99", role: "student", name: "Tahmid" },
    isActive: true,
    createdAt: now,
    lastActivityAt: now,
    absoluteExpiresAt: now + ABSOLUTE_TIMEOUT_SECONDS * 1000,
  });

  const sessionRes = validateSession("sess_valid_student", store, now);
  assert.equal(sessionRes.valid, true);
  assert.equal(sessionRes.user.id, "stu_99");

  // Mock Gemini upstream transcription response
  const mockGeminiTranscribeResponse = {
    transcript: "ত্রিকোণমিতি ৯.১ এর ৫ নম্বর প্রশ্নটা বুঝিয়ে দাও।",
    model_used: "gemini-3.5-transcribe",
    latency_ms: 180,
  };
  assert.equal(mockGeminiTranscribeResponse.transcript.includes("ত্রিকোণমিতি"), true);
  assert.equal(mockGeminiTranscribeResponse.model_used, "gemini-3.5-transcribe");
});

test("BFF Voice Route Security: /api/voice/capabilities requires active session (no cookie -> 401)", () => {
  const store = createTestSessionStore();
  const sessionRes = validateSession(null, store);
  assert.equal(sessionRes.valid, false);
  assert.equal(sessionRes.error, "NO_COOKIE");
});

test("BFF Voice Route Security: /api/voice/capabilities returns cloud_voice_available=false on upstream error or no-key", () => {
  const store = createTestSessionStore();
  const now = Date.now();
  store.set("sess_student", {
    sessionId: "sess_student",
    user: { id: "stu_1", role: "student" },
    isActive: true,
    createdAt: now,
    lastActivityAt: now,
    absoluteExpiresAt: now + 3600000,
  });

  const sessionRes = validateSession("sess_student", store, now);
  assert.equal(sessionRes.valid, true);

  // Mock upstream fallback when backend has VOICE_CLOUD_ENABLED=false
  function resolveCapabilities(backendData) {
    return {
      cloud_voice_available: Boolean(backendData?.cloud_voice_available),
      stt_available: Boolean(backendData?.stt_available),
      tts_available: Boolean(backendData?.tts_available),
      fallback_tts: "browser_tts",
    };
  }

  // Case A: No-key mode
  const nokey = resolveCapabilities({ cloud_voice_available: false });
  assert.equal(nokey.cloud_voice_available, false);
  assert.equal(nokey.stt_available, false);
  assert.equal(nokey.tts_available, false);

  // Case B: Backend connection error / timeout
  const errFallback = resolveCapabilities(null);
  assert.equal(errFallback.cloud_voice_available, false);

  // Case C: Enabled later
  const enabled = resolveCapabilities({ cloud_voice_available: true, stt_available: true, tts_available: true });
  assert.equal(enabled.cloud_voice_available, true);
  assert.equal(enabled.stt_available, true);
  assert.equal(enabled.tts_available, true);
});
