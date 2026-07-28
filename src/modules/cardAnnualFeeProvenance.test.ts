import { describe, expect, it } from "vitest";

import type { Card } from "../types/index.js";
import {
  bindCurrentCatalogAnnualFee,
  getDecisionEligibleAnnualFee,
  mergeCardAnnualFeeProvenance,
  normalizeCardAnnualFeeProvenance,
  parseAnnualFeeAmount,
  setUserConfirmedAnnualFee,
} from "./cardAnnualFeeProvenance.js";

const NOW = new Date("2026-07-28T12:00:00.000Z");
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const baseCard: Card = {
  id: "card-1",
  institution: "Example Bank",
  name: "Example Rewards Card",
  annualFee: 550,
};
const validEvidence = {
  eligible: true,
  cardKey: "Example Rewards Card",
  annualFee: 550,
  evidenceObservedAt: "2026-07-28T10:00:00.000Z",
  rowFactHash: HASH_A,
  claimSetHash: HASH_B,
};

describe("annual-fee provenance", () => {
  it("preserves raw legacy values but makes missing or malformed provenance ineligible", () => {
    const migrated = normalizeCardAnnualFeeProvenance(baseCard);
    expect(migrated).toMatchObject({
      annualFee: 550,
      annualFeeSource: "legacy_unknown",
      annualFeeCurrencyCode: null,
      annualFeeRecordBinding: null,
    });
    expect(getDecisionEligibleAnnualFee(migrated, { currencyCode: "USD" })).toBeNull();
    expect(normalizeCardAnnualFeeProvenance(migrated)).toEqual(migrated);
  });

  it("accepts only finite nonnegative fee values", () => {
    expect(parseAnnualFeeAmount("$325")).toBe(325);
    expect(parseAnnualFeeAmount("0")).toBe(0);
    expect(parseAnnualFeeAmount(-1)).toBeNull();
    expect(parseAnnualFeeAmount("550 usd")).toBeNull();
    expect(parseAnnualFeeAmount(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("authorizes user-confirmed fees only in the explicit guidance currency", () => {
    const confirmed = setUserConfirmedAnnualFee(baseCard, 0, "CHF");
    expect(getDecisionEligibleAnnualFee(confirmed, { currencyCode: "CHF" }))
      .toMatchObject({ amount: 0, currencyCode: "CHF", source: "user_confirmed" });
    expect(getDecisionEligibleAnnualFee(confirmed, { currencyCode: "USD" })).toBeNull();
    expect(getDecisionEligibleAnnualFee(confirmed)).toBeNull();
  });

  it("builds and revalidates a complete live record binding", () => {
    const bound = bindCurrentCatalogAnnualFee(baseCard, {
      referenceDate: NOW,
      evidenceResolver: () => validEvidence,
    });
    expect(bound).toMatchObject({
      annualFee: 550,
      annualFeeSource: "record_bound",
      annualFeeCurrencyCode: "USD",
      annualFeeRecordBinding: {
        surfaceId: "REWARDS_CATALOG",
        cardKey: "Example Rewards Card",
        observedAt: validEvidence.evidenceObservedAt,
        rowFactHash: HASH_A,
        claimSetHash: HASH_B,
      },
    });
    expect(bound && getDecisionEligibleAnnualFee(bound, {
      currencyCode: "USD",
      referenceDate: NOW,
      evidenceResolver: () => validEvidence,
    })).toMatchObject({ amount: 550, source: "record_bound" });
  });

  it("merges annual-fee fields atomically by evidence strength", () => {
    const confirmed = setUserConfirmedAnnualFee(baseCard, 95, "USD");
    const legacy = normalizeCardAnnualFeeProvenance({ ...baseCard, annualFee: 695 });
    expect(mergeCardAnnualFeeProvenance(confirmed, legacy)).toMatchObject({
      annualFee: 95,
      annualFeeSource: "user_confirmed",
      annualFeeCurrencyCode: "USD",
      annualFeeRecordBinding: null,
    });
    expect(mergeCardAnnualFeeProvenance(legacy, confirmed)).toMatchObject({
      annualFee: 95,
      annualFeeSource: "user_confirmed",
    });
  });

  it("rejects forged, revoked, mismatched, or changed record bindings", () => {
    const forged = normalizeCardAnnualFeeProvenance({
      ...baseCard,
      annualFeeSource: "record_bound",
      annualFeeCurrencyCode: "USD",
      annualFeeRecordBinding: {
        surfaceId: "REWARDS_CATALOG",
        cardKey: "Other Card",
        observedAt: validEvidence.evidenceObservedAt,
        rowFactHash: HASH_A,
        claimSetHash: HASH_B,
      },
    });
    expect(getDecisionEligibleAnnualFee(forged, {
      currencyCode: "USD",
      referenceDate: NOW,
      evidenceResolver: () => validEvidence,
    })).toBeNull();

    const bound = bindCurrentCatalogAnnualFee(baseCard, {
      referenceDate: NOW,
      evidenceResolver: () => validEvidence,
    });
    expect(bound && getDecisionEligibleAnnualFee(bound, {
      currencyCode: "USD",
      referenceDate: NOW,
      evidenceResolver: () => ({ ...validEvidence, eligible: false }),
    })).toBeNull();
    expect(bound && getDecisionEligibleAnnualFee(bound, {
      currencyCode: "USD",
      referenceDate: NOW,
      evidenceResolver: () => ({ ...validEvidence, annualFee: 695 }),
    })).toBeNull();
  });
});
