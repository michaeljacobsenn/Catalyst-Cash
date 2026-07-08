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
      idleCash: { referenceDate: "2026-07-08", accounts: [{ id: "cash-1", accountType: "savings", balance: 5000, apy: 0.4 }] },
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

  it("treats dismissal as a display preference that never touches realized proof or qualification", () => {
    const input = {
      missedRewards: { totalMissedValue: 42, missedTransactionCount: 3, lookbackDays: 90 },
      signupBonusProgress: [{ rewardValue: 300, remainingSpend: 900, daysLeft: 20, status: "active" }],
      detectedSubscriptions: [{ id: "sub-1", name: "Streaming", amount: 19.99 }],
      renewalSavingsOpportunities: [{ id: "ren-1", name: "Music", cadence: "monthly", annualDeltaCents: 12000 }],
      isPro: true,
    };
    const before = buildPotentialOpportunities(input);
    const after = buildPotentialOpportunities({ ...input, dismissedIds: ["missed-rewards", "welcome-bonus"] });

    // Dismissed items disappear from display and are counted as restorable.
    expect(after.items.map((item) => item.id)).not.toContain("missed-rewards");
    expect(after.items.map((item) => item.id)).not.toContain("welcome-bonus");
    expect(after.items.length).toBe(before.items.length - 2);
    expect(after.dismissedCount).toBe(2);
    expect(after.dismissedItems.map((item) => item.id)).toEqual(["missed-rewards", "welcome-bonus"]);
    expect(before.dismissedCount).toBe(0);
    expect(before.dismissedItems).toEqual([]);

    const allDismissedIds = before.items.map((item) => item.id);
    const allDismissed = buildPotentialOpportunities({ ...input, dismissedIds: allDismissedIds });
    expect(allDismissed.items).toEqual([]);
    expect(allDismissed.dismissedItems.map((item) => item.id)).toEqual(allDismissedIds);
    expect(allDismissed.dismissedCount).toBe(allDismissedIds.length);

    const permanentlySuppressed = buildPotentialOpportunities({
      ...input,
      dismissedIds: allDismissedIds,
      suppressedIds: ["missed-rewards"],
    });
    expect(permanentlySuppressed.items).toEqual([]);
    expect(permanentlySuppressed.dismissedItems.map((item) => item.id)).not.toContain("missed-rewards");
    expect(permanentlySuppressed.dismissedCount).toBe(allDismissedIds.length - 1);

    // Isolation: dismissing potential items is NOT acting on them. Realized
    // proof totals and found-money qualification are unchanged and still zero.
    const realized = buildValueProof({ period: "ytd", referenceDate: "2026-06-22" });
    expect(realized.totalFoundCents).toBe(0);
    expect(realized.foundLines).toEqual([]);
    expect(
      qualifiesFoundMoneyProof(
        { display: realized, loading: false, shouldDisplay: true, minDisplayCents: 500 },
        getPaywallConfig().proofThresholds
      )
    ).toBe(false);

    // Restore (empty dismissal set) yields the original items again.
    const restored = buildPotentialOpportunities({ ...input, dismissedIds: [] });
    expect(restored.items.map((item) => item.id)).toEqual(before.items.map((item) => item.id));
    expect(restored.dismissedItems).toEqual([]);

    // Removing a permanent suppression preference also restores the candidate;
    // none of these display-only states mutate its source inputs.
    const unsuppressed = buildPotentialOpportunities({ ...input, dismissedIds: [], suppressedIds: [] });
    expect(unsuppressed.items.map((item) => item.id)).toEqual(before.items.map((item) => item.id));
  });

  it("bounds the rewards-decisions headline by deduped merchants, capped at the top 5 by value", () => {
    // 261 raw missed transactions must never headline; decisions are merchants.
    const potential = buildPotentialOpportunities({
      missedRewards: {
        totalMissedValue: 87,
        missedTransactionCount: 261,
        lookbackDays: 90,
        reviewMerchantCount: 9,
        topReviewMerchants: [
          { merchantName: "Starbucks", totalDelta: 24, txnCount: 40 },
          { merchantName: "Amazon", totalDelta: 18, txnCount: 22 },
          { merchantName: "Uber", totalDelta: 12, txnCount: 31 },
          { merchantName: "Costco", totalDelta: 8, txnCount: 4 },
        ],
      },
      isPro: true,
    });

    const item = potential.items.find((candidate) => candidate.id === "missed-rewards");
    expect(item?.title).toBe("Top 5 rewards decisions to review");
    expect(item?.detail).toBe(
      "9 merchants with a better card pick in the last 90 days. Top: Starbucks, Amazon, Uber. Potential only; not counted yet."
    );
    expect(item?.actionLabel).toBe("Review in Ledger");
    expect(JSON.stringify(item)).not.toContain("261");
  });

  it("uses the plain merchant count when at or under the display cap and never quotes raw counts without merchant data", () => {
    const bounded = buildPotentialOpportunities({
      missedRewards: { totalMissedValue: 20, missedTransactionCount: 47, reviewMerchantCount: 3, topReviewMerchants: [{ merchantName: "Uber", totalDelta: 12 }] },
      isPro: true,
    });
    expect(bounded.items[0].title).toBe("3 rewards decisions to review");

    const legacy = buildPotentialOpportunities({
      missedRewards: { totalMissedValue: 20, missedTransactionCount: 47 },
      isPro: true,
    });
    expect(legacy.items[0].title).toBe("Rewards decisions to review");
    expect(JSON.stringify(legacy.items[0])).not.toContain("47");
  });

  it("applies dismissal before the display cap so hiding one item reveals the next", () => {
    const input = {
      missedRewards: { totalMissedValue: 42, missedTransactionCount: 3 },
      signupBonusProgress: [{ rewardValue: 300, daysLeft: 20, status: "active" }],
      detectedSubscriptions: [
        { id: "sub-1", name: "Streaming", amount: 19.99 },
        { id: "sub-2", name: "Music", amount: 9.99 },
      ],
      isPro: true,
      maxItems: 2,
    };
    const before = buildPotentialOpportunities(input);
    expect(before.items.map((item) => item.id)).toEqual(["missed-rewards", "welcome-bonus"]);

    const after = buildPotentialOpportunities({ ...input, dismissedIds: ["missed-rewards"] });
    expect(after.items.map((item) => item.id)).toEqual(["welcome-bonus", "detected-subscription:sub-1"]);
    expect(after.dismissedCount).toBe(1);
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

  it("caps free-tier subscription detections and shows only broad category plus coarse amount", () => {
    const potential = buildPotentialOpportunities({
      detectedSubscriptions: [
        { id: "sub-1", name: "Netflix", cycleAmountCents: 1999, monthlyAmountCents: 1999, broadCategory: "subscriptions" },
        { id: "sub-2", name: "Spotify", cycleAmountCents: 1099, monthlyAmountCents: 1099, broadCategory: "subscriptions" },
        { id: "sub-3", name: "Hulu", cycleAmountCents: 899, monthlyAmountCents: 899, broadCategory: "subscriptions" },
      ],
      isPro: false,
    });

    expect(potential.items).toHaveLength(1);
    expect(potential.items[0]).toMatchObject({
      sourceType: "detected_subscription",
      title: "2 subscriptions charges spotted",
      detail: "$10-$25/mo potential bucket; exact merchant, amount, cadence, and tracking stay gated until Pro.",
      action: "unlock_detection",
      restricted: true,
    });
    expect(potential.items[0].amountCents).toBeUndefined();
    expect(JSON.stringify(potential.items[0])).not.toContain("Netflix");
    expect(JSON.stringify(potential.items[0])).not.toContain("1999");
  });

  it("labels possible annual detections as low-confidence review items", () => {
    const potential = buildPotentialOpportunities({
      detectedSubscriptions: [{
        id: "annual-1",
        name: "Costco Annual Membership",
        cycleAmountCents: 12000,
        monthlyAmountCents: 1000,
        annualAmountCents: 12000,
        cadence: "annual",
        evidenceLevel: "possible_annual",
      }],
      isPro: true,
    });

    expect(potential.items[0]).toMatchObject({
      sourceType: "detected_subscription",
      title: "Review possible annual charge: Costco Annual Membership",
      detail: "Low-confidence annual pattern; review and track before any savings action.",
      actionLabel: "Review first",
      action: "track_subscription",
      amountCents: 12000,
    });
  });

  it("surfaces BNPL installments as remaining-payments potential for Pro", () => {
    const potential = buildPotentialOpportunities({
      detectedSubscriptions: [{
        id: "bnpl-1",
        name: "Affirm Pay in 4",
        cycleAmountCents: 5000,
        monthlyAmountCents: 10833,
        evidenceLevel: "probable_bnpl",
        totalInstallmentCount: 4,
        completedInstallmentCount: 2,
        remainingInstallmentCount: 2,
        remainingAmountCents: 10000,
        expectedEndDate: "2026-02-12",
        broadCategory: "installments",
      }],
      isPro: true,
    });

    expect(potential.items[0]).toMatchObject({
      id: "bnpl-installment:bnpl-1",
      sourceType: "bnpl_installment",
      title: "Track BNPL installments: Affirm Pay in 4",
      detail: "2 of 4 installments recorded; 2 left, $100 remaining through 2026-02-12. Potential only; not counted yet.",
      amountCents: 10000,
      action: "track_subscription",
    });
  });

  it("surfaces idle cash yield without counting it as realized proof", () => {
    const potential = buildPotentialOpportunities({
      idleCash: {
        referenceDate: "2026-07-08",
        accounts: [{ id: "savings-1", accountType: "savings", balance: 10000, apy: 0.4 }],
      },
      isPro: true,
    });

    expect(potential.items[0]).toMatchObject({
      id: "idle-cash-yield",
      sourceType: "idle_cash",
      title: "Idle cash yield to review",
      detail: "Idle cash could earn ~$300/yr at a listed 3.40% APY from Marcus (Goldman Sachs), as of 2026-07-08; potential only, not counted yet.",
      amountCents: 30000,
      action: "review_idle_cash",
    });

    const realized = buildValueProof({ period: "ytd", referenceDate: "2026-07-08" });
    expect(realized.totalFoundCents).toBe(0);
    expect(qualifiesFoundMoneyProof({ display: realized, loading: false, shouldDisplay: true, minDisplayCents: 500 }, getPaywallConfig().proofThresholds)).toBe(false);
  });

  it("fails idle-cash yield closed for stale rates and below-threshold deltas", () => {
    const stale = buildPotentialOpportunities({
      idleCash: {
        referenceDate: "2026-09-01",
        accounts: [{ id: "savings-1", accountType: "savings", balance: 10000, apy: 0.4 }],
      },
      isPro: true,
    });
    expect(stale.items.map((item) => item.sourceType)).not.toContain("idle_cash");

    const belowThreshold = buildPotentialOpportunities({
      idleCash: {
        referenceDate: "2026-07-08",
        accounts: [{ id: "savings-1", accountType: "savings", balance: 960, apy: 0.9 }],
      },
      isPro: true,
    });
    expect(belowThreshold.items.map((item) => item.sourceType)).not.toContain("idle_cash");

    const atThreshold = buildPotentialOpportunities({
      idleCash: {
        referenceDate: "2026-07-08",
        accounts: [{ id: "savings-1", accountType: "savings", balance: 1000, apy: 0.9 }],
      },
      isPro: true,
    });
    expect(atThreshold.items[0]).toMatchObject({ sourceType: "idle_cash", amountCents: 2500 });
  });

  it("redacts idle-cash details for free users", () => {
    const potential = buildPotentialOpportunities({
      idleCash: {
        referenceDate: "2026-07-08",
        accounts: [{ id: "savings-1", accountType: "savings", balance: 10000, apy: 0.4 }],
      },
      isPro: false,
    });

    expect(potential.items[0]).toMatchObject({
      sourceType: "idle_cash",
      title: "Cash yield opportunity spotted",
      detail: "$250-$500/yr potential bucket; exact account, amount, and listed rate stay gated until Pro.",
      restricted: true,
    });
    expect(potential.items[0].amountCents).toBeUndefined();
  });

  it("uses the existing renewal draft shape for detected subscription CTAs", () => {
    const renewal = buildRenewalFromDetectedSubscription(
      {
        id: "sub-1",
        name: "Storage Plan",
        cycleAmountCents: 999,
        monthlyAmountCents: 999,
        annualAmountCents: 11988,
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
