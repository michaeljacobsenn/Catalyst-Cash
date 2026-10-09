import { describe, expect, it } from "vitest";

import { admitA6PilotStart, validateA6PilotAllocation } from "./a6PilotAllocation.js";

const hash = (value) => value.repeat(64);
const allocation = () => ({
  schemaVersion: 2,
  type: "a6-pilot-start-allocation",
  allocationId: "pilot-allocation-20260918",
  appSnapshotCommit: "a".repeat(40),
  manifestDigest: hash("0"),
  runtimeRootHash: hash("1"),
  selectionHash: hash("2"),
  sourceGroupsHash: hash("3"),
  releaseBindingHash: hash("4"),
  ledgerPath: "/var/lib/catalyst/catalog/acquisition-ledger.jsonl",
  ledgerPrefixSha256: hash("5"),
  ledgerPrefixRecords: 431,
  ledgerPrefixStarts: 431,
  globalConsumedStarts: 431,
  pilotConsumedStarts: 0,
  groupConsumedStarts: Array(10).fill(0),
  futurePilotStarts: 80,
  futureGroupStarts: Array(10).fill(8),
  choiceARemainingStarts: 58,
  reserveStarts: 31,
  globalCeiling: 600,
});

describe("A6 signed pilot allocation", () => {
  it("admits actual nonzero accounting only within every independent cumulative limit", () => {
    const value = allocation();
    expect(admitA6PilotStart(value, { globalStarts: 431, pilotStarts: 0, groupIndex: 0, groupStarts: 0,
      ledgerPrefixSha256: value.ledgerPrefixSha256 })).toEqual({ globalLimit: 600, pilotLimit: 80, groupLimit: 8 });
  });

  it("refuses prefix drift, accounting rollback, pilot exhaustion, and group exhaustion", () => {
    const value = allocation();
    expect(() => admitA6PilotStart(value, { globalStarts: 431, pilotStarts: 0, groupIndex: 0, groupStarts: 0,
      ledgerPrefixSha256: hash("9") })).toThrow("admission_input_invalid");
    expect(() => admitA6PilotStart(value, { globalStarts: 430, pilotStarts: 0, groupIndex: 0, groupStarts: 0,
      ledgerPrefixSha256: value.ledgerPrefixSha256 })).toThrow("accounting_rollback");
    expect(() => admitA6PilotStart(value, { globalStarts: 511, pilotStarts: 80, groupIndex: 0, groupStarts: 8,
      ledgerPrefixSha256: value.ledgerPrefixSha256 })).toThrow("pilot_exhausted");
    expect(() => admitA6PilotStart(value, { globalStarts: 439, pilotStarts: 8, groupIndex: 0, groupStarts: 8,
      ledgerPrefixSha256: value.ledgerPrefixSha256 })).toThrow("group_exhausted");
  });

  it("refuses a torn or re-partitioned signed allocation", () => {
    const value = allocation();
    expect(() => validateA6PilotAllocation({ ...value, futurePilotStarts: 79 })).toThrow("accounting_invalid");
    expect(() => validateA6PilotAllocation({ ...value, choiceARemainingStarts: 57 })).toThrow("accounting_invalid");
    expect(() => validateA6PilotAllocation({ ...value, groupConsumedStarts: Array(9).fill(0) })).toThrow("invalid");
  });
});
