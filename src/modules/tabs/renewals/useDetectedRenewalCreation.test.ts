import { describe, expect, it, vi } from "vitest";

import type { DetectedRenewalSuggestion } from "../../renewalLedgerLinks/types.js";
import { persistDetectedRenewalCommand } from "./useDetectedRenewalCreation.js";

const suggestion: DetectedRenewalSuggestion = {
  id: "suggestion-1",
  dismissalKey: "dismissal-1",
  name: "Stream Co",
  merchantKey: "stream_co",
  transactionIds: ["txn-1"],
  occurrenceCount: 1,
  evidenceLevel: "manual_review",
  amountStability: "unknown",
  cycleAmountCents: 1200,
  monthlyAmountCents: 1200,
  annualAmountCents: 14400,
  amount: 12,
  interval: 1,
  intervalUnit: "months",
  cadence: "monthly",
  nextDue: "",
  lastSeenAt: "2026-07-15",
  txDate: "2026-07-15",
  paymentSource: { id: "card-1", type: "card", label: "Card" },
  chargedTo: "Card",
  chargedToId: "card-1",
  chargedToType: "card",
  seriesId: "series-1",
  laneId: "lane-1",
  matchTier: "possible",
  category: "subs",
  source: "Ledger review",
  frequency: "monthly",
};
const renewal = { id: "renewal-1", name: "Stream Co", amount: 12, interval: 1, intervalUnit: "months", chargedToId: "card-1" };
const transaction = { id: "txn-1", date: "2026-07-15", amount: 12, merchantName: "Stream Co", linkedCardId: "card-1" };

describe("persistDetectedRenewalCommand", () => {
  it("verifies the relationship before the renewal and requests backup only after both", async () => {
    const order: string[] = [];
    await persistDetectedRenewalCommand(
      { renewal, suggestion, transactions: [transaction], nextRenewals: [renewal], approveFuture: false },
      vi.fn(async () => { order.push("renewal"); }),
      {
        createRelationship: vi.fn(async () => { order.push("relationship"); return {} as never; }),
        removeRelationship: vi.fn(async () => ({} as never)),
        requestBackup: vi.fn(() => { order.push("backup"); }),
      }
    );
    expect(order).toEqual(["relationship", "renewal", "backup"]);
  });

  it("rolls back an orphan relationship and never requests backup when renewal persistence fails", async () => {
    const removeRelationship = vi.fn(async () => ({} as never));
    const requestBackup = vi.fn();
    await expect(persistDetectedRenewalCommand(
      { renewal, suggestion, transactions: [transaction], nextRenewals: [renewal] },
      vi.fn(async () => { throw new Error("native write failed"); }),
      {
        createRelationship: vi.fn(async () => ({} as never)),
        removeRelationship,
        requestBackup,
      }
    )).rejects.toThrow("native write failed");
    expect(removeRelationship).toHaveBeenCalledWith("renewal-1", { requestBackup: false });
    expect(requestBackup).not.toHaveBeenCalled();
  });

  it("can retry the same stable renewal after a failed orphan cleanup", async () => {
    let relationshipExists = false;
    const createRelationship = vi.fn(async () => {
      relationshipExists = true;
      return {} as never;
    });
    const removeRelationship = vi.fn(async () => {
      throw new Error("cleanup unavailable");
    });
    const requestBackup = vi.fn();
    const persistRenewals = vi.fn()
      .mockRejectedValueOnce(new Error("native write failed"))
      .mockResolvedValueOnce(undefined);
    const command = { renewal, suggestion, transactions: [transaction], nextRenewals: [renewal] };

    await expect(persistDetectedRenewalCommand(command, persistRenewals, {
      createRelationship,
      removeRelationship,
      requestBackup,
    })).rejects.toThrow("native write failed");
    expect(relationshipExists).toBe(true);

    await persistDetectedRenewalCommand(command, persistRenewals, {
      createRelationship,
      removeRelationship,
      requestBackup,
    });

    expect(createRelationship).toHaveBeenCalledTimes(2);
    expect(persistRenewals).toHaveBeenCalledTimes(2);
    expect(requestBackup).toHaveBeenCalledTimes(1);
  });
});
