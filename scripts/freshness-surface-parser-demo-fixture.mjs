// Parent-owned synthetic checkpoint producer for an isolated parser demo.
// It has no operational source, signing, or lifecycle authority.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { APPLE_CARD_PILOT } from "./apple-card-rewards-pilot.mjs";
import { SYNTHETIC_SURFACE_ID } from "./apple-card-durable-lifecycle.mjs";

export const SURFACE_PARSER_INPUT = `  ${APPLE_CARD_PILOT.recordId}  \n`;
export const SURFACE_PARSER_EXPECTED_INVENTORY = Object.freeze({
  entries: Object.freeze([APPLE_CARD_PILOT.recordId]),
});
export const SURFACE_PARSER_CHECKPOINT_KEYS = Object.freeze([
  "schemaVersion", "attemptId", "surfaceId", "inventory", "inventoryHash",
  "discoveredCount", "adapterVersion", "status", "completedAt",
]);
const EXECUTION_KEYS = Object.freeze([
  "schemaVersion", "type", "attemptId", "eventId", "checkpointHash", "parserModuleHash",
  "inputHash", "outputHash", "expectedInventoryHash", "actualInventoryHash",
  "expectedInventoryCount", "actualInventoryCount", "outcome",
]);

function hash(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function exactObject(value, keys) {
  return value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length
    && keys.every((key) => Object.hasOwn(value, key));
}

function inventoryOutput(value) {
  if (!exactObject(value, ["entries"]) || !Array.isArray(value.entries)
    || value.entries.some((entry) => typeof entry !== "string")) {
    throw new Error("isolated parser returned an invalid inventory schema");
  }
  return { entries: [...value.entries] };
}

function trustedTargetEventId(state, eventId, surfaceId) {
  const event = state.ledger.getEvent(eventId);
  if (event?.category !== "SURFACE_UPKEEP_FAILED" || event.surfaceId !== surfaceId) {
    throw new Error("parser PASS must bind an existing matching surface upkeep event");
  }
  return event.eventId;
}

export function parserModuleHash(parserModulePath) {
  const stat = fs.lstatSync(parserModulePath);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("isolated parser module must be a regular file");
  return hash(fs.readFileSync(parserModulePath));
}

export async function executeSurfaceParser({ parserCheckoutRoot, parserModule = "scripts/surface-inventory-parser.mjs" } = {}) {
  const root = fs.realpathSync(parserCheckoutRoot);
  const modulePath = path.join(root, parserModule);
  const parserHash = parserModuleHash(modulePath);
  const loaded = await import(`${pathToFileURL(modulePath).href}?sha256=${parserHash}`);
  const inventory = inventoryOutput(loaded.parseSyntheticSurfaceInventory(
    SURFACE_PARSER_INPUT,
    APPLE_CARD_PILOT.recordId,
  ));
  return Object.freeze({
    parserModuleHash: parserHash,
    inputHash: hash(SURFACE_PARSER_INPUT),
    outputHash: hash(JSON.stringify(inventory)),
    inventory,
  });
}

/** Produces a runtime-recorded surface checkpoint from actual isolated parser output. */
export function surfaceParserCheckpointProducer({ runtime, state, parserCheckoutRoot, targetEventId = null } = {}) {
  let retainedTargetEventId = targetEventId;
  return async ({ attemptId }) => {
    const surface = state.ledger.surfaceSnapshot(SYNTHETIC_SURFACE_ID);
    if (!surface || surface.surfaceId !== SYNTHETIC_SURFACE_ID || surface.maintenanceAdapter !== "rewards-adapter") {
      throw new Error("synthetic parser demo surface contract is unavailable");
    }
    const execution = await executeSurfaceParser({ parserCheckoutRoot });
    const expectedInventoryHash = runtime.hashJson(SURFACE_PARSER_EXPECTED_INVENTORY);
    const actualInventoryHash = runtime.hashJson(execution.inventory);
    const expectedInventoryCount = SURFACE_PARSER_EXPECTED_INVENTORY.entries.length;
    const actualInventoryCount = execution.inventory.entries.length;
    const mismatch = actualInventoryHash !== expectedInventoryHash || actualInventoryCount !== expectedInventoryCount;
    const completedAt = new Date().toISOString();
    const checkpoint = {
      schemaVersion: 1,
      attemptId,
      surfaceId: surface.surfaceId,
      inventory: execution.inventory,
      inventoryHash: actualInventoryHash,
      discoveredCount: actualInventoryCount,
      adapterVersion: surface.maintenanceAdapter,
      status: mismatch ? "BLOCKED" : "PASS",
      completedAt,
    };
    if (!exactObject(checkpoint, SURFACE_PARSER_CHECKPOINT_KEYS)) throw new Error("surface checkpoint schema drifted");
    const written = state.publisher.writeArtifact(attemptId, "surface-check.json", checkpoint);
    state.ledger.recordSurfaceCheckpoint(attemptId, {
      surfaceId: checkpoint.surfaceId,
      inventoryHash: checkpoint.inventoryHash,
      adapterVersion: checkpoint.adapterVersion,
      status: checkpoint.status,
      completedAt: checkpoint.completedAt,
      evidenceHash: written.sha256,
      discoveredCount: checkpoint.discoveredCount,
    });
    if (mismatch) {
      const generated = state.ledger.db.prepare(
        "SELECT event_id AS eventId FROM events WHERE attempt_id=? AND category='SURFACE_UPKEEP_FAILED' AND surface_id=?",
      ).get(attemptId, checkpoint.surfaceId);
      if (!generated?.eventId) throw new Error("runtime did not retain the expected surface upkeep event");
      retainedTargetEventId = generated.eventId;
    }
    const eventId = trustedTargetEventId(state, retainedTargetEventId, checkpoint.surfaceId);
    const executionArtifact = {
      schemaVersion: 1,
      type: "synthetic-surface-parser-execution",
      attemptId,
      eventId,
      checkpointHash: written.sha256,
      parserModuleHash: execution.parserModuleHash,
      inputHash: execution.inputHash,
      outputHash: execution.outputHash,
      expectedInventoryHash,
      actualInventoryHash,
      expectedInventoryCount,
      actualInventoryCount,
      outcome: mismatch ? "INVENTORY_MISMATCH" : "MATCH",
    };
    if (!exactObject(executionArtifact, EXECUTION_KEYS)) throw new Error("parser execution artifact schema drifted");
    const parserEvidence = state.publisher.writeArtifact(attemptId, "parser-execution.json", executionArtifact);
    return Object.freeze({ eventId, executionArtifact, checkpoint, checkpointHash: written.sha256, parserEvidenceHash: parserEvidence.sha256 });
  };
}
