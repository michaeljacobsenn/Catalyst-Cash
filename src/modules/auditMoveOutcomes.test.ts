import { describe, expect, it } from "vitest";

import { recordMoveOutcome, recordMoveOutcomeAndHistory } from "./auditMoveOutcomes.js";

function audit(ts = "audit-1") {
  return {
    date: "2026-07-25",
    ts,
    form: {},
    parsed: {
      moveItems: [{
        text: "Pay promo card",
        decisionEvidence: { expectedImpact: "Avoid projected interest" },
      }],
    },
    isTest: false,
    moveChecks: {},
  };
}

describe("audit move outcomes", () => {
  it("records status, reason, expected impact, observed result, and timestamp without discarding prior outcomes", () => {
    const updated = recordMoveOutcome({
      ...audit(),
      moveOutcomes: { "1": { status: "accepted", reason: null } },
    }, 0, "deferred", { reason: "Wait for payday", observedResult: "No late fee" });

    expect(updated.moveOutcomes?.["0"]).toMatchObject({
      status: "deferred",
      reason: "Wait for payday",
      expectedImpact: "Avoid projected interest",
      observedResult: "No late fee",
    });
    expect(updated.moveOutcomes?.["0"]?.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(updated.moveOutcomes?.["1"]?.status).toBe("accepted");
  });

  it("preserves optional feedback fields when a status-only update arrives", () => {
    const updated = recordMoveOutcome({
      ...audit(),
      moveOutcomes: {
        "0": {
          status: "completed",
          reason: "Original reason",
          observedResult: "Saved $25",
        },
      },
    }, 0, "accepted");

    expect(updated.moveOutcomes?.["0"]).toMatchObject({
      status: "accepted",
      reason: "Original reason",
      observedResult: "Saved $25",
    });
  });

  it("updates only the matching audit history record", () => {
    const first = audit("audit-1");
    const second = audit("audit-2");
    const { updatedRecord, nextHistory } = recordMoveOutcomeAndHistory(
      first,
      [first, second],
      0,
      "completed"
    );

    expect(updatedRecord.moveOutcomes?.["0"]?.status).toBe("completed");
    expect(nextHistory[0].moveOutcomes?.["0"]?.status).toBe("completed");
    expect(nextHistory[1].moveOutcomes).toBeUndefined();
  });
});
