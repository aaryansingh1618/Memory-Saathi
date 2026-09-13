import { ActivityDifficulty, MemoryType } from "@prisma/client";
import { getEnv } from "../config/env.js";
import prisma from "../config/prisma.js";
import { AppError } from "../utils/errors.js";

export interface GeneratedQuestion {
  id: string;
  activityKey: string;
  question: string;
  options: string[];
  correctAnswer: string;
  hint?: string;
  face?: string;
  clue?: string;
  mediaUrl?: string | null;
  metadata?: Record<string, unknown>;
  source: "gemini" | "memory_bank_synthesis";
}

interface GenerateParams {
  patientId: string;
  activityKey: string;
  difficulty?: ActivityDifficulty;
  language?: string;
  count?: number;
}

const DEFAULT_PEOPLE = [
  { name: "Rahul", relationship: "Son", clue: "Your son who visits every weekend with sweets.", face: "👨" },
  { name: "Meena", relationship: "Daughter", clue: "Your daughter who calls you every evening.", face: "👩" },
  { name: "Suresh", relationship: "Husband", clue: "Your partner who shared decades of memories.", face: "👴" },
  { name: "Dr. Deepak", relationship: "Doctor", clue: "The caring doctor who checks your health monthly.", face: "👨‍⚕️" },
  { name: "Radha", relationship: "Neighbour", clue: "Your friendly neighbour next door.", face: "👵" },
];

const DEFAULT_ROUTINES = [
  "Morning tea & Breakfast",
  "Medication",
  "Gentle morning walk",
  "MemorySaathi session",
  "Lunch",
  "Afternoon rest",
  "Evening garden walk",
  "Dinner with family",
];

export async function generateGameQuestions(params: GenerateParams): Promise<GeneratedQuestion[]> {
  const { patientId, activityKey, difficulty = "GUIDED", language = "EN", count = 4 } = params;

  // 1. Fetch patient memories & routines (with offline database resiliency)
  let patient: any = null;
  let memories: any[] = [];
  let routines: any[] = [];
  let isDbOffline = false;

  try {
    const [fetchedPatient, fetchedMemories, fetchedRoutines] = await Promise.all([
      prisma.user.findUnique({
        where: { id: patientId },
        include: { patientProfile: true },
      }),
      prisma.memory.findMany({
        where: { patientId },
        orderBy: { createdAt: "desc" },
      }),
      prisma.routine.findMany({
        where: { patientId, isActive: true },
        orderBy: { timeOfDay: "asc" },
      }),
    ]);
    patient = fetchedPatient;
    memories = fetchedMemories;
    routines = fetchedRoutines;
  } catch (err: any) {
    if (err?.message?.includes("Can't reach database") || err?.name?.includes("PrismaClientInitializationError") || patientId.startsWith("demo-")) {
      isDbOffline = true;
      patient = { id: patientId, fullName: "Priya Sharma" };
    } else {
      throw err;
    }
  }

  if (!patient && !patientId.startsWith("demo-") && !isDbOffline) {
    throw AppError.notFound("Patient not found");
  }

  const patientName = patient?.fullName || "Priya Sharma";

  const env = getEnv();
  const geminiApiKey = env.GEMINI_API_KEY || process.env.GEMINI_API_KEY;

  // 2. If Gemini API Key is available, try generating via Gemini
  if (geminiApiKey) {
    try {
      const questions = await callGemini({
        apiKey: geminiApiKey,
        patientName,
        activityKey,
        difficulty,
        language,
        count,
        memories,
        routines,
      });

      if (questions && questions.length > 0) {
        return questions;
      }
    } catch (err) {
      console.warn("[AIService] Gemini API generation failed, falling back to Memory Bank synthesis:", err);
    }
  }

  // 3. Smart Memory Bank Synthesis Fallback
  return synthesizeFromMemoryBank({
    patientName: patient.fullName,
    activityKey,
    difficulty,
    language,
    count,
    memories,
    routines,
  });
}

/**
 * Calls Google Gemini REST API to dynamically generate questions
 */
async function callGemini(args: {
  apiKey: string;
  patientName: string;
  activityKey: string;
  difficulty: ActivityDifficulty;
  language: string;
  count: number;
  memories: Array<{ title: string; relationship?: string | null; description?: string | null; type: MemoryType }>;
  routines: Array<{ title: string; description?: string | null }>;
}): Promise<GeneratedQuestion[] | null> {
  const { apiKey, patientName, activityKey, difficulty, language, count, memories, routines } = args;

  const memorySummary = memories.length > 0
    ? memories.map(m => `- [${m.type}] ${m.title} (${m.relationship || "Relation"}): ${m.description || ""}`).join("\n")
    : "No explicit memories registered yet.";

  const routineSummary = routines.length > 0
    ? routines.map(r => `- ${r.title}`).join("\n")
    : "Standard daily routine.";

  const prompt = `
You are an expert geriatric cognitive neurorehabilitation AI for MemorySaathi.
Generate ${count} cognitive stimulation game questions for elderly patient "${patientName}".

Game Activity: "${activityKey}"
Difficulty: ${difficulty} (GENTLE = simpler cues & 3 options; GUIDED = 4 options; FOCUSED = slightly subtler cues & 4 options)
Language: ${language}

Patient's Memory Bank context:
${memorySummary}

Patient's Daily Routines:
${routineSummary}

Rules:
1. Every question MUST be empathetic, warm, and supportive (never anxiety-inducing).
2. For "family-recall" or "who-is-this", directly use real names/relationships from the Memory Bank.
3. For "daily-orientation" or "routine-next", reference their daily life and present time grounding.
4. Output MUST be a valid JSON array of question objects without markdown formatting or code fences:
[
  {
    "id": "gen-1",
    "activityKey": "${activityKey}",
    "question": "Question text...",
    "options": ["Option A", "Option B", "Option C", "Option D"],
    "correctAnswer": "Option A",
    "hint": "Gentle supportive hint...",
    "face": "👩",
    "clue": "Optional story clue about this person or memory"
  }
]
`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.4,
        topK: 40,
        topP: 0.95,
        maxOutputTokens: 2048,
      },
    }),
  });

  if (!response.ok) {
    throw new Error(`Gemini API error ${response.status}: ${await response.text()}`);
  }

  const data = (await response.json()) as any;
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) return null;

  // Clean json output (remove markdown fences if any)
  const cleaned = rawText.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
  const parsed = JSON.parse(cleaned) as Array<Partial<GeneratedQuestion>>;

  return parsed.map((item, idx) => ({
    id: item.id || `gemini-${idx + 1}`,
    activityKey,
    question: item.question || `Question ${idx + 1}`,
    options: item.options && item.options.length >= 2 ? item.options : ["Option 1", "Option 2", "Option 3", "Option 4"],
    correctAnswer: item.correctAnswer || (item.options ? item.options[0] : "Option 1"),
    hint: item.hint || "Take your time — there is no rush.",
    face: item.face || "👤",
    clue: item.clue || undefined,
    source: "gemini" as const,
  }));
}

/**
 * Intelligent Memory Bank Synthesis Engine
 * Synthesizes personalized questions from real patient memories, relationships, and routines
 */
function synthesizeFromMemoryBank(args: {
  patientName: string;
  activityKey: string;
  difficulty: ActivityDifficulty;
  language: string;
  count: number;
  memories: Array<{ id: string; title: string; relationship?: string | null; description?: string | null; type: MemoryType; imageUrl?: string | null }>;
  routines: Array<{ id: string; title: string; description?: string | null }>;
}): GeneratedQuestion[] {
  const { activityKey, difficulty, count, memories, routines } = args;

  const peopleMemories = memories.filter(m => m.type === "PEOPLE");
  const mappedPeople = peopleMemories.map(m => ({
    name: m.title,
    relationship: m.relationship || "Family Member",
    clue: m.description || `Your beloved ${m.relationship || "relative"} who cares deeply for you.`,
    face: m.relationship?.toLowerCase().includes("son") ? "👨"
        : m.relationship?.toLowerCase().includes("daughter") ? "👩"
        : m.relationship?.toLowerCase().includes("husband") ? "👴"
        : m.relationship?.toLowerCase().includes("doctor") ? "👨‍⚕️"
        : "👤",
    imageUrl: m.imageUrl,
  }));

  const people = [...mappedPeople];
  const existingNames = new Set(people.map(p => p.name.toLowerCase()));
  for (const def of DEFAULT_PEOPLE) {
    if (!existingNames.has(def.name.toLowerCase())) {
      people.push({ ...def, imageUrl: null });
    }
  }

  const routineList = routines.length >= 3
    ? routines.map(r => r.title)
    : DEFAULT_ROUTINES;

  const numOptions = difficulty === "GENTLE" ? 3 : 4;

  if (activityKey === "family-recall") {
    return people.slice(0, count).map((person, idx) => {
      const correct = `${person.name} (${person.relationship})`;
      const otherPeople = people.filter(p => p.name !== person.name);
      const distractors = otherPeople
        .map(p => `${p.name} (${p.relationship})`)
        .slice(0, numOptions - 1);

      // Ensure enough distractors
      while (distractors.length < numOptions - 1) {
        distractors.push(`Relative ${distractors.length + 1}`);
      }

      const options = shuffle([correct, ...distractors]);
      return {
        id: `synth-recall-${idx + 1}`,
        activityKey,
        question: "Who is this family member?",
        options,
        correctAnswer: correct,
        hint: `Hint: Think of your ${person.relationship}.`,
        face: person.face,
        clue: person.clue,
        mediaUrl: person.imageUrl,
        source: "memory_bank_synthesis",
      };
    });
  }

  if (activityKey === "who-is-this") {
    return people.slice(0, count).map((person, idx) => {
      const correct = `${person.name} — ${person.relationship}`;
      const otherPeople = people.filter(p => p.name !== person.name);
      const distractors = otherPeople
        .map(p => `${p.name} — ${p.relationship}`)
        .slice(0, numOptions - 1);

      while (distractors.length < numOptions - 1) {
        distractors.push(`Friend — Companion ${distractors.length + 1}`);
      }

      const options = shuffle([correct, ...distractors]);
      return {
        id: `synth-who-${idx + 1}`,
        activityKey,
        question: "Who is this person?",
        options,
        correctAnswer: correct,
        hint: `Clue: ${person.clue}`,
        face: person.face,
        clue: person.clue,
        mediaUrl: person.imageUrl,
        source: "memory_bank_synthesis",
      };
    });
  }

  if (activityKey === "daily-orientation") {
    const today = new Date();
    const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const currentDay = days[today.getDay()];
    const currentHour = today.getHours();
    const timeOfDay = currentHour < 12 ? "Morning" : currentHour < 17 ? "Afternoon" : currentHour < 21 ? "Evening" : "Night";

    const nextRoutineItem = routineList[0] || "Activity session";

    const qList: GeneratedQuestion[] = [
      {
        id: "synth-orient-1",
        activityKey,
        question: "What day is it today?",
        options: shuffle([currentDay, ...days.filter(d => d !== currentDay).slice(0, numOptions - 1)]),
        correctAnswer: currentDay,
        hint: "Look toward the morning calendar.",
        face: "🗓️",
        source: "memory_bank_synthesis",
      },
      {
        id: "synth-orient-2",
        activityKey,
        question: "What time of day is it right now?",
        options: shuffle(["Morning", "Afternoon", "Evening", "Night"].slice(0, numOptions)),
        correctAnswer: timeOfDay,
        hint: "Notice the sunlight outside the window.",
        face: "☀️",
        source: "memory_bank_synthesis",
      },
      {
        id: "synth-orient-3",
        activityKey,
        question: "Where are you feeling comfortable right now?",
        options: shuffle(["Home", "Hospital", "Market", "Community Hall"].slice(0, numOptions)),
        correctAnswer: "Home",
        hint: "You are in your peaceful, familiar surroundings.",
        face: "🏡",
        source: "memory_bank_synthesis",
      },
      {
        id: "synth-orient-4",
        activityKey,
        question: "What is a peaceful routine activity for you today?",
        options: shuffle([nextRoutineItem, "Long marathon", "Office meeting", "Heavy lifting"].slice(0, numOptions)),
        correctAnswer: nextRoutineItem,
        hint: `Your schedule has: ${nextRoutineItem}.`,
        face: "🌿",
        source: "memory_bank_synthesis",
      },
    ];

    return qList.slice(0, count);
  }

  if (activityKey === "routine-next") {
    const qs: GeneratedQuestion[] = [];
    for (let i = 0; i < Math.min(count, routineList.length - 1); i++) {
      const current = routineList[i];
      const next = routineList[i + 1];
      const otherRoutines = routineList.filter(r => r !== next && r !== current);
      const distractors = otherRoutines.slice(0, numOptions - 1);
      while (distractors.length < numOptions - 1) {
        distractors.push("Quiet rest");
      }

      qs.push({
        id: `synth-routine-${i + 1}`,
        activityKey,
        question: `After "${current}", what routine activity comes next?`,
        options: shuffle([next, ...distractors]),
        correctAnswer: next,
        hint: `Think of what you usually do after ${current}.`,
        face: "⏰",
        source: "memory_bank_synthesis",
      });
    }
    return qs;
  }

  // Generic cognitive recall fallback
  return Array.from({ length: count }).map((_, idx) => ({
    id: `synth-gen-${idx + 1}`,
    activityKey,
    question: `Cognitive memory exercise ${idx + 1}`,
    options: ["Option A", "Option B", "Option C", "Option D"].slice(0, numOptions),
    correctAnswer: "Option A",
    hint: "Take your time and breathe gently.",
    face: "🧠",
    source: "memory_bank_synthesis",
  }));
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// ══════════════════════════════════════════════════════════════════════════════
// ROLE-AWARE AI CHATBOT COMPANION (Patient / Caregiver / Doctor)
// ══════════════════════════════════════════════════════════════════════════════

export interface ChatParams {
  patientId?: string;
  role: "PATIENT" | "CAREGIVER" | "DOCTOR";
  message: string;
  language?: string;
  history?: Array<{ sender: "user" | "bot"; text: string }>;
}

export interface ChatResult {
  reply: string;
  suggestedQuestions: string[];
  source: "gemini" | "knowledge_engine";
}

export async function generateChatResponse(params: ChatParams): Promise<ChatResult> {
  const { role, message, language = "EN", history = [] } = params;
  const env = getEnv();

  // 1. Try Gemini if API key is present
  if (env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 10) {
    try {
      const geminiReply = await callGeminiChat({
        apiKey: env.GEMINI_API_KEY,
        role,
        message,
        language,
        history,
      });
      if (geminiReply) {
        return {
          reply: geminiReply,
          suggestedQuestions: getRoleDefaultSuggestions(role),
          source: "gemini",
        };
      }
    } catch (err) {
      console.warn("[AIService:Chat] Gemini call failed, using intelligent knowledge engine:", err);
    }
  }

  // 2. High-quality intelligent knowledge engine fallback
  return {
    reply: answerFromKnowledgeEngine(role, message, language),
    suggestedQuestions: getRoleDefaultSuggestions(role),
    source: "knowledge_engine",
  };
}

export function getRoleDefaultSuggestions(role: "PATIENT" | "CAREGIVER" | "DOCTOR"): string[] {
  if (role === "PATIENT") {
    return [
      "Game kaise khele?",
      "Aaj kaunsa din hai?",
      "Mujhe thodi ghabrahat ho rahi hai",
      "Memory bank kya hai?",
    ];
  }
  if (role === "CAREGIVER") {
    return [
      "Sundowning (shaam ki bechaini) me kya kare?",
      "Patient gussa ya zidd kare toh kya kare?",
      "Routine reminder kaise set kare?",
      "Caregiver stress aur burnout se kaise bache?",
    ];
  }
  return [
    "Domain score drop ka interpretation bataye",
    "SM-2 retention decay curve explain kare",
    "Clinical report export kaise kare?",
    "Non-pharmacological CST therapy guidelines",
  ];
}

async function callGeminiChat(args: {
  apiKey: string;
  role: "PATIENT" | "CAREGIVER" | "DOCTOR";
  message: string;
  language: string;
  history: Array<{ sender: "user" | "bot"; text: string }>;
}): Promise<string | null> {
  const { apiKey, role, message, language, history } = args;

  let systemPrompt = "";
  if (role === "PATIENT") {
    systemPrompt = `You are Saathi, an exceptionally kind, warm, respectful, and comforting AI companion for an elderly person who may have mild memory loss or dementia.
Speak with tenderness, warmth, and positivity (in simple Hindi/Hinglish or English based on user's input).
Keep sentences short, clear, and reassuring. Always make them feel safe, cherished, and calm. If they ask about playing games, explain that they can tap any activity card or use the microphone.`;
  } else if (role === "CAREGIVER") {
    systemPrompt = `You are Saathi Caregiver Guide, an expert, compassionate geriatric dementia care consultant for family caregivers and care aids.
Provide empathetic, evidence-based, practical advice on handling dementia symptoms (such as agitation, repetitive questioning, sundowning, wandering, hydration, hygiene, and caregiver burnout).
Offer concrete, actionable tips with patience and compassion.`;
  } else {
    systemPrompt = `You are Saathi Clinical AI Assistant, a concise, clinically informed assistant for physicians, neurologists, and geriatricians.
Assist with interpreting cognitive task performance metrics (Recall, Attention, Recognition, Orientation), explaining the 14-day sliding window drop alerts, SM-2 decay mechanics, and non-pharmacological Cognitive Stimulation Therapy (CST) guidelines.
Always maintain a clinical, professional tone and include the standard reminder that task metrics reflect app engagement rather than formal diagnostic evaluation.`;
  }

  const conversation = history.slice(-4).map(h => `${h.sender === "user" ? "User" : "Saathi"}: ${h.text}`).join("\n");
  const fullPrompt = `${systemPrompt}\n\nLanguage: ${language}\n\nRecent Conversation:\n${conversation}\n\nUser: ${message}\nSaathi:`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: fullPrompt }] }],
      generationConfig: {
        temperature: 0.5,
        maxOutputTokens: 600,
      },
    }),
  });

  if (!response.ok) return null;
  const data = (await response.json()) as any;
  const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  return reply ? reply.trim() : null;
}

function answerFromKnowledgeEngine(
  role: "PATIENT" | "CAREGIVER" | "DOCTOR",
  query: string,
  _language: string
): string {
  const q = query.toLowerCase();

  // ── PATIENT ASSISTANT ──────────────────────────────────────────────────────
  if (role === "PATIENT") {
    if (q.includes("khel") || q.includes("game") || q.includes("play") || q.includes("kaise")) {
      return "Game khelna bohot aasan aur mazedaar hai! Aap screen par 'Activities' me jakar koi bhi game (jaise Family Recall ya Daily Orientation) chun sakte hain. Sawal aane par sahi option par tap karein, ya mic button daba kar bol kar bhi jawab de sakte hain. Bilkul aaram se kheliye!";
    }
    if (q.includes("din") || q.includes("date") || q.includes("samay") || q.includes("time") || q.includes("aaj") || q.includes("today")) {
      const now = new Date();
      const days = ["Ravivar (Sunday)", "Somvar (Monday)", "Mangalvar (Tuesday)", "Budhvar (Wednesday)", "Guruvar (Thursday)", "Shukravar (Friday)", "Shanivar (Saturday)"];
      const dayName = days[now.getDay()];
      const hour = now.getHours();
      const period = hour < 12 ? "Subah (Morning)" : hour < 17 ? "Dopahar (Afternoon)" : hour < 20 ? "Shaam (Evening)" : "Raat (Night)";
      return `Aaj ${dayName} hai, aur abhi ${period} ka suhana waqt hai. Aap apne ghar me bilkul surakshit aur aaram se hain. Paani zaroor pijiye aur muskuraiye!`;
    }
    if (q.includes("ghabrahat") || q.includes("dar") || q.includes("darr") || q.includes("anxious") || q.includes("scared") || q.includes("tension") || q.includes("help")) {
      return "Aap bilkul surakshit hain. Apne dono haath aaram se rakhein aur 3 baar lambi, gehri saans lijiye. Main aapka Memory Saathi hoon, aur aapka parivar aapse bohot pyaar karta hai. Sab kuch theek hai.";
    }
    if (q.includes("family") || q.includes("beta") || q.includes("son") || q.includes("daughter") || q.includes("parivar") || q.includes("pariwar") || q.includes("yaad")) {
      return "Aapka parivar aapse bohot pyaar karta hai. Aap 'Memory Bank' me jakar unki pyaari tasveerein aur yaadein dekh sakte hain. Unka aashirwaad aur prem hamesha aapke saath hai.";
    }
    if (q.includes("kaun") || q.includes("who") || q.includes("app") || q.includes("saathi")) {
      return "Main hoon aapka 'Memory Saathi' — aapka pyaara digital dost! Main aapko yaadein taaza rakhne me, rozaana games khelne me aur khush rehne me madad karta hoon.";
    }
    return "Namaste! Main aapka Memory Saathi hoon. Aapko game khelne me, din samajhne me ya kisi bhi baat me pareshani ho, toh be-jhijhak mujhse puchiye. Main hamesha aapki madad ke liye taiyyar hoon!";
  }

  // ── CAREGIVER ASSISTANT ────────────────────────────────────────────────────
  if (role === "CAREGIVER") {
    if (q.includes("sundown") || q.includes("shaam") || q.includes("evening") || q.includes("restless") || q.includes("chidh")) {
      return `Sundowning (Shaam ki bechaini) ko manage karne ke clinical tips:
1. Sham hone se pehle kamre me acchi roshni (bright light) rakhein taaki parchhaiyan (shadows) na banein.
2. Halka classical ya unka pasandida devotional music play karein.
3. Dopahar 3 baje ke baad chai/coffee bilkul na dein.
4. Shaam ke waqt unhe kisi aasan aur comforting routine me engage karein (jaise MemorySaathi ka Family Recall ya soothing pictures dekhna).`;
    }
    if (q.includes("gussa") || q.includes("agitat") || q.includes("ladai") || q.includes("shout") || q.includes("aggressive")) {
      return `Agitation ya Gusse ke samay 'Validation Therapy' apnaayein:
1. Kabhi behas (argue) ya unhe galat sabit karne ki koshish na karein — dementia me logic se zyada emotion kaam karta hai.
2. Unke darr ko samjhein aur comforting aawaz me bolein: 'Main aapke saath hoon, chinta mat kijiye'.
3. Unka dhyaan kisi aasan activity par divert karein — jaise unki purani pasandida baatein ya ek cup garam doodh/chai.`;
    }
    if (q.includes("repeat") || q.includes("baar baar") || q.includes("wahi") || q.includes("same question")) {
      return `Repetitive Questions handle karne ke tareeqe:
1. Patient sawal baar-baar isliye poochte hain kyunki unhe memory loss se insecurity mehsoos hoti hai.
2. Har baar shanti se chota aur clear jawab dein.
3. Ek simple calendar aur clock unke samne rakhein jisme din aur samay saaf likha ho.`;
    }
    if (q.includes("routine") || q.includes("reminder") || q.includes("dawai") || q.includes("medicine")) {
      return `Routines & Medication:
Aap MemorySaathi ke 'Daily Routines' section me jakar dawai, walking aur naashte ke automated reminders schedule kar sakte hain. App patient ko bol kar (voice reminder) yaad dilayegi.`;
    }
    if (q.includes("burnout") || q.includes("stress") || q.includes("thak") || q.includes("tired") || q.includes("caregiver")) {
      return `Caregiver Burnout ek bohot badi reality hai:
1. Yaad rakhein: agar aap khud theek nahi rahenge, toh patient ki dekhbhal nahi kar paayenge.
2. Roz apne liye kam se kam 30-45 minute nikalein jisme sirf aapka aaram ho.
3. Family aur doston se responsibilities share karein. Zaroorat padne par professional respite support lein.`;
    }
    return "Namaste! Main aapka Caregiver Support Guide hoon. Patient ke behavior (sundowning, agitation, memory loss), daily routine setup, ya caregiver burnout se juda koi bhi sawal pooch sakte hain.";
  }

  // ── DOCTOR ASSISTANT ──────────────────────────────────────────────────────
  if (q.includes("domain") || q.includes("metric") || q.includes("recall") || q.includes("orientation") || q.includes("attention")) {
    return `Cognitive Domain Mapping in MemorySaathi:
• Recall: Hippocampal episodic and semantic memory retrieval tasks.
• Orientation: Temporal, spatial, and circadian awareness.
• Attention: Frontal working memory and perceptual vigilance (visual grid scanning).
• Recognition: Ventral visual pathway processing (facial & relational identification).
Task variations reflect engagement trends, not diagnostic staging.`;
  }
  if (q.includes("sm2") || q.includes("spaced") || q.includes("repetition") || q.includes("decay")) {
    return `SM-2 Spaced Repetition Architecture:
Adapted from SuperMemo SM-2 for geriatric cognitive maintenance:
• Ease factor floor set at 1.3 to prevent frustration loops.
• Intervals: 1 day -> 3 days -> previousInterval * EF (capped at 30 days).
• Accuracy and hesitation speed determine quality rating (0 to 5).`;
  }
  if (q.includes("alert") || q.includes("drop") || q.includes("decline") || q.includes("window")) {
    return `Early Warning Sliding Window Analytics:
Compares the recent 14-day performance average against the preceding 14-day baseline across all 5 domains.
• ≥15% decline triggers LOW alert.
• ≥20% decline triggers MEDIUM alert.
• ≥25% triggers HIGH, and ≥30% triggers CRITICAL alert.
Alerts are observational anomaly flags intended for physician review and clinical discussion.`;
  }
  if (q.includes("export") || q.includes("report") || q.includes("pdf")) {
    return `Clinical Report Export:
Click 'Export report' in the Doctor Dashboard to generate a longitudinal summary report aggregating multi-session accuracy, response latencies, and domain trendlines.`;
  }
  return "Welcome, Doctor. I can assist you with observational domain analytics, SM-2 retention curves, 14-day decline alert interpretations, and non-pharmacological Cognitive Stimulation Therapy (CST) protocols.";
}
