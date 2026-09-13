/**
 * SM-2 Spaced Repetition Algorithm for MemorySaathi
 * 
 * Based on the SuperMemo SM-2 algorithm by Piotr Wozniak.
 * Adapted for elderly cognitive rehabilitation: gentler intervals,
 * wider ease factor range, and supportive scheduling.
 * 
 * Quality ratings (0-5):
 *   0 = Complete blackout
 *   1 = Incorrect, but recalled upon seeing answer
 *   2 = Incorrect, but answer seemed easy to recall
 *   3 = Correct with serious difficulty
 *   4 = Correct after hesitation
 *   5 = Perfect recall
 */

import prisma from "../config/prisma.js";
import { CognitiveDomain } from "@prisma/client";

interface SM2Result {
  easeFactor: number;
  interval: number;
  repetition: number;
  nextReviewAt: Date;
}

/**
 * Core SM-2 calculation — adapted for elderly-friendly intervals
 */
export function calculateSM2(
  quality: number,         // 0–5
  previousEF: number,      // ease factor
  previousInterval: number, // days
  previousRep: number       // consecutive successful reps
): SM2Result {
  // Clamp quality to [0, 5]
  const q = Math.max(0, Math.min(5, Math.round(quality)));

  let ef = previousEF;
  let interval = previousInterval;
  let repetition = previousRep;

  if (q >= 3) {
    // Correct answer
    if (repetition === 0) {
      interval = 1;
    } else if (repetition === 1) {
      interval = 3; // Gentler: 3 days instead of standard 6
    } else {
      interval = Math.round(previousInterval * ef);
    }
    repetition += 1;
  } else {
    // Incorrect — reset
    repetition = 0;
    interval = 1;
  }

  // Update ease factor
  ef = ef + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  ef = Math.max(1.3, ef); // Floor at 1.3

  // Cap interval for elderly patients (max 30 days between reviews)
  interval = Math.min(interval, 30);

  const nextReviewAt = new Date();
  nextReviewAt.setDate(nextReviewAt.getDate() + interval);

  return { easeFactor: ef, interval, repetition, nextReviewAt };
}

/**
 * Converts game accuracy (0-100%) to SM-2 quality rating (0-5)
 */
export function accuracyToQuality(accuracy: number, hintsUsed: number): number {
  if (accuracy >= 95 && hintsUsed === 0) return 5;
  if (accuracy >= 80 && hintsUsed === 0) return 4;
  if (accuracy >= 60) return 3;
  if (accuracy >= 40) return 2;
  if (accuracy >= 20) return 1;
  return 0;
}

/**
 * Record a review for a specific question after the patient answers it
 */
export async function recordReview(
  patientId: string,
  activityKey: string,
  questionId: string,
  domain: CognitiveDomain,
  accuracy: number,
  hintsUsed: number
): Promise<void> {
  const quality = accuracyToQuality(accuracy, hintsUsed);

  const existing = await prisma.reviewCard.findUnique({
    where: {
      patientId_activityKey_questionId: { patientId, activityKey, questionId },
    },
  });

  if (existing) {
    const result = calculateSM2(quality, existing.easeFactor, existing.interval, existing.repetition);
    await prisma.reviewCard.update({
      where: { id: existing.id },
      data: {
        easeFactor: result.easeFactor,
        interval: result.interval,
        repetition: result.repetition,
        nextReviewAt: result.nextReviewAt,
        lastReviewedAt: new Date(),
        lastScore: quality,
      },
    });
  } else {
    const result = calculateSM2(quality, 2.5, 1, 0);
    await prisma.reviewCard.create({
      data: {
        patientId,
        activityKey,
        questionId,
        domain,
        easeFactor: result.easeFactor,
        interval: result.interval,
        repetition: result.repetition,
        nextReviewAt: result.nextReviewAt,
        lastReviewedAt: new Date(),
        lastScore: quality,
      },
    });
  }
}

/**
 * Get number of review cards that are due for a patient
 */
export async function getDueCount(patientId: string): Promise<number> {
  return prisma.reviewCard.count({
    where: {
      patientId,
      nextReviewAt: { lte: new Date() },
    },
  });
}

/**
 * Get due review cards grouped by domain
 */
export async function getDueCards(patientId: string): Promise<{
  total: number;
  byDomain: Record<string, number>;
  cards: Array<{ activityKey: string; questionId: string; domain: string; easeFactor: number; interval: number }>;
}> {
  const cards = await prisma.reviewCard.findMany({
    where: {
      patientId,
      nextReviewAt: { lte: new Date() },
    },
    orderBy: { nextReviewAt: "asc" },
    take: 20, // Limit to avoid overwhelming elderly patients
  });

  const byDomain: Record<string, number> = {};
  for (const card of cards) {
    byDomain[card.domain] = (byDomain[card.domain] || 0) + 1;
  }

  return {
    total: cards.length,
    byDomain,
    cards: cards.map(c => ({
      activityKey: c.activityKey,
      questionId: c.questionId,
      domain: c.domain,
      easeFactor: c.easeFactor,
      interval: c.interval,
    })),
  };
}
