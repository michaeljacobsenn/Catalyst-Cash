// Shared disposable state for the incident-completion suites.
//
// The surface checkpoints staged here are explicitly synthetic fixture setup,
// written through the lifecycle's existing `onAfterBegin` hook. The A3 cycle
// runs no surface maintenance adapter and none is claimed for it; the
// checkpoints exist so a maintenance-category row and, one cycle later, the
// exact published proof that answers it both exist in one disposable state.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { APPLE_CARD_PILOT } from "./apple-card-rewards-pilot.mjs";
import {
  openDurableState,
  runDurableRecordCycle,
  syncSyntheticDurableManifest,
} from "./apple-card-durable-lifecycle.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SURFACE_ID = "REWARDS_CATALOG_SYNTHETIC";
export const DAY_MS = 86_400_000;
// The scheduling clock the rest of the A5 suites pin, so a settled record stays
// settled and a replay is a replay rather than an expiry.
export const BEFORE_EXPIRY = "2026-07-10T18:00:00.000Z";

export const JUDGE_REQUEST = Object.freeze({
  actor: "catalog-maintenance-judge",
  disposition: "AUDIT_PASSED",
  resolutionCode: "SURFACE_CHECK_PASSED",
});

export const REPAIR_REQUEST = Object.freeze({
  actor: "catalog-maintenance-judge",
  disposition: "RECIPE_REPAIRED",
  resolutionCode: "SURFACE_ADAPTER_REPAIRED",
});

export const BASELINE_REQUEST = Object.freeze({
  reviewer: "catalog-daily-investigator",
  actor: "catalog-sole-writer",
  decision: "NO_MATERIAL_CHANGE",
  disposition: "VERIFIED_NO_MATERIAL_CHANGE",
  resolutionCode: "BASELINE_VERIFIED_NO_CHANGE",
  values: {},
});

const temporaryDirectories = [];

export function workspace(prefix) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  temporaryDirectories.push(base);
  return { base, stateRoot: path.join(base, "a3"), candidate: path.join(base, "candidate") };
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

export function cleanupWorkspaces() {
  for (const created of temporaryDirectories.splice(0)) {
    removeSealedTree(created);
    fs.rmSync(created, { recursive: true, force: true });
  }
}

export function listing(directory) {
  try {
    return fs.readdirSync(directory).sort();
  } catch {
    return [];
  }
}

export function age(target, days) {
  const when = new Date(Date.now() - days * DAY_MS);
  fs.utimesSync(target, when, when);
}

function sha256File(file) {
  try {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  } catch {
    return null;
  }
}

/** Every file under the gateway tree, by its exact contents. */
function gatewayContents(root, prefix = "") {
  const contents = {};
  for (const entry of listing(root)) {
    const target = path.join(root, entry);
    const relative = prefix ? `${prefix}/${entry}` : entry;
    const stat = fs.lstatSync(target);
    if (stat.isDirectory() && !stat.isSymbolicLink()) {
      Object.assign(contents, gatewayContents(target, relative));
    } else {
      contents[relative] = { mode: stat.mode & 0o777, sha256: sha256File(target) };
    }
  }
  return contents;
}

/**
 * What a preflight refusal must leave exactly as it found it.
 *
 * Contents, not shapes: the database file's digest, every column of every row
 * in the tables completion can reach, the ledger's own pin set, and the digest
 * and mode of every file under the gateway. An earlier version of this compared
 * the database's *length* and a handful of columns, which would have passed
 * while leases, payload stamps and packet bodies changed underneath it.
 */
export function durableFingerprint(state) {
  const db = state.ledger.db;
  const table = (name, order) => db.prepare(`SELECT * FROM ${name} ORDER BY ${order}`).all();
  return {
    database: sha256File(path.join(state.stateRoot, "catalog-control.sqlite")),
    events: table("events", "event_id"),
    packets: table("verified_packets", "event_id"),
    packetEvidence: table("verified_packet_evidence", "1, 2"),
    attempts: table("attempts", "attempt_id"),
    artifacts: table("artifacts", "sha256, name"),
    surfaceChecks: table("surface_checks", "check_id"),
    observations: table("observations", "observation_id"),
    pins: state.ledger.retentionPins(),
    gateway: gatewayContents(path.join(state.stateRoot, "gateway")),
  };
}

/**
 * One synthetic surface checkpoint, written and recorded while the attempt that
 * produced it is still running. Fixture authority, stated as such: the status is
 * supplied by the case, and the inventory it reports is the surface's own.
 */
export function stageSurfaceCheckpoint(state, status) {
  return ({ attemptId }) => {
    const surface = state.ledger.surfaceSnapshot(SURFACE_ID);
    const completedAt = new Date().toISOString();
    const written = state.publisher.writeArtifact(attemptId, "surface-check.json", {
      schemaVersion: 1,
      attemptId,
      surfaceId: surface.surfaceId,
      inventory: { entries: [APPLE_CARD_PILOT.recordId] },
      inventoryHash: surface.inventoryHash,
      discoveredCount: surface.inventoryCount,
      adapterVersion: surface.maintenanceAdapter,
      status,
      completedAt,
    });
    state.ledger.recordSurfaceCheckpoint(attemptId, {
      surfaceId: surface.surfaceId,
      inventoryHash: surface.inventoryHash,
      adapterVersion: surface.maintenanceAdapter,
      status,
      completedAt,
      evidenceHash: written.sha256,
      discoveredCount: surface.inventoryCount,
    });
  };
}

/**
 * A disposable state carrying one maintenance row and, one cycle later, the
 * exact published proof that answers it.
 *
 * `beforeProof` runs between the two cycles, which is where a case that needs
 * companion rows adds them: a row created after the proving checkpoint would
 * fail the runtime's own `completed_at >= createdAt` proof test and would not
 * be a qualifying companion at all.
 */
export async function stateWithUpkeepIncident({
  runtime, fixtureBody, prefix, withCandidate = false, beforeProof = null,
}) {
  const space = workspace(prefix);
  const state = openDurableState({ runtime, stateRoot: space.stateRoot });
  await syncSyntheticDurableManifest({ runtime, state, root: ROOT });
  const first = await runDurableRecordCycle({
    root: ROOT, runtime, state, fixtureBody, syncRegistry: false, cycleNow: BEFORE_EXPIRY,
    candidateDirectory: withCandidate ? space.candidate : null,
    onAfterBegin: stageSurfaceCheckpoint(state, "BLOCKED"),
  });
  if (beforeProof) await beforeProof({ space, state });
  const second = await runDurableRecordCycle({
    root: ROOT, runtime, state, fixtureBody, syncRegistry: false, recheck: true,
    cycleNow: BEFORE_EXPIRY,
    onAfterBegin: stageSurfaceCheckpoint(state, "PASS"),
  });
  return { space, state, first, second };
}

/**
 * Extra qualifying maintenance rows, enqueued through the ledger's own control
 * queue rather than written into its database.
 *
 * They carry the same category and surface as the target, so the later PASS
 * checkpoint is a gateway-valid proof for every one of them, which is exactly
 * what makes them companions the claim would sweep up.
 */
export function enqueueCompanionUpkeepRows(state, count) {
  const surface = state.ledger.surfaceSnapshot(SURFACE_ID);
  const enqueued = [];
  for (let index = 0; index < count; index += 1) {
    enqueued.push(state.ledger.enqueueControlEvent({
      category: "SURFACE_UPKEEP_FAILED",
      severity: "HIGH",
      sourceId: null,
      factId: null,
      surfaceId: surface.surfaceId,
      payload: {
        reasonCode: "ADAPTER_BLOCKED",
        adapterVersion: surface.maintenanceAdapter,
        // Distinct per row, so the queue records a row rather than counting an
        // occurrence of one it already has.
        evidenceHash: crypto.createHash("sha256").update(`companion-${index}`).digest("hex"),
      },
    }));
  }
  return enqueued;
}
