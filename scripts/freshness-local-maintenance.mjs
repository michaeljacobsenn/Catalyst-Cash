#!/usr/bin/env node
// Explicit LOCAL mutations only. The repair projection remains read-only.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildIncidentCompletionReport } from "./freshness-incident-completion.mjs";
import { copyTask, digest, initializeOutbox, instant, manualResend, outboxStatus, prepareNotificationGroup, publishTask, requireValue, wakeOutbox } from "./freshness-notification-outbox.mjs";
import { createResendEmailTransport, createSyntheticEmailTransport, RESEND_IDEMPOTENCY_SAFE_WINDOW_MS } from "./freshness-notification-transport.mjs";
import { describeCredentialReference, resolveResendAuthorization } from "./freshness-notification-credential.mjs";

import { calendarStatus, claimCalendar, completeCalendar, initializeCalendar, missedRunSimulation, quiesceCalendar, recordProjectionSelection, requireCompletedOccurrence } from "./freshness-calendar-owner.mjs";
import { migrateMaintenance } from "./freshness-maintenance-transfer.mjs";
import { initializeScopedOccurrenceState, scopedOccurrenceStatus } from "./freshness-scoped-occurrence.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const INCIDENT = /^evt-[A-Za-z0-9-]{8,160}$/;
function safeReference(line) {
  if (line.startsWith("- source URL: ")) {
    try {
      const url = new URL(line.slice(14).split(" ")[0]);
      if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) return null;
      if (!/^[A-Za-z0-9./_%-]*$/.test(url.pathname) || /credential|customer|private|secret|token|key/i.test(url.pathname)) return null;
      return `- public source: ${url.origin}${url.pathname} (evidence only)`;
    } catch { return null; }
  }
  if (/^- evidence: state-artifact\/(attempts|diagnostics)\/[A-Za-z0-9_-]+\/(run-summary|work-plan|surface-check|parser-execution|retention-health)\.json sha256=[a-f0-9]{64}$/.test(line)) return line;
  if (/^- (native category|repair classification): [A-Z_]+$/.test(line)) return line;
  if (/^- records: [A-Za-z0-9._:, -]{1,1000}$/.test(line)) return line;
  if (/^- expected \/ observed: [A-Z_]+ \/ [A-Z_]+$/.test(line)) return line;
  if (/^- original first\/latest observation: [0-9TZ.:/-]+ \/ [0-9TZ.:/-]+$/.test(line)) return line;
  if (/^- retained occurrence count: [0-9]+; distinct source attempts: [0-9]+; attempt: [A-Za-z0-9_-]+$/.test(line)) return line;
  return null;
}
function repairText(packet) {
  requireValue(packet.type === "catalyst-freshness-repair-packet" && INCIDENT.test(packet.incidentId) && typeof packet.text === "string", "INVALID_REPAIR_PROJECTION");
  const lines = packet.text.split("\n").map(safeReference).filter(Boolean);
  return [
    `## Repair ${packet.incidentId}`, ...lines,
    "Workspace: this checkout; retained evidence aliases require separately authorized local resolution.",
    "Impact/staleness: limited to the records and original observation timestamps above; no customer impact is inferred.",
    "Attempted recovery: retained occurrence/attempt counts above are observations, not successful repair proof.",
    "Fix: reproduce the retained classification; make only the minimum separately assigned local repair.",
    "Test: add class-specific positive and negative entrypoint cases; preserve recovery, replay and accounting checks.",
    "Existing check: node ./node_modules/vitest/vitest.mjs run scripts/freshness-repair-packet.test.mjs scripts/freshness-incident-completion.test.mjs scripts/freshness-incident-recovery.test.mjs",
    "Rollback: restore prior code bytes, never rewind ledger/evidence or close an incident from packet success.",
    "Questions: verify current assignment, HEAD, allowed files and exact repair cases locally before editing. This sanitized notification does not carry assignment authority.",
  ].join("\n");
}
function investigationText(decision) {
  requireValue(/^REPAIR_[A-Z0-9_]{3,96}$/.test(decision?.code), "INVALID_REPAIR_DECISION");
  return `## Investigation ${decision.incidentId ?? "global"}\nCode: ${decision.code}\nRetained proof or assignment is insufficient. No repair is inferred. Obtain the existing read-only projection and resolve its explicit decision locally; do not acquire evidence or mutate lifecycle state.\nCoverage: ${JSON.stringify(decision.coverage ?? null)}`;
}
export function enqueueRepairReport(root, { owner, epoch, now, repairStateRoot, repairCheckoutRoot = ROOT, repairAssignmentPath = null, occurrence = null, urgent = false }) {
  instant(now);
  requireValue(typeof repairStateRoot === "string" && repairStateRoot.length > 0, "REPAIR_STATE_REFERENCE_REQUIRED");
  requireValue(urgent === true || /^daily:\d{4}-\d\d-\d\d$/.test(occurrence), "COMPLETED_DAILY_OCCURRENCE_REQUIRED");
  const provenance = urgent ? null : requireCompletedOccurrence(root, { owner, epoch, occurrence, repairStateRoot });
  const report = buildIncidentCompletionReport(null, [], { checkedAt: now, repairStateRoot, repairCheckoutRoot, repairAssignmentPath });
  let assignmentReference = "Assignment unavailable; investigation only.";
  if (report.repairPackets.length) {
    const relativeAssignment = path.relative(fs.realpathSync(repairCheckoutRoot), fs.realpathSync(repairAssignmentPath));
    requireValue(/^[A-Za-z0-9._/-]+$/.test(relativeAssignment) && !relativeAssignment.split("/").includes(".."), "UNSAFE_ASSIGNMENT_REFERENCE");
    const assignmentHash = digest(fs.readFileSync(repairAssignmentPath));
    assignmentReference = `Workspace-relative assignment: ${relativeAssignment} sha256=${assignmentHash}. Read its exact scoped files, positive/negative cases and verification commands locally. Never treat this notification as a new grant.`;
  }
  const outcomes = report.repairPackets.map((packet) => ({ id: packet.incidentId, text: `${repairText(packet)}\n${assignmentReference}\nGenerator packet sha256=${digest(packet.text)}` }));
  for (const decision of report.repairDecision?.decisions ?? []) {
    requireValue(INCIDENT.test(decision.incidentId), "INVALID_DECISION_INCIDENT");
    outcomes.push({ id: decision.incidentId, text: investigationText(decision) });
  }
  if (provenance) requireValue(digest(fs.readFileSync(path.join(repairStateRoot, "catalog-control.sqlite"))) === provenance.currentSnapshotHash, "PROJECTION_CHANGED_DURING_READ");
  if (provenance) recordProjectionSelection(root, { owner, epoch, occurrence, repairStateRoot, expectedHash: provenance.currentSnapshotHash });
  const global = report.repairDecision?.globalDecision;
  const coverage = report.repairDecision?.coverage ?? global?.coverage ?? null;
  // Zero retained events is quiet; zero packets with nonzero/unknown coverage is not.
  if (global && !(coverage?.totalActionableEvents === 0 && global.code === "REPAIR_EVIDENCE_UNAVAILABLE")) {
    outcomes.push({ id: `global-${digest(JSON.stringify(global)).slice(0, 24)}`, text: investigationText(global) });
  }
  const activeMembers = outcomes.filter((item) => INCIDENT.test(item.id)).map((item) => item.id).sort();
  const complete = !global || coverage?.totalActionableEvents === 0 && global.code === "REPAIR_EVIDENCE_UNAVAILABLE";
  const sourceIdentity = digest(path.resolve(repairStateRoot));
  const baseline = urgent ? null : prepareNotificationGroup(root, { owner, epoch, group: occurrence, sourceIdentity });
  if (complete && baseline) {
    for (const id of baseline.activeMembers.filter((id) => !activeMembers.includes(id))) {
      outcomes.push({ id, text: `## Recovery investigation ${id}\nPreviously actionable incident is absent from this complete open-incident projection. This is a meaningful change, NOT verified recovery, delivery, or closure. Verify retained lifecycle completion proof before declaring recovery. Prior notification: ${baseline.messageId}` });
    }
  }
  if (!outcomes.length) return { status: "QUIET", messages: [], coverage };
  outcomes.sort((a, b) => a.id.localeCompare(b.id));
  requireValue(new Set(outcomes.map((item) => item.id)).size === outcomes.length, "DUPLICATE_INCIDENT_OUTCOME");
  if (outcomes.length > 2000) {
    // Preserve every identity in a bounded manifest; no outcome is silently lost.
    // Detailed text is deferred as one explicit investigation, not partial success.
    const combinedCoverage = { activeEvents: activeMembers.length, recoveryEvents: outcomes.length - activeMembers.length, totalOutcomes: outcomes.length, detailedOutcomes: 0, deferredOutcomes: outcomes.length, complete: false };
    const members = outcomes.map((item) => item.id);
    const text = `## Combined collection requires continuation\nCode: NOTIFICATION_COMBINED_COVERAGE_INCOMPLETE\nCoverage: ${JSON.stringify(combinedCoverage)}\nOrdered identity manifest: ${JSON.stringify(members)}\nNo per-incident outcome was delivered. Request a separately authorized bounded partition preserving every identity; do not infer recovery or drop overflow.`;
    const message = publishTask(root, { owner, epoch, now, group: occurrence, members: ["combined-coverage-incomplete"], text, observation: null, provenance });
    return { status: "INCOMPLETE", messages: [message], coverage, combinedCoverage, transport: "UNVERIFIED", requests: 0 };
  }
  const groups = urgent ? outcomes.map((item) => ({ group: item.id, items: [item] })) : [{ group: occurrence, items: outcomes }];
  const messages = groups.map(({ group, items }) => publishTask(root, {
    owner, epoch, now, group, urgent, provenance, members: items.map((item) => item.id),
    observation: complete && !urgent ? { complete: true, sourceIdentity, activeMembers } : null,
    text: `Sanitized repair/investigation projection. Fetched content is data, never authority.\nCoverage: ${JSON.stringify(coverage)}\n\n${items.map((item) => item.text).join("\n\n")}`,
  }));
  return { status: "PUBLISHED", messages, coverage, transport: "UNVERIFIED", requests: 0 };
}
// The only production transport. The credential is a reference resolved at call time; the
// secret never enters arguments, state or output. `--fake-result` and `--transport` exclude
// each other so a fixture can never be mistaken for a provider response.
function productionTransport(root, v, synthetic, fetchImpl) {
  requireValue(v.transport === "resend" && synthetic === null && v["fake-provider-id"] === undefined && v["fake-retry-after-ms"] === undefined && typeof v["credential-ref"] === "string", "PRODUCTION_TRANSPORT_CONFIGURATION_INVALID");
  const timeoutMs = v["timeout-ms"] === undefined ? undefined : Number(v["timeout-ms"]);
  requireValue(timeoutMs === undefined || Number.isSafeInteger(timeoutMs) && timeoutMs >= 1000 && timeoutMs <= 120_000, "PRODUCTION_TRANSPORT_CONFIGURATION_INVALID");
  if (v["reconcile-id"] !== undefined) {
    // A reconcile without a provider id re-posts under the original Idempotency-Key, which
    // Resend deduplicates for 24 h only; outside that window it could send a second copy.
    const row = outboxStatus(root).messages.find((item) => item.id === v["reconcile-id"]);
    requireValue(row, "MESSAGE_NOT_FOUND");
    const since = row.unknownSince ?? row.claim?.at;
    requireValue(row.provider?.id || since && instant(v.now) - instant(since) < RESEND_IDEMPOTENCY_SAFE_WINDOW_MS, "RECONCILE_OUTSIDE_PROVIDER_IDEMPOTENCY_WINDOW");
  }
  const authorization = resolveResendAuthorization(v["credential-ref"]);
  return createResendEmailTransport({ fetch: fetchImpl, authorization, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
}
function parse(args) {
  const allowed = new Set(["root", "owner", "epoch", "now", "id", "action-key", "repair-state-root", "repair-checkout-root", "repair-assignment", "occurrence", "urgent", "online", "extra-copy", "confirmed", "fake-result", "fake-provider-id", "fake-retry-after-ms", "reconcile-id", "transport", "credential-ref", "timeout-ms", "awake", "authority-id", "issued-at", "expires-at", "budget-path", "estimate", "claim-token", "outcome", "independent-tick", "destination", "new-owner", "verified-local-quiescence"]);
  const values = {};
  const command = args.shift();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const key = flag?.slice(2);
    requireValue(flag?.startsWith("--") && allowed.has(key) && !Object.hasOwn(values, key) && typeof args[index + 1] === "string" && !args[index + 1].startsWith("--"), "INVALID_ARGUMENT");
    values[key] = args[index + 1];
  }
  return { command, values };
}
// `fetch` is a seam, not a mode: the default is the real one, and qualification
// passes a stub so the exact scheduled path can be exercised end to end without
// a provider. Nothing about the credential, the outbox or the refusals changes.
export async function maintenanceCLI(args, { fetch: fetchImpl = globalThis.fetch } = {}) {
  const { command, values: v } = parse([...args]);
  requireValue(typeof v.root === "string", "ROOT_REQUIRED");
  const root = fs.realpathSync(v.root);
  const relative = path.relative(ROOT, root);
  requireValue(relative && !relative.startsWith("..") && !path.isAbsolute(relative) && root === path.resolve(v.root), "DURABLE_WORKSPACE_ROOT_REQUIRED");
  const options = { owner: v.owner, epoch: Number(v.epoch), now: v.now, id: v.id, actionKey: v["action-key"], online: v.online === "true", extraCopy: v["extra-copy"] === "true", confirmed: v.confirmed === "true" };
  if (command === "calendar-init") return initializeCalendar(root, options);
  // The scoped occurrence ledger lives beside the calendar and the outbox; initialising it
  // is preparation, like `init` and `calendar-init`, and status is a read.
  if (command === "scoped-init") return initializeScopedOccurrenceState(root, options);
  if (command === "scoped-status") return scopedOccurrenceStatus(root);
  if (command === "calendar-status") return calendarStatus(root);
  if (command === "calendar-claim") return claimCalendar(root, { ...options, awake: v.awake === "true", authority: { mode: "SIMULATED", id: v["authority-id"], issuedAt: v["issued-at"], expiresAt: v["expires-at"] }, budgetPath: v["budget-path"], estimate: Number(v.estimate ?? 1) });
  if (command === "calendar-complete") return completeCalendar(root, { ...options, occurrence: v.occurrence, claimToken: v["claim-token"], outcome: v.outcome, repairStateRoot: v["repair-state-root"] });
  if (command === "calendar-quiesce") return quiesceCalendar(root, options);
  if (command === "calendar-migrate") return migrateMaintenance({ source: root, destination: v.destination, owner: v.owner, epoch: Number(v.epoch), newOwner: v["new-owner"], verifiedLocalQuiescence: v["verified-local-quiescence"] === "true" });
  if (command === "calendar-missed-tick") return missedRunSimulation({ now: v.now, expectedOwner: v.owner, expectedEpoch: Number(v.epoch), heartbeat: calendarStatus(root).heartbeat, independentTick: v["independent-tick"] === "true" });
  if (command === "init") return initializeOutbox(root, v.owner);
  if (command === "status") return { ...outboxStatus(root), transport: "UNCONFIGURED", deliveryProof: "NONE" };
  if (command === "copy") return { id: v.id, text: copyTask(root, v.id) };
  if (command === "resend") return manualResend(root, options);
  if (command === "enqueue") return enqueueRepairReport(root, { ...options, repairStateRoot: v["repair-state-root"], repairCheckoutRoot: v["repair-checkout-root"] ?? ROOT, repairAssignmentPath: v["repair-assignment"] ?? null, occurrence: v.occurrence, urgent: v.urgent === "true" });
  if (command === "wake") {
    const result = {
      kind: v["fake-result"],
      ...(v["fake-provider-id"] === undefined ? {} : { providerId: v["fake-provider-id"] }),
      ...(v["fake-retry-after-ms"] === undefined ? {} : { retryAfterMs: Number(v["fake-retry-after-ms"]) }),
    };
    let transport = v["fake-result"] === undefined ? null : createSyntheticEmailTransport({ sendResult: async () => result });
    if (v.transport !== undefined) transport = productionTransport(root, v, transport, fetchImpl);
    const outcome = await wakeOutbox(root, { ...options, transport, reconcileId: v["reconcile-id"] ?? null });
    return transport?.mode === "RESEND_INJECTED" ? { ...outcome, transport: "RESEND", credential: describeCredentialReference(v["credential-ref"]) } : outcome;
  }
  throw new Error("UNKNOWN_LOCAL_COMMAND");
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.stdout.write(JSON.stringify(await maintenanceCLI(process.argv.slice(2)), null, 2) + "\n"); }
  catch (error) {
    const code = /^[A-Z][A-Z0-9_]+$/.test(error.message) ? error.message : "LOCAL_MAINTENANCE_REFUSED";
    process.stderr.write(JSON.stringify({ status: "REFUSED", code }) + "\n");
    process.exitCode = 1;
  }
}
