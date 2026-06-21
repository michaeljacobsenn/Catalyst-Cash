import { describe, expect, it } from "vitest";
import { getEmptyValueProof, type ValueProofComponent, type ValueProofResult } from "./model";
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

  it("honors the shared minimum display threshold", () => {
    expect(
      qualifiesFoundMoneyProof(
        valueProof(proofWith("renewal_savings", 3000), { minDisplayCents: 5000 }),
        thresholds
      )
    ).toBe(false);
  });
});
