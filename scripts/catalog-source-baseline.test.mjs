import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  auditCatalogSourceCoverage,
  discoverMirroredPayloads,
  runCatalogSourceAudit,
} from "./catalog-source-audit-lib.mjs";
import {
  buildCatalogSourceBaselinePlan,
} from "./catalog-source-baseline-plan.mjs";
import {
  catalogSourceBaselineHash,
  validateCatalogSourceBaselineApproval,
  writeCatalogSourceBaselineAtomically,
} from "./catalog-source-baseline.mjs";
import { parseCatalogSourceAuditArgs } from "./catalog-source-audit.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readJson(relative) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relative), "utf8"));
}

function fixture() {
  const mirrored = discoverMirroredPayloads(ROOT);
  expect(mirrored.errors).toEqual([]);
  return {
    contract: readJson("catalog/surface-contract.json"),
    previousBaseline: readJson("catalog/evidence/source-coverage-baseline.json"),
    payloads: mirrored.payloads,
  };
}

function build(value = fixture()) {
  return buildCatalogSourceBaselinePlan(value);
}

function planWithValidAddedOffer() {
  const value = fixture();
  value.payloads["catalog.json"].PUBLIC_OFFERS.push({
    id: "baseline-writer-valid-offer",
    source: "https://issuer.example/offer",
    verifiedAt: "2026-07-25",
  });
  return build(value);
}

describe("catalog source baseline writer", () => {
  it("fails closed with structured errors for malformed planner inputs", () => {
    const plan = buildCatalogSourceBaselinePlan({
      contract: {},
      previousBaseline: null,
      payloads: {},
    });

    expect(plan.ok).toBe(false);
    expect(plan.candidate).toBeNull();
    expect(plan.errors).toEqual(expect.arrayContaining([
      "contract.contractVersion must be a non-blank string",
      "previousBaseline must be an object",
    ]));
  });

  it("purely derives a candidate that passes the strict source audit", () => {
    const value = fixture();
    const plan = build(value);

    expect(plan.errors).toEqual([]);
    expect(plan.ok).toBe(true);
    expect(plan.candidate.contractVersion).toBe(value.contract.contractVersion);
    expect(
      auditCatalogSourceCoverage({
        contract: value.contract,
        baseline: plan.candidate,
        payloads: value.payloads,
      }).errors,
    ).toEqual([]);
  });

  it("adds the rewards receipt section only through its reviewed source-and-observation template", () => {
    const value = fixture();
    delete value.previousBaseline.sections.REWARDS_EVIDENCE;
    value.previousBaseline.surfaces.REWARDS_CATALOG.publishedSections =
      value.previousBaseline.surfaces.REWARDS_CATALOG.publishedSections
        .filter((sectionId) => sectionId !== "REWARDS_EVIDENCE");

    const plan = build(value);

    expect(plan.ok).toBe(true);
    expect(plan.requiredApprovals).toEqual(expect.arrayContaining([
      "section-membership-change",
      "surface-section-map-change",
    ]));
    expect(plan.candidate.sections.REWARDS_EVIDENCE).toMatchObject({
      surfaceId: "REWARDS_CATALOG",
      publication: "published",
      rowAdapter: "rewards-evidence-rows",
      evidence: {
        source: { mode: "row-field", field: "sourceUrl" },
        verificationDate: { mode: "row-field", field: "observedAt" },
      },
      debt: {
        missingSourceRowIds: [],
        invalidSourceRowIds: [],
        missingVerificationDateRowIds: [],
        invalidVerificationDateRowIds: [],
      },
    });
    expect(plan.candidate.sections.REWARDS_EVIDENCE.rowIds).toHaveLength(
      Object.keys(value.payloads["catalog.json"].REWARDS_EVIDENCE.rows).length,
    );
  });

  it("requires exact digest-bound approval for every material baseline change", () => {
    const plan = planWithValidAddedOffer();
    expect(plan.requiredApprovals).toContain("row-membership-change");

    const missing = validateCatalogSourceBaselineApproval(plan);
    expect(missing.ok).toBe(false);
    expect(missing.errors).toContain(
      "approval plan digest does not match the current write plan",
    );

    const wrongDigest = validateCatalogSourceBaselineApproval(plan, {
      planDigest: "0".repeat(64),
      approvedChangeKinds: plan.requiredApprovals,
    });
    expect(wrongDigest.ok).toBe(false);

    const incomplete = validateCatalogSourceBaselineApproval(plan, {
      planDigest: plan.planDigest,
      approvedChangeKinds: [],
    });
    expect(incomplete.ok).toBe(false);

    const approved = validateCatalogSourceBaselineApproval(plan, {
      planDigest: plan.planDigest,
      approvedChangeKinds: plan.requiredApprovals,
    });
    expect(approved).toEqual({ ok: true, errors: [] });
  });

  it("marks new evidence debt as approval-gated growth", () => {
    const value = fixture();
    const row = value.payloads["catalog.json"].PUBLIC_WELCOME_BONUSES[0];
    row.source = "http://issuer.example/not-https";
    row.verifiedAt = "2026-02-30";

    const plan = build(value);

    expect(plan.ok).toBe(true);
    expect(plan.requiredApprovals).toContain("debt-growth");
    expect(plan.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: "debt-growth",
        sectionId: "PUBLIC_WELCOME_BONUSES",
        rowIds: [row.id],
      }),
    ]));
  });

  it("marks resolved evidence debt as an approval-gated removal", () => {
    const value = fixture();
    const section = value.previousBaseline.sections.PUBLIC_OFFERS;
    const rowId = section.debt.missingSourceRowIds[0];
    const row = value.payloads["catalog.json"].PUBLIC_OFFERS.find(
      (candidate) => candidate.id === rowId,
    );
    row.source = "https://issuer.example/verified-offer";
    row.verifiedAt = "2026-07-25";

    const plan = build(value);

    expect(plan.ok).toBe(true);
    expect(plan.requiredApprovals).toContain("debt-removal");
    expect(plan.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: "debt-removal",
        sectionId: "PUBLIC_OFFERS",
        rowIds: [rowId],
      }),
    ]));
  });

  it("requires approval when contract policy removes external-source enforcement", () => {
    const value = fixture();
    const owner = value.previousBaseline.sections.PUBLIC_OFFERS.surfaceId;
    const surface = value.contract.surfaces.find((candidate) => candidate.id === owner);
    surface.classification = "business";
    surface.sources.minimumPrimarySources = 0;

    const plan = build(value);

    expect(plan.ok).toBe(true);
    expect(plan.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: "surface-class-change",
        surfaceId: owner,
        from: "external-source",
      }),
    ]));
    expect(plan.requiredApprovals).toContain("surface-class-change");
  });

  it("writes canonical JSON atomically and rejects a stale plan hash", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-source-baseline-"));
    const filePath = path.join(directory, "baseline.json");
    const original = { version: 1, values: ["a"] };
    const candidate = { version: 2, values: ["a", "b"] };
    try {
      fs.writeFileSync(filePath, JSON.stringify(original) + "\n");
      const result = writeCatalogSourceBaselineAtomically(
        filePath,
        candidate,
        { expectedCurrentHash: catalogSourceBaselineHash(original) },
      );
      expect(result.hash).toBe(catalogSourceBaselineHash(candidate));
      expect(fs.readFileSync(filePath, "utf8")).toBe(
        JSON.stringify(candidate, null, 2) + "\n",
      );
      expect(fs.readdirSync(directory)).toEqual(["baseline.json"]);
      expect(() =>
        writeCatalogSourceBaselineAtomically(
          filePath,
          original,
          { expectedCurrentHash: catalogSourceBaselineHash(original) },
        )
      ).toThrow("changed after the plan was built");
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("keeps the ordinary audit path read-only", () => {
    const baselinePath = path.join(
      ROOT,
      "catalog/evidence/source-coverage-baseline.json",
    );
    const before = crypto.createHash("sha256").update(fs.readFileSync(baselinePath)).digest("hex");
    runCatalogSourceAudit({
      root: ROOT,
      output: { log() {}, warn() {}, error() {} },
    });
    const after = crypto.createHash("sha256").update(fs.readFileSync(baselinePath)).digest("hex");
    expect(after).toBe(before);
  });

  it("parses only bounded write and digest-bound approval flags", () => {
    expect(parseCatalogSourceAuditArgs([])).toMatchObject({
      ok: true,
      writeBaseline: false,
    });
    expect(
      parseCatalogSourceAuditArgs([
        "--write-baseline",
        "--approve-plan",
        "a".repeat(64),
        "--approve-change",
        "debt-removal",
      ]),
    ).toEqual({
      ok: true,
      errors: [],
      writeBaseline: true,
      approval: {
        planDigest: "a".repeat(64),
        approvedChangeKinds: ["debt-removal"],
      },
    });
    expect(parseCatalogSourceAuditArgs(["--approve-plan", "x"]).ok).toBe(false);
    expect(parseCatalogSourceAuditArgs(["--write-baseline", "--all"]).ok).toBe(false);
    expect(
      parseCatalogSourceAuditArgs([
        "--write-baseline",
        "--approve-change",
        "debt-growth",
        "--approve-change",
        "debt-growth",
      ]).ok,
    ).toBe(false);
  });
});
