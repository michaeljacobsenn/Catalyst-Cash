import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { auditRecordMaintenanceReclassification } from "./catalog-record-maintenance-reclassification.mjs";
import { readCompletePredecessorSelector } from "./catalog-record-refresh-authorization.mjs";
import { extractCatalogRecordSelectors } from "./catalog-record-census.mjs";
import {
  ADOPTED_RECORD_SUPERSESSIONS,
  RECORD_SUPERSESSION_CHAIN,
  adoptedExternalRecordCount,
  adoptedSupersessionTotals,
  auditAdoptedRecordSupersessions,
  hashRecordIds,
  recordSupersessionArtifactHash,
  validateRecordSupersessionArtifact,
} from "./catalog-record-supersession.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const V19_2 = "catalog-record-supersession-v19.2";
const V19_2_POLICY = RECORD_SUPERSESSION_CHAIN[V19_2];
const V19_1_RAW = fs.readFileSync(path.join(ROOT, V19_2_POLICY.predecessorArtifactPath));
const V19_1 = JSON.parse(V19_1_RAW.toString("utf8"));
const V19_2_ARTIFACT = JSON.parse(fs.readFileSync(path.join(ROOT, V19_2_POLICY.artifactPath), "utf8"));
const HISTORICAL = readCompletePredecessorSelector(relative => fs.readFileSync(path.join(ROOT, relative)));
const REGISTRY = HISTORICAL.registry;

let cachedSelectors;
async function selectors() {
  cachedSelectors ||= {
    ...(await extractCatalogRecordSelectors({ root: ROOT })).selectorResults,
    "public-welcome-bonuses-v1": HISTORICAL.selectorResult,
    "rotating-categories-v1": HISTORICAL.rotatingSelectorResult,
  };
  return cachedSelectors;
}

function withHash(artifact) {
  return { ...artifact, artifactCanonicalHash: recordSupersessionArtifactHash(artifact) };
}

async function validateReal(mutate = (artifact) => artifact, selectorMutate = (result) => result) {
  const selectorResults = await selectors();
  const artifact = mutate(structuredClone(V19_2_ARTIFACT));
  return validateRecordSupersessionArtifact({
    artifact,
    supersessionId: V19_2,
    policy: V19_2_POLICY,
    predecessorArtifact: V19_1,
    predecessorRawBytes: V19_1_RAW,
    registry: REGISTRY,
    selectorResult: selectorMutate(structuredClone(selectorResults[V19_2_ARTIFACT.selector.selectorId])),
  });
}

describe("record supersession chain and immutable historical replay", () => {
  it("credits the denominator only with adopted supersessions, and exactly by their replacement identities", async () => {
    // Before adoption the chain is empty and contributes nothing; after adoption
    // the credit equals the artifact's replacement identities. Both states must
    // read consistently, so the test derives its expectation from the chain.
    const expectedPairs = ADOPTED_RECORD_SUPERSESSIONS.flatMap(id =>
      JSON.parse(fs.readFileSync(path.join(ROOT, RECORD_SUPERSESSION_CHAIN[id].artifactPath))).supersessions);
    const totals = adoptedSupersessionTotals({ root: ROOT });
    expect(totals).toEqual({ retiredRecordCount: expectedPairs.length, replacementRecordCount: expectedPairs.length });
    expect(adoptedExternalRecordCount({ root: ROOT, base: 2024, activations: [] }))
      .toBe(2024 + totals.replacementRecordCount);
    const current = await extractCatalogRecordSelectors({ root: ROOT });
    const audit = auditAdoptedRecordSupersessions({ root: ROOT, ...current });
    expect(audit.errors).toEqual([]);
    expect(audit.replacementRecordCount).toBe(totals.replacementRecordCount);
    expect(audit.adopted).toEqual([...ADOPTED_RECORD_SUPERSESSIONS]);
  });

  it("derives 2024 -> 2026 from exact identities: predecessor set, retired tombstones and replacements", async () => {
    const result = await validateReal();
    expect(result).toEqual({ errors: [], replacementRecordCount: 2 });
    expect(V19_2_ARTIFACT.reconciliation).toEqual({
      sourceExternalRecordCount: 2024,
      unchangedRecordCount: 2022,
      retiredRecordCount: 2,
      replacementRecordCount: 2,
      targetExternalRecordCount: 2026,
      removedRecordCount: 0,
    });
    expect(V19_2_ARTIFACT.predecessorAttestation).toMatchObject({
      artifactPath: "catalog/record-maintenance-reclassification-v19.1.json",
      rawSha256: V19_2_POLICY.predecessorRawSha256,
      canonicalHash: V19_1.mappingCanonicalHash,
      targetExternalRecordCount: V19_1.reconciliation.targetExternalRecordCount,
    });
    expect(V19_2_ARTIFACT.supersessions.map((entry) => [entry.retiredRecordId, entry.replacementRecordId])).toEqual([
      ["bonus:chase-sapphire-preferred-100000-5000-90", "bonus:chase-sapphire-preferred-75000-5000-90"],
      ["bonus:chase-world-of-hyatt-business-60000-5000-90", "bonus:chase-world-of-hyatt-business-70000-7000-90"],
    ]);
    const { predecessorPins, successorPins } = V19_2_ARTIFACT.selector;
    expect(successorPins.expectedCount).toBe(predecessorPins.expectedCount + 2);
    expect(successorPins.tombstoneRecordIds).toEqual([...predecessorPins.tombstoneRecordIds,
      "bonus:chase-sapphire-preferred-100000-5000-90", "bonus:chase-world-of-hyatt-business-60000-5000-90"].sort());
    expect(hashRecordIds(successorPins.tombstoneRecordIds)).toBe(successorPins.tombstoneExpectedIdHash);
  });

  it("is idempotent and passes the reclassification identity only under a disposable adoption", async () => {
    const adopted = await auditRecordMaintenanceReclassification({ root: ROOT, registry: REGISTRY, selectorResults: await selectors(), adoptedActivations: [], adoptedSupersessions: [V19_2] });
    const again = await auditRecordMaintenanceReclassification({ root: ROOT, registry: REGISTRY, selectorResults: await selectors(), adoptedActivations: [], adoptedSupersessions: [V19_2] });
    expect(adopted.errors).toEqual([]);
    expect(adopted.supersessions).toEqual({
      adopted: [V19_2],
      artifacts: [{ supersessionId: V19_2, artifactCanonicalHash: V19_2_ARTIFACT.artifactCanonicalHash }],
      replacementRecordCount: 2,
    });
    expect(adopted.targetExternalRecordCount).toBe(2026);
    expect(V19_1.reconciliation.targetExternalRecordCount).toBe(2024);
    expect(JSON.stringify(again)).toBe(JSON.stringify(adopted));
    const unadopted = await auditRecordMaintenanceReclassification({ root: ROOT, registry: REGISTRY, selectorResults: await selectors(), adoptedActivations: [], adoptedSupersessions: [] });
    expect(unadopted.errors).toEqual(["MAINTENANCE_RECLASSIFICATION_NO_LOSS_RECONCILIATION_INVALID"]);
    expect(unadopted.supersessions.replacementRecordCount).toBe(0);
  });

  it("refuses duplicate, missing, undeclared and already-retired identities", async () => {
    const dup = await validateReal((artifact) => withHash({ ...artifact, supersessions: [artifact.supersessions[0], artifact.supersessions[0]] }));
    expect(dup.errors).toContain("RECORD_SUPERSESSION_DUPLICATE_IDENTITY");
    expect(dup.replacementRecordCount).toBe(0);

    const missingReplacement = await validateReal((artifact) => artifact, (result) => ({
      ...result,
      records: result.records.filter((record) => record.recordId !== "bonus:chase-sapphire-preferred-75000-5000-90"),
    }));
    expect(missingReplacement.errors).toContain("supersessions[0]:REPLACEMENT_RECORD_NOT_ACTIVE");
    expect(missingReplacement.errors).toContain("RECORD_SUPERSESSION_SUCCESSOR_IDENTITY_SET_MISMATCH");

    const undeclared = await validateReal((artifact) => artifact, (result) => ({
      ...result,
      records: result.records.map((record) => record.recordId === "bonus:chase-sapphire-preferred-75000-5000-90"
        ? { ...record, value: { ...record.value, supersedesId: undefined } }
        : record),
    }));
    expect(undeclared.errors).toContain("supersessions[0]:REPLACEMENT_RECORD_DOES_NOT_DECLARE_SUPERSEDES_ID");

    const alreadyRetired = await validateReal((artifact) => withHash({
      ...artifact,
      supersessions: [{ ...artifact.supersessions[0], retiredRecordId: "bonus:amex-gold-100000-6000-180" }, artifact.supersessions[1]],
    }));
    expect(alreadyRetired.errors).toContain("supersessions[0]:RETIRED_RECORD_WAS_NOT_ACTIVE_IN_PREDECESSOR");
  });

  it("refuses an unsupported removal, a retired record that is not a retained tombstone, and altered hashes", async () => {
    const vanished = await validateReal((artifact) => artifact, (result) => ({
      ...result,
      records: result.records.filter((record) => record.recordId !== "bonus:andrews-titanium-10000-1500-90"),
    }));
    expect(vanished.errors).toContain("RECORD_SUPERSESSION_PREDECESSOR_IDENTITY_SET_MISMATCH");

    const revived = await validateReal((artifact) => artifact, (result) => ({
      ...result,
      records: result.records.map((record) => record.recordId === "bonus:chase-sapphire-preferred-100000-5000-90"
        ? { ...record, tombstone: false }
        : record),
      tombstones: { ...result.tombstones, "retired-public-welcome-bonuses": result.tombstones["retired-public-welcome-bonuses"].filter((id) => id !== "bonus:chase-sapphire-preferred-100000-5000-90") },
    }));
    expect(revived.errors).toContain("supersessions[0]:RETIRED_RECORD_NOT_A_RETAINED_TOMBSTONE");
    expect(revived.errors).toContain("RECORD_SUPERSESSION_TOMBSTONE_COHORT_MISMATCH");

    const tamperedHash = await validateReal((artifact) => ({ ...artifact, reconciliation: { ...artifact.reconciliation, targetExternalRecordCount: 2027 } }));
    expect(tamperedHash.errors).toEqual(expect.arrayContaining(["RECORD_SUPERSESSION_HASH_INVALID", "RECORD_SUPERSESSION_RECONCILIATION_INVALID"]));

    const alteredPredecessor = validateRecordSupersessionArtifact({
      artifact: V19_2_ARTIFACT,
      supersessionId: V19_2,
      policy: V19_2_POLICY,
      predecessorArtifact: V19_1,
      predecessorRawBytes: Buffer.concat([V19_1_RAW, Buffer.from("\n")]),
      registry: REGISTRY,
      selectorResult: (await selectors())[V19_2_ARTIFACT.selector.selectorId],
    });
    expect(alteredPredecessor.errors).toContain("RECORD_SUPERSESSION_PREDECESSOR_ATTESTATION_INVALID");

    const staleRegistry = await validateReal((artifact) => withHash({
      ...artifact,
      selector: { ...artifact.selector, successorPins: { ...artifact.selector.successorPins, expectedIdHash: "0".repeat(64) } },
    }));
    expect(staleRegistry.errors).toEqual(expect.arrayContaining(["RECORD_SUPERSESSION_SUCCESSOR_IDENTITY_SET_MISMATCH", "RECORD_SUPERSESSION_REGISTRY_PINS_NOT_ADOPTED"]));
  });

  it("fails closed on unknown, misordered or unreadable chain entries", async () => {
    const selectorResults = await selectors();
    expect(auditAdoptedRecordSupersessions({ root: ROOT, registry: REGISTRY, selectorResults, adopted: ["catalog-record-supersession-v99.9"] }).errors)
      .toEqual(["catalog-record-supersession-v99.9:RECORD_SUPERSESSION_CHAIN_POLICY_UNKNOWN"]);
    expect(auditAdoptedRecordSupersessions({ root: ROOT, registry: REGISTRY, selectorResults, adopted: [V19_2, V19_2] }).errors)
      .toEqual([`${V19_2}:RECORD_SUPERSESSION_CHAIN_ORDER_INVALID`]);
    const unreadable = auditAdoptedRecordSupersessions({ root: ROOT, registry: REGISTRY, selectorResults, adopted: [V19_2], readFile: () => { throw new Error("missing"); } });
    expect(unreadable.errors).toEqual([`${V19_2}:RECORD_SUPERSESSION_ARTIFACT_UNREADABLE`]);
    expect(unreadable.replacementRecordCount).toBe(0);
  });
});

describe("reviewed historical record authorization", () => {
  it("rejects self-declared predecessor pins even with recomputed hashes", async () => {
    const result = await validateReal(a => withHash({
      ...a, selector: { ...a.selector, predecessorPins: { ...a.selector.predecessorPins, expectedIdHash: "a".repeat(64) } },
    }));
    expect(result.errors).toContain("RECORD_SUPERSESSION_HISTORICAL_SELECTOR_BINDING_MISMATCH");
    expect(result.replacementRecordCount).toBe(0);
  });
  it("rejects invented or substituted evidence for an otherwise valid pair", async () => {
    const result = await validateReal(a => {
      a.supersessions[0].evidence.package = "forged.json";
      a.supersessions[0].evidence.sha256 = "0".repeat(64);
      return withHash(a);
    });
    expect(result.errors).toContain("RECORD_SUPERSESSION_EXACT_PAIRS_OR_EVIDENCE_MISMATCH");
    expect(result.replacementRecordCount).toBe(0);
  });
  it("never reads prepared artifacts while adoption is empty", () => {
    expect(auditAdoptedRecordSupersessions({
      root: ROOT, adopted: [], readFile: () => { throw new Error("must remain inert"); },
    })).toEqual({ adopted: [], artifacts: [], replacementRecordCount: 0, errors: [] });
  });
});
