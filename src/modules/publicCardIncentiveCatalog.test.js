import { afterEach, describe, expect, it } from "vitest";

import {
  getActivePublicCardIncentives,
  getBrowseablePublicCardIncentivesForCards,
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
    completionWindow: { months: 3 },
    tasks: [
      {
        id: "enroll",
        title: "Enroll",
        completionMode: "manual",
        dueOffsetMonths: 3,
      },
    ],
    postingWindowDays: { minimum: 42, maximum: 56 },
    requiresManualEligibilityConfirmation: true,
  },
};

const CATEGORY_RATE_BOOST = {
  id: "incentive:test-rate-boost",
  kind: "category_rate_boost",
  issuer: "Issuer",
  cardName: "Boost Card",
  title: "Category rate boost",
  cardMatchers: [{ issuer: "Issuer", names: ["Boost Card"] }],
  source: "https://issuer.example/boost",
  verifiedAt: "2026-07-13",
  reward: {
    type: "rate_boost",
    currency: "CASH",
    categories: ["dining"],
    baseMultiplier: 1.5,
    boostedMultiplier: 3,
    capSpendAmount: 6000,
  },
  qualification: {
    kind: "category_rate_boost",
    startAnchor: "account_opened",
    durationDays: 180,
    activationRequired: false,
    requiresManualEligibilityConfirmation: true,
  },
};

afterEach(() => {
  resetPublicCardIncentivesToBundled();
});

describe("public card incentive catalog", () => {
  it("bundles only issuer-confirmed products for build-first rollout", () => {
    const envelope = getBundledPublicCardIncentivesPayloadEnvelope();
    expect(envelope.payload.PUBLIC_CARD_INCENTIVES).toHaveLength(7);
    expect(envelope.payload.PUBLIC_CARD_INCENTIVES.map((entry) => entry.cardName)).not.toContain("Discover it Secured");
    expect(envelope.payload.PUBLIC_CARD_INCENTIVES).toContainEqual(
      expect.objectContaining({
        id: "incentive:chase-freedom-rise-autopay-25",
        verifiedAt: "2026-07-13",
        reward: { type: "fixed", currency: "CASH", amount: 25 },
      })
    );
    expect(envelope.payload.PUBLIC_CARD_INCENTIVES.some((entry) => entry.kind === "category_rate_boost")).toBe(false);
    expect(validatePublicCardIncentivesOtaEnvelope(envelope, {
      now: new Date(new Date(envelope.generatedAt).getTime() + 60_000),
    })).toMatchObject({ valid: true, count: 7 });
  });

  it("validates earnings-match and task-chain definitions", () => {
    expect(validatePublicCardIncentiveDefinition(EARNINGS_MATCH)).toBe(true);
    expect(validatePublicCardIncentiveDefinition(TASK_CHAIN)).toBe(true);
    expect(validatePublicCardIncentivesPayload([EARNINGS_MATCH, TASK_CHAIN, CATEGORY_RATE_BOOST])).toBe(true);
  });

  it("validates the generic category-rate-boost schema without seeding a promotion", () => {
    expect(validatePublicCardIncentiveDefinition(CATEGORY_RATE_BOOST)).toBe(true);
    expect(validatePublicCardIncentiveDefinition({
      ...CATEGORY_RATE_BOOST,
      reward: { ...CATEGORY_RATE_BOOST.reward, boostedMultiplier: 1 },
    })).toBe(false);
    expect(validatePublicCardIncentiveDefinition({
      ...CATEGORY_RATE_BOOST,
      qualification: {
        ...CATEGORY_RATE_BOOST.qualification,
        requiresManualEligibilityConfirmation: false,
      },
    })).toBe(false);
  });

  it("rejects duplicate ids and unsafe or incomplete definitions", () => {
    expect(validatePublicCardIncentivesPayload([EARNINGS_MATCH, EARNINGS_MATCH])).toBe(false);
    expect(validatePublicCardIncentiveDefinition({ ...EARNINGS_MATCH, source: "http://issuer.example" })).toBe(false);
    expect(validatePublicCardIncentiveDefinition({
      ...EARNINGS_MATCH,
      qualification: { ...EARNINGS_MATCH.qualification, requiresManualEligibilityConfirmation: false },
    })).toBe(false);
  });

  it("matches definitions only to exact vault products", () => {
    const matches = getBrowseablePublicCardIncentivesForCards([
      { id: "cash", institution: "Discover", name: "Discover it Cash Back" },
      { id: "miles", institution: "Discover", name: "Discover it Miles" },
      { id: "generic", institution: "Discover", name: "Discover Card" },
      { id: "secured", institution: "Discover", name: "Discover it Secured" },
    ]);

    expect(matches.map((entry) => entry.matchedCardId).sort()).toEqual(["cash", "miles"]);
  });

  it("accepts the exact fixed-day Miles window and rejects mixed fixed-day metadata", () => {
    const fixed = {
      ...EARNINGS_MATCH,
      qualification: {
        ...EARNINGS_MATCH.qualification,
        window: { minimumDays: 365, billingCycles: null, rule: "fixed_days" },
      },
    };
    expect(validatePublicCardIncentiveDefinition(fixed)).toBe(true);
    expect(validatePublicCardIncentiveDefinition({
      ...fixed,
      qualification: {
        ...fixed.qualification,
        window: { ...fixed.qualification.window, billingCycles: 12 },
      },
    })).toBe(false);
  });

  it("injects only validated runtime definitions and resets to the bundled set", () => {
    expect(injectOTAPublicCardIncentives([EARNINGS_MATCH])).toBe(true);
    expect(getActivePublicCardIncentives()).toEqual([EARNINGS_MATCH]);

    const malformed = [{ ...EARNINGS_MATCH, reward: { type: "match", currency: "CASH", rate: 0 } }];
    expect(injectOTAPublicCardIncentives(malformed)).toBe(false);
    expect(getActivePublicCardIncentives()).toEqual([EARNINGS_MATCH]);

    resetPublicCardIncentivesToBundled();
    expect(getActivePublicCardIncentives()).toHaveLength(7);
  });
});
