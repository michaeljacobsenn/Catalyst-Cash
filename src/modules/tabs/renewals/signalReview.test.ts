/* @vitest-environment jsdom */

import { describe, expect, it, vi } from "vitest";

import {
  findDetectedRenewalForSignal,
  findRenewalForSignal,
  getSignalReviewKey,
  scrollToRenewalReviewKey,
} from "./signalReview";

describe("renewal signal review", () => {
  it("matches normalized renewal and detected-subscription names", () => {
    const renewal = { name: "Netflix Standard", amount: 17.99, nextDue: "2026-07-20" } as never;
    expect(findRenewalForSignal({ canonicalMerchantKey: "netflix" }, [renewal])).toBe(renewal);
    expect(findDetectedRenewalForSignal({ providerName: "Microsoft 365" }, [{ name: "Microsoft 365 Personal" }])).toEqual({ name: "Microsoft 365 Personal" });
  });

  it("focuses and scrolls the exact review anchor", async () => {
    const target = document.createElement("div");
    const reviewKey = getSignalReviewKey({ name: "Netflix", amount: 17.99, nextDue: "2026-07-20" } as never);
    target.dataset.renewalReviewKey = reviewKey;
    target.scrollIntoView = vi.fn();
    document.body.appendChild(target);

    scrollToRenewalReviewKey(reviewKey);
    await new Promise((resolve) => window.setTimeout(resolve, 5));

    expect(target.scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });
    expect(document.activeElement).toBe(target);
  });
});
