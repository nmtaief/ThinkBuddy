"use client";

import React, { useState, useRef, useEffect } from "react";
import { ChatMessage, ChatCitation } from "@/lib/types";
import { Language, translations, toBengaliDigits, localizeText, fmtNum, L } from "@/lib/i18n";
import { MathRenderer } from "@/components/MathRenderer";
import { ThinkBuddyMascot, StaticMascotAvatar, MascotState } from "@/components/student/ThinkBuddyMascot";
import { useVoiceBuddy, voiceErrorMessage } from "@/hooks/useVoiceBuddy";
import {
  Send,
  StopCircle,
  BookOpen,
  User,
  Camera,
  RotateCcw,
  Sparkles,
  X,
  Mic,
  Square,
  Volume2,
} from "lucide-react";

interface AIChatViewProps {
  lang: Language;
  /** Signed-in student's class (SessionUser.class_level), if known. */
  initialClass?: number;
}

type AnswerLength = "brief" | "detailed";

// Student's own length words always win over the selector: "briefly /
// সংক্ষেপে / short kore" -> brief, "in detail / বিস্তারিত / boro kore"
// -> detailed. Selector default is Short (brief).
const BRIEF_WORDS = /\b(brief|briefly|in short|concise|concisely)\b|সংক্ষেপে|সংক্ষিপ্তভাবে|ছোট করে|ছোট্ট করে|অল্প কথায়|\bshort\s+(e|kore|answer|ans)\b/i;
const DETAIL_WORDS = /\b(detail|detailed|in detail|elaborate|long answer|full answer)\b|বিস্তারিত|বিস্তারিতভাবে|বড় করে|\bbistarito\b|\bboro kore\b/i;
function effectiveAnswerLength(query: string, selected: AnswerLength): AnswerLength {
  if (DETAIL_WORDS.test(query)) return "detailed";
  if (BRIEF_WORDS.test(query)) return "brief";
  return selected;
}

// Citation chip chapter label: never a bare "অধ্যায়"/"Chapter".
// Backend now sends the number in the label, but cached/older
// citations may carry chapter_title="অধ্যায়" with the number only
// in chapter_number (which the chip previously dropped). Insert
// the known number; omit the segment when it is truly unknown.
function citationChapterLabel(cite: ChatCitation, lang: Language = "bn"): string {
  const title = (cite.chapter_title || "").trim();
  const n = cite.chapter_number;
  const bare = /^(অধ্যায়|অধ্যায়|chapter)$/i.test(title);
  if (!n || n <= 0) return bare ? "" : title;
  if (/(অধ্যায়|অধ্যায়)\s*[-–:]?\s*[০-৯0-9]/.test(title)) return title;
  if (/\b(chapter|unit|lesson)\s*[-–:]?\s*\d/i.test(title)) return title;
  if (/^(অধ্যায়|অধ্যায়)$/.test(title)) return lang === "en" ? `Chapter ${n}` : `অধ্যায় ${toBengaliDigits(n)}`;
  if (/^chapter$/i.test(title)) return `Chapter ${n}`;
  if (/^(অধ্যায়|অধ্যায়)/.test(title))
    return lang === "en" ? title.replace(/^(অধ্যায়|অধ্যায়)/, `Chapter ${n}`) : title.replace(/^(অধ্যায়|অধ্যায়)/, `অধ্যায় ${toBengaliDigits(n)}`);
  if (/^chapter/i.test(title)) return title.replace(/^chapter/i, `Chapter ${n}`);
  if (!title) return lang === "en" ? `Chapter ${n}` : `অধ্যায় ${toBengaliDigits(n)}`;
  return /[\u0980-\u09ff]/.test(title)
    ? (lang === "en" ? `Chapter ${n}, ${title}` : `অধ্যায় ${toBengaliDigits(n)}, ${title}`)
    : `Chapter ${n}, ${title}`;
}


// Subject selector values are bilingual on purpose: the chat backend detects
// the subject from the message text (there is no verified subject_override
// field in the /api/chat/stream payload -- unknown fields are dropped by the
// Next.js stream route), so the selected subject is sent as an explicit
// context prefix on the message content. "" = Auto (send nothing, current
// behaviour). The prefix is not shown in the student's own chat bubble.
const BUDDY_SUBJECTS: Array<{ value: string; bn: string; en: string }> = [
  { value: "", bn: "বিষয়: স্বয়ংক্রিয়", en: "Subject: Auto" },
  { value: "বাংলা (Bangla)", bn: "বাংলা", en: "Bangla" },
  { value: "ইংরেজি (English)", bn: "ইংরেজি", en: "English" },
  { value: "সাধারণ গণিত (General Math)", bn: "সাধারণ গণিত", en: "General Math" },
  { value: "উচ্চতর গণিত (Higher Math)", bn: "উচ্চতর গণিত", en: "Higher Math" },
  { value: "সাধারণ বিজ্ঞান (General Science)", bn: "সাধারণ বিজ্ঞান", en: "General Science" },
  { value: "পদার্থবিজ্ঞান (Physics)", bn: "পদার্থবিজ্ঞান", en: "Physics" },
  { value: "রসায়ন (Chemistry)", bn: "রসায়ন", en: "Chemistry" },
  { value: "জীববিজ্ঞান (Biology)", bn: "জীববিজ্ঞান", en: "Biology" },
  { value: "তথ্য ও যোগাযোগ প্রযুক্তি (ICT)", bn: "তথ্য ও যোগাযোগ প্রযুক্তি", en: "ICT" },
  { value: "বাংলাদেশ ও বিশ্বপরিচয় (Bangladesh and Global Studies)", bn: "বাংলাদেশ ও বিশ্বপরিচয়", en: "BGS" },
  { value: "হিসাববিজ্ঞান (Accounting)", bn: "হিসাববিজ্ঞান", en: "Accounting" },
  { value: "ফিন্যান্স ও ব্যাংকিং (Finance and Banking)", bn: "ফিন্যান্স ও ব্যাংকিং", en: "Finance & Banking" },
  { value: "ব্যবসায় উদ্যোগ (Business Entrepreneurship)", bn: "ব্যবসায় উদ্যোগ", en: "Business Entrepreneurship" },
  { value: "ভূগোল ও পরিবেশ (Geography and Environment)", bn: "ভূগোল ও পরিবেশ", en: "Geography" },
  { value: "বাংলাদেশের ইতিহাস ও বিশ্বসভ্যতা (History)", bn: "ইতিহাস", en: "History" },
  { value: "ধর্ম ও নৈতিক শিক্ষা (Religion and Moral Education)", bn: "ধর্ম ও নৈতিক শিক্ষা", en: "Religion" },
];

const STARTER_CHIPS = [
  { label: "অনুশীলনী ১ এর ৩ নং সমাধান", query: "Class 8 math boi er chapter 1 er 3 no kore deo" },
  { label: "অধ্যায় ১ (প্যাটার্ন) বুঝিয়ে দাও", query: "Class 8 math অধ্যায় ১ প্যাটার্ন এর মূল বিষয়গুলো সহজ করে বুঝিয়ে দাও" },
  { label: "এসএসসি গণিত বই কি আছে?", query: "Ssc books?" },
  { label: "গণিতে কীভাবে ভালো করব?", query: "How can I improve my maths?" },
];

export const AIChatView: React.FC<AIChatViewProps> = ({ lang, initialClass }) => {
  const t = translations[lang];

  // Class follows the student profile automatically; a manual pick
  // overrides until the profile class itself changes.
  const classTouchedRef = useRef(false);
  const [selectedClass, setSelectedClass] = useState<number>(
    initialClass && initialClass >= 6 && initialClass <= 13 ? initialClass : 8
  );
  const [selectedSubject, setSelectedSubject] = useState<string>("");
  const [answerLength, setAnswerLength] = useState<AnswerLength>("brief");
  const [selectedProvider, setSelectedProvider] = useState<"gemini" | "deepseek" | "claude">("deepseek");
  const [toolStatus, setToolStatus] = useState<string | null>(null);
  const [buddyVoiceEnabled, setBuddyVoiceEnabled] = useState<boolean>(true);
  const [autoSendVoice, setAutoSendVoice] = useState<boolean>(false);
  const [conversationMode, setConversationMode] = useState<boolean>(false);
  const [voiceLang, setVoiceLang] = useState<"bn" | "en">(lang === "en" ? "en" : "bn");
  const [justCompleted, setJustCompleted] = useState<boolean>(false);

  const voice = useVoiceBuddy({
    onTranscriptUpdate: (txt) => setInput(txt),
    onAutoSend: (txt) => handleSend(txt),
    autoSend: autoSendVoice,
    conversationMode: conversationMode,
    lang: voiceLang,
  });
  const welcomeMessage = (): ChatMessage => ({
    id: "m_welcome",
    sender: "assistant",
    text:
      lang === "bn"
        ? "নমস্কার! আমি বাডি (Buddy), তোমার ThinkBuddy এআই পড়াশোনার সহায়ক। তোমার পাঠ্যবইয়ের যেকোনো অঙ্ক, অধ্যায় বা পড়াশোনা নিয়ে আমাকে প্রশ্ন করতে পারো!"
        : "Hello! I am Buddy, your ThinkBuddy AI study companion. Ask me any question about your curriculum textbook, chapters, or exercises!",
    timestamp: "2026-11-11T00:00:00.000Z",
  });
  const [messages, setMessages] = useState<ChatMessage[]>([welcomeMessage()]);
  const [chatSessionId, setChatSessionId] = useState<string>("");
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const hasUserStartedChat = messages.some((m) => m.sender === "user") || isStreaming;

  const abortControllerRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  // Stick-to-bottom: follow the stream only while the student is already at
  // (near) the bottom. Scrolling up to re-read must not be fought, and
  // scrollIntoView() on a message also scrolled the whole page.
  const stickToBottomRef = useRef<boolean>(true);
  // Incremented by "New chat" so a stream aborted by clearing cannot reset
  // the streaming state of a newer conversation.
  const chatEpochRef = useRef<number>(0);

  // Ask AI handoff from quiz review: prefill the composer with the
  // question context. Deliberately NOT auto-sent -- DeepSeek tokens
  // are spent only when the student presses send.
  useEffect(() => {
    const consumePrefill = () => {
      try {
        const prefill = localStorage.getItem("tb_buddy_prefill");
        if (prefill) {
          localStorage.removeItem("tb_buddy_prefill");
          setInput(prefill);
        }
      } catch {}
    };
    consumePrefill();
    window.addEventListener("tb_buddy_prefill", consumePrefill);
    return () => window.removeEventListener("tb_buddy_prefill", consumePrefill);
  }, []);

  useEffect(() => {
    if (initialClass && initialClass >= 6 && initialClass <= 13 && !classTouchedRef.current) {
      setSelectedClass(initialClass);
    }
  }, [initialClass]);

  // Restore subject / answer-length preferences.
  useEffect(() => {
    try {
      const savedSubject = localStorage.getItem("tb_buddy_subject_v2");
      if (savedSubject && BUDDY_SUBJECTS.some((sub) => sub.value === savedSubject)) {
        setSelectedSubject(savedSubject);
      }
      const savedLength = localStorage.getItem("tb_buddy_answer_length_v2");
      if (savedLength === "brief" || savedLength === "detailed") {
        setAnswerLength(savedLength);
      }
    } catch {}
  }, []);

  const handleSubjectChange = (value: string) => {
    setSelectedSubject(value);
    try {
      localStorage.setItem("tb_buddy_subject_v2", value);
    } catch {}
  };

  const handleAnswerLengthChange = (value: AnswerLength) => {
    setAnswerLength(value);
    try {
      localStorage.setItem("tb_buddy_answer_length_v2", value);
    } catch {}
  };

  // Auto-scroll: the old effect only ran when messages.length changed, so a
  // long streaming answer grew below the fold and never scrolled. Run on
  // every messages update (each token) but only while stuck to the bottom,
  // scrolling the chat container itself -- not the page.
  useEffect(() => {
    if (!stickToBottomRef.current) return;
    const el = messagesContainerRef.current;
    if (!el) return;
    const raf = requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
    return () => cancelAnimationFrame(raf);
  }, [messages]);

  const handleMessagesScroll = () => {
    const el = messagesContainerRef.current;
    if (!el) return;
    stickToBottomRef.current =
      el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  const handleNewChat = () => {
    chatEpochRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    voice.stopSpeaking();
    setMessages([welcomeMessage()]);
    // Clearing the session id makes /api/chat/stream create a fresh backend
    // chat session on the next message, so old context does not leak in.
    setChatSessionId("");
    setInput("");
    setAttachedImage(null);
    setErrorBanner(null);
    setToolStatus(null);
    setIsStreaming(false);
    stickToBottomRef.current = true;
  };

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  // Image compression utility
  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const maxDim = 1024;
        let width = img.width;
        let height = img.height;

        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          const compressed = canvas.toDataURL("image/jpeg", 0.8);
          setAttachedImage(compressed);
        }
      };
      if (typeof event.target?.result === "string") {
        img.src = event.target.result;
      }
    };
    reader.readAsDataURL(file);
    // Reset file input
    e.target.value = "";
  };

  const handleSend = async (overrideText?: string, explicitRetryId?: string) => {
    let queryToSend = overrideText || input.trim();
    if ((!queryToSend && !attachedImage) || isStreaming) return;

    // If user clicked Retry or typed a retry trigger, resolve to the original question
    const retryKeywords = ["try again", "retry", "আবার চেষ্টা করো", "আবার চেষ্টা কর", "আবার বলো", "আবার বলো তো"];
    const textLower = queryToSend.trim().toLowerCase();
    const isRetry = retryKeywords.some((kw) => textLower === kw || textLower.startsWith(kw));

    let retryIdToSend = explicitRetryId;
    if (isRetry) {
      const prevQuery = findLastUserQuery();
      if (prevQuery) {
        queryToSend = prevQuery;
      }
      if (!retryIdToSend) {
        for (let i = messages.length - 1; i >= 0; i--) {
          if (messages[i].sender === "assistant" && messages[i].retryMessageId) {
            retryIdToSend = messages[i].retryMessageId;
            break;
          }
        }
      }
    }

    if (!overrideText) {
      setInput("");
    }
    setErrorBanner(null);

    const currentImg = attachedImage;
    setAttachedImage(null);

    const userMessage: ChatMessage = {
      id: `u_${Date.now()}`,
      sender: "user",
      text: queryToSend || (lang === "bn" ? "[ছবি সংযুক্ত করা হয়েছে]" : "[Image attached]"),
      timestamp: new Date().toISOString(),
    };

    const assistantMessageId = `a_${Date.now()}`;
    const assistantMessage: ChatMessage = {
      id: assistantMessageId,
      sender: "assistant",
      text: "",
      isStreaming: true,
      timestamp: new Date().toISOString(),
      citations: [],
    };

    stickToBottomRef.current = true;
    const epochAtSend = chatEpochRef.current;
    setMessages((prev) => [...prev, userMessage, assistantMessage]);
    setIsStreaming(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      // Subject / answer-length have no verified backend fields, and the
      // Next.js stream route forwards only whitelisted fields, so both are
      // expressed in the message content itself (subject detection and the
      // tutor prompt read the content). Default Short sends a brief suffix;
      // explicit brief/detail words in the query override the selector. The student's bubble still shows the raw query.
      const subjectPrefix = selectedSubject
        ? `[বিষয় / Subject: ${selectedSubject}] `
        : "";
      const length = effectiveAnswerLength(queryToSend, answerLength);
      const lengthSuffix =
        length === "brief"
          ? lang === "bn"
            ? "\n(সংক্ষেপে উত্তর দাও — মূল পয়েন্টগুলোই, অপ্রয়োজনীয় বিস্তার নয়।)"
            : "\n(Please answer briefly -- key points only, no unnecessary detail.)"
          : length === "detailed"
            ? lang === "bn"
              ? "\n(বিস্তারিতভাবে ধাপে ধাপে বুঝিয়ে উত্তর দাও।)"
              : "\n(Please answer in detail, step by step.)"
            : "";
      const response = await fetch("/api/chat/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept-Language": lang },
        body: JSON.stringify({
          session_id: chatSessionId || undefined,
          message: `${subjectPrefix}${queryToSend}${lengthSuffix}`,
          class_override: selectedClass,
          image_data: currentImg || undefined,
          retry_message_id: retryIdToSend || undefined,
          provider: selectedProvider,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      if (!response.body) {
        throw new Error("No readable stream received");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";
      let fullAssistantReply = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n\n");
        buffer = lines.pop() || "";

        for (const block of lines) {
          if (!block.trim()) continue;

          let eventType = "message";
          let dataStr = "";

          const blockLines = block.split("\n");
          for (const line of blockLines) {
            if (line.startsWith("event: ")) {
              eventType = line.substring(7).trim();
            } else if (line.startsWith("data: ")) {
              dataStr = line.substring(6).trim();
            }
          }

          if (dataStr) {
            try {
              const data = JSON.parse(dataStr);

              if (eventType === "meta") {
                if (data.session_id) setChatSessionId(data.session_id);
              } else if (eventType === "status") {
                if (data.status) setToolStatus(data.status);
              } else if (eventType === "token") {
                setToolStatus(null);
                const deltaText = data.text || data.delta || "";
                fullAssistantReply += deltaText;
                setMessages((prev) =>
                  prev.map((msg) =>
                    msg.id === assistantMessageId
                      ? { ...msg, text: msg.text + deltaText }
                      : msg
                  )
                );
              } else if (eventType === "citation") {
                const citation: ChatCitation = {
                  book_title: data.book_title,
                  chapter_title: data.chapter_title,
                  chapter_number: data.chapter_number ?? null,
                  printed_page: data.printed_page,
                  snippet: data.snippet,
                };
                setMessages((prev) =>
                  prev.map((msg) =>
                    msg.id === assistantMessageId
                      ? {
                          ...msg,
                          citations: [...(msg.citations || []), citation],
                        }
                      : msg
                  )
                );
              } else if (eventType === "done") {
                setToolStatus(null);
              } else if (eventType === "error") {
                setToolStatus(null);
                const rawMsg = data.message || "";
                const retryMsgId = data.retry_message_id;
                const isTechnical =
                  !rawMsg ||
                  rawMsg.includes("অ্যাডমিন") ||
                  rawMsg.includes("Admin") ||
                  rawMsg.includes("admin") ||
                  rawMsg.includes("API") ||
                  rawMsg.includes("api") ||
                  rawMsg.includes("HTTP") ||
                  rawMsg.includes("500") ||
                  rawMsg.includes("503");
                const errorMsg = isTechnical
                  ? (lang === "bn" ? "একটু সমস্যা হয়েছে, আবার চেষ্টা করো" : "Something went wrong, please try again.")
                  : rawMsg;
                setMessages((prev) =>
                  prev.map((msg) =>
                    msg.id === assistantMessageId
                      ? {
                          ...msg,
                          text: errorMsg,
                          citations: [],
                          retryMessageId: retryMsgId,
                          isError: true,
                        }
                      : msg
                  )
                );
              }
            } catch {
              // Ignore partial JSON
            }
          }
        }
      }

      if (fullAssistantReply.trim()) {
        setJustCompleted(true);
        setTimeout(() => setJustCompleted(false), 2500);
        if (buddyVoiceEnabled) {
          voice.speakText(fullAssistantReply, "friendly", lang === "bn" ? "bn" : "en", assistantMessageId);
        }
      }
    } catch (err: unknown) {
      if ((err as Error)?.name !== "AbortError") {
        const errorMsg = lang === "bn" ? "একটু সমস্যা হয়েছে, আবার চেষ্টা করো" : "Something went wrong, please try again.";
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === assistantMessageId
              ? {
                  ...msg,
                  text: errorMsg,
                  citations: [],
                }
              : msg
          )
        );
      }
    } finally {
      // If "New chat" cleared the conversation mid-stream, do not touch the
      // new conversation's streaming state.
      if (chatEpochRef.current === epochAtSend) {
        setIsStreaming(false);
        setToolStatus(null);
        abortControllerRef.current = null;
      }
      setMessages((prev) =>
        prev.map((msg) => (msg.id === assistantMessageId ? { ...msg, isStreaming: false } : msg))
      );
    }
  };

  const handleCancel = () => {
    abortControllerRef.current?.abort();
    setIsStreaming(false);
  };

  const findLastUserQuery = (): string => {
    const retryKeywords = ["try again", "retry", "আবার চেষ্টা করো", "আবার চেষ্টা কর", "আবার বলো", "আবার বলো তো"];
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].sender === "user" && messages[i].text) {
        const textLower = messages[i].text.trim().toLowerCase();
        if (!retryKeywords.some((kw) => textLower === kw || textLower.startsWith(kw))) {
          return messages[i].text;
        }
      }
    }
    return "";
  };

  return (
    <div
      className="tb-chat-shell"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "calc(100dvh - 120px)",
        maxHeight: "880px",
        width: "100%",
        backgroundColor: "var(--color-surface)",
        borderRadius: "var(--radius-lg)",
        border: "1px solid var(--color-border)",
        overflow: "hidden",
        boxShadow: "var(--shadow-sm)",
      }}
    >
      {/* Header Bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "var(--space-3) var(--space-4)",
          borderBottom: "1px solid var(--color-border)",
          backgroundColor: "var(--color-surface-hover)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
          {hasUserStartedChat ? (() => {
            const latestAssistant = [...messages].reverse().find((m) => m.sender === "assistant");
            const hasLatestError =
              !isStreaming &&
              !!latestAssistant &&
              (latestAssistant.isError ||
                latestAssistant.text.includes("সমস্যা হয়েছে") ||
                latestAssistant.text.includes("failed"));

            const activeMascotState: MascotState = isStreaming || toolStatus || voice.isRecording || voice.isSpeaking || justCompleted
              ? voice.deriveMascotState(isStreaming, toolStatus, justCompleted)
              : hasLatestError
                ? "confused"
                  : voice.deriveMascotState(isStreaming, toolStatus, justCompleted);

            const activeCustomBubble = isStreaming || toolStatus || voice.isRecording || voice.isSpeaking
              ? undefined
              : hasLatestError
                ? (lang === "bn" ? "একটু সমস্যা হয়েছে! আবার চেষ্টা করো " : "Hit a snag! Try again ")
                  : justCompleted
                    ? (lang === "bn" ? "দারুণ প্রশ্ন! বুঝিয়ে দিয়েছি " : "Great question! Solved it ")
                    : undefined;

            return (
              <ThinkBuddyMascot
                state={activeMascotState}
                mouthLevel={voice.mouthLevel}
                micLevel={voice.micLevel}
                size={64}
                showCaption={false}
                customBubble={activeCustomBubble}
              />
            );
          })() : (
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: "var(--radius-lg)",
                backgroundColor: "rgba(16, 185, 129, 0.12)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <StaticMascotAvatar size={32} />
            </div>
          )}
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <h2 style={{ fontSize: "var(--text-base)", fontWeight: 700, margin: 0, color: "var(--color-text-primary)" }}>
                {lang === "bn" ? "সহায়ক এআই (বাডি)" : "AI Tutor (Buddy)"}
              </h2>
            </div>
            <div style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
              {lang === "bn" ? "এনসিটিবি পাঠ্যবই সহায়ক" : "NCTB Curriculum Study Companion"}
            </div>
          </div>
        </div>

        {/* Compact controls: class from profile, subject Auto, answer Short */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", width: "100%" }}>
          <select
            value={selectedClass}
            onChange={(e) => { classTouchedRef.current = true; setSelectedClass(parseInt(e.target.value, 10)); }}
            aria-label={lang === "bn" ? "শ্রেণি" : "Class"}
            style={{ flex: "1 1 92px", minWidth: 0, minHeight: 40, fontSize: 13, padding: "6px 8px", borderRadius: "var(--radius-md)", border: "1px solid var(--color-border)", backgroundColor: "var(--color-surface)", color: "var(--color-text-primary)", cursor: "pointer", fontWeight: 600 }}
          >
            <option value={6}>{lang === "bn" ? "৬ষ্ঠ শ্রেণি" : "Class 6"}</option>
            <option value={7}>{lang === "bn" ? "৭ম শ্রেণি" : "Class 7"}</option>
            <option value={8}>{lang === "bn" ? "৮ম শ্রেণি" : "Class 8"}</option>
            <option value={9}>{lang === "bn" ? "৯ম শ্রেণি" : "Class 9"}</option>
            <option value={10}>{lang === "bn" ? "১০ম শ্রেণি" : "Class 10"}</option>
            <option value={11}>{lang === "bn" ? "একাদশ (HSC)" : "Class 11 (HSC)"}</option>
            <option value={12}>{lang === "bn" ? "দ্বাদশ (HSC)" : "Class 12 (HSC)"}</option>
            <option value={13}>{lang === "bn" ? "ভর্তি (Admission)" : "Admission"}</option>
          </select>
          <select
            value={selectedSubject}
            onChange={(e) => handleSubjectChange(e.target.value)}
            aria-label={lang === "bn" ? "বিষয় নির্বাচন" : "Select subject"}
            style={{ flex: "1 1 92px", minWidth: 0, minHeight: 40, fontSize: 13, padding: "6px 8px", borderRadius: "var(--radius-md)", border: "1px solid var(--color-border)", backgroundColor: "var(--color-surface)", color: "var(--color-text-primary)", cursor: "pointer", fontWeight: 600 }}
          >
            {BUDDY_SUBJECTS.map((sub) => (
              <option key={sub.value || "auto"} value={sub.value}>{lang === "bn" ? sub.bn : sub.en}</option>
            ))}
          </select>
          <select
            value={answerLength}
            onChange={(e) => handleAnswerLengthChange(e.target.value as AnswerLength)}
            aria-label={lang === "bn" ? "উত্তরের দৈর্ঘ্য" : "Answer length"}
            style={{ flex: "1 1 92px", minWidth: 0, minHeight: 40, fontSize: 13, padding: "6px 8px", borderRadius: "var(--radius-md)", border: "1px solid var(--color-border)", backgroundColor: "var(--color-surface)", color: "var(--color-text-primary)", cursor: "pointer", fontWeight: 600 }}
          >
            <option value="brief">{lang === "bn" ? "সংক্ষিপ্ত" : "Short"}</option>
            <option value="detailed">{lang === "bn" ? "বিস্তারিত" : "Detailed"}</option>
          </select>
          <button
            type="button"
            onClick={handleNewChat}
            disabled={!hasUserStartedChat}
            title={lang === "bn" ? "নতুন চ্যাট শুরু করো" : "Start a new chat"}
            aria-label={lang === "bn" ? "নতুন চ্যাট" : "New Chat"}
            style={{ flex: "0 0 auto", minHeight: 40, padding: "6px 10px", borderRadius: "var(--radius-md)", border: "1px solid var(--color-border)", backgroundColor: "var(--color-surface)", color: "var(--color-text-secondary)", fontSize: 12, fontWeight: 600, cursor: hasUserStartedChat ? "pointer" : "not-allowed", opacity: hasUserStartedChat ? 1 : 0.5, display: "inline-flex", alignItems: "center", gap: 5 }}
          >
            <RotateCcw size={14} />
            <span>{lang === "bn" ? "নতুন" : "New"}</span>
          </button>
        </div>
      </div>

      {voice.voiceError && (
        <div
          style={{
            margin: "0 var(--space-4) var(--space-2) var(--space-4)",
            padding: "8px 12px",
            borderRadius: "var(--radius-md)",
            backgroundColor: "var(--tb-pop-wash)",
            border: "1px solid var(--tb-pop)",
            color: "var(--tb-pop)",
            fontSize: "var(--text-xs)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <span>{voiceErrorMessage(voice.voiceError, lang === "en" ? "en" : "bn")}</span>
          <button
            type="button"
            aria-label={lang === "bn" ? "বন্ধ করুন" : "Dismiss"}
            onClick={() => voice.clearVoiceError()}
            style={{
              background: "transparent",
              border: "none",
              cursor: "pointer",
              color: "var(--tb-pop)",
              fontWeight: "bold",
              fontSize: "14px",
            }}
          >
            ×
          </button>
        </div>
      )}

      {/* Messages Scroll Area */}
      <div
        ref={messagesContainerRef}
        onScroll={handleMessagesScroll}
        style={{
          flex: 1,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-4)",
          padding: "var(--space-3) var(--space-4)",
        }}
      >
        {!hasUserStartedChat ? (
          /* Center Welcome Stage (Duolingo-style Center Mascot) */
          <div
            style={{
              margin: "auto",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              padding: "var(--space-6) var(--space-4)",
              textAlign: "center",
              maxWidth: 580,
              width: "100%",
            }}
          >
            {/* 3D Duolingo Mascot at Center */}
            <div style={{ marginBottom: "var(--space-3)" }}>
              <ThinkBuddyMascot
                state={voice.deriveMascotState(isStreaming, toolStatus, justCompleted)}
                mouthLevel={voice.mouthLevel}
                micLevel={voice.micLevel}
                size={124}
                customBubble={
                  voice.isRecording
                    ? " শুনছি... বলো!"
                    : "কী জানতে চাও? আমি প্রস্তুত! "
                }
              />
            </div>

            <h2
              style={{
                fontSize: "var(--text-lg)",
                fontWeight: 800,
                color: "var(--color-text-primary)",
                margin: "0 0 var(--space-2) 0",
              }}
            >
              {lang === "bn" ? "নমস্কার! আমি বাডি (Buddy)" : "Hello! I'm Buddy"}
            </h2>
            <p
              style={{
                fontSize: "var(--text-xs)",
                color: "var(--color-text-secondary)",
                margin: "0 0 var(--space-5) 0",
                lineHeight: 1.6,
                maxWidth: 440,
              }}
            >
              {lang === "bn"
                ? "তোমার পাঠ্যবইয়ের যেকোনো অঙ্ক বা অধ্যায় নিয়ে প্রশ্ন করো — লিখে অথবা সরাসরি মুখে বলে!"
                : "Ask me any question about your curriculum textbook, chapters, or exercises — type or speak directly!"}
            </p>

            {/* Fun Voice CTA Button */}
            <div style={{ marginBottom: "var(--space-5)" }}>
              <button
                type="button"
                onClick={() => (voice.isRecording ? voice.stopRecording() : voice.startRecording())}
                disabled={!voice.cloudVoiceAvailable && !voice.speechRecognitionSupported}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "11px 24px",
                  borderRadius: "var(--radius-full)",
                  background: voice.isRecording
                    ? "var(--tb-wrong)"
                    : "var(--tb-accent)",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: "13px",
                  border: "none",
                  boxShadow: voice.isRecording
                    ? "0 0 0 6px rgba(239, 68, 68, 0.25), 0 4px 14px rgba(220, 38, 38, 0.4)"
                    : "0 0 0 4px rgba(16, 185, 129, 0.18), 0 4px 12px rgba(16, 185, 129, 0.3)",
                  cursor: "pointer",
                  transition: "all 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
                  transform: voice.isRecording ? "scale(1.05)" : "scale(1)",
                }}
                title={L(lang, "মাইক চেপে মুখে বলো", "Tap the mic and speak")}
              >
                <Mic size={18} />
                <span>
                  {voice.isRecording
                    ? lang === "bn"
                      ? "শুনছি... কথা শেষ হলে চাপ দাও"
                      : "Listening... click when done"
                    : lang === "bn"
                      ? "মুখে বলো — আমি শুনে সমাধান দেবো! "
                      : "Speak to Buddy — I'll solve it! "}
                </span>
              </button>
            </div>

            {/* Quick Suggestions Centered */}
            <div style={{ width: "100%", maxWidth: 520 }}>
              <div
                style={{
                  fontSize: "var(--text-xs)",
                  color: "var(--color-text-muted)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  marginBottom: "var(--space-2)",
                  fontWeight: 600,
                }}
              >
                <Sparkles size={13} color="var(--tb-accent)" />
                <span>{lang === "bn" ? "অথবা যেকোনো একটি বিষয় দিয়ে শুরু করো:" : "Or pick a topic to start:"}</span>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "var(--space-2)" }}>
                {STARTER_CHIPS.map((chip, idx) => (
                  <button
                    key={idx}
                    onClick={() => handleSend(chip.query)}
                    style={{
                      fontSize: "11px",
                      padding: "6px 12px",
                      borderRadius: "var(--radius-full)",
                      border: "1px solid var(--color-border)",
                      backgroundColor: "var(--color-surface)",
                      color: "var(--color-text-primary)",
                      cursor: "pointer",
                      fontWeight: 500,
                      boxShadow: "0 1px 2px rgba(0,0,0,0.04)",
                      transition: "all 0.15s ease",
                    }}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <>
            {messages.map((msg) => {
          const isUser = msg.sender === "user";
          const isErrorMsg =
            !isUser && (msg.text.includes("সমস্যা হয়েছে") || msg.text.includes("failed"));
          return (
            <div
              key={msg.id}
              style={{
                display: "flex",
                gap: "var(--space-2)",
                alignSelf: isUser ? "flex-end" : "flex-start",
                maxWidth: "88%",
              }}
            >
              {!isUser && (
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: "var(--radius-full)",
                    backgroundColor: "var(--color-primary-surface)",
                    color: "var(--color-primary)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                    marginTop: 2,
                  }}
                >
                  <StaticMascotAvatar size={30} />
                </div>
              )}

              <div
                style={{
                  backgroundColor: isUser ? "var(--color-primary)" : "var(--color-surface-hover)",
                  color: isUser ? "var(--color-text-inverse)" : "var(--color-text-primary)",
                  padding: "var(--space-3) var(--space-4)",
                  borderRadius: "var(--radius-lg)",
                  fontSize: "var(--text-base)",
                  lineHeight: 1.6,
                }}
              >
                {msg.isStreaming && !msg.text && toolStatus && (
                  <div
                    style={{
                      fontSize: "var(--text-xs)",
                      color: "var(--color-text-muted)",
                      fontStyle: "italic",
                      marginBottom: 4,
                    }}
                  >
                    {toolStatus}
                  </div>
                )}

                <MathRenderer content={msg.text} />

                {/* Progressive streaming dots */}
                {msg.isStreaming && (
                  <span style={{ marginLeft: 4, opacity: 0.6 }}>...</span>
                )}

                {!isUser && !msg.isStreaming && msg.text && (
                  <div style={{ marginTop: 6, display: "flex", gap: 10, alignItems: "center" }}>
                    <button
                      type="button"
                      onClick={() =>
                        voice.isSpeaking && voice.speakingMessageId === msg.id
                          ? voice.stopSpeaking()
                          : voice.speakText(msg.text, "friendly", lang === "bn" ? "bn" : "en", msg.id)
                      }
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        fontSize: "var(--text-xs)",
                        color: "var(--color-text-muted)",
                        background: "transparent",
                        border: "none",
                        cursor: "pointer",
                        padding: 0,
                      }}
                    >
                      <Volume2 size={13} />
                      <span>{voice.isSpeaking && voice.speakingMessageId === msg.id ? (lang === "bn" ? "থামাও" : "Stop") : (lang === "bn" ? "শোনো" : "Listen")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => voice.speakText(msg.text, "friendly", lang === "bn" ? "bn" : "en", msg.id)}
                      title={lang === "bn" ? "পুনরায় শোনো" : "Replay"}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        fontSize: "var(--text-xs)",
                        color: "var(--color-text-muted)",
                        background: "transparent",
                        border: "none",
                        cursor: "pointer",
                        padding: 0,
                      }}
                    >
                      <RotateCcw size={12} />
                      <span>{lang === "bn" ? "পুনরায় শোনো" : "Replay"}</span>
                    </button>
                  </div>
                )}

                {/* Friendly Inline Retry Button */}
                {(isErrorMsg || msg.isError) && !isStreaming && (
                  <div style={{ marginTop: "var(--space-2)" }}>
                    <button
                      onClick={() => handleSend(findLastUserQuery(), msg.retryMessageId)}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        backgroundColor: "var(--color-primary)",
                        color: "var(--color-text-inverse)",
                        padding: "6px 12px",
                        borderRadius: "var(--radius-md)",
                        fontSize: "var(--text-xs)",
                        fontWeight: 600,
                        marginTop: 4,
                      }}
                    >
                      <RotateCcw size={14} />
                      <span>{lang === "bn" ? "আবার চেষ্টা করো" : "Try Again"}</span>
                    </button>
                  </div>
                )}

                {/* Textbook Citations (Rule 7, 8) */}
                {msg.citations && msg.citations.length > 0 && (
                  <div
                    style={{
                      marginTop: "var(--space-3)",
                      paddingTop: "var(--space-2)",
                      borderTop: "1px solid var(--color-border)",
                      display: "flex",
                      flexDirection: "column",
                      gap: "var(--space-1)",
                    }}
                  >
                    <div style={{ fontSize: "var(--text-xs)", fontWeight: 600, color: "var(--color-text-muted)" }}>
                      {t.chat.citations}
                    </div>
                    {msg.citations.map((cite, idx) => (
                      <div
                        key={idx}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "var(--space-1)",
                          fontSize: "var(--text-xs)",
                          backgroundColor: "var(--color-surface)",
                          color: "var(--color-primary)",
                          padding: "2px 8px",
                          borderRadius: "var(--radius-sm)",
                          border: "1px solid var(--color-border)",
                        }}
                      >
                        <BookOpen size={12} />
                        <span>
                          {[cite.book_title, citationChapterLabel(cite, lang)]
                            .filter(Boolean)
                            .join(" • ")}{" "}
                          • {t.chat.page}{" "}
                          {lang === "bn" ? toBengaliDigits(cite.printed_page) : cite.printed_page}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

              </div>

              {isUser && (
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: "var(--radius-full)",
                    backgroundColor: "var(--color-secondary-surface)",
                    color: "var(--color-secondary)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                    marginTop: 2,
                  }}
                >
                  <User size={18} />
                </div>
              )}
            </div>
          );
        })}
          </>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Image Preview Thumbnail if attached */}
      {attachedImage && (
        <div
          style={{
            padding: "var(--space-2) var(--space-4)",
            backgroundColor: "var(--color-surface-hover)",
            borderTop: "1px solid var(--color-border)",
            display: "flex",
            alignItems: "center",
            gap: "var(--space-2)",
          }}
        >
          <div style={{ position: "relative", width: 48, height: 48, borderRadius: 4, overflow: "hidden", border: "1px solid var(--color-border)" }}>
            <img src={attachedImage} alt="Attachment" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
            <button
              onClick={() => setAttachedImage(null)}
              style={{
                position: "absolute",
                top: 2,
                right: 2,
                backgroundColor: "rgba(0,0,0,0.6)",
                color: "#fff",
                borderRadius: "50%",
                width: 16,
                height: 16,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <X size={12} />
            </button>
          </div>
          <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
            {lang === "bn" ? "খাতা/বইয়ের ছবি সংযুক্ত হয়েছে" : "Photo attached"}
          </span>
        </div>
      )}

      {/* Input & Action Bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "var(--space-2)",
          padding: "var(--space-3) var(--space-4)",
          borderTop: "1px solid var(--color-border)",
          backgroundColor: "var(--color-surface)",
        }}
      >
        {/* Voice Mic Control */}
        <button
          type="button"
          onClick={() => setVoiceLang((v) => (v === "bn" ? "en" : "bn"))}
          aria-label="Toggle voice language Bangla English"
          title={voiceLang === "bn" ? "Voice language: বাংলা (tap for English)" : "Voice language: English (tap for বাংলা)"}
          style={{
            padding: "7px 10px",
            borderRadius: "var(--radius-full)",
            border: "1px solid var(--color-border)",
            backgroundColor: "var(--color-surface-hover)",
            color: "var(--color-text-secondary)",
            cursor: "pointer",
            fontWeight: 700,
            fontSize: "11px",
            flexShrink: 0,
          }}
        >
          {voiceLang === "bn" ? "বাংলা" : "EN"}
        </button>
        {voice.isRecording ? (
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: "var(--text-xs)", color: "var(--tb-wrong)", fontWeight: 600 }}>
              ● {voice.recordingSeconds}s
            </span>
            <button
              type="button"
              onClick={voice.stopRecording}
              aria-label="Stop recording"
              style={{
                padding: "6px 10px",
                borderRadius: "var(--radius-md)",
                backgroundColor: "var(--tb-wrong)",
                color: "#fff",
                border: "none",
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                fontSize: "var(--text-xs)",
              }}
            >
              <Square size={12} />
              <span>Stop</span>
            </button>
            <button
              type="button"
              onClick={voice.cancelRecording}
              aria-label="Cancel recording"
              style={{
                padding: "6px 8px",
                borderRadius: "var(--radius-md)",
                backgroundColor: "var(--color-surface-hover)",
                color: "var(--color-text-secondary)",
                border: "1px solid var(--color-border)",
                cursor: "pointer",
                fontSize: "var(--text-xs)",
              }}
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={voice.startRecording}
            disabled={
              isStreaming ||
              voice.isTranscribing ||
              (!voice.cloudVoiceAvailable && !voice.speechRecognitionSupported)
            }
            aria-label="Start voice recording"
            title={
              !voice.cloudVoiceAvailable && !voice.speechRecognitionSupported
                ? lang === "bn"
                  ? "এই ব্রাউজারে ভয়েস সমর্থিত নয়। লিখে প্রশ্ন করুন।"
                  : "Voice typing not supported in this browser. Please type."
                : voice.isTranscribing
                ? "Transcribing..."
                : "Speak to Buddy"
            }
            style={{
              padding: "7px 12px",
              borderRadius: "var(--radius-full)",
              border: "1px solid rgba(16, 185, 129, 0.3)",
              backgroundColor: "rgba(16, 185, 129, 0.08)",
              color: "var(--tb-accent)",
              cursor:
                !voice.cloudVoiceAvailable && !voice.speechRecognitionSupported
                  ? "not-allowed"
                  : "pointer",
              opacity:
                !voice.cloudVoiceAvailable && !voice.speechRecognitionSupported ? 0.5 : 1,
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontWeight: 600,
              fontSize: "12px",
              transition: "all 0.15s ease",
            }}
          >
            <Mic size={16} />
            <span style={{ fontSize: "11px", fontWeight: 700 }}>
              {lang === "bn" ? "মুখে বলো" : "Voice"}
            </span>
          </button>
        )}
        {/* Hidden Camera/Photo Input */}
        <input
          type="file"
          accept="image/*"
          ref={fileInputRef}
          style={{ display: "none" }}
          onChange={handleImageSelect}
        />
        <button
          onClick={() => fileInputRef.current?.click()}
          title={lang === "bn" ? "ছবি তুলুন বা আপলোড করুন" : "Upload or capture photo"}
          style={{
            padding: 8,
            borderRadius: "var(--radius-md)",
            border: "1px solid var(--color-border)",
            backgroundColor: "var(--color-surface-hover)",
            color: "var(--color-text-secondary)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Camera size={18} />
        </button>

        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleSend()}
          placeholder={lang === "bn" ? "প্রশ্ন লিখো..." : "Ask Buddy..."}
          disabled={isStreaming}
          style={{
            flex: 1,
            minWidth: 0,
            padding: "var(--space-2) var(--space-3)",
            borderRadius: "var(--radius-md)",
            border: "1px solid var(--color-border)",
            backgroundColor: "var(--color-surface)",
            fontSize: "var(--text-sm)",
          }}
        />

        {isStreaming ? (
          <button
            onClick={handleCancel}
            className="btn-secondary"
            style={{ color: "var(--color-danger)", padding: 8 }}
            title={t.chat.cancel}
          >
            <StopCircle size={20} />
          </button>
        ) : (
          <button
            onClick={() => handleSend()}
            disabled={!input.trim() && !attachedImage}
            className="btn-primary"
            style={{ padding: "8px 14px" }}
            aria-label={t.chat.ask}
          >
            <Send size={18} />
          </button>
        )}
      </div>
    </div>
  );
};
