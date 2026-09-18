// Repair packets only project retained ledger evidence; fixtures are synthetic.

import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildSyntheticFixtureBody } from "./apple-card-connected-capture.mjs";
import { loadDurableRuntime, openDurableState, syncSyntheticDurableManifest } from "./apple-card-durable-lifecycle.mjs";
import { buildFreshnessRepairPackets, REPAIR_CLASSIFICATIONS } from "./freshness-repair-packet.mjs";
import { ROOT, cleanupWorkspaces, durableFingerprint, stateWithUpkeepIncident, workspace } from "./freshness-incident-completion.test-fixture.mjs";

const ENTRY = path.join(ROOT, "scripts", "freshness-incident-completion.mjs");
const ASSIGNMENT = path.join(ROOT, "scripts", ".freshness-repair-packet-test-assignment.json");
let runtime;
let fixtureBody;

function priorObservation(state) {
  const row = state.ledger.db.prepare("SELECT source_id AS sourceId, observed_hash AS observedHash, evidence_json AS evidenceJson FROM observations WHERE observed_hash IS NOT NULL ORDER BY observed_at LIMIT 1").get();
  return { sourceId: row.sourceId, observedHash: row.observedHash, evidence: JSON.parse(row.evidenceJson) };
}

function totals(status, bindings) {
  return { [status]: 1, BINDING_MISS: bindings.filter((binding) => !binding.ok).length };
}

function recordLinkedObservation(state, status, { failureCode = null } = {}) {
  const prior = priorObservation(state);
  const { attemptId } = state.ledger.beginAttempt({
    runKind: "DIAGNOSTIC",
    epoch: new Date().toISOString().slice(0, 10),
    sourceIds: [prior.sourceId],
  });
  state.publisher.begin(attemptId);
  const observedAt = new Date().toISOString();
  const evidence = structuredClone(prior.evidence);
  const failure = ["BROKEN_SOURCE", "FETCH_ERROR", "RECIPE_THIN"].includes(status);
  if (failure) {
    evidence.extractHash = null;
    evidence.finalHost = null;
    evidence.httpStatus = status === "BROKEN_SOURCE" ? 404 : 503;
    evidence.contentType = "UNKNOWN";
    evidence.redirectHosts = [];
    evidence.documents = [];
    evidence.passes = [{
      phase: "FIRST_PASS",
      retrievedAt: observedAt,
      observedHash: null,
      outcome: "FAILED",
      failures: [{
        role: "PRIMARY",
        code: failureCode ?? (status === "RECIPE_THIN" ? "CANDIDATE_RECIPE_THIN" : `SYNTHETIC_${status}`),
        httpStatus: evidence.httpStatus,
        finalHost: null,
      }],
    }];
  } else {
    evidence.documents = evidence.documents.map((document) => ({ ...document, retrievedAt: observedAt }));
    evidence.passes = [{
      phase: "FIRST_PASS", retrievedAt: observedAt, observedHash: prior.observedHash, outcome: "SUCCESS", failures: [],
    }];
    evidence.bindings = evidence.bindings.map((binding) => ({ ...binding, ok: false, missingAssertions: ["syntheticMissing"] }));
  }
  const observation = {
    sourceId: prior.sourceId,
    status,
    observedHash: failure ? null : prior.observedHash,
    observedAt,
    evidence,
    queueItems: [],
  };
  state.ledger.recordObservation(attemptId, observation);
  const preview = state.ledger.previewAttemptCommitState(attemptId, { discoveredSurfaceIds: ["REWARDS_CATALOG_SYNTHETIC"] });
  const summary = {
    durationMs: 1,
    totals: totals(status, evidence.bindings),
    fullCurrent: preview.currentness.fullyCurrent,
    backlogCount: preview.currentness.openEventCount,
  };
  state.publisher.writeArtifact(attemptId, "run-summary.json", { ...summary, syntheticFixture: true });
  state.publisher.writeArtifact(attemptId, "work-plan.json", { syntheticFixture: true });
  state.ledger.commitAttempt(attemptId, summary);
  state.publisher.publish(attemptId);
  return attemptId;
}

function cli(stateRoot, extra = []) {
  return spawnSync(process.execPath, [
    ENTRY, "--repair-state-root", stateRoot, "--repair-checkout-root", ROOT,
    "--repair-assignment", ASSIGNMENT, ...extra,
  ], { cwd: ROOT, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
}

function repairReport(output) { return JSON.parse(output.split("\n\nINCIDENT REPAIR PACKETS")[0]); }

function decisionFields(decision) {
  return Object.keys(decision).sort();
}

async function stateWithUnprovableEventCount(count) {
  const space = workspace("repair-packet-boundary-");
  const state = openDurableState({ runtime, stateRoot: space.stateRoot });
  try {
    await syncSyntheticDurableManifest({ runtime, state, root: ROOT });
    for (let index = 0; index < count; index += 1) {
      state.ledger.enqueueControlEvent({
        category: "UNOWNED_SURFACE", severity: "HIGH", sourceId: null, factId: null, surfaceId: null,
        payload: { reasonCode: `SYNTHETIC_BOUNDARY_${index}` },
      });
    }
  } finally { state.close(); }
  return space;
}

function writeSyntheticAssignment() {
  fs.writeFileSync(ASSIGNMENT, `${JSON.stringify({
    schemaVersion: 1,
    type: "catalyst-local-repair-assignment",
    id: "synthetic-repair-packet-test",
    owner: "synthetic-test-writer",
    grantProvenance: {
      type: "USER_AUTHORIZATION",
      reference: "synthetic-test-grant",
      authorizedAt: "2026-09-17T00:00:00.000Z",
    },
    workspaceRoot: ROOT,
    requiredHead: execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(),
    authorizedRepairScopes: ["scripts", "shared", "tests"],
    repairCases: { positive: ["synthetic positive retained case"], negative: ["synthetic negative retained case"] },
    verificationCommands: ["node ./node_modules/vitest/vitest.mjs run scripts/freshness-repair-packet.test.mjs"],
    exclusions: ["NETWORK", "CREDENTIALS", "SIGNING", "DEPLOYMENT", "PUBLICATION", "DURABLE_LIFECYCLE_MUTATION"],
  }, null, 2)}\n`, { mode: 0o600 });
}

describe("retained freshness repair packets", () => {
  beforeAll(async () => {
    runtime = await loadDurableRuntime();
    fixtureBody = await buildSyntheticFixtureBody({ root: ROOT, overrides: { "catch-all": "2.25" } });
    writeSyntheticAssignment();
  }, 300_000);
  afterAll(() => {
    fs.rmSync(ASSIGNMENT, { force: true });
    cleanupWorkspaces();
  });

  it("projects all five repair classifications from the real readonly CLI without durable mutation", async () => {
    const fixture = await stateWithUpkeepIncident({ runtime, fixtureBody, prefix: "repair-packet-five-" });
    try {
    recordLinkedObservation(fixture.state, "BROKEN_SOURCE");
    recordLinkedObservation(fixture.state, "BINDING_MISS");
    recordLinkedObservation(fixture.state, "RECIPE_THIN");
    recordLinkedObservation(fixture.state, "FETCH_ERROR");
    recordLinkedObservation(fixture.state, "FETCH_ERROR");
      fixture.state.close();
      fixture.state = null;
      const baseline = openDurableState({ runtime, stateRoot: fixture.space.stateRoot, lock: false });
      const before = durableFingerprint(baseline);
      baseline.close();
      const missingAssignment = buildFreshnessRepairPackets({ stateRoot: fixture.space.stateRoot, checkoutRoot: ROOT });
      expect(missingAssignment).toMatchObject({ decisionRequired: true, code: "REPAIR_ASSIGNMENT_UNAVAILABLE", packets: [] });
      const malformed = JSON.parse(fs.readFileSync(ASSIGNMENT, "utf8"));
      malformed.authorizedRepairScopes = ["worker"];
      fs.writeFileSync(ASSIGNMENT, JSON.stringify(malformed, null, 2) + "\n", { mode: 0o600 });
      const invalidAssignment = buildFreshnessRepairPackets({ stateRoot: fixture.space.stateRoot, checkoutRoot: ROOT, assignmentPath: ASSIGNMENT });
      expect(invalidAssignment).toMatchObject({ decisionRequired: true, code: "REPAIR_ASSIGNMENT_INVALID", packets: [] });
      writeSyntheticAssignment();
      const first = cli(fixture.space.stateRoot);
      const second = cli(fixture.space.stateRoot);
      expect(first.status).toBe(0);
      const report = JSON.parse(first.stdout.split("\n\nINCIDENT REPAIR PACKETS")[0]);
      const replay = JSON.parse(second.stdout.split("\n\nINCIDENT REPAIR PACKETS")[0]);
      expect(replay.repairPackets).toEqual(report.repairPackets);
      expect(replay.repairDecision).toEqual(report.repairDecision);
      expect(report.repairDecision).toMatchObject({
        coverage: { actionableEvents: expect.any(Number), projectedPackets: report.repairPackets.length, decisionRequiredEvents: expect.any(Number) },
      });
      expect(report.inspection).toEqual({ available: false, reason: "IMMUTABLE_RETAINED_REPAIR_SNAPSHOT" });
      const categories = new Set(report.repairPackets.map((packet) => packet.text.match(/repair classification: (.+)/)[1]));
      expect(categories).toEqual(new Set(REPAIR_CLASSIFICATIONS));
      expect(report.repairPackets.every((packet) => packet.text.includes("CANDIDATE until separate identity"))).toBe(true);
      expect(report.repairPackets.every((packet) => packet.text.includes("node ./node_modules/vitest/vitest.mjs"))).toBe(true);
      expect(report.repairPackets.every((packet) => packet.text.includes("Optional dispatcher policy — documentation only"))).toBe(true);
      expect(report.repairPackets.every((packet) => packet.text.includes("--repair-state-root"))).toBe(true);
      expect(report.repairPackets.every((packet) => packet.text.includes("Verified recovery closure gate"))).toBe(true);
      expect(report.repairPackets.every((packet) => packet.text.includes("lifecycle reviewer must use scripts/freshness-incident-completion.mjs"))).toBe(true);
      expect(report.repairPackets.every((packet) => packet.text.includes("synthetic positive retained case"))).toBe(true);
      expect(report.repairPackets.every((packet) => packet.text.includes("synthetic negative retained case"))).toBe(true);
      expect(report.repairPackets.every((packet) => packet.text.includes("state-artifact/diagnostics/"))).toBe(true);
      expect(report.repairPackets.every((packet) => packet.text.includes("Retained-state aliases are not checkout paths"))).toBe(true);
      const reopened = openDurableState({ runtime, stateRoot: fixture.space.stateRoot, lock: false });
      try { expect(durableFingerprint(reopened)).toEqual(before); } finally { reopened.close(); }
    } finally { fixture.state?.close(); }
  }, 600_000);

  it("rejects a recipe-thin label without the native extraction failure code", async () => {
    const fixture = await stateWithUpkeepIncident({ runtime, fixtureBody, prefix: "repair-packet-invalid-thin-" });
    try {
      recordLinkedObservation(fixture.state, "RECIPE_THIN", { failureCode: "SYNTHETIC_RECIPE_THIN" });
      fixture.state.close();
      fixture.state = null;
      const report = JSON.parse(cli(fixture.space.stateRoot).stdout.split("\n\nINCIDENT REPAIR PACKETS")[0]);
      expect(report.repairPackets.some((packet) => packet.text.includes("repair classification: PARSER_UNSUPPORTED"))).toBe(false);
    } finally { fixture.state?.close(); }
  }, 300_000);

  it("keeps a valid packet while returning an incident-scoped decision for unprovable coverage", async () => {
    const fixture = await stateWithUpkeepIncident({ runtime, fixtureBody, prefix: "repair-packet-mixed-" });
    try {
      const unknown = fixture.state.ledger.enqueueControlEvent({
        category: "UNOWNED_SURFACE",
        severity: "HIGH",
        sourceId: null,
        factId: null,
        surfaceId: null,
        payload: { reasonCode: "SYNTHETIC_UNKNOWN_COVERAGE" },
      });
      fixture.state.close();
      fixture.state = null;
      const report = buildFreshnessRepairPackets({
        stateRoot: fixture.space.stateRoot, checkoutRoot: ROOT, assignmentPath: ASSIGNMENT,
      });
      expect(report.decisionRequired).toBe(true);
      expect(report.packets.length).toBeGreaterThan(0);
      expect(report.coverage).toMatchObject({
        actionableEvents: expect.any(Number), projectedPackets: report.packets.length, decisionRequiredEvents: expect.any(Number),
      });
      expect(report.decisions).toContainEqual(expect.objectContaining({
        incidentId: unknown.eventId, nativeCategory: "UNOWNED_SURFACE",
        code: "REPAIR_RETAINED_PROOF_INSUFFICIENT", decisionRequired: true,
      }));
    } finally { fixture.state?.close(); }
  }, 300_000);

  it("projects sanitized global CLI refusals without inventing packet work", async () => {
    const missing = cli(path.join(ROOT, "missing-repair-state"));
    expect(missing.status).toBe(0);
    const missingReport = repairReport(missing.stdout);
    expect(missingReport).toMatchObject({ repairPackets: [], repairDecision: { decisions: [], coverage: null, globalDecision: { decisionRequired: true, code: "REPAIR_EVIDENCE_UNAVAILABLE" } } });
    const malformed = JSON.parse(fs.readFileSync(ASSIGNMENT, "utf8"));
    malformed.authorizedRepairScopes = ["worker"];
    fs.writeFileSync(ASSIGNMENT, JSON.stringify(malformed, null, 2) + "\n", { mode: 0o600 });
    let invalidReport;
    try {
      const fixture = await stateWithUpkeepIncident({ runtime, fixtureBody, prefix: "repair-packet-invalid-assignment-" });
      try {
        fixture.state.close();
        fixture.state = null;
        const invalid = cli(fixture.space.stateRoot);
        expect(invalid.status).toBe(0);
        invalidReport = repairReport(invalid.stdout);
        expect(invalidReport.repairPackets).toEqual([]);
        expect(invalidReport.repairDecision.globalDecision).toMatchObject({ decisionRequired: true, code: "REPAIR_ASSIGNMENT_INVALID" });
      } finally { fixture.state?.close(); }
    } finally { writeSyntheticAssignment(); }
    const live = await stateWithUpkeepIncident({ runtime, fixtureBody, prefix: "repair-packet-wal-" });
    try {
      live.state.close();
      live.state = null;
      const wal = path.join(live.space.stateRoot, "catalog-control.sqlite-wal");
      fs.writeFileSync(wal, "synthetic sidecar", { mode: 0o600 });
      const unsupported = cli(live.space.stateRoot);
      expect(unsupported.status).toBe(0);
      const unsupportedReport = repairReport(unsupported.stdout);
      expect(unsupportedReport.repairPackets).toEqual([]);
      expect(unsupportedReport.repairDecision.globalDecision).toMatchObject({ decisionRequired: true, code: "REPAIR_STATE_LIVE_SNAPSHOT_UNSUPPORTED" });
      for (const decision of [missingReport.repairDecision.globalDecision, invalidReport.repairDecision.globalDecision, unsupportedReport.repairDecision.globalDecision]) {
        expect(decisionFields(decision)).toEqual(["code", "decisionRequired", "detail", "packets", "permittedNextStep", "schemaVersion", "type"]);
        expect(decision.detail).not.toMatch(/missing-repair-state|private|token|password/i);
      }
    } finally { live.state?.close(); }
  }, 600_000);

  it("reports exact real-CLI coverage at zero, page, and hard-cap boundaries", async () => {
    for (const count of [0, 1, 100, 101, 2000, 2001]) {
      const space = await stateWithUnprovableEventCount(count);
      const output = cli(space.stateRoot);
      expect(output.status).toBe(0);
      const report = repairReport(output.stdout);
      expect(report.repairPackets).toEqual([]);
      const decision = report.repairDecision;
      const coverage = count === 2001 ? decision.globalDecision.coverage : decision.coverage ?? decision.globalDecision.coverage;
      expect(coverage).toMatchObject({ actionableEvents: count, totalActionableEvents: count });
      if (count === 2001) {
        expect(decision).toMatchObject({ decisions: [], globalDecision: { code: "REPAIR_STATE_HARD_CAP", decisionRequired: true } });
        expect(coverage).toMatchObject({ scannedEvents: 2000, returnedEvents: 0, remainingEvents: 2001, projectedPackets: 0, decisionRequiredEvents: 0 });
        expect(decision.globalDecision.permittedNextStep).toContain("authorized offline partition or export");
        expect(decision.globalDecision.permittedNextStep).toContain("do not retry");
        expect(JSON.stringify(decision.globalDecision)).not.toMatch(/cursor/i);
      } else if (count === 0) {
        expect(decision).toMatchObject({ decisions: [], globalDecision: { code: "REPAIR_EVIDENCE_UNAVAILABLE", decisionRequired: true } });
        expect(coverage).toMatchObject({ scannedEvents: 0, returnedEvents: 0, remainingEvents: 0, projectedPackets: 0, decisionRequiredEvents: 0 });
      } else {
        expect(decision).toMatchObject({ globalDecision: null });
        expect(decision.decisions).toHaveLength(count);
        expect(coverage).toMatchObject({ scannedEvents: count, returnedEvents: count, remainingEvents: 0, projectedPackets: 0, decisionRequiredEvents: count });
        expect(decision.decisions.every((item) => item.code === "REPAIR_RETAINED_PROOF_INSUFFICIENT" && item.decisionRequired === true)).toBe(true);
      }
    }
  }, 600_000);

  it("emits a copyable decision artifact for missing retained evidence", () => {
    const absent = buildFreshnessRepairPackets({ stateRoot: path.join(ROOT, "missing-repair-state"), checkoutRoot: ROOT });
    expect(absent.decisionRequired).toBe(true);
    expect(absent.packets).toEqual([]);
    expect(absent.permittedNextStep).toContain("do not create");
  });

  it("does not disclose injected URL credentials, private paths, or arbitrary artifact bytes", async () => {
    const fixture = await stateWithUpkeepIncident({ runtime, fixtureBody, prefix: "repair-packet-sanitize-" });
    try {
      const source = priorObservation(fixture.state).sourceId;
      fixture.state.ledger.db.prepare("UPDATE source_urls SET url=? WHERE source_id=?").run("https://user:password@example.test/private/customer/record?token=redacted#fragment", source);
      recordLinkedObservation(fixture.state, "BROKEN_SOURCE");
      fixture.state.close();
      fixture.state = null;
      const output = cli(fixture.space.stateRoot);
      expect(output.status).toBe(0);
      expect(output.stdout).not.toContain("user:password");
      expect(output.stdout).not.toContain("token=");
      expect(output.stdout).not.toContain("customer/record");
    } finally { fixture.state?.close(); }
  }, 300_000);
});
