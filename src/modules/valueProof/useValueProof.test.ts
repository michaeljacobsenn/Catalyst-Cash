import { describe, expect, it } from "vitest";

import type { ValueProofResult } from "./model";
import {
  chooseDisplayResult,
  hasAwaitingValueProof,
  settleValueProofLoadFailure,
} from "./useValueProof";

function proof(period: "ytd" | "all_time", userAttested = false): ValueProofResult {
  return {
    period,
    totalFoundCents: 0,
    totalMissedCents: 0,
    totalProjectedCents: 0,
    totalAttestedCents: 0,
    components: [{
      component: "signup_bonus",
      foundCents: 0,
      missedCents: 0,
      projectedCents: 0,
      attestedCents: 0,
      lines: [],
      uncountedLines: userAttested ? [{
        id: `${period}:payout`,
        component: "signup_bonus",
        kind: "found",
        cents: 0,
        label: "Received payout",
        detail: "No current USD valuation",
        source: "User confirmed",
        valueStatus: "user_attested",
      }] : [],
    }],
    foundLines: [],
    missedLines: [],
    excludedDemo: false,
  };
}

describe("useValueProof state policy", () => {
  it("selects a zero-dollar attested line as meaningful evidence", () => {
    const ytd = proof("ytd", true);
    const allTime = proof("all_time");

    expect(hasAwaitingValueProof(ytd)).toBe(true);
    expect(chooseDisplayResult(ytd, allTime, 100)).toBe(ytd);
  });

  it("preserves the last trustworthy totals after a transient read failure", () => {
    const ytd = { ...proof("ytd"), totalFoundCents: 12_345 };
    const allTime = { ...proof("all_time"), totalFoundCents: 23_456 };
    const previous = { ytd, allTime, loading: true };

    expect(settleValueProofLoadFailure(previous, true)).toEqual({ ytd, allTime, loading: false });
    expect(settleValueProofLoadFailure(previous, false)).toMatchObject({
      ytd: { totalFoundCents: 0 },
      allTime: { totalFoundCents: 0 },
      loading: false,
    });
  });
});
