import { beforeAll, describe, expect, it } from "vitest";

import {
  ASSERTION_PRODUCERS,
  LOCALLY_OBSERVABLE_DESTINATIONS,
  PRODUCER_STATUS,
  buildMaintenanceProofCoverage,
  buildProducedProofDocuments,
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

beforeAll(() => {
  coverage = buildMaintenanceProofCoverage();
}, 180_000);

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
    expect(documents).toHaveLength(coverage.producedAssertions);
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
      if (row.status !== PRODUCER_STATUS.PRODUCED) {
        expect(producedKeys.has(`${row.surfaceId} ${row.assertion}`)).toBe(false);
      }
    }
  });

  it("produces only the replica-parity family at this commit", () => {
    // The approval families correctly fail here: this branch is ahead of the
    // released baseline, so its config inputs have not been through the
    // authorized change process yet. Anything else would mean the check is
    // comparing the working tree to itself.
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
    expect(coverage.producedAssertions).toBe(4);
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

  it("passes only when current bytes are identical to the approved baseline", () => {
    const bytes = "approved contents";
    const outcome = ASSERTION_PRODUCERS.APPROVED_CONFIG_HASH(approvalContext(
      baselineOf({ "config.json": bytes }),
      [{ relativePath: "config.json", bytesHash: sha256Bytes(Buffer.from(bytes)) }],
    ));
    expect(outcome.status).toBe(PRODUCER_STATUS.PRODUCED);
    // Unchanged bytes renew cheaply. That is the point: no fresh human approval
    // is demanded for a cycle in which nothing changed.
    expect(outcome.summary).toMatch(/byte-identical to the approved baseline/);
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
      target: { surfaceId: "S", deliveryTargets: ["app-bundle", "d1", "runtime-config"] },
    });
    expect(remote.status).toBe(PRODUCER_STATUS.BLOCKED);
    expect(remote.reason).toMatch(/d1, runtime-config/);
    expect(remote.owner).toBe("release-and-deployment-owner");

    // Even when every destination is locally observable, there is no declared
    // binding saying which artifact carries the surface, so nothing is asserted.
    const local = ASSERTION_PRODUCERS.DELIVERY_PARITY({
      target: { surfaceId: "S", deliveryTargets: [...LOCALLY_OBSERVABLE_DESTINATIONS] },
    });
    expect(local.status).toBe(PRODUCER_STATUS.BLOCKED);
    expect(local.owner).toBe("catalog-contract-owner");
  });

  it("never infers an editorial approval from unchanged bytes", () => {
    for (const assertion of ["APPROVED_ARTIFACT_HASH", "SCHEDULED_REVIEW"]) {
      const outcome = ASSERTION_PRODUCERS[assertion]({ target: { surfaceId: "S" } });
      expect(outcome.status, assertion).toBe(PRODUCER_STATUS.BLOCKED);
      expect(outcome.owner, assertion).toBe("named-editorial-approver");
    }
    // The distinction the plan insists on: continued integrity of an already
    // approved artifact is machine-checkable, but which artifact was approved is
    // not, so the approval assertions stay blocked.
    const editorialRows = coverage.assertions
      .filter((row) => row.maintenanceClass === "EDITORIAL_OR_BUSINESS");
    expect(editorialRows.length).toBeGreaterThan(0);
    expect(editorialRows.every((row) => row.status === PRODUCER_STATUS.BLOCKED)).toBe(true);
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
    const machineRows = coverage.assertions.filter((row) => row.status === PRODUCER_STATUS.PRODUCED);
    expect(machineRows.every((row) => row.reviewerApproverRequired === false)).toBe(true);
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
