import { describe, expect, it } from "vitest";
import { buildValueProof, getEmptyValueProof, type ValueProofComponent, type ValueProofResult } from "./model";
import { qualifiesFoundMoneyProof } from "./qualification";

function proofWith(component: ValueProofComponent, cents: number, excludedDemo = false): ValueProofResult {
  const proof = getEmptyValueProof("ytd", excludedDemo);
  const target = proof.components.find((entry) => entry.component === component);
  if (target) target.foundCents = cents;
  proof.totalFoundCents = cents;
  return proof;
}

function valueProof(display: ValueProofResult, overrides: Partial<{ loading: boolean; shouldDisplay: boolean; minDisplayCents: number }> = {}) {
  return {
    display,
    loading: overrides.loading ?? false,
    shouldDisplay: overrides.shouldDisplay ?? true,
    minDisplayCents: overrides.minDisplayCents ?? 500,
  };
}

describe("qualifiesFoundMoneyProof", () => {
  const thresholds = { minRewardsCents: 1000, minSavingsCents: 2500 };

  it("accepts qualifying real rewards or recorded savings", () => {
    expect(qualifiesFoundMoneyProof(valueProof(proofWith("realized_rewards", 1200)), thresholds)).toBe(true);
    expect(qualifiesFoundMoneyProof(valueProof(proofWith("renewal_savings", 3000)), thresholds)).toBe(true);
  });

  it("rejects demo, weak, empty, loading, and missed-reward-only proof", () => {
    expect(qualifiesFoundMoneyProof(valueProof(proofWith("realized_rewards", 1200, true)), thresholds)).toBe(false);
    expect(qualifiesFoundMoneyProof(valueProof(proofWith("realized_rewards", 700)), thresholds)).toBe(false);
    expect(qualifiesFoundMoneyProof(valueProof(getEmptyValueProof()), thresholds)).toBe(false);
    expect(qualifiesFoundMoneyProof(valueProof(proofWith("realized_rewards", 1200), { loading: true }), thresholds)).toBe(false);
    expect(qualifiesFoundMoneyProof(valueProof(proofWith("missed_rewards", 5000)), thresholds)).toBe(false);
  });

  it("no longer qualifies a portfolio whose proof rests solely on false-positive tombstones", () => {
    const display = buildValueProof({
      period: "all_time",
      referenceDate: "2026-06-11",
      deletedRenewalKeys: [
        "merchant:acura loan payment|amount:68200",
        "merchant:gifts annual|amount:350000",
        "merchant:vape bulk order|amount:18800",
      ],
    });

    expect(display.totalFoundCents).toBe(0);
    expect(
      qualifiesFoundMoneyProof(valueProof(display, { minDisplayCents: 1 }), { minRewardsCents: 1, minSavingsCents: 1 })
    ).toBe(false);
  });

  it("does not qualify when the only renewal tombstones are still charging", () => {
    const display = buildValueProof({
      period: "all_time",
      referenceDate: "2026-07-01",
      deletedRenewalKeys: ["merchant:hulu|amount:1899"],
      transactions: [
        { id: "hulu-1", date: "2026-04-14", amount: 18.99, merchantName: "Hulu", category: "streaming" },
        { id: "hulu-2", date: "2026-05-14", amount: 18.99, merchantName: "Hulu", category: "streaming" },
        { id: "hulu-3", date: "2026-06-14", amount: 18.99, merchantName: "Hulu", category: "streaming" },
      ],
    });

    expect(display.totalFoundCents).toBe(0);
    expect(
      qualifiesFoundMoneyProof(valueProof(display, { minDisplayCents: 1 }), { minRewardsCents: 1, minSavingsCents: 1 })
    ).toBe(false);
  });

  it("honors the shared minimum display threshold", () => {
    expect(
      qualifiesFoundMoneyProof(
        valueProof(proofWith("renewal_savings", 3000), { minDisplayCents: 5000 }),
        thresholds
      )
    ).toBe(false);
  });
});
