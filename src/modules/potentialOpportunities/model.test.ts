import { describe, expect, it } from "vitest";

import { getPaywallConfig } from "../appConfig.js";
import { buildValueProof } from "../valueProof/model";
import { qualifiesFoundMoneyProof } from "../valueProof/qualification";
import { buildPotentialOpportunities, buildRenewalFromDetectedSubscription } from "./model";

describe("potential opportunities model", () => {
  it("keeps potential amounts out of realized value proof totals and qualification", () => {
    const potential = buildPotentialOpportunities({
      missedRewards: { totalMissedValue: 42, missedTransactionCount: 3, lookbackDays: 90 },
      signupBonusProgress: [{ rewardValue: 300, remainingSpend: 900, daysLeft: 20, status: "active" }],
      detectedSubscriptions: [{ id: "sub-1", name: "Streaming", amount: 19.99 }],
      renewalSavingsOpportunities: [{ id: "ren-1", name: "Music", cadence: "monthly", annualDeltaCents: 12000 }],
      isPro: true,
    });
    const realized = buildValueProof({ period: "ytd", referenceDate: "2026-06-22" });
    const valueProofState = {
      display: realized,
      loading: false,
      shouldDisplay: true,
      minDisplayCents: 500,
    };

    expect(potential.items.some((item) => (item.amountCents || 0) > 0)).toBe(true);
    expect(realized.totalFoundCents).toBe(0);
    expect(realized.foundLines).toEqual([]);
    expect(qualifiesFoundMoneyProof(valueProofState, getPaywallConfig().proofThresholds)).toBe(false);
  });

  it("excludes demo and test data exactly at the potential model boundary", () => {
    const potential = buildPotentialOpportunities({
      excludeDemo: true,
      missedRewards: { totalMissedValue: 100, missedTransactionCount: 4 },
      detectedSubscriptions: [{ id: "sub-demo", name: "Demo Service", amount: 20 }],
      renewalSavingsOpportunities: [{ id: "ren-demo", annualDeltaCents: 5000 }],
      isPro: true,
    });

    expect(potential.excludedDemo).toBe(true);
    expect(potential.items).toEqual([]);
    expect(potential.sourceTypes).toEqual([]);
    expect(potential.sourceCountBucket).toBe("0");
  });

  it("caps free-tier subscription detections and hides exact merchant and amount detail", () => {
    const potential = buildPotentialOpportunities({
      detectedSubscriptions: [
        { id: "sub-1", name: "Netflix", amount: 19.99 },
        { id: "sub-2", name: "Spotify", amount: 10.99 },
        { id: "sub-3", name: "Hulu", amount: 8.99 },
      ],
      isPro: false,
    });

    expect(potential.items).toHaveLength(1);
    expect(potential.items[0]).toMatchObject({
      sourceType: "detected_subscription",
      title: "2 recurring charges spotted",
      action: "unlock_detection",
      restricted: true,
    });
    expect(potential.items[0].amountCents).toBeUndefined();
    expect(JSON.stringify(potential.items[0])).not.toContain("Netflix");
    expect(JSON.stringify(potential.items[0])).not.toContain("19.99");
  });

  it("uses the existing renewal draft shape for detected subscription CTAs", () => {
    const renewal = buildRenewalFromDetectedSubscription(
      {
        id: "sub-1",
        name: "Storage Plan",
        amount: 9.99,
        interval: 1,
        intervalUnit: "months",
        source: "Detected from 3 transactions",
        chargedToId: "card-1",
        chargedToType: "card",
        category: "subs",
        nextDue: "2026-07-01",
      },
      [{ id: "card-1", name: "Everyday Card", institution: "Bank" }],
      []
    );

    expect(renewal).toMatchObject({
      name: "Storage Plan",
      amount: 9.99,
      interval: 1,
      intervalUnit: "months",
      cadence: "monthly",
      source: "Detected from 3 transactions",
      chargedToId: "card-1",
      chargedToType: "card",
      category: "subs",
      nextDue: "2026-07-01",
    });
  });
});
