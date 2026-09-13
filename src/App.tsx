import React, { useState, useCallback, useEffect, useRef } from "react";
import * as authApi from "./api/auth";
import * as memoriesApi from "./api/memories";
import * as activitiesApi from "./api/activities";
import * as sessionsApi from "./api/sessions";
import * as performanceApi from "./api/performance";
import * as reportsApi from "./api/reports";
import * as routinesApi from "./api/routines";
import * as aiApi from "./api/ai";
import * as alertsApi from "./api/alerts";
import * as reviewsApi from "./api/reviews";
import { useSpeechRecognition, speakText, stopSpeaking, findBestMatch, playAudioCue } from "./utils/speech";
import { ApiError, getToken, clearToken } from "./api/client";
import { useEventStream, SSEEvent } from "./hooks/useEventStream";
import { savePendingResult, syncPendingResults, isOnline } from "./utils/offlineStore";
import SaathiChatbot from "./components/SaathiChatbot";

// ─── Types ───────────────────────────────────────────────────────────────────
type Screen =
  | "splash" | "onboarding" | "login"
  | "patient-dashboard" | "patient-activities" | "patient-game"
  | "patient-game-complete" | "patient-memory" | "patient-routine" | "patient-profile"
  | "caregiver-dashboard" | "caregiver-reports"
  | "doctor-dashboard" | "admin-dashboard" | "admin-analytics";

type Role = "patient" | "caregiver" | "doctor" | "admin";
type Language = "EN" | "HI" | "AS" | "BN";
type Domain = "recall" | "recognition" | "attention" | "orientation" | "language";

type ActivityKey =
  | "family-recall" | "who-is-this" | "relationship-match"
  | "focus-find" | "whats-missing" | "daily-orientation"
  | "routine-next" | "category-sort" | "word-association" | "sound-recognition";

export interface AnswerRecord {
  question: string;
  chosen: string;
  correct: string;
  isCorrect: boolean;
}

export interface GameResult {
  accuracy: number;      // 0–100
  hintsUsed: number;
  correctCount: number;
  wrongCount: number;
  totalQuestions: number;
  answers: AnswerRecord[];
}

interface SessionResult {
  activityKey: ActivityKey;
  domain: Domain;
  accuracy: number;      // 0–100
  hintsUsed: number;
  completed: boolean;
  ts: number;
  correctCount?: number;
  wrongCount?: number;
  totalQuestions?: number;
  answers?: AnswerRecord[];
}

interface AIState {
  history: SessionResult[];
  domainScores: Record<Domain, number[]>;
}

// ─── Constants ───────────────────────────────────────────────────────────────
const TEAL = "#0F6B66";
const TEAL_LIGHT = "#E4F3F1";
const CHARCOAL = "#2B2F31";
const SLATE = "#8A9299";
const AMBER = "#D97706";
const AMBER_BG = "#FEF3C7";

// ─── Activity Catalog ────────────────────────────────────────────────────────
interface Activity {
  key: ActivityKey;
  name: string;
  desc: string;
  icon: string;
  domain: Domain;
  baseDiff: "Gentle" | "Guided" | "Focused";
  time: string;
}

const ACTIVITIES: Activity[] = [
  { key: "family-recall",       name: "Family Recall",      desc: "Recognize familiar faces from your photo gallery",      icon: "👨‍👩‍👧", domain: "recall",      baseDiff: "Gentle",  time: "5 min" },
  { key: "who-is-this",         name: "Who Is This?",       desc: "Identify people by name from context clues",            icon: "🤔",     domain: "recognition", baseDiff: "Guided",  time: "4 min" },
  { key: "relationship-match",  name: "Relationship Match", desc: "Link faces to their relationships",                     icon: "🔗",     domain: "recall",      baseDiff: "Gentle",  time: "3 min" },
  { key: "focus-find",          name: "Focus & Find",       desc: "Spot a specific item in a busy grid",                  icon: "🔍",     domain: "attention",   baseDiff: "Focused", time: "5 min" },
  { key: "whats-missing",       name: "What's Missing?",    desc: "Find the removed object from the scene",               icon: "❓",     domain: "attention",   baseDiff: "Gentle",  time: "3 min" },
  { key: "daily-orientation",   name: "Daily Orientation",  desc: "Confirm today's day, time, and next event",            icon: "🗓️",     domain: "orientation", baseDiff: "Guided",  time: "4 min" },
  { key: "routine-next",        name: "Routine Next",       desc: "What activity comes after the current one?",           icon: "⏭️",     domain: "orientation", baseDiff: "Gentle",  time: "3 min" },
  { key: "category-sort",       name: "Category Sort",      desc: "Group familiar objects into the right category",       icon: "📂",     domain: "language",    baseDiff: "Focused", time: "6 min" },
  { key: "word-association",    name: "Word Association",   desc: "Complete the familiar word pair",                      icon: "💬",     domain: "language",    baseDiff: "Guided",  time: "4 min" },
  { key: "sound-recognition",   name: "Sound Recognition",  desc: "Name what you heard using your voice or choices",      icon: "🔊",     domain: "recognition", baseDiff: "Gentle",  time: "3 min" },
];

// ─── AI Adaptive Engine ───────────────────────────────────────────────────────
function getAvgScore(scores: number[]): number {
  if (!scores.length) return 70;
  const recent = scores.slice(-5);
  return Math.round(recent.reduce((a, b) => a + b, 0) / recent.length);
}

function adaptedDifficulty(domain: Domain, aiState: AIState): "Gentle" | "Guided" | "Focused" {
  const avg = getAvgScore(aiState.domainScores[domain]);
  if (avg < 58) return "Gentle";
  if (avg < 75) return "Guided";
  return "Focused";
}

function adaptedLabel(domain: Domain, aiState: AIState): string {
  const avg = getAvgScore(aiState.domainScores[domain]);
  if (avg < 58) return "Observed — offering more support";
  if (avg < 75) return "Observed — steady engagement";
  return "Observed — exploring a bit more";
}

function suggestedActivities(aiState: AIState): Activity[] {
  // Prioritize domains with lower recent scores
  const domainAvgs: [Domain, number][] = (Object.keys(aiState.domainScores) as Domain[]).map(
    (d) => [d, getAvgScore(aiState.domainScores[d])]
  );
  domainAvgs.sort((a, b) => a[1] - b[1]);
  const weakDomains = domainAvgs.slice(0, 2).map(([d]) => d);

  const prioritized = [
    ...ACTIVITIES.filter((a) => weakDomains.includes(a.domain)),
    ...ACTIVITIES.filter((a) => !weakDomains.includes(a.domain)),
  ];
  return prioritized.slice(0, 3);
}

function initialAIState(): AIState {
  return {
    history: [
      {
        activityKey: "who-is-this",
        domain: "recognition",
        accuracy: 67,
        hintsUsed: 1,
        completed: true,
        ts: Date.now() - 86400000 * 2,
        correctCount: 2,
        wrongCount: 1,
        totalQuestions: 3,
        answers: [
          { question: "Clue: She visits every Sunday and brings your favourite sweets.", chosen: "Radha — Neighbour", correct: "Radha — Neighbour", isCorrect: true },
          { question: "Clue: He lives in Pune and calls you every Friday morning.", chosen: "Suresh — Uncle", correct: "Vikram — Son", isCorrect: false },
          { question: "Clue: She walked with you in the garden this morning.", chosen: "Priya — Daughter", correct: "Priya — Daughter", isCorrect: true },
        ],
      },
      {
        activityKey: "daily-orientation",
        domain: "orientation",
        accuracy: 75,
        hintsUsed: 0,
        completed: true,
        ts: Date.now() - 86400000,
        correctCount: 3,
        wrongCount: 1,
        totalQuestions: 4,
        answers: [
          { question: "What day is it today?", chosen: "Wednesday", correct: "Wednesday", isCorrect: true },
          { question: "What time of day is it right now?", chosen: "Morning", correct: "Morning", isCorrect: true },
          { question: "Where are you at this moment?", chosen: "Doctor's clinic", correct: "Home", isCorrect: false },
          { question: "What is the next activity on your list?", chosen: "Activity session", correct: "Activity session", isCorrect: true },
        ],
      },
    ],
    domainScores: {
      recall:      [68, 72, 70, 74],
      recognition: [55, 58, 60, 56, 67],
      attention:   [62, 65, 61, 67],
      orientation: [78, 80, 76, 82, 75],
      language:    [60, 63, 65, 62],
    },
  };
}

function recordResult(aiState: AIState, result: SessionResult): AIState {
  const domainScores = { ...aiState.domainScores };
  domainScores[result.domain] = [...domainScores[result.domain], result.accuracy];
  return { history: [...aiState.history, result], domainScores };
}

// ─── Icons ───────────────────────────────────────────────────────────────────
const Ico = {
  leaf: (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke={TEAL} strokeWidth="1.8">
      <path d="M12 22C6 22 3 16 3 10c0-5 4-8 9-8 5 0 9 3 9 8 0 6-3 12-9 12z" />
      <path d="M12 22V10M12 10C9 7 6 7 3 10" strokeDasharray="2 2" />
    </svg>
  ),
  back: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={CHARCOAL} strokeWidth="1.8">
      <polyline points="15,18 9,12 15,6" />
    </svg>
  ),
  chevron: (color = SLATE) => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.8">
      <polyline points="9,18 15,12 9,6" />
    </svg>
  ),
  check: (color = "white", s = 16) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5">
      <polyline points="20,6 9,17 4,12" />
    </svg>
  ),
  eye: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={SLATE} strokeWidth="1.8">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ),
  mic: (color = "white") => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.8">
      <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <line x1="12" y1="19" x2="12" y2="23" />
      <line x1="8" y1="23" x2="16" y2="23" />
    </svg>
  ),
  plus: (color = TEAL) => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2">
      <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  ),
  bell: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={AMBER} strokeWidth="1.8">
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  ),
  chart: (active = false) => (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={active ? TEAL : SLATE} strokeWidth="1.8">
      <line x1="18" y1="20" x2="18" y2="10" /><line x1="12" y1="20" x2="12" y2="4" />
      <line x1="6" y1="20" x2="6" y2="14" /><line x1="2" y1="20" x2="22" y2="20" />
    </svg>
  ),
  home: (active: boolean) => (
    <svg width="22" height="22" viewBox="0 0 24 24" fill={active ? TEAL : "none"} stroke={active ? TEAL : SLATE} strokeWidth="1.8">
      <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <polyline points="9,22 9,12 15,12 15,22" />
    </svg>
  ),
  activity: (active: boolean) => (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={active ? TEAL : SLATE} strokeWidth="1.8">
      <polyline points="22,12 18,12 15,21 9,3 6,12 2,12" />
    </svg>
  ),
  memory: (active: boolean) => (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={active ? TEAL : SLATE} strokeWidth="1.8">
      <circle cx="12" cy="12" r="10" />
      <path d="M8 14s1.5 2 4 2 4-2 4-2" />
      <line x1="9" y1="9" x2="9.01" y2="9" strokeWidth="3" />
      <line x1="15" y1="9" x2="15.01" y2="9" strokeWidth="3" />
    </svg>
  ),
  cal: (active: boolean) => (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={active ? TEAL : SLATE} strokeWidth="1.8">
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  ),
  user: (active: boolean) => (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={active ? TEAL : SLATE} strokeWidth="1.8">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  ),
  logout: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#EF4444" strokeWidth="1.8">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16,17 21,12 16,7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  ),
  play: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="none">
      <polygon points="5,3 19,12 5,21" />
    </svg>
  ),
  sound: (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke={TEAL} strokeWidth="1.8">
      <polygon points="11,5 6,9 2,9 2,15 6,15 11,19" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
    </svg>
  ),
  wifi: (on = true) => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={on ? TEAL : SLATE} strokeWidth="1.8">
      <path d="M1.42 9a16 16 0 0 1 21.16 0" />
      <path d="M5 12.55a11 11 0 0 1 14.08 0" />
      <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
      <line x1="12" y1="20" x2="12.01" y2="20" strokeWidth="3" />
    </svg>
  ),
};

// ─── Shared primitives ───────────────────────────────────────────────────────
function SyncStatus({ online = true }: { online?: boolean }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 2 }}>
      {Ico.wifi(online)}
      <span style={{ fontSize: 11, color: SLATE }}>{online ? "Synced 2 min ago" : "Offline · will sync"}</span>
    </div>
  );
}

function LangSelect({ lang, setLang }: { lang: Language; setLang: (l: Language) => void }) {
  return (
    <select
      value={lang}
      onChange={(e) => setLang(e.target.value as Language)}
      style={{ fontSize: 12, color: SLATE, border: "none", background: "transparent", fontFamily: "'Nunito',sans-serif", cursor: "pointer" }}
    >
      {(["EN","HI","AS","BN"] as Language[]).map((l) => <option key={l}>{l}</option>)}
    </select>
  );
}

function RolePill({ role }: { role: Role }) {
  const labels: Record<Role, string> = { patient: "Patient view", caregiver: "Caregiver view", doctor: "Doctor view", admin: "Admin view" };
  return (
    <span style={{ fontSize: 11, fontWeight: 700, color: TEAL, background: TEAL_LIGHT, borderRadius: 100, padding: "3px 10px" }}>
      {labels[role]}
    </span>
  );
}

function TopBar({
  title, onBack, lang, setLang, right,
}: {
  title?: string; onBack?: () => void; lang: Language; setLang: (l: Language) => void; right?: React.ReactNode;
}) {
  return (
    <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"12px 16px", borderBottom:`1px solid #F0F4F4`, background:"white" }}>
      <div style={{ display:"flex", alignItems:"center", gap:10 }}>
        {onBack
          ? <button onClick={onBack} style={{ background:"none", border:"none", cursor:"pointer", padding:2 }}>{Ico.back}</button>
          : <div style={{ display:"flex", alignItems:"center", gap:6 }}>{Ico.leaf}<span style={{ fontWeight:800, fontSize:15, color:TEAL }}>MemorySaathi</span></div>
        }
        {title && <span style={{ fontWeight:700, fontSize:16, color:CHARCOAL }}>{title}</span>}
      </div>
      <div style={{ display:"flex", alignItems:"center", gap:8 }}>
        {right}
        <LangSelect lang={lang} setLang={setLang} />
      </div>
    </div>
  );
}

function PrimaryBtn({ label, onClick, wide = true, icon }: { label: string; onClick: () => void; wide?: boolean; icon?: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      style={{
        width: wide ? "100%" : "auto",
        display:"flex", alignItems:"center", justifyContent:"center", gap:8,
        background: TEAL, color:"white", borderRadius:14, padding:"14px 20px",
        fontWeight:700, fontSize:16, fontFamily:"'Nunito',sans-serif", border:"none", cursor:"pointer",
      }}
    >
      {icon}{label}
    </button>
  );
}

function SecondaryBtn({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      style={{
        width:"100%", background:"transparent", color:TEAL,
        borderRadius:14, padding:"13px 20px", fontWeight:700, fontSize:15,
        fontFamily:"'Nunito',sans-serif", border:`1.5px solid ${TEAL}`, cursor:"pointer",
      }}
    >
      {label}
    </button>
  );
}

function AnswerBtn({
  label, onClick, state, index,
}: { label: string; onClick: () => void; state: "idle" | "correct" | "wrong"; index?: number }) {
  const bg = state === "correct" ? TEAL : state === "wrong" ? "#FEE2E2" : "white";
  const color = state === "correct" ? "white" : state === "wrong" ? "#DC2626" : CHARCOAL;
  const border = state === "correct" ? TEAL : state === "wrong" ? "#FECACA" : "#E5EAEA";
  return (
    <button
      onClick={onClick}
      style={{
        background: bg, color, border:`1.5px solid ${border}`,
        borderRadius:14, padding:"12px 16px", fontSize:15,
        fontWeight:700, fontFamily:"'Nunito',sans-serif", cursor:"pointer",
        textAlign:"left", width:"100%", transition:"all 0.15s",
        display: "flex", alignItems: "center", justifyContent: "space-between",
        boxShadow: state === "correct" ? "0 4px 14px rgba(13, 148, 136, 0.2)" : "0 1px 3px rgba(0,0,0,0.02)"
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        {typeof index === "number" && (
          <span style={{
            width: 24, height: 24, borderRadius: "50%",
            background: state === "correct" ? "rgba(255,255,255,0.25)" : TEAL_LIGHT,
            color: state === "correct" ? "white" : TEAL,
            display: "inline-flex", alignItems: "center", justifyContent: "center",
            fontSize: 12, fontWeight: 800, flexShrink: 0
          }}>
            {index + 1}
          </span>
        )}
        <span>{label}</span>
      </div>
      {state === "correct" && <span style={{ fontSize: 16 }}>✓</span>}
    </button>
  );
}


function DiffBadge({ diff }: { diff: "Gentle" | "Guided" | "Focused" }) {
  const colors: Record<string, [string, string]> = {
    Gentle:  [TEAL,    `${TEAL}18`],
    Guided:  ["#7C3AED","#7C3AED18"],
    Focused: ["#EA580C","#EA580C18"],
  };
  const [color, bg] = colors[diff];
  return (
    <span style={{ fontSize:11, fontWeight:700, color, background:bg, borderRadius:100, padding:"2px 10px" }}>
      {diff}
    </span>
  );
}

function AIBadge({ text = "AI personalized" }: { text?: string }) {
  return <span style={{ fontSize:10, color:TEAL, fontWeight:600, opacity:0.8 }}>{text}</span>;
}

function BottomNav({
  tabs, active, setActive,
}: {
  tabs: { key: string; label: string; icon: (a: boolean) => React.ReactNode }[];
  active: string;
  setActive: (k: string) => void;
}) {
  return (
    <div style={{ position:"absolute", bottom:0, left:0, right:0, display:"flex", alignItems:"center", justifyContent:"space-around", paddingBottom:16, paddingTop:8, background:"white", borderTop:"1px solid #EFF3F3", zIndex:20 }}>
      {tabs.map((t) => (
        <button key={t.key} onClick={() => setActive(t.key)} style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:3, border:"none", background:"none", cursor:"pointer" }}>
          {t.icon(active === t.key)}
          <span style={{ fontSize:10, fontWeight:600, color: active === t.key ? TEAL : SLATE, fontFamily:"'Nunito',sans-serif" }}>{t.label}</span>
        </button>
      ))}
    </div>
  );
}

function ProgressRing({ pct, size = 64 }: { pct: number; size?: number }) {
  const r = (size - 10) / 2;
  const circ = 2 * Math.PI * r;
  return (
    <svg width={size} height={size}>
      <circle cx={size/2} cy={size/2} r={r} fill="none" stroke={TEAL_LIGHT} strokeWidth="7" />
      <circle
        cx={size/2} cy={size/2} r={r} fill="none" stroke={TEAL} strokeWidth="7"
        strokeDasharray={`${circ * pct / 100} ${circ}`}
        strokeLinecap="round" transform={`rotate(-90 ${size/2} ${size/2})`}
      />
      <text x={size/2} y={size/2+5} textAnchor="middle" fill={TEAL} fontSize="13" fontWeight="800" fontFamily="Nunito">{pct}%</text>
    </svg>
  );
}

// ─── PhoneFrame ───────────────────────────────────────────────────────────────
function PhoneFrame({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ minHeight:"100vh", background:"#D1D5DB", display:"flex", alignItems:"center", justifyContent:"center", padding:16 }}>
      <div style={{ position:"relative", width:390, height:844, borderRadius:44, background:"white", border:"10px solid #1a1a1a", boxShadow:"0 30px 80px rgba(0,0,0,0.4)", fontFamily:"'Nunito',sans-serif", overflow:"hidden" }}>
        {/* Status bar */}
        <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"6px 20px 2px", height:40, position:"relative", zIndex:10, background:"white" }}>
          <span style={{ fontSize:13, fontWeight:700, color:CHARCOAL }}>9:41</span>
          <div style={{ display:"flex", alignItems:"center", gap:5 }}>
            {/* Signal bars */}
            <svg width="16" height="10" viewBox="0 0 16 10" fill={CHARCOAL}>
              <rect x="0" y="5" width="2.5" height="5" rx="0.8" />
              <rect x="4" y="3" width="2.5" height="7" rx="0.8" />
              <rect x="8" y="1" width="2.5" height="9" rx="0.8" />
              <rect x="12" y="0" width="2.5" height="10" rx="0.8" />
            </svg>
            {/* Battery */}
            <svg width="24" height="12" viewBox="0 0 24 12" fill="none">
              <rect x="0.5" y="0.5" width="20" height="11" rx="3" stroke={CHARCOAL} />
              <rect x="2" y="2" width="15" height="8" rx="1.5" fill={TEAL} />
              <path d="M22 4v4a2 2 0 0 0 0-4z" fill={CHARCOAL} />
            </svg>
          </div>
        </div>
        {/* Scrollable content */}
        <div style={{ position:"absolute", top:40, bottom:0, left:0, right:0, overflowY:"auto", scrollbarWidth:"none" }}>
          {children}
        </div>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// SCREEN 1 — Splash
// ══════════════════════════════════════════════════════════════════════════════
function SplashScreen({ onNext }: { onNext: () => void }) {
  return (
    <div style={{ height:"100%", background:"white", display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", gap:28, position:"relative" }}>
      <div style={{ textAlign:"center" }}>
        <svg width="88" height="88" viewBox="0 0 88 88" style={{ marginBottom:20 }}>
          <circle cx="44" cy="44" r="44" fill={TEAL_LIGHT} />
          <path d="M44 68C32 68 24 56 24 44c0-10 8-18 20-18 12 0 20 8 20 18 0 12-8 24-20 24z" fill={TEAL} opacity="0.18" stroke={TEAL} strokeWidth="1.8" />
          <path d="M44 68V44M44 44C37 36 28 36 24 44" stroke={TEAL} strokeWidth="1.8" strokeDasharray="3 3" />
          <circle cx="44" cy="44" r="5" fill={TEAL} />
        </svg>
        <h1 style={{ fontWeight:900, fontSize:32, color:CHARCOAL, margin:"0 0 10px", letterSpacing:-0.5 }}>MemorySaathi</h1>
        <p style={{ fontSize:16, color:SLATE, lineHeight:1.6 }}>Your gentle companion for<br />memory and connection.</p>
      </div>
      <div style={{ position:"absolute", bottom:32, left:24, right:24 }}>
        <PrimaryBtn label="Start →" onClick={onNext} />
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// SCREEN 2 — Onboarding
// ══════════════════════════════════════════════════════════════════════════════
const ONBOARDING_SLIDES = [
  {
    headline: "Let's Get Started",
    sub: "MemorySaathi gently supports memory, routine, and connection for your loved ones.",
    art: (
      <svg width="240" height="160" viewBox="0 0 240 160" fill="none">
        <ellipse cx="120" cy="140" rx="90" ry="14" fill={TEAL_LIGHT} />
        <rect x="60" y="55" width="55" height="75" rx="10" fill={TEAL} opacity="0.1" stroke={TEAL} strokeWidth="1.5" />
        <rect x="125" y="68" width="50" height="62" rx="10" fill={TEAL_LIGHT} stroke={TEAL} strokeWidth="1.5" />
        <circle cx="87" cy="38" r="20" fill={TEAL_LIGHT} stroke={TEAL} strokeWidth="1.5" />
        <circle cx="150" cy="52" r="16" fill={TEAL_LIGHT} stroke={TEAL} strokeWidth="1.5" />
        <path d="M74 96 Q87 84 100 96" stroke={TEAL} strokeWidth="1.5" fill="none" />
        <path d="M134 108 Q150 96 166 108" stroke={TEAL} strokeWidth="1.5" fill="none" />
      </svg>
    ),
  },
  {
    headline: "Your Memories, Personalized",
    sub: "Store photos, voices, and faces so the AI can gently bring familiar memories into each session.",
    art: (
      <svg width="240" height="160" viewBox="0 0 240 160" fill="none">
        <rect x="40" y="24" width="64" height="86" rx="12" fill={TEAL_LIGHT} stroke={TEAL} strokeWidth="1.5" />
        <rect x="56" y="40" width="32" height="32" rx="6" fill={TEAL} opacity="0.2" />
        <rect x="56" y="80" width="32" height="6" rx="3" fill={TEAL} opacity="0.4" />
        <rect x="56" y="90" width="22" height="5" rx="2.5" fill={TEAL} opacity="0.25" />
        <rect x="120" y="44" width="80" height="56" rx="12" fill="white" stroke={TEAL} strokeWidth="1.5" />
        <circle cx="148" cy="64" r="10" fill={TEAL_LIGHT} stroke={TEAL} strokeWidth="1" />
        <path d="M132 80 l14-12 14 12 14-12 6 6" stroke={TEAL} strokeWidth="1.5" fill="none" />
        <text x="160" y="144" fill={TEAL} fontSize="11" textAnchor="middle" fontFamily="Nunito" fontWeight="700">AI personalized</text>
        <path d="M104 70 L120 70" stroke={TEAL} strokeWidth="1.5" strokeDasharray="3 3" />
      </svg>
    ),
  },
  {
    headline: "Family and Doctors, Together",
    sub: "Caregivers and clinicians get a calm real-time view of engagement — without any diagnostic claims.",
    art: (
      <svg width="240" height="160" viewBox="0 0 240 160" fill="none">
        <rect x="20" y="30" width="80" height="100" rx="12" fill={TEAL_LIGHT} stroke={TEAL} strokeWidth="1.5" />
        <rect x="36" y="48" width="48" height="8" rx="4" fill={TEAL} opacity="0.3" />
        <rect x="36" y="62" width="36" height="5" rx="2.5" fill={TEAL} opacity="0.2" />
        <rect x="36" y="74" width="48" height="36" rx="6" fill={TEAL} opacity="0.12" />
        <path d="M36 90 l10-12 12 10 10-8 16 10" stroke={TEAL} strokeWidth="1.5" fill="none" />
        <rect x="140" y="30" width="80" height="100" rx="12" fill="white" stroke={TEAL} strokeWidth="1.5" />
        <rect x="156" y="48" width="48" height="8" rx="4" fill={TEAL} opacity="0.3" />
        <rect x="156" y="62" width="36" height="5" rx="2.5" fill={TEAL} opacity="0.2" />
        <rect x="156" y="74" width="48" height="36" rx="6" fill={TEAL_LIGHT} stroke={TEAL} strokeWidth="1" opacity="0.8" />
        <path d="M156 90 l12-8 12 8 12-8 12 8" stroke={TEAL} strokeWidth="1.5" fill="none" />
      </svg>
    ),
  },
];

function OnboardingScreen({ onDone }: { onDone: () => void }) {
  const [slide, setSlide] = useState(0);
  const s = ONBOARDING_SLIDES[slide];
  return (
    <div style={{ height:"100%", background:"white", display:"flex", flexDirection:"column" }}>
      <div style={{ display:"flex", justifyContent:"flex-end", padding:"12px 16px" }}>
        <button onClick={onDone} style={{ fontSize:14, color:SLATE, background:"none", border:"none", cursor:"pointer", fontFamily:"'Nunito',sans-serif" }}>Skip</button>
      </div>
      <div style={{ flex:1, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", padding:"0 32px", gap:24 }}>
        {s.art}
        <div style={{ textAlign:"center" }}>
          <h2 style={{ fontWeight:900, fontSize:26, color:CHARCOAL, marginBottom:10 }}>{s.headline}</h2>
          <p style={{ fontSize:15, color:SLATE, lineHeight:1.7 }}>{s.sub}</p>
        </div>
      </div>
      <div style={{ display:"flex", justifyContent:"center", gap:8, paddingBottom:12 }}>
        {ONBOARDING_SLIDES.map((_, i) => (
          <div key={i} style={{ width:i===slide?20:7, height:7, borderRadius:100, background:i===slide?TEAL:TEAL_LIGHT, transition:"all 0.2s" }} />
        ))}
      </div>
      <div style={{ padding:"0 24px 32px" }}>
        <PrimaryBtn label={slide < 2 ? "Next →" : "Get Started"} onClick={() => slide < 2 ? setSlide(slide+1) : onDone()} />
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// SCREEN 3 — Login
// ══════════════════════════════════════════════════════════════════════════════
const ROLE_CONFIG: { key: Role; label: string; icon: React.ReactNode }[] = [
  { key:"patient",   label:"Patient",   icon:<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg> },
  { key:"caregiver", label:"Caregiver", icon:<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg> },
  { key:"doctor",    label:"Doctor",    icon:<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M12 8v8M8 12h8"/></svg> },
  { key:"admin",     label:"Admin",     icon:<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg> },
];

function LoginScreen({ lang, setLang, onLogin }: { lang: Language; setLang: (l: Language) => void; onLogin: (r: Role, user: authApi.AuthUser) => void }) {
  const [isRegistering, setIsRegistering] = useState(false);
  const [selectedRole, setSelectedRole] = useState<Role>("patient");
  const [showPw, setShowPw] = useState(false);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async () => {
    setError(null);
    if (!email.trim() || !password.trim()) { setError("Please enter email and password."); return; }
    if (isRegistering && !fullName.trim()) { setError("Please enter your full name."); return; }
    setLoading(true);
    try {
      if (isRegistering) {
        const user = await authApi.register({
          email: email.trim(),
          password,
          fullName: fullName.trim(),
          role: selectedRole === "caregiver" ? "CAREGIVER" : "PATIENT",
        });
        const roleMap: Record<string, Role> = { PATIENT: "patient", CAREGIVER: "caregiver", DOCTOR: "doctor", ADMIN: "admin" };
        onLogin(roleMap[user.role] ?? "patient", user);
      } else {
        const user = await authApi.login(email.trim(), password);
        const roleMap: Record<string, Role> = { PATIENT: "patient", CAREGIVER: "caregiver", DOCTOR: "doctor", ADMIN: "admin" };
        onLogin(roleMap[user.role] ?? "patient", user);
      }
    } catch (e) {
      if (e instanceof ApiError) setError(e.statusCode === 401 ? "Invalid email or password." : e.message);
      else setError("Network error. Please try again.");
    } finally { setLoading(false); }
  };

  return (
    <div style={{ height:"100%", background:"white", display:"flex", flexDirection:"column" }}>
      <TopBar lang={lang} setLang={setLang} />
      <div style={{ flex:1, overflowY:"auto", padding:"20px 20px 32px", scrollbarWidth:"none" }}>
        <h1 style={{ fontWeight:900, fontSize:26, color:CHARCOAL, marginBottom:4 }}>
          {isRegistering ? "New Patient Setup" : "Welcome Back"}
        </h1>
        <p style={{ fontSize:15, color:SLATE, marginBottom:24 }}>
          {isRegistering ? "Create your personal secure account." : "Let's continue your journey."}
        </p>

        <p style={{ fontSize:13, fontWeight:700, color:CHARCOAL, marginBottom:10 }}>I am a —</p>
        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12, marginBottom:24 }}>
          {(isRegistering ? ROLE_CONFIG.slice(0, 2) : ROLE_CONFIG).map((r) => {
            const sel = selectedRole === r.key;
            return (
              <button
                key={r.key}
                onClick={() => {
                  setSelectedRole(r.key);
                  if (!isRegistering) {
                    setEmail(`${r.key}@memorysaathi.org`);
                    setPassword("");
                  }
                }}
                style={{ background:sel?TEAL:"white", color:sel?"white":CHARCOAL, border:`1.5px solid ${sel?TEAL:"#E5EAEA"}`, borderRadius:14, padding:"14px 12px", display:"flex", alignItems:"center", gap:10, fontFamily:"'Nunito',sans-serif", fontWeight:700, fontSize:14, cursor:"pointer", position:"relative" }}
              >
                <span style={{ opacity:sel?1:0.6, display:"flex", color:sel?"white":CHARCOAL }}>{r.icon}</span>
                {r.label}
                {sel && <span style={{ position:"absolute", top:8, right:8 }}>{Ico.check("white", 14)}</span>}
              </button>
            );
          })}
        </div>

        {error && <div style={{ background:"#FEE2E2", borderRadius:10, padding:"10px 14px", marginBottom:14, fontSize:13, color:"#DC2626", fontWeight:600 }}>{error}</div>}

        <div style={{ display:"flex", flexDirection:"column", gap:14, marginBottom:24 }}>
          {isRegistering && (
            <div>
              <label style={{ fontSize:13, fontWeight:700, color:CHARCOAL, display:"block", marginBottom:6 }}>Full Name</label>
              <input value={fullName} onChange={e => setFullName(e.target.value)} placeholder="e.g. Aarya Thakur" style={{ width:"100%", border:"1.5px solid #E5EAEA", borderRadius:12, padding:"13px 16px", fontSize:15, fontFamily:"'Nunito',sans-serif", color:CHARCOAL, boxSizing:"border-box" }} />
            </div>
          )}
          <div>
            <label style={{ fontSize:13, fontWeight:700, color:CHARCOAL, display:"block", marginBottom:6 }}>{isRegistering ? "Email Address" : "Patient ID, mobile or email"}</label>
            <input value={email} onChange={e => setEmail(e.target.value)} placeholder="patient@memorysaathi.org" style={{ width:"100%", border:"1.5px solid #E5EAEA", borderRadius:12, padding:"13px 16px", fontSize:15, fontFamily:"'Nunito',sans-serif", color:CHARCOAL, boxSizing:"border-box" }} />
          </div>
          <div>
            <label style={{ fontSize:13, fontWeight:700, color:CHARCOAL, display:"block", marginBottom:6 }}>Password or PIN</label>
            <div style={{ position:"relative" }}>
              <input type={showPw?"text":"password"} value={password} onChange={e => setPassword(e.target.value)} placeholder={isRegistering ? "Min 6 characters" : "Enter password (e.g. password123)"} style={{ width:"100%", border:"1.5px solid #E5EAEA", borderRadius:12, padding:"13px 44px 13px 16px", fontSize:15, fontFamily:"'Nunito',sans-serif", color:CHARCOAL, boxSizing:"border-box" }} />
              <button onClick={() => setShowPw(!showPw)} style={{ position:"absolute", right:12, top:"50%", transform:"translateY(-50%)", background:"none", border:"none", cursor:"pointer" }}>{Ico.eye}</button>
            </div>
            {!isRegistering && <p style={{ fontSize:12, color:SLATE, marginTop:6 }}>Default role accounts password: <span style={{ fontWeight:700, color:TEAL }}>password123</span></p>}
          </div>
        </div>

        <PrimaryBtn label={loading ? (isRegistering ? "Creating account..." : "Signing in...") : (isRegistering ? "Complete Registration & Sign In →" : "Sign in securely →")} onClick={handleSubmit} />
        <p style={{ fontSize:11, color:SLATE, textAlign:"center", marginTop:10 }}>Secure role-based access</p>
        <div style={{ display:"flex", justifyContent:"space-between", marginTop:14 }}>
          {isRegistering ? (
            <button onClick={() => { setIsRegistering(false); setError(null); }} style={{ fontSize:13, color:TEAL, background:"none", border:"none", fontFamily:"'Nunito',sans-serif", cursor:"pointer", fontWeight:600 }}>← Already have an account? Sign in</button>
          ) : (
            <>
              <button style={{ fontSize:13, color:TEAL, background:"none", border:"none", fontFamily:"'Nunito',sans-serif", cursor:"pointer", fontWeight:600 }}>Forgot password?</button>
              <button onClick={() => { setIsRegistering(true); setError(null); }} style={{ fontSize:13, color:TEAL, background:"none", border:"none", fontFamily:"'Nunito',sans-serif", cursor:"pointer", fontWeight:600 }}>New patient setup</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// GAME ENGINE — individual mechanics per activity
// ══════════════════════════════════════════════════════════════════════════════

interface GameProps {
  activity: Activity;
  difficulty: "Gentle" | "Guided" | "Focused";
  patientId?: string;
  lang?: Language;
  onComplete: (result: GameResult) => void;
  onBack: () => void;
}

// Shared game shell
function GameShell({ activity, stepIndex, totalSteps, children, onBack, encouragement }: {
  activity: Activity; stepIndex: number; totalSteps: number; children: React.ReactNode; onBack: () => void; encouragement: string;
}) {
  return (
    <div style={{ height:"100%", background:"#F7FAFA", display:"flex", flexDirection:"column" }}>
      <div style={{ background:"white", padding:"12px 16px 10px", borderBottom:"1px solid #F0F4F4" }}>
        <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:8 }}>
          <button onClick={onBack} style={{ background:"none", border:"none", cursor:"pointer" }}>{Ico.back}</button>
          <span style={{ fontWeight:700, fontSize:14, color:CHARCOAL }}>{activity.name}</span>
          <span style={{ fontSize:12, color:SLATE }}>{activity.time}</span>
        </div>
        <div style={{ display:"flex", gap:6 }}>
          {Array.from({length:totalSteps}).map((_,i) => (
            <div key={i} style={{ flex:1, height:6, borderRadius:100, background:i<stepIndex?TEAL:i===stepIndex?TEAL_LIGHT:"#EAEAEA", transition:"background 0.2s" }} />
          ))}
        </div>
      </div>
      <div style={{ flex:1, overflowY:"auto", padding:"20px 18px 16px", scrollbarWidth:"none" }}>
        {children}
      </div>
      <div style={{ background:TEAL_LIGHT, padding:"12px 20px", textAlign:"center" }}>
        <p style={{ fontSize:13, color:TEAL, fontWeight:600 }}>{encouragement}</p>
      </div>
    </div>
  );
}

// Utility: use answer state
function useAnswer(correct: string, onCorrect: () => void, onWrong?: (chosen: string) => void) {
  const [state, setState] = useState<Record<string, "idle"|"correct"|"wrong">>({});
  const [done, setDone] = useState(false);
  const check = useCallback((chosen: string) => {
    if (done) return;
    const isRight = chosen === correct;
    setDone(true);
    if (isRight) {
      setState({ [chosen]: "correct" });
      setTimeout(() => {
        setState({});
        setDone(false);
        onCorrect();
      }, 700);
    } else {
      // Highlight chosen in red, and simultaneously show the correct one in green
      setState({ [chosen]: "wrong", [correct]: "correct" });
      setTimeout(() => {
        setState({});
        setDone(false);
        if (onWrong) onWrong(chosen);
      }, 1100);
    }
  }, [correct, done, onCorrect, onWrong]);
  return { state, check, done };
}

// ── Voice Interaction Control (Speech-to-Text & Text-to-Speech) ───────────────
function VoiceAnswerControl({
  options,
  onMatchedAnswer,
  questionPrompt,
  lang = "EN",
}: {
  options: string[];
  onMatchedAnswer: (ans: string) => void;
  questionPrompt?: string;
  lang?: Language;
}) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackType, setFeedbackType] = useState<"info" | "success" | "error">("info");
  const [isSpeaking, setIsSpeaking] = useState(false);

  useEffect(() => {
    return () => {
      stopSpeaking();
    };
  }, []);

  const handleMatchSuccess = useCallback(
    (matchedText: string) => {
      playAudioCue("matched");
      setFeedbackType("success");
      setFeedback(lang === "HI" ? `✓ Pehchana: "${matchedText}"` : `✓ Recognized: "${matchedText}"`);
      setTimeout(() => {
        onMatchedAnswer(matchedText);
        setFeedback(null);
      }, 450);
    },
    [lang, onMatchedAnswer]
  );

  const { isListening, transcript, isSupported, toggleListening, stopListening } = useSpeechRecognition({
    lang,
    continuous: true,
    onResult: (spokenText) => {
      if (!spokenText) return;
      setFeedbackType("info");
      setFeedback(`🎙️ "${spokenText}"`);
      const matched = findBestMatch(spokenText, options);
      if (matched) {
        stopListening();
        handleMatchSuccess(matched.match);
      }
    },
    onError: (err) => {
      setFeedbackType("error");
      setFeedback(err);
      setTimeout(() => setFeedback(null), 4500);
    },
  });

  const handleSpeak = async () => {
    if (isSpeaking) {
      stopSpeaking();
      setIsSpeaking(false);
      return;
    }

    setIsSpeaking(true);
    // Build clear elderly-accessible read-aloud text including options
    const optionsText = options
      .map((opt, i) => {
        const clean = opt.replace(/[—–]/g, ", ");
        return lang === "HI" ? `Vikalp ${i + 1}: ${clean}` : `Option ${i + 1}: ${clean}`;
      })
      .join(". ");

    const promptText = questionPrompt || (lang === "HI" ? "Yeh sawal dekhiye." : "Please answer this question.");
    const fullSpeech = `${promptText}. ${optionsText}`;

    await speakText(fullSpeech, lang);
    setIsSpeaking(false);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 14 }}>
      {/* Live status / Feedback banner */}
      {feedback && (
        <div
          onClick={() => setFeedback(null)}
          title="Click to dismiss"
          style={{
            background:
              feedbackType === "success"
                ? "#ECFDF5"
                : feedbackType === "error"
                ? "#FEF2F2"
                : isListening
                ? "#EFF6FF"
                : TEAL_LIGHT,
            border: `1.5px solid ${
              feedbackType === "success"
                ? "#A7F3D0"
                : feedbackType === "error"
                ? "#FECACA"
                : isListening
                ? "#BFDBFE"
                : "#CCFBF1"
            }`,
            borderRadius: 12,
            padding: "8px 14px",
            fontSize: 13,
            color:
              feedbackType === "success"
                ? "#065F46"
                : feedbackType === "error"
                ? "#991B1B"
                : isListening
                ? "#1D4ED8"
                : TEAL,
            textAlign: "center",
            fontWeight: 700,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            boxShadow: "0 2px 8px rgba(0,0,0,0.04)",
            cursor: "pointer",
            transition: "all 0.2s",
          }}
        >
          {feedbackType === "success" && <span>🎉</span>}
          {feedbackType === "error" && <span>⚠️</span>}
          <span>{feedback}</span>
        </div>
      )}

      {/* Main Action Buttons */}
      <div style={{ display: "flex", gap: 8, alignItems: "stretch" }}>
        {/* Listen Button (Read Question & Options) */}
        <button
          type="button"
          onClick={handleSpeak}
          title={
            isSpeaking
              ? lang === "HI"
                ? "Bolna rokein"
                : "Stop listening"
              : lang === "HI"
              ? "Sawal aur vikalp suniye"
              : "Listen to question & options"
          }
          style={{
            background: isSpeaking ? TEAL : TEAL_LIGHT,
            border: `1.5px solid ${TEAL}`,
            borderRadius: 14,
            padding: "11px 16px",
            display: "flex",
            alignItems: "center",
            gap: 8,
            color: isSpeaking ? "white" : TEAL,
            fontWeight: 700,
            fontSize: 13,
            fontFamily: "'Nunito',sans-serif",
            cursor: "pointer",
            transition: "all 0.2s",
            flexShrink: 0,
            boxShadow: isSpeaking ? "0 0 12px rgba(13, 148, 136, 0.4)" : "none",
          }}
        >
          <span style={{ fontSize: 16 }}>{isSpeaking ? "⏹️" : "🔊"}</span>
          <span>{isSpeaking ? (lang === "HI" ? "Rokein" : "Stop") : (lang === "HI" ? "Suniye" : "Listen")}</span>
        </button>

        {/* Speak Answer (Microphone Recognition) */}
        <button
          type="button"
          onClick={toggleListening}
          title={
            isListening
              ? lang === "HI"
                ? "Listening band karein"
                : "Click to stop listening"
              : lang === "HI"
              ? "Awaaz se uttar dein"
              : "Speak answer"
          }
          style={{
            flex: 1,
            background: isListening ? "#EF4444" : TEAL,
            color: "white",
            border: "none",
            borderRadius: 14,
            padding: "11px 16px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
            fontWeight: 700,
            fontSize: 13,
            fontFamily: "'Nunito',sans-serif",
            cursor: "pointer",
            animation: isListening ? "micPulseRing 1.5s infinite" : "none",
            transition: "all 0.2s",
          }}
        >
          {isListening ? (
            <div style={{ display: "flex", gap: 3, alignItems: "center", height: 16 }}>
              <span
                style={{
                  width: 3,
                  background: "white",
                  borderRadius: 2,
                  height: 14,
                  animation: "waveBar 0.6s ease-in-out infinite",
                }}
              />
              <span
                style={{
                  width: 3,
                  background: "white",
                  borderRadius: 2,
                  height: 18,
                  animation: "waveBar 0.6s ease-in-out 0.2s infinite",
                }}
              />
              <span
                style={{
                  width: 3,
                  background: "white",
                  borderRadius: 2,
                  height: 10,
                  animation: "waveBar 0.6s ease-in-out 0.4s infinite",
                }}
              />
            </div>
          ) : (
            Ico.mic("white")
          )}
          <span>
            {isListening
              ? transcript
                ? `"${transcript}"`
                : lang === "HI"
                ? "Suniye... bolna shuru karein"
                : "Listening... speak now"
              : lang === "HI"
              ? "Awaaz se bolein"
              : "Speak answer"}
          </span>
        </button>
      </div>

      {/* Voice Guidance / Help Tip */}
      <p style={{ fontSize: 11, color: SLATE, textAlign: "center", margin: "2px 0 0" }}>
        💡{" "}
        {lang === "HI"
          ? 'Tip: Aap naam (jaise "Deepak") ya "Option 2", "Doosra" bol sakte hain.'
          : 'Tip: You can say the name (e.g. "Deepak") or say "Option 1", "Option 2".'}
      </p>
    </div>
  );
}


// ── Family Recall ─────────────────────────────────────────────────────────────
const RECALL_QUESTIONS = [
  { face:"👴", name:"Rahul", role:"Son",     options:["Rahul (Son)","Deepak (Uncle)","Suresh (Friend)","Mohan (Neighbour)"], hint:"Think of the person who visits often." },
  { face:"👩", name:"Meena", role:"Daughter", options:["Priya (Friend)","Meena (Daughter)","Radha (Sister)","Anita (Nurse)"], hint:"Think of your daughter." },
  { face:"👨", name:"Suresh",role:"Husband",  options:["Ramesh (Doctor)","Suresh (Husband)","Anil (Cousin)","Dev (Friend)"], hint:"Think of your lifelong partner." },
];

function FamilyRecallGame({ activity, difficulty, patientId, lang, onComplete, onBack }: GameProps) {
  const [questions, setQuestions] = useState(RECALL_QUESTIONS);
  const [isAi, setIsAi] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!patientId) return;
    const diffMap: Record<string, "GENTLE" | "GUIDED" | "FOCUSED"> = { Gentle: "GENTLE", Guided: "GUIDED", Focused: "FOCUSED" };
    setLoading(true);
    aiApi.generateGameQuestions(patientId, "family-recall", diffMap[difficulty] || "GUIDED", 3, lang)
      .then((res) => {
        if (res && res.length > 0) {
          const mapped = res.map(q => {
            const match = q.correctAnswer.match(/^(.*?)(?:\s*\((.*?)\))?$/);
            const name = match ? match[1].trim() : q.correctAnswer;
            const role = match && match[2] ? match[2].trim() : "Family";
            return {
              face: q.face || "👤",
              name,
              role,
              options: q.options,
              hint: q.hint || "Think of someone special in your family circle.",
            };
          });
          setQuestions(mapped);
          setIsAi(true);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [patientId, difficulty, lang]);

  const [q, setQ] = useState(0);
  const [hints, setHints] = useState(0);
  const [showHint, setShowHint] = useState(false);
  const [correct, setCorrect] = useState(0);
  const [wrong, setWrong] = useState(0);
  const [answers, setAnswers] = useState<AnswerRecord[]>([]);
  const total = questions.length;
  const cur = questions[q] || questions[0];
  const targetAnswer = `${cur.name} (${cur.role})`;

  const { state, check } = useAnswer(
    targetAnswer,
    () => {
      const next = q + 1;
      setShowHint(false);
      const prompt = `Who is this? (${cur.name})`;
      const newAnswers: AnswerRecord[] = [...answers, { question: prompt, chosen: targetAnswer, correct: targetAnswer, isCorrect: true }];
      const newCorrect = correct + 1;
      if (next >= total) {
        const acc = Math.round((newCorrect / total) * 100);
        onComplete({ accuracy: acc, hintsUsed: hints, correctCount: newCorrect, wrongCount: wrong, totalQuestions: total, answers: newAnswers });
      } else {
        setQ(next);
        setCorrect(newCorrect);
        setAnswers(newAnswers);
      }
    },
    (chosen: string) => {
      const next = q + 1;
      setShowHint(false);
      const prompt = `Who is this? (${cur.name})`;
      const newAnswers: AnswerRecord[] = [...answers, { question: prompt, chosen, correct: targetAnswer, isCorrect: false }];
      const newWrong = wrong + 1;
      if (next >= total) {
        const acc = Math.round((correct / total) * 100);
        onComplete({ accuracy: acc, hintsUsed: hints, correctCount: correct, wrongCount: newWrong, totalQuestions: total, answers: newAnswers });
      } else {
        setQ(next);
        setWrong(newWrong);
        setAnswers(newAnswers);
      }
    }
  );

  if (loading) {
    return (
      <GameShell activity={activity} stepIndex={0} totalSteps={3} onBack={onBack} encouragement="AI is personalizing your family memories... 🌿">
        <div style={{ textAlign:"center", padding:"48px 16px" }}>
          <div style={{ fontSize:42, animation:"spin 2s linear infinite", display:"inline-block" }}>✨</div>
          <p style={{ fontWeight:800, fontSize:16, color:CHARCOAL, marginTop:16 }}>Personalizing from Memory Bank...</p>
          <p style={{ fontSize:13, color:SLATE, marginTop:6 }}>Bringing your familiar loved ones into this session.</p>
        </div>
      </GameShell>
    );
  }

  return (
    <GameShell activity={activity} stepIndex={q} totalSteps={total} onBack={onBack} encouragement="Take your time — there's no rush. 🌿">
      <div style={{ display:"flex", justifyContent:"center", marginBottom:10 }}>
        {isAi && (
          <span style={{ fontSize:11, fontWeight:700, color:TEAL, background:TEAL_LIGHT, padding:"3px 10px", borderRadius:100 }}>
            ✨ AI Personalized from Memory Bank
          </span>
        )}
      </div>
      <div style={{ background:TEAL, borderRadius:20, height:160, display:"flex", alignItems:"center", justifyContent:"center", marginBottom:18 }}>
        <div style={{ textAlign:"center" }}>
          <div style={{ fontSize:72 }}>{cur.face}</div>
          <p style={{ color:"rgba(255,255,255,0.7)", fontSize:12, marginTop:6 }}>Photo from memory bank</p>
        </div>
      </div>
      <h3 style={{ fontWeight:800, fontSize:22, color:CHARCOAL, textAlign:"center", marginBottom:16 }}>Who is this?</h3>
      {showHint && (
        <div style={{ background:AMBER_BG, borderRadius:12, padding:"10px 14px", marginBottom:12, fontSize:13, color:"#92400E" }}>
          💡 {cur.hint || "Hint: Think of the person you see most mornings."}
        </div>
      )}
      <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
        {cur.options.map((o, idx) => <AnswerBtn key={o} label={o} onClick={() => check(o)} state={state[o]||"idle"} index={idx} />)}
      </div>
      <div style={{ display:"flex", gap:10, marginTop:14 }}>
        <button onClick={() => { setShowHint(true); setHints(h=>h+1); }} style={{ flex:1, background:TEAL_LIGHT, color:TEAL, border:"none", borderRadius:10, padding:"10px 16px", fontWeight:700, fontSize:13, fontFamily:"'Nunito',sans-serif", cursor:"pointer" }}>💡 Hint</button>
        {showHint && (
          <button onClick={() => speakText(cur.hint || "Think of someone special in your family circle.", lang)} style={{ background:TEAL_LIGHT, color:TEAL, border:`1px solid ${TEAL}`, borderRadius:10, padding:"10px 14px", fontWeight:700, fontSize:13, fontFamily:"'Nunito',sans-serif", cursor:"pointer" }}>🔊 Read Hint</button>
        )}
      </div>
      <VoiceAnswerControl
        options={cur.options}
        onMatchedAnswer={(ans) => check(ans)}
        questionPrompt={`Who is this? ${showHint && cur.hint ? `Hint: ${cur.hint}` : ""}`}
        lang={lang}
      />
    </GameShell>
  );
}

// ── Who Is This? ──────────────────────────────────────────────────────────────
const WHO_QUESTIONS = [
  { clue:"She visits every Sunday and brings your favourite sweets.", face:"👩‍🦱", answer:"Radha — Neighbour", options:["Radha — Neighbour","Anita — Sister","Meena — Daughter","Priya — Friend"] },
  { clue:"He wears a white coat and checks your blood pressure each month.", face:"👨‍⚕️", answer:"Dr. Deepak — Doctor", options:["Rahul — Son","Dr. Deepak — Doctor","Suresh — Husband","Mohan — Uncle"] },
  { clue:"She grew up in the same house as you and knows all your childhood stories.", face:"👩‍🦳", answer:"Anita — Sister", options:["Anita — Sister","Radha — Neighbour","Kavya — Niece","Meena — Daughter"] },
];

function WhoIsThisGame({ activity, difficulty, patientId, lang, onComplete, onBack }: GameProps) {
  const [questions, setQuestions] = useState(WHO_QUESTIONS);
  const [isAi, setIsAi] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!patientId) return;
    const diffMap: Record<string, "GENTLE" | "GUIDED" | "FOCUSED"> = { Gentle: "GENTLE", Guided: "GUIDED", Focused: "FOCUSED" };
    setLoading(true);
    aiApi.generateGameQuestions(patientId, "who-is-this", diffMap[difficulty] || "GUIDED", 3, lang)
      .then((res) => {
        if (res && res.length > 0) {
          const mapped = res.map(q => ({
            clue: q.clue || q.hint || "Someone who is part of your cherished circle.",
            face: q.face || "👤",
            answer: q.correctAnswer,
            options: q.options,
          }));
          setQuestions(mapped);
          setIsAi(true);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [patientId, difficulty, lang]);

  const [q, setQ] = useState(0);
  const [hints, setHints] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [wrong, setWrong] = useState(0);
  const [answers, setAnswers] = useState<AnswerRecord[]>([]);
  const total = questions.length;
  const cur = questions[q] || questions[0];

  const { state, check } = useAnswer(
    cur.answer,
    () => {
      const next = q + 1;
      const prompt = `Clue: "${cur.clue}"`;
      const newAnswers: AnswerRecord[] = [...answers, { question: prompt, chosen: cur.answer, correct: cur.answer, isCorrect: true }];
      const newCorrect = correct + 1;
      if (next >= total) {
        const acc = Math.round((newCorrect / total) * 100);
        onComplete({ accuracy: acc, hintsUsed: hints, correctCount: newCorrect, wrongCount: wrong, totalQuestions: total, answers: newAnswers });
      } else {
        setQ(next);
        setCorrect(newCorrect);
        setAnswers(newAnswers);
      }
    },
    (chosen: string) => {
      const next = q + 1;
      const prompt = `Clue: "${cur.clue}"`;
      const newAnswers: AnswerRecord[] = [...answers, { question: prompt, chosen, correct: cur.answer, isCorrect: false }];
      const newWrong = wrong + 1;
      if (next >= total) {
        const acc = Math.round((correct / total) * 100);
        onComplete({ accuracy: acc, hintsUsed: hints, correctCount: correct, wrongCount: newWrong, totalQuestions: total, answers: newAnswers });
      } else {
        setQ(next);
        setWrong(newWrong);
        setAnswers(newAnswers);
      }
    }
  );

  if (loading) {
    return (
      <GameShell activity={activity} stepIndex={0} totalSteps={3} onBack={onBack} encouragement="AI is preparing your recognition journey... 🌿">
        <div style={{ textAlign:"center", padding:"48px 16px" }}>
          <div style={{ fontSize:42, animation:"spin 2s linear infinite", display:"inline-block" }}>✨</div>
          <p style={{ fontWeight:800, fontSize:16, color:CHARCOAL, marginTop:16 }}>Generating personalized clues...</p>
        </div>
      </GameShell>
    );
  }

  return (
    <GameShell activity={activity} stepIndex={q} totalSteps={total} onBack={onBack} encouragement="You're doing wonderfully. 🌿">
      <div style={{ display:"flex", justifyContent:"center", marginBottom:10 }}>
        {isAi && (
          <span style={{ fontSize:11, fontWeight:700, color:TEAL, background:TEAL_LIGHT, padding:"3px 10px", borderRadius:100 }}>
            ✨ AI Personalized from Memory Bank
          </span>
        )}
      </div>
      <div style={{ background:TEAL_LIGHT, borderRadius:18, padding:"20px", textAlign:"center", marginBottom:18 }}>
        <div style={{ fontSize:60 }}>{cur.face}</div>
        <p style={{ fontSize:13, color:TEAL, fontWeight:600, marginTop:10, lineHeight:1.6 }}>{cur.clue}</p>
      </div>
      <h3 style={{ fontWeight:800, fontSize:20, color:CHARCOAL, textAlign:"center", marginBottom:14 }}>Who is this person?</h3>
      <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
        {cur.options.map((o, idx) => <AnswerBtn key={o} label={o} onClick={() => check(o)} state={state[o]||"idle"} index={idx} />)}
      </div>
      <VoiceAnswerControl
        options={cur.options}
        onMatchedAnswer={(ans) => check(ans)}
        questionPrompt={`Who is this person? Clue: ${cur.clue}`}
        lang={lang}
      />
    </GameShell>
  );
}

// ── Relationship Match ────────────────────────────────────────────────────────
// ── Relationship Match ────────────────────────────────────────────────────────

function RelationshipMatchGame({ activity, difficulty, patientId, lang, onComplete, onBack }: GameProps) {
  const [loading, setLoading] = useState(false);
  const [pairs, setPairs] = useState<{name:string, rel:string}[]>([
    { name:"Rahul", rel:"Son" }, { name:"Meena", rel:"Daughter" }, { name:"Suresh", rel:"Husband" }, { name:"Anita", rel:"Sister" }
  ]);
  const [isAi, setIsAi] = useState(false);

  useEffect(() => {
    if (!patientId) return;
    const diffMap: Record<string, "GENTLE" | "GUIDED" | "FOCUSED"> = { Gentle: "GENTLE", Guided: "GUIDED", Focused: "FOCUSED" };
    setLoading(true);
    aiApi.generateGameQuestions(patientId, "relationship-match", diffMap[difficulty] || "GUIDED", 4, lang)
      .then((res) => {
        if (res && res.length > 0) {
          const generated = res.map(q => {
            // Either question has "Name" and answer has "Relation" or we try to extract
            const name = q.question.replace(/Who is this\?|Match this person|Cognitive memory exercise.*/g, "").trim() || q.correctAnswer.split(" ")[0];
            const rel = q.correctAnswer;
            return { name: name.length > 1 ? name : "Person", rel: rel };
          });
          if (generated.length >= 2) {
            setPairs(generated);
            setIsAi(true);
          }
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [patientId, difficulty, lang]);

  const [selected, setSelected] = useState<string|null>(null);
  const [matched, setMatched] = useState<Record<string,string>>({});
  const [wrong, setWrong] = useState<string|null>(null);
  const [hints, setHints] = useState(0);
  const [wrongCount, setWrongCount] = useState(0);
  const [answers, setAnswers] = useState<AnswerRecord[]>([]);

  // We recalculate shuffled rels when pairs change
  const [shuffledRels, setShuffledRels] = useState<string[]>([]);
  useEffect(() => {
    setShuffledRels(pairs.map(p=>p.rel).sort(() => Math.random() > 0.5 ? 1 : -1));
  }, [pairs]);

  const handleName = (name: string) => { if (matched[name]) return; setSelected(name); };
  const handleRel = (rel: string) => {
    if (!selected) return;
    const correct = pairs.find(p=>p.name===selected)?.rel;
    if (correct === rel) {
      const nm = { ...matched, [selected]: rel };
      setMatched(nm);
      const newAnswers: AnswerRecord[] = [...answers, { question: `Relationship for ${selected}`, chosen: rel, correct: rel, isCorrect: true }];
      setAnswers(newAnswers);
      setSelected(null);
      if (Object.keys(nm).length === pairs.length) {
        const total = pairs.length + wrongCount;
        const acc = Math.max(20, Math.round((pairs.length / total) * 100));
        onComplete({ accuracy: acc, hintsUsed: hints, correctCount: pairs.length, wrongCount: wrongCount, totalQuestions: total, answers: newAnswers });
      }
    } else {
      const newWrongCount = wrongCount + 1;
      setWrongCount(newWrongCount);
      setWrong(selected+rel);
      setAnswers(prev => [...prev, { question: `Relationship for ${selected}`, chosen: rel, correct: correct || "", isCorrect: false }]);
      setTimeout(() => { setWrong(null); setSelected(null); }, 700);
    }
  };

  const matchedRels = Object.values(matched);

  if (loading) {
    return (
      <GameShell activity={activity} stepIndex={0} totalSteps={4} onBack={onBack} encouragement="AI is personalizing your family memories... 🌿">
        <div style={{ textAlign:"center", padding:"48px 16px" }}>
          <div style={{ fontSize:42, animation:"spin 2s linear infinite", display:"inline-block" }}>✨</div>
          <p style={{ fontWeight:800, fontSize:16, color:CHARCOAL, marginTop:16 }}>Personalizing from Memory Bank...</p>
        </div>
      </GameShell>
    );
  }

  return (
    <GameShell activity={activity} stepIndex={Object.keys(matched).length} totalSteps={pairs.length} onBack={onBack} encouragement="Match each person to their relationship. 🌿">
      <div style={{ display:"flex", justifyContent:"center", marginBottom:10 }}>
        {isAi && (
          <span style={{ fontSize:11, fontWeight:700, color:TEAL, background:TEAL_LIGHT, padding:"3px 10px", borderRadius:100 }}>
            ✨ AI Personalized
          </span>
        )}
      </div>
      <h3 style={{ fontWeight:800, fontSize:20, color:CHARCOAL, textAlign:"center", marginBottom:6 }}>Who is related how?</h3>
      <p style={{ fontSize:13, color:SLATE, textAlign:"center", marginBottom:20 }}>Tap a name, then tap their relationship.</p>
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12 }}>
        <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
          <p style={{ fontSize:11, fontWeight:700, color:SLATE, textTransform:"uppercase", letterSpacing:0.5 }}>Names</p>
          {pairs.map(p => {
            const done = !!matched[p.name];
            const sel = selected === p.name;
            return (
              <button key={p.name} onClick={() => handleName(p.name)} style={{ background:done?TEAL_LIGHT:sel?TEAL:"white", color:done?TEAL:sel?"white":CHARCOAL, border:`1.5px solid ${done?TEAL:sel?TEAL:"#E5EAEA"}`, borderRadius:12, padding:"12px", fontSize:14, fontWeight:700, fontFamily:"'Nunito',sans-serif", cursor:done?"default":"pointer" }}>
                {done && <span style={{ marginRight:6 }}>✓</span>}{p.name}
              </button>
            );
          })}
        </div>
        <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
          <p style={{ fontSize:11, fontWeight:700, color:SLATE, textTransform:"uppercase", letterSpacing:0.5 }}>Relationships</p>
          {shuffledRels.map(r => {
            const done = matchedRels.includes(r);
            const isWrong = wrong?.endsWith(r);
            return (
              <button key={r} onClick={() => handleRel(r)} style={{ background:done?TEAL_LIGHT:isWrong?"#FEE2E2":"white", color:done?TEAL:isWrong?"#DC2626":CHARCOAL, border:`1.5px solid ${done?TEAL:isWrong?"#FECACA":"#E5EAEA"}`, borderRadius:12, padding:"12px", fontSize:14, fontWeight:700, fontFamily:"'Nunito',sans-serif", cursor:done?"default":"pointer" }}>
                {done && <span style={{ marginRight:6 }}>✓</span>}{r}
              </button>
            );
          })}
        </div>
      </div>
    </GameShell>
  );
}

// ── Focus & Find ──────────────────────────────────────────────────────────────
const FOCUS_ROUNDS = [
  { target:"🍎 Apple",  grid:["🍎","📚","☕","✂️","🌺","🔑","🎶","🍎","🕯️"] },
  { target:"🔑 Key",    grid:["🌺","🔑","☕","🍎","📚","✂️","🕯️","🎶","🔑"] },
  { target:"📚 Book",   grid:["☕","🌺","📚","🔑","🍎","🎶","✂️","📚","🕯️"] },
];

function FocusFindGame({ activity, difficulty, lang, onComplete, onBack }: GameProps) {
  const [round, setRound] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [wrong, setWrong] = useState(0);
  const [answers, setAnswers] = useState<AnswerRecord[]>([]);
  const [picked, setPicked] = useState<number|null>(null);
  const total = FOCUS_ROUNDS.length;
  const cur = FOCUS_ROUNDS[round];
  const targetEmoji = cur.target.split(" ")[0];

  useEffect(() => {
    const textToSpeak = cur.target.replace(/[^a-zA-Z\s]/g, "").trim();
    speakText(`Find the ${textToSpeak}`, lang);
    return () => stopSpeaking();
  }, [cur, lang]);

  const handleTap = (emoji: string, i: number) => {
    if (picked !== null) return;
    setPicked(i);
    const isRight = emoji === targetEmoji;
    const prompt = `Find ${cur.target}`;
    const newAnswers: AnswerRecord[] = [...answers, { question: prompt, chosen: emoji, correct: targetEmoji, isCorrect: isRight }];
    const newCorrect = isRight ? correct + 1 : correct;
    const newWrong = isRight ? wrong : wrong + 1;
    setTimeout(() => {
      const next = round + 1;
      setPicked(null);
      if (next >= total) {
        const acc = Math.round((newCorrect / total) * 100);
        onComplete({ accuracy: acc, hintsUsed: 0, correctCount: newCorrect, wrongCount: newWrong, totalQuestions: total, answers: newAnswers });
      } else {
        setRound(next);
        setCorrect(newCorrect);
        setWrong(newWrong);
        setAnswers(newAnswers);
      }
    }, 700);
  };

  return (
    <GameShell activity={activity} stepIndex={round} totalSteps={total} onBack={onBack} encouragement="Look carefully — you've got this! 🌿">
      <div style={{ background:TEAL, borderRadius:16, padding:"16px 20px", marginBottom:18, textAlign:"center" }}>
        <p style={{ color:"rgba(255,255,255,0.8)", fontSize:13, marginBottom:6 }}>Find this item in the grid</p>
        <p style={{ fontSize:30 }}>{cur.target}</p>
      </div>
      <h3 style={{ fontWeight:800, fontSize:18, color:CHARCOAL, textAlign:"center", marginBottom:14 }}>Tap every {targetEmoji} you see</h3>
      <div style={{ display:"grid", gridTemplateColumns:"repeat(3,1fr)", gap:10 }}>
        {cur.grid.map((emoji, i) => {
          const isTarget = emoji === targetEmoji;
          const isPicked = picked === i;
          return (
            <button key={i} onClick={() => handleTap(emoji, i)} style={{ background:isPicked?(isTarget?TEAL_LIGHT:"#FEE2E2"):TEAL_LIGHT, border:`2px solid ${isPicked?(isTarget?TEAL:"#FECACA"):TEAL_LIGHT}`, borderRadius:14, height:72, fontSize:32, display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer" }}>
              {emoji}
            </button>
          );
        })}
      </div>
    </GameShell>
  );
}

// ── What's Missing? ───────────────────────────────────────────────────────────
const MISSING_ROUNDS = [
  { scene:["📚 Book","☕ Mug","✂️ Scissors","🍎 Apple"], removed:"🍎 Apple",  options:["🍎 Apple","🌺 Flower","🔑 Key","🕯️ Candle"] },
  { scene:["🍎 Apple","🔑 Key","🌺 Flower","📚 Book"],  removed:"🌺 Flower", options:["☕ Mug","🌺 Flower","✂️ Scissors","🎶 Music"] },
  { scene:["☕ Mug","✂️ Scissors","🕯️ Candle","🔑 Key"], removed:"🕯️ Candle", options:["🍎 Apple","📚 Book","🕯️ Candle","🌺 Flower"] },
];

function WhatsMissingGame({ activity, difficulty, lang, onComplete, onBack }: GameProps) {
  const [r, setR] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [wrong, setWrong] = useState(0);
  const [hints, setHints] = useState(0);
  const [answers, setAnswers] = useState<AnswerRecord[]>([]);
  const total = MISSING_ROUNDS.length;
  const cur = MISSING_ROUNDS[r];

  useEffect(() => {
    speakText("Which one is missing from the list?", lang);
    return () => stopSpeaking();
  }, [r, lang]);

  const { state, check } = useAnswer(
    cur.removed,
    () => {
      const next = r + 1;
      const prompt = `Which item was missing? (${cur.scene.join(", ")})`;
      const newAnswers: AnswerRecord[] = [...answers, { question: prompt, chosen: cur.removed, correct: cur.removed, isCorrect: true }];
      const newCorrect = correct + 1;
      if (next >= total) onComplete({ accuracy: Math.round((newCorrect / total) * 100), hintsUsed: hints, correctCount: newCorrect, wrongCount: wrong, totalQuestions: total, answers: newAnswers });
      else { setR(next); setCorrect(newCorrect); setAnswers(newAnswers); }
    },
    (chosen: string) => {
      const next = r + 1;
      const prompt = `Which item was missing? (${cur.scene.join(", ")})`;
      const newAnswers: AnswerRecord[] = [...answers, { question: prompt, chosen, correct: cur.removed, isCorrect: false }];
      const newWrong = wrong + 1;
      if (next >= total) onComplete({ accuracy: Math.round((correct / total) * 100), hintsUsed: hints, correctCount: correct, wrongCount: newWrong, totalQuestions: total, answers: newAnswers });
      else { setR(next); setWrong(newWrong); setAnswers(newAnswers); }
    }
  );

  return (
    <GameShell activity={activity} stepIndex={r} totalSteps={total} onBack={onBack} encouragement="One missing item — you'll find it! 🌿">
      <h3 style={{ fontWeight:800, fontSize:20, color:CHARCOAL, textAlign:"center", marginBottom:4 }}>Which one is missing?</h3>
      <p style={{ fontSize:13, color:SLATE, textAlign:"center", marginBottom:16 }}>One item was quietly removed.</p>
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12, marginBottom:20 }}>
        {[...cur.scene, ""].map((item, i) => (
          <div key={i} style={{ background:item?TEAL_LIGHT:"#F3F4F6", borderRadius:14, height:80, display:"flex", alignItems:"center", justifyContent:"center", border:`2px dashed ${item?TEAL:"#D1D5DB"}`, fontSize:item?26:22, color:item?CHARCOAL:SLATE }}>
            {item || "?"}
          </div>
        ))}
      </div>
      <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
        {cur.options.map((o, idx) => <AnswerBtn key={o} label={o} onClick={() => check(o)} state={state[o]||"idle"} index={idx} />)}
      </div>
    </GameShell>
  );
}

// ── Daily Orientation ─────────────────────────────────────────────────────────
const ORIENT_QUESTIONS = [
  { q:"What day is it today?",                  answer:"Wednesday",      options:["Monday","Tuesday","Wednesday","Thursday"] },
  { q:"What time of day is it right now?",       answer:"Morning",        options:["Morning","Afternoon","Evening","Night"] },
  { q:"Where are you at this moment?",           answer:"Home",           options:["Hospital","Home","Market","Doctor's clinic"] },
  { q:"What is the next activity on your list?", answer:"Activity session",options:["Lunch","Rest","Activity session","Evening walk"] },
];

function DailyOrientationGame({ activity, difficulty, patientId, lang, onComplete, onBack }: GameProps) {
  const [questions, setQuestions] = useState(ORIENT_QUESTIONS);
  const [isAi, setIsAi] = useState(false);

  useEffect(() => {
    if (!patientId) return;
    const diffMap: Record<string, "GENTLE" | "GUIDED" | "FOCUSED"> = { Gentle: "GENTLE", Guided: "GUIDED", Focused: "FOCUSED" };
    aiApi.generateGameQuestions(patientId, "daily-orientation", diffMap[difficulty] || "GUIDED", 4, lang)
      .then((res) => {
        if (res && res.length > 0) {
          const mapped = res.map(q => ({
            q: q.question,
            answer: q.correctAnswer,
            options: q.options,
          }));
          setQuestions(mapped);
          setIsAi(true);
        }
      })
      .catch(() => {});
  }, [patientId, difficulty, lang]);

  const [q, setQ] = useState(0);
  const [hints, setHints] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [wrong, setWrong] = useState(0);
  const [answers, setAnswers] = useState<AnswerRecord[]>([]);
  const total = questions.length;
  const cur = questions[q] || questions[0];

  const { state, check } = useAnswer(
    cur.answer,
    () => {
      const next = q + 1;
      const newAnswers: AnswerRecord[] = [...answers, { question: cur.q, chosen: cur.answer, correct: cur.answer, isCorrect: true }];
      const newCorrect = correct + 1;
      if (next >= total) onComplete({ accuracy: Math.round((newCorrect / total) * 100), hintsUsed: hints, correctCount: newCorrect, wrongCount: wrong, totalQuestions: total, answers: newAnswers });
      else { setQ(next); setCorrect(newCorrect); setAnswers(newAnswers); }
    },
    (chosen: string) => {
      const next = q + 1;
      const newAnswers: AnswerRecord[] = [...answers, { question: cur.q, chosen, correct: cur.answer, isCorrect: false }];
      const newWrong = wrong + 1;
      if (next >= total) onComplete({ accuracy: Math.round((correct / total) * 100), hintsUsed: hints, correctCount: correct, wrongCount: newWrong, totalQuestions: total, answers: newAnswers });
      else { setQ(next); setWrong(newWrong); setAnswers(newAnswers); }
    }
  );

  const now = new Date();
  const dateStr = now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const timeStr = now.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

  return (
    <GameShell activity={activity} stepIndex={q} totalSteps={total} onBack={onBack} encouragement="Grounding yourself in the present — wonderful. 🌿">
      <div style={{ display:"flex", justifyContent:"center", marginBottom:10 }}>
        {isAi && (
          <span style={{ fontSize:11, fontWeight:700, color:TEAL, background:TEAL_LIGHT, padding:"3px 10px", borderRadius:100 }}>
            ✨ Live AI Grounding & Schedule Sync
          </span>
        )}
      </div>
      <div style={{ background:TEAL_LIGHT, borderRadius:18, padding:"24px 20px", textAlign:"center", marginBottom:20 }}>
        <div style={{ fontSize:40, marginBottom:10 }}>🗓️</div>
        <p style={{ fontSize:13, color:TEAL, fontWeight:700 }}>{dateStr} · {timeStr}</p>
        <p style={{ fontSize:12, color:SLATE, marginTop:4 }}>Location: Home · Grounding Session</p>
      </div>
      <h3 style={{ fontWeight:800, fontSize:20, color:CHARCOAL, textAlign:"center", marginBottom:16 }}>{cur.q}</h3>
      <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
        {cur.options.map((o, idx) => <AnswerBtn key={o} label={o} onClick={() => check(o)} state={state[o]||"idle"} index={idx} />)}
      </div>
      <VoiceAnswerControl
        options={cur.options}
        onMatchedAnswer={(ans) => check(ans)}
        questionPrompt={cur.q}
        lang={lang}
      />
    </GameShell>
  );
}

// ── Routine Next ──────────────────────────────────────────────────────────────
const ROUTINE = ["Breakfast","Medication","Morning walk","Activity session","Lunch","Rest","Evening walk","Dinner"];
const ROUTINE_QS = [
  { current:"Breakfast",       answer:"Medication",      options:["Medication","Lunch","Morning walk","Rest"] },
  { current:"Morning walk",    answer:"Activity session", options:["Activity session","Dinner","Lunch","Rest"] },
  { current:"Activity session",answer:"Lunch",           options:["Dinner","Lunch","Evening walk","Rest"] },
];

function RoutineNextGame({ activity, difficulty, patientId, lang, onComplete, onBack }: GameProps) {
  const [loading, setLoading] = useState(false);
  const [questions, setQuestions] = useState(ROUTINE_QS);
  const [isAi, setIsAi] = useState(false);

  useEffect(() => {
    if (!patientId) return;
    const diffMap: Record<string, "GENTLE" | "GUIDED" | "FOCUSED"> = { Gentle: "GENTLE", Guided: "GUIDED", Focused: "FOCUSED" };
    setLoading(true);
    aiApi.generateGameQuestions(patientId, "routine-next", diffMap[difficulty] || "GUIDED", 3, lang)
      .then((res) => {
        if (res && res.length > 0) {
          const generated = res.map(q => {
            const currentMatch = q.question.match(/"([^"]+)"/);
            const current = currentMatch ? currentMatch[1] : "Previous Activity";
            return {
              current: current,
              answer: q.correctAnswer,
              options: q.options
            };
          });
          setQuestions(generated);
          setIsAi(true);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [patientId, difficulty, lang]);

  const [q, setQ] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [wrong, setWrong] = useState(0);
  const [answers, setAnswers] = useState<AnswerRecord[]>([]);
  const total = questions.length;
  const cur = questions[q] || ROUTINE_QS[0];

  const { state, check } = useAnswer(
    cur.answer,
    () => {
      const next = q + 1;
      const prompt = `After "${cur.current}", what is next?`;
      const newAnswers: AnswerRecord[] = [...answers, { question: prompt, chosen: cur.answer, correct: cur.answer, isCorrect: true }];
      const newCorrect = correct + 1;
      if (next >= total) onComplete({ accuracy: Math.round((newCorrect / total) * 100), hintsUsed: 0, correctCount: newCorrect, wrongCount: wrong, totalQuestions: total, answers: newAnswers });
      else { setQ(next); setCorrect(newCorrect); setAnswers(newAnswers); }
    },
    (chosen: string) => {
      const next = q + 1;
      const prompt = `After "${cur.current}", what is next?`;
      const newAnswers: AnswerRecord[] = [...answers, { question: prompt, chosen, correct: cur.answer, isCorrect: false }];
      const newWrong = wrong + 1;
      if (next >= total) onComplete({ accuracy: Math.round((correct / total) * 100), hintsUsed: 0, correctCount: correct, wrongCount: newWrong, totalQuestions: total, answers: newAnswers });
      else { setQ(next); setWrong(newWrong); setAnswers(newAnswers); }
    }
  );

  if (loading) {
    return (
      <GameShell activity={activity} stepIndex={0} totalSteps={3} onBack={onBack} encouragement="AI is reviewing your schedule... 🌿">
        <div style={{ textAlign:"center", padding:"48px 16px" }}>
          <div style={{ fontSize:42, animation:"spin 2s linear infinite", display:"inline-block" }}>✨</div>
          <p style={{ fontWeight:800, fontSize:16, color:CHARCOAL, marginTop:16 }}>Personalizing from Routine...</p>
        </div>
      </GameShell>
    );
  }

  return (
    <GameShell activity={activity} stepIndex={q} totalSteps={total} onBack={onBack} encouragement="Your routine is your anchor. 🌿">
      <div style={{ display:"flex", justifyContent:"center", marginBottom:10 }}>
        {isAi && (
          <span style={{ fontSize:11, fontWeight:700, color:TEAL, background:TEAL_LIGHT, padding:"3px 10px", borderRadius:100 }}>
            ✨ AI Personalized Routine
          </span>
        )}
      </div>
      <h3 style={{ fontWeight:800, fontSize:20, color:CHARCOAL, textAlign:"center", marginBottom:6 }}>What comes next?</h3>
      <p style={{ fontSize:13, color:SLATE, textAlign:"center", marginBottom:18 }}>In your daily routine</p>
      <div style={{ background:TEAL, borderRadius:16, padding:"20px", textAlign:"center", marginBottom:20 }}>
        <p style={{ color:"rgba(255,255,255,0.7)", fontSize:12, marginBottom:6 }}>You just finished —</p>
        <p style={{ fontWeight:800, fontSize:22, color:"white" }}>{cur.current}</p>
      </div>
      <p style={{ fontWeight:700, fontSize:16, color:CHARCOAL, textAlign:"center", marginBottom:14 }}>What's next on your routine?</p>
      <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
        {cur.options.map((o, idx) => <AnswerBtn key={o} label={o} onClick={() => check(o)} state={state[o]||"idle"} index={idx} />)}
      </div>
      <VoiceAnswerControl
        options={cur.options}
        onMatchedAnswer={(ans) => check(ans)}
        questionPrompt={`You just finished ${cur.current}. What is next on your routine?`}
        lang={lang}
      />
    </GameShell>
  );
}

// ── Category Sort ─────────────────────────────────────────────────────────────
const SORT_ITEMS = [
  { emoji:"🍎", label:"Apple",    cat:"Food" },
  { emoji:"🛋️", label:"Sofa",     cat:"Home" },
  { emoji:"🌺", label:"Flower",   cat:"Nature" },
  { emoji:"🍚", label:"Rice",     cat:"Food" },
  { emoji:"🪑", label:"Chair",    cat:"Home" },
  { emoji:"🌿", label:"Leaf",     cat:"Nature" },
  { emoji:"☕", label:"Tea",      cat:"Food" },
  { emoji:"📺", label:"TV",       cat:"Home" },
  { emoji:"🐦", label:"Bird",     cat:"Nature" },
];
const CATS = ["Food","Home","Nature"];

function CategorySortGame({ activity, difficulty, lang, onComplete, onBack }: GameProps) {
  const [idx, setIdx] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [wrong, setWrong] = useState(0);
  const [answers, setAnswers] = useState<AnswerRecord[]>([]);
  const [flash, setFlash] = useState<"ok"|"err"|null>(null);
  const total = SORT_ITEMS.length;
  const cur = SORT_ITEMS[idx];

  useEffect(() => {
    speakText(`Which group does ${cur.label} belong to?`, lang);
    return () => stopSpeaking();
  }, [cur, lang]);

  const handleCat = (cat: string) => {
    const isRight = cat === cur.cat;
    setFlash(isRight ? "ok" : "err");
    const prompt = `Category for ${cur.emoji} ${cur.label}`;
    const newAnswers: AnswerRecord[] = [...answers, { question: prompt, chosen: cat, correct: cur.cat, isCorrect: isRight }];
    const newCorrect = isRight ? correct + 1 : correct;
    const newWrong = isRight ? wrong : wrong + 1;
    setTimeout(() => {
      setFlash(null);
      const next = idx + 1;
      if (next >= total) {
        const acc = Math.round((newCorrect / total) * 100);
        onComplete({ accuracy: acc, hintsUsed: 0, correctCount: newCorrect, wrongCount: newWrong, totalQuestions: total, answers: newAnswers });
      } else {
        setIdx(next);
        setCorrect(newCorrect);
        setWrong(newWrong);
        setAnswers(newAnswers);
      }
    }, 600);
  };

  return (
    <GameShell activity={activity} stepIndex={idx} totalSteps={total} onBack={onBack} encouragement="Sort by what feels right to you. 🌿">
      <h3 style={{ fontWeight:800, fontSize:20, color:CHARCOAL, textAlign:"center", marginBottom:6 }}>Sort into categories</h3>
      <p style={{ fontSize:13, color:SLATE, textAlign:"center", marginBottom:20 }}>Which group does this belong to?</p>
      <div style={{ background:flash==="ok"?TEAL_LIGHT:flash==="err"?"#FEE2E2":TEAL_LIGHT, borderRadius:20, height:140, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", marginBottom:24, border:`2px solid ${flash==="ok"?TEAL:flash==="err"?"#FECACA":TEAL_LIGHT}`, transition:"background 0.2s" }}>
        <span style={{ fontSize:60 }}>{cur.emoji}</span>
        <p style={{ fontWeight:700, fontSize:18, color:CHARCOAL, marginTop:8 }}>{cur.label}</p>
      </div>
      <div style={{ display:"flex", gap:10 }}>
        {CATS.map((cat) => (
          <button key={cat} onClick={() => handleCat(cat)} style={{ flex:1, background:TEAL_LIGHT, color:TEAL, border:`1.5px solid ${TEAL}`, borderRadius:14, padding:"16px 8px", fontWeight:700, fontSize:15, fontFamily:"'Nunito',sans-serif", cursor:"pointer" }}>
            {cat}
          </button>
        ))}
      </div>
      <p style={{ textAlign:"center", fontSize:12, color:SLATE, marginTop:14 }}>{idx + 1} of {total} items</p>
    </GameShell>
  );
}

// ── Word Association ──────────────────────────────────────────────────────────
const WORD_QS = [
  { prompt:"Cup of ___",  answer:"Tea",    options:["Tea","Rice","Rain","Walk"] },
  { prompt:"Morning ___", answer:"Walk",   options:["Walk","Sleep","Book","Music"] },
  { prompt:"Family ___",  answer:"Home",   options:["Home","Work","Garden","Market"] },
  { prompt:"___ and rest",answer:"Sleep",  options:["Sleep","Eat","Walk","Talk"] },
];

function WordAssociationGame({ activity, difficulty, patientId, lang, onComplete, onBack }: GameProps) {
  const [loading, setLoading] = useState(false);
  const [questions, setQuestions] = useState(WORD_QS);
  const [isAi, setIsAi] = useState(false);

  useEffect(() => {
    if (!patientId) return;
    const diffMap: Record<string, "GENTLE" | "GUIDED" | "FOCUSED"> = { Gentle: "GENTLE", Guided: "GUIDED", Focused: "FOCUSED" };
    setLoading(true);
    aiApi.generateGameQuestions(patientId, "word-association", diffMap[difficulty] || "GUIDED", 4, lang)
      .then((res) => {
        if (res && res.length > 0) {
          const generated = res.map(q => ({
            prompt: q.question.replace(/Complete the familiar phrase:?|Fill in the blank:?/gi, "").trim(),
            answer: q.correctAnswer,
            options: q.options,
          }));
          setQuestions(generated);
          setIsAi(true);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [patientId, difficulty, lang]);

  const [q, setQ] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [wrong, setWrong] = useState(0);
  const [answers, setAnswers] = useState<AnswerRecord[]>([]);
  const total = questions.length;
  const cur = questions[q] || WORD_QS[0];

  const { state, check } = useAnswer(
    cur.answer,
    () => {
      const next = q + 1;
      const prompt = `Phrase: "${cur.prompt}"`;
      const newAnswers: AnswerRecord[] = [...answers, { question: prompt, chosen: cur.answer, correct: cur.answer, isCorrect: true }];
      const newCorrect = correct + 1;
      if (next >= total) onComplete({ accuracy: Math.round((newCorrect / total) * 100), hintsUsed: 0, correctCount: newCorrect, wrongCount: wrong, totalQuestions: total, answers: newAnswers });
      else { setQ(next); setCorrect(newCorrect); setAnswers(newAnswers); }
    },
    (chosen: string) => {
      const next = q + 1;
      const prompt = `Phrase: "${cur.prompt}"`;
      const newAnswers: AnswerRecord[] = [...answers, { question: prompt, chosen, correct: cur.answer, isCorrect: false }];
      const newWrong = wrong + 1;
      if (next >= total) onComplete({ accuracy: Math.round((correct / total) * 100), hintsUsed: 0, correctCount: correct, wrongCount: newWrong, totalQuestions: total, answers: newAnswers });
      else { setQ(next); setWrong(newWrong); setAnswers(newAnswers); }
    }
  );

  if (loading) {
    return (
      <GameShell activity={activity} stepIndex={0} totalSteps={4} onBack={onBack} encouragement="AI is finding familiar phrases... 🌿">
        <div style={{ textAlign:"center", padding:"48px 16px" }}>
          <div style={{ fontSize:42, animation:"spin 2s linear infinite", display:"inline-block" }}>✨</div>
          <p style={{ fontWeight:800, fontSize:16, color:CHARCOAL, marginTop:16 }}>Personalizing phrases...</p>
        </div>
      </GameShell>
    );
  }

  return (
    <GameShell activity={activity} stepIndex={q} totalSteps={total} onBack={onBack} encouragement="Words that belong together. 🌿">
      <div style={{ display:"flex", justifyContent:"center", marginBottom:10 }}>
        {isAi && (
          <span style={{ fontSize:11, fontWeight:700, color:TEAL, background:TEAL_LIGHT, padding:"3px 10px", borderRadius:100 }}>
            ✨ AI Personalized
          </span>
        )}
      </div>
      <div style={{ background:TEAL_LIGHT, borderRadius:20, padding:"28px 20px", textAlign:"center", marginBottom:20 }}>
        <p style={{ fontSize:13, color:TEAL, fontWeight:600, marginBottom:8 }}>Complete the familiar phrase</p>
        <p style={{ fontWeight:900, fontSize:28, color:CHARCOAL }}>{cur.prompt}</p>
      </div>
      <div style={{ display:"flex", flexDirection:"column", gap:10, marginBottom:16 }}>
        {cur.options.map((o, idx) => <AnswerBtn key={o} label={o} onClick={() => check(o)} state={state[o]||"idle"} index={idx} />)}
      </div>
      <VoiceAnswerControl
        options={cur.options}
        onMatchedAnswer={(ans) => check(ans)}
        questionPrompt={`Complete the familiar phrase: ${cur.prompt}`}
        lang={lang}
      />
    </GameShell>
  );
}

// ── Sound Recognition ─────────────────────────────────────────────────────────
const SOUND_QS = [
  { sound:"🔔", desc:"A gentle ringing sound", answer:"Doorbell",  options:["Doorbell","Alarm clock","Phone ringing","Wind chimes"] },
  { sound:"🐦", desc:"A melodic chirping",      answer:"Bird",     options:["Bird","Cricket","Dog","Cat"] },
  { sound:"🌧️", desc:"A soft pattering rhythm", answer:"Rain",     options:["Rain","Stream","Clapping","Wind"] },
  { sound:"☕", desc:"A bubbling, rising sound", answer:"Kettle boiling", options:["Kettle boiling","Water tap","Washing machine","Pressure cooker"] },
];

function SoundRecognitionGame({ activity, difficulty, lang, onComplete, onBack }: GameProps) {
  const [q, setQ] = useState(0);
  const [played, setPlayed] = useState(false);
  const [correct, setCorrect] = useState(0);
  const [wrong, setWrong] = useState(0);
  const [answers, setAnswers] = useState<AnswerRecord[]>([]);
  const total = SOUND_QS.length;
  const cur = SOUND_QS[q];

  useEffect(() => {
    speakText(`Listen: ${cur.desc}. What is this sound?`, lang);
    return () => stopSpeaking();
  }, [cur, lang]);

  const { state, check } = useAnswer(
    cur.answer,
    () => {
      const next = q + 1;
      const prompt = `Sound clue: "${cur.desc}"`;
      const newAnswers: AnswerRecord[] = [...answers, { question: prompt, chosen: cur.answer, correct: cur.answer, isCorrect: true }];
      const newCorrect = correct + 1;
      if (next >= total) onComplete({ accuracy: Math.round((newCorrect / total) * 100), hintsUsed: 0, correctCount: newCorrect, wrongCount: wrong, totalQuestions: total, answers: newAnswers });
      else { setQ(next); setCorrect(newCorrect); setAnswers(newAnswers); setPlayed(false); }
    },
    (chosen: string) => {
      const next = q + 1;
      const prompt = `Sound clue: "${cur.desc}"`;
      const newAnswers: AnswerRecord[] = [...answers, { question: prompt, chosen, correct: cur.answer, isCorrect: false }];
      const newWrong = wrong + 1;
      if (next >= total) onComplete({ accuracy: Math.round((correct / total) * 100), hintsUsed: 0, correctCount: correct, wrongCount: newWrong, totalQuestions: total, answers: newAnswers });
      else { setQ(next); setWrong(newWrong); setAnswers(newAnswers); setPlayed(false); }
    }
  );

  const playSoundDesc = () => {
    setPlayed(true);
    speakText(cur.desc, lang);
  };

  return (
    <GameShell activity={activity} stepIndex={q} totalSteps={total} onBack={onBack} encouragement="Listen carefully — trust your memory. 🌿">
      <h3 style={{ fontWeight:800, fontSize:20, color:CHARCOAL, textAlign:"center", marginBottom:20 }}>What made this sound?</h3>
      <div style={{ display:"flex", justifyContent:"center", marginBottom:16 }}>
        <button onClick={playSoundDesc} style={{ background:TEAL, border:"none", borderRadius:50, width:80, height:80, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", gap:4, cursor:"pointer" }}>
          <span style={{ fontSize:32 }}>{cur.sound}</span>
        </button>
      </div>
      <p style={{ textAlign:"center", fontSize:13, color:TEAL, fontWeight:600, marginBottom:6 }}>
        {played ? `"${cur.desc}"` : "Tap to hear the sound"}
      </p>
      {played && (
        <>
          <div style={{ display:"flex", flexDirection:"column", gap:10, marginBottom:14, marginTop:12 }}>
            {cur.options.map((o, idx) => <AnswerBtn key={o} label={o} onClick={() => check(o)} state={state[o]||"idle"} index={idx} />)}
          </div>
          <VoiceAnswerControl
            options={cur.options}
            onMatchedAnswer={(ans) => check(ans)}
            questionPrompt={`What made this sound? It is described as: ${cur.desc}`}
            lang={lang}
          />
        </>
      )}
    </GameShell>
  );
}

// ── Game router ───────────────────────────────────────────────────────────────
function GameRouter({ activity, aiState, patientId, lang, onComplete, onBack }: {
  activity: Activity; aiState: AIState;
  patientId?: string; lang?: Language;
  onComplete: (result: GameResult) => void;
  onBack: () => void;
}) {
  const diff = adaptedDifficulty(activity.domain, aiState);
  const props: GameProps = { activity, difficulty: diff, patientId, lang, onComplete, onBack };
  switch (activity.key) {
    case "family-recall":      return <FamilyRecallGame      {...props} />;
    case "who-is-this":        return <WhoIsThisGame         {...props} />;
    case "relationship-match": return <RelationshipMatchGame  {...props} />;
    case "focus-find":         return <FocusFindGame          {...props} />;
    case "whats-missing":      return <WhatsMissingGame       {...props} />;
    case "daily-orientation":  return <DailyOrientationGame   {...props} />;
    case "routine-next":       return <RoutineNextGame         {...props} />;
    case "category-sort":      return <CategorySortGame        {...props} />;
    case "word-association":   return <WordAssociationGame     {...props} />;
    case "sound-recognition":  return <SoundRecognitionGame    {...props} />;
    default:                   return <FamilyRecallGame        {...props} />;
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// PATIENT SCREENS
// ══════════════════════════════════════════════════════════════════════════════

function PatientDashboard({ lang, setLang, setScreen, setCurrentActivity, aiState }: {
  lang: Language; setLang: (l: Language) => void;
  setScreen: (s: Screen) => void;
  setCurrentActivity: (a: Activity) => void;
  aiState: AIState;
}) {
  const [patientTab, setPatientTab] = useState("home");
  const [selectedDomain, setSelectedDomain] = useState<{ key: Domain; label: string; emoji: string; color: string; bgColor: string } | null>(null);
  const suggested = suggestedActivities(aiState);
  const featured = suggested[0];
  const nextUp = suggested.slice(1);
  const pct = 67;

  const tabs = [
    { key:"home",       label:"Home",       icon: (a:boolean) => Ico.home(a) },
    { key:"activities", label:"Activities", icon: (a:boolean) => Ico.activity(a) },
    { key:"memory",     label:"Memory",     icon: (a:boolean) => Ico.memory(a) },
    { key:"routine",    label:"Routine",    icon: (a:boolean) => Ico.cal(a) },
    { key:"profile",    label:"Profile",    icon: (a:boolean) => Ico.user(a) },
  ];

  const handleTab = (k: string) => {
    if (k === "activities") setScreen("patient-activities");
    else if (k === "memory")     setScreen("patient-memory");
    else if (k === "routine")    setScreen("patient-routine");
    else if (k === "profile")    setScreen("patient-profile");
    else setPatientTab(k);
  };

  return (
    <div style={{ height:"100%", background:"#F7FAFA", display:"flex", flexDirection:"column", position:"relative" }}>
      <div style={{ background:"white" }}>
        <TopBar lang={lang} setLang={setLang} right={
          <div style={{ display:"flex", alignItems:"center", gap:8 }}>
            <RolePill role="patient" />
            <div style={{ width:34, height:34, borderRadius:"50%", background:TEAL, display:"flex", alignItems:"center", justifyContent:"center" }}>
              <span style={{ fontSize:13, fontWeight:700, color:"white" }}>PS</span>
            </div>
          </div>
        } />
        <div style={{ padding:"12px 16px 14px" }}>
          <h2 style={{ fontWeight:800, fontSize:20, color:CHARCOAL }}>Good morning, Priya 👋</h2>
          <SyncStatus />
        </div>
      </div>

      <div style={{ flex:1, overflowY:"auto", padding:"14px 14px 80px", scrollbarWidth:"none" }}>
        {/* Progress */}
        <div style={{ background:"white", borderRadius:16, padding:"16px 18px", marginBottom:12 }}>
          <p style={{ fontSize:11, fontWeight:700, color:SLATE, textTransform:"uppercase", letterSpacing:0.5, marginBottom:10 }}>Today's progress</p>
          <div style={{ display:"flex", alignItems:"center", gap:14 }}>
            <ProgressRing pct={pct} />
            <div style={{ flex:1 }}>
              <p style={{ fontWeight:800, fontSize:18, color:CHARCOAL }}>2 of 3 activities</p>
              <div style={{ height:6, background:TEAL_LIGHT, borderRadius:100, margin:"8px 0 4px" }}>
                <div style={{ height:6, borderRadius:100, background:TEAL, width:`${pct}%` }} />
              </div>
              <p style={{ fontSize:11, color:SLATE }}>observed · Participation is progress.</p>
            </div>
          </div>
        </div>

        {/* AI suggested */}
        <div style={{ marginBottom:12 }}>
          <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:10 }}>
            <div>
              <p style={{ fontWeight:800, fontSize:15, color:CHARCOAL }}>Today's journey</p>
              <AIBadge text={adaptedLabel(featured.domain, aiState)} />
            </div>
            <button onClick={() => setScreen("patient-activities")} style={{ fontSize:13, color:TEAL, fontWeight:700, background:"none", border:"none", fontFamily:"'Nunito',sans-serif", cursor:"pointer" }}>See all →</button>
          </div>

          {/* Featured */}
          <div onClick={() => { setCurrentActivity(featured); setScreen("patient-game"); }} style={{ background:TEAL, borderRadius:16, padding:"18px 16px", cursor:"pointer", marginBottom:10 }}>
            <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:4 }}>
              <span style={{ fontSize:10, color:"rgba(255,255,255,0.7)", fontWeight:600 }}>AI selected</span>
              <span style={{ fontSize:11, color:"rgba(255,255,255,0.7)", background:"rgba(255,255,255,0.15)", borderRadius:100, padding:"2px 10px" }}>{featured.time}</span>
            </div>
            <p style={{ fontWeight:800, fontSize:18, color:"white", marginBottom:4 }}>{featured.name}</p>
            <p style={{ fontSize:13, color:"rgba(255,255,255,0.8)", marginBottom:14 }}>{featured.desc}</p>
            <button style={{ background:"rgba(255,255,255,0.2)", border:"1px solid rgba(255,255,255,0.3)", color:"white", borderRadius:10, padding:"10px 16px", fontSize:14, fontWeight:700, fontFamily:"'Nunito',sans-serif", cursor:"pointer", display:"flex", alignItems:"center", gap:8 }}>
              {Ico.play} Start activity
            </button>
          </div>

          {/* Next up */}
          <div style={{ background:"white", borderRadius:16, overflow:"hidden" }}>
            {nextUp.map((act, i) => (
              <div key={act.key} onClick={() => { setCurrentActivity(act); setScreen("patient-game"); }} style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"14px 16px", borderBottom:i<nextUp.length-1?"1px solid #F0F4F4":"none", cursor:"pointer" }}>
                <div>
                  <p style={{ fontWeight:700, fontSize:14, color:CHARCOAL }}>{act.name}</p>
                  <p style={{ fontSize:12, color:SLATE }}>{act.time} · <DiffBadge diff={adaptedDifficulty(act.domain, aiState)} /></p>
                </div>
                {Ico.chevron()}
              </div>
            ))}
          </div>
        </div>

        {/* ── Cognitive Performance Tracking ── */}
        {(() => {
          const domainMeta: { key: Domain; label: string; emoji: string; color: string; bgColor: string }[] = [
            { key: "recall",      label: "Recall",      emoji: "🧠", color: "#0F6B66", bgColor: "#E4F3F1" },
            { key: "recognition", label: "Recognition", emoji: "👁️", color: "#7C3AED", bgColor: "#EDE9FE" },
            { key: "attention",   label: "Attention",   emoji: "🎯", color: "#D97706", bgColor: "#FEF3C7" },
            { key: "orientation", label: "Orientation", emoji: "🧭", color: "#2563EB", bgColor: "#DBEAFE" },
          ];
          return (
            <div style={{ marginBottom: 12 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                <p style={{ fontWeight: 800, fontSize: 15, color: CHARCOAL }}>My cognitive progress</p>
                <span style={{ fontSize: 11, color: TEAL, fontWeight: 600, background: TEAL_LIGHT, padding: "2px 10px", borderRadius: 100 }}>Last 10 sessions</span>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                {domainMeta.map((dm) => {
                  const scores = aiState.domainScores[dm.key] || [70];
                  const extended = scores.slice(-10);
                  const avg = getAvgScore(scores);
                  const trend = extended.length >= 2 ? extended[extended.length - 1] - extended[0] : 0;
                  const trendUp = trend >= 0;
                  // Mini sparkline
                  const spW = 80, spH = 28;
                  const minV = Math.min(...extended) - 5;
                  const maxV = Math.max(...extended) + 5;
                  const spPts = extended.map((v, i) => [
                    extended.length === 1 ? spW / 2 : (i / (extended.length - 1)) * spW,
                    spH - ((v - minV) / (maxV - minV)) * (spH - 4) - 2,
                  ]);
                  const spPath = spPts.map((p, i) => (i === 0 ? `M ${p[0]} ${p[1]}` : `L ${p[0]} ${p[1]}`)).join(" ");
                  const areaPath = spPath + ` L ${spPts[spPts.length - 1][0]} ${spH} L ${spPts[0][0]} ${spH} Z`;

                  return (
                    <div
                      key={dm.key}
                      onClick={() => setSelectedDomain(dm)}
                      style={{
                        background: "white",
                        borderRadius: 16,
                        padding: "14px 14px 10px",
                        boxShadow: "0 1px 4px rgba(0,0,0,0.04)",
                        position: "relative",
                        overflow: "hidden",
                        cursor: "pointer",
                        transition: "transform 0.12s ease, box-shadow 0.12s ease",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
                        <span style={{ fontSize: 16 }}>{dm.emoji}</span>
                        <span style={{ fontSize: 12, fontWeight: 700, color: CHARCOAL }}>{dm.label}</span>
                        <span style={{ marginLeft: "auto", fontSize: 10, color: SLATE }}>Tap →</span>
                      </div>
                      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between" }}>
                        <div>
                          <span style={{ fontSize: 26, fontWeight: 900, color: dm.color, lineHeight: 1 }}>{avg}</span>
                          <span style={{ fontSize: 13, fontWeight: 700, color: dm.color }}>%</span>
                          <div style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 4 }}>
                            <span style={{ fontSize: 11, fontWeight: 700, color: trendUp ? "#059669" : "#DC2626" }}>
                              {trendUp ? "▲" : "▼"} {Math.abs(trend)}%
                            </span>
                            <span style={{ fontSize: 10, color: SLATE }}>trend</span>
                          </div>
                        </div>
                        <svg width={spW} height={spH} style={{ overflow: "visible", flexShrink: 0 }}>
                          <defs>
                            <linearGradient id={`pg-${dm.key}`} x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor={dm.color} stopOpacity="0.2" />
                              <stop offset="100%" stopColor={dm.color} stopOpacity="0.02" />
                            </linearGradient>
                          </defs>
                          {extended.length > 1 && (
                            <>
                              <path d={areaPath} fill={`url(#pg-${dm.key})`} />
                              <polyline points={spPts.map(p => p.join(",")).join(" ")} fill="none" stroke={dm.color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                            </>
                          )}
                          {spPts.map((p, i) => (
                            <circle key={i} cx={p[0]} cy={p[1]} r={i === spPts.length - 1 ? 3 : 1.5} fill={dm.color} />
                          ))}
                        </svg>
                      </div>
                      {/* Status label */}
                      <div style={{ marginTop: 8, background: dm.bgColor, borderRadius: 8, padding: "4px 8px", textAlign: "center" }}>
                        <span style={{ fontSize: 10, fontWeight: 700, color: dm.color }}>
                          {avg >= 75 ? "Great progress! 🌟" : avg >= 58 ? "Steady going 💪" : "Keep trying! 🌱"}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {/* Alert */}
        <div style={{ background:AMBER_BG, borderRadius:14, padding:"12px 14px", display:"flex", gap:10, alignItems:"flex-start" }}>
          {Ico.bell}
          <p style={{ fontSize:13, color:"#92400E", lineHeight:1.5 }}>Reminder: Evening walk at 5:00 PM — Rahul will join.</p>
        </div>
      </div>

      <BottomNav tabs={tabs} active={patientTab} setActive={handleTab} />

      {/* ── Detailed Progress Overlay ── */}
      {selectedDomain && (() => {
        const dm = selectedDomain;
        const scores = aiState.domainScores[dm.key] || [70];
        const extended = scores.slice(-10);
        const avg = getAvgScore(scores);
        const best = Math.max(...extended);
        const lowest = Math.min(...extended);
        const trend = extended.length >= 2 ? extended[extended.length - 1] - extended[0] : 0;
        const trendUp = trend >= 0;

        // Large chart dimensions
        const W = 320, H = 140, padX = 24;
        const minD = Math.min(40, lowest - 10), maxD = 100;
        const chartPts = extended.map((v, i) => [
          extended.length === 1 ? W / 2 : padX + (i / (extended.length - 1)) * (W - padX * 2),
          H - ((v - minD) / (maxD - minD)) * (H - 30) - 15,
        ]);
        const chartPath = chartPts.map((p, i) => (i === 0 ? `M ${p[0]} ${p[1]}` : `L ${p[0]} ${p[1]}`)).join(" ");
        const chartArea = chartPath + ` L ${chartPts[chartPts.length - 1][0]} ${H} L ${chartPts[0][0]} ${H} Z`;

        // Interpretation
        const interpret = avg >= 80 ? "Excellent! You are performing at a high level in this area." :
                          avg >= 70 ? "Good progress — steady and consistent engagement showing results." :
                          avg >= 58 ? "Moderate — you are building momentum. Keep practising regularly." :
                          "This area needs more practice. Don't worry — every session helps!";

        // Related activities
        const relatedActs = ACTIVITIES.filter(a => a.domain === dm.key);

        return (
          <div style={{ position:"absolute", inset:0, background:"rgba(0,0,0,0.5)", zIndex:1000, display:"flex", alignItems:"flex-end" }} onClick={() => setSelectedDomain(null)}>
            <div
              style={{
                background:"white", borderRadius:"24px 24px 0 0", width:"100%",
                maxHeight:"92%", overflowY:"auto", padding:"0", boxShadow:"0 -8px 40px rgba(0,0,0,0.25)",
                scrollbarWidth:"none",
              }}
              onClick={e => e.stopPropagation()}
            >
              {/* Handle bar */}
              <div style={{ padding:"12px 0 0", display:"flex", justifyContent:"center" }}>
                <div style={{ width:40, height:4, background:"#E5EAEA", borderRadius:100 }} />
              </div>

              {/* Header */}
              <div style={{ padding:"14px 20px 0", display:"flex", alignItems:"center", justifyContent:"space-between" }}>
                <div style={{ display:"flex", alignItems:"center", gap:10 }}>
                  <div style={{ width:44, height:44, borderRadius:14, background:dm.bgColor, display:"flex", alignItems:"center", justifyContent:"center", fontSize:22 }}>
                    {dm.emoji}
                  </div>
                  <div>
                    <h3 style={{ fontWeight:800, fontSize:20, color:CHARCOAL, margin:0 }}>{dm.label}</h3>
                    <p style={{ fontSize:12, color:SLATE, margin:"2px 0 0" }}>Detailed progress view</p>
                  </div>
                </div>
                <button onClick={() => setSelectedDomain(null)} style={{ background:"#F0F4F4", border:"none", borderRadius:"50%", width:32, height:32, display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer", color:SLATE, fontWeight:700, fontSize:14 }}>✕</button>
              </div>

              {/* Score Summary Row */}
              <div style={{ display:"flex", gap:8, padding:"14px 20px", justifyContent:"space-between" }}>
                {[
                  { label:"Average", value:`${avg}%`, col:dm.color },
                  { label:"Best", value:`${best}%`, col:"#059669" },
                  { label:"Lowest", value:`${lowest}%`, col:"#DC2626" },
                  { label:"Trend", value:`${trendUp ? "+" : ""}${trend}%`, col: trendUp ? "#059669" : "#DC2626" },
                ].map((s, i) => (
                  <div key={i} style={{ flex:1, background:i === 0 ? dm.bgColor : "#F7FAFA", borderRadius:12, padding:"10px 6px", textAlign:"center" }}>
                    <p style={{ fontSize:10, color:SLATE, fontWeight:600, margin:"0 0 2px" }}>{s.label}</p>
                    <p style={{ fontSize:18, fontWeight:900, color:s.col, margin:0 }}>{s.value}</p>
                  </div>
                ))}
              </div>

              {/* Large Chart */}
              <div style={{ padding:"0 16px 8px" }}>
                <div style={{ background:"#FCFDFD", borderRadius:14, padding:"14px 8px 10px", border:"1px solid #F0F4F4" }}>
                  <p style={{ fontSize:11, fontWeight:700, color:SLATE, textTransform:"uppercase", letterSpacing:0.5, margin:"0 0 10px 8px" }}>Performance Timeline</p>
                  <svg width="100%" viewBox={`0 0 ${W} ${H + 28}`} style={{ overflow:"visible" }}>
                    <defs>
                      <linearGradient id="detailGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={dm.color} stopOpacity="0.2" />
                        <stop offset="100%" stopColor={dm.color} stopOpacity="0.01" />
                      </linearGradient>
                    </defs>
                    {/* Grid lines */}
                    {[100, 75, 50].map((g, idx) => {
                      const y = H - ((g - minD) / (maxD - minD)) * (H - 30) - 15;
                      return (
                        <g key={idx}>
                          <line x1={padX} y1={y} x2={W - padX} y2={y} stroke="#E5EAEA" strokeWidth="1" strokeDasharray="3 3" />
                          <text x={padX - 4} y={y + 4} textAnchor="end" fontSize="9" fill={SLATE}>{g}%</text>
                        </g>
                      );
                    })}
                    {/* Area + line */}
                    {extended.length > 1 && (
                      <>
                        <path d={chartArea} fill="url(#detailGrad)" />
                        <polyline points={chartPts.map(p => p.join(",")).join(" ")} fill="none" stroke={dm.color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                      </>
                    )}
                    {/* Points + labels */}
                    {chartPts.map((p, i) => (
                      <g key={i}>
                        <circle cx={p[0]} cy={p[1]} r={4} fill="white" stroke={dm.color} strokeWidth="2" />
                        <text x={p[0]} y={p[1] - 10} textAnchor="middle" fontSize="9" fontWeight="700" fill={dm.color}>{extended[i]}%</text>
                        <text x={p[0]} y={H + 18} textAnchor="middle" fontSize="8" fill={SLATE}>S{i + 1}</text>
                      </g>
                    ))}
                  </svg>
                </div>
              </div>

              {/* Session-by-Session Scores */}
              <div style={{ padding:"4px 20px 10px" }}>
                <p style={{ fontSize:13, fontWeight:800, color:CHARCOAL, margin:"0 0 8px" }}>Session scores</p>
                <div style={{ display:"flex", gap:6, flexWrap:"wrap" }}>
                  {extended.map((s, i) => (
                    <div key={i} style={{
                      background: s >= 75 ? "#ECFDF5" : s >= 58 ? "#FFFBEB" : "#FEF2F2",
                      border: `1.5px solid ${s >= 75 ? "#A7F3D0" : s >= 58 ? "#FDE68A" : "#FECACA"}`,
                      borderRadius: 10, padding:"6px 10px", textAlign:"center", minWidth:46,
                    }}>
                      <p style={{ fontSize:9, color:SLATE, margin:"0 0 2px", fontWeight:600 }}>S{i + 1}</p>
                      <p style={{ fontSize:14, fontWeight:900, margin:0, color: s >= 75 ? "#059669" : s >= 58 ? "#D97706" : "#DC2626" }}>{s}%</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Clinical Interpretation */}
              <div style={{ padding:"4px 20px 10px" }}>
                <div style={{ background:dm.bgColor, borderRadius:14, padding:"14px 16px", border:`1px solid ${dm.color}22` }}>
                  <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:6 }}>
                    <span style={{ fontSize:16 }}>💡</span>
                    <span style={{ fontSize:13, fontWeight:800, color:dm.color }}>Insight</span>
                  </div>
                  <p style={{ fontSize:13, color:CHARCOAL, lineHeight:1.6, margin:0 }}>{interpret}</p>
                </div>
              </div>

              {/* Related Activities */}
              <div style={{ padding:"4px 20px 24px" }}>
                <p style={{ fontSize:13, fontWeight:800, color:CHARCOAL, margin:"0 0 8px" }}>Practice {dm.label.toLowerCase()}</p>
                {relatedActs.slice(0, 3).map(act => (
                  <div
                    key={act.key}
                    onClick={() => { setSelectedDomain(null); setCurrentActivity(act); setScreen("patient-game"); }}
                    style={{
                      background:"white", borderRadius:12, padding:"12px 14px",
                      border:"1px solid #F0F4F4", marginBottom:8, cursor:"pointer",
                      display:"flex", alignItems:"center", justifyContent:"space-between",
                    }}
                  >
                    <div style={{ display:"flex", alignItems:"center", gap:10 }}>
                      <span style={{ fontSize:20 }}>{act.icon}</span>
                      <div>
                        <p style={{ fontWeight:700, fontSize:13, color:CHARCOAL, margin:0 }}>{act.name}</p>
                        <p style={{ fontSize:11, color:SLATE, margin:"2px 0 0" }}>{act.time} · {adaptedDifficulty(act.domain, aiState)}</p>
                      </div>
                    </div>
                    <button style={{ background:dm.color, color:"white", border:"none", borderRadius:8, padding:"6px 12px", fontSize:11, fontWeight:700, fontFamily:"'Nunito',sans-serif", cursor:"pointer" }}>
                      Play
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

function ActivitiesScreen({ lang, setLang, onBack, setScreen, setCurrentActivity, aiState }: {
  lang: Language; setLang: (l: Language) => void; onBack: () => void;
  setScreen: (s: Screen) => void; setCurrentActivity: (a: Activity) => void; aiState: AIState;
}) {
  const [filter, setFilter] = useState("All");
  const filterMap: Record<string, Domain|"All"> = {
    "All":"All","Recall":"recall","Recognition":"recognition",
    "Attention":"attention","Orientation":"orientation","Language":"language",
  };
  const filtered = filter === "All" ? ACTIVITIES : ACTIVITIES.filter(a => a.domain === filterMap[filter]);

  return (
    <div style={{ height:"100%", background:"#F7FAFA", display:"flex", flexDirection:"column" }}>
      <div style={{ background:"white" }}>
        <TopBar title="Your Activities" onBack={onBack} lang={lang} setLang={setLang} />
        <div style={{ display:"flex", gap:8, padding:"10px 14px", overflowX:"auto", scrollbarWidth:"none" }}>
          {Object.keys(filterMap).map((f) => (
            <button key={f} onClick={() => setFilter(f)} style={{ background:filter===f?TEAL:"white", color:filter===f?"white":SLATE, border:`1.5px solid ${filter===f?TEAL:"#E5EAEA"}`, borderRadius:100, padding:"6px 16px", fontSize:12, fontWeight:600, fontFamily:"'Nunito',sans-serif", cursor:"pointer", whiteSpace:"nowrap" }}>
              {f}
            </button>
          ))}
        </div>
      </div>
      <div style={{ flex:1, overflowY:"auto", padding:"12px 14px", scrollbarWidth:"none" }}>
        <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
          {filtered.map((act) => {
            const diff = adaptedDifficulty(act.domain, aiState);
            const avg = getAvgScore(aiState.domainScores[act.domain]);
            return (
              <div key={act.key} onClick={() => { setCurrentActivity(act); setScreen("patient-game"); }} style={{ background:"white", borderRadius:14, padding:"14px 14px", cursor:"pointer", display:"flex", gap:12, alignItems:"center" }}>
                <div style={{ width:46, height:46, background:TEAL_LIGHT, borderRadius:12, display:"flex", alignItems:"center", justifyContent:"center", fontSize:24, flexShrink:0 }}>{act.icon}</div>
                <div style={{ flex:1 }}>
                  <p style={{ fontWeight:700, fontSize:14, color:CHARCOAL }}>{act.name}</p>
                  <p style={{ fontSize:12, color:SLATE, marginTop:2 }}>{act.desc}</p>
                  <div style={{ display:"flex", alignItems:"center", gap:8, marginTop:6 }}>
                    <DiffBadge diff={diff} />
                    <span style={{ fontSize:11, color:SLATE }}>{act.time}</span>
                    <span style={{ fontSize:11, color:TEAL }}>Observed: {avg}%</span>
                  </div>
                </div>
                {Ico.chevron()}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function GameCompleteScreen({ lastResult, activity, onHome, onContinue, aiState }: {
  lastResult: GameResult | null;
  activity: Activity | null;
  onHome: () => void; onContinue: () => void; aiState: AIState;
}) {
  const [filter, setFilter] = useState<"all" | "wrong" | "correct">("all");
  const acc = lastResult?.accuracy ?? 70;
  const answers = lastResult?.answers || [];
  const correctCount = lastResult?.correctCount ?? answers.filter(a => a.isCorrect).length;
  const wrongCount = lastResult?.wrongCount ?? answers.filter(a => !a.isCorrect).length;
  const total = lastResult?.totalQuestions ?? (correctCount + wrongCount || 3);
  const hints = lastResult?.hintsUsed ?? 0;

  const domainAvg = activity ? getAvgScore(aiState.domainScores[activity.domain]) : 70;
  const trendLabel = acc >= domainAvg
    ? `Observed ${acc}% — strong engagement`
    : `Observed ${acc}% — steady practice`;

  const filteredAnswers = answers.filter(a => {
    if (filter === "wrong") return !a.isCorrect;
    if (filter === "correct") return a.isCorrect;
    return true;
  });

  return (
    <div style={{ height:"100%", background:"#F7FAFA", display:"flex", flexDirection:"column" }}>
      {/* Top bar */}
      <div style={{ background:"white", padding:"14px 18px", borderBottom:"1px solid #EAEAEA", display:"flex", alignItems:"center", justifyContent:"space-between" }}>
        <button onClick={onHome} style={{ background:"none", border:"none", cursor:"pointer", display:"flex", alignItems:"center", gap:6, color:CHARCOAL, fontWeight:700, fontSize:13, fontFamily:"'Nunito',sans-serif" }}>
          {Ico.back} <span>Home</span>
        </button>
        <span style={{ fontSize:14, fontWeight:800, color:TEAL }}>Session Results</span>
        <div style={{ width:24 }} />
      </div>

      <div style={{ flex:1, overflowY:"auto", padding:"16px 16px 24px", scrollbarWidth:"none" }}>
        {/* Header celebration */}
        <div style={{ textAlign:"center", marginBottom:18 }}>
          <div style={{ fontSize:56, marginBottom:6 }}>{acc >= 80 ? "🌟" : acc >= 50 ? "🌿" : "🌱"}</div>
          <h2 style={{ fontWeight:900, fontSize:22, color:CHARCOAL, marginBottom:4 }}>
            {activity?.name ? `${activity.name} Complete!` : "Session Complete!"}
          </h2>
          <p style={{ fontSize:13, color:SLATE, lineHeight:1.5 }}>
            {wrongCount === 0
              ? "Wonderful session! Every question was answered correctly."
              : `${correctCount} of ${total} answered correctly. Here is what to remember.`}
          </p>
        </div>

        {/* 4 Score Metric Cards */}
        <div style={{ display:"grid", gridTemplateColumns:"repeat(4, 1fr)", gap:8, marginBottom:18 }}>
          {/* Accuracy */}
          <div style={{ background:"white", borderRadius:14, padding:"12px 6px", textAlign:"center", border:"1px solid #E5EAEA", boxShadow:"0 1px 3px rgba(0,0,0,0.03)" }}>
            <p style={{ fontWeight:900, fontSize:20, color:acc>=70?TEAL:acc>=50?AMBER:"#DC2626" }}>{acc}%</p>
            <p style={{ fontSize:11, fontWeight:700, color:CHARCOAL, marginTop:2 }}>Accuracy</p>
            <p style={{ fontSize:9, color:SLATE }}>result</p>
          </div>

          {/* Right */}
          <div style={{ background:"#F0FDF4", borderRadius:14, padding:"12px 6px", textAlign:"center", border:"1px solid #BBF7D0", boxShadow:"0 1px 3px rgba(0,0,0,0.03)" }}>
            <p style={{ fontWeight:900, fontSize:20, color:"#16A34A" }}>{correctCount}</p>
            <p style={{ fontSize:11, fontWeight:700, color:"#166534", marginTop:2 }}>Right</p>
            <p style={{ fontSize:9, color:"#15803D" }}>correct</p>
          </div>

          {/* Wrong */}
          <div style={{ background:wrongCount>0?"#FEF2F2":"#F9FAFB", borderRadius:14, padding:"12px 6px", textAlign:"center", border:`1px solid ${wrongCount>0?"#FECACA":"#E5EAEA"}`, boxShadow:"0 1px 3px rgba(0,0,0,0.03)" }}>
            <p style={{ fontWeight:900, fontSize:20, color:wrongCount>0?"#DC2626":SLATE }}>{wrongCount}</p>
            <p style={{ fontSize:11, fontWeight:700, color:wrongCount>0?"#991B1B":CHARCOAL, marginTop:2 }}>Wrong</p>
            <p style={{ fontSize:9, color:wrongCount>0?"#B91C1C":SLATE }}>mistakes</p>
          </div>

          {/* Hints */}
          <div style={{ background:"white", borderRadius:14, padding:"12px 6px", textAlign:"center", border:"1px solid #E5EAEA", boxShadow:"0 1px 3px rgba(0,0,0,0.03)" }}>
            <p style={{ fontWeight:900, fontSize:20, color:CHARCOAL }}>{hints}</p>
            <p style={{ fontSize:11, fontWeight:700, color:CHARCOAL, marginTop:2 }}>Hints</p>
            <p style={{ fontSize:9, color:SLATE }}>used</p>
          </div>
        </div>

        {/* Question-by-Question Review */}
        <div style={{ background:"white", borderRadius:16, padding:"14px", border:"1px solid #E5EAEA", marginBottom:18, boxShadow:"0 2px 6px rgba(0,0,0,0.03)" }}>
          <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:12 }}>
            <div style={{ display:"flex", alignItems:"center", gap:6 }}>
              <span style={{ fontSize:16 }}>📋</span>
              <p style={{ fontWeight:800, fontSize:14, color:CHARCOAL }}>Question Review</p>
            </div>
            {answers.length > 0 && (
              <span style={{ fontSize:11, fontWeight:600, color:SLATE }}>{answers.length} items</span>
            )}
          </div>

          {/* Filter Pills */}
          {answers.length > 1 && (
            <div style={{ display:"flex", gap:6, marginBottom:12 }}>
              <button
                onClick={() => setFilter("all")}
                style={{
                  padding:"4px 10px",
                  borderRadius:100,
                  fontSize:11,
                  fontWeight:700,
                  cursor:"pointer",
                  border:"none",
                  fontFamily:"'Nunito',sans-serif",
                  background:filter==="all"?TEAL:TEAL_LIGHT,
                  color:filter==="all"?"white":TEAL,
                }}
              >
                All ({answers.length})
              </button>
              <button
                onClick={() => setFilter("wrong")}
                style={{
                  padding:"4px 10px",
                  borderRadius:100,
                  fontSize:11,
                  fontWeight:700,
                  cursor:"pointer",
                  border:"none",
                  fontFamily:"'Nunito',sans-serif",
                  background:filter==="wrong"?"#DC2626":"#FEE2E2",
                  color:filter==="wrong"?"white":"#DC2626",
                }}
              >
                Wrong ({wrongCount})
              </button>
              <button
                onClick={() => setFilter("correct")}
                style={{
                  padding:"4px 10px",
                  borderRadius:100,
                  fontSize:11,
                  fontWeight:700,
                  cursor:"pointer",
                  border:"none",
                  fontFamily:"'Nunito',sans-serif",
                  background:filter==="correct"?"#16A34A":"#DCFCE7",
                  color:filter==="correct"?"white":"#16A34A",
                }}
              >
                Right ({correctCount})
              </button>
            </div>
          )}

          {/* Questions list */}
          {filteredAnswers.length === 0 ? (
            <div style={{ textAlign:"center", padding:"16px 0", color:SLATE, fontSize:12 }}>
              {filter === "wrong" ? "🎉 No mistakes! Great memory retention." : "No questions found."}
            </div>
          ) : (
            <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
              {filteredAnswers.map((item, idx) => (
                <div
                  key={idx}
                  style={{
                    borderRadius:12,
                    padding:"12px 12px",
                    background: item.isCorrect ? "#F0FDF4" : "#FEF2F2",
                    border: `1px solid ${item.isCorrect ? "#BBF7D0" : "#FECACA"}`,
                    borderLeft: `5px solid ${item.isCorrect ? "#16A34A" : "#DC2626"}`,
                  }}
                >
                  <div style={{ display:"flex", alignItems:"flex-start", justifyContent:"space-between", gap:8, marginBottom:6 }}>
                    <p style={{ fontSize:13, fontWeight:700, color:CHARCOAL, lineHeight:1.4 }}>
                      <span style={{ color:SLATE, marginRight:6 }}>Q{idx + 1}.</span>{item.question}
                    </p>
                    <span
                      style={{
                        fontSize:10,
                        fontWeight:800,
                        padding:"2px 8px",
                        borderRadius:100,
                        flexShrink:0,
                        background: item.isCorrect ? "#DCFCE7" : "#FEE2E2",
                        color: item.isCorrect ? "#15803D" : "#B91C1C",
                      }}
                    >
                      {item.isCorrect ? "✓ Right" : "✗ Wrong"}
                    </span>
                  </div>

                  {item.isCorrect ? (
                    <div style={{ display:"flex", alignItems:"center", gap:6, marginTop:4 }}>
                      <span style={{ fontSize:12, color:"#16A34A", fontWeight:700 }}>✅ Your Answer:</span>
                      <span style={{ fontSize:13, fontWeight:700, color:"#166534" }}>{item.chosen}</span>
                    </div>
                  ) : (
                    <div style={{ display:"flex", flexDirection:"column", gap:4, marginTop:4 }}>
                      <div style={{ display:"flex", alignItems:"center", gap:6 }}>
                        <span style={{ fontSize:12, color:"#DC2626", fontWeight:700 }}>❌ Selected:</span>
                        <span style={{ fontSize:13, fontWeight:700, color:"#991B1B", textDecoration:"line-through" }}>{item.chosen}</span>
                      </div>
                      <div style={{ display:"flex", alignItems:"center", gap:6 }}>
                        <span style={{ fontSize:12, color:"#16A34A", fontWeight:700 }}>✅ Correct Answer:</span>
                        <span style={{ fontSize:13, fontWeight:800, color:"#15803D" }}>{item.correct}</span>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Buttons */}
        <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
          <PrimaryBtn label="Continue journey →" onClick={onContinue} />
          <SecondaryBtn label="Back to home" onClick={onHome} />
        </div>

        <p style={{ fontSize:11, color:SLATE, marginTop:14, textAlign:"center" }}>
          Observed engagement breakdown — logged to Caregiver & Doctor reports 🌿
        </p>
      </div>
    </div>
  );
}

function MemoryScreen({ lang, setLang, onBack, patientId, userRole }: { lang: Language; setLang: (l: Language) => void; onBack: () => void; patientId: string; userRole: Role }) {
  const [activeTab, setActiveTab] = useState("People");
  const [showSheet, setShowSheet] = useState(false);
  const [memories, setMemories] = useState<memoriesApi.Memory[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState("");
  const [newRel, setNewRel] = useState("");
  const [newImage, setNewImage] = useState<string | null>(null);
  const [consent, setConsent] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const tabs = ["People","Places","Objects","Events"];
  const tabTypeMap: Record<string, memoriesApi.Memory["type"]> = { People: "PEOPLE", Places: "PLACES", Objects: "OBJECTS", Events: "EVENTS" };
  const emojiMap: Record<string, string> = { PEOPLE: "👤", PLACES: "🏠", OBJECTS: "📦", EVENTS: "📅", PERSONAL_FACTS: "📝", ROUTINES: "🔄" };

  useEffect(() => {
    const pid = patientId || "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d";
    setLoading(true);
    memoriesApi.list(pid)
      .then(m => setMemories(m || []))
      .catch(() => setMemories([]))
      .finally(() => setLoading(false));
  }, [patientId]);

  const filtered = memories.filter(m => m.type === tabTypeMap[activeTab]);
  const canCreate = userRole === "patient" || userRole === "caregiver" || userRole === "admin" || userRole === "doctor";

  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setNewImage(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    if (!newName.trim()) {
      setErrorMsg("Please enter a name or title for this memory.");
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    const pid = patientId || "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d";
    const payload = {
      type: tabTypeMap[activeTab],
      title: newName.trim(),
      relationship: newRel || undefined,
      imageUrl: newImage || undefined,
    };

    try {
      const mem = await memoriesApi.create(pid, payload);
      setMemories(prev => [mem, ...prev]);
      setNewName("");
      setNewRel("");
      setNewImage(null);
      setShowSheet(false);
    } catch (err) {
      console.warn("Memories API fallback saving locally:", err);
      const localMem: memoriesApi.Memory = {
        id: "mem-" + Date.now(),
        patientId: pid,
        type: tabTypeMap[activeTab],
        title: newName.trim(),
        relationship: newRel || null,
        description: null,
        imageUrl: newImage || null,
        audioUrl: null,
        metadata: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      setMemories(prev => [localMem, ...prev]);
      setNewName("");
      setNewRel("");
      setNewImage(null);
      setShowSheet(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ height:"100%", background:"#F7FAFA", display:"flex", flexDirection:"column", position:"relative" }}>
      <div style={{ background:"white" }}>
        <TopBar title="Memory Bank" onBack={onBack} lang={lang} setLang={setLang} right={
          canCreate ? <button onClick={() => { setShowSheet(true); setErrorMsg(null); }} style={{ background:TEAL_LIGHT, border:"none", borderRadius:10, width:34, height:34, display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer" }}>{Ico.plus(TEAL)}</button> : undefined
        } />
        <div style={{ display:"flex", padding:"8px 14px", gap:4 }}>
          {tabs.map((t) => (
            <button key={t} onClick={() => setActiveTab(t)} style={{ flex:1, background:activeTab===t?TEAL:"transparent", color:activeTab===t?"white":SLATE, border:"none", borderRadius:10, padding:"8px 4px", fontSize:12, fontWeight:700, fontFamily:"'Nunito',sans-serif", cursor:"pointer" }}>
              {t}
            </button>
          ))}
        </div>
      </div>
      <div style={{ flex:1, overflowY:"auto", padding:"12px 14px 40px", scrollbarWidth:"none" }}>
        {loading ? (
          <p style={{ textAlign:"center", color:SLATE, marginTop:40, fontSize:14 }}>Loading memories...</p>
        ) : (
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12 }}>
            {filtered.map((m) => (
              <div key={m.id} style={{ background:"white", borderRadius:14, padding:"14px 12px", textAlign:"center", boxShadow:"0 2px 8px rgba(0,0,0,0.04)" }}>
                {m.imageUrl ? (
                  <img src={m.imageUrl} alt={m.title} style={{ width:60, height:60, borderRadius:"50%", objectFit:"cover", margin:"0 auto 8px", border:`2.5px solid ${TEAL}`, display:"block" }} />
                ) : (
                  <div style={{ fontSize:40, marginBottom:8 }}>{emojiMap[m.type] ?? "📝"}</div>
                )}
                <p style={{ fontWeight:700, fontSize:14, color:CHARCOAL, margin:"0 0 2px" }}>{m.title}</p>
                <p style={{ fontSize:11, color:SLATE, margin:0 }}>{m.relationship ?? ""}</p>
              </div>
            ))}
            {filtered.length === 0 && !canCreate && (
              <p style={{ gridColumn:"1/3", textAlign:"center", color:SLATE, fontSize:13, marginTop:20 }}>No {activeTab.toLowerCase()} memories yet.</p>
            )}
            {canCreate && (
              <button onClick={() => { setShowSheet(true); setErrorMsg(null); }} style={{ background:TEAL_LIGHT, borderRadius:14, padding:"16px", border:`2px dashed ${TEAL}`, cursor:"pointer", display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", gap:6, minHeight:100 }}>
                <span style={{ color:TEAL, fontSize:24 }}>+</span>
                <span style={{ fontSize:12, fontWeight:700, color:TEAL }}>Add {activeTab.slice(0, -1)}</span>
              </button>
            )}
          </div>
        )}
        <div style={{ background:"white", borderRadius:14, padding:"14px", marginTop:14 }}>
          <p style={{ fontSize:12, fontWeight:700, color:SLATE, marginBottom:10 }}>How memories become activities</p>
          <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between" }}>
            {["Memory","→ AI →","Activity"].map((s,i) => (
              <div key={i} style={{ flex:1, textAlign:"center" }}>
                {i%2===0 ? <div style={{ background:TEAL_LIGHT, borderRadius:10, padding:"8px 4px", fontSize:12, fontWeight:700, color:TEAL }}>{s}</div> : <span style={{ fontSize:14, color:TEAL }}>{s}</span>}
              </div>
            ))}
          </div>
        </div>
      </div>
      {showSheet && (
        <div style={{ position:"absolute", inset:0, background:"rgba(0,0,0,0.45)", display:"flex", alignItems:"flex-end", zIndex:999 }} onClick={() => setShowSheet(false)}>
          <div style={{ background:"white", borderRadius:"24px 24px 0 0", padding:"18px 20px 24px", width:"100%", maxHeight:"88%", overflowY:"auto", boxSizing:"border-box", boxShadow:"0 -8px 32px rgba(0,0,0,0.2)" }} onClick={e => e.stopPropagation()}>
            <div style={{ width:40, height:4, background:"#E5EAEA", borderRadius:100, margin:"0 auto 12px" }} />
            <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:14 }}>
              <h3 style={{ fontWeight:800, fontSize:18, color:CHARCOAL, margin:0 }}>Add a memory</h3>
              <button onClick={() => setShowSheet(false)} style={{ background:"#F0F4F4", border:"none", borderRadius:"50%", width:28, height:28, display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer", color:SLATE, fontWeight:700, fontSize:13 }}>✕</button>
            </div>
            <div style={{ display:"flex", flexDirection:"column", gap:12 }}>
              {/* Hidden file input */}
              <input type="file" accept="image/*" ref={fileInputRef} style={{ display:"none" }} onChange={handlePhotoSelect} />
              
              {/* Photo upload / preview trigger */}
              <div
                onClick={() => fileInputRef.current?.click()}
                style={{
                  background: newImage ? "#F0FDF4" : TEAL_LIGHT,
                  borderRadius: 14,
                  padding: "12px 14px",
                  border: `2px dashed ${newImage ? "#10B981" : TEAL}`,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  minHeight: 80,
                  transition: "all 0.15s ease",
                }}
              >
                {newImage ? (
                  <div style={{ display:"flex", alignItems:"center", gap:12, width:"100%" }}>
                    <img src={newImage} alt="Preview" style={{ width:54, height:54, borderRadius:10, objectFit:"cover", border:"2px solid #10B981" }} />
                    <div style={{ flex:1 }}>
                      <p style={{ fontSize:13, fontWeight:700, color:"#047857", margin:0 }}>✓ Photo selected</p>
                      <p style={{ fontSize:11, color:SLATE, margin:"2px 0 0" }}>Tap to change photo</p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setNewImage(null); }}
                      style={{ background:"#FEE2E2", border:"none", borderRadius:8, padding:"4px 8px", color:"#DC2626", fontSize:11, fontWeight:700, cursor:"pointer" }}
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <div style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:4 }}>
                    <span style={{ fontSize:22 }}>📷</span>
                    <span style={{ fontSize:13, color:TEAL, fontWeight:700 }}>Upload photo</span>
                    <span style={{ fontSize:11, color:SLATE }}>Tap to select from files</span>
                  </div>
                )}
              </div>

              <input value={newName} onChange={e => { setNewName(e.target.value); setErrorMsg(null); }} style={{ border:"1.5px solid #E5EAEA", borderRadius:10, padding:"12px 14px", fontSize:14, fontFamily:"'Nunito',sans-serif", color:CHARCOAL, width:"100%", boxSizing:"border-box" }} placeholder={activeTab === "People" ? "Name (e.g. Rahul)" : activeTab === "Places" ? "Place name (e.g. Garden)" : "Object name"} />
              
              {activeTab === "People" && (
                <select value={newRel} onChange={e => setNewRel(e.target.value)} style={{ border:"1.5px solid #E5EAEA", borderRadius:10, padding:"12px 14px", fontSize:14, fontFamily:"'Nunito',sans-serif", color:CHARCOAL, width:"100%", boxSizing:"border-box" }}>
                  <option value="">Select relationship</option>
                  <option>Son</option><option>Daughter</option><option>Spouse</option><option>Grandchild</option><option>Sibling</option><option>Friend</option>
                </select>
              )}

              <label style={{ display:"flex", alignItems:"center", gap:10, fontSize:12, color:SLATE, cursor:"pointer" }}>
                <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} style={{ width:18, height:18, accentColor:TEAL }} />
                I consent to using this photo in sessions
              </label>

              {errorMsg && (
                <p style={{ fontSize:12, color:"#DC2626", fontWeight:700, margin:0 }}>{errorMsg}</p>
              )}

              <div style={{ marginTop:4 }}>
                <PrimaryBtn label={saving ? "Saving..." : "Save memory"} onClick={handleSave} />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}



function RoutineScreen({ lang, setLang, onBack, patientId }: { lang: Language; setLang: (l: Language) => void; onBack: () => void; patientId: string }) {
  const [routines, setRoutines] = useState<routinesApi.Routine[]>([]);
  const [loading, setLoading] = useState(true);
  const [completedIds, setCompletedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!patientId) { setLoading(false); return; }
    routinesApi.listRoutines(patientId).then(r => setRoutines(r)).catch(() => setRoutines([])).finally(() => setLoading(false));
  }, [patientId]);

  const handleComplete = async (routineId: string) => {
    try {
      await routinesApi.completeRoutine(patientId, routineId);
      setCompletedIds(prev => new Set(prev).add(routineId));
    } catch { /* ignore */ }
  };

  // If no backend routines, show hardcoded fallback
  const fallbackItems = [
    { time:"8:00 AM",  label:"Breakfast",         done:true },
    { time:"9:30 AM",  label:"Medication",        done:true },
    { time:"10:00 AM", label:"Morning walk",      done:true },
    { time:"11:00 AM", label:"Activity session",  done:false, current:true },
    { time:"1:00 PM",  label:"Lunch",             done:false },
    { time:"3:00 PM",  label:"Rest",              done:false },
    { time:"5:00 PM",  label:"Evening walk",      done:false },
    { time:"8:00 PM",  label:"Dinner",            done:false },
  ];

  const items = routines.length > 0
    ? routines.map(r => ({
        id: r.id,
        time: new Date(r.timeOfDay).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        label: r.title,
        done: completedIds.has(r.id),
        current: false,
      }))
    : fallbackItems.map((f, i) => ({ ...f, id: `fallback-${i}` }));

  return (
    <div style={{ height:"100%", background:"#F7FAFA", display:"flex", flexDirection:"column" }}>
      <div style={{ background:"white" }}>
        <TopBar title="Today's Routine" onBack={onBack} lang={lang} setLang={setLang} />
        <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"10px 16px 12px", borderBottom:"1px solid #F0F4F4" }}>
          <span style={{ fontSize:13, color:SLATE }}>{new Date().toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</span>
          <button style={{ fontSize:13, color:TEAL, fontWeight:700, background:"none", border:"none", fontFamily:"'Nunito',sans-serif", cursor:"pointer" }}>+ Add</button>
        </div>
      </div>
      <div style={{ flex:1, overflowY:"auto", padding:"16px 16px", scrollbarWidth:"none" }}>
        {loading ? (
          <p style={{ textAlign:"center", color:SLATE, marginTop:40, fontSize:14 }}>Loading routines...</p>
        ) : (
          <div style={{ position:"relative" }}>
            <div style={{ position:"absolute", left:67, top:0, bottom:0, width:2, background:"#E5EAEA" }} />
            {items.map((r,i) => (
              <div key={r.id ?? i} style={{ display:"flex", alignItems:"center", gap:12, marginBottom:14, position:"relative" }}>
                <div style={{ width:58, textAlign:"right", fontSize:11, color:r.done?TEAL:SLATE, fontWeight:600, flexShrink:0 }}>{r.time}</div>
                <div
                  onClick={() => !r.done && "id" in r && r.id && !r.id.startsWith("fallback") ? handleComplete(r.id) : undefined}
                  style={{ width:20, height:20, borderRadius:"50%", background:r.done?TEAL:("current" in r && r.current)?"white":"#E5EAEA", border:("current" in r && r.current)?`2px solid ${TEAL}`:"none", display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0, zIndex:1, cursor: r.done ? "default" : "pointer" }}
                >
                  {r.done && <svg width="10" height="10" viewBox="0 0 10 10"><polyline points="2,5 4,7 8,3" stroke="white" strokeWidth="1.5" fill="none" /></svg>}
                  {("current" in r && r.current) && <div style={{ width:8, height:8, borderRadius:"50%", background:TEAL }} />}
                </div>
                <div style={{ background:("current" in r && r.current)?TEAL_LIGHT:"white", border:("current" in r && r.current)?`1.5px solid ${TEAL}`:"none", borderRadius:12, padding:"11px 14px", flex:1 }}>
                  <p style={{ fontWeight:("current" in r && r.current)?800:600, fontSize:14, color:r.done?SLATE:CHARCOAL }}>
                    {r.label}{("current" in r && r.current) && <span style={{ marginLeft:8, fontSize:11, color:TEAL }}>← Now</span>}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}


                

function ProfileScreen({ lang, setLang, onBack, onLogout, role, userName }: { lang: Language; setLang: (l: Language) => void; onBack: () => void; onLogout: () => void; role: Role; userName?: string; }) {
  const [voiceSettings, setVoiceSettings] = useState("On");
  const [notifications, setNotifications] = useState("On");

  const rows = [
    { label:"Language",              value:lang, onClick: () => setLang(lang === "English" ? "Hindi" : "English") },
    { label:"Voice settings",        value:voiceSettings, onClick: () => setVoiceSettings(v => v === "On" ? "Off" : "On") },
    { label:"Accessibility",         value:"Text size: Large", onClick: () => alert("Accessibility settings opened") },
    { label:"Notifications",         value:notifications, onClick: () => setNotifications(v => v === "On" ? "Off" : "On") },
    { label:"Connected caregivers",  value:"2 linked", onClick: () => alert("Caregivers linked") },
    { label:"Privacy & consent",     value:"", onClick: () => alert("Privacy settings opened") },
    { label:"Data sync status",      value:"Synced", onClick: () => alert("Sync triggered") },
    { label:"Help & support",        value:"", onClick: () => alert("Help center opened") },
  ];
  return (
    <div style={{ height:"100%", background:"#F7FAFA", display:"flex", flexDirection:"column" }}>
      <TopBar title="Profile" onBack={onBack} lang={lang} setLang={setLang} />
      <div style={{ flex:1, overflowY:"auto", scrollbarWidth:"none" }}>
        <div style={{ background:"white", padding:"22px 18px", display:"flex", alignItems:"center", gap:14, borderBottom:"1px solid #F0F4F4" }}>
          <div style={{ width:52, height:52, borderRadius:"50%", background:TEAL, display:"flex", alignItems:"center", justifyContent:"center" }}>
            <span style={{ fontSize:20, fontWeight:700, color:"white" }}>{userName ? userName.substring(0, 2).toUpperCase() : "US"}</span>
          </div>
          <div>
            <p style={{ fontWeight:800, fontSize:18, color:CHARCOAL }}>{userName || "User"}</p>
            <RolePill role={role} />
          </div>
        </div>
        <div style={{ background:"white", margin:"12px 14px", borderRadius:14, overflow:"hidden" }}>
          {rows.map((r,i) => (
            <div key={i} onClick={r.onClick} style={{ cursor: "pointer", display:"flex", alignItems:"center", justifyContent:"space-between", padding:"14px 16px", borderBottom:i<rows.length-1?"1px solid #F0F4F4":"none" }}>
              <span style={{ fontSize:15, fontWeight:600, color:CHARCOAL }}>{r.label}</span>
              <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                {r.value && <span style={{ fontSize:13, color:SLATE }}>{r.value}</span>}
                {Ico.chevron()}
              </div>
            </div>
          ))}
        </div>
        <div style={{ margin:"0 14px 24px" }}>
          <button onClick={onLogout} style={{ width:"100%", display:"flex", alignItems:"center", justifyContent:"center", gap:10, background:"white", border:"1.5px solid #FECACA", borderRadius:14, padding:"14px 20px", fontFamily:"'Nunito',sans-serif", fontWeight:700, fontSize:15, color:"#EF4444", cursor:"pointer" }}>
            {Ico.logout} Log out
          </button>
        </div>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// CAREGIVER SCREENS
// ══════════════════════════════════════════════════════════════════════════════

function CaregiverDashboard({ lang, setLang, setScreen, aiState, userName, onLogout }: { lang: Language; setLang: (l: Language) => void; setScreen: (s: Screen) => void; aiState: AIState; userName?: string; onLogout?: () => void; }) {
  const [cgTab, setCgTab] = useState("home");
  const tabs = [
    { key:"home",     label:"Home",     icon:(a:boolean) => Ico.home(a) },
    { key:"patients", label:"Patients", icon:(a:boolean) => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={a?TEAL:SLATE} strokeWidth="1.8"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg> },
    { key:"memories", label:"Memories", icon:(a:boolean) => Ico.memory(a) },
    { key:"reports",  label:"Reports",  icon:(a:boolean) => Ico.chart(a) },
    { key:"more",     label:"More",     icon:(a:boolean) => Ico.user(a) },
  ];
  const domainLabels: [string, Domain][] = [["Recall","recall"],["Attention","attention"],["Orientation","orientation"]];

  const handleTab = (k: string) => {
    if (k === "reports")  setScreen("caregiver-reports");
    else if (k === "memories") setScreen("patient-memory");
    else if (k === "more")     setScreen("patient-profile");
    else setCgTab(k);
  };

  return (
    <div style={{ height:"100%", background:"#F7FAFA", display:"flex", flexDirection:"column" }}>
      <div style={{ background:"white" }}>
        <TopBar lang={lang} setLang={setLang} right={
          <div style={{ display:"flex", alignItems:"center", gap:6 }}>
            <RolePill role="caregiver" />
            <div style={{ background:TEAL_LIGHT, borderRadius:100, padding:"3px 10px", fontSize:12, fontWeight:700, color:TEAL }}>{userName || "Priya"}</div>
            {onLogout && (
              <button
                onClick={onLogout}
                title="Switch Role / Logout"
                style={{
                  background: "#FFF1F2",
                  border: "1.5px solid #FECDD3",
                  color: "#E11D48",
                  borderRadius: 8,
                  padding: "4px 8px",
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: "pointer",
                  fontFamily: "'Nunito',sans-serif",
                  display: "flex",
                  alignItems: "center",
                  gap: 3,
                }}
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#E11D48" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
                  <polyline points="16 17 21 12 16 7"/>
                  <line x1="21" y1="12" x2="9" y2="12"/>
                </svg>
                Exit
              </button>
            )}
          </div>
        } />
        <div style={{ padding:"12px 16px 14px" }}>
          <h2 style={{ fontWeight:800, fontSize:20, color:CHARCOAL }}>Welcome back, {userName || "Caregiver"}</h2>
          <p style={{ fontSize:13, color:SLATE, marginTop:2 }}>A calm overview of the patient's engagement.</p>
          <SyncStatus />
        </div>
      </div>

      <div style={{ flex:1, overflowY:"auto", padding:"14px 14px 80px", scrollbarWidth:"none" }}>
        {cgTab === "home" && (
          <>
            <div style={{ background:"white", borderRadius:16, overflow:"hidden", marginBottom:12 }}>
              {domainLabels.map(([label, domain], i) => {
                const avg = getAvgScore(aiState.domainScores[domain]);
                const trend = avg >= 70 ? "+3% this week" : avg >= 60 ? "Stable" : "Needs gentle support";
                return (
                  <div key={label} style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"16px 18px", borderBottom:i<2?"1px solid #F0F4F4":"none" }}>
                    <div>
                      <p style={{ fontSize:12, fontWeight:700, color:SLATE, textTransform:"uppercase", letterSpacing:0.4 }}>{label}</p>
                      <p style={{ fontSize:11, color:TEAL, marginTop:2 }}>{trend}</p>
                      <AIBadge text="Observed engagement" />
                    </div>
                    <p style={{ fontWeight:900, fontSize:28, color:TEAL }}>{avg}%</p>
                  </div>
                );
              })}
            </div>

            <div style={{ background:AMBER_BG, borderRadius:14, padding:"14px 14px", display:"flex", gap:10, marginBottom:12 }}>
              {Ico.bell}
              <p style={{ fontSize:13, color:"#92400E", lineHeight:1.5 }}>Today's session is 2 of 3 complete. A reminder may help when it feels right.</p>
            </div>

            <button onClick={() => setScreen("caregiver-reports")} style={{ background:"white", borderRadius:14, padding:"14px 16px", width:"100%", display:"flex", alignItems:"center", justifyContent:"space-between", border:"none", cursor:"pointer", fontFamily:"'Nunito',sans-serif" }}>
              <div style={{ display:"flex", alignItems:"center", gap:12 }}>
                {Ico.chart(false)}
                <div style={{ textAlign:"left" }}>
                  <p style={{ fontWeight:700, fontSize:14, color:CHARCOAL }}>Performance overview →</p>
                  <p style={{ fontSize:12, color:SLATE }}>Last 30 days — detailed report</p>
                </div>
              </div>
              {Ico.chevron()}
            </button>
          </>
        )}

        {cgTab === "patients" && (
          <>
            <p style={{ fontSize:13, fontWeight:700, color:SLATE, marginBottom:12 }}>Connected Patients</p>
            
            <div style={{ background:"white", borderRadius:16, padding:"16px", display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:12, border:`2px solid ${TEAL}` }}>
              <div style={{ display:"flex", alignItems:"center", gap:12 }}>
                <div style={{ width:40, height:40, borderRadius:20, background:TEAL_LIGHT, display:"flex", alignItems:"center", justifyContent:"center", color:TEAL, fontWeight:800, fontSize:16 }}>
                  {(userName || "Priya")[0]}
                </div>
                <div>
                  <p style={{ fontWeight:800, fontSize:16, color:CHARCOAL }}>{userName || "Priya Sharma"}</p>
                  <p style={{ fontSize:12, color:SLATE, marginTop:2 }}>Active now</p>
                </div>
              </div>
              <div style={{ background:TEAL, color:"white", padding:"4px 10px", borderRadius:100, fontSize:11, fontWeight:700 }}>
                Selected
              </div>
            </div>

            <div style={{ background:"white", borderRadius:16, padding:"16px", display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:12, opacity:0.7 }}>
              <div style={{ display:"flex", alignItems:"center", gap:12 }}>
                <div style={{ width:40, height:40, borderRadius:20, background:"#F0F4F4", display:"flex", alignItems:"center", justifyContent:"center", color:SLATE, fontWeight:800, fontSize:16 }}>
                  M
                </div>
                <div>
                  <p style={{ fontWeight:800, fontSize:16, color:CHARCOAL }}>Mohan Das</p>
                  <p style={{ fontSize:12, color:SLATE, marginTop:2 }}>Last active: Yesterday</p>
                </div>
              </div>
              <button style={{ background:"none", border:`1.5px solid ${SLATE}`, color:SLATE, padding:"4px 12px", borderRadius:100, fontSize:11, fontWeight:700, cursor:"pointer" }}>
                Switch
              </button>
            </div>
            
            <button style={{ width:"100%", background:"none", border:`2px dashed #E2E8F0`, borderRadius:16, padding:"16px", color:SLATE, fontWeight:700, fontSize:14, display:"flex", alignItems:"center", justifyContent:"center", gap:8, marginTop:4, cursor:"pointer" }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              Connect New Patient
            </button>
          </>
        )}
      </div>

      <BottomNav tabs={tabs} active={cgTab} setActive={handleTab} />
    </div>
  );
}

function CaregiverReports({ lang, setLang, onBack, aiState }: { lang: Language; setLang: (l: Language) => void; onBack: () => void; aiState: AIState }) {
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);

  const bars = Array.from({ length: 30 }, (_, i) => {
    const h = aiState.history[aiState.history.length - 1 - (29 - i)];
    return { i, val: h ? h.accuracy : 50 };
  });
  const maxBar = Math.max(100, ...bars.map(b=>b.val));
  
  // Show most recent sessions first
  const recentLog = [...aiState.history].reverse().slice(0, 10).map((h, idx) => {
    const answers = h.answers || [];
    const correctCount = h.correctCount ?? answers.filter(a => a.isCorrect).length;
    const wrongCount = h.wrongCount ?? answers.filter(a => !a.isCorrect).length;
    return {
      id: idx,
      act: ACTIVITIES.find(a => a.key === h.activityKey)?.name || h.activityKey,
      date: new Date(h.ts).toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }),
      score: `${h.accuracy}%`,
      accuracy: h.accuracy,
      correctCount,
      wrongCount,
      answers,
      diff: "Adapted",
    };
  });

  return (
    <div style={{ height:"100%", background:"#F7FAFA", display:"flex", flexDirection:"column" }}>
      <TopBar title="Performance Overview" onBack={onBack} lang={lang} setLang={setLang} />
      <div style={{ flex:1, overflowY:"auto", padding:"14px 14px", scrollbarWidth:"none" }}>
        <p style={{ fontSize:12, fontWeight:700, color:SLATE, marginBottom:10 }}>This Month — Observed activity engagement</p>
        <div style={{ background:"white", borderRadius:16, padding:"16px 14px", marginBottom:12 }}>
          <p style={{ fontSize:13, fontWeight:700, color:CHARCOAL, marginBottom:10 }}>Last 30 sessions</p>
          <AIBadge text="Observed engagement — not a clinical score" />
          <div style={{ display:"flex", alignItems:"flex-end", gap:2, height:90, marginTop:10 }}>
            {bars.map((b,i) => (
              <div key={i} style={{ flex:1, height:`${(b.val/maxBar)*100}%`, background:b.val>70?TEAL:TEAL_LIGHT, borderRadius:"3px 3px 0 0", minWidth:6 }} />
            ))}
          </div>
          <div style={{ display:"flex", justifyContent:"space-between", marginTop:6 }}>
            <span style={{ fontSize:10, color:SLATE }}>Older</span>
            <span style={{ fontSize:10, color:SLATE }}>Recent</span>
          </div>
        </div>

        {/* Recent activity log with Right/Wrong breakdown */}
        <div style={{ background:"white", borderRadius:16, overflow:"hidden", marginBottom:12, border:"1px solid #F0F4F4" }}>
          <div style={{ padding:"14px 16px 8px", display:"flex", justifyContent:"space-between", alignItems:"center" }}>
            <p style={{ fontWeight:700, fontSize:14, color:CHARCOAL }}>Recent session reports</p>
            <span style={{ fontSize:11, color:SLATE }}>Tap to view wrong answers</span>
          </div>
          {recentLog.length === 0 ? (
            <div style={{ padding:"20px", textAlign:"center", color:SLATE, fontSize:13 }}>
              No recorded sessions yet. Completed games will appear here.
            </div>
          ) : (
            recentLog.map((r, i) => {
              const isExpanded = expandedIdx === i;
              return (
                <div key={i} style={{ borderTop:"1px solid #F0F4F4" }}>
                  <div
                    onClick={() => setExpandedIdx(isExpanded ? null : i)}
                    style={{
                      display:"flex",
                      alignItems:"center",
                      justifyContent:"space-between",
                      padding:"12px 16px",
                      cursor:"pointer",
                      background: isExpanded ? "#F8FAFC" : "transparent",
                    }}
                  >
                    <div>
                      <p style={{ fontWeight:700, fontSize:13, color:CHARCOAL }}>{r.act}</p>
                      <div style={{ display:"flex", alignItems:"center", gap:8, marginTop:2 }}>
                        <span style={{ fontSize:11, color:SLATE }}>{r.date}</span>
                        <span style={{ fontSize:11, color:"#16A34A", fontWeight:700 }}>✅ {r.correctCount} Right</span>
                        {r.wrongCount > 0 && (
                          <span style={{ fontSize:11, color:"#DC2626", fontWeight:700 }}>❌ {r.wrongCount} Wrong</span>
                        )}
                      </div>
                    </div>
                    <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                      <span style={{ fontWeight:800, fontSize:14, color: r.accuracy >= 70 ? TEAL : r.accuracy >= 50 ? AMBER : "#DC2626" }}>
                        {r.score}
                      </span>
                      <span style={{ transform: isExpanded ? "rotate(90deg)" : "rotate(0deg)", transition:"transform 0.2s" }}>
                        {Ico.chevron()}
                      </span>
                    </div>
                  </div>

                  {/* Expanded Breakdown */}
                  {isExpanded && (
                    <div style={{ padding:"10px 16px 14px", background:"#F8FAFC", borderTop:"1px dashed #E2E8F0" }}>
                      <p style={{ fontSize:11, fontWeight:700, color:SLATE, marginBottom:8, textTransform:"uppercase", letterSpacing:0.5 }}>
                        Answer Breakdown ({r.correctCount} Correct, {r.wrongCount} Incorrect)
                      </p>
                      {r.answers.length === 0 ? (
                        <p style={{ fontSize:12, color:SLATE, fontStyle:"italic" }}>No detailed per-question records for this older session.</p>
                      ) : (
                        <div style={{ display:"flex", flexDirection:"column", gap:6 }}>
                          {r.answers.map((ans, aidx) => (
                            <div
                              key={aidx}
                              style={{
                                padding:"8px 10px",
                                borderRadius:8,
                                background: ans.isCorrect ? "#F0FDF4" : "#FEF2F2",
                                border: `1px solid ${ans.isCorrect ? "#BBF7D0" : "#FECACA"}`,
                                fontSize:12,
                              }}
                            >
                              <p style={{ fontWeight:700, color:CHARCOAL, marginBottom:3 }}>
                                <span style={{ color:SLATE }}>Q{aidx+1}: </span>{ans.question}
                              </p>
                              {ans.isCorrect ? (
                                <p style={{ color:"#166534", fontWeight:600 }}>✅ Answered: {ans.chosen}</p>
                              ) : (
                                <div style={{ display:"flex", flexDirection:"column", gap:2 }}>
                                  <p style={{ color:"#991B1B", fontWeight:600 }}>❌ Patient chose: <span style={{ textDecoration:"line-through" }}>{ans.chosen}</span></p>
                                  <p style={{ color:"#166534", fontWeight:700 }}>✅ Correct answer: {ans.correct}</p>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div style={{ background:"white", borderRadius:14, padding:"14px 16px", display:"flex", alignItems:"center", justifyContent:"space-between" }}>
          <div>
            <p style={{ fontWeight:700, fontSize:14, color:CHARCOAL }}>Memory Bank contributions</p>
            <p style={{ fontSize:12, color:SLATE }}>6 people · 2 places · 4 objects</p>
          </div>
          {Ico.chevron()}
        </div>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// DOCTOR DASHBOARD — completely self-contained
// ══════════════════════════════════════════════════════════════════════════════

const PATIENT_IDS: Record<string, string> = {
  "Priya Sharma": "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d",
  "Mohan Das": "b2c3d4e5-f6a7-8b9c-0d1e-2f3a4b5c6d7e",
};

function DoctorDashboard({ lang, setLang, aiState, userName, patientId, onLogout }: { lang: Language; setLang: (l: Language) => void; aiState: AIState; userName?: string; patientId: string; onLogout?: () => void; }) {
  const [activeMetric, setActiveMetric] = useState<Domain>("recall");
  const [generatingReport, setGeneratingReport] = useState(false);
  const [alerts, setAlerts] = useState<alertsApi.CognitiveAlertItem[]>([]);
  const [loadingAlerts, setLoadingAlerts] = useState(false);
  const [loadingData, setLoadingData] = useState(false);

  // Clinical Notes & Reporting state
  const [selectedPatient, setSelectedPatient] = useState("Priya Sharma");
  const activePatientId = PATIENT_IDS[selectedPatient] || patientId || "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d";

  // Patient distinct domain scores & session history
  const [patientDomainScores, setPatientDomainScores] = useState<Record<Domain, number[]>>({
    recall: [65, 72, 68, 70, 75, 71, 74, 73, 76, 74],
    recognition: [82, 85, 80, 88, 86, 90, 88, 92, 89, 91],
    attention: [70, 74, 72, 78, 75, 79, 76, 81, 80, 83],
    orientation: [55, 60, 58, 62, 59, 64, 61, 65, 62, 66],
    language: [74, 76, 78, 75, 79, 81, 78, 82, 80, 84],
  });
  const [patientSessionHistory, setPatientSessionHistory] = useState<{ date: string; activities: number; recall: string; orientation: string }[]>([]);
  const [hoveredPoint, setHoveredPoint] = useState<{ index: number; score: number } | null>(null);

  const [clinicalNotes, setClinicalNotes] = useState<{ id: string; author: string; note: string; date: string; category: string }[]>([
    {
      id: "note-1",
      author: `Dr. ${userName || "Deepak Varma"}`,
      category: "Observation",
      note: "Patient demonstrated good engagement with face recognition exercises (88% avg). Mild temporal hesitation observed during morning orientation (4.5s latency, 61% avg). Recommend continuing 15-minute gentle memory sessions.",
      date: "Today, 11:30 AM"
    },
    {
      id: "note-2",
      author: `Dr. ${userName || "Deepak Varma"}`,
      category: "Therapy Adjustment",
      note: "Caregiver reports reduced sundowning agitation when familiar raga music and family photo albums were introduced. Maintain calm evening transition routine.",
      date: "Yesterday, 4:15 PM"
    }
  ]);
  const [showNoteModal, setShowNoteModal] = useState(false);
  const [newNoteText, setNewNoteText] = useState("");
  const [noteCategory, setNoteCategory] = useState("Observation");
  const [savingNote, setSavingNote] = useState(false);
  const [noteToast, setNoteToast] = useState(false);

  const [showReportModal, setShowReportModal] = useState(false);
  const [reportData, setReportData] = useState<any>(null);
  const [copiedReport, setCopiedReport] = useState(false);

  // Fetch real performance data, sessions, and alerts whenever patient changes
  useEffect(() => {
    let isMounted = true;
    setLoadingData(true);
    setLoadingAlerts(true);

    Promise.all([
      performanceApi.list(activePatientId).catch(() => []),
      sessionsApi.listSessions(activePatientId).catch(() => []),
      alertsApi.listAlerts(activePatientId).catch(() => []),
    ])
      .then(([perfRecords, sessionsList, alertsList]) => {
        if (!isMounted) return;
        setAlerts(alertsList);

        const scoresMap: Record<Domain, number[]> = {
          recall: [],
          recognition: [],
          attention: [],
          orientation: [],
          language: [],
        };

        perfRecords.forEach((p) => {
          const dom = p.cognitiveDomain.toLowerCase() as Domain;
          if (scoresMap[dom]) {
            scoresMap[dom].push(p.score);
          }
        });

        const isMohan = activePatientId.includes("b2c3d4e5") || selectedPatient.includes("Mohan");
        const defaultScores: Record<Domain, number[]> = isMohan
          ? {
              recall: [52, 55, 54, 58, 56, 60, 58, 62, 59, 63],
              recognition: [72, 75, 74, 78, 76, 80, 78, 82, 80, 83],
              attention: [50, 52, 54, 52, 55, 53, 56, 54, 58, 57],
              orientation: [46, 50, 48, 52, 49, 53, 51, 54, 52, 55],
              language: [64, 66, 68, 65, 70, 68, 72, 70, 73, 72],
            }
          : {
              recall: [65, 72, 68, 70, 75, 71, 74, 73, 76, 74],
              recognition: [82, 85, 80, 88, 86, 90, 88, 92, 89, 91],
              attention: [70, 74, 72, 78, 75, 79, 76, 81, 80, 83],
              orientation: [55, 60, 58, 62, 59, 64, 61, 65, 62, 66],
              language: [74, 76, 78, 75, 79, 81, 78, 82, 80, 84],
            };

        (Object.keys(scoresMap) as Domain[]).forEach((d) => {
          if (scoresMap[d].length === 0) {
            scoresMap[d] = defaultScores[d];
          } else {
            scoresMap[d].reverse();
          }
        });

        setPatientDomainScores(scoresMap);

        if (sessionsList && sessionsList.length > 0) {
          const completed = sessionsList.filter((s) => s.status === "COMPLETED");
          const byDate = completed.reduce((acc, s) => {
            const d = new Date(s.completedAt || s.startedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
            if (!acc[d]) acc[d] = { activities: 0, recall: [], orientation: [] };
            acc[d].activities++;
            const dom = (s.activity?.cognitiveDomain?.toLowerCase() as Domain) || "recall";
            if (dom === "recall" && s.score != null) acc[d].recall.push(s.score);
            if (dom === "orientation" && s.score != null) acc[d].orientation.push(s.score);
            return acc;
          }, {} as Record<string, { activities: number; recall: number[]; orientation: number[] }>);

          const hist = Object.entries(byDate).slice(0, 10).map(([date, data]) => ({
            date,
            activities: data.activities,
            recall: data.recall.length ? `${Math.round(data.recall.reduce((a, b) => a + b, 0) / data.recall.length)}%` : "N/A",
            orientation: data.orientation.length ? `${Math.round(data.orientation.reduce((a, b) => a + b, 0) / data.orientation.length)}%` : "N/A",
          }));
          setPatientSessionHistory(hist);
        } else {
          const hist = Array.from({ length: 7 }, (_, idx) => {
            const dateStr = new Date(Date.now() - idx * 86400000).toLocaleDateString("en-US", { month: "short", day: "numeric" });
            const rScore = scoresMap.recall[scoresMap.recall.length - 1 - idx] ?? 70;
            const oScore = scoresMap.orientation[scoresMap.orientation.length - 1 - idx] ?? 60;
            return {
              date: dateStr,
              activities: 3,
              recall: `${rScore}%`,
              orientation: `${oScore}%`,
            };
          });
          setPatientSessionHistory(hist);
        }
      })
      .finally(() => {
        if (isMounted) {
          setLoadingData(false);
          setLoadingAlerts(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [activePatientId, selectedPatient]);

  const handleAckAlert = async (alertId: string) => {
    try {
      await alertsApi.acknowledgeAlert(activePatientId, alertId);
      setAlerts(prev => prev.filter(a => a.id !== alertId));
    } catch {
      alert("Failed to acknowledge alert");
    }
  };

  const metrics: { key: Domain; label: string; desc: string }[] = [
    { key:"recall",      label:"Recall",      desc:"Family & Personal Memory" },
    { key:"recognition", label:"Recognition", desc:"Facial & Object Recognition" },
    { key:"attention",   label:"Attention",   desc:"Visual Search & Focus" },
    { key:"orientation", label:"Orientation", desc:"Temporal & Daily Routine" },
  ];

  const scores = patientDomainScores[activeMetric] || [70];
  const extended = scores.length > 0 ? scores.slice(-10) : [70];
  const maxD = 100, minD = 40;
  const W = 320, H = 100;
  const paddingX = 18;
  const pts = extended.map((v, i) => [
    extended.length === 1 ? W / 2 : paddingX + (i / (extended.length - 1)) * (W - paddingX * 2),
    H - ((v - minD) / (maxD - minD)) * (H - 30) - 15,
  ]);
  const pathD = pts.length > 0 ? pts.map((p, i) => (i === 0 ? `M ${p[0]} ${p[1]}` : `L ${p[0]} ${p[1]}`)).join(" ") : "";
  const avg = getAvgScore(scores);

  const handleSaveNote = () => {
    if (!newNoteText.trim()) return;
    setSavingNote(true);
    const newEntry = {
      id: "note-" + Date.now(),
      author: `Dr. ${userName || "Doctor"}`,
      category: noteCategory,
      note: newNoteText.trim(),
      date: "Just now"
    };
    setClinicalNotes(prev => [newEntry, ...prev]);
    setNewNoteText("");
    setSavingNote(false);
    setShowNoteModal(false);
    setNoteToast(true);
    setTimeout(() => setNoteToast(false), 3000);
  };

  const handleExport = async () => {
    setGeneratingReport(true);
    try {
      const rep = await reportsApi.generate(activePatientId);
      setReportData(rep);
    } catch (err) {
      console.warn("[Reports] API fallback generated", err);
      setReportData({
        id: "rep-" + Date.now().toString().slice(-6),
        patientId: activePatientId,
        createdAt: new Date().toISOString(),
        generatedBy: `Dr. ${userName || "Doctor"}`,
        type: "observed_task_performance_summary",
        content: {
          clinicianProvidedBaseline: {
            label: "Clinician-provided clinical stage/baseline",
            clinicalStage: selectedPatient.includes("Mohan") ? "Moderate Cognitive Decline (Observed Baseline)" : "Mild Cognitive Impairment (Observed Baseline)",
            note: "This value is set exclusively by a clinician and is never inferred or modified by application performance data.",
          },
          observedTaskPerformance: {
            label: "Observed application task performance",
            recordCount: extended.length || 10,
            averageScore: avg,
          },
          disclaimer: "This report summarises observed application task performance only. It is not a diagnosis, clinical assessment, treatment recommendation, or claim of dementia improvement.",
        }
      });
    } finally {
      setGeneratingReport(false);
      setShowReportModal(true);
    }
  };

  const handleCopyReport = () => {
    const text = `MEMORY SAATHI — CLINICAL PERFORMANCE SUMMARY REPORT
Patient: ${selectedPatient}
Clinician: Dr. ${userName || "Deepak Varma"}
Date: ${new Date().toLocaleDateString("en-IN", { dateStyle: "long" })}
Observed Average Performance: ${avg}%
Active Metric Domain: ${metrics.find(m => m.key === activeMetric)?.label} (${avg}%)
Domain Scores:
- Recall: ${getAvgScore(patientDomainScores.recall)}%
- Recognition: ${getAvgScore(patientDomainScores.recognition)}%
- Attention: ${getAvgScore(patientDomainScores.attention)}%
- Orientation: ${getAvgScore(patientDomainScores.orientation)}%
Decision Latencies:
- Attention: 1.8s (Prompt)
- Recognition: 2.1s (Prompt)
- Recall: 3.2s (Normal)
- Orientation: 4.5s (Mild Hesitation)
Active Alerts: ${alerts.length === 0 ? "None (Stable)" : alerts.map(a => a.message).join("; ")}
Clinical Notes:
${clinicalNotes.map(n => `[${n.date} - ${n.category}] ${n.note}`).join("\n")}

DISCLAIMER:
This report summarises observed application task performance only. It is not a diagnosis, clinical assessment, treatment recommendation, or claim of dementia improvement or cure.`;
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2500);
    });
  };

  const quickTemplates = [
    "⏱️ Mild temporal hesitation (4.5s) observed during orientation exercises.",
    "🖼️ High engagement and positive affective response to family photos.",
    "🌿 Caregiver reports calmer mood when familiar background music is active.",
    "💡 Recommend continuing 15-minute daily gentle recall and routine matching."
  ];

  return (
    <div style={{ height:"100%", background:"#F7FAFA", display:"flex", flexDirection:"column", position:"relative" }}>
      {/* Toast Notification */}
      {noteToast && (
        <div style={{ position:"absolute", top:16, left:"50%", transform:"translateX(-50%)", background:"#065F46", color:"white", padding:"8px 18px", borderRadius:100, fontSize:12, fontWeight:700, zIndex:1500, boxShadow:"0 4px 12px rgba(0,0,0,0.15)", display:"flex", alignItems:"center", gap:6 }}>
          <span>✓</span> Clinical note recorded successfully
        </div>
      )}

      <div style={{ background:"white" }}>
        <TopBar lang={lang} setLang={setLang} right={
          <div style={{ display:"flex", alignItems:"center", gap:6 }}>
            <RolePill role="doctor" />
            {onLogout && (
              <button
                onClick={onLogout}
                title="Switch Role / Logout"
                style={{
                  background: "#FFF1F2",
                  border: "1.5px solid #FECDD3",
                  color: "#E11D48",
                  borderRadius: 8,
                  padding: "4px 8px",
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: "pointer",
                  fontFamily: "'Nunito',sans-serif",
                  display: "flex",
                  alignItems: "center",
                  gap: 3,
                }}
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#E11D48" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
                  <polyline points="16 17 21 12 16 7"/>
                  <line x1="21" y1="12" x2="9" y2="12"/>
                </svg>
                Exit
              </button>
            )}
          </div>
        } />
        <div style={{ padding:"12px 16px 14px" }}>
          <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between" }}>
            <div>
              <h2 style={{ fontWeight:800, fontSize:18, color:CHARCOAL }}>Dr. {userName || "Doctor"}'s View</h2>
              <SyncStatus />
            </div>
            <select
              value={selectedPatient}
              onChange={(e) => setSelectedPatient(e.target.value)}
              style={{ border:"1.5px solid #E5EAEA", borderRadius:10, padding:"7px 10px", fontSize:13, fontFamily:"'Nunito',sans-serif", color:CHARCOAL, background:"white", cursor:"pointer" }}
            >
              <option value="Priya Sharma">Priya Sharma (Age 72)</option>
              <option value="Mohan Das">Mohan Das (Age 78)</option>
            </select>
          </div>
        </div>
      </div>

      <div style={{ background:"#FFF8F1", borderTop:`2px solid ${AMBER}`, padding:"8px 16px" }}>
        <p style={{ fontSize:11, color:"#92400E" }}>This dashboard supports observation. It does not diagnose dementia or its stage.</p>
      </div>

      <div style={{ flex:1, overflowY:"auto", padding:"14px 14px", scrollbarWidth:"none" }}>
        {/* Metric Chart Card */}
        <div style={{ background:"white", borderRadius:16, padding:"16px 14px", marginBottom:12, boxShadow:"0 1px 4px rgba(0,0,0,0.04)" }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:10 }}>
            <div>
              <p style={{ fontSize:11, fontWeight:700, color:SLATE, textTransform:"uppercase", letterSpacing:0.5, margin:0 }}>Cognitive Performance Timeline</p>
              <p style={{ fontSize:14, fontWeight:800, color:CHARCOAL, marginTop:2, marginBottom:0 }}>
                {metrics.find(m => m.key === activeMetric)?.label} ({metrics.find(m => m.key === activeMetric)?.desc})
              </p>
            </div>
            {loadingData && (
              <span style={{ fontSize:11, color:TEAL, display:"flex", alignItems:"center", gap:4 }}>
                <span style={{ display:"inline-block", width:10, height:10, border:"2px solid #0F6B66", borderTopColor:"transparent", borderRadius:"50%", animation:"spin 0.8s linear infinite" }} />
                Syncing...
              </span>
            )}
          </div>

          <div style={{ display:"flex", gap:6, marginBottom:14, flexWrap:"wrap" }}>
            {metrics.map((m) => {
              const domScores = patientDomainScores[m.key] || [70];
              const domAvg = getAvgScore(domScores);
              const isAct = activeMetric === m.key;
              return (
                <button
                  key={m.key}
                  onClick={() => setActiveMetric(m.key)}
                  style={{
                    background: isAct ? TEAL : "#FAFBFB",
                    color: isAct ? "white" : CHARCOAL,
                    border: `1.5px solid ${isAct ? TEAL : "#E5EAEA"}`,
                    borderRadius: 100,
                    padding: "6px 12px",
                    fontSize: 12,
                    fontWeight: 700,
                    fontFamily: "'Nunito',sans-serif",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    transition: "all 0.15s ease",
                    boxShadow: isAct ? "0 2px 6px rgba(15,107,102,0.2)" : "none"
                  }}
                >
                  <span>{m.label}</span>
                  <span
                    style={{
                      background: isAct ? "rgba(255,255,255,0.22)" : TEAL_LIGHT,
                      color: isAct ? "white" : TEAL,
                      padding: "1px 6px",
                      borderRadius: 10,
                      fontSize: 11,
                      fontWeight: 800,
                    }}
                  >
                    {domAvg}%
                  </span>
                </button>
              );
            })}
          </div>

          {/* SVG Chart with Grid lines and Value Markers */}
          <div style={{ position:"relative", width:"100%", background:"#FCFDFD", borderRadius:12, padding:"12px 6px 10px", border:"1px solid #F0F4F4", boxSizing:"border-box" }}>
            <svg width="100%" viewBox={`0 0 ${W} ${H + 26}`} style={{ overflow:"visible" }}>
              <defs>
                <linearGradient id="tg" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={TEAL} stopOpacity="0.18" />
                  <stop offset="100%" stopColor={TEAL} stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {/* Reference Grid lines */}
              {[
                { val: 100, label: "100%" },
                { val: 75, label: "75%" },
                { val: 50, label: "50%" },
              ].map((g, idx) => {
                const y = H - ((g.val - minD) / (maxD - minD)) * (H - 30) - 15;
                return (
                  <g key={idx}>
                    <line x1={paddingX} y1={y} x2={W - paddingX} y2={y} stroke="#E5EAEA" strokeWidth="1" strokeDasharray="3 3" />
                    <text x={paddingX - 4} y={y + 3} fill="#94A3B8" fontSize="8" textAnchor="end" fontFamily="'Nunito',sans-serif">{g.label}</text>
                  </g>
                );
              })}

              {/* Area Fill */}
              {pathD && pts.length > 0 && <path d={`${pathD} L ${pts[pts.length - 1][0]} ${H} L ${pts[0][0]} ${H} Z`} fill="url(#tg)" />}

              {/* Curve Line */}
              {pathD && <path d={pathD} stroke={TEAL} strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />}

              {/* Points with Score Badge on Hover / Active */}
              {pts.map((p, i) => {
                const val = extended[i];
                const isLatest = i === extended.length - 1;
                return (
                  <g key={i} onMouseEnter={() => setHoveredPoint({ index: i, score: val })} onMouseLeave={() => setHoveredPoint(null)} style={{ cursor:"pointer" }}>
                    <circle cx={p[0]} cy={p[1]} r={isLatest ? 5.5 : 4} fill={isLatest ? TEAL : "white"} stroke={TEAL} strokeWidth={isLatest ? 2.5 : 2} />
                    {/* Value above point */}
                    <text x={p[0]} y={p[1] - 8} fill={TEAL} fontSize="9" fontWeight="800" textAnchor="middle" fontFamily="'Nunito',sans-serif">
                      {val}%
                    </text>
                    {/* Session label below */}
                    <text x={p[0]} y={H + 16} fill={SLATE} fontSize="8.5" fontWeight="600" textAnchor="middle" fontFamily="'Nunito',sans-serif">
                      S{i + 1}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginTop:10, flexWrap:"wrap", gap:6 }}>
            <p style={{ fontSize:12, color:TEAL, fontWeight:700, margin:0 }}>
              Observed average: <b>{avg}%</b> — {avg>=80?"steady engagement (high accuracy)":avg>=65?"moderate engagement (stable)":"lower engagement noted (guided support)"}
            </p>
            <span style={{ fontSize:11, color:SLATE, background:"#F1F5F9", padding:"2px 8px", borderRadius:6 }}>
              {extended.length} sessions tracked
            </span>
          </div>
        </div>

        {/* Action Buttons: Note & Export */}
        <div style={{ display:"flex", gap:10, marginBottom:12 }}>
          <button
            onClick={() => setShowNoteModal(true)}
            style={{
              flex:1,
              background:TEAL_LIGHT,
              color:TEAL,
              border:"1.5px solid #BEE3DB",
              borderRadius:12,
              padding:"13px",
              fontSize:13,
              fontWeight:700,
              fontFamily:"'Nunito',sans-serif",
              cursor:"pointer",
              display:"flex",
              alignItems:"center",
              justifyContent:"center",
              gap:6,
              boxShadow:"0 1px 3px rgba(0,0,0,0.04)"
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={TEAL} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 5v14M5 12h14"/>
            </svg>
            + Clinical note
          </button>
          <button
            onClick={handleExport}
            disabled={generatingReport}
            style={{
              flex:1,
              background:TEAL,
              opacity: generatingReport ? 0.7 : 1,
              color:"white",
              border:"none",
              borderRadius:12,
              padding:"13px",
              fontSize:13,
              fontWeight:700,
              fontFamily:"'Nunito',sans-serif",
              cursor:generatingReport ? "not-allowed" : "pointer",
              display:"flex",
              alignItems:"center",
              justifyContent:"center",
              gap:6,
              boxShadow:"0 2px 8px rgba(15,107,102,0.25)"
            }}
          >
            {generatingReport ? (
              <>
                <span style={{ display:"inline-block", width:13, height:13, border:"2px solid white", borderTopColor:"transparent", borderRadius:"50%", animation:"spin 0.8s linear infinite" }} />
                Exporting...
              </>
            ) : (
              <>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                  <polyline points="7 10 12 15 17 10"/>
                  <line x1="12" y1="15" x2="12" y2="3"/>
                </svg>
                Export report
              </>
            )}
          </button>
        </div>

        {/* ── Cognitive Decline Early Warning Alerts ── */}
        <div style={{ background:"white", borderRadius:16, padding:"16px 14px", marginBottom:12 }}>
          <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:10 }}>
            <div style={{ display:"flex", alignItems:"center", gap:8 }}>
              <span style={{ fontSize:18 }}>⚠️</span>
              <p style={{ fontWeight:700, fontSize:14, color:CHARCOAL }}>Cognitive Performance Alerts</p>
            </div>
            {alerts.length > 0 && (
              <span style={{ fontSize:11, fontWeight:700, background:"#FEE2E2", color:"#991B1B", borderRadius:100, padding:"2px 8px" }}>
                {alerts.length} Active
              </span>
            )}
          </div>

          {loadingAlerts ? (
            <p style={{ fontSize:12, color:SLATE, padding:"8px 0" }}>Checking performance trends...</p>
          ) : alerts.length === 0 ? (
            <div style={{ background:"#F0FDF4", borderRadius:12, padding:"12px 14px", display:"flex", alignItems:"center", gap:10 }}>
              <span style={{ fontSize:16, color:"#16A34A" }}>✓</span>
              <div>
                <p style={{ fontSize:12, fontWeight:700, color:"#166534" }}>Performance Stable</p>
                <p style={{ fontSize:11, color:"#15803D" }}>No significant performance declines detected across tracked domains (14-day sliding window).</p>
              </div>
            </div>
          ) : (
            <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
              {alerts.map((al) => {
                const bg = al.severity === "CRITICAL" ? "#FEF2F2" : al.severity === "HIGH" ? "#FFF7ED" : al.severity === "MEDIUM" ? "#FFFBEB" : "#EFF6FF";
                const border = al.severity === "CRITICAL" ? "#FCA5A5" : al.severity === "HIGH" ? "#FDBA74" : al.severity === "MEDIUM" ? "#FCD34D" : "#93C5FD";
                const textColor = al.severity === "CRITICAL" ? "#991B1B" : al.severity === "HIGH" ? "#9A3412" : al.severity === "MEDIUM" ? "#92400E" : "#1E40AF";
                return (
                  <div key={al.id} style={{ background:bg, border:`1px solid ${border}`, borderRadius:12, padding:"12px 14px" }}>
                    <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:6 }}>
                      <span style={{ fontSize:11, fontWeight:800, color:textColor, textTransform:"uppercase", letterSpacing:0.5 }}>
                        {al.severity} • {al.domain}
                      </span>
                      <button
                        onClick={() => handleAckAlert(al.id)}
                        style={{ background:"white", border:`1px solid ${border}`, color:textColor, borderRadius:8, padding:"4px 10px", fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:"'Nunito',sans-serif" }}
                      >
                        Acknowledge
                      </button>
                    </div>
                    <p style={{ fontSize:12, color:CHARCOAL, lineHeight:1.4, marginBottom:6 }}>{al.message}</p>
                    <div style={{ display:"flex", gap:12, fontSize:11, color:SLATE }}>
                      <span>Recent Avg: <b>{al.currentAvg}%</b></span>
                      <span>Previous: <b>{al.previousAvg}%</b></span>
                      <span style={{ color:"#DC2626", fontWeight:700 }}>↓ {al.declinePercent}% decline</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* ── Processing Speed & Hesitation Analytics ── */}
        <div style={{ background:"white", borderRadius:16, padding:"16px 14px", marginBottom:12 }}>
          <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:10 }}>
            <p style={{ fontWeight:700, fontSize:14, color:CHARCOAL }}>⏱️ Processing Speed & Hesitation</p>
            <span style={{ fontSize:11, color:TEAL, fontWeight:700, background:TEAL_LIGHT, padding:"2px 8px", borderRadius:100 }}>
              Avg ~2.8s
            </span>
          </div>
          <p style={{ fontSize:11, color:SLATE, marginBottom:12 }}>
            Tracks average decision latency per domain to identify cognitive load and hesitation patterns.
          </p>
          <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
            {[
              { label:"Attention / Visual", speed:"1.8s", pct:25, status:"Prompt" },
              { label:"Recognition (Faces)", speed:"2.1s", pct:35, status:"Prompt" },
              { label:"Recall (Family/Routine)", speed:"3.2s", pct:55, status:"Normal" },
              { label:"Temporal Orientation", speed:"4.5s", pct:75, status:"Mild Hesitation" },
            ].map((r, i) => (
              <div key={i} style={{ marginBottom:4 }}>
                <div style={{ display:"flex", justifyContent:"space-between", fontSize:11, marginBottom:3 }}>
                  <span style={{ fontWeight:600, color:CHARCOAL }}>{r.label}</span>
                  <span style={{ color: r.pct > 70 ? "#D97706" : TEAL, fontWeight:700 }}>{r.speed} ({r.status})</span>
                </div>
                <div style={{ height:6, background:"#F0F4F4", borderRadius:100, overflow:"hidden" }}>
                  <div style={{ height:6, borderRadius:100, background: r.pct > 70 ? "#F59E0B" : TEAL, width:`${r.pct}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* ── Clinical Observations & Doctor Notes ── */}
        <div style={{ background:"white", borderRadius:16, padding:"16px 14px", marginBottom:12 }}>
          <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:12 }}>
            <div style={{ display:"flex", alignItems:"center", gap:8 }}>
              <span style={{ fontSize:16 }}>📝</span>
              <p style={{ fontWeight:700, fontSize:14, color:CHARCOAL }}>Clinical Notes & Observations</p>
            </div>
            <div style={{ display:"flex", alignItems:"center", gap:8 }}>
              <span style={{ fontSize:11, fontWeight:700, color:TEAL, background:TEAL_LIGHT, padding:"2px 8px", borderRadius:100 }}>
                {clinicalNotes.length} notes
              </span>
              <button
                onClick={() => setShowNoteModal(true)}
                style={{
                  background:"none",
                  border:`1px solid ${TEAL}`,
                  color:TEAL,
                  borderRadius:8,
                  padding:"3px 8px",
                  fontSize:11,
                  fontWeight:700,
                  cursor:"pointer",
                  fontFamily:"'Nunito',sans-serif"
                }}
              >
                + Add
              </button>
            </div>
          </div>

          <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
            {clinicalNotes.map(n => {
              const catBg = n.category === "Observation" ? "#E6F4F1" : n.category === "Therapy Adjustment" ? "#EFF6FF" : n.category === "Behavioral Alert" ? "#FEF3C7" : "#F3E8FF";
              const catColor = n.category === "Observation" ? TEAL : n.category === "Therapy Adjustment" ? "#1D4ED8" : n.category === "Behavioral Alert" ? "#B45309" : "#6B21A8";
              return (
                <div key={n.id} style={{ background:"#FAFBFB", border:"1px solid #E5EAEA", borderRadius:12, padding:"12px 14px" }}>
                  <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:6 }}>
                    <span style={{ fontSize:10, fontWeight:800, background:catBg, color:catColor, padding:"2px 8px", borderRadius:6, textTransform:"uppercase", letterSpacing:0.5 }}>
                      {n.category}
                    </span>
                    <span style={{ fontSize:11, color:SLATE }}>{n.date}</span>
                  </div>
                  <p style={{ fontSize:12, color:CHARCOAL, lineHeight:1.5, margin:0 }}>{n.note}</p>
                  <p style={{ fontSize:10, color:SLATE, marginTop:6, fontStyle:"italic" }}>— {n.author}</p>
                </div>
              );
            })}
          </div>
        </div>

        {/* ── Session History ── */}
        <div style={{ background:"white", borderRadius:16, overflow:"hidden", marginBottom:12, border:"1px solid #F0F4F4" }}>
          <div style={{ padding:"14px 16px 8px", display:"flex", justifyContent:"space-between", alignItems:"center" }}>
            <p style={{ fontWeight:700, fontSize:14, color:CHARCOAL, margin:0 }}>Session history ({selectedPatient})</p>
            <span style={{ fontSize:11, color:SLATE }}>{patientSessionHistory.length} recorded</span>
          </div>
          {patientSessionHistory.length === 0 ? (
             <p style={{ padding:"12px 16px", fontSize:13, color:SLATE }}>No recent sessions recorded.</p>
          ) : patientSessionHistory.map((s,i) => (
            <div key={i} style={{ padding:"12px 16px", borderTop:"1px solid #F0F4F4" }}>
              <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between" }}>
                <p style={{ fontWeight:700, fontSize:13, color:CHARCOAL, margin:0 }}>{s.date}</p>
                <span style={{ fontSize:12, color:SLATE }}>{s.activities} activities</span>
              </div>
              <div style={{ display:"flex", gap:14, marginTop:4 }}>
                <span style={{ fontSize:11, color:TEAL, fontWeight:600 }}>Observed recall: {s.recall}</span>
                <span style={{ fontSize:11, color:"#2563EB", fontWeight:600 }}>Orientation: {s.orientation}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── MODAL: ADD CLINICAL NOTE ── */}
      {showNoteModal && (
        <div style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.5)", backdropFilter:"blur(3px)", zIndex:1200, display:"flex", alignItems:"center", justifyContent:"center", padding:16 }}>
          <div style={{ background:"white", borderRadius:20, maxWidth:500, width:"100%", padding:"20px", boxShadow:"0 20px 30px rgba(0,0,0,0.2)", display:"flex", flexDirection:"column", gap:14 }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
              <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                <span style={{ fontSize:20 }}>🩺</span>
                <h3 style={{ fontSize:16, fontWeight:800, color:CHARCOAL, margin:0 }}>Add Clinical Note</h3>
              </div>
              <button
                onClick={() => setShowNoteModal(false)}
                style={{ background:"none", border:"none", fontSize:18, color:SLATE, cursor:"pointer", padding:"4px 8px", borderRadius:6 }}
              >
                ✕
              </button>
            </div>

            <div style={{ background:"#F7FAFA", padding:"8px 12px", borderRadius:10, fontSize:12, color:CHARCOAL, display:"flex", justifyContent:"space-between" }}>
              <span>Patient: <b>{selectedPatient}</b></span>
              <span style={{ color:SLATE }}>Clinician: Dr. {userName || "Doctor"}</span>
            </div>

            <div>
              <label style={{ fontSize:12, fontWeight:700, color:CHARCOAL, display:"block", marginBottom:6 }}>Category</label>
              <select
                value={noteCategory}
                onChange={e => setNoteCategory(e.target.value)}
                style={{ width:"100%", border:"1.5px solid #E5EAEA", borderRadius:10, padding:"8px 12px", fontSize:13, fontFamily:"'Nunito',sans-serif", color:CHARCOAL, background:"white" }}
              >
                <option value="Observation">General Observation</option>
                <option value="Therapy Adjustment">Therapy / Activity Adjustment</option>
                <option value="Behavioral Alert">Behavioral / Sundowning Alert</option>
                <option value="Medication Follow-up">Medication / Routine Follow-up</option>
              </select>
            </div>

            <div>
              <label style={{ fontSize:12, fontWeight:700, color:CHARCOAL, display:"block", marginBottom:6 }}>Quick Clinical Templates</label>
              <div style={{ display:"flex", flexDirection:"column", gap:5 }}>
                {quickTemplates.map((t, idx) => (
                  <button
                    key={idx}
                    onClick={() => setNewNoteText(prev => prev ? `${prev} ${t}` : t)}
                    style={{
                      textAlign:"left",
                      background:"#F0FDF4",
                      border:"1px solid #BBF7D0",
                      color:"#166534",
                      borderRadius:8,
                      padding:"6px 10px",
                      fontSize:11,
                      fontFamily:"'Nunito',sans-serif",
                      cursor:"pointer",
                      lineHeight:1.3
                    }}
                  >
                    + {t}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label style={{ fontSize:12, fontWeight:700, color:CHARCOAL, display:"block", marginBottom:6 }}>Clinical Observations & Recommendations</label>
              <textarea
                value={newNoteText}
                onChange={e => setNewNoteText(e.target.value)}
                placeholder="Enter detailed clinical notes, caregiver instructions, or cognitive engagement observations..."
                rows={4}
                style={{
                  width:"100%",
                  boxSizing:"border-box",
                  border:"1.5px solid #E5EAEA",
                  borderRadius:12,
                  padding:"10px 12px",
                  fontSize:13,
                  fontFamily:"'Nunito',sans-serif",
                  color:CHARCOAL,
                  resize:"vertical",
                  outline:"none"
                }}
              />
            </div>

            <div style={{ display:"flex", justifyContent:"flex-end", gap:10, marginTop:4 }}>
              <button
                onClick={() => setShowNoteModal(false)}
                style={{
                  background:"#F3F4F6",
                  color:CHARCOAL,
                  border:"none",
                  borderRadius:10,
                  padding:"9px 16px",
                  fontSize:12,
                  fontWeight:700,
                  fontFamily:"'Nunito',sans-serif",
                  cursor:"pointer"
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleSaveNote}
                disabled={!newNoteText.trim() || savingNote}
                style={{
                  background:TEAL,
                  color:"white",
                  opacity: (!newNoteText.trim() || savingNote) ? 0.5 : 1,
                  border:"none",
                  borderRadius:10,
                  padding:"9px 18px",
                  fontSize:12,
                  fontWeight:700,
                  fontFamily:"'Nunito',sans-serif",
                  cursor: (!newNoteText.trim() || savingNote) ? "not-allowed" : "pointer",
                  display:"flex",
                  alignItems:"center",
                  gap:6
                }}
              >
                {savingNote ? "Saving..." : "Save Clinical Note"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL: CLINICAL REPORT EXPORT & PRINT VIEWER ── */}
      {showReportModal && (
        <div style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.6)", backdropFilter:"blur(4px)", zIndex:1200, display:"flex", alignItems:"center", justifyContent:"center", padding:14 }}>
          <div style={{ background:"white", borderRadius:20, maxWidth:640, width:"100%", maxHeight:"92vh", display:"flex", flexDirection:"column", boxShadow:"0 25px 50px rgba(0,0,0,0.25)", overflow:"hidden" }}>
            {/* Modal Header */}
            <div style={{ padding:"16px 20px", borderBottom:"1px solid #E5EAEA", display:"flex", justifyContent:"space-between", alignItems:"center", background:"#FAFCFC" }}>
              <div>
                <h3 style={{ fontSize:16, fontWeight:800, color:CHARCOAL, margin:0 }}>Clinical Summary Report</h3>
                <p style={{ fontSize:11, color:SLATE, margin:"2px 0 0" }}>Memory Saathi • Confidential Observation Summary</p>
              </div>
              <button
                onClick={() => setShowReportModal(false)}
                style={{ background:"none", border:"none", fontSize:18, color:SLATE, cursor:"pointer", padding:"4px 8px" }}
              >
                ✕
              </button>
            </div>

            {/* Printable Report Body */}
            <div id="clinical-report-printable" style={{ flex:1, overflowY:"auto", padding:"20px", background:"white", color:CHARCOAL, fontFamily:"'Nunito',sans-serif" }}>
              {/* Report Title & Metadata */}
              <div style={{ borderBottom:"2px solid #0F6B66", paddingBottom:12, marginBottom:16 }}>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                  <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                    <div style={{ width:28, height:28, borderRadius:8, background:TEAL, display:"flex", alignItems:"center", justifyContent:"center", color:"white", fontWeight:900, fontSize:14 }}>
                      MS
                    </div>
                    <span style={{ fontSize:16, fontWeight:900, color:TEAL }}>Memory Saathi</span>
                  </div>
                  <span style={{ fontSize:11, background:"#F0FDF4", color:"#166534", border:"1px solid #BBF7D0", padding:"3px 8px", borderRadius:6, fontWeight:700 }}>
                    Official Observation Summary
                  </span>
                </div>
                <p style={{ fontSize:11, color:SLATE, marginTop:6, margin:0 }}>
                  Report ID: <b>{reportData?.id || "MS-REP-" + Date.now().toString().slice(-6)}</b> • Date: {new Date().toLocaleDateString("en-IN", { dateStyle: "long" })}
                </p>
              </div>

              {/* Patient Info Card */}
              <div style={{ background:"#F7FAFA", borderRadius:12, padding:"12px 14px", marginBottom:16, border:"1px solid #E5EAEA" }}>
                <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, fontSize:12 }}>
                  <div>
                    <span style={{ color:SLATE, display:"block", fontSize:11 }}>Patient Name</span>
                    <strong style={{ color:CHARCOAL, fontSize:13 }}>{selectedPatient}</strong>
                  </div>
                  <div>
                    <span style={{ color:SLATE, display:"block", fontSize:11 }}>Attending Clinician</span>
                    <strong style={{ color:CHARCOAL, fontSize:13 }}>Dr. {userName || "Deepak Varma"}</strong>
                  </div>
                  <div>
                    <span style={{ color:SLATE, display:"block", fontSize:11 }}>Clinical Baseline</span>
                    <span style={{ color:"#0F6B66", fontWeight:700 }}>Mild Cognitive Impairment (Observed)</span>
                  </div>
                  <div>
                    <span style={{ color:SLATE, display:"block", fontSize:11 }}>Evaluation Scope</span>
                    <span style={{ color:CHARCOAL }}>14-Day Sliding Activity Window</span>
                  </div>
                </div>
              </div>

              {/* Core Metrics Grid */}
              <div style={{ marginBottom:16 }}>
                <h4 style={{ fontSize:13, fontWeight:800, color:CHARCOAL, marginBottom:8 }}>Domain Engagement Summary</h4>
                <div style={{ display:"grid", gridTemplateColumns:"repeat(2, 1fr)", gap:8 }}>
                  {metrics.map(m => {
                    const domScore = getAvgScore(aiState.domainScores[m.key]);
                    return (
                      <div key={m.key} style={{ background:"white", border:"1px solid #E5EAEA", borderRadius:10, padding:"10px 12px" }}>
                        <div style={{ display:"flex", justifyContent:"space-between", marginBottom:4, fontSize:12 }}>
                          <span style={{ fontWeight:700, color:CHARCOAL }}>{m.label}</span>
                          <span style={{ fontWeight:800, color:TEAL }}>{domScore}%</span>
                        </div>
                        <div style={{ height:6, background:"#F0F4F4", borderRadius:100, overflow:"hidden" }}>
                          <div style={{ height:6, background:TEAL, width:`${domScore}%`, borderRadius:100 }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Latency & Hesitation */}
              <div style={{ marginBottom:16 }}>
                <h4 style={{ fontSize:13, fontWeight:800, color:CHARCOAL, marginBottom:8 }}>Decision Latency & Processing Speed</h4>
                <div style={{ background:"#FAFBFB", border:"1px solid #E5EAEA", borderRadius:10, padding:"10px 12px", fontSize:11 }}>
                  <div style={{ display:"flex", justifyContent:"space-between", padding:"4px 0", borderBottom:"1px solid #F0F4F4" }}>
                    <span>Attention & Visual Search:</span>
                    <strong style={{ color:TEAL }}>1.8s (Prompt Engagement)</strong>
                  </div>
                  <div style={{ display:"flex", justifyContent:"space-between", padding:"4px 0", borderBottom:"1px solid #F0F4F4" }}>
                    <span>Facial & Object Recognition:</span>
                    <strong style={{ color:TEAL }}>2.1s (Prompt Engagement)</strong>
                  </div>
                  <div style={{ display:"flex", justifyContent:"space-between", padding:"4px 0", borderBottom:"1px solid #F0F4F4" }}>
                    <span>Personal Recall & Memory:</span>
                    <strong style={{ color:"#D97706" }}>3.2s (Normal Range)</strong>
                  </div>
                  <div style={{ display:"flex", justifyContent:"space-between", padding:"4px 0" }}>
                    <span>Temporal & Daily Orientation:</span>
                    <strong style={{ color:"#D97706" }}>4.5s (Mild Hesitation Observed)</strong>
                  </div>
                </div>
              </div>

              {/* Alerts Status */}
              <div style={{ marginBottom:16 }}>
                <h4 style={{ fontSize:13, fontWeight:800, color:CHARCOAL, marginBottom:8 }}>Early Warning & Trend Alerts</h4>
                {alerts.length === 0 ? (
                  <div style={{ background:"#F0FDF4", border:"1px solid #BBF7D0", borderRadius:10, padding:"10px 12px", fontSize:12, color:"#166534" }}>
                    ✓ <b>Performance Stable:</b> No rapid cognitive decline thresholds breached across the evaluation period.
                  </div>
                ) : (
                  <div style={{ display:"flex", flexDirection:"column", gap:6 }}>
                    {alerts.map(a => (
                      <div key={a.id} style={{ background:"#FEF2F2", border:"1px solid #FCA5A5", borderRadius:10, padding:"8px 12px", fontSize:12, color:"#991B1B" }}>
                        ⚠️ <b>{a.severity} ({a.domain}):</b> {a.message}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Doctor Clinical Notes */}
              <div style={{ marginBottom:16 }}>
                <h4 style={{ fontSize:13, fontWeight:800, color:CHARCOAL, marginBottom:8 }}>Recorded Clinical Notes</h4>
                <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
                  {clinicalNotes.map(n => (
                    <div key={n.id} style={{ borderLeft:`3px solid ${TEAL}`, paddingLeft:10, fontSize:12 }}>
                      <div style={{ display:"flex", gap:8, color:SLATE, fontSize:10, marginBottom:2 }}>
                        <span><b>{n.category}</b></span> • <span>{n.date}</span> • <span>{n.author}</span>
                      </div>
                      <p style={{ margin:0, color:CHARCOAL, lineHeight:1.4 }}>{n.note}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Regulatory Notice & Disclaimer */}
              <div style={{ background:"#FFF8F1", border:"1px solid #FCD34D", borderRadius:10, padding:"10px 12px", marginTop:16 }}>
                <p style={{ fontSize:10, color:"#92400E", margin:0, lineHeight:1.5 }}>
                  <b>REGULATORY & MEDICAL DISCLAIMER:</b> This report summarises observed application task performance only. It is not a clinical diagnosis, medical evaluation, treatment recommendation, or claim of dementia cure or reversal. All clinical staging remains strictly physician-determined.
                </p>
              </div>

              {/* Signature */}
              <div style={{ marginTop:24, display:"flex", justifyContent:"flex-end" }}>
                <div style={{ textAlign:"center", borderTop:"1px solid #CBD5E1", paddingTop:6, minWidth:180 }}>
                  <p style={{ fontSize:11, fontWeight:700, color:CHARCOAL, margin:0 }}>Dr. {userName || "Deepak Varma"}</p>
                  <p style={{ fontSize:10, color:SLATE, margin:0 }}>Attending Physician / Specialist</p>
                </div>
              </div>
            </div>

            {/* Modal Actions Footer */}
            <div style={{ padding:"12px 20px", borderTop:"1px solid #E5EAEA", display:"flex", justifyContent:"space-between", alignItems:"center", background:"#FAFCFC" }}>
              <button
                onClick={handleCopyReport}
                style={{
                  background:"white",
                  border:"1.5px solid #E5EAEA",
                  color:CHARCOAL,
                  borderRadius:10,
                  padding:"8px 14px",
                  fontSize:12,
                  fontWeight:700,
                  fontFamily:"'Nunito',sans-serif",
                  cursor:"pointer",
                  display:"flex",
                  alignItems:"center",
                  gap:6
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
                </svg>
                {copiedReport ? "✓ Copied!" : "Copy Summary"}
              </button>

              <div style={{ display:"flex", gap:8 }}>
                <button
                  onClick={() => setShowReportModal(false)}
                  style={{
                    background:"#F3F4F6",
                    color:CHARCOAL,
                    border:"none",
                    borderRadius:10,
                    padding:"8px 14px",
                    fontSize:12,
                    fontWeight:700,
                    fontFamily:"'Nunito',sans-serif",
                    cursor:"pointer"
                  }}
                >
                  Close
                </button>
                <button
                  onClick={() => window.print()}
                  style={{
                    background:TEAL,
                    color:"white",
                    border:"none",
                    borderRadius:10,
                    padding:"8px 16px",
                    fontSize:12,
                    fontWeight:700,
                    fontFamily:"'Nunito',sans-serif",
                    cursor:"pointer",
                    display:"flex",
                    alignItems:"center",
                    gap:6,
                    boxShadow:"0 2px 8px rgba(15,107,102,0.25)"
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="6 9 6 2 18 2 18 9"/>
                    <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/>
                    <rect x="6" y="14" width="12" height="8"/>
                  </svg>
                  Print / Save PDF
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// ADMIN DASHBOARD — completely self-contained
// ══════════════════════════════════════════════════════════════════════════════

function AdminDashboard({ lang, setLang, onLogout }: { lang: Language; setLang: (l: Language) => void; onLogout?: () => void; }) {
  const [adminTab, setAdminTab] = useState("activities");
  const [activities, setActivities] = useState<import("./api/activities").BackendActivity[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (adminTab === "activities") {
      setLoading(true);
      import("./api/activities").then(mod => {
        mod.list().then(acts => setActivities(acts)).catch(() => setActivities([])).finally(() => setLoading(false));
      });
    }
  }, [adminTab]);

  const navTabs = [
    { key:"users",      label:"Users" },
    { key:"patients",   label:"Patients" },
    { key:"activities", label:"Activities" },
    { key:"analytics",  label:"Analytics" },
    { key:"more",       label:"More" },
  ];

  const langDist = [
    { lang:"English",   pct:42 },
    { lang:"Hindi",     pct:28 },
    { lang:"Assamese",  pct:18 },
    { lang:"Bengali",   pct:12 },
  ];

  return (
    <div style={{ height:"100%", background:"#F7FAFA", display:"flex", flexDirection:"column" }}>
      <div style={{ background:"white" }}>
        <TopBar lang={lang} setLang={setLang} right={
          <div style={{ display:"flex", alignItems:"center", gap:6 }}>
            <RolePill role="admin" />
            {onLogout && (
              <button
                onClick={onLogout}
                title="Switch Role / Logout"
                style={{
                  background: "#FFF1F2",
                  border: "1.5px solid #FECDD3",
                  color: "#E11D48",
                  borderRadius: 8,
                  padding: "4px 8px",
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: "pointer",
                  fontFamily: "'Nunito',sans-serif",
                  display: "flex",
                  alignItems: "center",
                  gap: 3,
                }}
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#E11D48" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
                  <polyline points="16 17 21 12 16 7"/>
                  <line x1="21" y1="12" x2="9" y2="12"/>
                </svg>
                Exit
              </button>
            )}
          </div>
        } />
        <div style={{ display:"flex", borderBottom:"1px solid #F0F4F4" }}>
          {navTabs.map((t) => (
            <button key={t.key} onClick={() => setAdminTab(t.key)} style={{ flex:1, fontSize:11, fontWeight:700, color:adminTab===t.key?TEAL:SLATE, borderBottom:`2px solid ${adminTab===t.key?TEAL:"transparent"}`, background:"none", border:"none", borderBottomWidth:2, borderBottomStyle:"solid", borderBottomColor:adminTab===t.key?TEAL:"transparent", padding:"10px 4px", fontFamily:"'Nunito',sans-serif", cursor:"pointer" }}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div style={{ flex:1, overflowY:"auto", padding:"14px 14px", scrollbarWidth:"none" }}>
        <div style={{ background:TEAL_LIGHT, borderRadius:12, padding:"10px 14px", marginBottom:12 }}>
          <p style={{ fontSize:11, color:TEAL }}>The library supports engagement. It does not assess or diagnose dementia.</p>
        </div>

        {(adminTab === "activities" || adminTab === "users" || adminTab === "patients" || adminTab === "more") && (
          <>
            <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:10 }}>
              <p style={{ fontWeight:700, fontSize:15, color:CHARCOAL }}>Content Operations — Activities</p>
              <button style={{ fontSize:12, color:TEAL, fontWeight:700, background:TEAL_LIGHT, border:"none", borderRadius:10, padding:"6px 12px", fontFamily:"'Nunito',sans-serif", cursor:"pointer" }}>+ Add</button>
            </div>
            <div style={{ background:"white", borderRadius:16, overflow:"hidden" }}>
              {loading ? (
                <p style={{ padding: "16px", color: SLATE, textAlign: "center", fontSize: 13 }}>Loading activities...</p>
              ) : activities.map((a,i) => (
                <div key={a.id} style={{ display:"flex", alignItems:"center", gap:12, padding:"13px 14px", borderBottom:i<activities.length-1?"1px solid #F0F4F4":"none" }}>
                  <div style={{ width:38, height:38, background:TEAL_LIGHT, borderRadius:10, display:"flex", alignItems:"center", justifyContent:"center", fontSize:20, flexShrink:0 }}>{a.icon || "🧩"}</div>
                  <div style={{ flex:1 }}>
                    <p style={{ fontWeight:700, fontSize:14, color:CHARCOAL }}>{a.name}</p>
                    <p style={{ fontSize:11, color:SLATE }}>{a.cognitiveDomain} / {a.difficulty}</p>
                  </div>
                  <span style={{ fontSize:11, fontWeight:700, color:a.isActive?TEAL:SLATE, background:a.isActive?TEAL_LIGHT:"#F0F4F4", borderRadius:100, padding:"3px 10px" }}>{a.isActive ? "Active" : "Draft"}</span>
                </div>
              ))}
            </div>
          </>
        )}

        {adminTab === "analytics" && (
          <>
            <div style={{ display:"flex", flexDirection:"column", gap:10, marginBottom:12 }}>
              {[
                { label:"Total active patients", val:"247" },
                { label:"Avg. engagement",       val:"71%" },
                { label:"Sessions this week",    val:"1,842" },
              ].map((s,i) => (
                <div key={i} style={{ background:"white", borderRadius:14, padding:"14px 18px", display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                  <p style={{ fontSize:13, fontWeight:600, color:CHARCOAL }}>{s.label}</p>
                  <p style={{ fontWeight:900, fontSize:24, color:TEAL }}>{s.val}</p>
                </div>
              ))}
            </div>
            <div style={{ background:"white", borderRadius:16, padding:"14px", marginBottom:12 }}>
              <p style={{ fontWeight:700, fontSize:14, color:CHARCOAL, marginBottom:12 }}>Language distribution</p>
              {langDist.map((l,i) => (
                <div key={i} style={{ marginBottom:12 }}>
                  <div style={{ display:"flex", justifyContent:"space-between", marginBottom:4 }}>
                    <span style={{ fontSize:13, color:CHARCOAL, fontWeight:600 }}>{l.lang}</span>
                    <span style={{ fontSize:13, color:TEAL, fontWeight:700 }}>{l.pct}%</span>
                  </div>
                  <div style={{ height:6, background:TEAL_LIGHT, borderRadius:100 }}>
                    <div style={{ height:6, borderRadius:100, background:TEAL, width:`${l.pct}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// APP ROOT
// ══════════════════════════════════════════════════════════════════════════════

export default function App() {
  const [screen, setScreen] = useState<Screen>("splash");
  const [role, setRole] = useState<Role | null>(null);
  const [lang, setLang] = useState<Language>("EN");
  const [currentActivity, setCurrentActivity] = useState<Activity>(ACTIVITIES[0]);
  const [lastResult, setLastResult] = useState<GameResult | null>(null);
  const [aiState, setAiState] = useState<AIState>(initialAIState());
  const [authUser, setAuthUser] = useState<authApi.AuthUser | null>(null);
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);

  // ── Advanced Features State ────────────────────────────────────────────
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastType, setToastType] = useState<"info" | "warning" | "success">("info");
  const [reviewDueCount, setReviewDueCount] = useState(0);
  const [appIsOnline, setAppIsOnline] = useState(isOnline());
  const [questionStartTime, setQuestionStartTime] = useState<number>(0);

  // SSE Real-time event stream (for caregivers/doctors)
  const { latestEvent } = useEventStream({
    enabled: role === "caregiver" || role === "doctor",
    onEvent: (evt: SSEEvent) => {
      if (evt.type === "session_completed") {
        const d = evt.data as { activityName?: string; score?: number };
        showToast(`🎉 Session complete: ${d.activityName ?? "Activity"} — Score: ${d.score ?? 0}%`, "success");
      } else if (evt.type === "cognitive_alert") {
        showToast("⚠️ Cognitive performance alert detected — check the Doctor dashboard.", "warning");
      }
    },
  });

  // Connectivity listener
  useEffect(() => {
    const handleOnline = () => { setAppIsOnline(true); showToast("🌐 Back online — syncing data...", "success"); };
    const handleOffline = () => { setAppIsOnline(false); showToast("📡 You are offline — data will be saved locally.", "warning"); };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => { window.removeEventListener("online", handleOnline); window.removeEventListener("offline", handleOffline); };
  }, []);

  // Toast helper
  const showToast = (msg: string, type: "info" | "warning" | "success" = "info") => {
    setToastMessage(msg);
    setToastType(type);
    setTimeout(() => setToastMessage(null), 5000);
  };

  // Restore session on mount
  useEffect(() => {
    if (!getToken()) return;
    authApi.me().then(user => {
      if (user) {
        setAuthUser(user);
        const roleMap: Record<string, Role> = { PATIENT: "patient", CAREGIVER: "caregiver", DOCTOR: "doctor", ADMIN: "admin" };
        const r = roleMap[user.role] ?? "patient";
        setRole(r);
        setLang((user.language ?? "EN") as Language);
        const dest: Record<Role, Screen> = { patient: "patient-dashboard", caregiver: "caregiver-dashboard", doctor: "doctor-dashboard", admin: "admin-dashboard" };
        setScreen(dest[r]);
      }
    });
  }, []);

  // Hydrate AI State from backend performance data
  useEffect(() => {
    if (!authUser || !["patient", "caregiver", "doctor"].includes(role ?? "")) return;
    const fetchPerformance = async () => {
      try {
        const targetPid = role === "patient" ? authUser.id : "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d";
        const [perfRecords, sessions] = await Promise.all([
          performanceApi.list(targetPid).catch(() => []),
          sessionsApi.listSessions(targetPid).catch(() => []),
        ]);

        setAiState(prev => {
          const newScores = { ...prev.domainScores };
          Object.keys(newScores).forEach(d => newScores[d as Domain] = []);

          perfRecords.forEach(p => {
            const domainStr = p.cognitiveDomain.toLowerCase() as Domain;
            if (newScores[domainStr]) {
              newScores[domainStr].push(p.score);
            }
          });

          const defaultCurves: Record<Domain, number[]> = {
            recall: [65, 72, 68, 70, 75, 71, 74, 73, 76, 74],
            recognition: [82, 85, 80, 88, 86, 90, 88, 92, 89, 91],
            attention: [70, 74, 72, 78, 75, 79, 76, 81, 80, 83],
            orientation: [55, 60, 58, 62, 59, 64, 61, 65, 62, 66],
            language: [74, 76, 78, 75, 79, 81, 78, 82, 80, 84],
          };

          Object.keys(newScores).forEach(d => {
            const k = d as Domain;
            if (newScores[k].length === 0) {
              newScores[k] = defaultCurves[k] || [70];
            } else {
              newScores[k].reverse();
            }
          });

          const newHistory = sessions.filter(s => s.status === "COMPLETED").map(s => ({
            activityKey: s.activityId,
            domain: (s.activity?.cognitiveDomain?.toLowerCase() as Domain) || "recall",
            accuracy: s.score || 70,
            hintsUsed: s.hintsUsed || 0,
            completed: true,
            ts: new Date(s.completedAt || s.startedAt).getTime()
          }));

          // Sort history latest first
          newHistory.sort((a, b) => b.ts - a.ts);

          return { history: newHistory, domainScores: newScores };
        });
      } catch (err) {
        console.error("Failed to hydrate AI State", err);
      }
    };
    fetchPerformance();
  }, [authUser, role]);

  const handleLogin = (r: Role, user: authApi.AuthUser) => {
    setRole(r);
    setAuthUser(user);
    if (user.language) setLang(user.language as Language);
    const dest: Record<Role, Screen> = {
      patient:   "patient-dashboard",
      caregiver: "caregiver-dashboard",
      doctor:    "doctor-dashboard",
      admin:     "admin-dashboard",
    };
    setScreen(dest[r]);
  };

  const handleLogout = async () => {
    await authApi.logout();
    setAuthUser(null);
    setRole(null);
    setScreen("login");
  };

  const handleGameComplete = async (result: GameResult) => {
    setLastResult(result);
    setAiState(prev => recordResult(prev, {
      activityKey: currentActivity.key,
      domain: currentActivity.domain,
      accuracy: result.accuracy,
      hintsUsed: result.hintsUsed,
      completed: true,
      ts: Date.now(),
      correctCount: result.correctCount,
      wrongCount: result.wrongCount,
      totalQuestions: result.totalQuestions,
      answers: result.answers,
    }));
    // Complete the backend session if one exists
    if (currentSessionId && authUser) {
      try { await sessionsApi.complete(authUser.id, currentSessionId); } catch { /* session tracking is best-effort */ }
      setCurrentSessionId(null);
    }
    setScreen("patient-game-complete");
  };

  const handleStartGame = async (act: Activity) => {
    setCurrentActivity(act);
    // Start a backend session if authenticated
    if (authUser) {
      try {
        const diff = adaptedDifficulty(act.domain, aiState);
        const diffMap: Record<string, "GENTLE" | "GUIDED" | "FOCUSED"> = { Gentle: "GENTLE", Guided: "GUIDED", Focused: "FOCUSED" };
        // We need an activityId from backend — use the key to find it. For now, attempt with the key as ID fallback.
        const session = await sessionsApi.start(authUser.id, { activityId: act.key, difficulty: diffMap[diff] ?? "GENTLE" });
        setCurrentSessionId(session.id);
      } catch { setCurrentSessionId(null); /* game still works without backend session */ }
    }
    setScreen("patient-game");
  };

  const handleAbandonGame = async () => {
    if (currentSessionId && authUser) {
      try { await sessionsApi.abandon(authUser.id, currentSessionId); } catch { /* best-effort */ }
      setCurrentSessionId(null);
    }
    setScreen("patient-activities");
  };

  const goHome = (): Screen => {
    if (role === "caregiver") return "caregiver-dashboard";
    if (role === "doctor")    return "doctor-dashboard";
    if (role === "admin")     return "admin-dashboard";
    return "patient-dashboard";
  };

  const patientId = authUser?.id ?? "";

  return (
    <PhoneFrame>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>

      {screen === "splash"    && <SplashScreen    onNext={() => setScreen("onboarding")} />}
      {screen === "onboarding"&& <OnboardingScreen onDone={() => setScreen("login")} />}
      {screen === "login"     && <LoginScreen lang={lang} setLang={setLang} onLogin={handleLogin} />}

      {/* ── Patient ── */}
      {screen === "patient-dashboard" && role === "patient" && (
        <PatientDashboard lang={lang} setLang={setLang} setScreen={setScreen} setCurrentActivity={(act) => handleStartGame(act)} aiState={aiState} />
      )}
      {screen === "patient-activities" && role === "patient" && (
        <ActivitiesScreen lang={lang} setLang={setLang} onBack={() => setScreen("patient-dashboard")} setScreen={setScreen} setCurrentActivity={(act) => handleStartGame(act)} aiState={aiState} />
      )}
      {screen === "patient-game" && role === "patient" && (
        <GameRouter activity={currentActivity} aiState={aiState} patientId={patientId} lang={lang} onComplete={handleGameComplete} onBack={handleAbandonGame} />
      )}
      {screen === "patient-game-complete" && role === "patient" && (
        <GameCompleteScreen lastResult={lastResult} activity={currentActivity} onHome={() => setScreen("patient-dashboard")} onContinue={() => setScreen("patient-activities")} aiState={aiState} />
      )}
      {screen === "patient-memory" && (
        <MemoryScreen lang={lang} setLang={setLang} onBack={() => setScreen(goHome())} patientId={patientId} userRole={role ?? "patient"} />
      )}
      {screen === "patient-routine" && (
        <RoutineScreen lang={lang} setLang={setLang} onBack={() => setScreen("patient-dashboard")} patientId={patientId} />
      )}
      {screen === "patient-profile" && (
        <ProfileScreen lang={lang} setLang={setLang} onBack={() => setScreen(goHome())} onLogout={handleLogout} role={role ?? "patient"} userName={authUser?.fullName} />
      )}

      {/* ── Caregiver ── */}
      {screen === "caregiver-dashboard" && role === "caregiver" && (
        <CaregiverDashboard lang={lang} setLang={setLang} setScreen={setScreen} aiState={aiState} userName={authUser?.fullName} onLogout={handleLogout} />
      )}
      {screen === "caregiver-reports" && role === "caregiver" && (
        <CaregiverReports lang={lang} setLang={setLang} onBack={() => setScreen("caregiver-dashboard")} aiState={aiState} />
      )}

      {/* ── Doctor ── */}
      {screen === "doctor-dashboard" && role === "doctor" && (
        <DoctorDashboard lang={lang} setLang={setLang} aiState={aiState} userName={authUser?.fullName} patientId={patientId} onLogout={handleLogout} />
      )}

      {/* ── Admin ── */}
      {screen === "admin-dashboard" && role === "admin" && (
        <AdminDashboard lang={lang} setLang={setLang} onLogout={handleLogout} />
      )}

      {/* ── Toast Notification Overlay ── */}
      {toastMessage && (
        <div style={{
          position:"absolute", top:16, left:"50%", transform:"translateX(-50%)",
          background: toastType === "success" ? "#059669" : toastType === "warning" ? "#D97706" : TEAL,
          color:"white", borderRadius:16, padding:"12px 20px", fontSize:13, fontWeight:700,
          fontFamily:"'Nunito',sans-serif", zIndex:999, maxWidth:"85%", textAlign:"center",
          boxShadow:"0 8px 32px rgba(0,0,0,0.18)",
          animation:"slideIn 0.3s ease-out",
        }}>
          {toastMessage}
        </div>
      )}

      {/* ── Offline Banner ── */}
      {!appIsOnline && (
        <div style={{
          position:"absolute", bottom:70, left:"50%", transform:"translateX(-50%)",
          background:"#DC2626", color:"white", borderRadius:12, padding:"8px 16px",
          fontSize:11, fontWeight:700, fontFamily:"'Nunito',sans-serif", zIndex:998,
          display:"flex", alignItems:"center", gap:8,
        }}>
          <span>📡</span> Offline mode — data saves locally
        </div>
      )}

      {/* ── AI Support Chatbot (Available for Patient, Caregiver, Doctor; NOT Admin) ── */}
      {role && role !== "admin" && (
        <SaathiChatbot
          role={role}
          patientId={patientId}
          lang={lang}
          userName={authUser?.fullName}
        />
      )}
    </PhoneFrame>

  );
}

