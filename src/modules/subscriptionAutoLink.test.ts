import { describe, expect, it } from "vitest";

import { createEmptyRenewalLedgerLinkStore } from "./renewalLedgerLinks/normalize.js";
import type { DetectedRenewalSuggestion, RenewalLedgerTransaction } from "./renewalLedgerLinks/types.js";
import { planDetectedSubscriptionAutoLinks } from "./subscriptionAutoLink.js";

const renewal = (id = "spotify-renewal", overrides = {}) => ({
  id,
  name: "Spotify Premium",
  amount: 9.99,
  interval: 1,
  intervalUnit: "months",
  nextDue: "2026-08-15",
  chargedToId: "card-1",
  ...overrides,
});

const transaction = (id: string, date: string, overrides = {}): RenewalLedgerTransaction => ({
  id,
  merchantName: "Spotify",
  merchantKey: "spotify",
  amount: 9.99,
  date,
  linkedCardId: "card-1",
  pending: false,
  ...overrides,
});

const transactions = [
  transaction("spotify-may", "2026-05-15"),
  transaction("spotify-jun", "2026-06-15"),
  transaction("spotify-jul", "2026-07-15"),
];

const candidate = (overrides: Partial<DetectedRenewalSuggestion> = {}): DetectedRenewalSuggestion => ({
  id: "spotify-suggestion",
  dismissalKey: "spotify-evidence",
  name: "Spotify",
  merchantKey: "spotify",
  transactionIds: transactions.map((row) => String(row.id)),
  occurrenceCount: 3,
  evidenceLevel: "confirmed_recurring",
  amountStability: "stable",
  cycleAmountCents: 999,
  monthlyAmountCents: 999,
  annualAmountCents: 11988,
  interval: 1,
  intervalUnit: "months",
  cadence: "monthly",
  nextDue: "2026-08-15",
  lastSeenAt: "2026-07-15",
  paymentSource: { id: "card-1", type: "card", label: "Everyday Card" },
  seriesId: "spotify-series",
  laneId: "spotify-lane",
  matchTier: "strong",
  category: "subs",
  source: "Detected from 3 transactions",
  amount: 9.99,
  chargedTo: "Everyday Card",
  chargedToId: "card-1",
  chargedToType: "card",
  txDate: "2026-07-15",
  frequency: "monthly",
  ...overrides,
});

describe("planDetectedSubscriptionAutoLinks", () => {
  it("promotes a unique exact strong match to a durable auto-link plan", () => {
    const plans = planDetectedSubscriptionAutoLinks({
      candidates: [candidate()],
      existingRenewals: [renewal()],
      transactions,
      relationshipStore: createEmptyRenewalLedgerLinkStore("2026-07-16T00:00:00Z"),
    });

    expect([...plans.values()]).toEqual([
      expect.objectContaining({
        candidate: expect.objectContaining({ id: "spotify-suggestion" }),
        renewal: expect.objectContaining({ id: "spotify-renewal" }),
        transactions,
      }),
    ]);
  });

  it("fails closed on price drift, weak evidence, missing source identity, and prior relationship decisions", () => {
    const baseStore = createEmptyRenewalLedgerLinkStore("2026-07-16T00:00:00Z");
    const relationshipStore = {
      ...baseStore,
      byRenewalId: {
        "spotify-renewal": {
          renewalId: "spotify-renewal",
          mode: "manual_only" as const,
          futureMatchingApproved: false,
          merchantKeys: ["spotify"],
          merchantEntityIds: [],
          cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-07-15", dayWindow: 3 },
          amountPolicy: { expectedCycleCents: 999, behavior: "fixed" as const, toleranceCents: 200 },
          anchors: [],
          exclusions: [],
          priceReviewDismissals: [],
          provenance: "manual" as const,
          createdAt: "2026-07-16T00:00:00Z",
          updatedAt: "2026-07-16T00:00:00Z",
        },
      },
    };
    const cases = [
      { candidate: candidate(), renewals: [renewal("spotify-renewal", { amount: 10.99 })], rows: transactions, store: baseStore },
      { candidate: candidate({ matchTier: "likely" }), renewals: [renewal()], rows: transactions, store: baseStore },
      { candidate: candidate({ chargedToId: "", paymentSource: { id: "", type: "", label: "" } }), renewals: [renewal()], rows: transactions, store: baseStore },
      { candidate: candidate(), renewals: [renewal()], rows: transactions, store: relationshipStore },
    ];

    for (const testCase of cases) {
      expect(planDetectedSubscriptionAutoLinks({
        candidates: [testCase.candidate],
        existingRenewals: testCase.renewals,
        transactions: testCase.rows,
        relationshipStore: testCase.store,
      }).size).toBe(0);
    }
  });

  it("leaves equal competing expenses and multiple billing lanes for review", () => {
    const duplicateRenewal = renewal("spotify-duplicate");
    const competingPlans = planDetectedSubscriptionAutoLinks({
      candidates: [candidate()],
      existingRenewals: [renewal(), duplicateRenewal],
      transactions,
      relationshipStore: createEmptyRenewalLedgerLinkStore("2026-07-16T00:00:00Z"),
    });
    const multiLanePlans = planDetectedSubscriptionAutoLinks({
      candidates: [candidate(), candidate({ id: "spotify-second-lane", laneId: "spotify-second-lane" })],
      existingRenewals: [renewal()],
      transactions,
      relationshipStore: createEmptyRenewalLedgerLinkStore("2026-07-16T00:00:00Z"),
    });

    expect(competingPlans.size).toBe(0);
    expect(multiLanePlans.size).toBe(0);
  });

  it("never promotes finite-installment evidence even when a caller labels it strong", () => {
    const plans = planDetectedSubscriptionAutoLinks({
      candidates: [candidate({
        evidenceLevel: "probable_bnpl",
        broadCategory: "installments",
        expectedEndDate: "2026-08-15",
        totalInstallmentCount: 4,
        completedInstallmentCount: 3,
        remainingInstallmentCount: 1,
        remainingAmountCents: 999,
      })],
      existingRenewals: [renewal()],
      transactions,
      relationshipStore: createEmptyRenewalLedgerLinkStore("2026-07-16T00:00:00Z"),
    });

    expect(plans.size).toBe(0);
  });
});
