// A real recipe-floor failure must remain a failed authenticated acquisition,
// never a status label applied after a successful observation.

import fs from "node:fs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { captureThroughAdmission } from "./apple-card-connected-capture.mjs";
import { loadDurableRuntime, openDurableState } from "./apple-card-durable-lifecycle.mjs";
import {
  EVIDENCE_SOURCE_ID,
  createEphemeralWatcherIdentity,
  discardEphemeralIdentities,
  loadEvidenceRuntime,
  runScopedEvidenceCycle,
  scopedEvidenceHtml,
  scopedEvidenceManifest,
  scopedEvidenceSource,
  verifiedRuntimeRootHash,
} from "./freshness-evidence-fixture.mjs";
import { openIncidents } from "./freshness-incident-completion.mjs";
import { cleanupWorkspaces, workspace } from "./freshness-incident-completion.test-fixture.mjs";

const SOURCE_URL = "https://www.apple.com/newsroom/2026/01/chase-to-become-new-issuer-of-apple-card/";
let runtime;
let evidenceRuntime;
let identity;
let state;
let cycle;
const restores = [];

beforeAll(async () => {
  runtime = await loadDurableRuntime();
  evidenceRuntime = await loadEvidenceRuntime(runtime);
  const space = workspace("evidence-recipe-thin-");
  fs.mkdirSync(space.stateRoot, { recursive: true, mode: 0o700 });
  identity = createEphemeralWatcherIdentity(evidenceRuntime, {
    stateRoot: space.stateRoot,
    runtimePackageRootHash: verifiedRuntimeRootHash(evidenceRuntime, runtime),
  });
  runtime.installControlledNetwork(
    { after: (restore) => restores.push(restore) },
    { body: scopedEvidenceHtml({ value: "2.25" }) },
  );
  const source = scopedEvidenceSource(SOURCE_URL, { value: "2.25" });
  source.recipe = { ...source.recipe, version: "scoped-evidence-recipe-thin-v1", minChars: 100_000 };
  state = openDurableState({ runtime, stateRoot: space.stateRoot, ledgerOptions: identity.ledgerOptions });
  state.ledger.syncManifest(scopedEvidenceManifest(runtime, source));
  cycle = await runScopedEvidenceCycle({
    runtime,
    evidenceRuntime,
    captureThroughAdmission,
    identity,
    state,
    source,
    url: SOURCE_URL,
  });
}, 300_000);

afterAll(() => {
  state?.close();
  for (const restore of restores.splice(0)) restore();
  discardEphemeralIdentities();
  cleanupWorkspaces();
});

describe("authenticated recipe-floor failures", () => {
  it("records RECIPE_THIN only from the real candidate-capture rejection", () => {
    expect(cycle.status).toBe("RECIPE_THIN");
    expect(cycle.capture.transportError).toMatchObject({ code: "CANDIDATE_RECIPE_THIN" });
    expect(cycle.observation.observedHash).toBeNull();
    expect(cycle.observation.evidence.documents).toEqual([]);
    expect(cycle.observation.evidence.passes).toEqual([expect.objectContaining({
      phase: "FIRST_PASS",
      outcome: "FAILED",
      observedHash: null,
      failures: [expect.objectContaining({ code: "CANDIDATE_RECIPE_THIN" })],
    })]);
    expect(cycle.capture.accounting).toMatchObject({ startedCount: 1, settledCount: 1, unresolvedReason: null });
  });

  it("opens the matching retained control event without fabricating an observation hash", () => {
    const event = openIncidents(state).find((item) => item.category === "RECIPE_THIN");
    expect(event).toMatchObject({
      sourceId: EVIDENCE_SOURCE_ID,
      attemptId: cycle.attempt.attemptId,
      observationHash: null,
      status: "PENDING",
    });
  });
});
