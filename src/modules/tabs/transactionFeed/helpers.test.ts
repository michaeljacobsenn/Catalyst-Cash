import { describe, expect, it } from "vitest";

import {
  buildCSV,
  buildRewardComparison,
  estimateRewardCapUsage,
  estimateStatementCycleSpend,
  formatRewardRate,
  formatTransactionTime,
  getPeerTransferDisplayName,
  getCategoryLabel,
  getNormalizedCategoryKey,
  isPeerTransferLikeTransaction,
  isRewardEligibleTransaction,
  isTransactionInSameMonth,
  normalizeTransactionResult,
} from "./helpers";
import { inferMerchantIdentity } from "../../../../shared/merchantIdentity";

function buildManualRewardComparison(...args: Parameters<typeof buildRewardComparison>) {
  const [transaction, cards, customValuations, options] = args;
  return buildRewardComparison(transaction, cards, customValuations, {
    ...(options || {}),
    evidenceMode: "manual-preview",
  });
}

describe("transaction feed helpers", () => {
  it("normalizes legacy transaction payloads", () => {
    expect(normalizeTransactionResult({ transactions: [{ id: "1" }], fetchedAt: "now" })).toEqual({
      data: [{ id: "1" }],
      fetchedAt: "now",
    });

    expect(normalizeTransactionResult({ data: [{ id: "2" }] })).toEqual({
      data: [{ id: "2" }],
      fetchedAt: "",
    });
  });

  it("buildCSV exports debit and credit signs correctly", () => {
    const csv = buildCSV([
      {
        date: "2026-03-01",
        description: 'Coffee "Shop"',
        amount: 8.75,
        isCredit: false,
        category: "food",
        accountName: "Checking",
        institution: "Capital One",
        pending: false,
      },
      {
        date: "2026-03-02",
        description: "Payroll",
        amount: 1200,
        isCredit: true,
        category: "income",
        accountName: "Checking",
        institution: "Capital One",
        pending: false,
      },
    ]);

    expect(csv).toContain('"Coffee ""Shop"""');
    expect(csv).toContain("-8.75");
    expect(csv).toContain("1200");
    expect(csv).toContain("Credit");
    expect(csv).toContain("Debit");
  });

  it("normalizes inconsistent ledger categories into canonical labels", () => {
    expect(getNormalizedCategoryKey("Dining", "Chick-fil-A")).toBe("food and drink");
    expect(getCategoryLabel("Dining", "Chick-fil-A")).toBe("Food & Drink");

    expect(getNormalizedCategoryKey("food and drink", "Skolniks")).toBe("food and drink");
    expect(getCategoryLabel("food and drink", "Skolniks")).toBe("Food & Drink");

    expect(getNormalizedCategoryKey("general merchandise", "Legalzoom")).toBe("shopping");
    expect(getCategoryLabel("general merchandise", "Legalzoom")).toBe("Shopping");

    expect(getNormalizedCategoryKey("ATM Withdrawal", "Cash withdrawal")).toBe("transfer");
    expect(getCategoryLabel("ATM Withdrawal", "Cash withdrawal")).toBe("Transfer");

    expect(getNormalizedCategoryKey("medical", "Urgent care")).toBe("health and wellness");
    expect(getCategoryLabel("gym", "Active & Fit Direct")).toBe("Health & Wellness");

    expect(getNormalizedCategoryKey("home improvement", "Hardware store")).toBe("home and bills");
    expect(getCategoryLabel("home improvement", "Hardware store")).toBe("Home & Bills");

    expect(getNormalizedCategoryKey("bank fees", "Monthly service fee")).toBe("fees and interest");
    expect(getCategoryLabel("interest", "Savings interest")).toBe("Fees & Interest");

    expect(getNormalizedCategoryKey("loan payments", "Acura")).toBe("payments");
    expect(getCategoryLabel("loan disbursements", "Payment Thank You-Mobile")).toBe("Payments");
    expect(getCategoryLabel("transfer in", "Zelle payment from Michael")).toBe("Transfer");

    expect(getNormalizedCategoryKey("Transport", "Shell")).toBe("gas and transportation");
    expect(getCategoryLabel("transportation gas stations", "Shell")).toBe("Gas & Transportation");
    expect(getCategoryLabel("streaming", "Netflix Standard")).toBe("Streaming");
    expect(getCategoryLabel("insurance", "GEICO Auto Insurance")).toBe("Insurance");
  });

  it("normalizes payment-thank-you descriptors even when the source category is noisy", () => {
    expect(getNormalizedCategoryKey("other", "MOBILE PAYMENT - THANK YOU")).toBe("payments");
    expect(getCategoryLabel("other", "ONLINE PAYMENT, THANK YOU")).toBe("Payments");
    expect(getCategoryLabel("", "Autopay confirmation")).toBe("Payments");
  });

  it("keeps peer transfer counterparties from collapsing to merchant brands", () => {
    const transaction = {
      category: "transfer",
      description: "Albert",
      merchantName: "Albert",
      name: "MATTHEW ALBERT",
    };

    expect(isPeerTransferLikeTransaction(transaction)).toBe(true);
    expect(getPeerTransferDisplayName(transaction, transaction.description)).toBe("Matthew Albert");
  });

  it("does not treat ordinary PayPal merchant purchases as peer transfers", () => {
    expect(isPeerTransferLikeTransaction({
      category: "shopping",
      description: "PayPal *Nike",
      merchantName: "Nike",
      name: "PAYPAL *NIKE",
    })).toBe(false);
  });

  it("matches only transactions in the same calendar month as the reference date", () => {
    const referenceDate = new Date("2026-03-18T12:00:00");

    expect(isTransactionInSameMonth("2026-03-01", referenceDate)).toBe(true);
    expect(isTransactionInSameMonth("2026-03-31", referenceDate)).toBe(true);
    expect(isTransactionInSameMonth("2026-02-28", referenceDate)).toBe(false);
    expect(isTransactionInSameMonth("2025-03-18", referenceDate)).toBe(false);
    expect(isTransactionInSameMonth("", referenceDate)).toBe(false);
  });

  it("matches real ledger issuer-name variants before realized rewards are counted", () => {
    const comparison = buildManualRewardComparison(
      {
        amount: 25.02,
        category: "shopping",
        merchantName: "Apple",
        accountName: "American Express Blue Business Plus",
        institution: "American Express",
      },
      [
        { id: "blue-biz", name: "American Express Blue Biz Plus", institution: "American Express" },
        { id: "prime", name: "Amazon Visa", institution: "Chase" },
      ] as never[],
      undefined
    );
    expect(comparison?.usedCardMatched).toBe(true);
    expect(comparison?.usedCardMatchSource).toBe("account_name");
    expect(comparison?.usedDisplayName).toBe("American Express Blue Biz Plus");
    expect(comparison?.actualYield).toBeGreaterThan(0);
    expect(comparison?.actualRewardValue).toBeGreaterThan(0);
  });

  it("does not rank cards for transfers, payments, or investment contributions", () => {
    const cards = [{ id: "best", name: "Capital One Venture X Rewards Credit Card" }] as never[];
    const nonPurchases = [
      { amount: 325, category: "transfer", description: "Transfer to Emergency Fund" },
      { amount: 125, category: "other", description: "Venmo payment to Alex", name: "VENMO PAYMENT TO ALEX" },
      { amount: 212, category: "shopping", description: "Cash App Money Sent John" },
      { amount: 500, category: "investment", description: "Roth IRA Contribution" },
      { amount: 350, category: "investment", description: "401(k) Contribution" },
      { amount: 967, category: "payments", description: "Extra payment to SavorOne" },
      { amount: 621, category: "services", description: "NYS DTF PIT Tax Paymnt" },
      { amount: 1840, category: "government and non profit", description: "IRS Direct Pay Estimated Tax Payment" },
      { amount: 2100, category: "education", description: "Tuition Payment" },
      { amount: 2400, category: "home and bills", description: "Rent Payment Portal" },
      { amount: 682, category: "auto", description: "Acura ZDX" },
      { amount: 682, category: "gas", description: "Acura ZDX" },
      { amount: 682, category: "services", description: "Acura Financial Payment" },
    ];

    for (const transaction of nonPurchases) {
      expect(isRewardEligibleTransaction(transaction)).toBe(false);
      expect(buildManualRewardComparison(transaction, cards, undefined)).toBeNull();
    }
  });

  it("preserves best-card caveats in reward comparisons", () => {
    const comparison = buildManualRewardComparison(
      {
        amount: 140,
        category: "travel",
        merchantName: "Hilton Garden Inn",
      },
      [{ id: "cfu", name: "Chase Freedom Unlimited" }] as never[],
      undefined
    );

    expect(comparison?.bestCardNotes).toContain("Chase Travel");
    expect(comparison?.optimalYield).toBe(2.25);
  });

  it("falls back to a baseline estimate when the used card cannot be matched", () => {
    const comparison = buildManualRewardComparison(
      {
        amount: 80,
        category: "shopping",
        accountName: "Unknown Debit Card",
      },
      [{ id: "best", name: "Apple Card" }] as never[],
      undefined
    );

    expect(comparison?.usedCardMatched).toBe(false);
    expect(comparison?.actualYield).toBe(1);
    expect(comparison?.actualRewardValue).toBeCloseTo(0.8);
    expect(comparison?.optimalRewardValue).toBeCloseTo(1.6);
    expect(comparison?.incrementalRewardValue).toBeCloseTo(0.8);
  });

  it("does not guess the used card from institution alone when multiple cards share the issuer", () => {
    const comparison = buildManualRewardComparison(
      {
        amount: 75,
        category: "travel",
        institution: "Chase",
      },
      [
        { id: "csp", name: "Chase Sapphire Preferred", institution: "Chase" },
        { id: "cfu", name: "Chase Freedom Unlimited", institution: "Chase" },
      ] as never[],
      undefined
    );

    expect(comparison?.usedCardMatched).toBe(false);
    expect(comparison?.usedDisplayName).toBe("Chase");
  });

  it("prefers a stable linkedCardId over issuer-level heuristics", () => {
    const comparison = buildManualRewardComparison(
      {
        amount: 60,
        category: "shopping",
        institution: "Chase",
        linkedCardId: "linked-card",
      },
      [
        { id: "other-card", name: "Chase Freedom Unlimited", institution: "Chase" },
        { id: "linked-card", name: "Prime Visa", institution: "Chase" },
        { id: "best", name: "Apple Card" },
      ] as never[],
      undefined
    );

    expect(comparison?.usedCardMatched).toBe(true);
    expect(comparison?.usedDisplayName).toBe("Prime Visa");
  });

  it("matches the used card by Plaid account id when the linked card id is not present", () => {
    const comparison = buildManualRewardComparison(
      {
        amount: 100,
        category: "online_shopping",
        accountId: "acct_prime",
        merchantName: "Amazon.com",
      },
      [
        { id: "prime", name: "Prime Visa", _plaidAccountId: "acct_prime" },
        { id: "best", name: "Apple Card" },
      ] as never[],
      undefined
    );

    expect(comparison?.usedCardMatched).toBe(true);
    expect(comparison?.usedDisplayName).toBe("Prime Visa");
    expect(comparison?.actualYield).toBe(5);
    expect(comparison?.usedCardMatchConfidence).toBe("high");
  });

  it("does not show a missed Amazon opportunity when Prime Visa already earns the same rate", () => {
    const comparison = buildManualRewardComparison(
      {
        amount: 19.6,
        category: "shopping",
        description: "Amazon",
        merchantName: "Amazon",
        linkedCardId: "prime",
      },
      [
        { id: "prime", name: "Prime Visa", institution: "Chase" },
        { id: "business-prime", name: "Amazon Business Prime Card", institution: "American Express" },
      ] as never[],
      undefined
    );

    expect(comparison?.usedCardMatched).toBe(true);
    expect(comparison?.actualYield).toBe(5);
    expect(comparison?.optimalYield).toBe(5);
    expect(comparison?.incrementalRewardValue).toBe(0);
    expect(comparison?.usedOptimal).toBe(true);
  });

  it("keeps the non-Prime Amazon Visa below the Prime Amazon cards on Amazon purchases", () => {
    const comparison = buildManualRewardComparison(
      {
        amount: 19.6,
        category: "shopping",
        description: "Amazon",
        merchantName: "Amazon",
        linkedCardId: "amazon-visa",
      },
      [
        { id: "amazon-visa", name: "Amazon Visa", institution: "Chase" },
        { id: "business-prime", name: "Amazon Business Prime Card", institution: "American Express" },
      ] as never[],
      undefined
    );

    expect(comparison?.usedCardMatched).toBe(true);
    expect(comparison?.actualYield).toBe(3);
    expect(comparison?.optimalYield).toBe(5);
    expect(comparison?.incrementalRewardValue).toBeCloseTo(0.39);
    expect(comparison?.usedOptimal).toBe(false);
  });

  it("infers dining for Shake Shack despite a generic 'Food and Drink' Plaid category", () => {
    // Regression: Ledger rows for restaurants without a dining keyword in
    // the merchant name (e.g. "Shake Shack") used to fall to catch-all,
    // letting Venture's 2x CAPITAL_ONE (~2.9% effective) beat raw 3% cash
    // dining cards. With explicit brand aliases for major chains, the
    // dining card should now win on these ledger comparisons.
    const comparison = buildManualRewardComparison(
      {
        amount: 13.32,
        category: "Food and Drink",
        merchantName: "Shake Shack",
        description: "Shake Shack",
        linkedBankAccountId: "bank_1",
      },
      [
        { id: "venture", name: "Capital One Venture Rewards Credit Card", institution: "Capital One" },
        { id: "flex", name: "Chase Freedom Flex", institution: "Chase" },
      ] as never[],
      undefined
    );

    // Dining card should beat Venture's catch-all when category is correctly inferred.
    expect(comparison?.bestCard?.id).toBe("flex");
  });

  it("uses merchant identity and Plaid detail categories for rewards ranking", () => {
    const shell = inferMerchantIdentity({
      merchantName: "Shell",
      category: "Transport",
      subcategory: "Transportation Gas Stations",
    });
    expect(shell.rewardCategory).toBe("gas");

    const comparison = buildManualRewardComparison(
      {
        amount: 44.7,
        category: "Transport",
        subcategory: "Transportation Gas Stations",
        merchantName: "Shell",
        linkedCardId: "freedom",
      },
      [
        { id: "freedom", name: "Chase Freedom Unlimited", institution: "Chase" },
        { id: "penfed", name: "PenFed Platinum Rewards Visa Signature", institution: "PenFed" },
      ] as never[],
      undefined
    );

    expect(comparison?.bestCard?.id).toBe("penfed");
    expect(comparison?.optimalYield).toBe(5);
  });

  it("uses zero baseline rewards when the transaction is linked to a bank account instead of a card", () => {
    const comparison = buildManualRewardComparison(
      {
        amount: 80,
        category: "shopping",
        accountName: "Checking",
        linkedBankAccountId: "bank_1",
      },
      [{ id: "best", name: "Apple Card" }] as never[],
      undefined
    );

    expect(comparison?.usedCardMatched).toBe(false);
    expect(comparison?.actualYield).toBe(0);
    expect(comparison?.actualRewardValue).toBe(0);
    expect(comparison?.incrementalRewardValue).toBeCloseTo(1.6);
  });

  it("formats reward rates consistently for the ledger badges", () => {
    expect(formatRewardRate(2)).toBe("2.0%");
    expect(formatRewardRate(2.75)).toBe("2.8%");
    expect(formatRewardRate(null)).toBe("0.0%");
  });

  it("suppresses fake times for date-only ledger rows", () => {
    expect(formatTransactionTime("2026-03-26")).toBeNull();
    expect(formatTransactionTime("2026-03-26T13:45:00Z")).toBeTruthy();
  });

  it("estimates statement-cycle spend by card and reward category", () => {
    const spendMap = estimateStatementCycleSpend(
      [{ id: "custom", name: "Citi Custom Cash Card", statementCloseDay: 20 }] as never[],
      [
        {
          date: "2026-03-25",
          amount: 72,
          category: "dining",
          merchantName: "Chipotle",
          linkedCardId: "custom",
        },
        {
          date: "2026-03-10",
          amount: 18,
          category: "dining",
          merchantName: "Chipotle",
          linkedCardId: "custom",
        },
      ],
      new Date("2026-03-26T12:00:00"),
      { evidenceMode: "manual-preview" }
    );

    expect(spendMap).toEqual({
      custom: {
        "highest-spend": 72,
      },
    });
  });

  it("does not accrue cap state from unverified automatic catalog rules", () => {
    expect(estimateRewardCapUsage(
      [{ id: "custom", name: "Citi Custom Cash Card", statementCloseDay: 20 }] as never[],
      [{
        date: "2026-07-27",
        amount: 72,
        category: "dining",
        merchantName: "Local Cafe",
        linkedCardId: "custom",
      }],
      new Date("2026-07-27T12:00:00.000Z")
    )).toEqual({});
  });

  it("uses the correct cap period for annual and statement-cycle cards", () => {
    const spendMap = estimateRewardCapUsage(
      [
        { id: "bcp", name: "American Express Blue Cash Preferred Card" },
        { id: "custom", name: "Citi Custom Cash Card", statementCloseDay: 20 },
      ] as never[],
      [
        {
          date: "2026-01-05",
          amount: 120,
          category: "groceries",
          merchantName: "Whole Foods",
          linkedCardId: "bcp",
        },
        {
          date: "2025-12-28",
          amount: 80,
          category: "groceries",
          merchantName: "Whole Foods",
          linkedCardId: "bcp",
        },
        {
          date: "2026-03-22",
          amount: 40,
          category: "dining",
          merchantName: "Chipotle",
          linkedCardId: "custom",
        },
        {
          date: "2026-03-10",
          amount: 15,
          category: "dining",
          merchantName: "Chipotle",
          linkedCardId: "custom",
        },
      ],
      new Date("2026-03-26T12:00:00"),
      { evidenceMode: "manual-preview" }
    );

    expect(spendMap).toEqual({
      bcp: {
        groceries: 120,
      },
      custom: {
        "highest-spend": 40,
      },
    });
  });
});
