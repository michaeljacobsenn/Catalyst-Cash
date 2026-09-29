// The successor builder's approved scope (the limited two-record pilot): built from the reviewed ten-record basis,
// with retained evidence at the known-good catalog (no corrections). Skips when the retained evidence is not mounted.
import crypto from "node:crypto";
import fs from "node:fs";
import { describe, expect, it } from "vitest";

import { DEFAULT_CENSUS_PATH, buildSuccessorPilotManifestBody } from "./option-b-pilot-package-successor.mjs";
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
