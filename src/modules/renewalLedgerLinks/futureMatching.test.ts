import { describe, expect, it } from "vitest";

import {
  describeFutureMatchingStatus,
  evaluateFutureMatching,
  futureMatchingTimelineCorrupt,
  hasOpenFutureMatchingPeriod,
  resolveFutureMatchingRule,
  withFutureMatchingApproved,
  withFutureMatchingClosed,
} from "./futureMatching.js";
import type {
  FutureMatchingBasis,
  FutureMatchingPeriod,
  RenewalLedgerLinkRecord,
} from "./types.js";
import type { Renewal } from "../../types/index.js";

const NOW = "2026-07-20T12:00:00Z";
const TODAY = "2026-07-20";

function basis(overrides: Partial<FutureMatchingBasis> = {}): FutureMatchingBasis {
  return {
    paymentSourceId: "card-1",
    merchantKeys: ["streamly"],
    merchantEntityIds: [],
    cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-06-15", dayWindow: 3 },
    amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
    ...overrides,
  };
}

function period(overrides: Partial<FutureMatchingPeriod> = {}): FutureMatchingPeriod {
  return {
    startDate: "2026-01-01",
    basis: basis(),
    openedBy: "user_approval",
    updatedAt: NOW,
    ...overrides,
  };
}

function record(overrides: Partial<RenewalLedgerLinkRecord> = {}): RenewalLedgerLinkRecord {
  return {
    renewalId: "renewal-1",
    mode: "confirmed_series",
    futureMatchingApproved: true,
    merchantKeys: ["streamly"],
    merchantEntityIds: [],
    cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-06-15", dayWindow: 3 },
    amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
    anchors: [],
    exclusions: [],
    priceReviewDismissals: [],
    provenance: "manual",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: NOW,
    ...overrides,
  };
}

function renewal(overrides: Partial<Renewal> = {}): Renewal {
  return {
    id: "renewal-1",
    name: "Streamly",
    amount: 19.99,
    interval: 1,
    intervalUnit: "months",
    chargedToId: "card-1",
    ...overrides,
  };
}

function candidate(overrides: Partial<Parameters<typeof evaluateFutureMatching>[0]["candidate"]> = {}) {
  return {
    date: "2026-07-15",
    amountCents: 1999,
    merchantKey: "streamly",
    merchantEntityId: "",
    paymentSourceId: "card-1",
    ...overrides,
  };
}

describe("evaluateFutureMatching", () => {
  const ruleRecord = record({ futureMatching: { state: "on", periods: [period()] } });

  it("approves an in-period charge that matches the snapshotted basis", () => {
    const evaluation = evaluateFutureMatching({ record: ruleRecord, renewal: renewal(), candidate: candidate() });
    expect(evaluation).toMatchObject({ allowed: true, reason: "approved" });
  });

  it("evaluates a historical charge against its own period's basis, not today's rule", () => {
    const historical = record({
      futureMatching: {
        state: "on",
        periods: [
          period({ startDate: "2026-01-01", endDate: "2026-03-31", basis: basis({ paymentSourceId: "card-old" }), closedBy: "superseded" }),
          period({ startDate: "2026-05-01", basis: basis({ paymentSourceId: "card-new" }) }),
        ],
      },
    });
    const current = renewal({ chargedToId: "card-new" });
    expect(evaluateFutureMatching({
      record: historical,
      renewal: current,
      candidate: candidate({ date: "2026-02-15", paymentSourceId: "card-old" }),
    })).toMatchObject({ allowed: true, reason: "approved" });
    expect(evaluateFutureMatching({
      record: historical,
      renewal: current,
      candidate: candidate({ date: "2026-02-15", paymentSourceId: "card-new" }),
    })).toMatchObject({ allowed: false, reason: "payment_source_changed" });
  });

  it("leaves an unapproved gap between a closed period and the next approval", () => {
    const gapped = record({
      futureMatching: {
        state: "on",
        periods: [
          period({ startDate: "2026-01-01", endDate: "2026-03-31", closedBy: "superseded" }),
          period({ startDate: "2026-05-01" }),
        ],
      },
    });
    expect(evaluateFutureMatching({
      record: gapped,
      renewal: renewal(),
      candidate: candidate({ date: "2026-04-15" }),
    })).toMatchObject({ allowed: false, reason: "not_in_period" });
  });

  it("fails source asymmetry closed and routes sourceless rules to review", () => {
    expect(evaluateFutureMatching({
      record: ruleRecord,
      renewal: renewal(),
      candidate: candidate({ paymentSourceId: "" }),
    })).toMatchObject({ allowed: false, reason: "missing_payment_source" });
    const sourcelessBasis = record({ futureMatching: { state: "on", periods: [period({ basis: basis({ paymentSourceId: "" }) })] } });
    expect(evaluateFutureMatching({
      record: sourcelessBasis,
      renewal: renewal({ chargedToId: "" }),
      candidate: candidate(),
    })).toMatchObject({ allowed: false, reason: "rule_needs_review" });
    expect(evaluateFutureMatching({
      record: sourcelessBasis,
      renewal: renewal({ chargedToId: "" }),
      candidate: candidate({ paymentSourceId: "" }),
    })).toMatchObject({ allowed: false, reason: "rule_needs_review" });
  });

  it("fails closed on merchant, cadence, and amount-outlier mismatches", () => {
    expect(evaluateFutureMatching({
      record: ruleRecord,
      renewal: renewal(),
      candidate: candidate({ merchantKey: "other_merchant" }),
    })).toMatchObject({ allowed: false, reason: "merchant_mismatch" });
    expect(evaluateFutureMatching({
      record: ruleRecord,
      renewal: renewal(),
      candidate: candidate({ date: "2026-07-03" }),
    })).toMatchObject({ allowed: false, reason: "cadence_mismatch" });
    expect(evaluateFutureMatching({
      record: ruleRecord,
      renewal: renewal(),
      candidate: candidate({ amountCents: 9999 }),
    })).toMatchObject({ allowed: false, reason: "amount_outlier" });
  });

  it("bounds variable-amount series instead of accepting unlimited drift", () => {
    const variable = record({
      futureMatching: {
        state: "on",
        periods: [period({ basis: basis({ amountPolicy: { expectedCycleCents: 10000, behavior: "variable", toleranceCents: 5000 } }) })],
      },
    });
    expect(evaluateFutureMatching({
      record: variable,
      renewal: renewal(),
      candidate: candidate({ amountCents: 24500 }),
    })).toMatchObject({ allowed: false, reason: "amount_outlier" });
  });

  it("never approves for manual-only or user-disabled relationships", () => {
    expect(evaluateFutureMatching({
      record: record({ mode: "manual_only" }),
      renewal: renewal(),
      candidate: candidate(),
    })).toMatchObject({ allowed: false, reason: "no_rule" });
    expect(evaluateFutureMatching({
      record: record({ futureMatching: { state: "off", userDisabledAt: NOW, periods: [period()] } }),
      renewal: renewal(),
      candidate: candidate(),
    })).toMatchObject({ allowed: false, reason: "user_disabled" });
  });

  it("fails closed on corrupt approval timelines", () => {
    const overlapping = record({
      futureMatching: {
        state: "on",
        periods: [
          period({ startDate: "2026-01-01", endDate: "2026-06-30", closedBy: "superseded" }),
          period({ startDate: "2026-06-01" }),
        ],
      },
    });
    expect(evaluateFutureMatching({
      record: overlapping,
      renewal: renewal(),
      candidate: candidate(),
    })).toMatchObject({ allowed: false, reason: "corrupt_timeline" });
  });

  it("honors the legacy approval boolean but still requires a stable matching source", () => {
    const legacy = record();
    expect(evaluateFutureMatching({ record: legacy, renewal: renewal(), candidate: candidate() }))
      .toMatchObject({ allowed: true });
    expect(evaluateFutureMatching({ record: legacy, renewal: renewal({ chargedToId: "" }), candidate: candidate() }))
      .toMatchObject({ allowed: false, reason: "rule_needs_review" });
    expect(evaluateFutureMatching({
      record: record({ futureMatchingApproved: false }),
      renewal: renewal(),
      candidate: candidate(),
    })).toMatchObject({ allowed: false, reason: "no_rule" });
  });
});

describe("futureMatchingTimelineCorrupt", () => {
  it("accepts disjoint ordered periods with a single trailing open period", () => {
    expect(futureMatchingTimelineCorrupt({
      state: "on",
      periods: [
        period({ startDate: "2026-01-01", endDate: "2026-03-31", closedBy: "superseded" }),
        period({ startDate: "2026-05-01" }),
      ],
    })).toBe(false);
  });

  it("rejects overlaps and non-final open periods", () => {
    expect(futureMatchingTimelineCorrupt({
      state: "on",
      periods: [
        period({ startDate: "2026-01-01", endDate: "2026-05-15", closedBy: "superseded" }),
        period({ startDate: "2026-05-01" }),
      ],
    })).toBe(true);
    expect(futureMatchingTimelineCorrupt({
      state: "on",
      periods: [
        period({ startDate: "2026-01-01" }),
        period({ startDate: "2026-05-01" }),
      ],
    })).toBe(true);
  });
});

describe("describeFutureMatchingStatus", () => {
  it("reports on, off, paused, scheduled, unavailable, and none honestly", () => {
    expect(describeFutureMatchingStatus({
      record: record({ futureMatching: { state: "on", periods: [period()] } }),
      renewal: renewal(),
      today: TODAY,
    })).toMatchObject({ status: "on" });
    expect(describeFutureMatchingStatus({
      record: record({ futureMatching: { state: "on", periods: [period()] } }),
      renewal: renewal({ chargedToId: "card-new" }),
      today: TODAY,
    })).toMatchObject({ status: "review" });
    expect(describeFutureMatchingStatus({
      record: record({ futureMatching: { state: "off", periods: [period({ endDate: "2026-07-01", closedBy: "user_disabled" })] } }),
      renewal: renewal(),
      today: TODAY,
    })).toMatchObject({ status: "off" });
    expect(describeFutureMatchingStatus({
      record: record({ futureMatching: { state: "on", periods: [period({ endDate: "2026-07-01", closedBy: "lifecycle_suspended" })] } }),
      renewal: renewal(),
      today: TODAY,
    })).toMatchObject({ status: "paused" });
    expect(describeFutureMatchingStatus({
      record: record({ futureMatching: { state: "on", periods: [period({ startDate: "2026-08-01" })] } }),
      renewal: renewal(),
      today: TODAY,
    })).toMatchObject({ status: "scheduled", scheduledStartDate: "2026-08-01" });
    expect(describeFutureMatchingStatus({
      record: record({
        futureMatching: {
          state: "on",
          periods: [period({ startDate: "2026-01-01" }), period({ startDate: "2026-05-01" })],
        },
      }),
      renewal: renewal(),
      today: TODAY,
    })).toMatchObject({ status: "unavailable" });
    expect(describeFutureMatchingStatus({
      record: record(),
      renewal: renewal(),
      today: TODAY,
      storeHealthy: false,
    })).toMatchObject({ status: "unavailable" });
    expect(describeFutureMatchingStatus({
      record: record({ mode: "manual_only", futureMatchingApproved: false }),
      renewal: renewal(),
      today: TODAY,
    })).toMatchObject({ status: "none" });
  });

  it("shows a future-dated approval as scheduled, never as on", () => {
    const scheduled = describeFutureMatchingStatus({
      record: record({ futureMatching: { state: "on", periods: [period({ startDate: "2026-08-01" })] } }),
      renewal: renewal(),
      today: "2026-07-31",
    });
    expect(scheduled.status).toBe("scheduled");
    expect(describeFutureMatchingStatus({
      record: record({ futureMatching: { state: "on", periods: [period({ startDate: "2026-08-01" })] } }),
      renewal: renewal(),
      today: "2026-08-01",
    }).status).toBe("on");
  });
});

describe("approval transitions", () => {
  it("supersedes the open period without retroactively widening it", () => {
    const existing = record({
      futureMatching: { state: "on", periods: [period({ startDate: "2026-01-01", basis: basis({ paymentSourceId: "card-old" }) })] },
    });
    const next = withFutureMatchingApproved(existing, {
      renewal: renewal({ chargedToId: "card-new" }),
      startDate: "2026-07-20",
      now: NOW,
    });
    expect(next.futureMatching?.periods).toHaveLength(2);
    expect(next.futureMatching?.periods[0]).toMatchObject({
      startDate: "2026-01-01",
      endDate: "2026-07-19",
      closedBy: "superseded",
      basis: expect.objectContaining({ paymentSourceId: "card-old" }),
    });
    expect(next.futureMatching?.periods[1]).toMatchObject({
      startDate: "2026-07-20",
      basis: expect.objectContaining({ paymentSourceId: "card-new" }),
    });
    expect(next.futureMatchingApproved).toBe(true);
    expect(next.futureMatching ? futureMatchingTimelineCorrupt(next.futureMatching) : true).toBe(false);
  });

  it("preserves a legacy boolean approval's all-history coverage when superseded", () => {
    const legacy = record();
    expect(legacy.futureMatching).toBeUndefined();
    const next = withFutureMatchingApproved(legacy, {
      renewal: renewal({ chargedToId: "card-new" }),
      startDate: "2026-07-20",
      now: NOW,
    });
    expect(next.futureMatching?.periods).toHaveLength(2);
    expect(next.futureMatching?.periods[0]).toMatchObject({
      openedBy: "legacy_migration",
      endDate: "2026-07-19",
      closedBy: "superseded",
    });
    expect(next.futureMatching?.periods[1]).toMatchObject({ startDate: "2026-07-20" });
    // A charge that the legacy boolean was auto-linking stays approved: the
    // materialized period inherits the same current source the matcher's
    // legacy synthesis would have used, so no charge changes classification.
    expect(evaluateFutureMatching({
      record: next,
      renewal: renewal({ chargedToId: "card-new" }),
      candidate: candidate({ date: "2026-05-15", paymentSourceId: "card-new" }),
    })).toMatchObject({ allowed: true, reason: "approved" });
    expect(next.futureMatching ? futureMatchingTimelineCorrupt(next.futureMatching) : true).toBe(false);
  });

  it("replaces a same-day open period instead of writing an inverted period", () => {
    const existing = record({
      futureMatching: { state: "on", periods: [period({ startDate: "2026-07-20" })] },
    });
    const next = withFutureMatchingApproved(existing, { renewal: renewal(), startDate: "2026-07-20", now: NOW });
    expect(next.futureMatching?.periods).toHaveLength(1);
    expect(next.futureMatching?.periods[0]).toMatchObject({ startDate: "2026-07-20" });
    expect(next.futureMatching?.periods[0]?.endDate).toBeUndefined();
    expect(next.futureMatching ? futureMatchingTimelineCorrupt(next.futureMatching) : true).toBe(false);
  });

  it("re-approval after a user disable starts a fresh reviewed period", () => {
    const disabled = withFutureMatchingClosed(
      record({ futureMatching: { state: "on", periods: [period()] } }),
      { renewal: renewal(), endDate: "2026-07-10", closedBy: "user_disabled", now: NOW }
    );
    expect(disabled.futureMatching).toMatchObject({ state: "off", userDisabledAt: NOW });
    expect(disabled.futureMatchingApproved).toBe(false);
    expect(hasOpenFutureMatchingPeriod(disabled)).toBe(false);
    const restored = withFutureMatchingApproved(disabled, { renewal: renewal(), startDate: "2026-07-20", now: NOW });
    expect(restored.futureMatching?.state).toBe("on");
    expect(hasOpenFutureMatchingPeriod(restored)).toBe(true);
    expect(evaluateFutureMatching({
      record: restored,
      renewal: renewal(),
      candidate: candidate({ date: "2026-07-15" }),
    })).toMatchObject({ allowed: false, reason: "not_in_period" });
  });

  it("lifecycle closure keeps user intent on while stopping approvals", () => {
    const suspended = withFutureMatchingClosed(
      record({ futureMatching: { state: "on", periods: [period()] } }),
      { renewal: renewal(), endDate: "2026-07-10", closedBy: "lifecycle_suspended", now: NOW }
    );
    expect(suspended.futureMatching?.state).toBe("on");
    expect(suspended.futureMatchingApproved).toBe(false);
    expect(evaluateFutureMatching({
      record: suspended,
      renewal: renewal(),
      candidate: candidate({ date: "2026-07-15" }),
    })).toMatchObject({ allowed: false, reason: "not_in_period" });
    expect(evaluateFutureMatching({
      record: suspended,
      renewal: renewal(),
      candidate: candidate({ date: "2026-06-15" }),
    })).toMatchObject({ allowed: true });
  });

  it("closing a legacy-approved record materializes and disables the implicit rule", () => {
    const legacy = record();
    const closed = withFutureMatchingClosed(legacy, {
      renewal: renewal(),
      endDate: "2026-07-10",
      closedBy: "user_disabled",
      now: NOW,
    });
    expect(closed.futureMatchingApproved).toBe(false);
    expect(closed.futureMatching?.state).toBe("off");
    expect(evaluateFutureMatching({
      record: closed,
      renewal: renewal(),
      candidate: candidate(),
    })).toMatchObject({ allowed: false, reason: "user_disabled" });
  });
});

describe("resolveFutureMatchingRule", () => {
  it("synthesizes a legacy rule only for approved confirmed series", () => {
    expect(resolveFutureMatchingRule(record(), renewal())?.periods[0]).toMatchObject({
      openedBy: "legacy_migration",
      basis: expect.objectContaining({ paymentSourceId: "card-1" }),
    });
    expect(resolveFutureMatchingRule(record({ futureMatchingApproved: false }), renewal())).toBeNull();
    expect(resolveFutureMatchingRule(record({ mode: "manual_only" }), renewal())).toBeNull();
  });
});
