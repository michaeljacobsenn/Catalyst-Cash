// Disposable TEST recovery qualification; retained fixture bytes and actual grant windows stay unchanged.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { A6_FRESHNESS_CAPACITY as capacity } from "../shared/a6FreshnessCapacity.js";
import { validateA6PilotAllocation } from "../shared/a6PilotAllocation.js";
import { validateA6IssuancePolicy } from "../shared/a6BoundedPilotAuthority.js";
import { makePolicy, signingMaterial } from "../worker/src/routes/catalogControlA6AuthorityTestSupport.js";
import { admitBoundedWatcherStart, readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
import { executableInputSourceBytes } from "./disposable-governed-tuple.mjs";

const fixture = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-884.jsonl", import.meta.url));
const fixtureHash = "05f66c364c09f01a2979220118b5c70ab20e0db82c65b569dbc87fd40f43aecd";
let root, ledgerPath;
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-06T15:00:00.000Z")); // Explicit historical TEST clock.
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-current884-recovery-")));
  ledgerPath = path.join(root, "ledger.jsonl");
  expect(hash(fixture)).toBe(fixtureHash);
  fs.writeFileSync(ledgerPath, fixture);
});
afterEach(() => { vi.useRealTimers(); fs.rmSync(root, { recursive: true, force: true }); });
const allocation = () => ({
  schemaVersion: 3, type: "a6-pilot-start-allocation", allocationId: "TEST-current884-recovery",
  appSnapshotCommit: "a".repeat(40), manifestDigest: "b".repeat(64), runtimeRootHash: "c".repeat(64),
  selectionHash: "d".repeat(64), sourceGroupsHash: "e".repeat(64), releaseBindingHash: "f".repeat(64),
  ledgerPath: capacity.ledgerPath, ledgerPrefixSha256: fixtureHash, ledgerPrefixRecords: 884,
  ledgerPrefixStarts: 884, globalConsumedStarts: 884, pilotConsumedStarts: 0, groupConsumedStarts: [0, 0],
  futurePilotStarts: 20, futureGroupStarts: [10, 10], choiceARemainingStarts: 263,
  reserveStarts: 31, globalCeiling: 1250, capacity,
});
const input = () => ({
  ledgerPath, groupIndex: 0, scope: capacity.scope, qualification: true, allocation: allocation(),
  request: { requestId: crypto.randomUUID(), sourceId: "TEST-onepay", attemptId: "TEST-attempt",
    url: "https://www.onepay.com/credit-card", manifestDigest: "b".repeat(64), appSnapshotCommit: "a".repeat(40) },
});
it("retains the exact884 prefix while the recovered signed allocation reaches its unchanged ten-start group bound", () => {
  for (let n = 0; n < 10; n += 1) admitBoundedWatcherStart(input());
  expect(readAcquisitionLedger(ledgerPath).starts).toBe(894);
  expect(fs.readFileSync(ledgerPath).subarray(0, fixture.length)).toEqual(fixture);
  const before = fs.readFileSync(ledgerPath);
  expect(() => admitBoundedWatcherStart(input())).toThrow("group_exhausted");
  expect(fs.readFileSync(ledgerPath)).toEqual(before);
});
it("expiry and durable clock rollback refuse before appending at884", () => {
  vi.setSystemTime(new Date("2026-10-12T00:00:00.000Z"));
  expect(() => admitBoundedWatcherStart(input())).toThrow(expect.objectContaining({ code: "ACQUISITION_CEILING_REACHED" }));
  vi.setSystemTime(new Date("2026-10-06T15:00:00.000Z"));
  expect(() => admitBoundedWatcherStart(input())).toThrow(expect.objectContaining({ code: "ACQUISITION_CEILING_REACHED" }));
  expect(fs.readFileSync(ledgerPath)).toEqual(fixture);
});
it("scope host attribution, altered capacity and a substituted884 prefix cannot append", () => {
  const wrongHost = input(); wrongHost.request.url = "https://issuer.invalid/credit-card";
  expect(() => admitBoundedWatcherStart(wrongHost)).toThrow(expect.objectContaining({ code: "ACQUISITION_RESERVATION_ATTRIBUTION_INVALID" }));
  expect(() => validateA6PilotAllocation({ ...allocation(), capacity: { ...capacity, globalCeiling: 1251 } })).toThrow("capacity_invalid");
  const wrongPrefix = input(); wrongPrefix.allocation.ledgerPrefixSha256 = "0".repeat(64);
  expect(() => admitBoundedWatcherStart(wrongPrefix)).toThrow("admission_input_invalid");
  expect(fs.readFileSync(ledgerPath)).toEqual(fixture);
});
it("the unchanged600 allocation cannot conceal consumed884 starts", () => {
  const legacy = allocation(); delete legacy.capacity;
  Object.assign(legacy, { schemaVersion: 2, globalCeiling: 600, choiceARemainingStarts: 0 });
  expect(() => validateA6PilotAllocation(legacy)).toThrow("accounting_invalid");
  expect(fs.readFileSync(ledgerPath)).toEqual(fixture);
});
it("runtime allocation bytes resolve the restored capacity import while341 inventory inputs remain transformed", () => {
  const source = fs.readFileSync(new URL("../shared/a6PilotAllocation.js", import.meta.url));
  const runtime = executableInputSourceBytes("lib/a6-pilot-allocation.mjs", source).toString();
  expect(runtime).toContain('from "./a6-freshness-capacity.mjs"');
  expect(runtime).not.toContain("./a6FreshnessCapacity.js");
  const inventory = executableInputSourceBytes("lib/a6-pilot-inventory.mjs",
    fs.readFileSync(new URL("../shared/a6PilotInventory.js", import.meta.url))).toString();
  expect(inventory).toContain("./rewards-record-inventory-contracts.mjs");
});
it("the recovered policy binds its1250 budget to canonical capacity rather than arbitrary caller limits", async () => {
  const base = await makePolicy(await signingMaterial(), { now: new Date(), standingPolicy: { pending: true } });
  const bound = { ...allocation(), ...Object.fromEntries(
    ["appSnapshotCommit", "manifestDigest", "runtimeRootHash", "selectionHash", "sourceGroupsHash", "releaseBindingHash"]
      .map(key => [key, base[key]])) };
  const policy = { ...base, scope: capacity.scope, ledgerPath: capacity.ledgerPath, allocation: bound,
    budget: { baselineStarts: 884, choiceARemainingStarts: 263, globalCeiling: 1250,
      pilotMaxStarts: 20, reserveStarts: 31, sourceGroupMaxStarts: 10 } };
  expect(validateA6IssuancePolicy(policy)).toEqual(policy);
  expect(() => validateA6IssuancePolicy({ ...policy, budget: { ...policy.budget, globalCeiling: 1251 } }))
    .toThrow("policy_budget_invalid");
  expect(() => validateA6IssuancePolicy({ ...policy, allocation: { ...bound, capacity: { ...capacity, reservationStarts: 102 } } }))
    .toThrow("policy_allocation_invalid");
});
