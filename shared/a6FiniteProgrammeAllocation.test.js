import { describe, expect, it } from "vitest";
import { a6FinitePilotProgrammeWindows, A6_PROSPECTIVE_WINDOW_DESIGN } from "./a6FreshnessCapacity.js";
import { validateA6PilotAllocation, admitA6PilotStart } from "./a6PilotAllocation.js";
import { a6IssuancePolicyHash, validateUnsignedA6Authority } from "./a6BoundedPilotAuthority.js";
import { a6UnsignedAuthorityHash } from "./a6AuthorityRevocation.js";
import { hashCatalogValueSync } from "./catalogValueHash.js";
import { finitePilotWindowsForTest } from "../scripts/test-helpers/finite-pilot-window-fixture.mjs";
import { finiteProgrammeAllocationForTest, fixedProgrammePolicyForTest } from "../scripts/test-helpers/finite-pilot-policy-fixture.mjs";

describe("one immutable issuance policy for the finite daily programme", () => {
  it("reconstructs exactly the original approved eight records including predecessor hashes and DST", () => {
    const records = finitePilotWindowsForTest(), reconstructed = a6FinitePilotProgrammeWindows(records[0]);
    expect(reconstructed).toEqual(records);
    expect(reconstructed.map(hashCatalogValueSync)).toEqual(records.map(hashCatalogValueSync));
    expect(Object.isFrozen(reconstructed)).toBe(true);
    expect(Date.parse(records[2].effectiveFrom) - Date.parse(records[1].effectiveFrom)).toBe(25 * 3600000);
    expect(() => a6FinitePilotProgrammeWindows(records[1])).toThrow("programme_root_required");
    const changed = structuredClone(records[0]); changed.predecessorRecordSha256 = "f".repeat(64);
    expect(() => a6FinitePilotProgrammeWindows(changed)).toThrow();
  });
  it("uses original standing and fresh reviewer/judge signatures through all seven epochs without changing policy or allocation", async () => {
    const records = finitePilotWindowsForTest(), f = await fixedProgrammePolicyForTest({ records });
    const bytes = JSON.stringify(f.policy), hash = await a6IssuancePolicyHash(f.policy);
    let previous = null;
    for (let epoch = 1; epoch <= 7; epoch++) {
      const now = new Date(Date.parse(records[epoch].effectiveFrom) + 60000);
      const authority = await f.request(now, epoch, previous && await a6UnsignedAuthorityHash(previous));
      await expect(validateUnsignedA6Authority(authority, f.policy, { now })).resolves.toBe(authority);
      expect(authority).toMatchObject({ schemaVersion: 3, authorityEpoch: epoch, policyHash: hash });
      expect(authority.allocation).toEqual(f.policy.allocation);
      expect(JSON.stringify(f.policy)).toBe(bytes);
      if (previous) expect(authority.roleAuthorizations).not.toEqual(previous.roleAuthorizations);
      previous = authority;
    }
    expect(Buffer.byteLength(bytes)).toBeLessThan(64 * 1024);
  });
  it.each([0, 1, 2, 7])("refuses bootstrap, crossing, gap or expired interval %s through original assembly", async fault => {
    const records = finitePilotWindowsForTest(), f = await fixedProgrammePolicyForTest({ records });
    const now = new Date(fault === 0 ? Date.parse(records[0].effectiveFrom) + 60000
      : fault === 1 ? Date.parse(records[1].effectiveFrom) + 1000
        : fault === 2 ? Date.parse(records[1].expiresAt) + 60000 : Date.parse(records[7].expiresAt) - 60000);
    await expect(f.request(now)).rejects.toThrow(fault === 7 ? "standing_policy_window_invalid" : "finite_pilot_programme_window_invalid");
  });
  it("keeps allocation5 pinned to its original one child and refuses an implicit daily substitution", async () => {
    const records = finitePilotWindowsForTest(), allocation = { ...finiteProgrammeAllocationForTest(records),
      schemaVersion: 5, acquisitionWindow: records[1], futurePilotStarts: 4, futureGroupStarts: [2, 2],
      windowConsumedStarts: 0, windowGroupConsumedStarts: [0, 0] };
    const f = await fixedProgrammePolicyForTest({ records, allocation });
    expect((await f.request(new Date(Date.parse(records[1].effectiveFrom) + 60000))).allocation.schemaVersion).toBe(5);
    await expect(f.request(new Date(Date.parse(records[2].effectiveFrom) + 60000))).rejects.toThrow("finite_pilot_window_invalid");
    const stable = await fixedProgrammePolicyForTest({ records }), now = new Date(Date.parse(records[1].effectiveFrom) + 60000);
    const authority = await stable.request(now);
    for (const mutate of [x => { x.policyHash = "f".repeat(64); }, x => { x.allocation = allocation; },
      x => { x.roleAuthorizations.judge.nonce = "unbound-test-nonce-0001"; }, x => { x.revoked = true; }]) {
      const changed = structuredClone(authority); mutate(changed);
      await expect(validateUnsignedA6Authority(changed, stable.policy, { now })).rejects.toThrow();
    }
  });
  it("carries cumulative usage while allowing only observed daily4/group2 within programme20/group10", () => {
    const value = finiteProgrammeAllocationForTest(), records = finitePilotWindowsForTest();
    const observed = { globalStarts: 900, pilotStarts: 8, groupIndex: 0, groupStarts: 4,
      ledgerPrefixSha256: value.ledgerPrefixSha256, windowId: records[4].windowId, windowStarts: 0, windowGroupStarts: 0 };
    expect(admitA6PilotStart(value, observed)).toEqual({ globalLimit: 940, pilotLimit: 20, groupLimit: 10 });
    for (const patch of [{ pilotStarts: 20 }, { groupStarts: 10 }, { windowStarts: 4 }, { windowGroupStarts: 2 },
      { windowId: records[0].windowId }, { windowId: "foreign" }, { windowStarts: 9 }, { groupStarts: 0, windowGroupStarts: 1 },
      { ledgerPrefixSha256: "f".repeat(64) }, { globalStarts: 940 }]) {
      expect(() => admitA6PilotStart(value, { ...observed, ...patch })).toThrow();
    }
    const legacyUsed = { ...value, globalConsumedStarts: 890, ledgerPrefixStarts: 890, ledgerPrefixRecords: 890,
      ledgerPrefixSha256: "e".repeat(64), pilotConsumedStarts: 4, groupConsumedStarts: [2, 2],
      futurePilotStarts: 16, futureGroupStarts: [8, 8], choiceARemainingStarts: 257 };
    expect(validateA6PilotAllocation(legacyUsed).pilotConsumedStarts).toBe(4);
    expect(() => validateA6PilotAllocation({ ...legacyUsed, futurePilotStarts: 20, futureGroupStarts: [10, 10] })).toThrow();
    expect(() => validateA6PilotAllocation({ ...value, windowConsumedStarts: 0, windowGroupConsumedStarts: [0, 0] })).toThrow();
    expect(() => validateA6PilotAllocation({ ...value, acquisitionWindow: records[1] })).toThrow();
    expect(A6_PROSPECTIVE_WINDOW_DESIGN).toMatchObject({ state: "INACTIVE", operatingCeilingBefore: 913 });
  });
});
