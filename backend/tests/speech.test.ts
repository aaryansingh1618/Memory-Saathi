import { describe, expect, it } from "vitest";

function cleanTranscript(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,\/#!$%\^&\*;:{}=\-_`~()?"'–—]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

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

const ORDINAL_MAP: Record<string, number> = {
  "1": 0, "one": 0, "first": 0, "1st": 0, "option 1": 0, "option one": 0, "choice 1": 0, "number 1": 0, "pehla": 0, "pehla option": 0, "pehla wala": 0, "ek": 0, "ek number": 0,
  "2": 1, "two": 1, "second": 1, "2nd": 1, "option 2": 1, "option two": 1, "choice 2": 1, "number 2": 1, "dusra": 1, "doosra": 1, "dusra option": 1, "doosra option": 1, "dusra wala": 1, "do": 1, "do number": 1,
  "3": 2, "three": 2, "third": 2, "3rd": 2, "option 3": 2, "option three": 2, "choice 3": 2, "number 3": 2, "teesra": 2, "teesra option": 2, "teesra wala": 2, "teen": 2, "teen number": 2,
  "4": 3, "four": 3, "fourth": 3, "4th": 3, "option 4": 3, "option four": 3, "choice 4": 3, "number 4": 3, "chautha": 3, "chautha option": 3, "chautha wala": 3, "char": 3, "char number": 3,
};

function findBestMatch(
  transcript: string,
  options: string[]
): { match: string; score: number; index: number } | null {
  if (!transcript || !options || options.length === 0) return null;
  const cleanedInput = cleanTranscript(transcript);
  if (!cleanedInput) return null;

  // Ordinal check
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

    if (cleanedInput === cleanedOpt) {
      return { match: option, score: 1.0, index: idx };
    }

    if (cleanedInput.includes(cleanedOpt) || cleanedOpt.includes(cleanedInput)) {
      const score = Math.min(cleanedInput.length, cleanedOpt.length) / Math.max(cleanedInput.length, cleanedOpt.length);
      const boosted = 0.65 + score * 0.35;
      if (boosted > highestScore) {
        highestScore = boosted;
        bestMatch = option;
        bestIndex = idx;
      }
    }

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

    const inputWords = cleanedInput.split(" ").filter((w) => w.length > 1);
    const optWords = cleanedOpt.split(" ").filter((w) => w.length > 1);

    const expandedOptWords = new Set<string>(optWords);
    for (const w of optWords) {
      for (const [, syns] of Object.entries(SYNONYM_MAP)) {
        if (syns.includes(w)) {
          syns.forEach((s) => expandedOptWords.add(s));
        }
      }
      if (w === "dr") expandedOptWords.add("doctor");
      if (w === "doctor") expandedOptWords.add("dr");
    }

    const matchedTokens = inputWords.filter((w) => expandedOptWords.has(w));
    if (matchedTokens.length > 0) {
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

describe("Voice Interaction: Enhanced Speech Matching Engine", () => {
  const familyOptions = [
    "Rahul — Son",
    "Dr. Deepak — Doctor",
    "Suresh — Husband",
    "Mohan — Uncle",
  ];

  it("handles exact match", () => {
    const res = findBestMatch("Rahul — Son", familyOptions);
    expect(res).not.toBeNull();
    expect(res?.match).toBe("Rahul — Son");
    expect(res?.score).toBe(1.0);
  });

  it("matches spoken first name 'Rahul' to option 'Rahul — Son'", () => {
    const res = findBestMatch("rahul", familyOptions);
    expect(res).not.toBeNull();
    expect(res?.match).toBe("Rahul — Son");
    expect(res?.score).toBeGreaterThanOrEqual(0.7);
  });

  it("matches spoken first name 'Deepak' to 'Dr. Deepak — Doctor'", () => {
    const res = findBestMatch("deepak", familyOptions);
    expect(res).not.toBeNull();
    expect(res?.match).toBe("Dr. Deepak — Doctor");
  });

  it("matches 'Doctor Deepak' to 'Dr. Deepak — Doctor'", () => {
    const res = findBestMatch("Doctor Deepak", familyOptions);
    expect(res).not.toBeNull();
    expect(res?.match).toBe("Dr. Deepak — Doctor");
  });

  it("matches spoken Hindi synonym 'Beta' to 'Rahul — Son'", () => {
    const res = findBestMatch("beta", familyOptions);
    expect(res).not.toBeNull();
    expect(res?.match).toBe("Rahul — Son");
  });

  it("matches spoken Hindi synonym 'Pati' to 'Suresh — Husband'", () => {
    const res = findBestMatch("yeh mere pati hain", familyOptions);
    expect(res).not.toBeNull();
    expect(res?.match).toBe("Suresh — Husband");
  });

  it("matches spoken ordinals like 'Option 2' to 'Dr. Deepak — Doctor'", () => {
    const res = findBestMatch("option 2", familyOptions);
    expect(res).not.toBeNull();
    expect(res?.match).toBe("Dr. Deepak — Doctor");
    expect(res?.index).toBe(1);
  });

  it("matches spoken Hindi ordinal 'doosra' or 'do number' to option 2", () => {
    const res = findBestMatch("doosra option", familyOptions);
    expect(res).not.toBeNull();
    expect(res?.match).toBe("Dr. Deepak — Doctor");
    expect(res?.index).toBe(1);
  });

  it("matches spoken Hindi ordinal 'pehla' to option 1", () => {
    const res = findBestMatch("pehla wala", familyOptions);
    expect(res).not.toBeNull();
    expect(res?.match).toBe("Rahul — Son");
    expect(res?.index).toBe(0);
  });

  it("matches natural spoken phrases like 'I think it is Deepak'", () => {
    const res = findBestMatch("I think it is Deepak", familyOptions);
    expect(res).not.toBeNull();
    expect(res?.match).toBe("Dr. Deepak — Doctor");
  });

  it("returns null when spoken phrase does not match any options", () => {
    const res = findBestMatch("flying airplane to moon", familyOptions);
    expect(res).toBeNull();
  });
});
