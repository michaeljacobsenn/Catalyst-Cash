// The successor builder's approved scope (the limited two-record pilot): built from the reviewed ten-record basis,
// Retained digest-bound historical preparation is asserted separately from current constructor drift refusal.
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { historicalSuccessorLedgerState } from "./test-helpers/historical-successor-state.mjs";
import { EXECUTABLE_INPUTS } from "./disposable-governed-tuple.mjs";

import { DEFAULT_CENSUS_PATH, EXACT_HARNESS_GENERATED_FILES, buildSuccessorPilotManifestBody, verifySuccessorSnapshotBoundary, withManifestDigest } from "./option-b-pilot-package-successor.mjs";
import { EXACT_GENERATED_INPUTS } from "./freshness-exact-tuple.mjs";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";

const fixtureContext = vi.hoisted(() => ({ ledgerPath: null }));
// Only the named owned431 TEST file changes this read-only constructor's state query.
// Every admission function and every other ledger retains the production resolver.
vi.mock("./acquisition-grant-ledger.mjs", async (original) => {
  const actual = await original();
  return { ...actual, acquisitionState(ledgerPath) {
    const state = actual.acquisitionState(ledgerPath);
    return ledgerPath === fixtureContext.ledgerPath ? historicalSuccessorLedgerState(ledgerPath, state) : state;
  } };
});
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HISTORICAL = "6607330903d6a13172f024b9c270246895705109";
const INPUT_PINS = {
  "public/data/catalog.json": "909f86ea519392f423adff9f5826c0ef00a6753aff1f8c863939e70ba7d026e5",
  "catalog/evidence/rewards-evidence-observations.json": "0d2f74651fe7fde260a9b40e7300284bc3ba2402f19e048a5f2e0d5394a2b909",
  "catalog/typed-record-adapter-pins.json": "e0a8070573b5fb9c8a33776bfbb0adeaaa7ebcacf857c06eddee7d9ae12f98e7",
  "catalog/maintenance-surface-registry.json": "708be88ad214c42bf0a0752991cd2854f67b0211b809e5c97efb740c786ee68e",
  "catalog/surface-contract.json": "9157af88a4b07368e34cd9763078fed32847087a5f0cca424bebb583559abc04",
};
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const mounted = fs.existsSync(DEFAULT_CENSUS_PATH) && fs.existsSync(APPROVED_ACQUISITION_LEDGER);
const manifestPath = new URL("../catalog/option-b-pilot-manifest-two-record.json", import.meta.url);
const manifestBytes = fs.readFileSync(manifestPath);
const historicalBody = JSON.parse(manifestBytes);
const code = async (promise) => { try { await promise; } catch (error) { return error.code; } return null; };

describe("the retained successor preparation and current constructor boundary", () => {
  const args = { applicationSnapshotCommit: "b".repeat(40), preparedAt: "2026-09-29T23:00:00.000Z",
    basis: { commit: "5c2ce5691c69789c8fe237c4a08ac2277b1b9106", sha256: "5d30e45cf448ab8bf514e9e5e603f79c0fb821b13ca86581effcd07fdbfda69a" },
    corrections: [], censusSha256: mounted ? sha256(fs.readFileSync(DEFAULT_CENSUS_PATH)) : "0".repeat(64),
    ledgerBaseline: { starts: 453, prefixSha256: "3600cc290dba6567dfcb4d2eec27c7c2366201f3279eed7dbaa5f849b7683134" } };

  // The pilot plan projection holds each selected record to its manifest by serialized bytes (key order included).
  it("retains each record's identity and pinned fields byte-identical to the historical ten-record manifest's", async () => {
    const body = historicalBody;
    const historical = JSON.parse(fs.readFileSync(new URL("../catalog/option-b-pilot-manifest.json", import.meta.url)));
    for (const record of body.selectedRecords) {
      const prior = historical.selectedRecords.find((row) => row.recordId === record.recordId);
      for (const field of ["cardName", "surfaceId", "recordId", "recordValueHash", "proofTargetHash", "adapterId", "adapterContractHash",
        "sourceAuthority", "freshnessSlaDays", "sourceUrl", "sourceHost", "allowedHosts", "claimSetHash", "rowFactHash",
        "sourcePolicyHash", "requiredAssertions"]) {
        expect(JSON.stringify(record[field]), `${record.recordId} ${field}`).toBe(JSON.stringify(prior[field]));
      }
    }
  });

  it("retains exactly the two-record scope from the basis, with its own counts and the full denominator", async () => {
    const body = historicalBody;
    expect(sha256(manifestBytes)).toBe("e66272fc4fa6371590c9558c5bfda853c6ae5c0d1f607199df2dbeb32f19b5c4");
    const { manifestDigest, ...unsigned } = body;
    expect(manifestDigest).toBe("e2979694d1a2e6f3909ce168adc0005f8a69c25d0984947cdc7fed85ed58e9d0");
    expect(withManifestDigest(unsigned).manifestDigest).toBe(manifestDigest);
    expect(body.operationallyReady).toBe(false);
    expect(body.selectedRecords.map((record) => record.recordId).sort()).toEqual([...A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.recordIds]);
    expect(body.sourceGroups.map((group) => [group.index, group.recordIds[0]])).toEqual(body.selectedRecords.map((record, index) => [index, record.recordId]));
    expect(body.policy).toMatchObject({ globalRecordDenominator: 339, selectedTargetCount: 2 });
    expect(body.accounting).toMatchObject({ baselineStarts: args.ledgerBaseline.starts, maximumPilotStarts: 10, cumulativeCeiling: 600, remainingAtBaseline: 147 });
    expect(body.preparationQualification.pilotScope).toBe("EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY");
    expect(body.evidenceAuthority).toBe("RETAINED_V5_BASIS");
  }, 240_000);

  it.skipIf(!mounted)("refuses current LLBean correction drift without rewriting retained preparation, catalog, census or ledger", async () => {
    const inputs = [manifestPath, new URL("../catalog/option-b-pilot-manifest.json", import.meta.url),
      new URL("../public/data/catalog.json", import.meta.url),
      new URL("../catalog/evidence/rewards-evidence-observations.json", import.meta.url),
      new URL("../catalog/prepared-corrections/llbean-restricted-currency.json", import.meta.url),
      DEFAULT_CENSUS_PATH, APPROVED_ACQUISITION_LEDGER];
    const before = inputs.map(file => sha256(fs.readFileSync(file)));
    expect(await code(buildSuccessorPilotManifestBody({ ...args, scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY" })))
      .toBe("SUCCESSOR_UNAPPLIED_CORRECTION_IN_CATALOG");
    expect(inputs.map(file => sha256(fs.readFileSync(file)))).toEqual(before);
  });

  it("refuses an unknown or missing scope", async () => {
    expect(await code(buildSuccessorPilotManifestBody({ ...args, scope: "EXACT_NINE_RECORD_CAPTURE" }))).toBe("SUCCESSOR_SCOPE_REQUIRED");
    expect(await code(buildSuccessorPilotManifestBody({ ...args }))).toBe("SUCCESSOR_SCOPE_REQUIRED");
  }, 240_000);
});

// Current constructor with complete genuine339 application/catalog inputs and an explicitly
// separate current committed scripts/shared closure. This is a disposable constructor control,
// never an operational manifest, frozen application qualification or current341 authority.
describe.skipIf(!mounted)("current successor construction over authenticated historical339 inputs", () => {
  let temporary, root, args, implementation;
  beforeAll(() => {
    temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "successor-offline-")));
    root = path.join(temporary, "historical339-current-constructor");
    execFileSync("git", ["clone", "--quiet", "--no-hardlinks", "--no-checkout", ROOT, root]);
    execFileSync("git", ["checkout", "--quiet", "--detach", HISTORICAL], { cwd: root });
    expect(execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim()).toBe(HISTORICAL);
    expect(execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" })).toBe("");
    implementation = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
    // The current constructor records its full current executable dependency closure. It is
    // copied explicitly from one commit, rather than omitted or fabricated in the old checkout.
    const scripts = execFileSync("git", ["archive", implementation, "scripts", "shared"], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
    execFileSync("tar", ["-xf", "-", "-C", root], { input: scripts });
    for (const source of new Set(Object.values(EXECUTABLE_INPUTS))) {
      expect(sha256(fs.readFileSync(path.join(root, source))), source)
        .toBe(sha256(execFileSync("git", ["show", implementation + ":" + source], { cwd: ROOT })));
    }
    for (const [file, digest] of Object.entries(INPUT_PINS)) expect(sha256(fs.readFileSync(path.join(root, file))), file).toBe(digest);
    const ledger = fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-431.jsonl"));
    fixtureContext.ledgerPath = path.join(temporary, "historical431.jsonl");
    fs.writeFileSync(fixtureContext.ledgerPath, ledger, { mode: 0o600 });
    args = { root, ledgerPath: fixtureContext.ledgerPath, applicationSnapshotCommit: HISTORICAL,
      preparedAt: "2026-09-29T23:00:00.000Z",
      basis: { commit: "5c2ce5691c69789c8fe237c4a08ac2277b1b9106", sha256: "5d30e45cf448ab8bf514e9e5e603f79c0fb821b13ca86581effcd07fdbfda69a" },
      corrections: [], censusSha256: sha256(fs.readFileSync(DEFAULT_CENSUS_PATH)),
      ledgerBaseline: { starts: 431, prefixSha256: sha256(ledger) } };
  }, 240_000);
  afterAll(() => {
    fixtureContext.ledgerPath = null;
    if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
  });

  it("constructs exactly two records with every historical identity and pin unchanged, and full339 accounting", async () => {
    const body = await buildSuccessorPilotManifestBody({ ...args, scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY" });
    const basis = JSON.parse(fs.readFileSync(path.join(root, "catalog/option-b-pilot-manifest.json")));
    expect(body.selectedRecords.map(row => row.recordId).sort()).toEqual([...A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.recordIds]);
    for (const record of body.selectedRecords) {
      const prior = basis.selectedRecords.find(row => row.recordId === record.recordId);
      for (const field of ["cardName", "surfaceId", "recordId", "recordValueHash", "proofTargetHash", "adapterId", "adapterContractHash",
        "sourceAuthority", "freshnessSlaDays", "sourceUrl", "sourceHost", "allowedHosts", "claimSetHash", "rowFactHash",
        "sourcePolicyHash", "requiredAssertions"]) expect(JSON.stringify(record[field]), record.recordId + " " + field).toBe(JSON.stringify(prior[field]));
    }
    expect(body.sourceGroups.map(group => [group.index, group.recordIds[0]])).toEqual(body.selectedRecords.map((record, index) => [index, record.recordId]));
    expect(body.policy).toMatchObject({ globalRecordDenominator: 339, selectedTargetCount: 2 });
    expect(body.accounting).toMatchObject({ baselineStarts: 431, cumulativeCeiling: 600, maximumPilotStarts: 10, remainingAfterMaximum: 159 });
    expect(body.preparationQualification.pilotScope).toBe("EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY");
    expect(body.evidenceAuthority).toBe("RETAINED_V5_BASIS");
    expect(body.operationallyReady).toBe(false);
    expect(body.applicationSnapshotCommit).toBe(HISTORICAL);
    for (const [file, digest] of Object.entries(INPUT_PINS)) expect(sha256(fs.readFileSync(path.join(root, file))), file).toBe(digest);
    expect(sha256(fs.readFileSync(fixtureContext.ledgerPath))).toBe(args.ledgerBaseline.prefixSha256);
  }, 240_000);

  it("keeps changed historical input bytes outside the constructor's accepted tuple", async () => {
    const file = path.join(root, "catalog/prepared-corrections/llbean-restricted-currency.json");
    const before = fs.readFileSync(file);
    const correction = JSON.parse(before);
    correction.status = "APPLIED";
    fs.writeFileSync(file, JSON.stringify(correction));
    try {
      expect(await code(buildSuccessorPilotManifestBody({ ...args, scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY" }))).not.toBeNull();
    } finally { fs.writeFileSync(file, before); }
  });
});

describe("historical successor state confinement", () => {
  it("uses600 only for the exact owned431 fixture and rejects altered bytes; the ordinary path remains300", async () => {
    const { acquisitionState } = await import("./acquisition-grant-ledger.mjs");
    const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "successor-offline-")));
    const ledgerPath = path.join(temporary, "historical431.jsonl");
    fs.writeFileSync(ledgerPath, fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-431.jsonl")), { mode: 0o600 });
    try {
      expect(acquisitionState(ledgerPath).ceilings.requestStarts).toBe(300);
      fixtureContext.ledgerPath = ledgerPath;
      expect(acquisitionState(ledgerPath)).toMatchObject({ starts: 431, remainingStarts: 169, ceilings: { requestStarts: 600 } });
      fs.appendFileSync(ledgerPath, "\n");
      expect(() => acquisitionState(ledgerPath)).toThrow("HISTORICAL_SUCCESSOR_FIXTURE_REFUSED");
    } finally {
      fixtureContext.ledgerPath = null;
      fs.rmSync(temporary, { recursive: true, force: true });
    }
  });
});

// The snapshot boundary in the exact qualification checkout: the harness writes exactly three selector/contract modules
// there. Only the generated selectors pass `exactHarnessGenerated`, and it admits only those names, only untracked.
describe("the successor snapshot boundary", () => {
  const git = (root, ...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const repository = () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "successor-boundary-")));
    git(root, "init", "-q"); git(root, "config", "user.email", "t@example.test"); git(root, "config", "user.name", "t");
    fs.mkdirSync(path.join(root, "scripts")); fs.writeFileSync(path.join(root, "scripts/app.mjs"), "export {};\n");
    git(root, "add", "-A"); git(root, "commit", "-q", "-m", "snapshot");
    return { root, snapshot: git(root, "rev-parse", "HEAD").trim(), done: () => fs.rmSync(root, { recursive: true, force: true }) };
  };
  const boundary = (root, snapshot, options = {}) => { try { verifySuccessorSnapshotBoundary(snapshot, { root, ...options }); return null; } catch (error) { return error.code; } };

  it("names the same generated set the exact tuple admits", () => {
    expect([...EXACT_HARNESS_GENERATED_FILES]).toEqual([...EXACT_GENERATED_INPUTS]);
  });

  it("admits the harness's untracked generated modules only for a generated selector, and nothing else", () => {
    const r = repository();
    try {
      expect(boundary(r.root, r.snapshot)).toBe(null);
      for (const name of EXACT_HARNESS_GENERATED_FILES) fs.writeFileSync(path.join(r.root, name), "export {};\n");
      expect(boundary(r.root, r.snapshot)).toBe("SUCCESSOR_SNAPSHOT_BOUNDARY");
      expect(boundary(r.root, r.snapshot, { exactHarnessGenerated: "yes" })).toBe("SUCCESSOR_SNAPSHOT_BOUNDARY");
      expect(boundary(r.root, r.snapshot, { exactHarnessGenerated: true })).toBe(null);
      fs.writeFileSync(path.join(r.root, "scripts/disposable-other.mjs"), "export {};\n");
      expect(boundary(r.root, r.snapshot, { exactHarnessGenerated: true })).toBe("SUCCESSOR_SNAPSHOT_BOUNDARY");
      fs.rmSync(path.join(r.root, "scripts/disposable-other.mjs"));
      // Committed after the snapshot, a generated name is an ordinary change outside the package.
      git(r.root, "add", EXACT_HARNESS_GENERATED_FILES[0]); git(r.root, "commit", "-q", "-m", "tracked");
      expect(boundary(r.root, r.snapshot, { exactHarnessGenerated: true })).toBe("SUCCESSOR_SNAPSHOT_BOUNDARY");
    } finally { r.done(); }
  });
});
