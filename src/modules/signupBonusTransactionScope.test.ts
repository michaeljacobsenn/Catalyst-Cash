import { describe, expect, it } from "vitest";

import {
  isSignupBonusTransactionScopeComplete,
  resolveSignupBonusTransactionScopeCompleteness,
} from "./signupBonusTransactionScope";

const linkedCard = {
  id: "card-1",
  institution: "Issuer",
  name: "Card",
  type: "credit" as const,
  _plaidConnectionId: "item-a",
};

describe("signup bonus transaction scope", () => {
  it("resolves stale, complete, incomplete, and demo scopes as one tri-state contract", () => {
    expect(resolveSignupBonusTransactionScopeCompleteness({
      card: linkedCard,
      sourceFresh: false,
      snapshot: { kind: "full", completeItemIds: ["item-a"] },
    })).toBeNull();
    expect(resolveSignupBonusTransactionScopeCompleteness({
      card: linkedCard,
      sourceFresh: true,
      snapshot: { kind: "full", completeItemIds: ["item-a"] },
    })).toBe(true);
    expect(resolveSignupBonusTransactionScopeCompleteness({
      card: linkedCard,
      sourceFresh: true,
      snapshot: { kind: "preview", completeItemIds: ["item-a"] },
    })).toBe(false);
    expect(resolveSignupBonusTransactionScopeCompleteness({
      card: linkedCard,
      sourceFresh: true,
      sourceScopeOverride: true,
    })).toBe(true);
  });

  it("proves override-linked cards only when every observed item is complete", () => {
    const card = { id: "card-2", institution: "Issuer", name: "Card", type: "credit" as const };
    const transactions = [
      { linkedCardId: "card-2", itemId: "item-a" },
      { linkedCardId: "card-2", itemId: "item-b" },
    ];
    expect(isSignupBonusTransactionScopeComplete({
      card,
      transactions,
      snapshot: { kind: "full", completeItemIds: ["item-a", "item-b"] },
    })).toBe(true);
    expect(isSignupBonusTransactionScopeComplete({
      card,
      transactions,
      snapshot: { kind: "full", completeItemIds: ["item-a"] },
    })).toBe(false);
  });
});
