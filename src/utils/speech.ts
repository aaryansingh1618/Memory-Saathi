import { useState, useEffect, useRef, useCallback } from "react";

export const LANG_MAP: Record<string, string> = {
  EN: "en-IN",
  HI: "hi-IN",
  BN: "bn-IN",
  AS: "as-IN",
};

// ── Audio Feedback Cues (Web Audio API - Zero dependencies, 100% reliable) ────
let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    if (!sharedAudioCtx) {
      const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtxClass) {
        sharedAudioCtx = new AudioCtxClass();
      }
    }
    if (sharedAudioCtx && sharedAudioCtx.state === "suspended") {
      sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function playAudioCue(type: "mic_start" | "mic_stop" | "matched" | "error" | "click"): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    if (type === "mic_start") {
      // Gentle rising double beep
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.exponentialRampToValueAtTime(660, now + 0.12);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.18);
    } else if (type === "mic_stop") {
      // Gentle falling tone
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(550, now);
      osc.frequency.exponentialRampToValueAtTime(370, now + 0.15);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.16);
    } else if (type === "matched") {
      // Warm uplifting major triad chime (C5 -> E5 -> G5)
      const freqs = [523.25, 659.25, 783.99];
      freqs.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const startTime = now + idx * 0.08;
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, startTime);
        gain.gain.setValueAtTime(0.12, startTime);
        gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.3);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(startTime);
        osc.stop(startTime + 0.32);
      });
    } else if (type === "error") {
      // Soft low tone
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(280, now);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.22);
    } else if (type === "click") {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(800, now);
      gain.gain.setValueAtTime(0.03, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.05);
    }
  } catch {
    // Ignore audio cue errors safely
  }
}

// ── Text-To-Speech Synthesis Engine ───────────────────────────────────────────
export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

let cachedVoices: SpeechSynthesisVoice[] = [];

function loadVoices(): SpeechSynthesisVoice[] {
  if (!isSpeechSynthesisSupported()) return [];
  if (cachedVoices.length > 0) return cachedVoices;
  const voices = window.speechSynthesis.getVoices();
  if (voices && voices.length > 0) {
    cachedVoices = voices;
  }
  return cachedVoices;
}

if (typeof window !== "undefined" && isSpeechSynthesisSupported()) {
  window.speechSynthesis.onvoiceschanged = () => {
    cachedVoices = window.speechSynthesis.getVoices();
  };
}

function findBestVoice(lang = "EN"): SpeechSynthesisVoice | null {
  const voices = loadVoices();
  if (!voices || voices.length === 0) return null;

  const targetLang = (LANG_MAP[lang] || "en-IN").toLowerCase();
  const langPrefix = targetLang.split("-")[0];

  // 1. Exact language match
  const exact = voices.find((v) => v.lang.toLowerCase() === targetLang);
  if (exact) return exact;

  // 2. Language prefix match (e.g. 'hi' for Hindi, 'bn' for Bengali)
  const prefix = voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));
  if (prefix) return prefix;

  // 3. Indian English or gentle local voice
  if (lang === "EN") {
    const indianEn = voices.find((v) => v.lang.toLowerCase().includes("en-in") || v.name.toLowerCase().includes("india"));
    if (indianEn) return indianEn;
    const standardEn = voices.find((v) => v.lang.toLowerCase().startsWith("en"));
    if (standardEn) return standardEn;
  }

  // 4. Default voice
  const defaultVoice = voices.find((v) => v.default);
  return defaultVoice || voices[0] || null;
}

export function speakText(text: string, lang = "EN"): Promise<void> {
  return new Promise((resolve) => {
    if (!isSpeechSynthesisSupported() || !text) {
      resolve();
      return;
    }

    try {
      // Resume audio context if user interacted
      getAudioContext();

      // Clean emojis, markdown symbols, and bracket tags
      const clean = text
        .replace(/([\u2700-\u27BF]|[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD10-\uDDFF])/g, "")
        .replace(/\*\*/g, "")
        .replace(/[*_#`]/g, "")
        .replace(/—/g, " - ")
        .trim();

      if (!clean) {
        resolve();
        return;
      }

      window.speechSynthesis.cancel();

      // Small delay prevents Chromium cancel-race bug
      setTimeout(() => {
        try {
          const utterance = new SpeechSynthesisUtterance(clean);
          utterance.lang = LANG_MAP[lang] || "en-IN";
          utterance.rate = 0.88; // Calm, respectful pace for cognitive exercises
          utterance.pitch = 1.0;

          const voice = findBestVoice(lang);
          if (voice) {
            utterance.voice = voice;
          }

          let hasEnded = false;
          const finish = () => {
            if (!hasEnded) {
              hasEnded = true;
              delete (window as any).__saathiActiveUtterance;
              resolve();
            }
          };

          utterance.onend = finish;
          utterance.onerror = finish;

          // Prevent Chrome garbage collection bug by pinning reference to window
          (window as any).__saathiActiveUtterance = utterance;

          // Chrome watchdog: resolve if stuck after maximum calculated duration
          const safetyTimeout = Math.max(4000, clean.split(" ").length * 500 + 3000);
          setTimeout(finish, safetyTimeout);

          window.speechSynthesis.speak(utterance);
        } catch {
          resolve();
        }
      }, 40);
    } catch {
      resolve();
    }
  });
}

export function stopSpeaking(): void {
  if (isSpeechSynthesisSupported()) {
    try {
      window.speechSynthesis.cancel();
      delete (window as any).__saathiActiveUtterance;
    } catch {
      // Safe ignore
    }
  }
}

// ── Speech Recognition Engine ─────────────────────────────────────────────────
export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === "undefined") return false;
  return "SpeechRecognition" in window || "webkitSpeechRecognition" in window;
}

export function cleanTranscript(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,\/#!$%\^&\*;:{}=\-_`~()?"'–—]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Relational synonyms in Hindi & English
const SYNONYM_MAP: Record<string, string[]> = {
  son: ["beta", "ladka", "son", "putra", "betaji"],
  daughter: ["beti", "ladki", "daughter", "putri", "betiji"],
  husband: ["pati", "husband", "patidev", "swami", "parivar"],
  wife: ["patni", "wife", "dharampatni", "mrs"],
  sister: ["behan", "sister", "didi", "chhoti", "badi"],
  brother: ["bhai", "brother", "bhaiya", "veer"],
  doctor: ["doctor", "dr", "doctor sahab", "daktar", "chikitsak"],
  nurse: ["nurse", "sister", "caregiver", "attendant"],
  uncle: ["uncle", "chacha", "tau", "mama", "fufa", "uncle ji"],
  friend: ["friend", "dost", "mitra", "saathi", "yaar"],
  neighbour: ["neighbour", "neighbor", "padosi", "padosan"],
  father: ["father", "papa", "pitaji", "dad"],
  mother: ["mother", "maa", "mataji", "mom", "ammi"],
};

// Ordinal and number mappings to option indexes
const ORDINAL_MAP: Record<string, number> = {
  "1": 0,
  "one": 0,
  "first": 0,
  "1st": 0,
  "option 1": 0,
  "option one": 0,
  "choice 1": 0,
  "number 1": 0,
  "number one": 0,
  "pehla": 0,
  "pehla option": 0,
  "pehla wala": 0,
  "ek": 0,
  "ek number": 0,

  "2": 1,
  "two": 1,
  "second": 1,
  "2nd": 1,
  "option 2": 1,
  "option two": 1,
  "choice 2": 1,
  "number 2": 1,
  "number two": 1,
  "dusra": 1,
  "doosra": 1,
  "dusra option": 1,
  "doosra option": 1,
  "dusra wala": 1,
  "do": 1,
  "do number": 1,

  "3": 2,
  "three": 2,
  "third": 2,
  "3rd": 2,
  "option 3": 2,
  "option three": 2,
  "choice 3": 2,
  "number 3": 2,
  "number three": 2,
  "teesra": 2,
  "teesra option": 2,
  "teesra wala": 2,
  "teen": 2,
  "teen number": 2,

  "4": 3,
  "four": 3,
  "fourth": 3,
  "4th": 3,
  "option 4": 3,
  "option four": 3,
  "choice 4": 3,
  "number 4": 3,
  "number four": 3,
  "chautha": 3,
  "chautha option": 3,
  "chautha wala": 3,
  "char": 3,
  "char number": 3,
};

/**
 * Enhanced Intelligent Speech Matching Engine
 * Handles:
 * 1. Number & Ordinal speech ("Option 2", "Second", "Doosra wala", "1")
 * 2. Natural Person Name matching ("Deepak", "Dr Deepak", "Doctor Deepak")
 * 3. Relational titles & Hindi synonyms ("Beta", "Pati", "Doctor sahab", "Son")
 * 4. Conversational speech ("I think it is Deepak", "Yeh toh Rahul hai")
 * 5. Punctuation stripping & Substring scoring
 */
export function findBestMatch(
  transcript: string,
  options: string[]
): { match: string; score: number; index: number } | null {
  if (!transcript || !options || options.length === 0) return null;
  const cleanedInput = cleanTranscript(transcript);
  if (!cleanedInput) return null;

  // 1. Check Ordinal / Number direct match (e.g. "option 2", "second", "doosra", "2")
  for (const [phrase, optIndex] of Object.entries(ORDINAL_MAP)) {
    if (
      cleanedInput === phrase ||
      cleanedInput.startsWith(phrase + " ") ||
      cleanedInput.endsWith(" " + phrase) ||
      cleanedInput.includes(" " + phrase + " ")
    ) {
      if (options[optIndex]) {
        return { match: options[optIndex], score: 0.98, index: optIndex };
      }
    }
  }

  let bestMatch: string | null = null;
  let bestIndex = -1;
  let highestScore = 0;

  for (let idx = 0; idx < options.length; idx++) {
    const option = options[idx];
    const cleanedOpt = cleanTranscript(option);

    // Exact full equality
    if (cleanedInput === cleanedOpt) {
      return { match: option, score: 1.0, index: idx };
    }

    // Direct Substring containment
    if (cleanedInput.includes(cleanedOpt) || cleanedOpt.includes(cleanedInput)) {
      const score = Math.min(cleanedInput.length, cleanedOpt.length) / Math.max(cleanedInput.length, cleanedOpt.length);
      const boosted = 0.65 + score * 0.35;
      if (boosted > highestScore) {
        highestScore = boosted;
        bestMatch = option;
        bestIndex = idx;
      }
    }

    // Split option parts: "Dr. Deepak — Doctor" -> parts: ["dr deepak", "deepak", "doctor"]
    const optRawParts = option.split(/[—\-\(\)]+/).map((p) => cleanTranscript(p)).filter(Boolean);
    for (const part of optRawParts) {
      if (part.length > 2) {
        if (cleanedInput === part || cleanedInput.includes(part) || part.includes(cleanedInput)) {
          const score = 0.88;
          if (score > highestScore) {
            highestScore = score;
            bestMatch = option;
            bestIndex = idx;
          }
        }
      }
    }

    // Word-level token overlap
    const inputWords = cleanedInput.split(" ").filter((w) => w.length > 1);
    const optWords = cleanedOpt.split(" ").filter((w) => w.length > 1);

    // Expand optWords with common synonyms (e.g., 'son' -> ['beta', 'ladka'])
    const expandedOptWords = new Set<string>(optWords);
    for (const w of optWords) {
      for (const [, syns] of Object.entries(SYNONYM_MAP)) {
        if (syns.includes(w)) {
          syns.forEach((s) => expandedOptWords.add(s));
        }
      }
      // Handle title normalization like 'dr' <-> 'doctor'
      if (w === "dr") expandedOptWords.add("doctor");
      if (w === "doctor") expandedOptWords.add("dr");
    }

    const matchedTokens = inputWords.filter((w) => expandedOptWords.has(w));
    if (matchedTokens.length > 0) {
      // Score weighted heavily if a key distinct word (like a name or role) is said
      const tokenScore = 0.76 + 0.24 * (matchedTokens.length / Math.max(1, optWords.length));
      if (tokenScore > highestScore) {
        highestScore = tokenScore;
        bestMatch = option;
        bestIndex = idx;
      }
    }
  }

  return highestScore >= 0.5 && bestMatch !== null
    ? { match: bestMatch, score: highestScore, index: bestIndex }
    : null;
}

export interface UseSpeechRecognitionOptions {
  lang?: string;
  onResult?: (transcript: string, isFinal: boolean) => void;
  onTranscript?: (transcript: string) => void;
  onError?: (error: string) => void;
  continuous?: boolean;
}

export function useSpeechRecognition({
  lang = "EN",
  onResult,
  onTranscript,
  onError,
  continuous = true,
}: UseSpeechRecognitionOptions = {}) {
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [isSupported, setIsSupported] = useState(false);

  const recognitionRef = useRef<any>(null);
  const isListeningRef = useRef(false);

  // Store callbacks in refs to prevent unnecessary re-binding and teardowns
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const langRef = useRef(lang);
  langRef.current = lang;

  useEffect(() => {
    setIsSupported(isSpeechRecognitionSupported());
  }, []);

  const stopListening = useCallback(() => {
    isListeningRef.current = false;
    setIsListening(false);
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.stop();
      } catch {
        // Safe ignore
      }
      recognitionRef.current = null;
    }
    playAudioCue("mic_stop");
  }, []);

  const startListening = useCallback(() => {
    if (!isSpeechRecognitionSupported()) {
      onErrorRef.current?.("Speech recognition is not supported in this browser. Please use Chrome, Edge or Safari.");
      playAudioCue("error");
      return;
    }

    // If already running, clean up first
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.abort();
      } catch {
        // Safe ignore
      }
      recognitionRef.current = null;
    }

    try {
      const SpeechRecognitionClass = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      const recognition = new SpeechRecognitionClass();
      recognition.lang = LANG_MAP[langRef.current] || "en-IN";
      recognition.continuous = continuous;
      recognition.interimResults = true;
      recognition.maxAlternatives = 3;

      recognition.onstart = () => {
        isListeningRef.current = true;
        setIsListening(true);
        setTranscript("");
        playAudioCue("mic_start");
      };

      recognition.onresult = (event: any) => {
        let currentTranscript = "";
        let isFinal = false;

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const item = event.results[i];
          currentTranscript += item[0].transcript;
          if (item.isFinal) {
            isFinal = true;
          }
        }

        const trimmed = currentTranscript.trim();
        setTranscript(trimmed);
        onTranscriptRef.current?.(trimmed);
        onResultRef.current?.(trimmed, isFinal);
      };

      recognition.onerror = (event: any) => {
        const error = event.error;
        // Gracefully tolerate silence / no-speech without aborting session
        if (error === "no-speech") {
          return;
        }

        if (error === "not-allowed" || error === "service-not-allowed") {
          setIsListening(false);
          isListeningRef.current = false;
          playAudioCue("error");
          onErrorRef.current?.("Microphone permission denied. Please allow mic access in your browser address bar.");
          return;
        }

        if (error === "network") {
          setIsListening(false);
          isListeningRef.current = false;
          playAudioCue("error");
          onErrorRef.current?.("Voice network busy or offline. Please tap your answer directly or try again.");
          return;
        }

        // For other minor errors, notify gently
        onErrorRef.current?.(`Mic: ${error || "recognition paused"}`);
      };

      recognition.onend = () => {
        // If still flagged as listening (e.g. Chrome ended after silence), gracefully restart if continuous
        if (isListeningRef.current && continuous) {
          try {
            recognition.start();
            return;
          } catch {
            // Safe fall-through
          }
        }
        setIsListening(false);
        isListeningRef.current = false;
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (err: any) {
      setIsListening(false);
      isListeningRef.current = false;
      playAudioCue("error");
      onErrorRef.current?.(err?.message || "Failed to start microphone. Please check mic permissions.");
    }
  }, [continuous]);

  const toggleListening = useCallback(() => {
    if (isListeningRef.current || isListening) {
      stopListening();
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.onend = null;
          recognitionRef.current.onerror = null;
          recognitionRef.current.abort();
        } catch {
          // Safe ignore
        }
      }
    };
  }, []);

  return {
    isListening,
    transcript,
    isSupported,
    startListening,
    stopListening,
    toggleListening,
  };
}
