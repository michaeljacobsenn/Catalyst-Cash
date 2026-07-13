import { afterEach, describe, expect, it } from "vitest";

import {
  getActivePublicCardIncentives,
  getBundledPublicCardIncentivesPayloadEnvelope,
  injectOTAPublicCardIncentives,
  resetPublicCardIncentivesToBundled,
  validatePublicCardIncentiveDefinition,
  validatePublicCardIncentivesOtaEnvelope,
  validatePublicCardIncentivesPayload,
} from "./publicCardIncentiveCatalog.js";

const EARNINGS_MATCH = {
  id: "incentive:test-match",
  kind: "earnings_match",
  issuer: "Issuer",
  cardName: "Test Card",
  title: "Test match",
  cardMatchers: [{ issuer: "Issuer", names: ["Test Card"] }],
  source: "https://issuer.example/match",
  verifiedAt: "2026-07-13",
  reward: { type: "match", currency: "CASH", rate: 1, capAmount: null },
  qualification: {
    kind: "earnings_match",
    window: { minimumDays: 365, billingCycles: 12, rule: "whichever_longer" },
    postingWindow: { billingCycles: 2 },
    requiresManualEligibilityConfirmation: true,
  },
};

const TASK_CHAIN = {
  id: "incentive:test-task",
  kind: "task_chain",
  issuer: "Issuer",
  cardName: "Task Card",
  title: "Task credit",
  cardMatchers: [{ issuer: "Issuer", names: ["Task Card"] }],
  source: "https://issuer.example/task",
  verifiedAt: "2026-07-13",
  reward: { type: "fixed", currency: "CASH", amount: 25 },
  qualification: {
    kind: "task_chain",
    startAnchor: "account_opened",
    completionWindowDays: 90,
    tasks: [
      {
        id: "enroll",
        title: "Enroll",
        completionMode: "manual",
        dueOffsetDays: 90,
        holdDays: 90,
      },
    ],
    postingWindowDays: { minimum: 42, maximum: 56 },
  },
};

afterEach(() => {
  resetPublicCardIncentivesToBundled();
});

describe("public card incentive catalog", () => {
  it("accepts empty bundled data while the build rolls out before production OTA publication", () => {
    const envelope = getBundledPublicCardIncentivesPayloadEnvelope();
    expect(envelope.payload.PUBLIC_CARD_INCENTIVES).toEqual([]);
    expect(validatePublicCardIncentivesOtaEnvelope(envelope, {
      now: new Date("2026-07-13T20:03:19.000Z"),
    })).toMatchObject({ valid: true, count: 0 });
  });

  it("validates earnings-match and task-chain definitions", () => {
    expect(validatePublicCardIncentiveDefinition(EARNINGS_MATCH)).toBe(true);
    expect(validatePublicCardIncentiveDefinition(TASK_CHAIN)).toBe(true);
    expect(validatePublicCardIncentivesPayload([EARNINGS_MATCH, TASK_CHAIN])).toBe(true);
  });

  it("rejects duplicate ids and unsafe or incomplete definitions", () => {
    expect(validatePublicCardIncentivesPayload([EARNINGS_MATCH, EARNINGS_MATCH])).toBe(false);
    expect(validatePublicCardIncentiveDefinition({ ...EARNINGS_MATCH, source: "http://issuer.example" })).toBe(false);
    expect(validatePublicCardIncentiveDefinition({
      ...EARNINGS_MATCH,
      qualification: { ...EARNINGS_MATCH.qualification, requiresManualEligibilityConfirmation: false },
    })).toBe(false);
  });

  it("injects only validated runtime definitions and resets to the bundled set", () => {
    expect(injectOTAPublicCardIncentives([EARNINGS_MATCH])).toBe(true);
    expect(getActivePublicCardIncentives()).toEqual([EARNINGS_MATCH]);

    const malformed = [{ ...EARNINGS_MATCH, reward: { type: "match", currency: "CASH", rate: 0 } }];
    expect(injectOTAPublicCardIncentives(malformed)).toBe(false);
    expect(getActivePublicCardIncentives()).toEqual([EARNINGS_MATCH]);

    resetPublicCardIncentivesToBundled();
    expect(getActivePublicCardIncentives()).toEqual([]);
  });
});
