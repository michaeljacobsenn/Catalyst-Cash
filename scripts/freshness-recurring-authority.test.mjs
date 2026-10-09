// Recurring scheduling must read the registry, not replace it.
//
// The reproduced defect: `--recurring` synchronised the synthetic fixture
// manifest before resolving policy. `syncManifest` deactivates every source
// absent from the manifest it is given and upserts the surfaces it carries, so
// a state with a real active source on a three-day cadence came out of the call
// with that source inactive and the synthetic Apple surface active on seven —
// and the "runtime-derived" policy then read back exactly what the call had
// just imposed.
//
// Two further paths matter and are covered here. The executor re-synchronised
// the same synthetic manifest on every execution, so fixing only the first call
// would leave the authority rewritten a moment later. And the default executor
// refreshed the Apple record whatever source was selected, so work selected for
// one source was performed against another.
//
// Every fixture below is built through the runtime's own `syncManifest` as an
// explicit, disposable setup step — which is the only place synthetic registry
// initialization belongs.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { budgetState } from "./freshness-budget-ledger.mjs";
import { readExecutionJournal } from "./freshness-execution-journal.mjs";
import { openIntegrationState } from "./freshness-a5-integration.mjs";
import { recurringPoliciesFromRuntime } from "./freshness-recurring-schedule.mjs";
import { syntheticAppleCardSource } from "./apple-card-connected-capture.mjs";
import { loadDurableRuntime } from "./apple-card-durable-lifecycle.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENTRY = path.join(HERE, "freshness-a5-integration.mjs");
const temporaryDirectories = [];
let runtime;

const CADENCE = 3;
const FIXTURE_SOURCE = "established-fixture-source";
const FIXTURE_SURFACE = "ESTABLISHED_FIXTURE_SURFACE";
const RECURRING_NOW = "2026-09-09T12:00:00.000Z";

function workspace(prefix) {
  const created = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  temporaryDirectories.push(created);
  return { base: created, stateRoot: path.join(created, "a3"), freshness: path.join(created, "freshness") };
}

function removeSealedTree(target) {
  let entries;
  try {
    fs.chmodSync(target, 0o700);
    entries = fs.readdirSync(target, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory() && !entry.isSymbolicLink()) removeSealedTree(path.join(target, entry.name));
  }
}

/**
 * A registry that already exists, with its own source, its own surface and a
 * cadence that is not the synthetic fixture's. This is deliberate disposable
 * fixture setup, done once, outside any recurring cycle.
 */
function seedEstablishedRegistry(space, { includeApple = false } = {}) {
  const opened = openIntegrationState({ runtime, stateRoot: space.stateRoot, lock: true });
  try {
    const surface = {
      surfaceId: FIXTURE_SURFACE,
      inventoryVersion: "fixture",
      inventoryHash: runtime.hashJson({ entries: ["fixture-entry"] }),
      inventoryCount: 1,
      evidenceClass: "FINANCIAL",
      maintenanceAdapter: "fixture-adapter",
      expansionCadenceDays: CADENCE,
      tightSlaDays: 1,
      slowSlaDays: 7,
      owner: "catalog-writer",
      lifecycleFields: [],
      sourcePolicy: { requiredOfficialSources: 1, officialOnly: true, allowSingleSourceException: false },
      classificationStatus: "MIGRATION_REQUIRED",
      active: true,
    };
    const scope = "fixture-scope";
    const fixtureSource = {
      ...syntheticAppleCardSource("https://www.apple.com/newsroom/", { sourceId: FIXTURE_SOURCE }),
      // Owned by the fixture surface, which is what gives the policy resolver a
      // cadence to read.
      facts: [{
        factId: scope,
        surfaceId: FIXTURE_SURFACE,
        assertions: [
          { field: "canonicalEntityId", operator: "IDENTITY", value: scope, unit: null, scope },
          { field: "amount", operator: "EQUALS", value: 100, unit: "USD", scope },
        ],
        requiredSourceRoles: ["PRIMARY"],
        lifecycleFields: [],
      }],
      metadata: { synthetic: true },
    };
    const manifest = {
      schemaVersion: 1,
      generatedAt: "2026-07-10T12:00:00.000Z",
      catalogVersion: "established-fixture",
      inventoryOriginHash: runtime.sha256Hex("fixture-inventory"),
      surfaceContractHash: runtime.sha256Hex("fixture-contract"),
      componentCensusHash: runtime.sha256Hex("fixture-census"),
      componentsDiscovered: 1,
      surfaces: [surface],
      sources: [fixtureSource],
    };
    opened.ledger.syncManifest(manifest);
    void includeApple;
  } finally {
    opened.close();
  }
}

function registrySnapshot(space) {
  const opened = openIntegrationState({ runtime, stateRoot: space.stateRoot, lock: false });
  try {
    return {
      sources: opened.ledger.db.prepare("SELECT source_id, active FROM sources ORDER BY source_id").all()
        .map((row) => ({ sourceId: row.source_id, active: Number(row.active) })),
      surfaces: opened.ledger.db
        .prepare("SELECT surface_id, active, manifest_json FROM surfaces ORDER BY surface_id").all()
        .map((row) => ({
          surfaceId: row.surface_id,
          active: Number(row.active),
          cadenceDays: JSON.parse(row.manifest_json).expansionCadenceDays,
        })),
      events: opened.ledger.listEvents({ statuses: ["PENDING", "CLAIMED", "ACKNOWLEDGED"] }).length,
      captureReceipts: Number(opened.ledger.db
        .prepare("SELECT COUNT(*) AS count FROM candidate_capture_receipts").get().count),
    };
  } finally {
    opened.close();
  }
}

function recurringCycle(space, { now = RECURRING_NOW, args = [] } = {}) {
  // One `--recurring-now` only: the entry reads the first occurrence of a flag,
  // so appending an override would silently keep the default.
  const run = spawnSync(process.execPath, [ENTRY,
    "--state-root", space.stateRoot, "--freshness", space.freshness,
    "--recurring", "--recurring-now", now,
    "--cycle-clock", "2026-07-10T18:00:00.000Z",
    "--fixture", JSON.stringify({ "catch-all": "2.25" }),
    ...args,
  ], { cwd: HERE, encoding: "utf8", timeout: 240_000 });
  const head = run.stdout.split("\nQUEUED FRESHNESS CYCLE")[0].trim();
  return {
    status: run.status,
    stderr: run.stderr,
    result: head.startsWith("{") ? JSON.parse(head) : null,
  };
}

beforeAll(async () => {
  runtime = await loadDurableRuntime();
}, 180_000);

afterAll(() => {
  for (const created of temporaryDirectories) {
    removeSealedTree(created);
    fs.rmSync(created, { recursive: true, force: true });
  }
});

describe("recurring scheduling reads established authority without rewriting it", () => {
  let space;
  let before;
  let run;

  beforeAll(() => {
    space = workspace("recurring-authority-");
    seedEstablishedRegistry(space);
    before = registrySnapshot(space);
    run = recurringCycle(space);
  }, 240_000);

  it("leaves the established registry exactly as it found it", () => {
    const after = registrySnapshot(space);
    expect(after.sources).toEqual(before.sources);
    expect(after.surfaces).toEqual(before.surfaces);
    // The pre-existing source is still active and its cadence is still its own.
    expect(before.sources).toEqual([{ sourceId: FIXTURE_SOURCE, active: 1 }]);
    expect(after.surfaces).toEqual([
      { surfaceId: FIXTURE_SURFACE, active: 1, cadenceDays: CADENCE },
    ]);
  });

  it("resolves cadence from the registry rather than from a fixture default", () => {
    const opened = openIntegrationState({ runtime, stateRoot: space.stateRoot, lock: false });
    try {
      const resolved = recurringPoliciesFromRuntime({ ledger: opened.ledger });
      expect(resolved.policies.map((policy) => policy.sourceId)).toEqual([FIXTURE_SOURCE]);
      expect(resolved.policies[0].cadenceDays).toBe(CADENCE);
      expect(resolved.policies[0].surfaceId).toBe(FIXTURE_SURFACE);
    } finally {
      opened.close();
    }
  });

  it("refuses a source it cannot execute before reserving or requesting anything", () => {
    // The bounded implementation performs one record's capture. A policy for
    // any other source is refused, and the refusal precedes the ledger.
    expect(run.result.executorCalls).toBe(0);
    expect(run.result.unsupported.map((entry) => entry.sourceId)).toEqual([FIXTURE_SOURCE]);
    expect(run.result.needsReconciliation).toBe(true);
    const after = registrySnapshot(space);
    expect(after.captureReceipts).toBe(0);
    const budget = budgetState({ directory: space.freshness, limit: { daily: 10, monthly: 100 }, now: Date.now() });
    expect(budget.outstanding).toBe(0);
    expect(budget.spent).toBe(0);
    expect(readExecutionJournal(space.freshness).attempts).toEqual([]);
  });

  it("leaves incident state untouched", () => {
    expect(registrySnapshot(space).events).toBe(before.events);
  });
});

describe("the executor is bound to the source that was selected", () => {
  it("executes the supported source and never re-imposes the fixture manifest", () => {
    const space = workspace("recurring-supported-");
    // Explicit disposable fixture setup, outside the recurring cycle.
    const seed = spawnSync(process.execPath, [ENTRY,
      "--state-root", space.stateRoot, "--freshness", space.freshness,
      "--seed-synthetic-registry",
    ], { cwd: HERE, encoding: "utf8", timeout: 240_000 });
    expect(seed.status).toBe(0);
    const before = registrySnapshot(space);
    expect(before.sources.some((row) => row.active === 1)).toBe(true);

    const run = recurringCycle(space);
    expect(run.status).toBe(0);
    expect(run.result.executorCalls).toBe(1);
    expect(run.result.unsupported).toEqual([]);

    const after = registrySnapshot(space);
    // Execution must not rewrite the registry it was scheduled from.
    expect(after.sources).toEqual(before.sources);
    expect(after.surfaces).toEqual(before.surfaces);
    expect(after.captureReceipts).toBe(1);
    const claims = readExecutionJournal(space.freshness).attempts;
    expect(claims).toHaveLength(1);
    expect(claims[0].status).toBe("SETTLED");
    // Settled from what was measured, not from the estimate.
    expect(claims[0].cost).toBe(1);
    // The identity that ran names the source that was selected.
    expect(claims[0].requestId.startsWith(run.result.queue.candidates[0].id)).toBe(true);
  }, 240_000);

  it("keeps A, replay A, B, replay B distinct across occurrences", () => {
    const space = workspace("recurring-occurrences-");
    spawnSync(process.execPath, [ENTRY, "--state-root", space.stateRoot,
      "--freshness", space.freshness, "--seed-synthetic-registry"],
    { cwd: HERE, encoding: "utf8", timeout: 240_000 });

    const a = recurringCycle(space);
    expect(a.result.executorCalls).toBe(1);
    const replayA = recurringCycle(space);
    expect(replayA.result.executorCalls).toBe(0);
    expect(replayA.result.alreadyExecutedIds).toHaveLength(1);

    // A later occurrence of the same policy: one cadence period on, read from
    // the registry rather than assumed.
    const opened = openIntegrationState({ runtime, stateRoot: space.stateRoot, lock: false });
    let cadenceDays;
    try {
      cadenceDays = recurringPoliciesFromRuntime({ ledger: opened.ledger }).policies[0].cadenceDays;
    } finally {
      opened.close();
    }
    const later = new Date(Date.parse(RECURRING_NOW) + cadenceDays * 86_400_000).toISOString();
    const b = recurringCycle(space, { now: later });
    expect(b.result.executorCalls).toBe(1);
    const replayB = recurringCycle(space, { now: later });
    expect(replayB.result.executorCalls).toBe(0);

    const claims = readExecutionJournal(space.freshness).attempts;
    expect(claims.filter((entry) => entry.status === "SETTLED")).toHaveLength(2);
    expect(new Set(claims.map((entry) => entry.requestId)).size).toBe(2);
    expect(budgetState({ directory: space.freshness, limit: { daily: 10, monthly: 100 }, now: Date.now() })
      .spent).toBe(2);
  }, 300_000);
});

describe("the unresolved-policy refusal reports real durable state", () => {
  it("does not claim pending accounting is empty without reading it", () => {
    const space = workspace("recurring-unresolved-");
    // A source with no surface ownership cannot resolve a cadence.
    const opened = openIntegrationState({ runtime, stateRoot: space.stateRoot, lock: true });
    try {
      // A source with no fact binding owns no surface, so no cadence can be
      // read for it and the policy is unresolvable.
      opened.ledger.syncManifest({
        schemaVersion: 1,
        generatedAt: "2026-07-10T12:00:00.000Z",
        catalogVersion: "unresolved-fixture",
        inventoryOriginHash: runtime.sha256Hex("u-inventory"),
        surfaceContractHash: runtime.sha256Hex("u-contract"),
        componentCensusHash: runtime.sha256Hex("u-census"),
        componentsDiscovered: 1,
        surfaces: [{
          surfaceId: "UNRESOLVED_SURFACE", inventoryVersion: "fixture",
          inventoryHash: runtime.hashJson({ entries: ["x"] }), inventoryCount: 1,
          evidenceClass: "FINANCIAL", maintenanceAdapter: "a", expansionCadenceDays: 5,
          tightSlaDays: 1, slowSlaDays: 7, owner: "catalog-writer", lifecycleFields: [],
          sourcePolicy: { requiredOfficialSources: 1, officialOnly: true, allowSingleSourceException: false },
          classificationStatus: "MIGRATION_REQUIRED", active: true,
        }],
        sources: [syntheticAppleCardSource("https://www.apple.com/newsroom/", { sourceId: "unresolved-source" })],
      });
    } finally {
      opened.close();
    }
    const run = recurringCycle(space);
    expect(run.result.executorCalls).toBe(0);
    expect(run.result.needsReconciliation).toBe(true);
    // `pending` is read from the journal and the ledger, so it is a fact about
    // this state rather than an empty shape the refusal made up.
    expect(run.result.pending).toBeDefined();
    expect(Object.keys(run.result.pending).sort())
      .toEqual(["orphanReservations", "settlementPending", "unknownSpend"]);
    expect(run.result.pendingSource).toBe("DURABLE");
  }, 240_000);
});
