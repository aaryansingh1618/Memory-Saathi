import { describe, expect, it } from "vitest";
import {
  calculateSM2,
  accuracyToQuality,
} from "../src/services/spaced-repetition.service.js";

describe("SM-2 Spaced Repetition Algorithm", () => {
  describe("accuracyToQuality mapping", () => {
    it("returns quality 5 for 95%+ accuracy with no hints", () => {
      expect(accuracyToQuality(100, 0)).toBe(5);
      expect(accuracyToQuality(95, 0)).toBe(5);
    });

    it("returns quality 4 for 80-94% accuracy with no hints", () => {
      expect(accuracyToQuality(90, 0)).toBe(4);
      expect(accuracyToQuality(80, 0)).toBe(4);
    });

    it("caps quality at 3 if hints were used even with 100% accuracy", () => {
      expect(accuracyToQuality(100, 1)).toBe(3);
    });

    it("returns quality 3 for 60-79% accuracy", () => {
      expect(accuracyToQuality(70, 0)).toBe(3);
      expect(accuracyToQuality(60, 2)).toBe(3);
    });

    it("returns quality 2 for 40-59% accuracy", () => {
      expect(accuracyToQuality(50, 0)).toBe(2);
    });

    it("returns quality 1 for 20-39% accuracy", () => {
      expect(accuracyToQuality(25, 0)).toBe(1);
    });

    it("returns quality 0 for <20% accuracy", () => {
      expect(accuracyToQuality(10, 0)).toBe(0);
      expect(accuracyToQuality(0, 0)).toBe(0);
    });
  });

  describe("calculateSM2 interval & ease factor calculation", () => {
    it("starts with interval 1 for the first successful recall (rep 0 -> 1)", () => {
      const res = calculateSM2(5, 2.5, 1, 0);
      expect(res.repetition).toBe(1);
      expect(res.interval).toBe(1);
      expect(res.easeFactor).toBeGreaterThanOrEqual(2.5);
    });

    it("gives gentle 3-day interval for the second successful recall (rep 1 -> 2)", () => {
      const res = calculateSM2(4, 2.5, 1, 1);
      expect(res.repetition).toBe(2);
      expect(res.interval).toBe(3);
    });

    it("scales interval by easeFactor on third+ recall", () => {
      const res = calculateSM2(5, 2.5, 3, 2);
      expect(res.repetition).toBe(3);
      expect(res.interval).toBe(Math.round(3 * res.easeFactor));
    });

    it("resets repetition to 0 and interval to 1 on failure (quality < 3)", () => {
      const res = calculateSM2(2, 2.5, 10, 3);
      expect(res.repetition).toBe(0);
      expect(res.interval).toBe(1);
    });

    it("enforces easeFactor floor at 1.3 even after repeated failures", () => {
      let ef = 1.35;
      for (let i = 0; i < 5; i++) {
        const res = calculateSM2(0, ef, 1, 0);
        ef = res.easeFactor;
      }
      expect(ef).toBe(1.3);
    });

    it("caps interval at 30 days for elderly-friendly review cycles", () => {
      const res = calculateSM2(5, 3.0, 25, 5);
      expect(res.interval).toBeLessThanOrEqual(30);
    });
  });
});
