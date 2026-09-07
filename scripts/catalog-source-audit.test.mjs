import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  auditCatalogSourceCoverage,
  discoverMirroredPayloads,
} from "./catalog-source-audit-lib.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readJson(relative) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relative), "utf8"));
}

function realFixture() {
  const mirrored = discoverMirroredPayloads(ROOT);
  expect(mirrored.errors).toEqual([]);
  return {
    contract: readJson("catalog/surface-contract.json"),
    baseline: readJson("catalog/evidence/source-coverage-baseline.json"),
    payloads: mirrored.payloads,
  };
}

function audit(fixture) {
  return auditCatalogSourceCoverage({
    contract: fixture.contract,
    baseline: fixture.baseline,
    payloads: fixture.payloads,
  });
}

function errorsContaining(result, fragment) {
  return result.errors.filter((error) => error.includes(fragment));
}

describe("contract-driven catalog source audit", () => {
  it("classifies all 41 surfaces and explicitly freezes every published evidence debt row", () => {
    const fixture = realFixture();
    const result = audit(fixture);
    const classCounts = Object.values(fixture.baseline.surfaces).reduce((counts, rule) => {
      counts[rule.maintenanceClass] = (counts[rule.maintenanceClass] || 0) + 1;
      return counts;
    }, {});

    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.surfaceCount).toBe(41);
    expect(result.publishedSectionCount).toBe(12);
    expect(result.compatibilityGatedSectionCount).toBe(7);
    expect(classCounts).toEqual({
      "external-source": 20,
      "durable-internal-approval-or-telemetry": 7,
      "link-health-and-semantic-audit": 1,
      "deterministic-telemetry-and-frontier": 1,
      "editorial-approval-and-citations": 1,
      "methodology-and-approval": 1,
      derived: 10,
    });
    expect(result.migrationDebt).toEqual({
      active: true,
      sourceDebtCount: 289,
      verificationDateDebtCount: 283,
    });
    expect(result.runtimeCurrentnessEligible).toBe(false);
    expect(fixture.baseline.migrationDebt).toEqual({
      mode: "enumerated",
      forceRuntimeCurrentnessFalse: true,
    });
  });

  it("fails when a new contract surface has no explicit upkeep classification", () => {
    const fixture = realFixture();
    fixture.contract.surfaces.push({
      id: "NEW_FINANCIAL_SURFACE",
      classification: "business",
      sources: {
        minimumPrimarySources: 0,
        officialOnly: false,
        singleSourcePolicy: "not-applicable",
      },
      signals: [],
    });

    const result = audit(fixture);

    expect(result.ok).toBe(false);
    expect(errorsContaining(result, "Surface classification coverage drift")).toEqual([
      expect.stringContaining("missing=NEW_FINANCIAL_SURFACE"),
    ]);
  });

  it("fails when a published payload section appears without a contract-driven rule", () => {
    const fixture = realFixture();
    fixture.payloads["catalog.json"].NEW_PUBLISHED_SECTION = [];

    const result = audit(fixture);

    expect(result.ok).toBe(false);
    expect(errorsContaining(result, "Published catalog section rule coverage drift")).toEqual([
      expect.stringContaining("added=NEW_PUBLISHED_SECTION"),
    ]);
  });

  it("fails when a contract payload signal appears without a section rule", () => {
    const fixture = realFixture();
    const planSurface = fixture.contract.surfaces.find((surface) => surface.id === "PLAN_CATALOG");
    planSurface.signals.push("payload:NEW_PLAN_FACTS");

    const result = audit(fixture);

    expect(result.ok).toBe(false);
    expect(errorsContaining(result, "Contract payload section coverage drift")).toEqual([
      expect.stringContaining("missing=NEW_PLAN_FACTS"),
    ]);
  });

  it("fails when legacy source and verification debt shrinks without a reviewed baseline update", () => {
    const fixture = realFixture();
    const section = fixture.baseline.sections.PUBLIC_OFFERS;
    const rowId = section.debt.missingSourceRowIds[0];
    const row = fixture.payloads["catalog.json"].PUBLIC_OFFERS.find((candidate) => candidate.id === rowId);
    row.source = "https://issuer.example/verified-offer";
    row.verifiedAt = "2026-07-25";

    const result = audit(fixture);

    expect(result.ok).toBe(false);
    expect(errorsContaining(result, "PUBLIC_OFFERS missingSourceRowIds debt drift")[0]).toContain(
      "cleared=" + rowId,
    );
    expect(errorsContaining(result, "PUBLIC_OFFERS missingVerificationDateRowIds debt drift")[0]).toContain(
      "cleared=" + rowId,
    );
  });

  it("fails when invalid source or verification debt grows without a reviewed baseline update", () => {
    const fixture = realFixture();
    const row = fixture.payloads["catalog.json"].PUBLIC_WELCOME_BONUSES[0];
    row.source = "http://issuer.example/not-https";
    row.verifiedAt = "2026-02-30";

    const result = audit(fixture);

    expect(result.ok).toBe(false);
    expect(errorsContaining(result, "PUBLIC_WELCOME_BONUSES invalidSourceRowIds debt drift")[0]).toContain(
      "added=" + row.id,
    );
    expect(
      errorsContaining(result, "PUBLIC_WELCOME_BONUSES invalidVerificationDateRowIds debt drift")[0],
    ).toContain("added=" + row.id);
  });

  it("audits every published rewards receipt row through its canonical resolved source", () => {
    const fixture = realFixture();
    const section = fixture.baseline.sections.REWARDS_EVIDENCE;
    const receipt = fixture.payloads["catalog.json"].REWARDS_EVIDENCE;
    const rowId = section.rowIds[0];

    expect(section.rowAdapter).toBe("rewards-evidence-rows");
    expect(section.rowIds).toEqual(Object.keys(receipt.rows).sort((left, right) => left.localeCompare(right)));
    expect(section.debt).toEqual({
      missingSourceRowIds: [],
      invalidSourceRowIds: [],
      missingVerificationDateRowIds: [],
      invalidVerificationDateRowIds: [],
    });

    delete receipt.rows[rowId].sourceUrl;
    receipt.rows[rowId].resolvedRow.source = null;
    receipt.rows[rowId].observedAt = null;
    const result = audit(fixture);
    expect(errorsContaining(result, "REWARDS_EVIDENCE missingSourceRowIds debt drift")[0])
      .toContain("added=" + rowId);
    expect(errorsContaining(result, "REWARDS_EVIDENCE missingVerificationDateRowIds debt drift")[0])
      .toContain("added=" + rowId);
  });

  it("treats an invalid canonical rewards source as explicit source debt", () => {
    const fixture = realFixture();
    const section = fixture.baseline.sections.REWARDS_EVIDENCE;
    const rowId = section.rowIds[0];
    const row = fixture.payloads["catalog.json"].REWARDS_EVIDENCE.rows[rowId];
    delete row.sourceUrl;
    row.resolvedRow.source = "http://issuer.example/not-https";

    const result = audit(fixture);
    expect(errorsContaining(result, "REWARDS_EVIDENCE invalidSourceRowIds debt drift")[0])
      .toContain("added=" + rowId);
  });

  it("rejects a legacy rewards source field that conflicts with the canonical resolved row", () => {
    const fixture = realFixture();
    const section = fixture.baseline.sections.REWARDS_EVIDENCE;
    const rowId = section.rowIds[0];
    const row = fixture.payloads["catalog.json"].REWARDS_EVIDENCE.rows[rowId];
    row.sourceUrl = "https://other.example/terms";

    const result = audit(fixture);
    expect(result.errors).toContain(
      "REWARDS_EVIDENCE row " + rowId + " sourceUrl conflicts with resolvedRow.source",
    );
  });

  it("fails when an enumerated debt row is removed from the baseline without fixing the row", () => {
    const fixture = realFixture();
    const debt = fixture.baseline.sections.REWARDS_CATALOG.debt.missingSourceRowIds;
    const removed = debt.shift();

    const result = audit(fixture);

    expect(result.ok).toBe(false);
    expect(errorsContaining(result, "REWARDS_CATALOG missingSourceRowIds debt drift")[0]).toContain(
      "added=" + removed,
    );
  });

  it("routes non-factual catalog upkeep through exact specialized maintenance classes", () => {
    const fixture = realFixture();
    expect(fixture.baseline.surfaces.CANCELLATION_LINKS.maintenanceClass)
      .toBe("link-health-and-semantic-audit");
    expect(fixture.baseline.surfaces.MERCHANT_DATABASE.maintenanceClass)
      .toBe("deterministic-telemetry-and-frontier");
    expect(fixture.baseline.surfaces.NEGOTIATION_TEMPLATES.maintenanceClass)
      .toBe("editorial-approval-and-citations");
    expect(fixture.baseline.surfaces.VALUATIONS.maintenanceClass)
      .toBe("methodology-and-approval");
    for (const sectionId of [
      "CANCELLATION_LINKS",
      "MERCHANT_DATABASE",
      "NEGOTIATION_TEMPLATES",
      "VALUATIONS",
    ]) {
      expect(fixture.baseline.sections[sectionId].evidence).toBeNull();
      expect(fixture.baseline.sections[sectionId].debt).toEqual({
        missingSourceRowIds: [],
        invalidSourceRowIds: [],
        missingVerificationDateRowIds: [],
        invalidVerificationDateRowIds: [],
      });
    }
  });

  it("fails when a stable published row is added without an explicit baseline review", () => {
    const fixture = realFixture();
    fixture.payloads["catalog.json"].PUBLIC_OFFERS.push({
      id: "synthetic-valid-offer",
      source: "https://issuer.example/offer",
      verifiedAt: "2026-07-25",
    });

    const result = audit(fixture);

    expect(result.ok).toBe(false);
    expect(errorsContaining(result, "baseline.sections.PUBLIC_OFFERS.rowIds drift")[0]).toContain(
      "added=synthetic-valid-offer",
    );
  });

  it("fails when a new mixed-policy field is not explicitly evidence-tracked or exempted", () => {
    const fixture = realFixture();
    fixture.payloads["catalog.json"].IDLE_CASH_RATE_POLICY.newPolicyThreshold = 42;

    const result = audit(fixture);

    expect(result.ok).toBe(false);
    expect(errorsContaining(result, "baseline.sections.IDLE_CASH_RATE_POLICY.rowIds drift")[0]).toContain(
      "added=policy:newPolicyThreshold",
    );
  });

  it("rejects any attempt to mark enumerated migration debt runtime-current", () => {
    const fixture = realFixture();
    fixture.baseline.migrationDebt = {
      mode: "none",
      forceRuntimeCurrentnessFalse: false,
    };

    const result = audit(fixture);

    expect(result.ok).toBe(false);
    expect(result.runtimeCurrentnessEligible).toBe(false);
    expect(result.errors).toContain("baseline.migrationDebt.mode must be enumerated");
    expect(result.errors).toContain(
      "baseline.migrationDebt.forceRuntimeCurrentnessFalse must be true",
    );
  });

  it("fails closed if a compatibility-gated section becomes published", () => {
    const fixture = realFixture();
    fixture.payloads["catalog.json"].PUBLIC_CARD_INCENTIVES = [];

    const result = audit(fixture);

    expect(result.ok).toBe(false);
    expect(result.errors).toContain(
      "PUBLIC_CARD_INCENTIVES is compatibility-gated and must remain unpublished",
    );
  });
});
