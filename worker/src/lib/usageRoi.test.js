import { describe, expect, it } from "vitest";

import {
  getAiUsagePricing,
  loadAiUsageRoiSummary,
  recordAiUsageDaily,
  summarizeAiUsageRoi,
} from "./usageRoi.js";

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
        cachedPromptTokens: 0,
        successCount: 1,
        errorCount: 1,
        successRate: 0.5,
        estimatedCost: 3,
        estimatedCacheSavings: 0,
      },
    ]);
    expect(summary.topUsers[0].userKey).toMatch(/^u_[a-f0-9]{8}$/);
    expect(JSON.stringify(summary)).not.toContain("actor-private");
  });

  it("reports cached OpenAI prompt tokens and the 90% input-rate savings", () => {
    const summary = summarizeAiUsageRoi({
      usageRows: [
        {
          user_id: "actor-private",
          feature: "chat",
          provider: "openai",
          model: "gpt-5.4-mini",
          request_count: 4,
          prompt_tokens: 1_000_000,
          completion_tokens: 0,
          cached_prompt_tokens: 400_000,
          success_count: 4,
          error_count: 0,
        },
      ],
    });

    expect(summary.byModel[0]).toMatchObject({
      provider: "openai",
      model: "gpt-5.4-mini",
      cachedPromptTokens: 400_000,
      estimatedCost: 0.75,
      estimatedCacheSavings: 0.27,
    });
  });

  it("falls back to the legacy upsert while the cached-token column is unavailable", async () => {
    const statements = [];
    const db = {
      prepare(sql) {
        statements.push(sql);
        return {
          bind() {
            return {
              async run() {
                if (sql.includes("cached_prompt_tokens")) {
                  throw new Error("table ai_usage_daily has no column named cached_prompt_tokens");
                }
              },
            };
          },
        };
      },
    };

    await expect(recordAiUsageDaily(db, {
      userId: "actor_123",
      feature: "chat",
      model: "gpt-5.4-mini",
      promptTokens: 1200,
      cachedPromptTokens: 1024,
    })).resolves.toBeUndefined();
    expect(statements).toHaveLength(2);
    expect(statements[0]).toContain("cached_prompt_tokens");
    expect(statements[1]).not.toContain("cached_prompt_tokens");
  });

  it("falls back to zero cached tokens when reporting before the migration lands", async () => {
    const statements = [];
    const db = {
      prepare(sql) {
        statements.push(sql);
        return {
          bind() {
            return {
              async all() {
                if (sql.includes("cached_prompt_tokens") && !sql.includes("0 AS cached_prompt_tokens")) {
                  throw new Error("no such column: cached_prompt_tokens");
                }
                return {
                  results: [{
                    user_id: "actor_123",
                    feature: "chat",
                    provider: "openai",
                    model: "gpt-5.4-mini",
                    request_count: 1,
                    prompt_tokens: 1200,
                    completion_tokens: 50,
                    cached_prompt_tokens: 0,
                    success_count: 1,
                    error_count: 0,
                  }],
                };
              },
            };
          },
        };
      },
    };

    const summary = await loadAiUsageRoiSummary(db, {}, { days: 7 });

    expect(statements).toHaveLength(2);
    expect(summary.byModel[0]).toMatchObject({
      cachedPromptTokens: 0,
      estimatedCacheSavings: 0,
    });
  });
});
