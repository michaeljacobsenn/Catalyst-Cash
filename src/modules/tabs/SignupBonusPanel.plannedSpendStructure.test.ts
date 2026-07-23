import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

describe("SignupBonusPanel planned-spend structure", () => {
  it("requires a separate, expiring confirmation for remaining planned purchases", async () => {
    const source = await readFile("src/modules/tabs/SignupBonusPanel.tsx", "utf8");

    expect(source).toContain('label="Remaining Planned Purchases"');
    expect(source).toContain('aria-label="Confirm remaining planned purchases"');
    expect(source).toContain("Confirmation expires after 14 days");
    expect(source).toContain("countedSpendAtRecord: draftProgress.totalSpend");
    expect(source).toContain("plannedSpendConfirmed: false");
    expect(source).toContain("Plan confirmation expired");
    expect(source).toContain('currentProgress?.plannedSpendEvidenceStatus === "fresh"');
    expect(source).toContain('plannedEligibleSpend: remainingConfirmedPlan == null ? "" : String(remainingConfirmedPlan)');
  });

  it("consumes shared progress cache and scope state instead of owning a second cache", async () => {
    const source = await readFile("src/modules/tabs/SignupBonusPanel.tsx", "utf8");

    expect(source).toContain("providedProgressCache");
    expect(source).toContain("getTransactionScopeCompleteness");
    expect(source).not.toContain("SIGNUP_BONUS_PROGRESS_CACHE_KEY");
    expect(source).not.toContain("buildSignupBonusProgressCacheEntry");
  });

  it("requires explicit reward denomination and a complete approved offer window", async () => {
    const source = await readFile("src/modules/tabs/SignupBonusPanel.tsx", "utf8");

    expect(source).toContain('label="Reward type"');
    expect(source).toContain("resolveSignupBonusFormRewardCurrency");
    expect(source).toContain('rewardCurrency: String(catalogBonus.rewardCurrency || "").trim().toUpperCase()');
    expect(source).toContain("if (!form.startDate || !form.endDate)");
    expect(source).toContain('label="Tracking Start" hint="Required"');
    expect(source).not.toContain("Catalyst uses the earliest eligible linked-card transaction");
    expect(source).toContain('label: "Estimated tracked value"');
    expect(source).toContain('detail: "confirmed offer terms"');
    expect(source).toContain("Boolean(item.bonus.startDate && item.bonus.endDate)");
    expect(source).toContain('rewardCurrency !== "CASH" && !item.rewardValueEvidenceVerified');
    expect(source).toContain('? "review needed" : cachedProgressCount > 0 ? "last known" : "offer requirement"');
    expect(source).not.toContain('label: "Active value"');
    expect(source).not.toContain('detail: "eligible rewards"');
    expect(source).not.toContain('"to unlock"');
  });
});
