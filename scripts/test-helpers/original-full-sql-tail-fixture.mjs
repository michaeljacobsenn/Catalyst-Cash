// Declared synthetic SQL-tail inputs only; never recovered C149 clock evidence or a real cycle.
import crypto from "node:crypto";
import path from "node:path";
import { canonicalCatalogJson as canonical } from "../../shared/catalogEnvelopeSignature.js";
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const names = ["retention-health.json", "source-observations.json", "work-plan.json", "run-summary.json", "request-admission.txt"];
export function originalFullSqlTailSyntheticFixture(document) {
  const initial = structuredClone(document.logicalAtRetention.logicalState), id = document.frame.attempt.attemptId, root = path.dirname(document.frame.namespace);
  const stateRoot = path.dirname(path.dirname(root)), base = Date.parse("2026-10-22T17:00:00.000Z"), clock = offset => new Date(base + offset).toISOString();
  const selected = document.frame.trace.slice(document.frame.trace.findIndex(row => row.method === "buildWorkPlan"));
  const by = name => selected.filter(row => row.method === name), plan = structuredClone(by("buildWorkPlan")[0]), preview = structuredClone(by("previewAttemptCommitState")[0]);
  plan.clocks = Array.from({ length: 10 }, (_, i) => clock(i + 1));
  plan.uuids = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"];
  preview.clocks = Array.from({ length: 8 }, (_, i) => clock(i + 11));
  const trace = [plan, preview], artifactTexts = names.map((name, i) => ({ name, text: i === 4 ? "SYNTHETIC_JOURNAL_ONLY\n" : canonical({ type: "SYNTHETIC_ARTIFACT_ONLY", name, transport: { hostScheduler: { totalWaitMs: 499.71500000000015 } } }) + "\n" }));
  for (const [i, artifact] of artifactTexts.entries()) {
    const mediaType = i === 4 ? "text/plain" : "application/json", value = i === 4 ? artifact.text : JSON.parse(artifact.text), stagedPath = path.join(stateRoot, "artifacts/inflight", id, artifact.name);
    trace.push({ method: "writeArtifact", arguments: i === 4 ? [id, artifact.name, value, mediaType] : [id, artifact.name, value], clocks: [], uuids: ["00000000-0000-4000-8000-" + String(i + 10).padStart(12, "0")], returned: null, completed: true });
    trace.push({ method: "recordArtifact", arguments: [id, { name: artifact.name, sha256: hash(artifact.text), byteLength: Buffer.byteLength(artifact.text), mediaType, stagedPath }], clocks: [clock(20 + i)], uuids: [], returned: null, completed: true });
  }
  const commit = structuredClone(by("commitAttempt")[0]); commit.clocks = [clock(60)]; commit.arguments[1].durationMs = 1019;
  const nested = structuredClone(preview); nested.clocks = Array.from({ length: 8 }, (_, i) => clock(40 + i));
  const publish = structuredClone(by("publish")[0]); publish.clocks = [clock(61)];
  const mark = structuredClone(by("markPublished")[0]); mark.clocks = Array.from({ length: 6 }, (_, i) => clock(62 + i)); mark.arguments[2] = clock(61);
  const remote = structuredClone(by("upsertRemoteDelivery")[0]); remote.clocks = [clock(69)]; remote.arguments[1].nextRetryAt = new Date(base + 68 + 15 * 60000).toISOString();
  trace.push(commit, nested, publish, mark, remote);
  for (const [i, row] of trace.entries()) { row.index = i; row.returned = null; }
  return { preRetention: initial, stateRoot, attemptId: id, trace, artifactTexts, startedMs: base - 1000, summaryMs: base + 19, retryClockMs: base + 68 };
}
