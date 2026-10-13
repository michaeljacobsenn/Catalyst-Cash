// The fixed TEST driver calls the production capture and original launcher; no scoped/G3 execution.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { productionCaptureAttempt, productionCaptureCommand } from "./freshness-pilot-environment.mjs";
import { assertAnchorCaptureMetered } from "./freshness-pilot-anchor-build.mjs";
import { verifyCurrent884TestLedgerContinuity } from "./test-helpers/current884-test-ledger-continuity.mjs";
import { verifyCurrent884AnchorArtifacts } from "./test-helpers/current884-anchor-fixture.mjs";
import { createHash } from "node:crypto";

const c = globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];
if (!c || c.role !== "anchor-driver" || c.operationalAuthorization !== false || c.counted !== false) throw new Error("FIXED_ANCHOR_DRIVER_REQUIRED");
const a = c.anchor, { descriptor, config } = verifyCurrent884AnchorArtifacts(c);
const native = name => import(pathToFileURL(path.join(a.runtimeRoot, name)).href);
const { openVerifiedRuntimeLedger } = await native("lib/runtime-ledger.mjs");
const { trustPolicies } = await import("./freshness-pilot-environment.mjs");
const { ledger } = openVerifiedRuntimeLedger(path.join(a.stateRoot, "catalog-control.sqlite"),
  { runtimePackageRoot: a.runtimeRoot, ledgerOptions: trustPolicies(a.watcherEnvironment) });
try {
  const beforeBytes = fs.readFileSync(a.ledgerPath), beforeSha256 = createHash("sha256").update(beforeBytes).digest("hex");
  const run = productionCaptureAttempt({ descriptor, config, ledger, journalRoot: path.dirname(a.proofPath),
    launch: { preloadByArgument: true } });
  const result = await run();
  if (result.status !== 0) throw new Error("ACTUAL_ANCHOR_CHILD_REFUSED:" + result.status + ":" + result.stderr);
  assert.equal(result.proofError, null); assert.equal(result.proof.maximumStarts, 4);
  assert.equal(result.proof.ledgerPath, a.ledgerPath); assert.equal(result.proof.campaign, "pilot-record-anchor-capture");
  const metered = assertAnchorCaptureMetered({ ledgerPath: a.ledgerPath, beforeBytesSha256: beforeSha256,
    expectedSourceCount: 2, expectedHosts: config.expectedHosts, maximumStarts: 4 });
  const continuity = verifyCurrent884TestLedgerContinuity({ root: c.root, fixtureAt: c.data.descriptor.fixtureAt });
  const attempt = ledger.db.prepare("SELECT attempt_id,run_kind,status FROM attempts WHERE run_kind='FULL' ORDER BY started_at DESC LIMIT 1").get();
  assert.ok(attempt && attempt.run_kind === "FULL");
  console.log("CURRENT884_ACTUAL_ANCHOR_FULL " + JSON.stringify({ implementationCommit: c.tuple.implementation.commit,
    applicationCommit: c.tuple.application.commit, contextDigest: c.contextDigest, manifestDigest: a.manifestDigest,
    stagedProductionRuntimeRootHash: a.runtimeRootHash, executingTestDataOverlay: c.runtimeOverlay,
    nativeRegistrationFixture: a.nativeTestVerifier.domain, nativeRegistrationClosureSha256: a.nativeTestVerifier.closureSha256,
    actualEntry: "stage/runtime/run.mjs", command: productionCaptureCommand({ descriptor, config }),
    beforeStarts: c.before.starts, afterStarts: continuity.starts, metered, proofInstalled: true, maximumStarts: 4,
    attemptId: attempt.attempt_id, runtimeExitCode: result.runtimeExitCode ?? result.status,
    actualNetworkCalls: 0, authorizedStarts: 0, counted: false, operationalAuthorization: false,
    G2SourceCLIQualified: false, Q1Qualified: false, scopedQualified: false, G3Qualified: false }));
} finally { ledger.close(); }
