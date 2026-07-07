import { describe, expect, it } from "vitest";

import {
  MONEY_FEELING_TONE_GUARD,
  buildMoneyFeelingToneLines,
  buildMoneyFeelingToneSection,
  getMoneyFeelingToneProfile,
} from "./moneyFeelingTone.js";

describe("moneyFeelingTone", () => {
  it("renders distinct guidance for every supported money feeling", () => {
    expect(getMoneyFeelingToneProfile("stressed")?.guidance).toMatch(/gentler|smaller|emotional load/i);
    expect(getMoneyFeelingToneProfile("treading_water")?.guidance).toMatch(/one-thing-at-a-time|stability/i);
    expect(getMoneyFeelingToneProfile("stable")?.guidance).toMatch(/balanced default/i);
    expect(getMoneyFeelingToneProfile("optimizing")?.guidance).toMatch(/efficiency|next lever/i);
  });

  it("keeps the tone guard explicit and shared", () => {
    expect(MONEY_FEELING_TONE_GUARD).toMatch(/never changes calculations/i);
    expect(MONEY_FEELING_TONE_GUARD).toMatch(/gate status/i);
    expect(MONEY_FEELING_TONE_GUARD).toMatch(/next-action target/i);
    expect(buildMoneyFeelingToneLines("stressed").join("\n")).toContain(MONEY_FEELING_TONE_GUARD);
  });

  it("omits unknown or absent feelings cleanly", () => {
    expect(buildMoneyFeelingToneLines(null)).toEqual([]);
    expect(buildMoneyFeelingToneSection("unknown")).toBe("");
  });
});
