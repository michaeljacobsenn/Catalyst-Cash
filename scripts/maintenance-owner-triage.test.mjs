import { describe, expect, it } from "vitest";

import { DISPOSITION, ROLES, triageMaintenanceOwnership } from "./maintenance-owner-triage.mjs";

// Fixtures, deliberately. Triage is a pure reading of a coverage artifact, and
// running the real producer here would make these tests expensive without
// testing anything more: what matters is that a given artifact is read
// faithfully and that a wrong one is refused.

function assertion(overrides = {}) {
  return {
    surfaceId: "MERCHANT_DATABASE",
    maintenanceClass: "DETERMINISTIC_POLICY",
    assertion: "APPROVED_CONFIG_HASH",
    status: "PRODUCED",
    ...overrides,
  };
}

function coverage(assertions, overrides = {}) {
  const counted = (status) => assertions.filter((row) => row.status === status).length;
  return {
    type: "catalog-maintenance-proof-coverage",
    targetSetHash: "t".repeat(64),
    policyContractHash: "p".repeat(64),
    surfaceCount: new Set(assertions.map((row) => row.surfaceId)).size,
    assertionCount: assertions.length,
    producedAssertions: counted("PRODUCED"),
    failedAssertions: counted("FAILED"),
    blockedAssertions: counted("BLOCKED"),
    receiptIssuableSurfaces: 0,
    bundleIssuable: false,
    assertions,
    ...overrides,
  };
}

const baselineFailure = (paths, overrides = {}) => assertion({
  status: "FAILED",
  summary: `${paths.length} of 53 input file(s) differ from the approved baseline origin/main (82ea5b8fbd5b): ${paths.slice(0, 5).join(", ")}`,
  verifier: "maintenance-approved-input-hash-v1",
  unmetInputs: {
    kind: "DIFFERS_FROM_APPROVED_BASELINE",
    baselineRef: "origin/main",
    baselineCommit: "82ea5b8fbd5b1111111111111111111111111111",
    paths,
  },
  ...overrides,
});

const blockedOn = (owner, missingInput, overrides = {}) => assertion({
  status: "BLOCKED", owner, missingInput, reason: "recorded by the producer", ...overrides,
});

describe("triage names a role and the concrete thing that is missing", () => {
  it("passes a producer's own attribution through unchanged", () => {
    const triage = triageMaintenanceOwnership({
      coverage: coverage([
        assertion(),
        blockedOn("release-and-deployment-owner", "Observed delivery state for app-bundle, worker."),
        blockedOn("named-editorial-approver", "A recorded review event with a real reviewer identity and timestamp.",
          { surfaceId: "PLAN_CATALOG", assertion: "SCHEDULED_REVIEW" }),
      ]),
    });

    expect(triage.obligations).toHaveLength(2);
    expect(triage.obligations[0]).toMatchObject({
      accountableRole: "release-and-deployment-owner",
      attributionBasis: "PRODUCER",
      producerAttributed: true,
      disposition: DISPOSITION.AWAITING_DELIVERY_OBSERVATION,
      missingProof: "Observed delivery state for app-bundle, worker.",
    });
    expect(triage.obligations[1].disposition).toBe(DISPOSITION.AWAITING_HUMAN_APPROVAL);
    expect(triage.triageAttributedAssertions).toBe(0);
    expect(triage.unattributedAssertions).toBe(0);
  });

  it("attributes a baseline failure the producer left unowned, and says the attribution is its own", () => {
    // The eleven rows an earlier summary counted as "unowned". They are not
    // mysterious: every one fails because its inputs are not in the approved
    // baseline, which is a baseline question the producer already attributes to
    // the release owner when it cannot resolve one at all.
    const triage = triageMaintenanceOwnership({
      coverage: coverage([assertion(), baselineFailure(["src/modules/ota.js", "catalog/stale-table-registry.json"])]),
    });

    expect(triage.obligations[0]).toMatchObject({
      accountableRole: "release-and-deployment-owner",
      attributionBasis: "TRIAGE_FROM_BASELINE_FAILURE",
      producerAttributed: false,
      disposition: DISPOSITION.AWAITING_APPROVED_BASELINE,
    });
    // Still visible as a row the producer did not own.
    expect(triage.triageAttributedAssertions).toBe(1);
    expect(triage.byRole["release-and-deployment-owner"].assertionCount).toBe(1);
  });

  it("leaves an obligation it cannot attribute unattributed rather than guessing", () => {
    const triage = triageMaintenanceOwnership({
      coverage: coverage([assertion(), assertion({ status: "FAILED", summary: "something else went wrong" })]),
    });

    expect(triage.obligations[0]).toMatchObject({
      accountableRole: null, attributionBasis: "NONE", disposition: DISPOSITION.UNCLASSIFIED,
      missingProof: "something else went wrong",
    });
    expect(triage.unattributedAssertions).toBe(1);
    expect(triage.byRole.UNATTRIBUTED.assertionCount).toBe(1);
  });

  it("carries the whole unmet set, not the five the summary had room for", () => {
    const paths = Array.from({ length: 12 }, (_, index) => `src/modules/file-${index}.js`);
    const triage = triageMaintenanceOwnership({ coverage: coverage([baselineFailure(paths)]) });

    expect(triage.obligations[0].unmetInputPaths).toHaveLength(12);
    expect(triage.obligations[0].missingProof).toMatch(/12 input file\(s\) not present as approved in origin\/main \(82ea5b8fbd5b\)/);
  });

  it("states one baseline obligation across every assertion that fails for it", () => {
    const triage = triageMaintenanceOwnership({
      coverage: coverage([
        baselineFailure(["src/modules/ota.js", "catalog/stale-table-registry.json"]),
        baselineFailure(["src/modules/ota.js", "public/data/catalog.json"],
          { surfaceId: "CATALOG_ENDPOINT_ALLOWLIST" }),
      ]),
    });

    // Two failures, three distinct files, one obligation.
    expect(triage.approvedBaselineObligation).toMatchObject({ baseline: "origin/main (82ea5b8fbd5b)", pathCount: 3 });
    expect(triage.approvedBaselineObligation.paths).toEqual([
      "catalog/stale-table-registry.json", "public/data/catalog.json", "src/modules/ota.js",
    ]);
  });

  it("separates work that can be done here from work that cannot", () => {
    const triage = triageMaintenanceOwnership({
      coverage: coverage([
        blockedOn("catalog-asset-integrity", "A roster-to-file binding per asset unit.",
          { surfaceId: "CARD_ART", assertion: "ASSET_IDENTITY" }),
        blockedOn("catalog-asset-approver", "A recorded approval naming the actor and the approved source.",
          { surfaceId: "CARD_ART", assertion: "ASSET_SOURCE_APPROVAL" }),
      ]),
    });

    expect(triage.obligations.map((row) => row.settleableLocally)).toEqual([true, false]);
    expect(triage.byDisposition[DISPOSITION.LOCAL_WORK_AVAILABLE]).toBe(1);
    expect(ROLES["catalog-asset-integrity"].settleableLocally).toBe(true);
  });
});

describe("triage cannot move a count", () => {
  it("reports the artifact's receipt counts and says they are unchanged", () => {
    const triage = triageMaintenanceOwnership({
      coverage: coverage([assertion(), blockedOn("release-and-deployment-owner", "Observed delivery state for worker.")],
        { receiptIssuableSurfaces: 0, bundleIssuable: false }),
    });

    expect(triage.receiptsUnchanged).toMatchObject({ receiptIssuableSurfaces: 0, bundleIssuable: false });
    expect(triage.receiptsUnchanged.note).toMatch(/confers no approval authority/);
    expect(triage.producedAssertions).toBe(1);
  });

  it("refuses an artifact whose parts do not add up to its stated total", () => {
    // The failure this exists to make impossible: a summary that says one thing
    // and whose components say another.
    const rows = [assertion(), assertion({ status: "FAILED", summary: "x" })];
    expect(() => triageMaintenanceOwnership({ coverage: coverage(rows, { assertionCount: 3 }) }))
      .toThrow(/TRIAGE_ARITHMETIC_INCONSISTENT/);
    expect(() => triageMaintenanceOwnership({ coverage: coverage(rows, { producedAssertions: 5 }) }))
      .toThrow(/TRIAGE_ARITHMETIC_INCONSISTENT/);
  });

  it("checks unproduced against failed plus blocked, which is where 57 was read as 55", () => {
    const rows = [
      ...Array.from({ length: 15 }, (_, i) => assertion({ assertion: `PRODUCED_${i}` })),
      ...Array.from({ length: 11 }, (_, i) => baselineFailure(["src/modules/ota.js"], { assertion: `FAILED_${i}` })),
      ...Array.from({ length: 46 }, (_, i) => blockedOn("release-and-deployment-owner",
        "Observed delivery state for worker.", { assertion: `BLOCKED_${i}` })),
    ];
    const triage = triageMaintenanceOwnership({ coverage: coverage(rows) });

    expect(triage.assertionCount).toBe(72);
    expect(triage.producedAssertions).toBe(15);
    expect(triage.unproducedAssertions).toBe(57);
    expect(triage.unproducedBreakdown).toEqual({ failed: 11, blocked: 46 });
    // Every unproduced assertion is attributed to exactly one role.
    expect(Object.values(triage.byRole).reduce((sum, entry) => sum + entry.assertionCount, 0)).toBe(57);
  });

  it("refuses anything that is not a coverage artifact", () => {
    expect(() => triageMaintenanceOwnership({ coverage: { type: "something-else" } })).toThrow(/INVALID_COVERAGE/);
    expect(() => triageMaintenanceOwnership({})).toThrow(/INVALID_COVERAGE/);
  });
});

describe("standing mandate ownership", () => {
  it("separates one-time adoption from independent human review without changing coverage", () => {
    const source = coverage([blockedOn("standing-policy-owner",
      "A current signed owner mandate bound through protected release configuration.",
      { surfaceId: "ISSUER_CARD_PICKER", assertion: "ADOPTED_BASELINE_INTEGRITY" })]);
    const result = triageMaintenanceOwnership({ coverage: source });
    expect(result.obligations[0]).toMatchObject({
      accountableRole: "standing-policy-owner", producerAttributed: true,
      settleableLocally: false, disposition: DISPOSITION.AWAITING_STANDING_POLICY_ADOPTION,
    });
    expect(source.receiptIssuableSurfaces).toBe(0);
    expect(source.bundleIssuable).toBe(false);
  });
});
