import { describe, expect, it } from "vitest";

import {
  sanitizeAnnualFeeCard,
  sanitizeAnnualFeePromptContext,
  sanitizeAnnualFeeRenewals,
} from "./cardAnnualFeeSafety.js";

describe("cardAnnualFeeSafety", () => {
  it("allows only explicit same-currency user confirmations and never mutates callers", () => {
    const legacy = { name: "Legacy", annualFee: 550 };
    const confirmed = {
      name: "Confirmed",
      annualFee: 95,
      annualFeeSource: "user_confirmed",
      annualFeeCurrencyCode: "USD",
    };
    const bound = {
      name: "Bound",
      annualFee: 695,
      annualFeeSource: "record_bound",
      annualFeeCurrencyCode: "USD",
      annualFeeRecordBinding: { rowFactHash: "a".repeat(64) },
    };

    expect(sanitizeAnnualFeeCard(legacy, "USD")).toMatchObject({
      annualFee: null,
      annualFeeSource: null,
    });
    expect(sanitizeAnnualFeeCard(confirmed, "USD")).toMatchObject({
      annualFee: 95,
      annualFeeSource: "user_confirmed",
      annualFeeCurrencyCode: "USD",
    });
    expect(sanitizeAnnualFeeCard(confirmed, "CHF").annualFee).toBeNull();
    expect(sanitizeAnnualFeeCard(bound, "USD").annualFee).toBeNull();
    expect(legacy).toEqual({ name: "Legacy", annualFee: 550 });
    expect(bound.annualFeeRecordBinding).toEqual({ rowFactHash: "a".repeat(64) });
  });

  it("removes unproved card-fee renewals while retaining explicit confirmations", () => {
    const result = sanitizeAnnualFeeRenewals([
      { name: "Streaming", amount: 20, category: "subs" },
      { name: "Legacy Card Annual Fee", amount: 550, category: "af", isCardAF: true },
      {
        name: "Confirmed Card Annual Fee",
        amount: 95,
        category: "af",
        isCardAF: true,
        annualFeeSource: "user_confirmed",
        currencyCode: "USD",
      },
    ], "USD");

    expect(result.map((item) => item.name)).toEqual([
      "Streaming",
      "Confirmed Card Annual Fee",
    ]);
    expect(JSON.stringify(result)).not.toContain("550");
  });

  it("degrades forged brief findings and recomputes aggregates without fee leakage", () => {
    const original = {
      financialConfig: { currencyCode: "USD" },
      financialBrief: {
        currencyCode: "USD",
        cards: [{ name: "Legacy Card", annualFee: 550 }],
        renewals: {
          monthlyEstimate: 55,
          items: [
            { name: "Streaming", amount: 20, monthlyAmount: 20, category: "subs" },
            { name: "Legacy Card Annual Fee", amount: 550, monthlyAmount: 35, category: "af" },
          ],
        },
        nearTerm: {
          totalDue14Days: 570,
          items: [
            { name: "Streaming", amount: 20, chargedTo: "Checking" },
            { name: "Legacy Card Annual Fee", amount: 550, chargedTo: "Card" },
          ],
          byFundingSource: [],
        },
        cardReview: {
          findings: [{
            cardName: "Legacy Card",
            verdict: "close_candidate",
            reasons: ["Pays a 550 fee."],
            blockers: [],
            annualFee: 550,
            annualFeeKnown: true,
            annualFeeWaived: false,
            netFeeCost: 550,
          }],
          notes: ["One fee needs review."],
        },
      },
    };

    const safe = sanitizeAnnualFeePromptContext(original);
    expect(safe.financialBrief.cards[0].annualFee).toBeNull();
    expect(safe.financialBrief.renewals).toMatchObject({
      monthlyEstimate: 20,
      items: [{ name: "Streaming", amount: 20, monthlyAmount: 20, category: "subs" }],
    });
    expect(safe.financialBrief.nearTerm.totalDue14Days).toBe(20);
    expect(safe.financialBrief.cardReview.findings[0]).toMatchObject({
      verdict: "monitor",
      annualFee: 0,
      annualFeeKnown: false,
      netFeeCost: null,
    });
    expect(JSON.stringify(safe)).not.toContain("550");
    expect(original.financialBrief.cards[0].annualFee).toBe(550);
  });

  it("keeps a matching confirmed finding but not a cross-currency one", () => {
    const base = {
      financialConfig: { currencyCode: "USD" },
      financialBrief: {
        currencyCode: "USD",
        cards: [{
          name: "Confirmed Card",
          annualFee: 95,
          annualFeeSource: "user_confirmed",
          annualFeeCurrencyCode: "USD",
        }],
        cardReview: {
          findings: [{
            cardName: "Confirmed Card",
            verdict: "downgrade_candidate",
            reasons: ["Known fee."],
            blockers: [],
            annualFee: 95,
            annualFeeKnown: true,
            netFeeCost: 95,
          }],
          notes: [],
        },
      },
    };

    const safe = sanitizeAnnualFeePromptContext(base);
    expect(safe.financialBrief.cardReview.findings[0]).toMatchObject({
      verdict: "downgrade_candidate",
      annualFee: 95,
      annualFeeKnown: true,
    });
    const crossCurrency = sanitizeAnnualFeePromptContext({
      ...base,
      financialConfig: { currencyCode: "CHF" },
    });
    expect(crossCurrency.financialBrief.cardReview.findings[0]).toMatchObject({
      verdict: "monitor",
      annualFeeKnown: false,
    });
  });
});

