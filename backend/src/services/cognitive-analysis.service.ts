/**
 * Cognitive Decline Early Warning System
 * 
 * Analyzes patient performance trends using a sliding window comparison.
 * When a significant decline is detected in any cognitive domain,
 * a CognitiveAlert is created for doctors and caregivers to review.
 * 
 * DISCLAIMER: This is NOT a clinical diagnostic tool. It reports
 * observed changes in application task performance only.
 */

import prisma from "../config/prisma.js";
import { CognitiveDomain, AlertSeverity } from "@prisma/client";

const WINDOW_DAYS = 14;
const DECLINE_THRESHOLDS: Array<{ minDecline: number; severity: AlertSeverity }> = [
  { minDecline: 30, severity: "CRITICAL" },
  { minDecline: 25, severity: "HIGH" },
  { minDecline: 20, severity: "MEDIUM" },
  { minDecline: 15, severity: "LOW" },
];

const DOMAINS: CognitiveDomain[] = ["RECALL", "RECOGNITION", "ATTENTION", "ORIENTATION", "LANGUAGE"];

interface DeclineResult {
  domain: CognitiveDomain;
  currentAvg: number;
  previousAvg: number;
  declinePercent: number;
  severity: AlertSeverity;
}

/**
 * Analyze a patient's performance after a session completion.
 * Compares the last WINDOW_DAYS against the preceding WINDOW_DAYS.
 * Returns any newly created alerts.
 */
export async function analyzeDecline(patientId: string): Promise<DeclineResult[]> {
  const now = new Date();
  const recentStart = new Date(now);
  recentStart.setDate(recentStart.getDate() - WINDOW_DAYS);

  const previousStart = new Date(recentStart);
  previousStart.setDate(previousStart.getDate() - WINDOW_DAYS);

  const declines: DeclineResult[] = [];

  for (const domain of DOMAINS) {
    // Fetch recent window scores
    const recentRecords = await prisma.performanceRecord.findMany({
      where: {
        patientId,
        cognitiveDomain: domain,
        recordedAt: { gte: recentStart, lte: now },
      },
      select: { score: true },
    });

    // Need at least 3 data points to make a meaningful comparison
    if (recentRecords.length < 3) continue;

    // Fetch previous window scores
    const previousRecords = await prisma.performanceRecord.findMany({
      where: {
        patientId,
        cognitiveDomain: domain,
        recordedAt: { gte: previousStart, lt: recentStart },
      },
      select: { score: true },
    });

    if (previousRecords.length < 3) continue;

    const currentAvg = recentRecords.reduce((s, r) => s + r.score, 0) / recentRecords.length;
    const previousAvg = previousRecords.reduce((s, r) => s + r.score, 0) / previousRecords.length;

    // Calculate decline percentage
    if (previousAvg <= 0) continue;
    const declinePercent = ((previousAvg - currentAvg) / previousAvg) * 100;

    if (declinePercent < DECLINE_THRESHOLDS[DECLINE_THRESHOLDS.length - 1].minDecline) continue;

    // Determine severity
    const threshold = DECLINE_THRESHOLDS.find(t => declinePercent >= t.minDecline);
    if (!threshold) continue;

    // Check if we already created a similar alert in the last 7 days to avoid spamming
    const recentAlert = await prisma.cognitiveAlert.findFirst({
      where: {
        patientId,
        domain,
        createdAt: { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) },
      },
    });

    if (recentAlert) continue;

    // Create the alert
    const domainLabel = domain.charAt(0) + domain.slice(1).toLowerCase();
    await prisma.cognitiveAlert.create({
      data: {
        patientId,
        domain,
        severity: threshold.severity,
        currentAvg: Math.round(currentAvg * 10) / 10,
        previousAvg: Math.round(previousAvg * 10) / 10,
        declinePercent: Math.round(declinePercent * 10) / 10,
        windowDays: WINDOW_DAYS,
        message: `Observed ${domainLabel} task performance has declined by ${Math.round(declinePercent)}% over the past ${WINDOW_DAYS} days (from ${Math.round(previousAvg)}% to ${Math.round(currentAvg)}%). This reflects application activity performance only and is not a clinical assessment.`,
      },
    });

    declines.push({ domain, currentAvg, previousAvg, declinePercent, severity: threshold.severity });
  }

  return declines;
}

/**
 * Get all active (unacknowledged) alerts for a patient
 */
export async function getActiveAlerts(patientId: string) {
  return prisma.cognitiveAlert.findMany({
    where: { patientId, isAcknowledged: false },
    orderBy: [{ severity: "desc" }, { createdAt: "desc" }],
  });
}

/**
 * Get all alerts for a patient (including acknowledged)
 */
export async function getAllAlerts(patientId: string) {
  return prisma.cognitiveAlert.findMany({
    where: { patientId },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
}

/**
 * Acknowledge an alert (doctor/caregiver has reviewed it)
 */
export async function acknowledgeAlert(alertId: string, acknowledgedBy: string) {
  return prisma.cognitiveAlert.update({
    where: { id: alertId },
    data: {
      isAcknowledged: true,
      acknowledgedBy,
      acknowledgedAt: new Date(),
    },
  });
}
