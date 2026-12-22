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
};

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
  const lastSpokenTextRef = useRef<{
    text: string;
    mood: "friendly" | "encouraging" | "curious" | "celebrating";
    language: "bn" | "en" | "mixed";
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

  const stopSpeaking = useCallback(() => {
    if (playbackSourceRef.current) {
      try {
        playbackSourceRef.current.stop();
      } catch {
        // ignore
      }
      playbackSourceRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    stopAudioMeter();
    setIsSpeaking(false);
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
  }, [autoSend, getAudioContext, lang, onAutoSend, onTranscriptUpdate, stopAudioMeter, stopSpeaking, subject]);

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
      language: "bn" | "en" | "mixed" = "bn"
    ) => {
      const speakableText = prepareTextForSpeech(text);
      if (!speakableText) return;
      stopSpeaking();
      setIsSpeaking(true);
      setVoiceError(null);
      lastSpokenTextRef.current = { text, mood, language };

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setVoiceError("offline");
        setIsSpeaking(false);
        return;
      }

      // Piper neural TTS on backend (free) or Gemini cloud: call backend.
      // Browser speechSynthesis below is only the last-resort fallback.
      if (ttsAvailable || cloudVoiceAvailable) {
        try {
          const res = await fetch("/api/voice/speak", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: speakableText, mood, language }),
          });

          if (res.ok) {
            const arrayBuf = await res.arrayBuffer();
            const ctx = getAudioContext();
            if (ctx) {
              const audioBuf = await ctx.decodeAudioData(arrayBuf);
              const src = ctx.createBufferSource();
              src.buffer = audioBuf;
              const analyser = ctx.createAnalyser();
              analyser.fftSize = 256;
              src.connect(analyser);
              analyser.connect(ctx.destination);

              const buf = new Uint8Array(analyser.frequencyBinCount);
              const tick = () => {
                analyser.getByteFrequencyData(buf);
                const avg = buf.reduce((a, b) => a + b, 0) / buf.length;
                setMouthLevel(Math.min(1, avg / 90));
                rafRef.current = requestAnimationFrame(tick);
              };
              tick();

              src.onended = () => {
                stopAudioMeter();
                setIsSpeaking(false);
                playbackSourceRef.current = null;
                if (conversationModeRef.current) {
                  setTimeout(() => {
                    if (conversationModeRef.current) {
                      startRecording();
                    }
                  }, 400);
                }
              };
              playbackSourceRef.current = src;
              src.start(0);
              return;
            }
          } else if (res.status === 401) {
            setVoiceError("unauthorized");
            setIsSpeaking(false);
            return;
          } else if (res.status === 429) {
            setVoiceError("rate_limited");
          }
        } catch {
          // Fall through to browser speechSynthesis
        }
      }

      // Browser SpeechSynthesis (No-Key mode and fallback):
      // Clean speech-friendly text, simulated mouth loop, and Bangla voice detection.
      // Detect language from the text itself (Bengali script wins over UI language).
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        const bengaliChars = (speakableText.match(/[\u0980-\u09FF]/g) || []).length;
        const latinChars = (speakableText.match(/[A-Za-z]/g) || []).length;
        const effectiveLang: "bn" | "en" =
          bengaliChars > 0 && bengaliChars >= latinChars * 0.5
            ? "bn"
            : language === "en"
              ? "en"
              : bengaliChars > latinChars
                ? "bn"
                : language === "bn" && bengaliChars === 0 && latinChars > 0
                  ? "en"
                  : "bn";

        // Voices load asynchronously in Chrome; wait briefly for voiceschanged.
        const loadVoices = () =>
          new Promise<SpeechSynthesisVoice[]>((resolve) => {
            const existing = window.speechSynthesis.getVoices();
            if (existing.length > 0) return resolve(existing);
            const timer = setTimeout(() => resolve(window.speechSynthesis.getVoices()), 900);
            window.speechSynthesis.onvoiceschanged = () => {
              clearTimeout(timer);
              resolve(window.speechSynthesis.getVoices());
            };
          });
        const voices = await loadVoices();
        const pickVoice = (want: "bn" | "en") => {
          const prefs =
            want === "bn" ? ["bn-bd", "bn-in", "bn"] : ["en-us", "en-gb", "en"];
          for (const p of prefs) {
            const v = voices.find((v) => v.lang.toLowerCase().replace("_", "-").startsWith(p));
            if (v) return v;
          }
          return voices.find((v) => v.lang.toLowerCase().startsWith(want));
        };
        const voice = pickVoice(effectiveLang);
        if (effectiveLang === "bn" && voices.length > 0 && !voice) {
          setVoiceError("no_bangla_voice");
          setIsSpeaking(false);
          return;
        }

        const utter = new SpeechSynthesisUtterance(speakableText.slice(0, 800));
        utter.lang = effectiveLang === "en" ? "en-US" : "bn-BD";
        if (voice) utter.voice = voice;
        utter.rate = 1;
        utter.pitch = 1;
        const simTimer = setInterval(() => {
          setMouthLevel(0.25 + Math.random() * 0.55);
        }, 120);
        utter.onend = () => {
          clearInterval(simTimer);
          setMouthLevel(0);
          setIsSpeaking(false);
          if (conversationModeRef.current) {
            setTimeout(() => {
              if (conversationModeRef.current) {
                startRecording();
              }
            }, 400);
          }
        };
        utter.onerror = () => {
          clearInterval(simTimer);
          setMouthLevel(0);
          setIsSpeaking(false);
        };
        window.speechSynthesis.speak(utter);
      } else {
        setIsSpeaking(false);
      }
    },
    [cloudVoiceAvailable, ttsAvailable, getAudioContext, startRecording, stopAudioMeter, stopSpeaking]
  );

  const replayLastText = useCallback(() => {
    if (lastSpokenTextRef.current) {
      speakText(
        lastSpokenTextRef.current.text,
        lastSpokenTextRef.current.mood,
        lastSpokenTextRef.current.language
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
    recordingSeconds,
    micLevel,
    mouthLevel,
    audioLevel: isRecording ? micLevel : mouthLevel,
    voiceError,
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
