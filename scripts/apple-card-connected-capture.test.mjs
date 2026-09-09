import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  CONNECTED_CAPTURE_OUTCOMES,
  buildSyntheticFixtureBody,
  loadQualifiedRuntime,
  resolveQualifiedRuntimeRoot,
  runConnectedAppleCardCapture,
  syntheticAppleCardSource,
} from "./apple-card-connected-capture.mjs";
import {
  CAPTURED_RECORD_LINE_SEPARATOR,
  deriveRecordValueFromCapturedExtract,
  restoreCapturedRecordLines,
} from "./catalog-record-captured-source.mjs";
import { APPLE_CARD_CHANGED_CATCH_ALL, APPLE_CARD_PILOT } from "./apple-card-rewards-pilot.mjs";
import { loadPilotContext } from "./pilot-evidence-cycle.mjs";
import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = path.join(ROOT, "scripts/apple-card-connected-capture.mjs");
const temporaryDirectories = [];

let runtime;
let operationalContext;
let operationalValue;

function workspace(prefix) {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  temporaryDirectories.push(directory);
  return directory;
}

// Every in-process run supplies its own fixture body. The harness installs the
// controlled network for the duration of a run and restores the real modules
// afterwards, so a run must never be started without one.
async function connectedRun({ overrides = {}, entity = null, extraFields = [], candidate = false } = {}) {
  const root = workspace("connected-run-");
  const fixtureBody = await buildSyntheticFixtureBody({
    context: operationalContext,
    overrides,
    entity,
    extraFields,
  });
  return {
    root,
    fixtureBody,
    result: await runConnectedAppleCardCapture({
      root: ROOT,
      runtime,
      workspace: root,
      fixtureBody,
      directory: candidate ? path.join(root, "candidate") : undefined,
    }),
  };
}

function childRun({ fixture, env = {}, candidate = false }) {
  const root = workspace("connected-child-");
  const args = ["--workspace", root, "--fixture", JSON.stringify(fixture)];
  if (candidate) args.push("--candidate", path.join(root, "candidate"));
  const stdout = execFileSync(process.execPath, [ENTRY, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 120_000,
  });
  return { root, result: JSON.parse(stdout.split("\nCONNECTED SYNTHETIC CAPTURE")[0]) };
}

beforeAll(async () => {
  runtime = await loadQualifiedRuntime();
  operationalContext = await loadPilotContext({ root: ROOT, pilot: APPLE_CARD_PILOT });
  operationalValue = operationalContext.operationalRecord.value;
}, 180_000);

afterAll(() => {
  for (const directory of temporaryDirectories) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("captured-extract derivation", () => {
  it("restores only the declared record separator and refuses pre-broken lines", () => {
    const restored = restoreCapturedRecordLines(
      Buffer.from(["entity: x", "a: 1"].join(CAPTURED_RECORD_LINE_SEPARATOR)));
    expect(restored).toBe("entity: x\na: 1");
    expect(() => restoreCapturedRecordLines("entity: x\na: 1"))
      .toThrow(/already contains line breaks/);
  });

  it("reads each asserted field from the extract and carries the rest unchanged", () => {
    const derivation = deriveRecordValueFromCapturedExtract({
      operationalValue,
      requiredAssertions: operationalContext.proofPolicy.requiredAssertions,
      entityKey: APPLE_CARD_PILOT.recordId,
      extractText: [
        `entity: ${APPLE_CARD_PILOT.recordId}`,
        "cardKey: Apple Card",
        "catch-all: 3.5",
        "currency: CASH",
        `lastReviewed: ${operationalValue.lastReviewed}`,
        `source: ${operationalValue.source}`,
      ].join("\n"),
    });
    expect(derivation.ok).toBe(true);
    expect(derivation.value["catch-all"]).toBe(3.5);
    expect(derivation.value.notes).toBe(operationalValue.notes);
    expect(derivation.carriedFields).toEqual(["notes"]);
    expect(derivation.locators["/catch-all"]).toBe("catch-all: 3.5");
  });

  it("refuses an absent, ambiguous, unparseable or wrongly attributed field", () => {
    const base = {
      operationalValue,
      requiredAssertions: operationalContext.proofPolicy.requiredAssertions,
      entityKey: APPLE_CARD_PILOT.recordId,
    };
    const lines = (extra = []) => [
      `entity: ${APPLE_CARD_PILOT.recordId}`,
      "cardKey: Apple Card",
      "catch-all: 2.25",
      "currency: CASH",
      `lastReviewed: ${operationalValue.lastReviewed}`,
      `source: ${operationalValue.source}`,
      ...extra,
    ].join("\n");
    expect(deriveRecordValueFromCapturedExtract({ ...base, extractText: lines(["catch-all: 9"]) }))
      .toMatchObject({ ok: false, reason: "LABEL_AMBIGUOUS_IN_EXTRACT", fieldPath: "/catch-all" });
    expect(deriveRecordValueFromCapturedExtract({
      ...base,
      extractText: lines().replace("catch-all: 2.25\n", ""),
    })).toMatchObject({ ok: false, reason: "LABEL_ABSENT_FROM_EXTRACT" });
    expect(deriveRecordValueFromCapturedExtract({
      ...base,
      extractText: lines().replace("catch-all: 2.25", "catch-all: 2.25%"),
    })).toMatchObject({ ok: false, reason: "NOT_A_BARE_NUMBER" });
    expect(deriveRecordValueFromCapturedExtract({
      ...base,
      extractText: lines().replace(APPLE_CARD_PILOT.recordId, "rewards-card:other-card"),
    })).toMatchObject({ ok: false, reason: "ENTITY_NOT_PRESENT_IN_EXTRACT" });
  });
});

describe("controlled source responses reach the record through the runtime", () => {
  it("uses the qualified runtime's own admission, transport and capture modules", () => {
    const root = resolveQualifiedRuntimeRoot();
    expect(fs.existsSync(path.join(root, "lib/candidate-capture.mjs"))).toBe(true);
    const source = syntheticAppleCardSource(operationalValue.source);
    expect(source.urls[0].url).toBe(operationalValue.source);
    expect(source.recipe.selectors).toEqual([]);
    expect(source.facts).toEqual([]);
    expect(source.metadata.verificationMode).toBe("DISCOVERY_ONLY");
  });

  it("accounts one admitted request and closes it before proposing anything", async () => {
    const { result } = await connectedRun({ overrides: { "catch-all": "2.25" } });
    expect(result.outcome).toBe(CONNECTED_CAPTURE_OUTCOMES.VERIFIED_CANDIDATE);
    expect(result.accounting.unresolvedReason).toBe(null);
    expect(result.accounting.startedCount).toBe(1);
    expect(result.accounting.settledCount).toBe(1);
    expect(result.accounting.limits).toMatchObject({ kind: "DIAGNOSTIC", requests: 40, paidExecution: false });
    expect(result.accounting.requests[0]).toMatchObject({
      url: operationalValue.source,
      outcome: "FINISHED",
      status: 200,
    });
    expect(result.fixtureCalls).toEqual([{
      host: new URL(operationalValue.source).hostname,
      path: new URL(operationalValue.source).pathname,
    }]);
  }, 120_000);

  it("carries the capture receipt's provenance into the binding it evidences", async () => {
    const { result } = await connectedRun({ overrides: { "catch-all": "2.25" } });
    expect(result.capture.transport).toBe("PINNED_HTTPS");
    expect(result.capture.httpStatus).toBe(200);
    expect(result.capture.selectorRef).toBe(null);
    expect(result.capture.requestedUrl).toBe(operationalValue.source);
    expect(result.capture.finalHost).toBe("apple.com");
    // The bytes the packet carries as its capture are the exact bytes the
    // runtime persisted and re-verified, named by the receipt's own hash.
    expect(result.binding.captureHash).toBe(result.capture.contentHash);
    expect(result.derived.capturedExtractHash).toBe(result.capture.objectHash);
    // The line-restored extract is a different artifact from the capture, so
    // its hash must differ; conflating them would hide the transform.
    expect(result.binding.contentHash).not.toBe(result.capture.contentHash);
    // The binding's clock is pinned to the record's artifact date. That is the
    // reason this run earns no credit, and it is reported, not hidden.
    expect(result.derived.bindingClockPinned).toBe(true);
    expect(result.derived.bindingObservedAt).not.toBe(result.derived.captureRetrievedAt);
  }, 120_000);

  it("derives the proposal from the response rather than from a constant", async () => {
    const first = await connectedRun({ overrides: { "catch-all": "2.25" }, candidate: true });
    const second = await connectedRun({ overrides: { "catch-all": "2.75" }, candidate: true });
    expect(first.result.derived.value["catch-all"]).toBe(2.25);
    expect(second.result.derived.value["catch-all"]).toBe(2.75);
    // Only the fixture response value differs between the two runs.
    expect(second.fixtureBody).toBe(first.fixtureBody.replace("catch-all: 2.25", "catch-all: 2.75"));
    expect(second.result.derived.recordValueHash).not.toBe(first.result.derived.recordValueHash);
    expect(second.result.binding.proofTargetHash).not.toBe(first.result.binding.proofTargetHash);
    // The synthetic-validation milestone's constant does not decide either run.
    expect(second.result.derived.value["catch-all"]).not.toBe(APPLE_CARD_CHANGED_CATCH_ALL);
    const written = JSON.parse(
      fs.readFileSync(path.join(second.result.written.directory, "candidate.json"), "utf8"));
    expect(written.record.value["catch-all"]).toBe(2.75);
    expect(written.recordValueHash).toBe(sha256Canonical(second.result.derived.value));
  }, 180_000);

  it("writes one inactive candidate whose locators come from the captured bytes", async () => {
    const { result } = await connectedRun({ overrides: { "catch-all": "2.25" }, candidate: true });
    expect(result.result.applied.verified).toBe(1);
    expect(result.result.applied.monetaryEligible).toBe(1);
    expect(result.result.applied.releaseBound).toBe(false);
    expect(result.result.pilotRow.state).toBe("VERIFIED");
    expect(result.credit.authoritativeCredit).toBe("NONE");

    const artifacts = new Map(result.built.packet.artifacts.map((artifact) => [artifact.kind, artifact]));
    const capture = artifacts.get("SOURCE_CAPTURE");
    const extract = artifacts.get("SOURCE_EXTRACT");
    // The capture artifact is the runtime's normalized output, which carries no
    // line breaks at all; the extract is exactly that text with the declared
    // record separator restored, and nothing else.
    expect(capture.bytes.toString("utf8")).not.toContain("\n");
    expect(sha256Bytes(capture.bytes)).toBe(result.capture.contentHash);
    expect(extract.bytes.toString("utf8")).toBe(restoreCapturedRecordLines(capture.bytes));
    const lines = extract.bytes.toString("utf8").split("\n");
    for (const locator of result.binding.locators) {
      expect(lines).toContain(locator);
    }
    expect(result.binding.locators).toContain("catch-all: 2.25");

    const status = JSON.parse(
      fs.readFileSync(path.join(result.written.directory, "status.json"), "utf8"));
    expect(status).toMatchObject({
      status: "INACTIVE",
      active: false,
      installed: false,
      published: false,
      scheduled: false,
      paidExecution: false,
    });
    expect(result.written.files.sort()).toEqual(["candidate.json", "status.json"]);
  }, 120_000);
});

describe("connected-path outcomes", () => {
  it("proposes nothing when the response repeats the operational value", async () => {
    const { result, root } = await connectedRun({ candidate: true });
    expect(result.outcome).toBe(CONNECTED_CAPTURE_OUTCOMES.UNCHANGED_NO_CANDIDATE);
    expect(result.reason).toBe("CAPTURED_VALUE_MATCHES_OPERATIONAL_RECORD");
    expect(result.derived.recordValueHash).toBe(result.operationalRecordValueHash);
    expect(result.written).toBe(null);
    expect(fs.existsSync(path.join(root, "candidate"))).toBe(false);
    // The capture still happened and is still accounted for.
    expect(result.accounting.startedCount).toBe(1);
    expect(result.accounting.unresolvedReason).toBe(null);
  }, 120_000);

  it("quarantines parser drift, a missing field and a mismatched entity", async () => {
    const drift = await connectedRun({ overrides: { "catch-all": "2.25 percent" }, candidate: true });
    expect(drift.result.outcome).toBe(CONNECTED_CAPTURE_OUTCOMES.QUARANTINED_EXTRACTION);
    expect(drift.result.reason).toBe("NOT_A_BARE_NUMBER");
    expect(drift.result.fieldPath).toBe("/catch-all");
    expect(drift.result.written).toBe(null);
    expect(fs.existsSync(path.join(drift.root, "candidate"))).toBe(false);
    // The capture is still recorded, so drift is distinguishable from silence.
    expect(drift.result.capture.contentHash).toMatch(/^[a-f0-9]{64}$/);

    const missing = await connectedRun({ overrides: { "catch-all": null } });
    expect(missing.result.outcome).toBe(CONNECTED_CAPTURE_OUTCOMES.QUARANTINED_EXTRACTION);
    expect(missing.result.reason).toBe("LABEL_ABSENT_FROM_EXTRACT");

    const duplicated = await connectedRun({
      overrides: { "catch-all": "2.25" },
      extraFields: ["catch-all: 9"],
    });
    expect(duplicated.result.outcome).toBe(CONNECTED_CAPTURE_OUTCOMES.QUARANTINED_EXTRACTION);
    expect(duplicated.result.reason).toBe("LABEL_AMBIGUOUS_IN_EXTRACT");

    const entity = await connectedRun({
      overrides: { "catch-all": "2.25" },
      entity: "rewards-card:some-other-card",
    });
    expect(entity.result.outcome).toBe(CONNECTED_CAPTURE_OUTCOMES.QUARANTINED_EXTRACTION);
    expect(entity.result.reason).toBe("ENTITY_NOT_PRESENT_IN_EXTRACT");
  }, 180_000);

  it("withholds a response that names a source URL the run did not fetch", async () => {
    const { result } = await connectedRun({
      overrides: { "catch-all": "2.25", source: "https://www.apple.com/newsroom/" },
    });
    expect(result.outcome).toBe(CONNECTED_CAPTURE_OUTCOMES.WITHHELD_EVIDENCE);
    expect(result.reason).toMatch(/captured source URL is not the record's declared source URL/);
    expect(result.written).toBe(null);
  }, 120_000);
});

describe("connected-path outcomes under forced transport behaviour", () => {
  it("withholds a removed or failing source and still settles its accounting", () => {
    const { root, result } = childRun({
      fixture: { "catch-all": "2.25" },
      env: { ADMISSION_NETWORK_FORCE: "retry" },
      candidate: true,
    });
    expect(result.outcome).toBe(CONNECTED_CAPTURE_OUTCOMES.WITHHELD_TRANSPORT);
    expect(result.reason).toBe("CANDIDATE_FETCH_FAILED");
    expect(result.capture).toBe(null);
    expect(result.written).toBe(null);
    expect(fs.existsSync(path.join(root, "candidate"))).toBe(false);
    expect(result.accounting.unresolvedReason).toBe(null);
    expect(result.accounting.startedCount).toBe(1);
    expect(result.accounting.requests[0].status).toBe(503);
  }, 180_000);

  it("accounts every redirect hop and binds the final URL the capture reached", () => {
    const { result } = childRun({
      fixture: { "catch-all": "2.25" },
      env: { ADMISSION_NETWORK_FORCE: "redirect" },
    });
    expect(result.outcome).toBe(CONNECTED_CAPTURE_OUTCOMES.VERIFIED_CANDIDATE);
    expect(result.accounting.startedCount).toBe(2);
    expect(result.accounting.settledCount).toBe(2);
    expect(result.accounting.requests.map((request) => request.status)).toEqual([302, 200]);
    expect(result.capture.finalUrl).toBe("https://www.apple.com/final");
    expect(result.binding.sourceUrl).toBe(operationalValue.source);
    expect(result.binding.finalUrl).toBe("https://www.apple.com/final");
  }, 180_000);
});
