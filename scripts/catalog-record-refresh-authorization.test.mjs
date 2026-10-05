import { readV19_4CompleteSelector } from "./catalog-record-material-refresh-authorization.mjs";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractCatalogRecordSelectors } from "./catalog-record-census.mjs";
import { auditRecordMaintenanceReclassification } from "./catalog-record-maintenance-reclassification.mjs";
import { auditAdoptedRecordSupersessions } from "./catalog-record-supersession.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { ADOPTED_RECORD_ACTIVATIONS, ACTIVATION_POLICY, COMPLETE_PREDECESSOR_SELECTOR,
  V19_3_ID, V19_4_ID, auditAdoptedRecordActivations, readCompletePredecessorSelector,
} from "./catalog-record-refresh-authorization.mjs";
const root = path.resolve(import.meta.dirname, "..");
const readFile = relative => fs.readFileSync(path.join(root, relative));
const selected = await extractCatalogRecordSelectors({ root });
const adoptedSupersessions = ["catalog-record-supersession-v19.2", V19_3_ID];
function candidate(options = {}) {
  return auditAdoptedRecordActivations({ registry: structuredClone(selected.registry),
    selectorResults: structuredClone(selected.selectorResults), adoptedSupersessions,
    readFile, adopted: [V19_4_ID], ...options });
}
function tamperArtifact(change) {
  return relative => {
    const bytes = readFile(relative);
    if (relative !== ACTIVATION_POLICY.artifactPath) return bytes;
    const artifact = JSON.parse(bytes); change(artifact);
    const { artifactCanonicalHash: _ignored, ...base } = artifact;
    artifact.artifactCanonicalHash = sha256Canonical(base);
    return Buffer.from(JSON.stringify(artifact));
  };
}
describe("exact source-backed record refresh candidate", () => {
  it("credits only explicitly adopted activation identities", () => {
    expect(ADOPTED_RECORD_ACTIVATIONS).toEqual([V19_4_ID]);
    expect(candidate({ adopted: [] }).activatedRecordCount).toBe(0);
  });
  it("qualifies five preserved replacements and two exact previously excluded records", async () => {
    const source = readV19_4CompleteSelector(readFile);
    const result = await auditRecordMaintenanceReclassification({ root, registry: source.registry,
      selectorResults: {...selected.selectorResults,"public-welcome-bonuses-v1":source.selectorResult}, adoptedSupersessions, adoptedActivations: [V19_4_ID] });
    expect(result.errors).toEqual([]);
    expect(result.supersessions.replacementRecordCount).toBe(7); // two immutable historical pairs plus five new pairs
    expect(result.activations.activatedRecordCount).toBe(2);
    expect(result.targetExternalRecordCount).toBe(result.sourceExternalRecordCount - result.reclassifiedUnitCount
      + result.supersessions.replacementRecordCount + result.activations.activatedRecordCount);
  });
  it("refuses candidate membership when no matching successor is adopted", () => {
    const audit = auditAdoptedRecordSupersessions({ root, ...selected, adopted: ["catalog-record-supersession-v19.2"] });
    expect(audit.errors).toContain("catalog-record-supersession-v19.2:RECORD_SUPERSESSION_SUCCESSOR_IDENTITY_SET_MISMATCH");
    expect(audit.replacementRecordCount).toBe(0);
  });
  it("replays complete historical selector membership from an exact immutable source", () => {
    const source = readCompletePredecessorSelector(readFile);
    expect(source.selectorResult.records).toHaveLength(140);
    expect(source.rotatingSelectorResult.records).toHaveLength(15);
    expect(source.sourceCommit).toBe(COMPLETE_PREDECESSOR_SELECTOR.sourceCommit);
    expect(source.selectorResult.records.find(row => row.recordId === "bonus:wells-fargo-active-cash-200-500-90").tombstone).toBe(false);
  });
  it("refuses modified historical source bytes and gives no credit", () => {
    const changedRead = relative => relative === COMPLETE_PREDECESSOR_SELECTOR.path
      ? Buffer.concat([readFile(relative), Buffer.from(" ")]) : readFile(relative);
    expect(candidate({ readFile: changedRead }).errors).toContain("COMPLETE_PREDECESSOR_SELECTOR_HASH_MISMATCH");
    expect(candidate({ readFile: changedRead }).activatedRecordCount).toBe(0);
    expect(auditAdoptedRecordSupersessions({ root, ...selected, adopted: adoptedSupersessions, readFile: changedRead }).replacementRecordCount).toBe(0);
  });
  it.each(["other-activation", V19_3_ID])("refuses unknown adoption %s", id => {
    expect(candidate({ adopted: [id] }).errors).toContain("RECORD_ACTIVATION_ADOPTION_UNKNOWN");
    expect(candidate({ adopted: [id] }).activatedRecordCount).toBe(0);
  });
  it("refuses duplicate adoption and a disconnected predecessor", () => {
    expect(candidate({ adopted: [V19_4_ID, V19_4_ID] }).activatedRecordCount).toBe(0);
    expect(candidate({ adoptedSupersessions: ["catalog-record-supersession-v19.2"] }).errors).toContain("RECORD_ACTIVATION_PREDECESSOR_INVALID");
  });
  it.each([
    artifact => { artifact.activatedRecordIds.push("rotating:discover-it-cash-back:2026-Q4"); },
    artifact => { artifact.reconciliation.targetExternalRecordCount++; },
    artifact => { artifact.evidence.captureHash = "0".repeat(64); },
    artifact => { artifact.successorPins.expectedCount--; },
    artifact => { artifact.exclusions[0].recordIds.pop(); },
  ])("refuses an altered proposal even after recalculating its self hash", change => {
    const result = candidate({ readFile: tamperArtifact(change) });
    expect(result.errors).toContain("RECORD_ACTIVATION_EXACT_AUTHORIZATION_MISMATCH");
    expect(result.activatedRecordCount).toBe(0);
  });
  it("refuses changed current fact values and missing identities", () => {
    const changed = structuredClone(selected.selectorResults);
    const row = changed["rotating-categories-v1"].records.find(row => row.recordId === "rotating:chase-freedom:2026-Q4");
    row.value.categories = ["travel"];
    expect(candidate({ selectorResults: changed }).errors).toContain("RECORD_ACTIVATION_FACT_VALUE_MISMATCH");
    changed["rotating-categories-v1"].records.pop();
    expect(candidate({ selectorResults: changed }).errors).toContain("RECORD_ACTIVATION_EXACT_IDENTITY_SET_MISMATCH");
  });
  it("rejects an unauthorized mutation of a preexisting rotating fact", () => {
    const changed = structuredClone(selected.selectorResults);
    changed["rotating-categories-v1"].records.find(row => row.recordId.endsWith(":2026-Q3")).value.categories = ["travel"];
    const result = candidate({ selectorResults: changed });
    expect(result.errors).toContain("RECORD_ACTIVATION_PRESERVED_FACT_VALUE_MISMATCH");
    expect(result.activatedRecordCount).toBe(0);
  });
  it("refuses raw predecessor changes even with equal parsed JSON", () => {
    const changedRead = relative => relative === ACTIVATION_POLICY.predecessorArtifactPath
      ? Buffer.concat([readFile(relative), Buffer.from(" ")]) : readFile(relative);
    expect(candidate({ readFile: changedRead }).errors).toContain("RECORD_ACTIVATION_PREDECESSOR_INVALID");
  });
});
