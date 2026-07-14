import { describe, expect, it } from "vitest";

import {
  getRealizedSubscriptionSavingsCents,
  resolveSavingsOutcomeRenewal,
  sumProjectedAnnualSubscriptionSavingsCents,
  sumRealizedSubscriptionSavingsCents,
} from "./subscriptionSavingsRealization";

const chatGptOutcome = {
  kind: "cancelled",
  renewalId: "chatgpt",
  label: "ChatGPT",
  beforeCents: 26112,
  afterCents: 0,
  cycleSavingsCents: 2176,
  nextDue: "2026-07-22",
  interval: 1,
  intervalUnit: "months",
  ts: "2026-07-09T15:33:37Z",
};

describe("subscription savings realization", () => {
  it("keeps realized savings at zero until the first scheduled renewal date has passed", () => {
    expect(getRealizedSubscriptionSavingsCents(chatGptOutcome, { referenceDate: "2026-07-13" })).toBe(0);
    expect(getRealizedSubscriptionSavingsCents(chatGptOutcome, { referenceDate: "2026-07-22" })).toBe(0);
    expect(getRealizedSubscriptionSavingsCents(chatGptOutcome, { referenceDate: "2026-07-23" })).toBe(2176);
    expect(getRealizedSubscriptionSavingsCents(chatGptOutcome, { referenceDate: "2026-08-23" })).toBe(4352);
  });

  it("separates projected annual reduction from realized savings", () => {
    expect(sumProjectedAnnualSubscriptionSavingsCents([chatGptOutcome])).toBe(26112);
    expect(sumRealizedSubscriptionSavingsCents([chatGptOutcome], { referenceDate: "2026-07-13" })).toBe(0);
  });

  it("matches a legacy unlabeled outcome to one recovered cancelled renewal conservatively", () => {
    const recovered = {
      id: "cancelled-tombstone-chatgpt-2176",
      name: "ChatGPT",
      amount: 21.76,
      interval: 1,
      intervalUnit: "months",
      nextDue: "2026-07-22",
      status: "cancelled" as const,
      isCancelled: true,
    };
    expect(resolveSavingsOutcomeRenewal(
      { ...chatGptOutcome, renewalId: "0", label: null, cycleSavingsCents: null, nextDue: null },
      [recovered]
    )).toBe(recovered);
  });
});
