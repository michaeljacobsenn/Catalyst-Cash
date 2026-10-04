import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import {
  CATALOG_REFRESH_BATCH_CEILING, CATALOG_REFRESH_GRANT_ID, currentRewardsAcquisitionGrant, enforceCatalogRefreshAdmission,
  knownRewardsAcquisitionGrant, rewardsAcquisitionGrantErrors,
} from "./catalog-refresh-grant-policy.mjs";

const baseline = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-453.jsonl", import.meta.url));
const records = baseline.toString().trimEnd().split("\n").map(line => JSON.parse(line));
const start = (at = new Date().toISOString()) => ({ type: "START", at, campaign: "offline-policy-test", host: "www.chase.com", transport: "accounted:test:1" });
const bytesWith = row => Buffer.concat([baseline, Buffer.from(JSON.stringify(row) + "\n")]);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-04T14:50:00.000Z"));
  const read = fs.readFileSync.bind(fs);
  vi.spyOn(fs, "readFileSync").mockImplementation((file, ...args) => file === APPROVED_ACQUISITION_LEDGER ? Buffer.from(baseline) : read(file, ...args));
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("approved bounded catalog source-refresh authority", () => {
  it("resolves the real approved successor without changing the retained ledger", () => {
    expect(currentRewardsAcquisitionGrant(APPROVED_ACQUISITION_LEDGER)).toBe(CATALOG_REFRESH_GRANT_ID);
    expect(fs.readFileSync(APPROVED_ACQUISITION_LEDGER)).toEqual(baseline);
    expect(knownRewardsAcquisitionGrant("caller-invented-grant")).toBe(false);
  });
  it("requires an exact host and refuses the reviewed tranche boundary before admission", () => {
    expect(() => enforceCatalogRefreshAdmission(APPROVED_ACQUISITION_LEDGER, { starts: 453, records }, null)).toThrow(expect.objectContaining({ code: "ACQUISITION_HOST_REQUIRED" }));
    expect(() => enforceCatalogRefreshAdmission(APPROVED_ACQUISITION_LEDGER, { starts: CATALOG_REFRESH_BATCH_CEILING, records }, "www.chase.com")).toThrow(expect.objectContaining({ code: "ACQUISITION_BATCH_CEILING_REACHED" }));
    expect(fs.readFileSync(APPROVED_ACQUISITION_LEDGER)).toEqual(baseline);
  });
  it("refuses a second rapid admission and allows a paced first admission", () => {
    expect(() => enforceCatalogRefreshAdmission(APPROVED_ACQUISITION_LEDGER, { starts: 453, records }, "www.chase.com")).not.toThrow();
    expect(() => enforceCatalogRefreshAdmission(APPROVED_ACQUISITION_LEDGER, { starts: 454, records: [...records, start()] }, "www.chase.com")).toThrow(expect.objectContaining({ code: "ACQUISITION_PACING_REQUIRED" }));
  });
  it("binds a fresh capture to the grant active at its start and rejects the old grant label", () => {
    const row = start();
    const block = { test: false, grantId: CATALOG_REFRESH_GRANT_ID, starts: [row] };
    expect(rewardsAcquisitionGrantErrors(block, bytesWith(row))).toEqual([]);
    expect(rewardsAcquisitionGrantErrors({ ...block, grantId: "approved-extension-600-20260910" }, bytesWith(row))).toContain("ACQUISITION_GRANT_INVALID");
    const reordered = Object.fromEntries(Object.entries(row).reverse());
    expect(rewardsAcquisitionGrantErrors({ ...block, grantId: "approved-extension-600-20260910", starts: [reordered] }, bytesWith(row))).toContain("ACQUISITION_GRANT_INVALID");
  });
  it("rejects successor captures outside the approved time window", () => {
    const row = start("2026-10-07T14:45:00.000Z");
    expect(rewardsAcquisitionGrantErrors({ test: false, grantId: CATALOG_REFRESH_GRANT_ID, starts: [row] }, bytesWith(row))).toContain("ACQUISITION_GRANT_INVALID");
  });
  it("refuses changed successor baseline bytes", () => {
    const row = start();
    const bytes = bytesWith(row);
    bytes[10] ^= 1;
    expect(rewardsAcquisitionGrantErrors({ test: false, grantId: CATALOG_REFRESH_GRANT_ID, starts: [row] }, bytes)).toContain("ACQUISITION_GRANT_BASELINE_INVALID");
  });
});
