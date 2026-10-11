// Protected selection's scope and successor-manifest rules (PR3 TEST-acceptance defect), on the manifests' own fields.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { requireReconciledOperationalPreparation } from "./option-b-protected-selection.mjs";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const historical = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/option-b-pilot-manifest.json"), "utf8"));
const TWO = A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.recordIds;
const successor = (overrides = {}, recordOverrides = {}) => ({
  ...historical,
  evidenceAuthority: "RETAINED_V5_BASIS", deliveryTarget: "LOCAL_SUPERVISED_PILOT_ADMISSION",
  preparationQualification: { ...historical.preparationQualification, builder: "option-b-pilot-manifest-successor/v1",
    pilotScope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", currentSemanticClaimBindingDrift: [] },
  selectedRecords: historical.selectedRecords.filter((record) => TWO.includes(record.recordId))
    .map((record) => ({ ...record, currentSemanticEvidence: { provenance: "RETAINED_V5_BASIS", test: false }, ...recordOverrides })),
  ...overrides,
});
const code = (manifest) => { try { requireReconciledOperationalPreparation(manifest); return null; } catch (error) { return String(error.message); } };

describe("protected selection's operational preparation rule", () => {
  it("keeps the historical ten-record manifest as it was", () => {
    expect(code(historical)).toBeNull();
  });
  it("admits a successor manifest only with operational evidence, the pilot delivery target and its exact scope", () => {
    expect(code(successor())).toBeNull();
  });
  it("refuses TEST evidence, a TEST delivery target and a TEST record, whatever the other fields say", () => {
    expect(code(successor({ evidenceAuthority: "TEST_ONLY_NOT_FOR_PREPARATION" }))).toMatch(/SUCCESSOR_PREPARATION_NOT_OPERATIONAL/);
    expect(code(successor({ deliveryTarget: "OFFLINE_TEST_QUALIFICATION_ONLY" }))).toMatch(/SUCCESSOR_PREPARATION_NOT_OPERATIONAL/);
    expect(code(successor({}, { currentSemanticEvidence: { provenance: "TEST_ACCOUNTED_V6", test: true } }))).toMatch(/SUCCESSOR_PREPARATION_NOT_OPERATIONAL/);
    expect(code(successor({ evidenceAuthority: "SOMETHING_ELSE" }))).toMatch(/SUCCESSOR_PREPARATION_NOT_OPERATIONAL/);
  });
  it("refuses a successor whose records are not exactly its named scope, and an unknown builder", () => {
    const withExtra = successor(); withExtra.selectedRecords = [...withExtra.selectedRecords, { ...historical.selectedRecords[0], currentSemanticEvidence: { test: false } }];
    expect(code(withExtra)).toMatch(/SUCCESSOR_PREPARATION_NOT_OPERATIONAL/);
    expect(code(successor({ preparationQualification: { ...successor().preparationQualification, pilotScope: "EXACT_TEN_RECORD_CAPTURE" } }))).toMatch(/SUCCESSOR_PREPARATION_NOT_OPERATIONAL/);
    expect(code(successor({ preparationQualification: { ...successor().preparationQualification, builder: "other/v1" } }))).toMatch(/SUCCESSOR_PREPARATION_NOT_OPERATIONAL/);
  });
  it("keeps known v2 current341 PREPARATION inactive despite forged operational labels", () => {
    const current = successor({ schemaVersion: 2,
      preparationQualification: { ...successor().preparationQualification, builder: "option-b-current-inventory-package/v2" },
      deliveryTarget: "LOCAL_SUPERVISED_PILOT_PREPARATION", authorityStatus: "INACTIVE_NO_EXECUTION_AUTHORITY",
      operationallyReady: false, accounting: { ...historical.accounting, grantedStarts: 0 } });
    expect(code(current)).toMatch(/SUCCESSOR_PREPARATION_NOT_OPERATIONAL/);
    expect(code({ ...current, deliveryTarget: "LOCAL_SUPERVISED_PILOT_ADMISSION",
      authorityStatus: "ACTIVE", operationallyReady: true })).toMatch(/SUCCESSOR_PREPARATION_NOT_OPERATIONAL/);
  });
  it("refuses a historical-shaped manifest that carries successor fields or another roster", () => {
    expect(code({ ...historical, evidenceAuthority: "RETAINED_V5_BASIS" })).toMatch(/UNRESOLVED_SEMANTIC_CLAIM_BINDING/);
    expect(code({ ...historical, selectedRecords: historical.selectedRecords.slice(0, 2) })).toMatch(/UNRESOLVED_SEMANTIC_CLAIM_BINDING/);
  });
});
