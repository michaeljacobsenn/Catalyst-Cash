import { describe, expect, it } from "vitest";

import { buildCancelledSavingsOutcome, buildNegotiatedSavingsOutcome } from "./savingsOutcomeBuilders";

const chatGpt = {
  id: "chatgpt",
  name: "ChatGPT",
  amount: 21.76,
  interval: 1,
  intervalUnit: "months",
  nextDue: "2026-07-22",
};

describe("renewal savings outcome builders", () => {
  it("preserves the cancelled renewal schedule needed for modeled savings", () => {
    expect(buildCancelledSavingsOutcome(chatGpt, Date.parse("2026-07-09T15:33:37Z"))).toEqual({
      kind: "cancelled",
      renewalId: "chatgpt",
      label: "ChatGPT",
      beforeCents: 26112,
      afterCents: 0,
      cycleSavingsCents: 2176,
      nextDue: "2026-07-22",
      interval: 1,
      intervalUnit: "months",
      ts: Date.parse("2026-07-09T15:33:37Z"),
      verificationStatus: "action_recorded",
    });
  });

  it("records only a lower negotiated cycle amount", () => {
    expect(buildNegotiatedSavingsOutcome(chatGpt, 15, 1)).toMatchObject({
      kind: "negotiated",
      beforeCents: 26112,
      afterCents: 18000,
      cycleSavingsCents: 676,
      nextDue: "2026-07-22",
    });
    expect(buildNegotiatedSavingsOutcome(chatGpt, 25, 1)).toBeNull();
  });
});
