import { describe, expect, it } from "vitest";

import {
  checkAiUsageAbuseGuard,
  commitRateLimit,
  getAiDailyTokenCap,
  isProductionRuntime,
  peekRateLimit,
  reserveRateLimit,
  sanitizeRateLimitKeyPart,
} from "./aiQuota.js";

describe("AI quota helpers", () => {
  it("sanitizes durable-object key parts without dropping useful identity characters", () => {
    expect(sanitizeRateLimitKeyPart(" device:abc@example.com/with spaces ")).toBe("device:abc@example.com_with_spaces");
    expect(sanitizeRateLimitKeyPart("", "fallback-id")).toBe("fallback-id");
    expect(sanitizeRateLimitKeyPart("x".repeat(200))).toHaveLength(160);
  });

  it("allows requests when the RateLimiter durable object is not bound", async () => {
    const result = await peekRateLimit("device 1", "free", true, {});

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(result.limit);
    expect(result.key).toContain("device_1");
  });

  it("commits in-memory fallback counts without a durable object binding", async () => {
    const committed = await commitRateLimit({ count: 2, limit: 3, key: "k", periodKey: "p" }, {});

    expect(committed.count).toBe(3);
    expect(committed.remaining).toBe(0);
  });

  it("reserves in-memory fallback counts without a durable object binding", async () => {
    const reserved = await reserveRateLimit({ allowed: true, count: 0, limit: 1, key: "k", periodKey: "p" }, {});

    expect(reserved.allowed).toBe(true);
    expect(reserved.count).toBe(1);
    expect(reserved.remaining).toBe(0);
  });

  it("keeps production/runtime and daily token-cap defaults stable", async () => {
    expect(isProductionRuntime({ NODE_ENV: "test" })).toBe(false);
    expect(isProductionRuntime({ NODE_ENV: "production" })).toBe(true);
    expect(getAiDailyTokenCap({}, "free")).toBe(150_000);
    expect(getAiDailyTokenCap({ AI_DAILY_TOKEN_CAP_PRO: "42" }, "pro")).toBe(42);

    await expect(checkAiUsageAbuseGuard({}, { userId: "user-1", tier: "free", projectedPromptTokens: 250 }))
      .resolves.toMatchObject({ allowed: true, limit: 150_000, usedTokens: 0, projectedTokens: 250 });
  });
});
