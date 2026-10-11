import fs from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APPROVED_ACQUISITION_LEDGER, APPROVED_EXTENSION_GRANT_ID, grantLapseWitnessFileFor } from "./acquisition-approved-extension.mjs";
import {
  CATALOG_REFRESH_BATCH_CEILING, CATALOG_REFRESH_GRANT_ID, currentRewardsAcquisitionGrant, enforceCatalogRefreshAdmission,
  knownRewardsAcquisitionGrant, rewardsAcquisitionGrantErrors,
} from "./catalog-refresh-grant-policy.mjs";

// Only the canonical-path binding is substituted. The recorded grants, exact
// retained baseline, resolver and durable lapse writer remain the real code.
vi.mock("./acquisition-approved-extension.mjs", async importOriginal => {
  const actual = await importOriginal();
  const { default: fixtureFs } = await import("node:fs");
  const { default: fixtureOs } = await import("node:os");
  const { default: fixturePath } = await import("node:path");
  const root = fixtureFs.realpathSync(fixtureFs.mkdtempSync(fixturePath.join(fixtureOs.tmpdir(), "catalog-grant-policy-TEST-")));
  return { ...actual, APPROVED_ACQUISITION_LEDGER: fixturePath.join(root, "ledger.jsonl") };
});
afterAll(() => fs.rmSync(path.dirname(APPROVED_ACQUISITION_LEDGER), { recursive: true, force: true }));

const baseline = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-453.jsonl", import.meta.url));
const records = baseline.toString().trimEnd().split("\n").map(line => JSON.parse(line));
const start = (at = new Date().toISOString()) => ({ type: "START", at, campaign: "offline-policy-test", host: "www.chase.com", transport: "accounted:test:1" });
const bytesWith = row => Buffer.concat([baseline, Buffer.from(JSON.stringify(row) + "\n")]);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-04T14:50:00.000Z"));
  fs.writeFileSync(APPROVED_ACQUISITION_LEDGER, baseline, { mode: 0o600 });
  fs.rmSync(grantLapseWitnessFileFor(APPROVED_ACQUISITION_LEDGER), { force: true });
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("approved bounded catalog source-refresh authority", () => {
  it("resolves the recorded successor in an owned TEST ledger without changing retained bytes", () => {
    expect(currentRewardsAcquisitionGrant(APPROVED_ACQUISITION_LEDGER)).toBe(CATALOG_REFRESH_GRANT_ID);
    expect(fs.readFileSync(APPROVED_ACQUISITION_LEDGER)).toEqual(baseline);
    expect(knownRewardsAcquisitionGrant("caller-invented-grant")).toBe(false);
  });
  // Hosted macOS run 38140780957 timed out the durable witness test at 5 seconds.
  // Keep the lapse/rollback and immutable-ledger assertions with a finite filesystem execution budget.
  it("durably keeps the expired successor closed through clock rollback in the owned TEST ledger", () => {
    vi.setSystemTime(new Date("2026-10-08T12:00:00.000Z"));
    expect(currentRewardsAcquisitionGrant(APPROVED_ACQUISITION_LEDGER)).toBe(APPROVED_EXTENSION_GRANT_ID);
    const witness = fs.readFileSync(grantLapseWitnessFileFor(APPROVED_ACQUISITION_LEDGER));
    vi.setSystemTime(new Date("2026-10-04T14:50:00.000Z"));
    expect(currentRewardsAcquisitionGrant(APPROVED_ACQUISITION_LEDGER)).toBe(APPROVED_EXTENSION_GRANT_ID);
    expect(fs.readFileSync(grantLapseWitnessFileFor(APPROVED_ACQUISITION_LEDGER))).toEqual(witness);
    expect(fs.readFileSync(APPROVED_ACQUISITION_LEDGER)).toEqual(baseline);
  }, 30_000);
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
