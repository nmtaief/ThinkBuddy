"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { MascotState } from "@/components/student/ThinkBuddyMascot";

export const VOICE_ERROR_MESSAGES: Record<string, string> = {
  mic_denied: "মাইক্রোফোনের অনুমতি দেওয়া হয়নি। ব্রাউজার সেটিংসে গিয়ে অনুমতি দিন।",
  offline: "ইন্টারনেট সংযোগ নেই। আপনার নেটওয়ার্ক চেক করুন।",
  rate_limited: "ভয়েস ব্যবহারের সীমা শেষ হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।",
  empty_audio: "কোনো শব্দ শোনা যায়নি। অনুগ্রহ করে স্পষ্ট করে আবার বলুন।",
  server_error: "সার্ভারে সমস্যা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।",
  unauthorized: "আপনার লগইন মেয়াদ শেষ হয়েছে। অনুগ্রহ করে আবার লগইন করুন।",
  no_bangla_voice: "এই ব্রাউজারে বাংলা কণ্ঠ সমর্থন করে না। টেক্সট পড়ুন।",
  unsupported_browser: "এই ব্রাউজারে ভয়েস সমর্থিত নয়। অনুগ্রহ করে লিখে প্রশ্ন করুন।",
  tts_unavailable: "বাডির ভয়েস এখন পাওয়া যাচ্ছে না। একটু পরে আবার চেষ্টা করুন।",
};

export const VOICE_ERROR_MESSAGES_EN: Record<string, string> = {
  mic_denied: "Microphone permission was not given. Please allow it in your browser settings.",
  offline: "No internet connection. Please check your network.",
  rate_limited: "Voice limit reached. Please try again in a little while.",
  empty_audio: "No sound was heard. Please speak clearly and try again.",
  server_error: "Something went wrong on the server. Please try again in a little while.",
  unauthorized: "Your login has expired. Please log in again.",
  no_bangla_voice: "This browser does not support a Bangla voice. Please read the text.",
  unsupported_browser: "Voice is not supported in this browser. Please type your question.",
  tts_unavailable: "Buddy's voice is unavailable right now. Please try again in a moment.",
};

/** Error banner text in the current UI language (was always Bangla). */
export function voiceErrorMessage(code: string, lang: "bn" | "en"): string {
  const table = lang === "en" ? VOICE_ERROR_MESSAGES_EN : VOICE_ERROR_MESSAGES;
  return table[code] || VOICE_ERROR_MESSAGES[code] || code;
}

export function prepareTextForSpeech(text: string, maxChars: number = 800): string {
  if (!text) return "";
  let cleaned = text.replace(/```[\s\S]*?```/g, " ");
  cleaned = cleaned.replace(/`([^`]+)`/g, "$1");
  // Strip markdown links/images and bare URLs (keep link text only).
  cleaned = cleaned.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  cleaned = cleaned.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  cleaned = cleaned.replace(/https?:\/\/\S+/g, " ");
  // Strip emoji & pictographs (incl. variation selectors, ZWJ sequences, skin tones)
  // so voices don't read out emoji names.
  cleaned = cleaned.replace(
    /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{20E3}]/gu,
    " "
  );
  cleaned = cleaned.replace(/\$\$|\$/g, " ");
  cleaned = cleaned.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "$1 by $2");
  cleaned = cleaned.replace(/\\sqrt\{([^{}]+)\}/g, "square root of $1");
  cleaned = cleaned.replace(/\^2/g, " squared").replace(/\^3/g, " cubed");
  cleaned = cleaned.replace(/\\pi/g, "pi").replace(/\\rightarrow/g, "gives");
  cleaned = cleaned.replace(/\\[a-zA-Z]+/g, " ");
  cleaned = cleaned.replace(/[*_#>~\[\]]+/g, " ");
  cleaned = cleaned.replace(/\s+/g, " ").trim();
  if (cleaned.length > maxChars) {
    const lastSpace = cleaned.slice(0, maxChars).lastIndexOf(" ");
    cleaned = (lastSpace > 0 ? cleaned.slice(0, lastSpace) : cleaned.slice(0, maxChars)) + "...";
  }
  return cleaned;
}

interface UseVoiceBuddyOptions {
  onTranscriptUpdate: (text: string) => void;
  onAutoSend?: (text: string) => void;
  autoSend?: boolean;
  subject?: string;
  conversationMode?: boolean;
  lang?: "bn" | "en";
}

export function useVoiceBuddy({
  onTranscriptUpdate,
  onAutoSend,
  autoSend = false,
  subject,
  conversationMode = false,
  lang = "bn",
}: UseVoiceBuddyOptions) {
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  // Which message is playing, so only that message shows Stop
  // (isSpeaking alone made every message show Stop at once).
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [mouthLevel, setMouthLevel] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [cloudVoiceAvailable, setCloudVoiceAvailable] = useState<boolean>(false);
  const [ttsAvailable, setTtsAvailable] = useState<boolean>(false);
  const [speechRecognitionSupported, setSpeechRecognitionSupported] = useState<boolean>(true);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const recognitionRef = useRef<any>(null);
  const livePreviewRef = useRef<string>("");
  const cancelledRef = useRef<boolean>(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const playbackSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const playbackAudioRef = useRef<HTMLAudioElement | null>(null);
  const playbackUrlRef = useRef<string | null>(null);
  // Incremented on every speak/stop so a stale onended from a previous
  // playback cannot clear the state of the current one.
  const speakSeqRef = useRef(0);
  const lastSpokenTextRef = useRef<{
    text: string;
    mood: "friendly" | "encouraging" | "curious" | "celebrating";
    language: "bn" | "en" | "mixed";
    messageId?: string;
  } | null>(null);

  const conversationModeRef = useRef<boolean>(conversationMode);
  useEffect(() => {
    conversationModeRef.current = conversationMode;
  }, [conversationMode]);

  useEffect(() => {
    let isMounted = true;
    if (typeof window !== "undefined") {
      const SpeechRec =
        (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      setSpeechRecognitionSupported(Boolean(SpeechRec));
    }

    fetch("/api/voice/capabilities")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (isMounted && data) {
          setCloudVoiceAvailable(Boolean(data.cloud_voice_available));
          setTtsAvailable(Boolean(data.tts_available || data.piper_tts_available));
        }
      })
      .catch(() => {
        if (isMounted) { setCloudVoiceAvailable(false); setTtsAvailable(false); }
      });

    return () => {
      isMounted = false;
    };
  }, []);

  const getAudioContext = useCallback((): AudioContext | null => {
    if (typeof window === "undefined") return null;
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
      audioCtxRef.current = new AudioCtx();
    }
    if (audioCtxRef.current.state === "suspended") {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  const stopAudioMeter = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setMicLevel(0);
    setMouthLevel(0);
  }, []);

  const clearVoiceError = useCallback(() => setVoiceError(null), []);

  const stopSpeaking = useCallback(() => {
    speakSeqRef.current += 1;
    if (playbackSourceRef.current) {
      try {
        playbackSourceRef.current.stop();
      } catch {
        // ignore
      }
      playbackSourceRef.current = null;
    }
    if (playbackAudioRef.current) {
      try { playbackAudioRef.current.pause(); } catch { /* ignore */ }
      playbackAudioRef.current = null;
    }
    if (playbackUrlRef.current) {
      URL.revokeObjectURL(playbackUrlRef.current);
      playbackUrlRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    stopAudioMeter();
    setIsSpeaking(false);
    setSpeakingMessageId(null);
  }, [stopAudioMeter]);

  const startRecording = useCallback(async () => {
    setVoiceError(null);
    stopSpeaking();
    cancelledRef.current = false;
    livePreviewRef.current = "";
    chunksRef.current = [];

    if (!cloudVoiceAvailable && !speechRecognitionSupported) {
      setVoiceError("unsupported_browser");
      return;
    }

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setVoiceError("offline");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/mp4")
        ? "audio/mp4"
        : "";

      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        if (timerRef.current) clearInterval(timerRef.current);
        stopAudioMeter();
        setIsRecording(false);

        if (recognitionRef.current) {
          try {
            recognitionRef.current.stop();
          } catch {
            // ignore
          }
        }

        if (cancelledRef.current || chunksRef.current.length === 0) {
          return;
        }

        // In No-Key mode (cloudVoiceAvailable === false):
        // Do NOT call /api/voice/transcribe at all. No network request, no console errors.
        if (!cloudVoiceAvailable) {
          const text = livePreviewRef.current.trim();
          if (text) {
            onTranscriptUpdate(text);
            if (autoSend && onAutoSend) onAutoSend(text);
          } else {
            setVoiceError("empty_audio");
          }
          return;
        }

        setIsTranscribing(true);
        try {
          const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
          if (blob.size < 100) {
            setVoiceError("empty_audio");
            return;
          }
          const form = new FormData();
          form.append("audio", blob, "recording.webm");
          if (subject) form.append("subject", subject);

          const res = await fetch("/api/voice/transcribe", {
            method: "POST",
            body: form,
          });
          if (res.ok) {
            const data = await res.json();
            const cleaned = (data.transcript || "").trim() || livePreviewRef.current;
            if (cleaned) {
              onTranscriptUpdate(cleaned);
              if (autoSend && onAutoSend) onAutoSend(cleaned);
            } else {
              setVoiceError("empty_audio");
            }
          } else if (res.status === 401) {
            setVoiceError("unauthorized");
          } else if (res.status === 429) {
            setVoiceError("rate_limited");
          } else if (res.status === 400) {
            setVoiceError("empty_audio");
          } else {
            setVoiceError("server_error");
            if (livePreviewRef.current) {
              onTranscriptUpdate(livePreviewRef.current);
            }
          }
        } catch {
          if (!navigator.onLine) {
            setVoiceError("offline");
          } else {
            setVoiceError("server_error");
          }
          if (livePreviewRef.current) {
            onTranscriptUpdate(livePreviewRef.current);
          }
        } finally {
          setIsTranscribing(false);
        }
      };

      // Real Mic volume meter via AnalyserNode on mic stream
      const ctx = getAudioContext();
      if (ctx) {
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          analyser.getByteFrequencyData(buf);
          const avg = buf.reduce((a, b) => a + b, 0) / buf.length;
          setMicLevel(Math.min(1, avg / 90));
          rafRef.current = requestAnimationFrame(tick);
        };
        tick();
      }

      // Web Speech API live preview (bn-BD default or en-US)
      const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (SpeechRec) {
        const rec = new SpeechRec();
        rec.lang = lang === "en" ? "en-US" : "bn-BD";
        rec.interimResults = true;
        rec.continuous = true;
        rec.onresult = (event: any) => {
          let combined = "";
          for (let i = 0; i < event.results.length; i++) {
            combined += event.results[i][0].transcript;
          }
          livePreviewRef.current = combined.trim();
          onTranscriptUpdate(livePreviewRef.current);
        };
        rec.onerror = (ev: any) => {
          if (ev?.error === "not-allowed" || ev?.error === "service-not-allowed") {
            setVoiceError("mic_denied");
          }
          // Some Chrome builds reject bn-BD; bn-IN recognizes Bangla
          // speech well and is widely supported. Retry once with it
          // instead of silently recognizing nothing.
          if (ev?.error === "language-not-supported" && rec.lang === "bn-BD") {
            rec.lang = "bn-IN";
            try { rec.start(); } catch { /* onend restart handles it */ }
          }
        };
        rec.onend = () => {
          // Chrome ends recognition after silence; restart while still recording.
          if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording" && !cancelledRef.current) {
            try { rec.start(); } catch { /* already running */ }
          }
        };
        try {
          rec.start();
          recognitionRef.current = rec;
        } catch {
          // ignore if unsupported
        }
      }

      recorder.start(250);
      setIsRecording(true);
      setRecordingSeconds(0);
      timerRef.current = setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setVoiceError("mic_denied");
      setIsRecording(false);
    }
  }, [autoSend, cloudVoiceAvailable, getAudioContext, lang, onAutoSend, onTranscriptUpdate, speechRecognitionSupported, stopAudioMeter, stopSpeaking, subject]);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
  }, []);

  const cancelRecording = useCallback(() => {
    cancelledRef.current = true;
    livePreviewRef.current = "";
    onTranscriptUpdate("");
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    stopAudioMeter();
    setIsRecording(false);
  }, [onTranscriptUpdate, stopAudioMeter]);

  const speakText = useCallback(
    async (
      text: string,
      mood: "friendly" | "encouraging" | "curious" | "celebrating" = "friendly",
      language: "bn" | "en" | "mixed" = "bn",
      messageId?: string
    ) => {
      const speakableText = prepareTextForSpeech(text);
      if (!speakableText) return;
      stopSpeaking();
      const seq = ++speakSeqRef.current;
      setIsSpeaking(true);
      setSpeakingMessageId(messageId ?? null);
      setVoiceError(null);
      lastSpokenTextRef.current = { text, mood, language, messageId };

      const finish = (errorCode?: string) => {
        if (speakSeqRef.current !== seq) return; // superseded by newer speak/stop
        stopAudioMeter();
        setIsSpeaking(false);
        setSpeakingMessageId(null);
        playbackSourceRef.current = null;
        if (errorCode) setVoiceError(errorCode);
      };

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        finish("offline");
        return;
      }

      // Playback uses an HTMLAudioElement with a blob URL, not
      // AudioContext.decodeAudioData: the old path silently failed
      // (tts_unavailable, no sound) whenever the context stayed
      // suspended or decode rejected the WAV, even though the backend
      // returned good Bangla audio. Audio element is reliable on
      // desktop + mobile after a Listen tap.

      // Piper neural TTS on the backend is the only voice. There is
      // deliberately NO silent fallback to robotic browser
      // speechSynthesis: retry the backend once, then show a clear
      // error so the student knows voice failed instead of hearing a
      // robot voice (or nothing) with no explanation. The speak call is
      // attempted even if the capabilities probe said tts unavailable,
      // because that probe can fail transiently (cold backend, timeout).
      for (let attempt = 0; attempt < 2; attempt++) {
        if (speakSeqRef.current !== seq) return;
        try {
          const res = await fetch("/api/voice/speak", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: speakableText, mood, language }),
          });

          if (res.status === 401) {
            finish("unauthorized");
            return;
          }
          if (res.status === 429) {
            finish("rate_limited");
            return;
          }
          if (!res.ok) throw new Error(`speak HTTP ${res.status}`);

          const contentType = res.headers.get("content-type") || "";
          const blob = await res.blob();
          if (!contentType.startsWith("audio/") || blob.size < 1000) {
            throw new Error("speak returned no audio");
          }
          if (speakSeqRef.current !== seq) return;

          const url = URL.createObjectURL(blob);
          playbackUrlRef.current = url;
          const audio = new Audio(url);
          audio.preload = "auto";
          playbackAudioRef.current = audio;

          // Gentle mouth pulse while playing (no analyser needed).
          const tick = () => {
            if (speakSeqRef.current !== seq) return;
            setMouthLevel(0.35 + 0.3 * Math.abs(Math.sin(Date.now() / 180)));
            rafRef.current = requestAnimationFrame(tick);
          };
          tick();

          audio.onended = () => {
            const wasCurrent = speakSeqRef.current === seq;
            finish();
            if (wasCurrent && conversationModeRef.current) {
              setTimeout(() => {
                if (conversationModeRef.current) {
                  startRecording();
                }
              }, 400);
            }
          };
          audio.onerror = () => finish("tts_unavailable");
          await audio.play();
          return;
        } catch {
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 600));
            continue;
          }
          finish("tts_unavailable");
          return;
        }
      }
    },
    [startRecording, stopAudioMeter, stopSpeaking]
  );

  const replayLastText = useCallback(() => {
    if (lastSpokenTextRef.current) {
      speakText(
        lastSpokenTextRef.current.text,
        lastSpokenTextRef.current.mood,
        lastSpokenTextRef.current.language,
        lastSpokenTextRef.current.messageId
      );
    }
  }, [speakText]);

  useEffect(() => {
    return () => {
      stopSpeaking();
      if (timerRef.current) clearInterval(timerRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, [stopSpeaking]);

  const deriveMascotState = useCallback(
    (isStreaming: boolean, toolStatus: string | null, justCompleted: boolean): MascotState => {
      if (voiceError) return "confused";
      if (isRecording) return "listening";
      if (isTranscribing) return "thinking";
      if (isStreaming || toolStatus) return "thinking";
      if (isSpeaking) return "speaking";
      if (justCompleted) return "happy";
      return "idle";
    },
    [isRecording, isSpeaking, isTranscribing, voiceError]
  );

  return {
    isRecording,
    isTranscribing,
    isSpeaking,
    speakingMessageId,
    recordingSeconds,
    micLevel,
    mouthLevel,
    audioLevel: isRecording ? micLevel : mouthLevel,
    voiceError,
    clearVoiceError,
    cloudVoiceAvailable,
    ttsAvailable,
    speechRecognitionSupported,
    startRecording,
    stopRecording,
    cancelRecording,
    speakText,
    replayLastText,
    stopSpeaking,
    deriveMascotState,
  };
}
