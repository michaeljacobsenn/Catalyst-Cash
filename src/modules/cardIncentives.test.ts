import { describe, expect, it } from "vitest";

import {
  CARD_INCENTIVES_KEY,
  archiveCardIncentive,
  getConfirmedCardIncentiveValue,
  getEffectiveCardIncentiveStatus,
  loadCardIncentives,
  normalizeCardIncentives,
  saveCardIncentives,
  summarizeCardIncentiveValues,
  upsertCardIncentive,
} from "./cardIncentives.js";

function incentive(overrides: Record<string, unknown> = {}) {
  return {
    id: "tracked-1",
    definitionId: "incentive:test",
    kind: "earnings_match",
    cardId: "card-1",
    cardName: "Test Card",
    issuer: "Issuer",
    status: "tracking",
    createdAt: "2026-07-13T20:00:00.000Z",
    updatedAt: "2026-07-13T20:00:00.000Z",
    ...overrides,
  };
}

function storage() {
  const values = new Map<string, unknown>();
  return {
    values,
    get: async (key: string) => values.get(key),
    set: async (key: string, value: unknown) => {
      values.set(key, value);
    },
  };
}

describe("card incentive persistence and value separation", () => {
  it("persists normalized incentives under the dedicated key", async () => {
    const store = storage();
    await saveCardIncentives([incentive()], store);
    expect(store.values.has(CARD_INCENTIVES_KEY)).toBe(true);
    expect(store.values.has("cw-signup-bonuses")).toBe(false);
    await expect(loadCardIncentives(store)).resolves.toEqual([incentive()]);
  });

  it("normalizes checklist progress while stripping an unproved catalog projection", () => {
    const tracked = incentive({
      kind: "task_chain",
      status: "holding",
      taskProgress: [
        { taskId: "enroll-autopay", completedAt: "2026-07-13" },
        { taskId: "enroll-autopay", completedAt: "2026-07-14" },
        { taskId: "", completedAt: "2026-07-14" },
      ],
      projection: {
        estimatedValueUsd: 25,
        calculatedAt: "2026-07-13T20:00:00.000Z",
        label: "estimate",
      },
    });
    const normalized = normalizeCardIncentives([tracked]);
    expect(normalized[0]?.taskProgress).toEqual([
      { taskId: "enroll-autopay", completedAt: "2026-07-13" },
    ]);
    expect(normalized[0]).not.toHaveProperty("projection");
    expect(summarizeCardIncentiveValues(normalized)).toEqual({
      projectedValueUsd: 0,
      realizedValueUsd: 0,
    });
  });

  it("keeps valid manual entries explicit and rejects incomplete manual metadata", () => {
    const manual = incentive({
      id: "incentive:manual:card-1:1",
      definitionId: "incentive:manual:card-1:1",
      kind: "manual",
      title: "Annual Travel Credit",
      manualType: "statement_credit",
      notes: "Enrollment required",
      projection: {
        estimatedValueUsd: 300,
        calculatedAt: "2026-07-13T20:00:00.000Z",
        label: "estimate",
      },
    });
    expect(normalizeCardIncentives([manual])).toEqual([manual]);
    expect(summarizeCardIncentiveValues([manual])).toEqual({
      projectedValueUsd: 300,
      realizedValueUsd: 0,
    });
    expect(normalizeCardIncentives([
      { ...manual, title: "" },
      { ...manual, manualType: "unsupported" },
    ])).toEqual([]);
  });

  it("upserts and archives without changing payout state", async () => {
    const store = storage();
    await upsertCardIncentive(incentive(), store);
    await upsertCardIncentive(incentive({ status: "awaiting_post" }), store);
    const archived = await archiveCardIncentive(
      "tracked-1",
      "2026-07-14T10:00:00.000Z",
      store
    );
    expect(archived).toEqual([
      expect.objectContaining({
        status: "awaiting_post",
        archivedAt: "2026-07-14T10:00:00.000Z",
      }),
    ]);
  });

  it("never treats a projection or client-supplied realized-looking field as realized value", () => {
    const projected = incentive({
      projection: {
        estimatedValueUsd: 120,
        calculatedAt: "2026-07-13T20:00:00.000Z",
        label: "estimate",
      },
      realizedValueUsd: 120,
      confirmedPayout: {
        valueUsd: 120,
        postedAt: "2026-07-13",
        confirmedAt: "2026-07-13T20:01:00.000Z",
        confirmationSource: "user",
      },
    });

    expect(getConfirmedCardIncentiveValue(projected)).toBe(0);
    expect(normalizeCardIncentives([projected])[0]).not.toHaveProperty("projection");
    expect(summarizeCardIncentiveValues([projected])).toEqual({
      projectedValueUsd: 0,
      realizedValueUsd: 0,
    });
  });

  it("counts a payout as realized only after the user confirms posting and never double-counts its estimate", () => {
    const received = incentive({
      status: "received",
      projection: {
        estimatedValueUsd: 120,
        calculatedAt: "2026-07-13T20:00:00.000Z",
        label: "estimate",
      },
      confirmedPayout: {
        valueUsd: 115,
        postedAt: "2026-07-13",
        confirmedAt: "2026-07-13T20:01:00.000Z",
        confirmationSource: "user",
      },
    });

    expect(getConfirmedCardIncentiveValue(received)).toBe(115);
    expect(summarizeCardIncentiveValues([received])).toEqual({
      projectedValueUsd: 0,
      realizedValueUsd: 115,
    });
  });

  it("moves an earnings match to awaiting-post only after its exact issuer deadline", () => {
    const tracked = incentive({ matchEndsAt: "2027-07-13" });
    expect(getEffectiveCardIncentiveStatus(tracked, "2027-07-13T23:59:59.000Z")).toBe("tracking");
    expect(getEffectiveCardIncentiveStatus(tracked, "2027-07-14T00:00:00.000Z")).toBe("awaiting_post");
    expect(getEffectiveCardIncentiveStatus(incentive({
      status: "received",
      matchEndsAt: "2027-07-13",
    }), "2027-07-14T00:00:00.000Z")).toBe("received");
  });

  it("drops malformed rows and invalid confirmation objects", () => {
    const normalized = normalizeCardIncentives([
      incentive({
        confirmedPayout: {
          valueUsd: 100,
          postedAt: "not-a-date",
          confirmedAt: "2026-07-13T20:01:00.000Z",
          confirmationSource: "user",
        },
      }),
      incentive({ id: "bad", cardId: "" }),
    ]);
    expect(normalized).toEqual([incentive()]);
  });
});
