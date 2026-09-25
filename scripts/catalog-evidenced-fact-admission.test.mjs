import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  EVIDENCED_FACT_ADMISSIONS,
  EVIDENCED_FACT_ADMISSION_REASON,
  evidencedFactAdmissionsFor,
  validateEvidencedFactAdmission,
} from "./catalog-evidenced-fact-admission.mjs";
import { buildCatalogCensusRoleMigrationArtifact } from "./catalog-census-role-migration.mjs";
import { RESTRICTED_REWARD_CURRENCIES } from "../shared/restrictedRewardPrograms.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const V34_ID = "catalog-census-role-migration-v34.1";
const V34 = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/census-role-migration-v34.1.json"), "utf8"));
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const evidenced = (artifact) => artifact.additions.filter((addition) => addition.reason === EVIDENCED_FACT_ADMISSION_REASON);

describe("evidence-bound canonical fact admission", () => {
  it("is authorized for v34.1 only, and only for the two restricted-reward programs", () => {
    expect(Object.keys(EVIDENCED_FACT_ADMISSIONS)).toEqual([V34_ID]);
    expect(evidencedFactAdmissionsFor(V34_ID).map((entry) => entry.target.entityPath).sort())
      .toEqual(["$/LLBEAN_BEAN_BUCKS", "$/TMOBILE_REWARDS"]);
    expect(evidencedFactAdmissionsFor("catalog-census-role-migration-v33.1")).toEqual([]);
    expect(Object.isFrozen(EVIDENCED_FACT_ADMISSIONS[V34_ID][0].target)).toBe(true);
  });

  it("binds each fact to retained official bytes that state it", () => {
    for (const { target, evidence } of evidencedFactAdmissionsFor(V34_ID)) {
      const program = RESTRICTED_REWARD_CURRENCIES[target.entityPath.slice(2)];
      const raw = fs.readFileSync(path.join(ROOT, evidence.fixture));
      expect(sha256(raw)).toBe(evidence.fixtureSha256);
      const capture = JSON.parse(raw.toString("utf8")).captures[0];
      const body = Buffer.from(capture.bodyBase64, "base64");
      expect(sha256(body)).toBe(evidence.bodySha256);
      expect(capture.sha256).toBe(evidence.bodySha256);
      expect(capture.observedAt).toBe(evidence.observedAt);
      expect(capture.sourceUrl).toBe(evidence.sourceUrl);
      expect(program.sourceUrl).toBe(evidence.sourceUrl);
      const text = body.toString("utf8").replace(/&nbsp;|\u00a0/g, " ");
      // Every field of the fact except its source URL (bound above) has issuer wording that states it.
      expect(Object.keys(evidence.supports).sort()).toEqual(Object.keys(program).filter((key) => key !== "sourceUrl").sort());
      for (const excerpts of Object.values(evidence.supports)) {
        expect(excerpts.length).toBeGreaterThan(0);
        for (const excerpt of excerpts) expect(text).toContain(excerpt);
      }
      const plain = (excerpts) => excerpts.join(" ").replaceAll("®", "");
      for (const cardKey of program.cardKeys) expect(plain(evidence.supports.cardKeys)).toContain(cardKey);
      expect(plain(evidence.supports.label)).toContain(program.label);
      expect(plain(evidence.supports.redeemableAt)).toContain(program.redeemableAt);
      expect(plain(evidence.supports.redeemableAt)).toMatch(/\bmay only be (used|redeemed)\b/);
      expect(plain(evidence.supports.restriction)).toMatch(/\bmay only be (used|redeemed)\b/);
    }
  });

  it("admits exactly the authorized endpoints in the committed v34.1 artifact", () => {
    expect(validateEvidencedFactAdmission(V34)).toEqual([]);
    expect(evidenced(V34).map((addition) => addition.target))
      .toEqual(expect.arrayContaining(evidencedFactAdmissionsFor(V34_ID).map((entry) => ({ ...entry.target }))));
    expect(evidenced(V34)).toHaveLength(2);
  });

  it("is assigned by the builder only to an authorized endpoint of the artifact's own migration", () => {
    const unitOf = (target) => ({ id: target.coverageUnitId, signal: target.signal, origin: target.origin, entityPath: target.entityPath, role: target.role, canonicalSignal: target.canonicalSignal, canonicalUnitId: target.canonicalUnitId, semanticIdentityHash: target.semanticIdentityHash, valueHash: target.valueHash });
    const existing = { coverageUnitId: `cu:${"a".repeat(64)}`, signal: "table:x.js#T", origin: "x.js", entityPath: "$/a", role: "DERIVED", canonicalSignal: null, canonicalUnitId: `cu:${"a".repeat(64)}`, semanticIdentityHash: "b".repeat(64), valueHash: "c".repeat(64) };
    const summary = (units) => ({ censusSchemaVersion: 11, contractVersion: "x", inventoryMetricVersion: "x", inventoryHash: "d".repeat(64), coverageUnitCount: units.length, coverageUnitHash: "e".repeat(64), factUnitCount: 0, factUnitHash: "f".repeat(64), deterministicUnitCount: 0, deterministicUnitHash: "1".repeat(64), derivedUnitCount: 1, derivedUnitHash: "2".repeat(64), replicaUnitCount: 0, replicaUnitHash: "3".repeat(64), assetUnitCount: 0, assetUnitHash: "4".repeat(64), roleCounts: {}, roleBindingHash: "5".repeat(64), surfaces: [{ id: "REWARDS_CATALOG", inventoryMetric: { coverageUnits: units } }] });
    const build = (migrationId, added) => buildCatalogCensusRoleMigrationArtifact({ sourceSummary: summary([unitOf(existing)]), targetSummary: summary([unitOf(existing), unitOf(added)]), sourceCommit: "a".repeat(40), targetBaseCommit: "b".repeat(40), baselineCanonicalHash: "c".repeat(64), migrationId });
    const authorized = evidencedFactAdmissionsFor(V34_ID)[0].target;
    expect(build(V34_ID, authorized).additions.map((addition) => addition.reason)).toEqual([EVIDENCED_FACT_ADMISSION_REASON]);
    expect(() => build("catalog-census-role-migration-v99.1", authorized)).toThrow(/^UNCLASSIFIED_MIGRATION_ADDITION /);
    expect(() => build(V34_ID, { ...authorized, valueHash: "9".repeat(64) })).toThrow(/^UNCLASSIFIED_MIGRATION_ADDITION /);
  });

  it("refuses a changed fact value, a missing or extra endpoint, a non-fact role and another migration", () => {
    const changedValue = structuredClone(V34);
    evidenced(changedValue)[0].target.valueHash = "0".repeat(64);
    expect(validateEvidencedFactAdmission(changedValue)).toEqual(["EVIDENCED_FACT_ADMISSION_EXACT_ENDPOINTS_MISMATCH"]);

    const missing = structuredClone(V34);
    missing.additions = missing.additions.filter((addition) => addition.target.entityPath !== "$/TMOBILE_REWARDS");
    expect(validateEvidencedFactAdmission(missing)).toEqual(["EVIDENCED_FACT_ADMISSION_EXACT_ENDPOINTS_MISMATCH"]);

    const extra = structuredClone(V34);
    extra.additions.push({ reason: EVIDENCED_FACT_ADMISSION_REASON, target: { ...evidenced(V34)[0].target, entityPath: "$/MENARDS_REBATE" } });
    expect(validateEvidencedFactAdmission(extra)).toEqual(["EVIDENCED_FACT_ADMISSION_EXACT_ENDPOINTS_MISMATCH"]);

    const wrongRole = structuredClone(V34);
    evidenced(wrongRole)[0].target.role = "DERIVED";
    expect(validateEvidencedFactAdmission(wrongRole)).toEqual(expect.arrayContaining(["EVIDENCED_FACT_ADMISSION_REQUIRES_CANONICAL_FACT"]));

    const otherMigration = { ...structuredClone(V34), migrationId: "catalog-census-role-migration-v99.1" };
    expect(validateEvidencedFactAdmission(otherMigration)).toEqual(["EVIDENCED_FACT_ADMISSION_UNKNOWN"]);
    expect(validateEvidencedFactAdmission({ migrationId: "catalog-census-role-migration-v99.1", additions: [] })).toEqual([]);
    // A malformed additions field refuses with an error code, never an exception.
    expect(validateEvidencedFactAdmission({ migrationId: V34_ID, additions: "not-an-array" })).toEqual(["EVIDENCED_FACT_ADMISSION_EXACT_ENDPOINTS_MISMATCH"]);
  });
});
