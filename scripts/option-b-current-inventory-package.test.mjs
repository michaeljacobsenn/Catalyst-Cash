// Local TEST qualification uses owned clean commits. Retained evidence stays authentic non-TEST preparation.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { acquisitionState } from "./acquisition-grant-ledger.mjs";
import { A6_FRESHNESS_CAPACITY } from "../shared/a6FreshnessCapacity.js";
import { pilotCohortFromManifest, projectPilotRecordWatchPlan } from "./freshness-pilot-plan-projection.mjs";
import { CURRENT341_BASIS, CURRENT341_LEDGER, CURRENT_INVENTORY_BUILDER_ID,
  bindCurrentInventoryRecords, buildCurrentInventoryManifestBody, currentInventoryManifestBytes,
  readCurrent341Basis, runCurrentInventoryPackage, validateCurrentInventoryManifestBytes,
  verifyCurrent341LedgerBytes, verifyCurrentInventorySnapshot } from "./option-b-current-inventory-package.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILES = ["scripts/option-b-current-inventory-package.mjs", "scripts/option-b-current-inventory-package.test.mjs"];
const PREPARED_AT = "2026-10-11T00:00:00.000Z";
const git = (root, ...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const clone = value => structuredClone(value);
const mounted = fs.existsSync(CURRENT341_LEDGER.path)
  && fs.existsSync(path.join(path.dirname(CURRENT341_LEDGER.path), "release-evidence-package/capture-10.json"));
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "public/data/catalog.json")));
const basis = readCurrent341Basis();
let plan;
beforeAll(async () => { plan = await buildCatalogRecordWatchPlan({ root: ROOT, generatedAt: PREPARED_AT }); }, 30_000);
const bind = (overrides = {}) => bindCurrentInventoryRecords({ catalog, appPlan: plan, basis,
  adapterContractHash: plan.typedAdapterContractHash, ...overrides });

describe("CURRENT341 fixed basis and actual inventory bindings", () => {
  it("derives341 from the actual catalog and current watch plan, changing precisely two policy hashes", () => {
    const bound = bind();
    expect(bound.inventory).toEqual({
      contractId: "rewards-inventory-chase-q4-2026-341-v1", recordDenominator: 341,
      identitySetHash: "cf0bf341fe634e67401a7889a0cda90bc9ca16dddd20c4c4e109f21b25e9cb25",
    });
    expect(bound.selectedRecords).toHaveLength(2);
    for (const [index, row] of bound.selectedRecords.entries()) {
      const before = basis.selectedRecords[index];
      const changed = Object.keys(row).filter(field => JSON.stringify(row[field]) !== JSON.stringify(before[field]));
      expect(changed.sort()).toEqual(["adapterContractHash", "proofTargetHash"]);
      expect(row.currentSemanticEvidence.test).toBe(false);
      expect(row.retainedPreparation.operationalAuthorization).toBe(false);
      expect(row.retainedPreparation.currentOperationalProof).toBe(false);
      expect(row.retainedPreparation.observedAt).toBe(before.retainedPreparation.observedAt);
    }
  });
  it("refuses a forged basis even when its digest is recomputed", () => {
    const forged = clone(basis);
    forged.selectedRecords[0].currentSemanticEvidence.test = true;
    const { manifestDigest: _old, ...body } = forged;
    forged.manifestDigest = sha256Canonical(body);
    expect(() => bind({ basis: forged })).toThrow("CURRENT341_BASIS_BYTES_CHANGED");
  });
  it.each([
    ["legacy339", value => {
      delete value.REWARDS_CATALOG["Chase Freedom"].rotatingCalendar["2026-Q4"];
      delete value.REWARDS_CATALOG["Chase Freedom Flex"].rotatingCalendar["2026-Q4"];
    }],
    ["same-count substitute", value => {
      value.REWARDS_CATALOG["Unapproved substitute"] = value.REWARDS_CATALOG["PayPal Cashback Mastercard"];
      delete value.REWARDS_CATALOG["PayPal Cashback Mastercard"];
    }],
    ["third addition", value => { value.REWARDS_CATALOG["Unapproved addition"] = clone(value.REWARDS_CATALOG["PayPal Cashback Mastercard"]); }],
    ["Freedom Q4 mutation", value => { value.REWARDS_CATALOG["Chase Freedom"].rotatingCalendar["2026-Q4"].categories = ["gas"]; }],
    ["Flex Q4 mutation", value => { value.REWARDS_CATALOG["Chase Freedom Flex"].rotatingCalendar["2026-Q4"].verifiedAt = "2026-10-10"; }],
  ])("refuses %s instead of authorizing a count-only inventory", (_label, mutate) => {
    const changed = clone(catalog); mutate(changed);
    expect(() => bind({ catalog: changed })).toThrow();
  });
  it("refuses a mismatched typed-adapter authority", () => {
    expect(() => bind({ adapterContractHash: "0".repeat(64) })).toThrow("CURRENT341_ADAPTER_AUTHORITY_CHANGED");
  });
});

describe("CURRENT341 CLI external output boundary", () => {
  let temporary;
  const prepare = destination => runCurrentInventoryPackage(["--prepare", "--manifest=" + destination,
    "--application-snapshot=invalid", "--prepared-at=" + PREPARED_AT]);
  beforeAll(() => { temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "TEST-current341-output-"))); });
  afterAll(() => { if (temporary) fs.rmSync(temporary, { recursive: true, force: true }); });
  it.each([
    ["checkout root", () => ROOT],
    ["lexical checkout child", () => path.join(ROOT, "catalog/TEST-forbidden-output.json")],
    ["dot-segment checkout traversal", () => "/tmp/.." + ROOT + "/catalog/TEST-forbidden-output.json"],
    ["relative output", () => "TEST-forbidden-output.json"],
    ["missing parent", () => path.join(temporary, "missing/manifest.json")],
  ])("refuses %s before snapshot validation or artifact creation", async (_label, destination) => {
    await expect(prepare(destination())).rejects.toThrow("CURRENT341_EXTERNAL_MANIFEST_REQUIRED");
    expect(fs.existsSync(path.join(ROOT, "catalog/TEST-forbidden-output.json"))).toBe(false);
  });
  it.each([
    ["checkout alias", () => ROOT],
    ["external parent alias", () => temporary],
  ])("refuses %s through a symlink ancestor", async (label, target) => {
    const alias = path.join(temporary, label.replaceAll(" ", "-"));
    fs.symlinkSync(target(), alias, "dir");
    await expect(prepare(path.join(alias, "manifest.json"))).rejects.toThrow("CURRENT341_EXTERNAL_MANIFEST_REQUIRED");
    expect(fs.existsSync(path.join(target(), "manifest.json"))).toBe(false);
  });
  it.each([
    ["existing checkout file", () => path.join(ROOT, "catalog/maintenance-surface-registry.json")],
    ["dangling checkout file", () => path.join(ROOT, "catalog/TEST-forbidden-output.json")],
  ])("refuses a destination symlink to %s for prepare and check", async (label, target) => {
    const destination = path.join(temporary, label.replaceAll(" ", "-") + ".json");
    fs.symlinkSync(target(), destination);
    await expect(prepare(destination)).rejects.toThrow("CURRENT341_EXTERNAL_MANIFEST_REQUIRED");
    await expect(runCurrentInventoryPackage(["--check", "--manifest=" + destination]))
      .rejects.toThrow("CURRENT341_EXTERNAL_MANIFEST_REQUIRED");
  });
  it("accepts a canonical external parent and proceeds to snapshot validation", async () => {
    const destination = path.join(temporary, "new-manifest.json");
    await expect(prepare(destination)).rejects.toThrow("CURRENT341_SNAPSHOT_REQUIRED");
    expect(fs.existsSync(destination)).toBe(false);
  });
  it("accepts an existing regular external file for check", async () => {
    const destination = path.join(temporary, "invalid-manifest.json");
    fs.writeFileSync(destination, "{}\n");
    await expect(runCurrentInventoryPackage(["--check", "--manifest=" + destination]))
      .rejects.toThrow("CURRENT341_MANIFEST_DIGEST_MISMATCH");
    expect(fs.readFileSync(destination, "utf8")).toBe("{}\n");
  });
});

describe.skipIf(!mounted)("actual884 ledger continuity grants zero operational starts", () => {
  it("binds exact complete884 bytes and immutable870 prefix, and preserves the expired103 reservation", () => {
    const bytes = fs.readFileSync(CURRENT341_LEDGER.path);
    const result = verifyCurrent341LedgerBytes(bytes, acquisitionState(CURRENT341_LEDGER.path));
    expect(sha256Bytes(bytes)).toBe(CURRENT341_LEDGER.sha256);
    expect(result).toMatchObject({ baselineStarts: 884, baselineLedgerBytes: 141259,
      currentResolverCeiling: 600, currentRemainingStarts: 0, grantedStarts: 0,
      cumulativeCeiling: 1250, remainingAtBaseline: 366, remainingAfterMaximum: 356,
      nominalPilotStarts: 2, maximumPilotStarts: 10, discoveryStarts: 0, capacityStatus: "EXPIRED" });
    expect(result.capacityBinding).toEqual(A6_FRESHNESS_CAPACITY);
    expect(result.capacityBinding.reservationStarts).toBe(103);
    expect(result.immutablePrefix.sha256).toBe("60e0139a262ae2c754ff3bad8a39ba739ecafeca98ad487aa17e6a3eb030401b");
    expect(Date.now()).toBeGreaterThan(Date.parse(result.capacityBinding.expiresAt));
  });
  it.each([
    ["torn ledger", bytes => bytes.subarray(0, bytes.length - 1)],
    ["prefix rewrite", bytes => { const changed = Buffer.from(bytes); changed[20] ^= 1; return changed; }],
    ["extra blank line", bytes => Buffer.concat([bytes, Buffer.from("\n")])],
    ["added start", bytes => Buffer.concat([bytes, bytes.subarray(0, bytes.indexOf(10) + 1)])],
  ])("refuses %s without modifying the actual ledger", (_label, mutate) => {
    const bytes = fs.readFileSync(CURRENT341_LEDGER.path);
    expect(() => verifyCurrent341LedgerBytes(mutate(bytes), acquisitionState(CURRENT341_LEDGER.path))).toThrow();
    expect(sha256Bytes(fs.readFileSync(CURRENT341_LEDGER.path))).toBe(CURRENT341_LEDGER.sha256);
  });
  it.each([
    ["starts", state => { state.starts = 883; }],
    ["ceiling substitution", state => { state.ceilings.requestStarts = 1250; state.remainingStarts = 366; }],
    ["malformed accounting", state => { state.accountingKnown = false; }],
    ["path substitution", state => { state.ledgerPath = "/tmp/TEST-unapproved-ledger"; }],
  ])("refuses current usage mismatch: %s", (_label, mutate) => {
    const state = clone(acquisitionState(CURRENT341_LEDGER.path)); mutate(state);
    expect(() => verifyCurrent341LedgerBytes(fs.readFileSync(CURRENT341_LEDGER.path), state))
      .toThrow("CURRENT341_LEDGER_USAGE_MISMATCH");
  });
});

describe.skipIf(!mounted)("clean committed local TEST fixture qualifies authentic inactive preparation", () => {
  let temporary, root, snapshot, body, bytes, ledgerBefore;
  const args = () => ({ root, applicationSnapshotCommit: snapshot, preparedAt: PREPARED_AT });
  beforeAll(async () => {
    ledgerBefore = sha256Bytes(fs.readFileSync(CURRENT341_LEDGER.path));
    temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "TEST-current341-")));
    root = path.join(temporary, "clean-committed-fixture");
    git(ROOT, "clone", "--quiet", "--no-hardlinks", "--no-checkout", ROOT, root);
    git(root, "checkout", "--quiet", "--detach", git(ROOT, "rev-parse", "HEAD").trim());
    for (const name of FILES) fs.copyFileSync(path.join(ROOT, name), path.join(root, name));
    git(root, "add", "--", ...FILES);
    if (git(root, "diff", "--cached", "--name-only").trim()) {
      git(root, "-c", "user.name=Local TEST qualification", "-c", "user.email=local-test@example.invalid",
        "commit", "--quiet", "-m", "Local TEST fixture: exact CURRENT341 builder source");
    }
    snapshot = git(root, "rev-parse", "HEAD").trim();
    expect(git(root, "status", "--porcelain", "--untracked-files=all")).toBe("");
    body = await buildCurrentInventoryManifestBody(args());
    bytes = currentInventoryManifestBytes(body);
  }, 60_000);
  afterAll(() => {
    if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
    if (ledgerBefore) expect(sha256Bytes(fs.readFileSync(CURRENT341_LEDGER.path))).toBe(ledgerBefore);
  });
  it("rebuilds every byte with341 unavailable, historical evidence, all role debt, and zero operational allowance", async () => {
    expect(body.schemaVersion).toBe(2);
    expect(body.recordInventory).toEqual({
      contractId: "rewards-inventory-chase-q4-2026-341-v1", recordDenominator: 341,
      identitySetHash: "cf0bf341fe634e67401a7889a0cda90bc9ca16dddd20c4c4e109f21b25e9cb25",
    });
    expect(body).not.toHaveProperty("inventory");
    expect(body.applicationSnapshot.qualification).toBe("CLEAN_COMMITTED_SOURCE");
    expect(body.preparationQualification.builder).toBe(CURRENT_INVENTORY_BUILDER_ID);
    expect(body.policy).toMatchObject({ globalRecordDenominator: 341, selectedTargetCount: 2,
      currentEligibleRecordCount: 0, currentUnavailableRecordCount: 341, rotatingDemonstration: "WITHHELD",
      aggregateComparisons: "CLOSED_UNLESS_THE_DECLARED_COMPARISON_UNIVERSE_IS_COMPLETE" });
    expect(body.operationallyReady).toBe(false);
    expect(body.authorityStatus).toBe("INACTIVE_NO_EXECUTION_AUTHORITY");
    expect(body.authority).toEqual(basis.authority);
    expect(body.admissionGate).toEqual(basis.admissionGate);
    expect(body.preparationQualification.freshRecordBoundProofRequired).toBe(true);
    expect(body.sourceGroups.reduce((sum, group) => sum + group.maximumStarts, 0)).toBe(body.accounting.maximumPilotStarts);
    const rebuilt = currentInventoryManifestBytes(await buildCurrentInventoryManifestBody(args()));
    expect(rebuilt.equals(bytes)).toBe(true);
    expect(await validateCurrentInventoryManifestBytes(bytes, { root })).toMatchObject({
      operationallyReady: false, authorizedStarts: 0, inventory: { recordDenominator: 341 } });
  }, 30_000);
  it("projects the real341 watch plan while preserving fresh receipt debt", () => {
    const projected = projectPilotRecordWatchPlan({ appPlan: plan, cohort: pilotCohortFromManifest(body),
      hashJson: sha256Canonical, generatedAt: PREPARED_AT });
    expect(projected.plan.recordCount).toBe(341);
    expect(projected.plan.records.every(row => row.automaticMonetaryGuidanceEligible === false)).toBe(true);
    for (const row of body.selectedRecords) {
      expect(projected.plan.records.find(candidate => candidate.recordId === row.recordId).evidenceDebtReasonCodes).toContain("RECEIPT_MISSING");
    }
  });
  it.each([
    ["extra field", value => { value.unreviewedAuthority = true; }],
    ["339 substitution", value => { value.policy.globalRecordDenominator = 339; value.recordInventory.recordDenominator = 339; }],
    ["legacy inventory alias", value => { value.inventory = value.recordInventory; delete value.recordInventory; }],
    ["record value substitution", value => { value.selectedRecords[0].recordValueHash = "0".repeat(64); }],
    ["assertion role substitution", value => { value.selectedRecords[0].requiredAssertions[0].role = "MONETARY_FACT"; }],
    ["role authority substitution", value => { value.authority.reviewer.roleId = value.authority.judge.roleId; }],
    ["basis substitution", value => { value.preparationQualification.basisCommit = "0".repeat(40); }],
    ["fresh evidence invention", value => { value.selectedRecords[0].retainedPreparation.currentOperationalProof = true; }],
    ["TEST declassification", value => { value.selectedRecords[0].currentSemanticEvidence.test = true; }],
    ["renewed reservation", value => { value.accounting.capacityBinding.expiresAt = "2027-01-01T00:00:00.000Z"; }],
    ["current usage substitution", value => { value.accounting.baselineStarts = 883; }],
    ["operational start invention", value => { value.accounting.grantedStarts = 10; value.operationallyReady = true; }],
  ])("independently refuses rehashed manifest: %s", async (_label, mutate) => {
    const changed = clone(body); mutate(changed);
    await expect(validateCurrentInventoryManifestBytes(currentInventoryManifestBytes(changed), { root }))
      .rejects.toThrow("CURRENT341_MANIFEST_REBUILD_MISMATCH");
  }, 30_000);
  it("refuses noncanonical bytes even when their JSON and digest agree", async () => {
    await expect(validateCurrentInventoryManifestBytes(Buffer.from(JSON.stringify(JSON.parse(bytes))), { root }))
      .rejects.toThrow("CURRENT341_MANIFEST_REBUILD_MISMATCH");
  }, 30_000);
  it("refuses uncommitted source and snapshot substitution", () => {
    const file = path.join(root, "TEST-untracked.json");
    fs.writeFileSync(file, "{}\n");
    try { expect(() => verifyCurrentInventorySnapshot(root, snapshot)).toThrow("CURRENT341_SOURCE_NOT_CLEAN"); }
    finally { fs.unlinkSync(file); }
    expect(() => verifyCurrentInventorySnapshot(root, CURRENT341_BASIS.commit)).toThrow("CURRENT341_SNAPSHOT_REQUIRED");
  });
  it("refuses caller basis, ledger, role or clock authority overrides", async () => {
    for (const overrides of [{ basis }, { ledgerPath: CURRENT341_LEDGER.path }, { testAuthority: true },
      { authority: basis.authority }, { now: PREPARED_AT }]) {
      await expect(buildCurrentInventoryManifestBody({ ...args(), ...overrides })).rejects.toThrow("CURRENT341_OPTIONS_INVALID");
    }
  });
  it.each([
    ["selected value", value => { value.REWARDS_CATALOG["PayPal Cashback Mastercard"]["catch-all"] = 2; }],
    ["selected URL", value => { value.REWARDS_CATALOG["PayPal Cashback Mastercard"].source = "https://www.paypal.com/unapproved"; }],
    ["unselected value", value => { value.REWARDS_CATALOG["Chase Freedom"]["catch-all"] = 2; }],
  ])("refuses a committed current catalog change: %s", async (_label, mutate) => {
    const file = path.join(root, "public/data/catalog.json");
    const changed = clone(catalog); mutate(changed);
    fs.writeFileSync(file, JSON.stringify(changed, null, 2) + "\n");
    git(root, "add", "public/data/catalog.json");
    git(root, "-c", "user.name=Local TEST qualification", "-c", "user.email=local-test@example.invalid",
      "commit", "--quiet", "-m", "Local TEST fixture: rejected catalog mutation");
    try {
      await expect(buildCurrentInventoryManifestBody({ ...args(), applicationSnapshotCommit: git(root, "rev-parse", "HEAD").trim() })).rejects.toThrow();
    } finally { git(root, "checkout", "--quiet", "--detach", snapshot); }
  }, 30_000);
  it("refuses unsafe CLI output and argument substitutions before creating an artifact", async () => {
    await expect(runCurrentInventoryPackage(["--prepare", "--manifest=" + path.join(ROOT, "catalog/forbidden.json")]))
      .rejects.toThrow("CURRENT341_EXTERNAL_MANIFEST_REQUIRED");
    await expect(runCurrentInventoryPackage(["--check", "--manifest=/tmp/unused", "--basis-commit=" + CURRENT341_BASIS.commit]))
      .rejects.toThrow("CURRENT341_USAGE");
  });
});
