import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildRewardsEvidenceReceipt,
  renderRewardsEvidenceReceipt,
  resolveRewardsReceiptRow,
  writeRewardsEvidenceReceiptAtomically,
} from "./generate-rewards-evidence-receipt.mjs";
import {
  buildRewardsEvidenceTargets,
  stableHash,
} from "./catalog-rewards-evidence-audit.mjs";
import { REWARDS_EVIDENCE_ALGORITHM_VERSION } from "./catalog-rewards-evidence-security.mjs";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const OBSERVED_AT = "2026-07-27T12:00:00.000Z";

function fixture() {
  const surface = {
    id: "REWARDS_CATALOG",
    sources: { officialOnly: true },
    freshness: { tightDays: 1, slowDays: 7 },
  };
  const catalog = {
    REWARDS_CATALOG: {
      "Parent Card": {
        currency: "CASH",
        "catch-all": 1.5,
        annualFee: 0,
        source: "https://www.chase.com/parent-card",
        lastReviewed: "2026-07-27",
      },
      "Variant Card": {
        variantOf: "Parent Card",
        dining: 3,
        source: "https://www.chase.com/variant-card",
        lastReviewed: "2026-07-27",
      },
      "Unpromoted Card": {
        currency: "CASH",
        "catch-all": 1,
      },
    },
    PUBLIC_WELCOME_BONUSES: [],
  };
  const targets = buildRewardsEvidenceTargets(catalog);
  const observations = targets
    .filter((target) => target.cohort === "PROMOTED_VERIFIED")
    .map((target, index) => ({
      cardName: target.cardName,
      cohort: target.cohort,
      sourceUrl: target.sourceUrl,
      claimSetHash: target.claimSetHash,
      rowFactHash: target.rowFactHash,
      sourcePolicyHash: target.sourcePolicyHash,
      algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
      observedAt: OBSERVED_AT,
      fetchStatus: "OK",
      semanticStatus: "VERIFIED",
      contentHash: index === 0 ? HASH_A : HASH_B,
      evidenceCapture: { captureHash: index === 0 ? HASH_B : HASH_A },
      identityProof: { status: "PROVED" },
      claimResults: target.claims.map((claim) => ({
        claimId: claim.id,
        status: "PROVED",
      })),
    }));
  const artifact = {
    schemaVersion: 2,
    algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
    generatedAt: "2026-07-27T12:05:00.000Z",
    rewardsCatalogHash: stableHash(catalog.REWARDS_CATALOG),
    surfaceContractHash: stableHash(surface),
    sourceRegistryHash: stableHash(targets.map((target) => ({
      cardName: target.cardName,
      sourcePolicyHash: target.sourcePolicyHash,
    }))),
    policy: { freshnessSlaDays: 1 },
    catalogDebt: [],
    catalogDebtHash: stableHash([]),
    observations,
    observationsHash: stableHash(observations),
  };
  return { artifact, catalog, surface, targets };
}

function buildFixtureReceipt(overrides = {}) {
  const values = fixture();
  return buildRewardsEvidenceReceipt({
    ...values,
    now: new Date("2026-07-27T13:00:00.000Z"),
    verifiedPromotedCardNames: values.targets
      .filter((target) => target.cohort === "PROMOTED_VERIFIED")
      .map((target) => target.cardName),
    ...overrides,
  });
}

describe("rewards evidence receipt generation", () => {
  it("emits only current verified promoted rows with exact resolved inheritance and hashes", () => {
    const { targets } = fixture();
    const receipt = buildFixtureReceipt();
    expect(Object.keys(receipt).sort()).toEqual([
      "algorithmVersion",
      "freshnessSlaDays",
      "generatedAt",
      "rows",
      "schemaVersion",
      "surfaceContractHash",
    ]);
    expect(receipt.schemaVersion).toBe(2);
    expect(receipt.freshnessSlaDays).toBe(1);
    expect(receipt.generatedAt).toBe("2026-07-27T13:00:00.000Z");
    expect(Object.keys(receipt.rows)).toEqual(["Parent Card", "Variant Card"]);
    expect(receipt.rows).not.toHaveProperty("Unpromoted Card");
    expect(receipt.rows["Parent Card"]).not.toHaveProperty("inheritanceChain");
    expect(receipt.rows["Variant Card"].inheritanceChain).toEqual(["Parent Card", "Variant Card"]);
    expect(receipt.rows["Variant Card"].resolvedRow).toMatchObject({
      variantOf: "Parent Card",
      currency: "CASH",
      "catch-all": 1.5,
      annualFee: 0,
      dining: 3,
      source: "https://www.chase.com/variant-card",
    });
    const variantTarget = targets.find((target) => target.cardName === "Variant Card");
    expect(receipt.rows["Variant Card"]).toMatchObject({
      rowFactHash: variantTarget.rowFactHash,
      claimSetHash: variantTarget.claimSetHash,
      sourcePolicyHash: variantTarget.sourcePolicyHash,
      provedClaimIds: variantTarget.claims.map((claim) => claim.id).sort(),
    });
    expect(receipt.rows["Variant Card"]).not.toHaveProperty("sourceUrl");
    expect(receipt.rows["Variant Card"].resolvedRow.source).toBe(variantTarget.sourceUrl);
  });

  it("refuses to trust VERIFIED labels without an independent validator selection", () => {
    const values = fixture();
    expect(() => buildRewardsEvidenceReceipt({
      ...values,
      now: new Date("2026-07-27T13:00:00.000Z"),
    })).toThrow(/independently validated promoted card names/);
  });

  it("drops a previously verified row once its one-day observation SLA expires", () => {
    const receipt = buildFixtureReceipt({
      now: new Date("2026-07-28T12:00:00.001Z"),
    });
    expect(receipt.rows).toEqual({});
    expect(receipt.generatedAt).toBe("2026-07-28T12:00:00.001Z");
  });

  it("fails closed when a selected observation no longer binds to the resolved row", () => {
    const values = fixture();
    values.artifact.observations[0].rowFactHash = HASH_B;
    values.artifact.observationsHash = stableHash(values.artifact.observations);
    expect(() => buildRewardsEvidenceReceipt({
      ...values,
      now: new Date("2026-07-27T13:00:00.000Z"),
      verifiedPromotedCardNames: [values.artifact.observations[0].cardName],
    })).toThrow(/fact, claim, or source binding drifted/);
  });

  it("renders exactly the two runtime exports without capture bodies or proof excerpts", () => {
    const content = renderRewardsEvidenceReceipt(buildFixtureReceipt());
    const exportNames = [...content.matchAll(/export const ([A-Z0-9_]+)/g)].map((match) => match[1]);
    expect(exportNames).toEqual([
      "REWARDS_EVIDENCE_RECEIPT_SCHEMA_VERSION",
      "REWARDS_EVIDENCE_RECEIPT",
    ]);
    expect(content).not.toContain("\"evidenceCapture\":");
    expect(content).not.toContain("\"payload\":");
    expect(content).not.toContain("\"excerpt\":");
    expect(content).toContain("\"evidenceCaptureHash\"");
    expect(content.split("\n").length).toBeLessThan(20);
  });

  it("resolves nested rows deterministically and rejects inheritance cycles", () => {
    const resolved = resolveRewardsReceiptRow({
      Grandparent: { currency: "CASH", "catch-all": 1 },
      Parent: { variantOf: "Grandparent", dining: 2 },
      Child: { variantOf: "Parent", travel: 3 },
    }, "Child");
    expect(resolved).toEqual({
      inheritanceChain: ["Grandparent", "Parent", "Child"],
      row: {
        currency: "CASH",
        "catch-all": 1,
        variantOf: "Parent",
        dining: 2,
        travel: 3,
      },
    });
    expect(() => resolveRewardsReceiptRow({
      A: { variantOf: "B" },
      B: { variantOf: "A" },
    }, "A")).toThrow(/variant cycle/);
  });

  it("refuses to replace a symlinked generated receipt", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rewards-receipt-test-"));
    const realPath = path.join(directory, "real.js");
    const linkPath = path.join(directory, "receipt.js");
    try {
      fs.writeFileSync(realPath, "unchanged\n");
      fs.symlinkSync(realPath, linkPath);
      expect(() => writeRewardsEvidenceReceiptAtomically(linkPath, "changed\n"))
        .toThrow(/regular non-symlink file/);
      expect(fs.readFileSync(realPath, "utf8")).toBe("unchanged\n");
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
