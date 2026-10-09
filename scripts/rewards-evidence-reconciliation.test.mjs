import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { buildRewardsEvidenceTargets } from "./catalog-rewards-evidence-audit.mjs";
import { REWARDS_EVIDENCE_ALGORITHM_VERSION as ACTIVE } from "./catalog-rewards-evidence-security.mjs";

const HISTORICAL_V5 = "rewards-semantic-evidence-v5";
import {
  canonicalRewardsEvidenceHistoryHash,
  currentRewardsParserExecution,
  reconcileRewardsEvidenceHistory,
  resolveGovernedRewardsEvidencePolicy,
} from "./rewards-evidence-reconciliation.mjs";

const AS_OF = "2026-09-16T17:00:00.000Z";

function observation(cardName, { algorithmVersion = ACTIVE, value = "old" } = {}) {
  return {
    cardName, algorithmVersion,
    claimSetHash: "claims-" + value,
    rowFactHash: "facts-" + value,
    sourcePolicyHash: "policy-" + value,
    sourceUrl: "https://issuer.example/" + value,
    observedAt: "2026-09-15T12:00:00.000Z",
    fetchStatus: "OK", semanticStatus: "EVIDENCE_DEBT",
    evidenceCapture: { captureHash: "capture-" + value, payload: "retained-" + value },
    retainedDebt: { reasons: ["CLAIM_PROOF_INCOMPLETE"], source: "fixture" },
  };
}

function target(cardName, { algorithmVersion = ACTIVE, value = "old" } = {}) {
  return {
    cardName, algorithmVersion,
    claimSetHash: "claims-" + value,
    rowFactHash: "facts-" + value,
    sourcePolicyHash: "policy-" + value,
    sourceUrl: "https://issuer.example/" + value,
  };
}

function parentInput(observations, retainedHistory = []) {
  const parentArtifact = {
    observations,
    observationsHash: canonicalRewardsEvidenceHistoryHash(observations),
    retainedHistory,
  };
  const parentArtifactBytes = JSON.stringify(parentArtifact);
  return {
    parentArtifact,
    parentArtifactBytes,
    parentArtifactHash: crypto.createHash("sha256").update(parentArtifactBytes).digest("hex"),
  };
}

function currentPolicy(parents, targets) {
  return resolveGovernedRewardsEvidencePolicy({
    parentObservations: parents,
    targets,
    parserExecution: currentRewardsParserExecution(),
  });
}

function costcoPair() {
  const cardName = "Costco Anywhere Visa Card by Citi";
  const historical = {
    ...observation(cardName, { algorithmVersion: HISTORICAL_V5 }),
    claimSetHash: "d71a62dfa98696d60ebab286ee4d4a4e7ba1e38e8614dcfd7f50e621ecf909d6",
    rowFactHash: "53e8b7ea3716bc38284131ba7bff28cc253188b56b5b6a8f23f2af9ea1c524ef",
    sourcePolicyHash: "6964b0b659ee0bd5368370bcc5fd7cf82be22f65e66fa72c31d54818424a679a",
    sourceUrl: "https://www.citi.com/credit-cards/citi-costco-anywhere-visa-credit-card",
  };
  return {
    historical,
    current: {
      ...historical,
      algorithmVersion: "rewards-semantic-evidence-v6",
      claimSetHash: "ba8c650c86e7c5a4d36642012f7be5eb18f88b0dc88305b6b4d675e17d0795fb",
    },
  };
}

describe("rewards evidence reconciliation; synthetic preparation only", () => {
  it("identifies bounded active evaluator sources, not the inactive successor helper or policy authority", () => {
    const execution = currentRewardsParserExecution();
    // S3h: schema 4 adds the HTML parser's locked dependency closure to the identity.
    expect(execution).toMatchObject({ schemaVersion: 4, algorithmVersion: "rewards-semantic-evidence-v6" });
    expect(execution.dependencyClosure).toMatchObject({ lockfile: "package-lock.json", root: "jsdom" });
    expect(execution.dependencyClosure.packages.map((entry) => entry.path)).toContain("node_modules/jsdom");
    expect(execution.sourceFiles.map((entry) => entry.dependencyPath)).toEqual([
      "scripts/catalog-rewards-evidence-audit.mjs",
      "scripts/catalog-rewards-evidence-security.mjs",
      "shared/restrictedRewardPrograms.js",
    ]);
    expect(execution.sourceFiles.every((entry) => /^[a-f0-9]{64}$/.test(entry.dependencyHash))).toBe(true);
    expect(execution.sourceHash).toMatch(/^[a-f0-9]{64}$/);
    const missingRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rewards-parser-missing-"));
    try { expect(currentRewardsParserExecution({ root: missingRoot })).toBeNull(); } finally {
      fs.rmSync(missingRoot, { recursive: true, force: true });
    }
  });

  it("keeps an exact unchanged active observation CURRENT without requiring transition policy", () => {
    const parent = observation("Current");
    const result = reconcileRewardsEvidenceHistory({
      ...parentInput([parent]), targets: [target(parent.cardName)], policy: null, asOf: AS_OF,
    });
    expect(result.observations).toEqual([parent]);
    expect(result.retainedHistory).toEqual([]);
    expect(result.dispositions).toEqual([{ cardName: parent.cardName, disposition: "CURRENT", retained: false }]);
  });

  it("blocks missing or wrong parser execution before a changed active replacement becomes current", () => {
    const parent = observation("Refresh");
    const replacement = { ...parent, observedAt: AS_OF, evidenceCapture: { captureHash: "capture-fresh", payload: "fresh" } };
    const targets = [target("Refresh")];
    const input = parentInput([parent]);
    const blocked = reconcileRewardsEvidenceHistory({
      ...input, targets, policy: null, newObservations: [replacement], asOf: AS_OF,
    });
    expect(blocked.observations).toEqual([]);
    expect(blocked.dispositions).toEqual([{
      cardName: "Refresh", disposition: "BLOCKED_POLICY", retained: true,
    }]);
    const execution = currentRewardsParserExecution();
    expect(resolveGovernedRewardsEvidencePolicy({
      parentObservations: [parent], targets,
      parserExecution: { ...execution, sourceHash: "b".repeat(64) },
    })).toBeNull();
  });

  it("retains fresh active-identity input as explicit policy debt and makes exact replay idempotent", () => {
    const parent = observation("Refresh");
    const replacement = { ...parent, observedAt: AS_OF, evidenceCapture: { captureHash: "capture-fresh", payload: "fresh" } };
    const targets = [target("Refresh")];
    const input = parentInput([parent]);
    const refresh = reconcileRewardsEvidenceHistory({
      ...input, targets, policy: currentPolicy([parent], targets), newObservations: [replacement], asOf: AS_OF,
    });
    expect(refresh.observations).toEqual([]);
    expect(refresh.retainedHistory[0]).toMatchObject({ disposition: "SEMANTIC_SUCCESSOR_REQUIRED", observation: parent });
    expect(refresh.policyDebt).toEqual([expect.objectContaining({
      disposition: "SEMANTIC_SUCCESSOR_REQUIRED", observation: replacement,
    })]);
    expect(refresh.dispositions).toEqual([{
      cardName: "Refresh", disposition: "SEMANTIC_SUCCESSOR_REQUIRED", retained: true,
    }]);
    const replay = reconcileRewardsEvidenceHistory({
      ...input, targets: [target("Refresh")], policy: null, newObservations: [parent], asOf: AS_OF,
    });
    expect(replay.observations).toEqual([parent]);
    expect(replay.retainedHistory).toEqual([]);
    expect(replay.dispositions).toEqual([{ cardName: "Refresh", disposition: "CURRENT", retained: false }]);
  });

  it("allows only the exact governed Costco successor map and keeps broader successor targets inactive", () => {
    const { historical, current } = costcoPair();
    const policy = currentPolicy([historical], [current]);
    const exact = reconcileRewardsEvidenceHistory({
      ...parentInput([historical]), targets: [current], policy, asOf: AS_OF,
    });
    expect(exact.dispositions).toEqual([{
      cardName: historical.cardName, disposition: "EXACT_DERIVATIVE", retained: true,
    }]);
    const broadTarget = target("Unreviewed", { algorithmVersion: "rewards-semantic-evidence-v6", value: "successor" });
    const broadParent = observation("Unreviewed", { algorithmVersion: HISTORICAL_V5 });
    const broad = reconcileRewardsEvidenceHistory({
      ...parentInput([broadParent]), targets: [broadTarget],
      policy: currentPolicy([broadParent], [broadTarget]), asOf: AS_OF,
    });
    expect(broad.dispositions).toEqual([{
      cardName: "Unreviewed", disposition: "SEMANTIC_SUCCESSOR_REQUIRED", retained: true,
    }]);
  });

  it("retains the real parent losslessly when its active targets drift without policy", () => {
    const parentArtifactBytes = fs.readFileSync(new URL("../catalog/evidence/rewards-evidence-observations.json", import.meta.url));
    const parentArtifact = JSON.parse(parentArtifactBytes);
    const catalog = JSON.parse(fs.readFileSync(new URL("../public/data/catalog.json", import.meta.url)));
    const targets = buildRewardsEvidenceTargets(catalog).map((entry) => ({ ...entry, algorithmVersion: ACTIVE }));
    const result = reconcileRewardsEvidenceHistory({
      parentArtifact, parentArtifactBytes,
      parentArtifactHash: crypto.createHash("sha256").update(parentArtifactBytes).digest("hex"),
      targets, policy: null, asOf: AS_OF,
    });
    const retainedOrCurrent = new Map([
      ...result.observations,
      ...result.retainedHistory.map((entry) => entry.observation),
    ].map((entry) => [entry.cardName, entry]));
    const parentByName = new Map([
      ...parentArtifact.observations,
      ...parentArtifact.retainedHistory.map(entry => entry.observation),
    ].map(entry => [entry.cardName, entry]));
    const allResultObservations = [...result.observations, ...result.retainedHistory.map(entry => entry.observation)];
    expect(allResultObservations).toEqual(expect.arrayContaining(parentArtifact.observations));
    expect(result.retainedHistory).toEqual(expect.arrayContaining(parentArtifact.retainedHistory));
    expect(result.promotionDecisions).toEqual([]);
    expect(parentByName.size).toBe(220);
    expect(retainedOrCurrent.size).toBe(parentByName.size);
    for (const [name, parent] of parentByName) expect(retainedOrCurrent.get(name)).toEqual(parent);
  });
});
