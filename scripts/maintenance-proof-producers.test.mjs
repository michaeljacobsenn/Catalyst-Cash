import { beforeAll, describe, expect, it } from "vitest";

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  APPROVAL_MECHANISM,
  ASSERTION_PRODUCERS,
  PRODUCER_STATUS,
  buildMaintenanceProofCoverage,
  buildProducedProofDocuments,
  resolveBaselineApproval,
} from "./maintenance-proof-producers.mjs";
import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

function replicaContext({ replicaUnits, canonicalUnits, canonicalSurfaceIds = ["CANON"] }) {
  return {
    root: "/nonexistent",
    target: {
      surfaceId: "SOME_REPLICA",
      canonicalSurfaceIds,
      deliveryTargets: ["app-bundle"],
      fileBindings: [],
    },
    surfaceUnits: replicaUnits,
    canonicalUnits,
    censusUnitById: new Map(canonicalUnits.map((unit) => [unit.id, unit])),
  };
}

let coverage;

beforeAll(async () => {
  // Bound-test execution is exercised through the CLI and through the injected
  // contexts below. Running 254 suites inside this unit suite would add minutes
  // for no additional coverage.
  coverage = await buildMaintenanceProofCoverage({ executeBoundTests: false });
}, 300_000);

describe("maintenance proof coverage", () => {
  it("covers every assertion of every maintenance surface with no silent omission", () => {
    expect(coverage.surfaceCount).toBe(22);
    expect(coverage.assertionCount).toBe(72);
    expect(coverage.producedAssertions + coverage.failedAssertions + coverage.blockedAssertions)
      .toBe(coverage.assertionCount);
    for (const row of coverage.assertions) {
      expect(Object.values(PRODUCER_STATUS)).toContain(row.status);
      if (row.status !== PRODUCER_STATUS.PRODUCED) {
        // Nothing may be merely absent. A non-producing assertion always says
        // why and who can clear it.
        expect(row.reason || row.summary, `${row.surfaceId}/${row.assertion}`).toBeTruthy();
      }
      if (row.status === PRODUCER_STATUS.BLOCKED) {
        expect(row.owner, `${row.surfaceId}/${row.assertion}`).toBeTruthy();
        expect(row.missingInput, `${row.surfaceId}/${row.assertion}`).toBeTruthy();
      }
    }
  });

  it("registers a producer for every assertion the class policies can require", () => {
    for (const row of coverage.assertions) {
      expect(ASSERTION_PRODUCERS[row.assertion], row.assertion).toBeTypeOf("function");
    }
  });

  it("reports the achieved count rather than forcing 22 of 22", () => {
    // No surface reaches a complete emittable set. The earlier claim that
    // LEGACY_MERCHANT_CATEGORY_MAP was complete rested on an app-bundle delivery
    // pass that inspected no generated artifact, and is withdrawn.
    expect(coverage.receiptIssuableSurfaces).toBe(0);
    expect(coverage.bundleIssuable).toBe(false);
    expect(coverage.bundleAtomicityNote).toMatch(/every assertion/i);
    expect(coverage.producedAssertions).toBeGreaterThan(0);
    expect(coverage.producedAssertions).toBeLessThan(coverage.assertionCount);
  });

  it("emits proof documents only for assertions that actually verified", () => {
    const documents = buildProducedProofDocuments({
      coverage,
      observedAt: "2026-09-05T00:00:00.000Z",
    });
    expect(documents).toHaveLength(coverage.emittableAssertions);
    expect(coverage.emittableAssertions).toBeLessThanOrEqual(coverage.producedAssertions);
    for (const document of documents) {
      expect(document.body.result).toBe("PASS");
      const { artifactHash, ...base } = document.body;
      // The evidence body is self-hashed, exactly as the proof bridge demands.
      expect(artifactHash).toBe(sha256Canonical(base));
      expect(document.body.targetSetHash).toBe(coverage.targetSetHash);
      expect(document.body.summary.length).toBeGreaterThan(1);
      expect(document.body.verifier.length).toBeGreaterThan(1);
    }
    const producedKeys = new Set(documents.map((doc) => `${doc.surfaceId} ${doc.assertion}`));
    for (const row of coverage.assertions) {
      if (row.status !== PRODUCER_STATUS.PRODUCED || row.requiresHumanAttribution) {
        expect(producedKeys.has(`${row.surfaceId} ${row.assertion}`)).toBe(false);
      }
    }
  });

  it("fails the approval families at a commit ahead of the released baseline", () => {
    // This branch is ahead of origin/main, so its config inputs have not been
    // through the authorized change process. Anything other than a failure here
    // would mean the check is comparing the working tree to itself.
    const producedBy = {};
    for (const row of coverage.assertions) {
      if (row.status === PRODUCER_STATUS.PRODUCED) {
        producedBy[row.assertion] = (producedBy[row.assertion] || 0) + 1;
      }
    }
    expect(producedBy.CANONICAL_RECORD_IDENTITY_PARITY).toBe(2);
    expect(producedBy.CANONICAL_RECORD_VALUE_PARITY).toBe(2);
    expect(producedBy.APPROVED_CONFIG_HASH).toBeUndefined();
    expect(producedBy.CANONICAL_INPUT_HASH).toBeUndefined();
  });

  it("blocks bound-test assertions when the bound tests were not executed", () => {
    // Never a pass by default. A test binding that nobody ran proves nothing.
    const testRows = coverage.assertions.filter((row) =>
      row.assertion === "DETERMINISTIC_TEST" || row.assertion === "DERIVATION_TEST");
    expect(testRows.length).toBeGreaterThan(0);
    for (const row of testRows) {
      expect(row.status, row.surfaceId).toBe(PRODUCER_STATUS.BLOCKED);
      expect(row.reason).toMatch(/not executed/);
    }
  });

  it("resolves delivery locally where it can and leaves the rest unresolved", () => {
    const delivery = coverage.assertions.filter((row) =>
      row.assertion === "DELIVERY_PARITY" || row.assertion === "ASSET_DELIVERY_PARITY");
    expect(delivery.length).toBe(22);
    // Every delivery obligation is currently unresolved: the only destination
    // with a committed generated artifact is pages, and no surface delivers
    // exclusively there.
    expect(delivery.every((row) => row.status === PRODUCER_STATUS.BLOCKED)).toBe(true);
    for (const row of delivery) {
      expect(row.owner, row.surfaceId).toBeTruthy();
      expect(row.missingInput, row.surfaceId).toBeTruthy();
    }
  });

  it("names the authorized baseline it compared against", () => {
    expect(coverage.approvedBaseline.ref).toBe("origin/main");
    expect(coverage.approvedBaseline.commit).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe("rejections the plan requires", () => {
  function approvalContext(baseline, fileBindings) {
    return {
      root: process.cwd(),
      baseline,
      target: {
        surfaceId: "SOME_SURFACE",
        maintainedValueHash: HASH_A,
        canonicalSurfaceIds: [],
        deliveryTargets: [],
        fileBindings,
      },
    };
  }

  function baselineOf(blobs) {
    return {
      ref: "origin/main",
      commit: "f".repeat(40),
      readBlob: (relativePath) => (Object.hasOwn(blobs, relativePath)
        ? Buffer.from(blobs[relativePath])
        : null),
    };
  }

  it("compares against the authorized baseline, not against the file it just read", () => {
    // The non-circularity regression. An earlier version read the current files
    // to build the bindings and then re-read the same files to verify them, so
    // it could only ever pass. Here the bytes on disk are irrelevant: the
    // baseline decides.
    const approved = ASSERTION_PRODUCERS.APPROVED_CONFIG_HASH(approvalContext(
      baselineOf({ "config.json": "approved" }),
      [{ relativePath: "config.json", bytesHash: sha256Canonical("x") }],
    ));
    expect(approved.status).toBe(PRODUCER_STATUS.FAILED);
    expect(approved.summary).toMatch(/differ from the approved baseline/);
  });

  it("holds integrity but blocks on approval when no approval record covers the baseline", () => {
    // Resolving a ref and reading its blobs is integrity, not approval. It
    // proves neither that those bytes passed review or CI, nor that the ref is
    // the deployed baseline, so the approval assertion stays blocked and the
    // integrity result is reported alongside it.
    const bytes = "approved contents";
    const outcome = ASSERTION_PRODUCERS.APPROVED_CONFIG_HASH(approvalContext(
      baselineOf({ "config.json": bytes }),
      [{ relativePath: "config.json", bytesHash: sha256Bytes(Buffer.from(bytes)) }],
    ));
    expect(outcome.status).toBe(PRODUCER_STATUS.BLOCKED);
    expect(outcome.reason).toMatch(/byte-identical/);
    expect(outcome.reason).toMatch(/approval does not follow from it/);
    expect(outcome.owner).toBe("baseline-approval-authority");
  });

  it("refuses a local candidate file as approval provenance", () => {
    // A file anyone can write is a candidate, not provenance. A well-formed one
    // is recognised and reported, and still refused, because no validated
    // authoritative event stands behind it.
    const outcome = ASSERTION_PRODUCERS.APPROVED_CONFIG_HASH({
      ...approvalContext(
        baselineOf({ "config.json": "approved contents" }),
        [{ relativePath: "config.json", bytesHash: sha256Bytes(Buffer.from("approved contents")) }],
      ),
      baselineApproval: {
        approved: false,
        candidatePresent: true,
        reason: "CANDIDATE_NOT_VALIDATED: NO_VALIDATED_APPROVAL_MECHANISM_IS_WIRED",
      },
    });
    expect(outcome.status).toBe(PRODUCER_STATUS.BLOCKED);
    expect(outcome.reason).toMatch(/local candidate record/);
    expect(outcome.missingInput).toMatch(/validated authoritative approval/);
  });

  it("produces only once a validated approval covers that exact baseline", () => {
    const bytes = "approved contents";
    const outcome = ASSERTION_PRODUCERS.APPROVED_CONFIG_HASH({
      ...approvalContext(
        baselineOf({ "config.json": bytes }),
        [{ relativePath: "config.json", bytesHash: sha256Bytes(Buffer.from(bytes)) }],
      ),
      baselineApproval: {
        approved: true,
        approvedBy: "repository-owner",
        approvedAt: "2026-09-05T00:00:00.000Z",
        scope: "ALL_MAINTENANCE_SURFACES",
      },
    });
    expect(outcome.status).toBe(PRODUCER_STATUS.PRODUCED);
    // Unchanged bytes renew cheaply once approved: no fresh human approval is
    // demanded for a cycle in which nothing changed.
    expect(outcome.summary).toMatch(/Approval recorded by repository-owner/);
  });

  it("rejects an input absent from the approved baseline", () => {
    const outcome = ASSERTION_PRODUCERS.APPROVED_CONFIG_HASH(approvalContext(
      baselineOf({}),
      [{ relativePath: "brand-new.json", bytesHash: HASH_B }],
    ));
    expect(outcome.status).toBe(PRODUCER_STATUS.FAILED);
    expect(outcome.summary).toMatch(/absent from the approved baseline/);
  });

  it("blocks when no authorized baseline resolves at all", () => {
    const outcome = ASSERTION_PRODUCERS.APPROVED_CONFIG_HASH(approvalContext(null, []));
    expect(outcome.status).toBe(PRODUCER_STATUS.BLOCKED);
    expect(outcome.owner).toBe("release-and-deployment-owner");
  });

  it("rejects an orphan replica whose canonical target does not resolve", () => {
    const outcome = ASSERTION_PRODUCERS.CANONICAL_RECORD_IDENTITY_PARITY(replicaContext({
      replicaUnits: [{
        id: "cu:replica",
        role: "REPLICA",
        entityPath: "$/orphan",
        canonicalUnitId: "cu:missing",
        semanticIdentityHash: HASH_A,
        valueHash: HASH_A,
      }],
      canonicalUnits: [],
    }));
    expect(outcome.status).toBe(PRODUCER_STATUS.FAILED);
    expect(outcome.summary).toMatch(/do not resolve a canonical counterpart/);
  });

  it("rejects a replica whose canonical target has a different identity", () => {
    // Resolving *an* identity is not enough. Pointing at a canonical unit that
    // means something else is how a replica quietly starts mirroring the wrong
    // thing.
    const outcome = ASSERTION_PRODUCERS.CANONICAL_RECORD_IDENTITY_PARITY(replicaContext({
      replicaUnits: [{
        id: "cu:replica",
        role: "REPLICA",
        entityPath: "$/drifted",
        canonicalUnitId: "cu:canon",
        semanticIdentityHash: HASH_A,
        valueHash: HASH_A,
      }],
      canonicalUnits: [{
        id: "cu:canon",
        role: "CANONICAL_DETERMINISTIC",
        semanticIdentityHash: HASH_B,
        valueHash: HASH_A,
      }],
    }));
    expect(outcome.status).toBe(PRODUCER_STATUS.FAILED);
    expect(outcome.summary).toMatch(/IDENTITY_DIVERGED/);
  });

  it("rejects a replica whose value diverges from canonical", () => {
    const outcome = ASSERTION_PRODUCERS.CANONICAL_RECORD_VALUE_PARITY(replicaContext({
      replicaUnits: [{
        id: "cu:replica",
        role: "REPLICA",
        entityPath: "$/stale",
        canonicalUnitId: "cu:canon",
        semanticIdentityHash: HASH_A,
        valueHash: HASH_A,
      }],
      canonicalUnits: [{
        id: "cu:canon",
        role: "CANONICAL_DETERMINISTIC",
        semanticIdentityHash: HASH_A,
        valueHash: HASH_B,
      }],
    }));
    expect(outcome.status).toBe(PRODUCER_STATUS.FAILED);
    expect(outcome.summary).toMatch(/diverge in value/);
  });

  it("never asserts delivery it cannot observe", () => {
    const remote = ASSERTION_PRODUCERS.DELIVERY_PARITY({
      target: { surfaceId: "S" },
      deliveryBinding: {
        allResolved: false,
        allOk: false,
        unresolved: ["d1", "runtime-config"],
        destinations: [],
        problems: [],
      },
    });
    expect(remote.status).toBe(PRODUCER_STATUS.BLOCKED);
    expect(remote.reason).toMatch(/d1, runtime-config/);
    expect(remote.owner).toBe("release-and-deployment-owner");
  });

  it("fails delivery when a locally observable destination is actually broken", () => {
    const outcome = ASSERTION_PRODUCERS.DELIVERY_PARITY({
      target: { surfaceId: "S" },
      deliveryBinding: {
        allResolved: true,
        allOk: false,
        unresolved: [],
        destinations: [{ destination: "pages", resolved: true, ok: false }],
        problems: ["site/data/catalog.json:MIRROR_DIVERGED"],
      },
    });
    expect(outcome.status).toBe(PRODUCER_STATUS.FAILED);
    expect(outcome.summary).toMatch(/MIRROR_DIVERGED/);
  });

  it("blocks a bound-test assertion with no derivable test", () => {
    const outcome = ASSERTION_PRODUCERS.DETERMINISTIC_TEST({
      target: { surfaceId: "S" },
      testBinding: { bound: false, testFiles: [] },
    });
    expect(outcome.status).toBe(PRODUCER_STATUS.BLOCKED);
    expect(outcome.owner).toBe("catalog-contract-owner");
  });

  it("fails a bound-test assertion when a bound test failed", () => {
    const outcome = ASSERTION_PRODUCERS.DETERMINISTIC_TEST({
      target: { surfaceId: "S" },
      testBinding: { bound: true, testFiles: ["a.test.js"] },
      testResults: {
        ran: true,
        byFile: new Map([["a.test.js", { passed: false, testCount: 3 }]]),
      },
      inputSetHash: HASH_A,
    });
    expect(outcome.status).toBe(PRODUCER_STATUS.FAILED);
    expect(outcome.summary).toMatch(/failed/);
  });

  it("passes a bound-test assertion only with a result for every bound file", () => {
    const missing = ASSERTION_PRODUCERS.DETERMINISTIC_TEST({
      target: { surfaceId: "S" },
      testBinding: { bound: true, testFiles: ["a.test.js", "b.test.js"] },
      testResults: {
        ran: true,
        byFile: new Map([
          ["a.test.js", { passed: true, testCount: 3 }],
          ["b.test.js", { passed: true, testCount: 2 }],
        ]),
      },
      inputSetHash: HASH_A,
    });
    expect(missing.status).toBe(PRODUCER_STATUS.PRODUCED);

    const absent = ASSERTION_PRODUCERS.DETERMINISTIC_TEST({
      target: { surfaceId: "S" },
      testBinding: { bound: true, testFiles: ["a.test.js", "b.test.js"] },
      testResults: {
        ran: true,
        byFile: new Map([
          ["a.test.js", { passed: true, testCount: 3 }],
          ["c.test.js", { passed: true, testCount: 1 }],
        ]),
      },
      inputSetHash: HASH_A,
    });
    expect(absent.status).toBe(PRODUCER_STATUS.FAILED);

    const complete = ASSERTION_PRODUCERS.DETERMINISTIC_TEST({
      target: { surfaceId: "S" },
      testBinding: { bound: true, testFiles: ["a.test.js"] },
      testResults: { ran: true, byFile: new Map([["a.test.js", { passed: true, testCount: 3 }]]) },
      inputSetHash: HASH_A,
    });
    expect(complete.status).toBe(PRODUCER_STATUS.PRODUCED);
    // The pass is bound to the exact inputs it was run against.
    expect(complete.summary).toContain(HASH_A.slice(0, 12));
  });

  it("fails a bound-test assertion whose input closure is not proven complete", () => {
    // The producer carries the closure through, so an unresolved dependency
    // blocks certification rather than being absorbed into the digest.
    const context = {
      target: { surfaceId: "S" },
      testBinding: { bound: true, testFiles: ["a.test.js"] },
      testResults: { ran: true, byFile: new Map([["a.test.js", { passed: true, testCount: 3 }]]) },
      inputSetHash: HASH_A,
    };
    const unproven = ASSERTION_PRODUCERS.DETERMINISTIC_TEST({
      ...context,
      inputClosure: {
        closureComplete: false,
        unresolvedCount: 1,
        unresolved: ["src/a.js -> ./missing.js"],
        truncated: false,
        transitiveCount: 9,
      },
    });
    expect(unproven.status).toBe(PRODUCER_STATUS.FAILED);
    expect(unproven.summary).toMatch(/not proven complete/);

    const proven = ASSERTION_PRODUCERS.DETERMINISTIC_TEST({
      ...context,
      inputClosure: { closureComplete: true, unresolvedCount: 0, unresolved: [], truncated: false, transitiveCount: 9 },
    });
    expect(proven.status).toBe(PRODUCER_STATUS.PRODUCED);
    expect(proven.summary).toContain("9 proven input file(s)");
  });

  it("fails a bound-test assertion whose inputs moved while the suite ran", () => {
    // The producer carries the post-run hash through; without it a pass is
    // attributed to the inputs as they stood when the run started.
    const context = {
      target: { surfaceId: "S" },
      testBinding: { bound: true, testFiles: ["a.test.js"] },
      testResults: { ran: true, byFile: new Map([["a.test.js", { passed: true, testCount: 3 }]]) },
      inputSetHash: HASH_A,
    };
    expect(ASSERTION_PRODUCERS.DETERMINISTIC_TEST({ ...context, inputSetHashAfterRun: HASH_A }).status)
      .toBe(PRODUCER_STATUS.PRODUCED);
    const drifted = ASSERTION_PRODUCERS.DETERMINISTIC_TEST({
      ...context,
      inputSetHashAfterRun: HASH_B,
    });
    expect(drifted.status).toBe(PRODUCER_STATUS.FAILED);
    expect(drifted.summary).toMatch(/changed while the tests were running/);
  });

  it("never infers an editorial approval from unchanged bytes", () => {
    for (const assertion of ["APPROVED_ARTIFACT_HASH", "SCHEDULED_REVIEW"]) {
      const outcome = ASSERTION_PRODUCERS[assertion]({ target: { surfaceId: "S" } });
      expect(outcome.status, assertion).toBe(PRODUCER_STATUS.BLOCKED);
      expect(outcome.owner, assertion).toBe("named-editorial-approver");
    }
    // The distinction the plan insists on: an already approved artifact's
    // integrity is machine-checkable, but which artifact was approved is not.
    // Delivery parity on an editorial surface may well pass on the machine side;
    // the approval assertions specifically must stay blocked.
    const approvalRows = coverage.assertions.filter((row) =>
      ["ADOPTED_BASELINE_INTEGRITY", "SCHEDULED_MACHINE_EVALUATION"].includes(row.assertion));
    expect(approvalRows.length).toBeGreaterThan(0);
    expect(approvalRows.every((row) => row.status === PRODUCER_STATUS.BLOCKED)).toBe(true);
  });

  it("never invents a reviewer identity for a machine-verified assertion", () => {
    // Machine classes carry no reviewer or approver at all. Emitting one would be
    // an invented identity, and the proof bridge rejects proofs that carry
    // approval roles a class does not require.
    const documents = buildProducedProofDocuments({
      coverage,
      observedAt: "2026-09-05T00:00:00.000Z",
    });
    for (const document of documents) {
      expect(Object.keys(document.body)).not.toContain("reviewer");
      expect(Object.keys(document.body)).not.toContain("approval");
    }
    // A machine check can pass on a class whose policy demands human
    // attribution on every proof. Those never become proof documents, because
    // this session cannot supply a reviewer or an approver.
    const emitted = coverage.assertions.filter((row) =>
      row.status === PRODUCER_STATUS.PRODUCED && !row.requiresHumanAttribution);
    expect(emitted.every((row) => row.reviewerApproverRequired === false)).toBe(true);
    expect(coverage.humanAttributionRequiredAssertions).toBe(
      coverage.producedAssertions - coverage.emittableAssertions,
    );
  });

  it("blocks rather than fails a replica surface the census exposes no replica unit for", () => {
    const outcome = ASSERTION_PRODUCERS.CANONICAL_RECORD_IDENTITY_PARITY(replicaContext({
      replicaUnits: [{ id: "cu:d", role: "DERIVED", semanticIdentityHash: HASH_A, valueHash: HASH_A }],
      canonicalUnits: [],
    }));
    expect(outcome.status).toBe(PRODUCER_STATUS.BLOCKED);
    expect(outcome.owner).toBe("catalog-contract-owner");
  });

  it("asset integrity never stands on bytes alone", () => {
    for (const assertion of ["ASSET_IDENTITY", "ASSET_SOURCE_APPROVAL"]) {
      const outcome = ASSERTION_PRODUCERS[assertion]({ target: { surfaceId: "CARD_ART" } });
      expect(outcome.status, assertion).toBe(PRODUCER_STATUS.BLOCKED);
      expect(outcome.owner, assertion).toBe("catalog-asset-approver");
    }
  });
});

describe("approval provenance is fail-closed", () => {
  it("declares that no validated approval mechanism is wired", () => {
    expect(APPROVAL_MECHANISM.available).toBe(false);
    expect(APPROVAL_MECHANISM.reason).toBeTruthy();
  });

  it("refuses a hand-written candidate with an invented actor and a bogus date", async () => {
    // The exact September 5 probe. This previously returned approved: true.
    const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), "approval-probe-"));
    try {
      await fs.promises.mkdir(path.join(directory, "catalog"), { recursive: true });
      await fs.promises.writeFile(
        path.join(directory, "catalog/approved-baselines.json"),
        JSON.stringify({
          approvals: [{
            baselineCommit: "a".repeat(40),
            scope: "ALL_MAINTENANCE_SURFACES",
            approvedBy: "invented-actor",
            approvedAt: "not-a-date",
          }],
        }),
      );
      const outcome = resolveBaselineApproval(
        directory,
        { ref: "origin/main", commit: "a".repeat(40) },
        "ANY_SURFACE",
      );
      expect(outcome.approved).toBe(false);
      expect(outcome.candidatePresent).toBe(true);
      expect(outcome.reason).toMatch(/CANDIDATE_NOT_VALIDATED/);
    } finally {
      await fs.promises.rm(directory, { recursive: true, force: true });
    }
  });

  it("reports no candidate at all when the file is absent", async () => {
    const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), "approval-empty-"));
    try {
      expect(resolveBaselineApproval(directory, { ref: "origin/main", commit: "b".repeat(40) }, "S"))
        .toEqual({ approved: false, reason: "NO_APPROVAL_RECORD_FILE" });
    } finally {
      await fs.promises.rm(directory, { recursive: true, force: true });
    }
  });
});
