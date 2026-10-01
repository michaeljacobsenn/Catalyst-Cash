// G1's refusals that need no runtime. The connected path (template → TEST capture → register →
// TEST host signatures → G2) runs against the staged runtimes in the exact lane
// (`freshness-pilot-g3-connected.node-test.mjs`).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertRegistrationRuntimeAllowed, capturedOutcomeFor, cohortRecords, registerCapturedSources, templateSha256,
} from "./freshness-pilot-source-registration.mjs";
import { derivePilotRegistrationTemplate, readPilotRegistrationPolicy } from "./freshness-pilot-registration-source.mjs";

const POLICY = readPilotRegistrationPolicy();
const [PAYPAL, ONEPAY] = POLICY.records;
const PROD = "a".repeat(64), TEST = "b".repeat(64);
const cleanups = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });
const tempDir = (parent = os.tmpdir()) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(parent, "g1-unit-")));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const template = (record = PAYPAL) => derivePilotRegistrationTemplate({ policy: POLICY,
  cohortRecord: { recordId: record.recordId, surfaceId: record.surfaceId, sourceUrl: record.sourceUrl }, verifiedAt: "2026-10-01T12:00:00.000Z" });
const journal = (entries) => {
  const dir = tempDir();
  for (const [index, { intent, outcome }] of entries.entries()) {
    fs.writeFileSync(path.join(dir, `k${index}.intent.json`), JSON.stringify(intent));
    if (outcome) fs.writeFileSync(path.join(dir, `k${index}.outcome.json`), JSON.stringify(outcome));
  }
  return dir;
};
const intentFor = (t, overrides = {}) => ({ sourceId: t.sourceId, templateSha256: templateSha256(t), url: t.urls[0].url,
  registrationPolicyHash: "6b3d95ce0986bf74ccaf742a8d2518de43ecfa0342b77faabd40d2ce02c22ebf", ...overrides });
const outcomeFor = (t, overrides = {}) => ({ error: null, citation: { sourceId: t.sourceId, objectHash: "c".repeat(64), receiptHash: "d".repeat(64) }, ...overrides });

describe("G1 registers only what the qualified runtime may register where", () => {
  it("accepts the qualified verifier on any root and a TEST replay verifier only on a disposable one", () => {
    const disposable = tempDir();
    expect(assertRegistrationRuntimeAllowed({ runtimeRootHash: PROD, qualifiedRootHash: PROD, stateRoot: disposable })).toBe("PRODUCTION");
    expect(assertRegistrationRuntimeAllowed({ runtimeRootHash: TEST, qualifiedRootHash: PROD, stateRoot: disposable })).toBe("TEST");
    const production = tempDir(path.join(os.homedir()));
    expect(() => assertRegistrationRuntimeAllowed({ runtimeRootHash: TEST, qualifiedRootHash: PROD, stateRoot: production }))
      .toThrow(expect.objectContaining({ code: "REGISTRATION_TEST_RUNTIME_ON_PRODUCTION_ROOT" }));
    expect(() => assertRegistrationRuntimeAllowed({ runtimeRootHash: "x", qualifiedRootHash: PROD, stateRoot: disposable }))
      .toThrow(expect.objectContaining({ code: "REGISTRATION_RUNTIME_UNVERIFIED" }));
  });

  it("registers exactly the descriptor's cohort", () => {
    const boundedPilot = { selectedRecords: [PAYPAL, ONEPAY].map(({ recordId, surfaceId, sourceUrl }) => ({ recordId, surfaceId, sourceUrl })) };
    expect(cohortRecords({ descriptor: { cohort: { recordIds: [ONEPAY.recordId, PAYPAL.recordId] } }, boundedPilot })).toHaveLength(2);
    expect(() => cohortRecords({ descriptor: { cohort: { recordIds: [PAYPAL.recordId] } }, boundedPilot }))
      .toThrow(expect.objectContaining({ code: "REGISTRATION_RECORD_OUTSIDE_COHORT" }));
  });
});

describe("G1 never captures: it needs exactly one completed capture of exactly this template", () => {
  it("finds the one completed outcome whose intent names this template", () => {
    const t = template();
    const dir = journal([{ intent: intentFor(t), outcome: outcomeFor(t) }, { intent: intentFor(template(ONEPAY)), outcome: outcomeFor(template(ONEPAY)) }]);
    expect(capturedOutcomeFor({ journalDirectory: dir, template: t }).citation.sourceId).toBe(t.sourceId);
  });

  it("refuses no capture, an uncertain one, a failed one, or two", () => {
    const t = template();
    for (const entries of [[], [{ intent: intentFor(t) }], [{ intent: intentFor(t), outcome: outcomeFor(t, { error: "FETCH_ERROR", citation: null }) }],
      [{ intent: intentFor(t), outcome: outcomeFor(t) }, { intent: intentFor(t), outcome: outcomeFor(t) }]]) {
      expect(() => capturedOutcomeFor({ journalDirectory: journal(entries), template: t }))
        .toThrow(expect.objectContaining({ code: "REGISTRATION_CAPTURE_NOT_COMPLETED" }));
    }
  });

  it("refuses a capture of another template, URL or policy", () => {
    const t = template();
    const other = { ...t, metadata: { ...t.metadata, officialHostAttestations: [{ ...t.metadata.officialHostAttestations[0], verifiedAt: "2026-10-02T00:00:00.000Z" }] } };
    for (const intent of [intentFor(t, { templateSha256: templateSha256(other) }), intentFor(t, { url: "https://www.paypal.com/elsewhere" }),
      intentFor(t, { registrationPolicyHash: "0".repeat(64) })]) {
      expect(() => capturedOutcomeFor({ journalDirectory: journal([{ intent, outcome: outcomeFor(t) }]), template: t }))
        .toThrow(expect.objectContaining({ code: "REGISTRATION_CAPTURE_NOT_THIS_TEMPLATE" }));
    }
  });
});

describe("register refuses before submitting anything", () => {
  const harness = ({ receipt, active = null }) => {
    const stateRoot = tempDir();
    fs.mkdirSync(path.join(stateRoot, "operations"));
    fs.writeFileSync(path.join(stateRoot, "operations", "catalog-control.json"), JSON.stringify({ catalogVersion: "2026-09-08.1", generatedAt: "2026-09-30T00:00:00.000Z" }));
    const t = template();
    const templates = tempDir();
    const file = path.join(templates, "paypal.template.json");
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, type: "pilot-registration-template", recordId: PAYPAL.recordId, templateSha256: templateSha256(t), template: t }));
    const calls = [];
    const ledger = {
      surfaceReviewPolicy: () => ({ coverageRosterArtifactHash: "e".repeat(64), releaseId: "f".repeat(64) }), getMeta: () => "f".repeat(64),
      db: { prepare: (sql) => ({ get: () => (sql.startsWith("SELECT registry_hash") ? active : receipt) }) },
    };
    const options = { descriptor: { stateRoot, cohort: { recordIds: [PAYPAL.recordId] } },
      boundedPilot: { selectedRecords: [{ recordId: PAYPAL.recordId, surfaceId: PAYPAL.surfaceId, sourceUrl: PAYPAL.sourceUrl }] },
      ledger, registration: { verifyGovernedRegistrationContract: () => ({}) }, hashJson: (value) => JSON.stringify(value).length.toString(16).padStart(64, "0"),
      invoke: (args) => { calls.push(args); return { status: 0, stdout: JSON.stringify({ events: [] }) }; }, runtimeRoot: "/runtime",
      reregisterGovernedRelease: (releaseId) => calls.push(["reregister", releaseId]),
      templateFiles: [file], journalDirectory: journal([{ intent: intentFor(t), outcome: outcomeFor(t) }]), workDirectory: path.join(stateRoot, "work") };
    return { calls, options, run: () => registerCapturedSources(options) };
  };

  it("refuses a receipt that was not bound to the completed source", () => {
    const h = harness({ receipt: { source_registry_hash: "0".repeat(64), content_object_hash: "c".repeat(64) } });
    expect(h.run).toThrow(expect.objectContaining({ code: "REGISTRATION_RECEIPT_MISMATCH" }));
    // No runtime tool ran: only the idempotent start-up re-registration of the root's own release.
    expect(h.calls).toEqual([["reregister", "f".repeat(64)]]);
  });

  it("skips a source that is already active as exactly this completed source, and only claims the host events", () => {
    const hashJson = (value) => JSON.stringify(value).length.toString(16).padStart(64, "0");
    const t = template();
    const completed = { ...t, metadata: { ...t.metadata, officialHostAttestations: t.metadata.officialHostAttestations.map((intent) => ({ ...intent, evidenceHash: "c".repeat(64) })) } };
    const h = harness({ receipt: null, active: { registry_hash: hashJson(completed) } });
    expect(h.run().registered).toEqual([expect.objectContaining({ status: "ALREADY_REGISTERED" })]);
    expect(h.calls.map((call) => call[0])).toEqual(["reregister", "/runtime/tools/claim-work.mjs"]);
  });

  it("refuses an active source under the same id that is not this completed source (another policy or capture)", () => {
    const h = harness({ receipt: null, active: { registry_hash: "1".repeat(64) } });
    expect(h.run).toThrow(expect.objectContaining({ code: "REGISTRATION_SOURCE_STALE" }));
  });

  it("refuses when re-registration leaves another governed release in place", () => {
    const h = harness({ receipt: null, active: null });
    const run = () => registerCapturedSources({ ...h.options, reregisterGovernedRelease: () => { h.options.ledger.getMeta = () => "9".repeat(64); } });
    expect(run).toThrow(expect.objectContaining({ code: "REGISTRATION_GOVERNED_RELEASE_CHANGED" }));
  });

});
