// The successor builder's approved scope (the limited two-record pilot): built from the reviewed ten-record basis,
// with retained evidence at the known-good catalog (no corrections). Skips when the retained evidence is not mounted.
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { DEFAULT_CENSUS_PATH, EXACT_HARNESS_GENERATED_FILES, buildSuccessorPilotManifestBody, verifySuccessorSnapshotBoundary } from "./option-b-pilot-package-successor.mjs";
import { EXACT_GENERATED_INPUTS } from "./freshness-exact-tuple.mjs";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const mounted = fs.existsSync(DEFAULT_CENSUS_PATH) && fs.existsSync(APPROVED_ACQUISITION_LEDGER);
const code = async (promise) => { try { await promise; } catch (error) { return error.code; } return null; };

describe.skipIf(!mounted)("the successor builder's approved scope", () => {
  const ledger = mounted ? fs.readFileSync(APPROVED_ACQUISITION_LEDGER) : Buffer.alloc(0);
  const args = { applicationSnapshotCommit: "b".repeat(40), preparedAt: "2026-09-29T23:00:00.000Z",
    basis: { commit: "5c2ce5691c69789c8fe237c4a08ac2277b1b9106", sha256: "5d30e45cf448ab8bf514e9e5e603f79c0fb821b13ca86581effcd07fdbfda69a" },
    corrections: [], censusSha256: mounted ? sha256(fs.readFileSync(DEFAULT_CENSUS_PATH)) : "0".repeat(64),
    ledgerBaseline: { starts: ledger.toString().split("\n").length - 1, prefixSha256: sha256(ledger) } };

  // The pilot plan projection holds each selected record to its manifest by serialized bytes (key order included).
  it("emits each record's identity and pinned fields byte-identical to the historical ten-record manifest's", async () => {
    const body = await buildSuccessorPilotManifestBody({ ...args, scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY" });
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

  it("builds exactly the two-record scope from the basis, with its own counts and the full denominator", async () => {
    const body = await buildSuccessorPilotManifestBody({ ...args, scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY" });
    expect(body.selectedRecords.map((record) => record.recordId).sort()).toEqual([...A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.recordIds]);
    expect(body.sourceGroups.map((group) => [group.index, group.recordIds[0]])).toEqual(body.selectedRecords.map((record, index) => [index, record.recordId]));
    expect(body.policy).toMatchObject({ globalRecordDenominator: 339, selectedTargetCount: 2 });
    expect(body.accounting).toMatchObject({ baselineStarts: args.ledgerBaseline.starts, maximumPilotStarts: 10 });
    expect(body.preparationQualification.pilotScope).toBe("EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY");
    expect(body.evidenceAuthority).toBe("RETAINED_V5_BASIS");
  }, 240_000);

  it("refuses an unknown or missing scope", async () => {
    expect(await code(buildSuccessorPilotManifestBody({ ...args, scope: "EXACT_NINE_RECORD_CAPTURE" }))).toBe("SUCCESSOR_SCOPE_REQUIRED");
    expect(await code(buildSuccessorPilotManifestBody({ ...args }))).toBe("SUCCESSOR_SCOPE_REQUIRED");
  }, 240_000);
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
