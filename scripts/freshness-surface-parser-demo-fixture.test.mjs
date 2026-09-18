import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildSyntheticFixtureBody } from "./apple-card-connected-capture.mjs";
import {
  loadDurableRuntime,
  openDurableState,
  runDurableRecordCycle,
  syncSyntheticDurableManifest,
} from "./apple-card-durable-lifecycle.mjs";
import {
  INCIDENT_REFUSAL,
  completeIncident,
  inspectIncident,
  loadIncidentGateways,
  openIncidents,
} from "./freshness-incident-completion.mjs";
import { buildFreshnessRepairPackets } from "./freshness-repair-packet.mjs";
import {
  SURFACE_PARSER_CHECKPOINT_KEYS,
  SURFACE_PARSER_EXPECTED_INVENTORY,
  surfaceParserCheckpointProducer,
} from "./freshness-surface-parser-demo-fixture.mjs";
import { REPAIR_REQUEST, ROOT, cleanupWorkspaces, workspace } from "./freshness-incident-completion.test-fixture.mjs";

let runtime;
let gateways;
let fixtureBody;
const temporaryWorktrees = [];

function parserSource(repaired) {
  return `export function parseSyntheticSurfaceInventory(input, expectedRecordId) {
  if (typeof input !== "string" || typeof expectedRecordId !== "string" || expectedRecordId.length === 0) {
    throw new TypeError("synthetic inventory parser requires text and an expected record id");
  }
  const lines = input.split(/\\r?\\n/).filter((line) => line.trim().length > 0);
  if (lines.length !== 1 || lines[0].trim() !== expectedRecordId) {
    throw new Error("synthetic inventory must contain exactly the expected record id");
  }
  return Object.freeze({ entries: Object.freeze([lines[0]${repaired ? ".trim()" : ""}]) });
}
`;
}

function createParserCheckout() {
  const checkout = fs.mkdtempSync(path.join(os.tmpdir(), "surface-parser-checkout-"));
  fs.rmSync(checkout, { recursive: true, force: true });
  execFileSync("git", ["worktree", "add", "--detach", checkout, "HEAD"], { cwd: ROOT });
  temporaryWorktrees.push(checkout);
  const parser = path.join(checkout, "scripts", "surface-inventory-parser.mjs");
  fs.writeFileSync(parser, parserSource(false));
  return { checkout, parser };
}

function writeAssignment(checkout) {
  const assignment = path.join(checkout, "scripts", ".surface-parser-assignment.json");
  fs.writeFileSync(assignment, `${JSON.stringify({
    schemaVersion: 1,
    type: "catalyst-local-repair-assignment",
    id: "surface-parser-disposable-test",
    owner: "disposable-fixture-owner",
    grantProvenance: { type: "USER_AUTHORIZATION", reference: "synthetic-parser-lifecycle", authorizedAt: "2026-09-17T00:00:00.000Z" },
    workspaceRoot: checkout,
    requiredHead: execFileSync("git", ["rev-parse", "HEAD"], { cwd: checkout, encoding: "utf8" }).trim(),
    authorizedRepairScopes: ["scripts/surface-inventory-parser.mjs"],
    repairCases: { positive: ["trim the exact synthetic id"], negative: ["reject malformed ids"] },
    verificationCommands: ["node --test scripts/surface-inventory-parser.test.mjs"],
    exclusions: ["NETWORK", "CREDENTIALS", "SIGNING", "DEPLOYMENT", "PUBLICATION", "DURABLE_LIFECYCLE_MUTATION"],
  }, null, 2)}
`, { mode: 0o600 });
  return assignment;
}

function cleanupParserCheckouts() {
  for (const checkout of temporaryWorktrees.splice(0)) {
    execFileSync("git", ["worktree", "remove", "--force", checkout], { cwd: ROOT });
  }
}

describe("synthetic isolated surface-parser checkpoint producer", () => {
  beforeAll(async () => {
    runtime = await loadDurableRuntime();
    gateways = await loadIncidentGateways(runtime);
    fixtureBody = await buildSyntheticFixtureBody({ root: ROOT, overrides: { "catch-all": "2.25" } });
  }, 300_000);

  afterAll(() => {
    cleanupParserCheckouts();
    cleanupWorkspaces();
  });

  it("carries one real parser incident through repaired PASS and existing control completion", async () => {
    const { checkout, parser } = createParserCheckout();
    const assignment = writeAssignment(checkout);
    const space = workspace("surface-parser-producer-");
    let state = openDurableState({ runtime, stateRoot: space.stateRoot });
    try {
      await syncSyntheticDurableManifest({ runtime, state, root: ROOT });
      const producer = surfaceParserCheckpointProducer({ runtime, state, parserCheckoutRoot: checkout });
      const broken = await runDurableRecordCycle({
        root: ROOT, runtime, state, fixtureBody, syncRegistry: false, onAfterBegin: producer,
      });
      const target = openIncidents(state).find((event) => event.category === "SURFACE_UPKEEP_FAILED");
      const brokenArtifacts = state.ledger.db.prepare(
        "SELECT name, sha256 AS sha256 FROM artifacts WHERE attempt_id=? ORDER BY name",
      ).all(broken.attemptId);
      const brokenByName = new Map(brokenArtifacts.map((artifact) => [artifact.name, artifact]));
      const brokenCheckpoint = JSON.parse(fs.readFileSync(
        path.join(space.stateRoot, "artifacts", "diagnostics", broken.attemptId, "surface-check.json"), "utf8",
      ));
      const brokenExecution = JSON.parse(fs.readFileSync(
        path.join(space.stateRoot, "artifacts", "diagnostics", broken.attemptId, "parser-execution.json"), "utf8",
      ));
      expect(Object.keys(brokenCheckpoint).sort()).toEqual([...SURFACE_PARSER_CHECKPOINT_KEYS].sort());
      expect(brokenCheckpoint.status).toBe("BLOCKED");
      expect(brokenCheckpoint.inventory).not.toEqual(SURFACE_PARSER_EXPECTED_INVENTORY);
      expect(brokenExecution).toMatchObject({ eventId: target.eventId, outcome: "INVENTORY_MISMATCH", checkpointHash: brokenByName.get("surface-check.json").sha256 });
      expect(inspectIncident(state, gateways, target, REPAIR_REQUEST).refusal.code)
        .toBe(INCIDENT_REFUSAL.NO_QUALIFYING_CONTROL_PROOF);

      state.close();
      state = null;
      const packet = buildFreshnessRepairPackets({ stateRoot: space.stateRoot, checkoutRoot: checkout, assignmentPath: assignment });
      expect(packet.packets.find((entry) => entry.incidentId === target.eventId).text)
        .toContain("repair classification: PARSER_UNSUPPORTED");

      fs.writeFileSync(parser, parserSource(true));
      const repairedState = openDurableState({ runtime, stateRoot: space.stateRoot });
      try {
        const repaired = await runDurableRecordCycle({
          root: ROOT,
          runtime,
          state: repairedState,
          fixtureBody,
          syncRegistry: false,
          recheck: true,
          onAfterBegin: surfaceParserCheckpointProducer({ runtime, state: repairedState, parserCheckoutRoot: checkout, targetEventId: target.eventId }),
        });
        const repairedCheckpoint = JSON.parse(fs.readFileSync(
          path.join(space.stateRoot, "artifacts", "diagnostics", repaired.attemptId, "surface-check.json"), "utf8",
        ));
        const repairedExecution = JSON.parse(fs.readFileSync(
          path.join(space.stateRoot, "artifacts", "diagnostics", repaired.attemptId, "parser-execution.json"), "utf8",
        ));
        expect(repairedCheckpoint).toMatchObject({ status: "PASS", inventory: SURFACE_PARSER_EXPECTED_INVENTORY });
        expect(repairedExecution).toMatchObject({ eventId: target.eventId, outcome: "MATCH" });
        expect(openIncidents(repairedState).filter((event) => event.category === "SURFACE_UPKEEP_FAILED").map((event) => event.eventId))
          .toEqual([target.eventId]);
        const completion = completeIncident(repairedState, gateways, repairedState.ledger.getEvent(target.eventId), REPAIR_REQUEST);
        expect(completion).toMatchObject({ acknowledged: true, refusal: null });
        expect(repairedState.ledger.getEvent(target.eventId)).toMatchObject({ status: "ACKNOWLEDGED", disposition: "RECIPE_REPAIRED" });
      } finally {
        repairedState.close();
      }
    } finally {
      state?.close();
    }
  }, 300_000);
});
