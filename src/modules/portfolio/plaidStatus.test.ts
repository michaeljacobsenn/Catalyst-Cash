import { beforeEach, describe, expect, it, vi } from "vitest";

const { trackPlaidTelemetry } = vi.hoisted(() => ({
  trackPlaidTelemetry: vi.fn(async () => true),
}));

vi.mock("../funnelAnalytics.js", () => ({
  trackPlaidTelemetry,
}));

vi.mock("../subscription.js", async () => {
  const actual = await vi.importActual<typeof import("../subscription.js")>("../subscription.js");
  return {
    ...actual,
    getRawTier: vi.fn(async () => ({ id: "free" })),
  };
});

import {
  bucketPlaidSnapshotAge,
  buildPlaidStaleSnapshotTelemetryContext,
  formatPlaidSyncDateTimeLabel,
  getLatestPlaidSyncDate,
  getStalePlaidInstitutions,
  getVaultSyncTone,
  VAULT_SYNC_STALE_MS,
  groupPlaidSyncIssues,
  resetPlaidStaleSnapshotTelemetryDedupeForTests,
  splitPlaidInstitutionsByReconnect,
  summarizeConnectedButCached,
  summarizeReconnectRequired,
  trackPlaidStaleSnapshotSeen,
} from "./plaidStatus.js";

describe("portfolio plaid status helpers", () => {
  beforeEach(() => {
    trackPlaidTelemetry.mockClear();
    trackPlaidTelemetry.mockResolvedValue(true);
    resetPlaidStaleSnapshotTelemetryDedupeForTests();
  });

  it("finds the most recent plaid sync across linked items", () => {
    const latest = getLatestPlaidSyncDate([
      { _plaidLastSync: "2026-04-14T10:00:00.000Z" },
      { _plaidLastSync: "2026-04-15T14:30:00.000Z" },
    ]);

    expect(latest?.toISOString()).toBe("2026-04-15T14:30:00.000Z");
  });

  it("formats a sync label for display", () => {
    expect(formatPlaidSyncDateTimeLabel(new Date("2026-04-15T14:30:00.000Z"))).toMatch(/Apr|04/);
  });

  it("groups stale institutions by connection and keeps the newest sync per connection", () => {
    const stale = getStalePlaidInstitutions(
      [
        {
          _plaidConnectionId: "item_1",
          _plaidLastSync: "2026-04-15T10:00:00.000Z",
          institution: "Chase",
        },
        {
          _plaidConnectionId: "item_1",
          _plaidLastSync: "2026-04-15T10:05:00.000Z",
          institution: "Chase",
        },
        {
          _plaidConnectionId: "item_2",
          _plaidLastSync: "2026-04-15T12:00:00.000Z",
          institution: "Ally",
        },
      ],
      60 * 60 * 1000
    );

    expect(stale).toEqual([
      {
        connectionId: "item_1",
        name: "Chase",
        lastSyncAt: new Date("2026-04-15T10:05:00.000Z").getTime(),
      },
    ]);
  });

  it("splits stale institutions by reconnect status", () => {
    const breakdown = splitPlaidInstitutionsByReconnect(
      [
        { connectionId: "item_1", name: "Chase", lastSyncAt: 1 },
        { connectionId: "item_2", name: "Ally", lastSyncAt: 2 },
      ],
      new Map([
        ["item_1", true],
        ["item_2", false],
      ])
    );

    expect(breakdown.reconnectRequired).toEqual([{ connectionId: "item_1", name: "Chase", lastSyncAt: 1 }]);
    expect(breakdown.connectedButCached).toEqual([{ connectionId: "item_2", name: "Ally", lastSyncAt: 2 }]);
  });

  it("summarizes connected cached institutions with short dates", () => {
    expect(
      summarizeConnectedButCached([
        { connectionId: "item_1", name: "Chase", lastSyncAt: new Date("2026-04-15T10:05:00.000Z").getTime() },
        { connectionId: "item_2", name: "Ally", lastSyncAt: new Date("2026-04-15T12:00:00.000Z").getTime() },
        { connectionId: "item_3", name: "Barclays", lastSyncAt: new Date("2026-04-15T13:00:00.000Z").getTime() },
      ])
    ).toMatch(/Chase .*Ally .*and others/);
  });

  it("summarizes reconnect-required institutions by name only", () => {
    expect(
      summarizeReconnectRequired([
        { connectionId: "item_1", name: "Chase", lastSyncAt: 1 },
        { connectionId: "item_2", name: "Ally", lastSyncAt: 2 },
        { connectionId: "item_3", name: "Barclays", lastSyncAt: 3 },
      ])
    ).toBe("Chase, Ally, and others");
  });

  it("groups cached sync issues even when the snapshot timestamps differ", () => {
    expect(
      groupPlaidSyncIssues([
        {
          institutionName: "Chase",
          message: "Cached balances from Apr 20 at 1:28 PM. Waiting for the next live sync.",
        },
        {
          institutionName: "Ally Bank",
          message: "Cached balances from Apr 20 at 6:29 PM. Waiting for the next live sync.",
        },
        {
          institutionName: "Barclays",
          message: "Cached balances from Apr 19 at 11:57 PM. Waiting for the next live sync.",
        },
      ])
    ).toEqual([
      {
        institutionName: "Chase, Ally Bank +1",
        institutionNames: ["Chase", "Ally Bank", "Barclays"],
        message: "Cached balances are waiting for the next live sync.",
        issueCount: 3,
        cachedSnapshots: [
          "Chase (Apr 20 at 1:28 PM)",
          "Ally Bank (Apr 20 at 6:29 PM)",
          "Barclays (Apr 19 at 11:57 PM)",
        ],
      },
    ]);
  });

  it("buckets stale Plaid snapshot age without exposing timestamps", () => {
    const now = new Date("2026-04-15T12:00:00.000Z").getTime();

    expect(bucketPlaidSnapshotAge("2026-04-15T06:00:00.000Z", now)).toBe("<1d");
    expect(bucketPlaidSnapshotAge("2026-04-13T12:00:00.000Z", now)).toBe("1-3d");
    expect(bucketPlaidSnapshotAge("2026-04-10T12:00:00.000Z", now)).toBe("3-7d");
    expect(bucketPlaidSnapshotAge("2026-04-01T12:00:00.000Z", now)).toBe("7d+");
  });

  it("builds sanitized stale snapshot telemetry context from stale entries", () => {
    const now = new Date("2026-04-15T12:00:00.000Z").getTime();

    expect(
      buildPlaidStaleSnapshotTelemetryContext({
        tier: "pro",
        surface: "portfolio",
        now,
        entries: [
          {
            connectionId: "item-secret",
            name: "Sensitive Bank",
            lastSyncAt: new Date("2026-04-10T12:00:00.000Z").getTime(),
          },
        ],
        reconnectRequired: true,
      })
    ).toEqual({
      tier: "pro",
      surface: "portfolio",
      ageBucket: "3-7d",
      connectionCount: 1,
      reconnectRequired: true,
    });
  });

  it("emits plaid_stale_snapshot_seen for stale/cached warning exposure once per surface and age state", async () => {
    const emitted = await trackPlaidStaleSnapshotSeen({
      tier: "pro",
      surface: "portfolio",
      now: new Date("2026-04-15T12:00:00.000Z").getTime(),
      entries: [
        {
          connectionId: "item-secret",
          name: "Sensitive Bank",
          lastSyncAt: new Date("2026-04-10T12:00:00.000Z").getTime(),
        },
      ],
    });
    const duplicate = await trackPlaidStaleSnapshotSeen({
      tier: "pro",
      surface: "portfolio",
      now: new Date("2026-04-15T12:00:00.000Z").getTime(),
      entries: [
        {
          connectionId: "item-secret",
          name: "Sensitive Bank",
          lastSyncAt: new Date("2026-04-10T12:00:00.000Z").getTime(),
        },
      ],
    });

    expect(emitted).toBe(true);
    expect(duplicate).toBe(false);
    expect(trackPlaidTelemetry).toHaveBeenCalledTimes(1);
    expect(trackPlaidTelemetry).toHaveBeenCalledWith("plaid_stale_snapshot_seen", {
      tier: "pro",
      surface: "portfolio",
      ageBucket: "3-7d",
      connectionCount: 1,
      reconnectRequired: false,
    });
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("item-secret");
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("Sensitive Bank");
    expect(JSON.stringify(trackPlaidTelemetry.mock.calls)).not.toContain("2026-04-10");
  });

  it("does not emit plaid_stale_snapshot_seen for a fresh/no-warning state", async () => {
    await expect(
      trackPlaidStaleSnapshotSeen({
        tier: "free",
        surface: "portfolio",
        entries: [],
        connectionCount: 0,
      })
    ).resolves.toBe(false);

    expect(trackPlaidTelemetry).not.toHaveBeenCalled();
  });

  it("does not let stale snapshot telemetry failure affect status behavior", async () => {
    trackPlaidTelemetry.mockRejectedValueOnce(new Error("telemetry unavailable"));

    await expect(
      trackPlaidStaleSnapshotSeen({
        tier: "pro",
        surface: "portfolio",
        entries: [
          {
            connectionId: "item-secret",
            name: "Sensitive Bank",
            lastSyncAt: new Date("2026-04-10T12:00:00.000Z").getTime(),
          },
        ],
      })
    ).resolves.toBe(false);

    expect(
      summarizeConnectedButCached([
        { connectionId: "item_1", name: "Chase", lastSyncAt: new Date("2026-04-15T10:05:00.000Z").getTime() },
      ])
    ).toMatch(/Chase/);
  });

  it("marks vault sync tone stale only past the 48h window", () => {
    const now = new Date("2026-07-10T12:00:00.000Z").getTime();
    expect(getVaultSyncTone("2026-07-10T02:00:00.000Z", now)).toBe("fresh");
    expect(getVaultSyncTone(now - VAULT_SYNC_STALE_MS + 60_000, now)).toBe("fresh");
    expect(getVaultSyncTone("2026-07-07T12:00:00.000Z", now)).toBe("stale");
    expect(getVaultSyncTone(null, now)).toBe("stale");
    expect(getVaultSyncTone("not-a-date", now)).toBe("stale");
  });
});
