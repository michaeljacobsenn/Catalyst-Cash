import { describe, expect, it } from "vitest";

import type { SubscriptionSavingsOutcome } from "../subscriptionSavingsOutcomes.js";
import type { RenewalSavingsOpportunity } from "../tabs/renewals/savingsModel.js";
import {
  doesSavingsOutcomeResolveOpportunity,
  filterUnresolvedSavingsOpportunities,
} from "./outcomeSuppression.js";

const PRICE_HIKE: RenewalSavingsOpportunity = {
  id: "price-hike:streaming",
  kind: "price_hike",
  source: "local",
  renewalId: "streaming",
  name: "Streaming",
  cadence: "monthly",
  beforeCents: 12000,
  afterCents: 18000,
  annualDeltaCents: 6000,
  detectedAt: "2026-07-20",
  confidence: "high",
};

function outcome(overrides: Partial<SubscriptionSavingsOutcome> = {}): SubscriptionSavingsOutcome {
  return {
    kind: "negotiated",
    renewalId: "streaming",
    beforeCents: 18000,
    afterCents: 14400,
    ts: Date.parse("2026-07-21T12:00:00Z"),
    ...overrides,
  };
}

describe("doesSavingsOutcomeResolveOpportunity", () => {
  it("suppresses only matching evidence resolved on or after its signal date", () => {
    expect(doesSavingsOutcomeResolveOpportunity(outcome(), PRICE_HIKE)).toBe(true);
    expect(doesSavingsOutcomeResolveOpportunity(
      outcome({ renewalId: "other" }),
      PRICE_HIKE
    )).toBe(false);
    expect(doesSavingsOutcomeResolveOpportunity(
      outcome({ ts: Date.parse("2026-07-19T12:00:00Z") }),
      PRICE_HIKE
    )).toBe(false);
  });

  it("resurfaces a later signal even when the renewal identity and amount repeat", () => {
    expect(doesSavingsOutcomeResolveOpportunity(
      outcome(),
      { ...PRICE_HIKE, detectedAt: "2026-07-22" }
    )).toBe(false);
  });

  it("resurfaces changed price evidence instead of applying an old outcome forever", () => {
    expect(doesSavingsOutcomeResolveOpportunity(
      outcome(),
      { ...PRICE_HIKE, afterCents: 19200, annualDeltaCents: 7200 }
    )).toBe(false);
  });

  it("accepts a one-cent monthly source drift without suppressing a real later change", () => {
    expect(doesSavingsOutcomeResolveOpportunity(
      outcome({ beforeCents: 17988 }),
      PRICE_HIKE
    )).toBe(true);
    expect(doesSavingsOutcomeResolveOpportunity(
      outcome({ beforeCents: 17987 }),
      PRICE_HIKE
    )).toBe(false);
  });

  it("filters resolved rows for every consumer while retaining ended outcomes", () => {
    expect(filterUnresolvedSavingsOpportunities(
      [PRICE_HIKE, { ...PRICE_HIKE, id: "other", renewalId: "other" }],
      [outcome()]
    ).map((opportunity) => opportunity.id)).toEqual(["other"]);

    expect(filterUnresolvedSavingsOpportunities(
      [PRICE_HIKE],
      [outcome({ endedAt: Date.parse("2026-07-22T12:00:00Z") })]
    )).toEqual([PRICE_HIKE]);
  });

  it("resurfaces a resolved opportunity after its savings outcome is reversed", () => {
    const reversed = outcome({
      verificationStatus: "reversed",
      reversedAt: Date.parse("2026-07-22T12:00:00Z"),
      verificationSource: "manual_reversal",
    });

    expect(doesSavingsOutcomeResolveOpportunity(reversed, PRICE_HIKE)).toBe(false);
    expect(filterUnresolvedSavingsOpportunities([PRICE_HIKE], [reversed])).toEqual([PRICE_HIKE]);
  });

  it("matches bundle outcomes against the current bundled spend", () => {
    const bundle: RenewalSavingsOpportunity = {
      ...PRICE_HIKE,
      id: "bundle:streaming",
      kind: "bundle",
      source: "worker",
      beforeCents: 24000,
      afterCents: 16800,
      annualDeltaCents: 7200,
    };
    expect(doesSavingsOutcomeResolveOpportunity(
      outcome({ beforeCents: 24000, afterCents: 16800 }),
      bundle
    )).toBe(true);
    expect(doesSavingsOutcomeResolveOpportunity(outcome(), bundle)).toBe(false);
  });

  it("fails open for incomplete legacy evidence and ended outcomes", () => {
    expect(doesSavingsOutcomeResolveOpportunity(
      outcome(),
      { ...PRICE_HIKE, detectedAt: undefined }
    )).toBe(false);
    expect(doesSavingsOutcomeResolveOpportunity(
      outcome({ endedAt: Date.parse("2026-07-21T13:00:00Z") }),
      PRICE_HIKE
    )).toBe(false);
  });
});
