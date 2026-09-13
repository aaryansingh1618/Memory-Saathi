import React, { useState, useEffect, useRef } from "react";
import * as aiApi from "../api/ai";
import { useSpeechRecognition, speakText, stopSpeaking } from "../utils/speech";

interface SaathiChatbotProps {
  role: "patient" | "caregiver" | "doctor";
  patientId?: string;
  lang?: string;
  userName?: string;
}

interface ChatMsg {
  sender: "user" | "bot";
  text: string;
  time: string;
}

const TEAL = "#007B8A";
const TEAL_LIGHT = "#E6F4F5";
const CHARCOAL = "#1C2D27";
const SLATE = "#607274";

export default function SaathiChatbot({ role, patientId, lang = "EN", userName }: SaathiChatbotProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [speakingIndex, setSpeakingIndex] = useState<number | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Speech recognition for voice input
  const { isListening, transcript, isSupported: isSpeechSupported, toggleListening } = useSpeechRecognition({
    lang: lang === "HI" ? "HI" : "EN",
    onTranscript: (spoken) => {
      if (spoken) setInput(spoken);
    },
    onError: (err) => {
      console.warn("Chatbot speech recognition error:", err);
    },
  });

  // Set role-based initial greeting & default suggestions
  useEffect(() => {
    let initialGreeting = "";
    let initialSugg: string[] = [];

    if (role === "patient") {
      initialGreeting = `Namaste ${userName ? userName : ""}! Main aapka Memory Saathi hoon 🌸\nAapko koi game khelne me, samay samajhne me ya kisi bhi baat me madad chahiye ho, toh mujhse puchiye.`;
      initialSugg = [
        "Game kaise khele?",
        "Aaj kaunsa din hai?",
        "Mujhe thodi ghabrahat ho rahi hai",
        "Memory Bank kya hai?",
      ];
    } else if (role === "caregiver") {
      initialGreeting = `Hello ${userName ? userName : ""}! Main aapka Caregiver Support Guide hoon 🤝\nPatient ke behavior, sundowning, agitation, routine reminders ya caregiver burnout se juda koi bhi sawal pooch sakte hain.`;
      initialSugg = [
        "Sundowning (shaam ki bechaini) me kya kare?",
        "Patient gussa ya zidd kare toh kya kare?",
        "Routine reminder kaise set kare?",
        "Caregiver stress se kaise bache?",
      ];
    } else {
      initialGreeting = `Welcome, Dr. ${userName || "Doctor"} 👨‍⚕️\nI am your Clinical AI Assistant. I can help interpret domain performance scores, SM-2 decay trajectories, and 14-day decline alert metrics.`;
      initialSugg = [
        "Domain score drop ka interpretation bataye",
        "SM-2 retention decay curve explain kare",
        "Clinical report export kaise kare?",
        "Non-pharma CST therapy guidelines",
      ];
    }

    setMessages([
      {
        sender: "bot",
        text: initialGreeting,
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      },
    ]);
    setSuggestions(initialSugg);
  }, [role, userName]);

  // Auto-scroll to bottom of messages
  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isOpen]);

  // Stop speaking when chat closes
  useEffect(() => {
    if (!isOpen) {
      stopSpeaking();
      setSpeakingIndex(null);
    }
  }, [isOpen]);

  const handleSend = async (textToSend?: string) => {
    const text = (textToSend || input).trim();
    if (!text || isLoading) return;

    const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const userMsg: ChatMsg = { sender: "user", text, time };

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsLoading(true);

    try {
      const backendRole = role.toUpperCase() as "PATIENT" | "CAREGIVER" | "DOCTOR";
      const history = messages.slice(-4).map((m) => ({ sender: m.sender, text: m.text }));

      const res = await aiApi.sendChatMessage({
        message: text,
        role: backendRole,
        patientId,
        language: lang,
        history,
      });

      const botMsg: ChatMsg = {
        sender: "bot",
        text: res.reply,
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };

      setMessages((prev) => [...prev, botMsg]);
      if (res.suggestedQuestions && res.suggestedQuestions.length > 0) {
        setSuggestions(res.suggestedQuestions);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          sender: "bot",
          text: "Main abhi connect nahi kar paaya. Kripya thodi der baad dobara koshish karein ya niche diye gaye sujhav chunein.",
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleToggleSpeak = (idx: number, text: string) => {
    if (speakingIndex === idx) {
      stopSpeaking();
      setSpeakingIndex(null);
    } else {
      stopSpeaking();
      setSpeakingIndex(idx);
      speakText(text, lang === "HI" ? "HI" : "EN");
    }
  };

  const roleTitle =
    role === "patient" ? "Saathi Dost" : role === "caregiver" ? "Caregiver Guide" : "Clinical Assistant";
  const roleAvatar = role === "patient" ? "👵" : role === "caregiver" ? "🤝" : "👨‍⚕️";
  const headerTheme = role === "patient" ? TEAL : role === "caregiver" ? "#D97706" : "#2563EB";

  return (
    <>
      {/* ── Floating Chat Button ── */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        aria-label="Open AI Assistant"
        style={{
          position: "absolute",
          bottom: 24,
          right: 20,
          zIndex: 9999,
          width: 56,
          height: 56,
          borderRadius: 28,
          background: `linear-gradient(135deg, ${headerTheme} 0%, #004D56 100%)`,
          color: "white",
          border: "none",
          boxShadow: "0 8px 24px rgba(0,0,0,0.25)",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 24,
          transition: "transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1), box-shadow 0.2s",
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.transform = "scale(1.08)";
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.transform = "scale(1)";
        }}
      >
        {isOpen ? "✕" : roleAvatar}
        {!isOpen && (
          <span
            style={{
              position: "absolute",
              top: -3,
              right: -3,
              width: 15,
              height: 15,
              borderRadius: "50%",
              background: "#10B981",
              border: "2.5px solid white",
              animation: "pulse 2s infinite",
            }}
          />
        )}
      </button>

      {/* ── Chat Modal Drawer ── */}
      {isOpen && (
        <div
          style={{
            position: "absolute",
            bottom: 88,
            right: 14,
            left: 14,
            zIndex: 9999,
            height: 520,
            maxHeight: "calc(100% - 100px)",
            background: "#FFFFFF",
            borderRadius: 24,
            boxShadow: "0 18px 45px rgba(0,0,0,0.25), 0 4px 12px rgba(0,0,0,0.1)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            border: "1px solid #E5EAEA",
            animation: "slideIn 0.25s ease-out",
            fontFamily: "'Nunito', sans-serif",
          }}
        >
          {/* Header */}
          <div
            style={{
              background: `linear-gradient(135deg, ${headerTheme} 0%, #004D56 100%)`,
              padding: "14px 18px",
              color: "white",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              boxShadow: "0 2px 8px rgba(0,0,0,0.1)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: "50%",
                  background: "rgba(255,255,255,0.2)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 20,
                }}
              >
                {roleAvatar}
              </div>
              <div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>{roleTitle}</h3>
                <span style={{ fontSize: 11, opacity: 0.9, display: "flex", alignItems: "center", gap: 4 }}>
                  <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#4ADE80" }} /> Online & Ready
                </span>
              </div>
            </div>
            <button
              onClick={() => setIsOpen(false)}
              style={{
                background: "rgba(255,255,255,0.15)",
                border: "none",
                borderRadius: "50%",
                width: 30,
                height: 30,
                color: "white",
                fontSize: 14,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              ✕
            </button>
          </div>

          {/* Role Disclaimer Notice */}
          <div style={{ background: "#F0FDF4", padding: "6px 14px", borderBottom: "1px solid #DCFCE7" }}>
            <p style={{ margin: 0, fontSize: 10.5, color: "#166534", textAlign: "center" }}>
              {role === "patient"
                ? "🌸 Aapka surakshit aur supportive dost"
                : role === "caregiver"
                ? "🤝 Geriatric dementia guidance & support"
                : "ℹ️ Observational assistance — non-diagnostic"}
            </p>
          </div>

          {/* Messages Container */}
          <div
            style={{
              flex: 1,
              overflowY: "auto",
              padding: "14px 14px",
              display: "flex",
              flexDirection: "column",
              gap: 12,
              background: "#F8FAFB",
            }}
          >
            {messages.map((m, idx) => {
              const isBot = m.sender === "bot";
              return (
                <div
                  key={idx}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: isBot ? "flex-start" : "flex-end",
                    maxWidth: "88%",
                    alignSelf: isBot ? "flex-start" : "flex-end",
                  }}
                >
                  <div
                    style={{
                      background: isBot ? "#FFFFFF" : headerTheme,
                      color: isBot ? CHARCOAL : "#FFFFFF",
                      padding: "10px 14px",
                      borderRadius: isBot ? "18px 18px 18px 4px" : "18px 18px 4px 18px",
                      boxShadow: isBot ? "0 2px 8px rgba(0,0,0,0.06)" : "0 2px 8px rgba(0,123,138,0.25)",
                      fontSize: 13,
                      lineHeight: 1.45,
                      whiteSpace: "pre-wrap",
                      border: isBot ? "1px solid #EBF1F1" : "none",
                    }}
                  >
                    {m.text}
                  </div>

                  {/* Message footer with timestamp and TTS Listen button for bot */}
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      marginTop: 3,
                      fontSize: 10,
                      color: SLATE,
                      padding: "0 4px",
                    }}
                  >
                    <span>{m.time}</span>
                    {isBot && (
                      <button
                        onClick={() => handleToggleSpeak(idx, m.text)}
                        style={{
                          background: "none",
                          border: "none",
                          color: speakingIndex === idx ? "#DC2626" : TEAL,
                          fontSize: 11,
                          fontWeight: 700,
                          cursor: "pointer",
                          padding: "2px 4px",
                          display: "flex",
                          alignItems: "center",
                          gap: 3,
                        }}
                      >
                        {speakingIndex === idx ? "⏹️ Stop" : "🔊 Suniye"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

            {isLoading && (
              <div
                style={{
                  alignSelf: "flex-start",
                  background: "white",
                  padding: "10px 16px",
                  borderRadius: "18px 18px 18px 4px",
                  fontSize: 12,
                  color: SLATE,
                  boxShadow: "0 2px 8px rgba(0,0,0,0.06)",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <span>Saathi soch raha hai...</span>
                <span style={{ display: "inline-block", animation: "spin 1s linear infinite" }}>⏳</span>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Quick Suggestions Chips */}
          {suggestions.length > 0 && (
            <div
              style={{
                padding: "8px 12px",
                background: "white",
                borderTop: "1px solid #F0F4F4",
                display: "flex",
                gap: 6,
                overflowX: "auto",
                scrollbarWidth: "none",
              }}
            >
              {suggestions.map((s, i) => (
                <button
                  key={i}
                  onClick={() => handleSend(s)}
                  disabled={isLoading}
                  style={{
                    background: TEAL_LIGHT,
                    color: TEAL,
                    border: "none",
                    borderRadius: 100,
                    padding: "6px 11px",
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                    fontFamily: "'Nunito', sans-serif",
                    transition: "background 0.15s",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "#D2ECED";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = TEAL_LIGHT;
                  }}
                >
                  💬 {s}
                </button>
              ))}
            </div>
          )}

          {/* Listening indicator */}
          {isListening && (
            <div
              style={{
                padding: "6px 12px",
                background: "#EFF6FF",
                borderTop: "1px solid #BFDBFE",
                fontSize: 12,
                color: "#1D4ED8",
                fontWeight: 700,
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <span style={{ animation: "pulse 1s infinite" }}>🎙️</span>
              <span>{transcript ? `"${transcript}"` : (lang === "HI" ? "Aapki awaaz sun rahe hain... boliye" : "Listening to your voice... speak now")}</span>
            </div>
          )}

          {/* Input Bar */}
          <div
            style={{
              padding: "10px 12px 14px",
              background: "white",
              borderTop: "1px solid #E5EAEA",
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            {/* Mic button for voice input */}
            {isSpeechSupported && (
              <button
                onClick={toggleListening}
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: "50%",
                  border: isListening ? "2px solid #EF4444" : "1.5px solid #E5EAEA",
                  background: isListening ? "#FEE2E2" : "#F7FAFA",
                  color: isListening ? "#DC2626" : CHARCOAL,
                  fontSize: 16,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                  flexShrink: 0,
                  animation: isListening ? "micPulseRing 1.5s infinite" : "none",
                  transition: "all 0.15s",
                }}
                title={isListening ? "Listening... click to stop" : "Speak your question"}
              >
                {isListening ? "🎙️" : "🎤"}
              </button>
            )}

            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSend();
              }}
              placeholder={role === "patient" ? "Bol kar ya likh kar puchiye..." : "Ask any question..."}
              disabled={isLoading}
              style={{
                flex: 1,
                border: "1.5px solid #E5EAEA",
                borderRadius: 20,
                padding: "9px 14px",
                fontSize: 13,
                outline: "none",
                fontFamily: "'Nunito', sans-serif",
                color: CHARCOAL,
                background: "#F8FAFA",
              }}
            />

            <button
              onClick={() => handleSend()}
              disabled={!input.trim() || isLoading}
              style={{
                width: 38,
                height: 38,
                borderRadius: "50%",
                background: input.trim() && !isLoading ? headerTheme : "#E5EAEA",
                color: "white",
                border: "none",
                fontSize: 16,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: input.trim() && !isLoading ? "pointer" : "not-allowed",
                flexShrink: 0,
                transition: "background 0.15s",
              }}
            >
              ➤
            </button>
          </div>
        </div>
      )}
    </>
  );
}
