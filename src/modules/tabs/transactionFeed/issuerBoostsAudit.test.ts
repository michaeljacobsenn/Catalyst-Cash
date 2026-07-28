import { afterEach, describe, expect, it } from "vitest";

import { setActiveIssuerBoosts } from "../../issuerBoosts";
import { buildRewardComparison } from "./helpers";

afterEach(() => setActiveIssuerBoosts({}));

describe("issuer boosts in missed-rewards audit math", () => {
  it("uses the active issuer tier in the shared reward comparison", () => {
    const transaction = {
      amount: 100,
      category: "dining",
      merchantName: "Chipotle",
      accountName: "Altitude Go",
      institution: "U.S. Bank",
    };
    const cards = [
      { id: "bofa", name: "Bank of America Customized Cash Rewards credit card", institution: "Bank of America", selectedBonusCategories: ["dining"] },
      { id: "altitude", name: "U.S. Bank Altitude Go Visa Signature Card", institution: "U.S. Bank" },
    ] as never[];
    const options = { usedCaps: { bofa: { choice: 0 } }, evidenceMode: "manual-preview" as const };

    expect(buildRewardComparison(transaction, cards, undefined, options)?.bestCard.id).toBe("altitude");
    setActiveIssuerBoosts({ bank_of_america: { program: "bofa_preferred_rewards", tier: "platinum_honors" } });
    const boosted = buildRewardComparison(transaction, cards, undefined, options);
    expect(boosted?.bestCard.id).toBe("bofa");
    expect(boosted?.optimalYield).toBe(5.25);
    expect(boosted?.incrementalRewardValue).toBeCloseTo(1.25);
  });
});
