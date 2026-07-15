import { describe, expect, it } from "vitest";

import {
  FREEDOM_SCORE_THRESHOLDS,
  getBalanceColor,
  getFreedomScorePresentation,
  normalizeScore,
} from "./financialPresentation.js";
import { T } from "../constants.js";

describe("financial presentation", () => {
  it("uses stable Freedom Score bands", () => {
    expect(FREEDOM_SCORE_THRESHOLDS).toEqual({ steady: 65, strong: 80 });
    expect(getFreedomScorePresentation(64)).toEqual(expect.objectContaining({ band: "attention", color: T.status.red, tone: "red" }));
    expect(getFreedomScorePresentation(65)).toEqual(expect.objectContaining({ band: "steady", color: T.status.amber, tone: "amber" }));
    expect(getFreedomScorePresentation(79)).toEqual(expect.objectContaining({ band: "steady", color: T.status.amber, tone: "amber" }));
    expect(getFreedomScorePresentation(80)).toEqual(expect.objectContaining({ band: "strong", color: T.status.green, tone: "green" }));
  });

  it("normalizes hostile score values", () => {
    expect(normalizeScore(Number.POSITIVE_INFINITY)).toBe(0);
    expect(normalizeScore(-12)).toBe(0);
    expect(normalizeScore(140)).toBe(100);
    expect(normalizeScore("74.4")).toBe(74);
  });

  it("uses semantic balance colors without accenting zero", () => {
    expect(getBalanceColor(120)).toBe(T.status.green);
    expect(getBalanceColor(-1)).toBe(T.status.red);
    expect(getBalanceColor(0, T.text.dim)).toBe(T.text.dim);
    expect(getBalanceColor("not-money", T.text.dim)).toBe(T.text.dim);
  });
});
