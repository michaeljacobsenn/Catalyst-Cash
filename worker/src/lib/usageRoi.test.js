import { describe, expect, it } from "vitest";

import { getAiUsagePricing, summarizeAiUsageRoi } from "./usageRoi.js";

describe("AI usage ROI", () => {
  it("includes current Sonnet and Haiku pricing defaults", () => {
    expect(getAiUsagePricing()).toMatchObject({
      "claude-sonnet-5": { inputPerMillion: 2, outputPerMillion: 10 },
      "claude-haiku-4-5": { inputPerMillion: 1, outputPerMillion: 5 },
    });
  });

  it("summarizes per-provider model cost and output success without exposing user ids", () => {
    const summary = summarizeAiUsageRoi({
      usageRows: [
        {
          user_id: "actor-private",
          feature: "audit",
          provider: "anthropic",
          model: "claude-sonnet-5",
          request_count: 2,
          prompt_tokens: 1_000_000,
          completion_tokens: 100_000,
          success_count: 1,
          error_count: 1,
        },
      ],
    });

    expect(summary.byModel).toEqual([
      {
        provider: "anthropic",
        model: "claude-sonnet-5",
        requests: 2,
        promptTokens: 1_000_000,
        completionTokens: 100_000,
        successCount: 1,
        errorCount: 1,
        successRate: 0.5,
        estimatedCost: 3,
      },
    ]);
    expect(summary.topUsers[0].userKey).toMatch(/^u_[a-f0-9]{8}$/);
    expect(JSON.stringify(summary)).not.toContain("actor-private");
  });
});
