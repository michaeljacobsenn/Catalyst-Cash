// The consumer-side handling of the FULL record release, against the accepted runtime bytes
// and a fixture release the runtime's own reader accepts. Nothing here produces a FULL
// release; the fixture is a schema-2 empty-closure release for a chosen snapshot, which is
// the artifact class the FULL lane has actually promoted.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { completeDisposableNativeRelease, createDisposableNativeRewards } from "./test-helpers/disposable-native-rewards.mjs";
import { adoptRecordReleaseCandidate, releaseRenewalHorizon, verifyRecordReleaseCandidate, RELEASE_MAX_AGE_MS } from "./freshness-record-release-candidate.mjs";
import { buildNativeRewardsBridgeCandidate } from "./rewards-native-record-consumer-compiler.mjs";
import { assemblePilotScopedRecordRelease, writePilotScopedRecordRelease } from "./freshness-pilot-record-release.mjs";

const NOW = "2026-09-22T12:00:00.000Z";
const SNAPSHOT = "f7b9d1a8b811c75264465e4ec6274c64455f8fc6";
const OTHER = "0".repeat(39) + "1";
let f, tmp, reconciliationVersion, releaseIndex = 0;

function emptyBridge(generatedAt) {
  return buildNativeRewardsBridgeCandidate({ generatedAt, recordContractHash: f.plan.recordContractHash,
    manifestId: "catalog-record-pilot-empty-bridge",
    provenance: { sourceRegistryCanonicalHash: null, watcherRuntimePackageRootHash: null,
      officialHostRoleTrustStoreCanonicalHash: null, watcherTransportTrustStoreCanonicalHash: null },
    collections: { "host-approvals.json": [], "host-attestations.json": [], "judge-acknowledgements.json": [],
      "official-host-approval-sets.json": [], "receipt-bindings.json": [], "transport-provenance-receipts.json": [] } });
}

function writeRelease({ generatedAt = NOW, appSnapshotCommit = SNAPSHOT, releaseId = `pilot-record-release-${releaseIndex += 1}` } = {}) {
  const release = assemblePilotScopedRecordRelease({ plan: f.plan, appSnapshotCommit, releaseId, generatedAt,
    receiptBridge: emptyBridge(generatedAt), bindings: [],
    guidance: { contractVersion: "catalog-record-pilot-guidance-v1",
      controlContractHash: f.control.hashJson("fixture-control"), enforcementBundleHash: f.control.hashJson("fixture-enforcement") },
    reconciliationVersion, hashJson: f.control.hashJson, approvalRoles: [] });
  const directory = writePilotScopedRecordRelease(fs.mkdtempSync(path.join(tmp, "candidate-")) + "/release", release);
  return { directory, release };
}

beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "record-release-candidate-")));
  f = await createDisposableNativeRewards({ now: NOW, snapshot: SNAPSHOT, parent: tmp });
  ({ RECORD_DENOMINATOR_RECONCILIATION_VERSION: reconciliationVersion } = await f.native("lib/record-denominator-reconciliation.mjs"));
});
afterAll(() => { f?.cleanup(); fs.rmSync(tmp, { recursive: true, force: true }); });

describe("verify: the compile step's intake, exactly", () => {
  it("accepts a fresh release for the expected snapshot and states its admissible window", async () => {
    const { directory, release } = writeRelease();
    const verified = await verifyRecordReleaseCandidate({ candidate: directory, appSnapshotCommit: SNAPSHOT, now: "2026-09-23T12:00:00.000Z", priorRuntime: f.runtimeRoot });
    expect(verified).toMatchObject({ ok: true, directory, releaseId: release.manifest.releaseId, appSnapshotCommit: SNAPSHOT, schemaVersion: 2,
      generatedAt: NOW, ageSeconds: 86_400, validUntil: "2026-09-29T12:00:00.000Z", remainingSeconds: 6 * 86_400, bindingCount: 0,
      proofAuthentication: "EMPTY_CLOSURE_VERIFIED", bundleCanonicalHash: release.manifest.bundleCanonicalHash, priorRuntime: f.runtimeRoot });
    expect(f.plan.surfaceSummaries.map(({ surfaceId, recordDenominator }) => [surfaceId, recordDenominator]))
      .toEqual([["REWARDS_CATALOG", 324], ["ROTATING_CATEGORIES", 17]]);
    expect(f.plan.records.filter(({ recordId }) => ["rotating:chase-freedom-flex:2026-Q4", "rotating:chase-freedom:2026-Q4"].includes(recordId))
      .map(({ recordId }) => recordId).sort()).toEqual(["rotating:chase-freedom-flex:2026-Q4", "rotating:chase-freedom:2026-Q4"]);
    expect(verified.rawEvidence).toEqual({ numerator: 0, denominator: 341, percent: 0, fullCurrent: false });
  });
  it("refuses the wrong snapshot, a release outside its age, a tampered artifact, an absent directory and a drifted runtime — with the runtime's own codes", async () => {
    const { directory } = writeRelease();
    const at = (now) => verifyRecordReleaseCandidate({ candidate: directory, appSnapshotCommit: SNAPSHOT, now, priorRuntime: f.runtimeRoot });
    await expect(verifyRecordReleaseCandidate({ candidate: directory, appSnapshotCommit: OTHER, now: NOW, priorRuntime: f.runtimeRoot })).rejects.toMatchObject({ code: "RECORD_RELEASE_INVALID" });
    await expect(at(new Date(Date.parse(NOW) + RELEASE_MAX_AGE_MS + 1).toISOString())).rejects.toMatchObject({ code: "RECORD_RELEASE_STALE" });
    await expect(at(new Date(Date.parse(NOW) + RELEASE_MAX_AGE_MS).toISOString())).resolves.toMatchObject({ remainingSeconds: 0 });
    await expect(at("2026-09-22T11:00:00.000Z")).rejects.toMatchObject({ code: "RECORD_RELEASE_STALE" });
    await expect(verifyRecordReleaseCandidate({ candidate: directory, appSnapshotCommit: "abc", now: NOW, priorRuntime: f.runtimeRoot })).rejects.toMatchObject({ code: "APP_SNAPSHOT_COMMIT_REQUIRED" });
    const evidence = path.join(directory, "record-evidence.json");
    const original = fs.readFileSync(evidence);
    fs.writeFileSync(evidence, Buffer.concat([original, Buffer.from("\n")]));
    await expect(at(NOW)).rejects.toMatchObject({ code: "RECORD_RELEASE_TAMPERED" });
    fs.writeFileSync(evidence, original);
    await expect(verifyRecordReleaseCandidate({ candidate: path.join(tmp, "absent"), appSnapshotCommit: SNAPSHOT, now: NOW, priorRuntime: f.runtimeRoot })).rejects.toMatchObject({ code: "RELEASE_DIRECTORY_REQUIRED" });
    const drifted = path.join(tmp, "drifted-runtime");
    fs.cpSync(f.runtimeRoot, drifted, { recursive: true });
    fs.appendFileSync(path.join(drifted, "lib/record-control.mjs"), "\n// drift\n");
    await expect(verifyRecordReleaseCandidate({ candidate: directory, appSnapshotCommit: SNAPSHOT, now: NOW, priorRuntime: drifted })).rejects.toThrow(/native verifier bytes drift/);
  });
});

describe("horizon: seven daily cycles plus thirty days against a seven-day release", () => {
  it("counts the days one release covers and the renewals the window needs", async () => {
    const { directory } = writeRelease();
    const verified = await verifyRecordReleaseCandidate({ candidate: directory, appSnapshotCommit: SNAPSHOT, now: NOW, priorRuntime: f.runtimeRoot });
    const horizon = releaseRenewalHorizon({ verified, firstCycle: "2026-09-23", cycles: 7, observationDays: 30 });
    expect(horizon).toMatchObject({ windowEnd: "2026-10-29", daysInWindow: 37, daysCoveredByThisRelease: 6, firstUncoveredDay: "2026-09-29", renewalsRequired: 5, coversFirstCycle: true });
    expect(horizon.renewals.map((r) => r.dayNeedingRelease)).toEqual(["2026-09-29", "2026-10-06", "2026-10-13", "2026-10-20", "2026-10-27"]);
    // In hand before the earliest run (13:00Z, EDT); generated inside seven days of the latest run (14:00Z, EST).
    expect(horizon.renewals[0]).toMatchObject({ generatedNoEarlierThan: "2026-09-22T14:00:00.000Z", inHandBy: "2026-09-29T13:00:00.000Z" });
    expect(horizon.renewalsRequiredIs).toBe("MINIMUM_EACH_GENERATED_ON_ITS_DAY");
    // A release generated after the first cycle cannot have served it; one generated at 13:30Z on the day missed the 13:00Z EDT run.
    expect(releaseRenewalHorizon({ verified, firstCycle: "2026-09-21", cycles: 1, observationDays: 0 })).toMatchObject({ coversFirstCycle: false, renewalsRequired: 0 });
    const late = writeRelease({ generatedAt: "2026-09-23T13:30:00.000Z" });
    const lateVerified = await verifyRecordReleaseCandidate({ candidate: late.directory, appSnapshotCommit: SNAPSHOT, now: "2026-09-23T13:31:00.000Z", priorRuntime: f.runtimeRoot });
    expect(releaseRenewalHorizon({ verified: lateVerified, firstCycle: "2026-09-23", cycles: 1, observationDays: 0 })).toMatchObject({ coversFirstCycle: false, daysCoveredByThisRelease: 1 });
    expect(releaseRenewalHorizon({ verified: lateVerified, firstCycle: "2026-09-24", cycles: 1, observationDays: 0 })).toMatchObject({ coversFirstCycle: true });
    expect(() => releaseRenewalHorizon({ verified, firstCycle: "tomorrow" })).toThrow(/FIRST_CYCLE_DATE_REQUIRED/);
  });
});

describe("adopt: isolated destination, atomic, receipted, never the FULL custody", () => {
  it("installs a verified candidate as <root>/current, retains the prior current, and re-verifies the installed copy", async () => {
    const first = writeRelease({ releaseId: "adopt-first" }), second = writeRelease({ releaseId: "adopt-second", generatedAt: "2026-09-22T13:00:00.000Z" });
    const destination = path.join(tmp, "pilot", "record-release", "current");
    const custody = path.join(tmp, "full-custody", "record-release");
    const adopted = await adoptRecordReleaseCandidate({ candidate: first.directory, appSnapshotCommit: SNAPSHOT, destination, now: NOW, priorRuntime: f.runtimeRoot, fullCustody: custody });
    expect(adopted).toMatchObject({ type: "scoped-record-release-adoption-receipt", destination, retained: null, release: { releaseId: "adopt-first", appSnapshotCommit: SNAPSHOT, proofAuthentication: "EMPTY_CLOSURE_VERIFIED" } });
    expect(adopted.registration.command).toContain("--expected-app-commit");
    expect(fs.readdirSync(destination).sort()).toEqual(fs.readdirSync(first.directory).sort());
    for (const name of fs.readdirSync(destination)) expect(fs.statSync(path.join(destination, name)).mode & 0o777).toBe(0o400);
    expect(JSON.parse(fs.readFileSync(adopted.receiptFile, "utf8")).release.bundleCanonicalHash).toBe(first.release.manifest.bundleCanonicalHash);
    await expect(verifyRecordReleaseCandidate({ candidate: destination, appSnapshotCommit: SNAPSHOT, now: NOW, priorRuntime: f.runtimeRoot })).resolves.toMatchObject({ releaseId: "adopt-first" });
    const renewed = await adoptRecordReleaseCandidate({ candidate: second.directory, appSnapshotCommit: SNAPSHOT, destination, now: "2026-09-22T13:05:00.000Z", priorRuntime: f.runtimeRoot, fullCustody: custody });
    expect(renewed.retained).toMatch(/\.previous-[a-f0-9]{16}-\d{8}T\d{6}Z$/);
    expect(JSON.parse(fs.readFileSync(path.join(renewed.retained, "manifest.json"), "utf8")).releaseId).toBe("adopt-first");
    expect(JSON.parse(fs.readFileSync(path.join(destination, "manifest.json"), "utf8")).releaseId).toBe("adopt-second");
    expect(fs.readdirSync(path.dirname(destination)).filter((name) => name.startsWith(".stage-") || name.startsWith(".adopt-journal"))).toEqual([]);
    // A journal left by an adoption that died between its renames blocks the next one.
    fs.writeFileSync(path.join(path.dirname(destination), ".adopt-journal.json"), "{}\n", { mode: 0o600 });
    await expect(adoptRecordReleaseCandidate({ candidate: first.directory, appSnapshotCommit: SNAPSHOT, destination, now: "2026-09-22T13:10:00.000Z", priorRuntime: f.runtimeRoot, fullCustody: custody })).rejects.toMatchObject({ code: "ADOPTION_JOURNAL_PRESENT" });
    fs.unlinkSync(path.join(path.dirname(destination), ".adopt-journal.json"));
  });
  it("refuses, without a ledger, a release whose receipt bridge carries raw evidence — its proofs can only be authenticated by registration", async () => {
    const anchored = await completeDisposableNativeRelease(f, { now: NOW, snapshot: SNAPSHOT });
    expect(anchored.verified.receiptProof.rawEvidenceNumerator).toBeGreaterThan(0);
    await expect(verifyRecordReleaseCandidate({ candidate: anchored.directory, appSnapshotCommit: SNAPSHOT, now: NOW, priorRuntime: f.runtimeRoot })).rejects.toMatchObject({ code: "RECORD_RELEASE_INVALID" });
  });
  it("refuses the FULL runtime's custody, an unnamed destination, an overlapping candidate, and a candidate that does not verify — touching nothing", async () => {
    const { directory } = writeRelease();
    const custody = path.join(tmp, "custody-b", "record-release");
    const refused = async (options, code) => {
      await expect(adoptRecordReleaseCandidate({ candidate: directory, appSnapshotCommit: SNAPSHOT, now: NOW, priorRuntime: f.runtimeRoot, fullCustody: custody, ...options })).rejects.toMatchObject({ code });
    };
    await refused({ destination: path.join(custody, "current") }, "FULL_CUSTODY_IS_NOT_A_DESTINATION");
    await refused({ destination: path.join(tmp, "elsewhere", "latest") }, "ISOLATED_DESTINATION_REQUIRED");
    await refused({ destination: path.join(directory, "current") }, "CANDIDATE_OVERLAPS_DESTINATION");
    await refused({ destination: path.join(tmp, "wrong-snapshot", "current"), appSnapshotCommit: OTHER }, "RECORD_RELEASE_INVALID");
    expect(fs.existsSync(path.join(tmp, "wrong-snapshot", "current"))).toBe(false);
    expect(fs.existsSync(path.join(custody, "current"))).toBe(false);
  });
});

describe("command line", () => {
  it("prints the verification as JSON, and a coded refusal with exit 78", () => {
    const { directory } = writeRelease();
    const cli = (args) => spawnSync(process.execPath, [fileURLToPath(new URL("./freshness-record-release-candidate.mjs", import.meta.url)), ...args], { encoding: "utf8" });
    const ok = cli(["verify", "--candidate", directory, "--app-snapshot-commit", SNAPSHOT, "--now", NOW, "--prior-runtime", f.runtimeRoot]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(JSON.parse(ok.stdout)).toMatchObject({ ok: true, appSnapshotCommit: SNAPSHOT });
    const horizon = cli(["horizon", "--candidate", directory, "--app-snapshot-commit", SNAPSHOT, "--now", NOW, "--prior-runtime", f.runtimeRoot, "--first-cycle", "2026-09-23"]);
    expect(JSON.parse(horizon.stdout)).toMatchObject({ renewalsRequired: 5 });
    const stale = cli(["verify", "--candidate", directory, "--app-snapshot-commit", SNAPSHOT, "--now", "2026-10-30T00:00:00.000Z", "--prior-runtime", f.runtimeRoot]);
    expect(stale.status).toBe(78);
    expect(JSON.parse(stale.stdout)).toMatchObject({ ok: false, code: "RECORD_RELEASE_STALE" });
    expect(JSON.parse(cli(["promote", "--candidate", directory]).stdout)).toMatchObject({ ok: false, code: "COMMAND_REQUIRED" });
  });
});
