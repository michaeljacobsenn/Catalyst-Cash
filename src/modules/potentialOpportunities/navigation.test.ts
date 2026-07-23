import { describe, expect, it } from "vitest";

import type { PotentialOpportunityItem } from "./model";
import { buildPotentialOpportunityDestination } from "./navigation";

function item(
  action: PotentialOpportunityItem["action"],
  overrides: Partial<PotentialOpportunityItem> = {}
): PotentialOpportunityItem {
  return {
    id: `opportunity:${action}`,
    sourceKey: `source:${action}`,
    sourceType: "missed_rewards",
    title: "Opportunity",
    detail: "Evidence",
    actionLabel: "Review",
    action,
    observedAt: "2026-07-21",
    rankScore: 80,
    ...overrides,
  };
}

describe("buildPotentialOpportunityDestination", () => {
  it("scopes reward review to the exact confirmed merchant set", () => {
    expect(buildPotentialOpportunityDestination(item("review_best_card", {
      merchantKeys: ["uber-eats", "doordash", "uber-eats", "uber eats", "", "x".repeat(250)],
      transactionIds: ["tx-1", "tx-2", "tx-1"],
    }), 42)).toEqual({
      kind: "navigate",
      tab: "portfolio",
      viewState: {
        portfolioView: "ledger",
        ledgerFilter: {
          type: "reward-misses",
          merchantKeys: [
            "uber-eats",
            "doordash",
            "uber eats",
          ],
          transactionIds: ["tx-1", "tx-2"],
          confirmedOnly: true,
          homeEvidenceOnly: true,
        },
      },
    });
  });

  it("routes every restricted preview directly to the paywall", () => {
    expect(buildPotentialOpportunityDestination(item("review_best_card", {
      restricted: true,
      merchantKeys: ["merchant-one"],
    }))).toEqual({ kind: "paywall" });
  });

  it("fails safely for malformed runtime actions instead of navigating to an invalid tab", () => {
    expect(buildPotentialOpportunityDestination({ action: "tampered" })).toEqual({
      kind: "navigate",
      tab: "dashboard",
      viewState: { setupHighlight: "potential-opportunities" },
    });
    expect(buildPotentialOpportunityDestination(null)).toEqual({
      kind: "navigate",
      tab: "dashboard",
      viewState: { setupHighlight: "potential-opportunities" },
    });
  });

  it("focuses a welcome bonus only when it has a bounded target", () => {
    expect(buildPotentialOpportunityDestination(item("review_bonus_plan", {
      sourceType: "welcome_bonus",
      targetId: "bonus-1",
    }), 42)).toEqual({
      kind: "navigate",
      tab: "portfolio",
      viewState: {
        portfolioView: "rewards",
        setupHighlight: "rewards-welcome-bonuses",
        welcomeBonusFocus: { bonusId: "bonus-1", nonce: 42 },
      },
    });

    expect(buildPotentialOpportunityDestination(item("review_bonus_plan", {
      sourceType: "welcome_bonus",
      targetId: "x".repeat(121),
    }), 42)).toEqual({
      kind: "navigate",
      tab: "portfolio",
      viewState: {
        portfolioView: "rewards",
        setupHighlight: "rewards-welcome-bonuses",
      },
    });
  });

  it("opens the exact payout confirmation flow for a target-reached bonus", () => {
    expect(buildPotentialOpportunityDestination(item("confirm_bonus_payout", {
      sourceType: "welcome_bonus",
      targetId: "bonus-1",
    }), 42)).toEqual({
      kind: "navigate",
      tab: "portfolio",
      viewState: {
        portfolioView: "rewards",
        setupHighlight: "rewards-welcome-bonuses",
        welcomeBonusFocus: { bonusId: "bonus-1", nonce: 42, intent: "confirm_payout" },
      },
    });
  });

  it("preserves bounded opaque target IDs with legacy spaces and punctuation", () => {
    expect(buildPotentialOpportunityDestination(item("review_bonus_plan", {
      sourceType: "welcome_bonus",
      targetId: "legacy bonus:/#42?",
    }), 42)).toMatchObject({
      viewState: {
        welcomeBonusFocus: { bonusId: "legacy bonus:/#42?", nonce: 42 },
      },
    });

    expect(buildPotentialOpportunityDestination(item("review_renewal_savings", {
      sourceType: "renewal_savings",
      targetId: "renewal id/legacy#1",
    }), 42)).toMatchObject({
      viewState: {
        renewalSavingsFocus: { opportunityId: "renewal id/legacy#1", nonce: 42 },
      },
    });
  });

  it("rejects control characters without discarding other valid opaque IDs", () => {
    expect(buildPotentialOpportunityDestination(item("review_idle_cash", {
      sourceType: "idle_cash",
      targetIds: ["legacy savings #1", "unsafe\nid"],
    }), 42)).toMatchObject({
      viewState: { savingsAccountIds: ["legacy savings #1"] },
    });
  });

  it("uses typed savings-account arrays rather than comma parsing", () => {
    expect(buildPotentialOpportunityDestination(item("review_idle_cash", {
      sourceType: "idle_cash",
      targetId: "legacy,comma,payload",
      targetIds: ["savings-1", "savings-2"],
    }), 42)).toEqual({
      kind: "navigate",
      tab: "portfolio",
      viewState: {
        portfolioView: "vault",
        setupHighlight: "portfolio-vault",
        savingsAccountIds: ["savings-1", "savings-2"],
      },
    });
  });

  it("focuses the exact renewal opportunity and routes gated detection to paywall", () => {
    expect(buildPotentialOpportunityDestination(item("review_renewal_savings", {
      sourceType: "renewal_savings",
      targetId: "renewal-1",
    }), 42)).toEqual({
      kind: "navigate",
      tab: "cashflow",
      viewState: {
        cashflowView: "renewals",
        setupHighlight: "cashflow-renewal-savings",
        renewalSavingsFocus: {
          opportunityId: "renewal-1",
          origin: "dashboard_potential_opportunities",
          observedAt: "2026-07-21",
          nonce: 42,
        },
      },
    });
    expect(buildPotentialOpportunityDestination(item("unlock_detection"))).toEqual({
      kind: "paywall",
    });
  });

  it("drops malformed observed dates from the privacy-safe focus request", () => {
    for (const observedAt of ["2026-02-31", "2026-99-99"]) {
      expect(() => buildPotentialOpportunityDestination(item("review_renewal_savings", {
        sourceType: "renewal_savings",
        targetId: "renewal-1",
        observedAt,
      }), 42)).not.toThrow();
      expect(buildPotentialOpportunityDestination(item("review_renewal_savings", {
        sourceType: "renewal_savings",
        targetId: "renewal-1",
        observedAt,
      }), 42)).toEqual({
        kind: "navigate",
        tab: "cashflow",
        viewState: {
          cashflowView: "renewals",
          setupHighlight: "cashflow-renewal-savings",
          renewalSavingsFocus: {
            opportunityId: "renewal-1",
            origin: "dashboard_potential_opportunities",
            nonce: 42,
          },
        },
      });
    }
  });
});
