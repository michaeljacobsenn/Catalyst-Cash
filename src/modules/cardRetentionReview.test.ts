import { describe, it, expect } from "vitest";
import { buildCardRetentionReview as buildCardRetentionReviewProduction } from "./cardRetentionReview.js";

import type { Card } from "../types/index.js";

const REFERENCE_DATE = new Date("2026-07-24T12:00:00Z");

const card = (overrides: Partial<Card>): Card =>
  ({
    id: "card_1",
    institution: "Chase",
    name: "Chase Freedom Unlimited",
    limit: 10000,
    balance: 0,
    annualFee: 0,
    annualFeeSource: "user_confirmed",
    annualFeeCurrencyCode: "USD",
    ...overrides,
  }) as Card;
type CardRetentionOptions = NonNullable<Parameters<typeof buildCardRetentionReviewProduction>[1]>;

const buildCardRetentionReview = (
  cards: Parameters<typeof buildCardRetentionReviewProduction>[0],
  options: CardRetentionOptions = {},
) => buildCardRetentionReviewProduction(cards, { ...options, currencyCode: "USD" });
const findingFor = (review: ReturnType<typeof buildCardRetentionReview>, name: string) =>
  review?.findings.find((finding) => finding.cardName === name);

describe("buildCardRetentionReview", () => {
  it("flags a dormant fee card as a close candidate when nothing blocks it", () => {
    const review = buildCardRetentionReview(
      [
        card({ id: "keeper", name: "Chase Freedom Unlimited", limit: 20000, ownedSince: "2015-01-01" }),
        card({ id: "csr", name: "Chase Sapphire Reserve", limit: 3000, annualFee: 550, ownedSince: "2023-01-01" }),
      ],
      {
        benefitCreditsByCard: new Map([["csr", { totalValue: 0, usedValue: 0 }]]),
        spendByCard: new Map([
          ["keeper", { spend: 3000, count: 40 }],
          ["csr", { spend: 0, count: 0 }],
        ]),
        referenceDate: REFERENCE_DATE,
      }
    );

    const csr = findingFor(review, "Chase Sapphire Reserve");
    expect(csr?.verdict).toBe("close_candidate");
    expect(csr?.reasons.join(" ")).toContain("no spend observed in the last 90 days");
    expect(csr?.blockers).toEqual([]);
  });

  it("downgrades rather than closes when losing the limit would hurt utilization", () => {
    const review = buildCardRetentionReview(
      [
        card({ id: "small", name: "Chase Freedom Unlimited", limit: 2000, balance: 1500, ownedSince: "2015-01-01" }),
        // Closing this large limit would spike utilization on the remaining $2k.
        card({ id: "csr", name: "Chase Sapphire Reserve", limit: 20000, annualFee: 550, ownedSince: "2023-01-01" }),
      ],
      {
        benefitCreditsByCard: new Map([["csr", { totalValue: 0, usedValue: 0 }]]),
        spendByCard: new Map([
          ["small", { spend: 500, count: 8 }],
          ["csr", { spend: 0, count: 0 }],
        ]),
        referenceDate: REFERENCE_DATE,
      }
    );

    const csr = findingFor(review, "Chase Sapphire Reserve");
    expect(csr?.verdict).toBe("downgrade_candidate");
    expect(csr?.blockers.join(" ")).toContain("raises overall utilization");
    expect(csr?.utilizationDelta).toBeGreaterThan(5);
  });

  it("never returns close_candidate for the oldest account", () => {
    const review = buildCardRetentionReview(
      [
        card({ id: "oldest", name: "Chase Sapphire Reserve", limit: 3000, annualFee: 550, ownedSince: "2010-01-01" }),
        card({ id: "newer", name: "Chase Freedom Unlimited", limit: 20000, ownedSince: "2024-01-01" }),
      ],
      {
        benefitCreditsByCard: new Map([["oldest", { totalValue: 0, usedValue: 0 }]]),
        spendByCard: new Map([
          ["oldest", { spend: 0, count: 0 }],
          ["newer", { spend: 2000, count: 30 }],
        ]),
        referenceDate: REFERENCE_DATE,
      }
    );

    const oldest = findingFor(review, "Chase Sapphire Reserve");
    expect(oldest?.verdict).toBe("downgrade_candidate");
    expect(oldest?.blockers.join(" ")).toContain("Oldest tracked account");
  });

  it("blocks closing an account opened inside the last year", () => {
    const review = buildCardRetentionReview(
      [
        card({ id: "old", name: "Chase Freedom Unlimited", limit: 20000, ownedSince: "2012-01-01" }),
        card({ id: "new", name: "Chase Sapphire Reserve", limit: 3000, annualFee: 550, ownedSince: "2026-03-01" }),
      ],
      {
        benefitCreditsByCard: new Map([["new", { totalValue: 0, usedValue: 0 }]]),
        spendByCard: new Map([
          ["old", { spend: 1000, count: 20 }],
          ["new", { spend: 0, count: 0 }],
        ]),
        referenceDate: REFERENCE_DATE,
      }
    );

    const younger = findingFor(review, "Chase Sapphire Reserve");
    expect(younger?.verdict).toBe("downgrade_candidate");
    expect(younger?.blockers.join(" ")).toContain("cardholder agreement");
    expect(younger?.blockers.join(" ")).not.toContain("clawback");
  });

  it("keeps a fee card whose captured credits already cover the fee", () => {
    const review = buildCardRetentionReview(
      [card({ id: "csr", name: "Chase Sapphire Reserve", limit: 20000, annualFee: 550, ownedSince: "2022-01-01" })],
      {
        benefitCreditsByCard: new Map([["csr", { totalValue: 600, usedValue: 600 }]]),
        spendByCard: new Map([["csr", { spend: 0, count: 0 }]]),
        referenceDate: REFERENCE_DATE,
      }
    );

    const csr = findingFor(review, "Chase Sapphire Reserve");
    expect(csr?.verdict).toBe("keep");
    expect(csr?.netFeeCost).toBeLessThanOrEqual(0);
  });

  it("treats a waived fee as no cost to remove", () => {
    const review = buildCardRetentionReview(
      [
        card({
          id: "csp",
          name: "Chase Sapphire Preferred",
          limit: 9000,
          annualFee: 95,
          annualFeeWaived: true,
          ownedSince: "2022-01-01",
        }),
      ],
      { spendByCard: new Map([["csp", { spend: 0, count: 0 }]]), referenceDate: REFERENCE_DATE }
    );

    const csp = findingFor(review, "Chase Sapphire Preferred");
    expect(csp?.verdict).toBe("monitor");
    expect(csp?.netFeeCost).toBeNull();
  });

  it("never suggests closing a no-fee card just because it is unused", () => {
    const review = buildCardRetentionReview(
      [card({ id: "free", name: "Chase Freedom Unlimited", limit: 5000, ownedSince: "2020-01-01" })],
      { spendByCard: new Map([["free", { spend: 0, count: 0 }]]), referenceDate: REFERENCE_DATE }
    );

    const free = findingFor(review, "Chase Freedom Unlimited");
    expect(free?.verdict).toBe("monitor");
    expect(free?.reasons.join(" ")).toContain("closing saves no fee");
  });

  it("withholds an unverified catalog baseline from fee-card retention guidance", () => {
    const review = buildCardRetentionReview(
      [card({ id: "cfu", name: "Chase Freedom Unlimited", limit: 20000, annualFee: 95, ownedSince: "2020-01-01" })],
      {
        benefitCreditsByCard: new Map([["cfu", { totalValue: 0, usedValue: 0 }]]),
        spendByCard: new Map([["cfu", { spend: 6000, count: 90 }]]),
        referenceDate: REFERENCE_DATE,
      }
    );

    const cfu = findingFor(review, "Chase Freedom Unlimited");
    expect(cfu?.verdict).toBe("monitor");
    expect(cfu?.minimumRewardValue).toBeNull();
    expect(cfu?.reasons.join(" ")).toContain("earn structure is unresolved");
  });

  it("says so when no ledger is available instead of assuming disuse", () => {
    // Two cards, and the fee card is neither the oldest nor limit-significant, so
    // nothing incidental blocks a closure — only the missing usage data does.
    const review = buildCardRetentionReview(
      [
        card({ id: "old", name: "Chase Freedom Unlimited", limit: 20000, ownedSince: "2010-01-01" }),
        card({ id: "csr", name: "Chase Sapphire Reserve", limit: 1000, annualFee: 550, ownedSince: "2022-01-01" }),
      ],
      {
        benefitCreditsByCard: new Map([["csr", { totalValue: 0, usedValue: 0 }]]),
        referenceDate: REFERENCE_DATE,
      }
    );

    const csr = findingFor(review, "Chase Sapphire Reserve");
    expect(csr?.spend90Days).toBeNull();
    expect(csr?.blockers).toEqual([]);
    expect(csr?.reasons.join(" ")).toContain("no usage data is attributed to this card");
    // The old catch-all reason claimed "No ledger retained", which is false when a
    // ledger exists and only this card lacks attribution.
    expect(csr?.reasons.join(" ")).not.toContain("No ledger retained");
    // Absent evidence must not produce any action recommendation.
    expect(csr?.verdict).toBe("monitor");
  });

  it("sorts actionable candidates ahead of keepers", () => {
    const review = buildCardRetentionReview(
      [
        card({ id: "keeper", name: "Chase Freedom Unlimited", limit: 20000, ownedSince: "2015-01-01" }),
        card({ id: "csr", name: "Chase Sapphire Reserve", limit: 3000, annualFee: 550, ownedSince: "2023-01-01" }),
      ],
      {
        benefitCreditsByCard: new Map([["csr", { totalValue: 0, usedValue: 0 }]]),
        spendByCard: new Map([
          ["keeper", { spend: 3000, count: 40 }],
          ["csr", { spend: 0, count: 0 }],
        ]),
        referenceDate: REFERENCE_DATE,
      }
    );

    expect(review?.findings[0]?.cardName).toBe("Chase Sapphire Reserve");
  });

  it("carries the 90-day-window limit on any disuse-driven verdict", () => {
    const review = buildCardRetentionReview(
      [
        card({ id: "old", name: "Chase Freedom Unlimited", limit: 20000, ownedSince: "2012-01-01" }),
        card({ id: "csr", name: "Chase Sapphire Reserve", limit: 1000, annualFee: 550, ownedSince: "2022-01-01" }),
      ],
      {
        benefitCreditsByCard: new Map([["csr", { totalValue: 0, usedValue: 0 }]]),
        spendByCard: new Map([
          ["old", { spend: 1000, count: 20 }],
          ["csr", { spend: 0, count: 0 }],
        ]),
        referenceDate: REFERENCE_DATE,
      }
    );

    // A travel card used once a year looks identical to a dead one in 90 days, so
    // the caveat must travel with the verdict rather than living only in the prompt.
    const csr = findingFor(review, "Chase Sapphire Reserve");
    expect(csr?.reasons.join(" ")).toContain("seasonal or once-a-year card");
  });

  it("uses a supplied earn profile instead of recomputing it", () => {
    // Deliberately implausible baseline: if the engine recomputed rates from the
    // catalog it would find ~1.5x, not 40x, and would not clear the fee.
    const review = buildCardRetentionReview(
      [card({ id: "cfu", name: "Chase Freedom Unlimited", limit: 20000, annualFee: 550, ownedSince: "2020-01-01" })],
      {
        benefitCreditsByCard: new Map([["cfu", { totalValue: 0, usedValue: 0 }]]),
        spendByCard: new Map([["cfu", { spend: 1000, count: 10 }]]),
        earnProfiles: new Map([
          [
            "cfu",
            {
              catalogKey: "Chase Freedom Unlimited",
              catalogMatched: true,
              currency: "CASH",
              centsPerPoint: 1,
              catchAllMultiplier: 40,
              catchAllYield: 40,
              bonusRates: [],
              rotatingCategories: [],
              requiresCategorySelection: false,
            },
          ],
        ]),
        referenceDate: REFERENCE_DATE,
      }
    );

    const cfu = findingFor(review, "Chase Freedom Unlimited");
    expect(cfu?.minimumRewardValue).toBe(1600);
    expect(cfu?.verdict).toBe("keep");
  });

  it("never screens a merchant-restricted reward as a $0 cash value", () => {
    // 2% in T-Mobile Rewards is redeemable only with T-Mobile: its cash value is unknown, not zero.
    const review = buildCardRetentionReview(
      [card({ id: "tmo", name: "T-Mobile Visa", limit: 5000, annualFee: 0, ownedSince: "2020-01-01" })],
      {
        benefitCreditsByCard: new Map([["tmo", { totalValue: 0, usedValue: 0 }]]),
        spendByCard: new Map([["tmo", { spend: 1000, count: 10 }]]),
        earnProfiles: new Map([["tmo", {
          catalogKey: "T-Mobile Visa", catalogMatched: true, currency: "TMOBILE_REWARDS", centsPerPoint: 0,
          catchAllMultiplier: 2, catchAllYield: 0, bonusRates: [], rotatingCategories: [], requiresCategorySelection: false,
        }]]),
        referenceDate: REFERENCE_DATE,
      }
    );
    expect(findingFor(review, "T-Mobile Visa")?.minimumRewardValue).toBeNull();
  });

  it("never claims active use for a no-fee card with unattributed usage", () => {
    const review = buildCardRetentionReview(
      [card({ id: "manual", name: "Chase Freedom Unlimited", limit: 5000, ownedSince: "2019-01-01" })],
      { referenceDate: REFERENCE_DATE }
    );

    const manual = findingFor(review, "Chase Freedom Unlimited");
    expect(manual?.spend90Days).toBeNull();
    expect(manual?.verdict).toBe("keep");
    // Unknown usage is not evidence of use.
    expect(manual?.reasons.join(" ")).not.toContain("in active use");
    expect(manual?.reasons.join(" ")).toContain("no usage data is attributed");
  });

  it("ignores a future ownedSince instead of reporting a negative age", () => {
    const review = buildCardRetentionReview(
      [
        card({ id: "real", name: "Chase Freedom Unlimited", limit: 20000, ownedSince: "2015-01-01" }),
        // Data-entry error: opened date in the future.
        card({ id: "typo", name: "Chase Sapphire Reserve", limit: 1000, annualFee: 550, ownedSince: "2027-01-01" }),
      ],
      {
        benefitCreditsByCard: new Map([["typo", { totalValue: 0, usedValue: 0 }]]),
        spendByCard: new Map([
          ["real", { spend: 1000, count: 20 }],
          ["typo", { spend: 0, count: 0 }],
        ]),
        referenceDate: REFERENCE_DATE,
      }
    );

    const typo = findingFor(review, "Chase Sapphire Reserve");
    expect(typo?.accountAgeMonths).toBeNull();
    expect(typo?.blockers.join(" ")).toContain("Open date is unknown or invalid");
    expect(typo?.blockers.join(" ")).not.toContain("Opened -");
    expect(typo?.blockers.join(" ")).not.toContain("month(s) ago");
    expect(typo?.verdict).not.toBe("close_candidate");
  });

  it("keeps money out of reason prose so currency formatting stays consistent", () => {
    const review = buildCardRetentionReview(
      [
        card({ id: "old", name: "Chase Freedom Unlimited", limit: 20000, ownedSince: "2012-01-01" }),
        card({ id: "csr", name: "Chase Sapphire Reserve", limit: 1000, annualFee: 550, ownedSince: "2022-01-01" }),
      ],
      {
        benefitCreditsByCard: new Map([["csr", { totalValue: 300, usedValue: 100 }]]),
        spendByCard: new Map([
          ["old", { spend: 1000, count: 20 }],
          ["csr", { spend: 40, count: 1 }],
        ]),
        referenceDate: REFERENCE_DATE,
      }
    );

    // Amounts belong to the structured fields, which the prompt renderers format
    // in the user's currency; bare numbers in prose read as unlabeled figures.
    // Non-money numbers (a "90 days" window) stay allowed.
    const csr = findingFor(review, "Chase Sapphire Reserve");
    expect(csr?.netFeeCost).toBe(450);
    expect(csr?.creditsCaptured).toBe(100);
    const prose = csr?.reasons.join(" ") ?? "";
    for (const amount of ["550", "450", "300", "100", "40"]) {
      expect(prose).not.toContain(amount);
    }
  });

  it("does not treat a supplied baseline estimate below the fee as proof the card is underwater", () => {
    const review = buildCardRetentionReview(
      [
        card({ id: "old", name: "Chase Freedom Unlimited", limit: 20000, ownedSince: "2012-01-01" }),
        card({ id: "fee", name: "Chase Sapphire Reserve", limit: 3000, annualFee: 550, ownedSince: "2022-01-01" }),
      ],
      {
        benefitCreditsByCard: new Map([["fee", { totalValue: 0, usedValue: 0 }]]),
        spendByCard: new Map([
          ["old", { spend: 1000, count: 20 }],
          ["fee", { spend: 40, count: 1 }],
        ]),
        earnProfiles: new Map([["fee", {
          catalogKey: "Chase Sapphire Reserve",
          catalogMatched: true,
          currency: "CASH",
          centsPerPoint: 1,
          catchAllMultiplier: 1,
          catchAllYield: 1,
          bonusRates: [],
          rotatingCategories: [],
          requiresCategorySelection: false,
        }]]),
        referenceDate: REFERENCE_DATE,
      }
    );

    const fee = findingFor(review, "Chase Sapphire Reserve");
    expect(fee?.minimumRewardValue).toBeLessThan(550);
    expect(fee?.verdict).toBe("monitor");
    expect(fee?.reasons.join(" ")).toContain("does not prove the card is underwater");
  });

  it("keeps missing benefit usage from becoming a downgrade or closure recommendation", () => {
    const review = buildCardRetentionReview(
      [
        card({ id: "old", name: "Chase Freedom Unlimited", limit: 20000, ownedSince: "2012-01-01" }),
        card({ id: "fee", name: "Chase Sapphire Reserve", limit: 3000, annualFee: 550, ownedSince: "2022-01-01" }),
      ],
      {
        spendByCard: new Map([
          ["old", { spend: 1000, count: 20 }],
          ["fee", { spend: 0, count: 0 }],
        ]),
        referenceDate: REFERENCE_DATE,
      }
    );

    const fee = findingFor(review, "Chase Sapphire Reserve");
    expect(fee).toMatchObject({
      creditsTracked: false,
      creditsCaptured: null,
      netFeeCost: null,
      verdict: "monitor",
    });
    expect(fee?.blockers.join(" ")).toContain("Benefit usage is not tracked");
  });

  it("blocks closure when the card is the only modeled revolving limit", () => {
    const review = buildCardRetentionReview(
      [
        card({
          id: "charge",
          name: "American Express Gold Credit Card",
          cardType: "charge",
          limit: 0,
          annualFee: 0,
          ownedSince: "2010-01-01",
        }),
        card({ id: "fee", name: "Chase Sapphire Reserve", limit: 3000, annualFee: 550, ownedSince: "2022-01-01" }),
      ],
      {
        benefitCreditsByCard: new Map([["fee", { totalValue: 0, usedValue: 0 }]]),
        spendByCard: new Map([
          ["charge", { spend: 1000, count: 20 }],
          ["fee", { spend: 0, count: 0 }],
        ]),
        referenceDate: REFERENCE_DATE,
      }
    );

    const fee = findingFor(review, "Chase Sapphire Reserve");
    expect(fee?.verdict).toBe("downgrade_candidate");
    expect(fee?.blockers.join(" ")).toContain("Only modeled revolving credit limit");
  });

  it("blocks closure and suppresses utilization math when a card balance is unknown", () => {
    const review = buildCardRetentionReview(
      [
        card({ id: "keeper", name: "Chase Freedom Unlimited", limit: 20000, balance: 0, ownedSince: "2015-01-01" }),
        card({ id: "fee", name: "Chase Sapphire Reserve", limit: 3000, balance: undefined, annualFee: 550, ownedSince: "2023-01-01" }),
      ],
      {
        benefitCreditsByCard: new Map([["fee", { totalValue: 0, usedValue: 0 }]]),
        spendByCard: new Map([
          ["keeper", { spend: 3000, count: 40 }],
          ["fee", { spend: 0, count: 0 }],
        ]),
        referenceDate: REFERENCE_DATE,
      }
    );

    const finding = findingFor(review, "Chase Sapphire Reserve");
    expect(review?.utilizationNow).toBeNull();
    expect(finding?.utilizationIfClosed).toBeNull();
    expect(finding?.verdict).toBe("downgrade_candidate");
    expect(finding?.blockers.join(" ")).toContain("Balance is unknown");
  });

  it("keeps an untagged legacy 550 fee display-only and out of retention math", () => {
    const legacyCard = {
      id: "legacy-fee",
      institution: "Chase",
      name: "Chase Sapphire Reserve",
      limit: 3000,
      balance: 0,
      annualFee: 550,
      ownedSince: "2022-01-01",
    } as Card;
    const review = buildCardRetentionReview([legacyCard], {
      benefitCreditsByCard: new Map([["legacy-fee", { totalValue: 600, usedValue: 600 }]]),
      spendByCard: new Map([["legacy-fee", { spend: 0, count: 0 }]]),
      referenceDate: REFERENCE_DATE,
    });

    const finding = review?.findings[0];
    expect(legacyCard.annualFee).toBe(550);
    expect(finding).toMatchObject({
      annualFee: 0,
      annualFeeKnown: false,
      netFeeCost: null,
      verdict: "monitor",
    });
    expect(finding?.reasons.join(" ")).toContain("Annual-fee data is missing");
    expect(finding?.reasons.join(" ")).not.toContain("known annual fee");
  });

  it("treats a missing annual fee as unknown rather than zero", () => {
    const review = buildCardRetentionReview([
      card({ id: "unknown-fee", annualFee: undefined, ownedSince: "2020-01-01" }),
    ], { referenceDate: REFERENCE_DATE });

    const finding = review?.findings[0];
    expect(finding?.annualFeeKnown).toBe(false);
    expect(finding?.verdict).toBe("monitor");
    expect(finding?.reasons.join(" ")).toContain("Annual-fee data is missing");
    expect(finding?.reasons.join(" ")).not.toContain("No annual fee is currently in effect");
  });

  it("returns null for an empty portfolio", () => {
    expect(buildCardRetentionReview([])).toBeNull();
    expect(buildCardRetentionReview(null)).toBeNull();
  });
});
