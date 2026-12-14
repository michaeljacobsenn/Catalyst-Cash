// Local bridge: regular maintenance verifies selection first; scoped runs claim before selector/spawn. It never installs a timer.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { verifyExactTuple } from "./freshness-exact-tuple.mjs";
import { maintenanceCLI } from "./freshness-local-maintenance.mjs";
import { reconcileScopedOccurrence, recoverInterruptedScopedOccurrence, runScopedOccurrence, scopedOccurrenceStatus } from "./freshness-scoped-occurrence.mjs";
import { admitAuthenticatedScopedOccurrence } from "./freshness-scoped-admission.mjs";
import { compileVerifiedScopedOccurrence } from "./bounded-scoped-compiler.mjs";
import { projectScopedCompilationReceipt } from "./freshness-counted-inventory.mjs";
import { createScopedReportTransport, resolveScopedReportAuthorization } from "./freshness-scoped-report-transport.mjs";
import { describeCredentialReference } from "./freshness-notification-credential.mjs";
import { publishTask } from "./freshness-notification-outbox.mjs";
import { PINNED_CATALOG_PUBLIC_KEYS } from "../shared/catalogSigningKeys.js";
import { assertC341IsolatedRole, readC341IsolatedMacContext } from "./freshness-c341-isolated-context.mjs";
import { verifyRecordProofNativeVerifier } from "./record-proof-native-verifier.mjs";
import { isExactA6PilotScope } from "../shared/a6PilotScopes.js";

import { pilotInventoryContract } from "../shared/a6PilotInventory.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";
import { c341ReportAssignments } from "../worker/src/routes/catalogControlC341PilotMonitor.js";
import { validCurrentScopedInventoryBinding } from "../shared/a6ScopedInventoryBinding.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Only the generated selector beside this committed bridge is eligible by default; the
// canonical production selector pins a different root. Harness callers inject the same
// bootstrapped selector explicitly. For scoped runs the generated module is imported only
// after admission has actually been proven, so an ordinary checkout refuses before any
// selector load; every injected callback is type-checked before that point.
async function defaultSelection({ executeSelection, verifySelection }) {
  if (executeSelection !== null && verifySelection !== null) return { executeSelection, verifySelection };
  const selector = await import(pathToFileURL(path.join(ROOT, "scripts/disposable-option-b-protected-selection.mjs")).href);
  return { executeSelection: executeSelection ?? selector.supervisedExecutableSelection, verifySelection: verifySelection ?? selector.verifyExecutableSelection };
}
function scopedInput(args) {
  if (!Array.isArray(args) || args.length !== 3 || args[0] !== "scoped-run" || args[1] !== "--scoped-input") throw new Error("SCOPED_INPUT_REQUIRED");
  const file = path.resolve(args[2]);
  if (!fs.lstatSync(file).isFile() || fs.realpathSync(file) !== file) throw new Error("UNSAFE_SCOPED_INPUT");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
async function verifySelectionBinding(stageDirectory, input, { verifySelection, verifyTuple = verifyExactTuple }) {
  const selection = await verifySelection(stageDirectory);
  if (input?.assignment?.selectionHash !== selection.selectionHash || input.assignment.stageDirectory !== selection.directory || typeof input.assignment.protectedRoot !== "string" || !path.isAbsolute(input.assignment.protectedRoot)) throw new Error("SCOPED_SELECTION_BINDING_REQUIRED");
  const manifest = JSON.parse(fs.readFileSync(selection.manifestFile, "utf8"));
  return verifyTuple({ tuple: manifest.localMaintenanceTuple, applicationRoot: selection.app.checkout, implementationRoot: ROOT, runtimeRoot: path.join(selection.directory, "runtime") });
}
export async function simulatedMaintenanceBridge({ stage, args, reportScoped = null, admitScoped = null, executeSelection = null, compileScoped = null, verifySelection = null, verifyTuple = verifyExactTuple }) {
  if (!Array.isArray(args) || !["status", "copy", "enqueue", "wake", "calendar-status", "calendar-missed-tick", "scoped-run"].includes(args[0])) throw new Error("SIMULATED_MAINTENANCE_COMMAND_REQUIRED");
  if (args[0] === "wake" && !args.includes("--fake-result")) throw new Error("SYNTHETIC_TRANSPORT_REQUIRED");
  for (const callback of [reportScoped, admitScoped, executeSelection, compileScoped, verifySelection]) {
    if (callback !== null && typeof callback !== "function") throw new Error("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
  }
  if (args[0] === "scoped-run") {
    if (reportScoped === null || admitScoped === null) throw new Error("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
    const input = scopedInput(args); let binding = null;
    const admitted = await admitScoped({ assignment: input.assignment, owner: input.owner, ownerEpoch: input.epoch, now: input.now });
    if (!admitted?.authority || typeof admitted.authority !== "object") throw new Error("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
    ({ executeSelection, verifySelection } = await defaultSelection({ executeSelection, verifySelection }));
    const outcome = await runScopedOccurrence({ root: input.root, owner: input.owner, epoch: input.epoch, now: input.now,
      completedAt: input.completedAt ?? input.now, assignment: { ...input.assignment, stageRoot: input.assignment.protectedRoot }, authority: admitted.authority, admissionAuthorityHash: admitted.authorityHash, authorityEvidence: admitted.authorityEvidence,
       report: reportScoped, execute: async (protectedRoot, claim, retainExecution) => {
      binding = await verifySelectionBinding(stage, input, { verifySelection, verifyTuple });
       const execution = await executeSelection(protectedRoot, { claim, authorityHash: admitted.authorityHash });
       retainExecution(execution);
       return compileScoped ? compileScoped({ execution, binding, claim, authorityHash: admitted.authorityHash, input: structuredClone(input), authority: structuredClone(admitted.authority) }) : execution;
    } });
    return { binding, outcome, authority: "NONE", enabled: false, operationalCredit: "NONE" };
  }
  ({ verifySelection } = await defaultSelection({ executeSelection, verifySelection }));
  const selection = await verifySelection(stage);
  const manifest = JSON.parse(fs.readFileSync(selection.manifestFile, "utf8"));
  const binding = verifyTuple({ tuple: manifest.localMaintenanceTuple, applicationRoot: selection.app.checkout, implementationRoot: ROOT, runtimeRoot: path.join(selection.directory, "runtime") });
  const outcome = await maintenanceCLI(args);
  return { binding, outcome, authority: "NONE", enabled: false, operationalCredit: "NONE" };
}
// Scheduled delivery is a second, narrower entrypoint rather than a relaxation
// of the first. The simulated bridge above can only ever drive a fixture
// transport, and that refusal is exactly what makes its evidence safe to produce
// without authority; removing it would turn every qualification run into a
// potential send. So the production notification path repeats the binding the
// simulated bridge does — verified selection, then the exact tuple over the same
// application/implementation/runtime triple — and mirrors the refusal in the
// other direction: a fixture result is no more acceptable here than a provider
// was acceptable there. It carries no authority and earns no operational credit;
// it delivers what the outbox already holds, and nothing else.
//
// Ownership, stated once. This entrypoint is the production dispatcher for the
// Mac's durable outbox (`<maintenance-root>/outbox.json` -> Resend). The
// Worker's alert outbox is dispatched by its own cron, over Discord. Neither
// sends the other's notifications.
const NOTIFICATION_COMMANDS = ["status", "copy", "resend", "wake"];
const FIXTURE_FLAGS = ["--fake-result", "--fake-provider-id", "--fake-retry-after-ms"];
// The tuple binds the code. It cannot bind the durable state, because neither the
// manifest nor the selection names a maintenance root — so the outbox this run
// dispatched is resolved here, exactly once, and reported. A caller that already
// knows which outbox it means pins it with `expectedRoot`; a cycle receipt that
// does not name an outbox is not evidence about any particular one.
function notificationOutboxRoot(args) {
  const index = args.indexOf("--root");
  if (index < 0 || typeof args[index + 1] !== "string" || args.indexOf("--root", index + 1) >= 0) throw new Error("PRODUCTION_OUTBOX_ROOT_REQUIRED");
  try { return fs.realpathSync(args[index + 1]); } catch { throw new Error("PRODUCTION_OUTBOX_ROOT_UNRESOLVED"); }
}
// The durable state the run touched, by its bytes. Owner and epoch come from the
// state as it stood before the command, so the receipt names what was dispatched
// rather than whatever a concurrent owner change left behind; the seal is read
// after, because sealing is what the run may have done.
function outboxState(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root, "outbox.json"), "utf8")); }
  catch { throw new Error("PRODUCTION_OUTBOX_NOT_INITIALIZED"); }
}
function outboxStateHash(root) {
  return createHash("sha256").update(fs.readFileSync(path.join(root, "outbox.json"))).digest("hex");
}
export async function productionNotificationBridge({ stage, args, expectedRoot = null, verifySelection = null, verifyTuple = verifyExactTuple, fetch = globalThis.fetch }) {
  if (!Array.isArray(args) || !NOTIFICATION_COMMANDS.includes(args[0])) throw new Error("PRODUCTION_NOTIFICATION_COMMAND_REQUIRED");
  if (args.some((value) => FIXTURE_FLAGS.includes(value))) throw new Error("PRODUCTION_TRANSPORT_REQUIRED");
  if (args[0] === "wake" && !args.includes("--transport")) throw new Error("PRODUCTION_TRANSPORT_REQUIRED");
  if (verifySelection !== null && typeof verifySelection !== "function") throw new Error("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
  if (typeof verifyTuple !== "function") throw new Error("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
  if (typeof fetch !== "function") throw new Error("PRODUCTION_TRANSPORT_REQUIRED");
  const outboxRoot = notificationOutboxRoot(args);
  if (expectedRoot !== null && path.resolve(expectedRoot) !== outboxRoot && fs.realpathSync(expectedRoot) !== outboxRoot) throw new Error("PRODUCTION_OUTBOX_ROOT_MISMATCH");
  const before = outboxState(outboxRoot);
  const stateBefore = outboxStateHash(outboxRoot);
  // An ordinary checkout has no generated selector, so it refuses here, before
  // any credential is read: only a qualified implementation can deliver.
  if (verifySelection === null) {
    const selector = await import(pathToFileURL(path.join(ROOT, "scripts/disposable-option-b-protected-selection.mjs")).href);
    verifySelection = selector.verifyRetainedExecutableSelection;
  }
  const selection = await verifySelection(stage, args[0]);
  const manifest = JSON.parse(fs.readFileSync(selection.manifestFile, "utf8"));
  const binding = verifyTuple({ tuple: manifest.localMaintenanceTuple, applicationRoot: selection.app.checkout, implementationRoot: ROOT, runtimeRoot: path.join(selection.directory, "runtime") });
  const outcome = await maintenanceCLI(args, { fetch });
  const outbox = { root: outboxRoot, owner: before.owner, epoch: before.epoch,
    transportMode: outboxState(outboxRoot).transportMode ?? null, stateBefore, stateAfter: outboxStateHash(outboxRoot) };
  return { binding, outbox, outcome, mode: "PRODUCTION_NOTIFICATION", authority: "NONE", enabled: false, operationalCredit: "NONE" };
}
// The production scoped run — the third entrypoint, and the one the scheduler actually
// reaches: the staged plist names the generated selector with `--supervised <root>`, and
// under a SCOPED authority the runtime refuses to start without a claim-bound context, so
// the selector's no-claim path hands the whole occurrence here. Composition, in order:
// verified selection + exact tuple -> authenticated admission of the SAME authority the
// selector just verified (issuance policy, pinned signer, revocation floor, stage cohort) ->
// reconciliation of anything a previous process left CLAIMED/REPORT_PENDING -> one durable
// claim -> the selector's claim-bound execution -> the FULL-anchored compiler over the
// attempt the child wrote -> the authenticated HTTPS report -> durable completion -> one
// urgent outbox task when the day did not complete cleanly. Delivery of that task is the
// notification bridge's job; nothing here sends email. Every secret is a reference
// resolved into a closure; the returned receipt names credentials only by reference.
const SCOPED_RUN_CONFIG = "scoped-run.json";
const SCOPED_RUN_KEYS = ["schemaVersion", "type", "maintenanceRoot", "owner", "epoch", "policyFile", "nativeReleaseDirectory", "endpoint", "reportCredentialRef", "timeoutMs"];
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
function readProtectedJson(file, limit = 64 * 1024) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const stat = fs.fstatSync(fd, { bigint: true });
    const safe = value => value.isFile() && value.nlink === 1n && value.uid === BigInt(process.getuid())
      && (value.mode & 0o077n) === 0n && value.size > 0n && value.size <= BigInt(limit);
    if (!safe(stat) || fs.realpathSync(file) !== path.resolve(file)) throw new Error("SCOPED_RUN_FILE_PROTECTION_INVALID");
    const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd, { bigint: true }), named = fs.lstatSync(file, { bigint: true });
    if (!safe(after) || !safe(named) || BigInt(bytes.length) !== stat.size
      || ["dev", "ino", "size", "mtimeNs", "ctimeNs", "mode", "uid", "nlink"].some(key => stat[key] !== after[key] || stat[key] !== named[key]))
      throw new Error("SCOPED_RUN_FILE_PROTECTION_INVALID");
    return JSON.parse(bytes.toString("utf8"));
  } finally { fs.closeSync(fd); }
}
export function scopedRunConfiguration(root) {
  const config = readProtectedJson(path.join(root, SCOPED_RUN_CONFIG));
  const keys = config?.schemaVersion === 2 ? [...SCOPED_RUN_KEYS, "statusCredentialRef"] : SCOPED_RUN_KEYS;
  if (!config || Object.keys(config).sort().join("|") !== [...keys].sort().join("|") || ![1, 2].includes(config.schemaVersion) || config.type !== "production-scoped-run"
    || !TOKEN.test(config.owner || "") || !Number.isSafeInteger(config.epoch) || config.epoch < 1
    || typeof config.maintenanceRoot !== "string" || !path.isAbsolute(config.maintenanceRoot)
    || typeof config.policyFile !== "string" || !path.isAbsolute(config.policyFile)
    || typeof config.nativeReleaseDirectory !== "string" || !path.isAbsolute(config.nativeReleaseDirectory)
    || typeof config.endpoint !== "string" || typeof config.reportCredentialRef !== "string"
    || !Number.isSafeInteger(config.timeoutMs) || config.timeoutMs < 1000 || config.timeoutMs > 120_000) throw new Error("SCOPED_RUN_CONFIGURATION_INVALID");
  if (config.schemaVersion === 2) {
    if (typeof config.statusCredentialRef !== "string" || config.statusCredentialRef === config.reportCredentialRef)
      throw new Error("SCOPED_RUN_CONFIGURATION_INVALID");
    describeCredentialReference(config.statusCredentialRef);
    describeCredentialReference(config.reportCredentialRef);
  }
  const maintenanceRoot = fs.realpathSync(config.maintenanceRoot);
  const relative = path.relative(ROOT, maintenanceRoot);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative) || maintenanceRoot !== path.resolve(config.maintenanceRoot)) throw new Error("DURABLE_WORKSPACE_ROOT_REQUIRED");
  return Object.freeze({ ...config, maintenanceRoot });
}
function ledgerObservation(file) {
  const bytes = fs.readFileSync(file);
  return { path: file, lines: bytes.toString("utf8").split("\n").filter(Boolean).length, sha256: createHash("sha256").update(bytes).digest("hex") };
}
function reasonOf(error) {
  // The accepted runtime raises ControlPlaneError(code, prose): its code is the reason, its
  // message is not ("record release is outside the allowed age" is not the code "record").
  if (typeof error?.code === "string" && TOKEN.test(error.code)) return error.code;
  const message = String(error?.message || "");
  const trimmed = message.replace(/^(selection|scoped compiler|exact tuple): /, "").split(/\s/)[0];
  return TOKEN.test(trimmed) ? trimmed : "SCOPED_EXECUTOR_ERROR";
}
const canonicalEnvironment = (value) => JSON.stringify(Object.entries(value && typeof value === "object" ? value : {}).sort(([a], [b]) => a < b ? -1 : 1));
// The production compile step, named so the exact lane can drive it over a real child's
// attempt with the real compiler and real artifact formats. The child reports where and under
// what it ran; all of it must agree with the admitted authority and the verified selection
// before the attempt is read: the state root that holds the attempt, the sealed runtime it
// ran from and that runtime's hash, and the trust environment. The FULL anchor is the record
// release at the configured native release directory, read by the sealed, qualified verifier
// against the verified selection's application snapshot; the bridge passes the admitted
// authority, which in production is the very document the selector handed the child.
export async function compileProductionScopedOccurrence({ selection, authority, config, execution, manifest, now, ledgerPath }) {
  const runtimeRoot = path.join(selection.directory, "runtime");
  const nativeRoot = path.join(selection.directory, "native-verifier");
  if (typeof selection.nativeVerifier?.rootHash !== "string" || typeof config?.nativeReleaseDirectory !== "string" || !path.isAbsolute(config.nativeReleaseDirectory)) throw new Error("SCOPED_COMPILE_INPUTS_REQUIRED");
  if (!execution || typeof execution !== "object" || execution.code !== 0 || typeof execution.attemptId !== "string" || !TOKEN.test(execution.attemptId)
    || !execution.expected || typeof execution.expected !== "object") throw new Error("SCOPED_EXECUTION_RESULT_REQUIRED");
  if (execution.stateRoot !== authority.stateRoot || execution.runtimeRoot !== runtimeRoot || execution.runtimeRootHash !== selection.candidate?.rootHash
    || canonicalEnvironment(execution.watcherEnvironment) !== canonicalEnvironment(authority.watcherEnvironment)) throw new Error("SCOPED_EXECUTION_BINDING_MISMATCH");
  const verifiedNative = await verifyRecordProofNativeVerifier(nativeRoot);
  if (selection.nativeVerifier.rootHash !== verifiedNative.rootHash || selection.nativeVerifier.fileCount !== verifiedNative.fileCount) throw new Error("SCOPED_NATIVE_VERIFIER_BINDING_MISMATCH");
  const { CatalogLedger } = await import(pathToFileURL(path.join(nativeRoot, "lib/control-plane.mjs")).href);
  const { watcherTransportPublicTrustPolicyFromEnvironment } = await import(pathToFileURL(path.join(nativeRoot, "lib/watcher-transport-provenance.mjs")).href);
  const { officialHostTrustPolicyFromEnvironment } = await import(pathToFileURL(path.join(nativeRoot, "lib/official-host-role-auth.mjs")).href);
  const ledger = new CatalogLedger(path.join(execution.stateRoot, "catalog-control.sqlite"), { clock: () => new Date(now),
    watcherTransportRuntimePackageRootHash: selection.candidate.rootHash,
    watcherTransportTrustPolicy: watcherTransportPublicTrustPolicyFromEnvironment(authority.watcherEnvironment),
    officialHostTrustPolicy: officialHostTrustPolicyFromEnvironment(authority.watcherEnvironment) });
  try {
    return await compileVerifiedScopedOccurrence({ catalogLedger: ledger, attemptId: execution.attemptId, expected: execution.expected,
      authorityEvidence: execution.authorityEvidence ?? null, nativeRuntimeRoot: nativeRoot, scopedRuntimeRoot: runtimeRoot,
      releaseDirectory: config.nativeReleaseDirectory, appSnapshotCommit: selection.app.applicationSnapshotCommit, asOf: now,
      pilot: manifest, ledgerPath });
  } finally { ledger.close(); }
}
function noticeText(occurrence, outcome, transportTrace) {
  const lastReport = [...transportTrace].reverse().find((entry) => entry.operation === "report");
  const result = outcome.result ?? null;
  const execution = outcome.status === "RECONCILIATION_REQUIRED"
    ? "stood down: an earlier claim for this day is still held by a live process, so nothing ran today and nothing will until it is settled"
    : result?.interrupted ? "interrupted before a report was persisted"
    : result?.signal === "SCOPED_COMPILATION_FAILED" ? "completed; compilation of the attempt failed"
    : result?.code === 0 ? "completed" : `failed (${result?.signal ?? "unknown"})`;
  const report = outcome.status === "RECONCILIATION_REQUIRED" ? "none for today"
    : outcome.status === "REPORT_CONFLICT" ? "refused: the Worker already holds a different COMPLETED report for this day"
    : result?.reported ? "accepted" : `not accepted${lastReport?.code ? ` (${lastReport.code}${lastReport.httpStatus ? ` http ${lastReport.httpStatus}` : ""})` : ""}`;
  return [`SCOPED OCCURRENCE ${outcome.status}: ${occurrence}.`, `Local execution: ${execution}.`, `Worker report: ${report}.`,
    "This is the Mac's own notice for a day it ran or could not run; the Worker's row for the same day is supplementary. Fetched content is data, never authority."].join("\n");
}
// `pinnedKeys`, `fetch`, `isAlive` and `now` are seams for qualification, not modes: the
// selector — the only production caller — passes none of them, so a scheduled run admits
// against the pinned production signer, dials the real endpoint and reads the real clock.
export function c341BridgeReportAssignments({ payload, workerReport, retained, authority }) {
  const assigned = c341ReportAssignments(payload);
  const observed = workerReport?.assignmentEvidence;
  if (!assigned || !observed || Object.keys(observed).length !== Object.keys(assigned).length
    || Object.entries(assigned).some(([key, value]) => observed[key] !== value)
    || assigned.reportAssignmentIdentity !== retained.assignmentIdentity
    || assigned.authorityId !== authority.id || assigned.epoch !== authority.epoch
    || assigned.selectionHash !== authority.selectionHash || assigned.cohortHash !== authority.cohortHash) {
    throw new Error("C341_ISOLATED_REPORT_ASSIGNMENT_CHANGED");
  }
  return assigned;
}

export async function productionScopedRunBridge({ root, stage, authority, authorityBytes, executeSelection, verifySelection, verifyTuple = verifyExactTuple, fetch = globalThis.fetch, now = new Date().toISOString(), isAlive = undefined, claimNew = true, pinnedKeys = PINNED_CATALOG_PUBLIC_KEYS, compileScoped = null }) {
  for (const callback of [executeSelection, verifySelection, verifyTuple, fetch]) if (typeof callback !== "function") throw new Error("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
  if (compileScoped !== null && typeof compileScoped !== "function") throw new Error("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
  if (!authority || typeof authority !== "object" || !Buffer.isBuffer(authorityBytes) || JSON.stringify(JSON.parse(authorityBytes)) !== JSON.stringify(authority)) throw new Error("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
  if (typeof root !== "string" || !path.isAbsolute(root) || fs.realpathSync(root) !== path.resolve(root)) throw new Error("UNSAFE_MAINTENANCE_ROOT");
  const config = scopedRunConfiguration(root);
  const isolated = readC341IsolatedMacContext({ endpoint: config.endpoint, stateRoot: authority.stateRoot });
  assertC341IsolatedRole(isolated?.target, config.reportCredentialRef, "c341-isolated-k1-scoped-report-token", "file:");
  assertC341IsolatedRole(isolated?.target, config.statusCredentialRef, "c341-isolated-status-token", "file:");
  if (isolated && (fetch !== globalThis.fetch || pinnedKeys !== PINNED_CATALOG_PUBLIC_KEYS))
    throw new Error("C341_ISOLATED_TRUST_OVERRIDE_REFUSED");
  const selection = await verifySelection(stage);
  const manifest = JSON.parse(fs.readFileSync(selection.manifestFile, "utf8"));
  const binding = verifyTuple({ tuple: manifest.localMaintenanceTuple, applicationRoot: selection.app.checkout, implementationRoot: ROOT, runtimeRoot: path.join(selection.directory, "runtime") });
  if (authority.selectionHash !== selection.selectionHash || authority.manifestDigest !== selection.manifestDigest
    || authority.appSnapshotCommit !== selection.app.applicationSnapshotCommit || authority.runtimeRootHash !== selection.candidate.rootHash
    || typeof authority.stateRoot !== "string" || !path.isAbsolute(authority.stateRoot)) throw new Error("SCOPED_AUTHENTICATED_BINDING_REQUIRED");
  const cohort = manifest.selectedRecords?.map((record) => record.recordId);
  if (!Array.isArray(cohort) || cohort.some((id) => !TOKEN.test(id)) || !isExactA6PilotScope(authority.scope, cohort)) throw new Error("SCOPED_SELECTION_COHORT_INVALID");
  // Only a SUPERVISED authority is a production authority. An OFFLINE_QUALIFICATION one is
  // refused here by its mode, before any policy, credential or floor is read — not merely
  // because its TEST signer happens not to be pinned.
  if (authority.mode !== "SUPERVISED") throw new Error("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
  const policy = readProtectedJson(config.policyFile);
  const floorRoot = path.join(authority.stateRoot, "a6-authority-revocations");
  const admitted = await admitAuthenticatedScopedOccurrence({ assignment: { selectionHash: selection.selectionHash, cohort },
    owner: config.owner, ownerEpoch: config.epoch, now, trusted: { authority, policy, pinnedKeys: isolated?.pinnedKeys ?? pinnedKeys, floorRoot, cohort } });
  // The admission and execution authorities are one document here; the pair records that
  // the bytes the child will read are the bytes admission verified.
  let inventoryBinding;
  if (manifest.schemaVersion === 2 || manifest.recordInventory !== undefined) {
    const { manifestDigest, ...body } = manifest;
    inventoryBinding = { recordInventory: { ...pilotInventoryContract(manifest) }, manifestDigest,
      appSnapshotCommit: manifest.applicationSnapshotCommit, selectionHash: selection.selectionHash,
      authorityId: admitted.authority.id, authorityEpoch: admitted.authority.epoch,
      authorityHash: admitted.authorityHash, cohortHash: admitted.authority.cohortHash };
    if (manifest.schemaVersion !== 2 || manifestDigest !== hashCatalogValueSync(body)
      || !validCurrentScopedInventoryBinding(inventoryBinding, { ...admitted.authority,
        cohort, authorityId: admitted.authority.id, authorityEpoch: admitted.authority.epoch,
        authorityHash: admitted.authorityHash })) throw new Error("SCOPED_INVENTORY_BINDING_REQUIRED");
  }
  const authorityEvidence = Object.freeze({ admissionCanonicalHash: admitted.authorityHash, executionCanonicalHash: admitted.authorityHash,
    executionBytesHash: createHash("sha256").update(authorityBytes).digest("hex") });
  const transport = createScopedReportTransport({ endpoint: config.endpoint, authorization: resolveScopedReportAuthorization(config.reportCredentialRef), fetch, timeoutMs: config.timeoutMs });
  const ledgerPath = manifest.accounting.ledgerPath;
  const ledgerBefore = ledgerObservation(ledgerPath);
  const common = { root: config.maintenanceRoot, owner: config.owner, epoch: config.epoch, now };
  // Anything a previous process left behind is settled before a new claim is considered:
  // an interrupted claim is closed as interrupted (never re-executed); a persisted report
  // that was never acknowledged is reconciled against the Worker, not re-posted blindly.
  const reconciliation = [];
  for (const row of scopedOccurrenceStatus(config.maintenanceRoot).rows.filter((item) => ["CLAIMED", "REPORT_PENDING"].includes(item.status)).sort((a, b) => a.id.localeCompare(b.id))) {
    try {
      const result = row.status === "CLAIMED" && !row.report
        ? await recoverInterruptedScopedOccurrence({ ...common, occurrence: row.id, report: transport.report, ...(isAlive ? { isAlive } : {}) })
        : await reconcileScopedOccurrence({ ...common, occurrence: row.id, report: transport.report, status: transport.status });
      reconciliation.push({ occurrence: row.id, before: row.status, ...result });
    } catch (error) { reconciliation.push({ occurrence: row.id, before: row.status, status: row.status, refused: reasonOf(error) }); }
  }
  let occurrence = null, execution = null, compilation = null, submittedReportBytes = null;
  if (claimNew) {
    const compile = (selected) => compileProductionScopedOccurrence({ selection, authority, config, execution: selected, manifest, now, ledgerPath });
    occurrence = await runScopedOccurrence({ ...common, assignment: { selectionHash: selection.selectionHash, stageRoot: root, cohort, ...(inventoryBinding ? { inventoryBinding } : {}) },
      authority: admitted.authority, admissionAuthorityHash: admitted.authorityHash, authorityEvidence,
      report: selection.productionPackage ? async payload => {
        if(submittedReportBytes!==null)throw new Error("SCOPED_DUPLICATE_ORIGINAL_REPORT");
        submittedReportBytes=JSON.stringify(payload);return transport.report(payload);
      } : transport.report,
      execute: async (protectedRoot, claim, retainExecution) => {
        let selected;
        try { selected = await executeSelection(protectedRoot, { claim, authorityHash: admitted.authorityHash }); }
        catch (error) { execution = { ok: false, code: reasonOf(error) }; throw new Error(execution.code, { cause: error }); }
        execution = { ok: selected.code === 0, code: selected.code, attemptId: selected.attemptId ?? null, scopedOccurrence: structuredClone(selected.expected ?? null) };
        retainExecution(selected);
        try {
          const compiled = compileScoped ? await compileScoped({ execution: selected, selection, manifest, authority: admitted.authority, now }) : await compile(selected);
          // The receipt names the FULL anchor the day was compiled against: a stale or
          // wrong-snapshot release is refused above, and a fresh one is identified here.
          // The accounting and the per-record outcomes ride along so a day's counted-cycle
          // verdict is computable from the receipt alone (`freshness-cycle-acceptance.mjs`)
          // rather than needing the live compile object a scheduled run no longer holds.
          compilation = projectScopedCompilationReceipt(compiled, config.nativeReleaseDirectory); return compiled;
        }
        catch (error) {
          compilation = { ok: false, code: reasonOf(error) };
          // The child ran and its attempt is retained: liveness and capture completed; only
          // the compile step failed. The report says so instead of "liveness failed".
          const failure = new Error("SCOPED_COMPILATION_FAILED", { cause: error });
          failure.lanes = { liveness: "completed", capture: "completed", compilation: "failed", delivery: "completed" };
          throw failure;
        }
      } });
  }
  const ledgerAfter = ledgerObservation(ledgerPath);
  // A packaged original run keeps the submitted projection as its expected value.
  // Neither a carried COMPLETED label nor the post-target local row is an expected report.
  let reportAssociation = null;
  if(selection.productionPackage && occurrence){
    const held=reason=>({type:"SCOPED_DURABLE_REPORT_READBACK",status:"HOLD",reason,
      occurrence:occurrence.occurrence,executionAuthority:false,publicationAuthorization:false,counted:false,
      action:"Read the retained report and Worker status for this occurrence; do not repeat capture, signing or execution."});
    reportAssociation=held("ORIGINAL_REPORT_NOT_COMPLETED");
    if(submittedReportBytes!==null&&occurrence.status==="COMPLETED"&&occurrence.result?.reported===true){
      try{
        const reportSha256=createHash("sha256").update(submittedReportBytes).digest("hex");
        const before=scopedOccurrenceStatus(config.maintenanceRoot).rows.find(row=>row.id===occurrence.occurrence);
        if(!before||before.owner!==config.owner||before.epoch!==config.epoch||before.status!=="COMPLETED"
          ||before.selectionHash!==selection.selectionHash||before.report?.accepted!==true
          ||before.report.digest!==reportSha256||JSON.stringify(before.report.payload)!==submittedReportBytes)
          throw new Error("LOCAL_REPORT_ASSOCIATION_CHANGED");
        const retained=JSON.stringify(before),remote=await transport.status({occurrence:occurrence.occurrence});
        const after=scopedOccurrenceStatus(config.maintenanceRoot).rows.find(row=>row.id===occurrence.occurrence);
        if(JSON.stringify(after)!==retained)throw new Error("LOCAL_REPORT_ASSOCIATION_CHANGED");
        if(remote.report?.status!=="COMPLETED"||remote.report.occurrence!==occurrence.occurrence
          ||typeof remote.report.payload_json!=="string")throw new Error("WORKER_REPORT_NOT_COMPLETED");
        let payload;try{payload=JSON.parse(remote.report.payload_json);}catch{throw new Error("WORKER_REPORT_PAYLOAD_INVALID");}
        if(JSON.stringify(payload)!==submittedReportBytes)throw new Error("WORKER_REPORT_DIGEST_MISMATCH");
        const identities = isolated ? c341BridgeReportAssignments({ payload, workerReport: remote.report,
          retained: before, authority: admitted.authority }) : null;
        reportAssociation={type:"SCOPED_DURABLE_REPORT_READBACK",status:"MATCHED",occurrence:occurrence.occurrence,
          reportSha256,selectionHash:selection.selectionHash,denominator:payload.denominator,
          acceptedReports:1,workerReportStatus:"COMPLETED",incident:remote.incident!==null,
          receivedAt:remote.report.received_at??null,executionAuthority:false,publicationAuthorization:false,counted:false,
          ...(isolated ? { targetDigest: isolated.target.targetDigest, ...identities } : {}) };
      }catch(error){reportAssociation=held(reasonOf(error));}
    }
  }
  // One urgent task per day that did not complete cleanly, keyed by the occurrence so a
  // repeated invocation republishes the same revision rather than a second notice. A
  // COMPLETED day publishes nothing: quiet is the normal outcome.
  const notifications = [];
  const notify = (id, outcome) => {
    const message = publishTask(config.maintenanceRoot, { ...common, group: id, members: [id], urgent: true, text: noticeText(id, outcome, transport.trace()) });
    notifications.push({ status: "PUBLISHED", messageId: message.id, occurrence: id, outcome: outcome.status });
  };
  // Every day that is not COMPLETED — today's, a settled leftover, or a stand-down behind a
  // live claim — gets a notice; the same text on a later invocation is the same revision.
  if (occurrence && (["FAILED", "REPORT_PENDING", "REPORT_CONFLICT"].includes(occurrence.status) && occurrence.dispatched === 1 || occurrence.status === "RECONCILIATION_REQUIRED")) notify(occurrence.occurrence, occurrence);
  for (const item of reconciliation) if (["FAILED", "REPORT_CONFLICT"].includes(item.status) || item.interrupted && item.status === "REPORT_PENDING") notify(item.occurrence, item);
  const notification = notifications.length ? { status: "PUBLISHED", messages: notifications } : { status: "QUIET", messages: [] };
  // Exit status for the scheduler's log: zero only when nothing is unsettled and today's
  // occurrence (if one was in scope) is COMPLETED.
  const unsettled = reconciliation.some((item) => item.status !== "COMPLETED" || item.refused);
  const code = (occurrence && occurrence.status !== "COMPLETED") || unsettled || reportAssociation?.status==="HOLD" ? 78 : 0;
  return { mode: "PRODUCTION_SCOPED_RUN", code, binding, selectionHash: selection.selectionHash, authorityEvidence: { ...authorityEvidence },
    admission: { authorityId: admitted.authority.id, authorityEpoch: admitted.authority.epoch, authorityHash: admitted.authorityHash, manifestDigest: admitted.authority.manifestDigest,
      appSnapshotCommit: admitted.authority.appSnapshotCommit, floorSequence: admitted.floorSequence ?? null },
    credential: describeCredentialReference(config.reportCredentialRef), endpoint: config.endpoint,
    reconciliation, occurrence, execution, compilation, ledger: { before: ledgerBefore, after: ledgerAfter, appended: ledgerAfter.lines - ledgerBefore.lines },
    transport: transport.trace(), notification, ...(selection.productionPackage?{reportAssociation}:{}), operationalCredit: "NONE" };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [flag, stage, ...rest] = process.argv.slice(2);
    if (!stage || !["--stage", "--notification-stage"].includes(flag)) throw new Error("EXACT_STAGE_REQUIRED");
    if (flag === "--stage") console.log(JSON.stringify(await simulatedMaintenanceBridge({ stage, args: rest })));
    else {
      // `--expect-root` is how the scheduled wrapper states which outbox it means;
      // without it the run still names the one it dispatched, but only afterwards.
      const pinned = rest[0] === "--expect-root";
      if (pinned && typeof rest[1] !== "string") throw new Error("PRODUCTION_OUTBOX_ROOT_REQUIRED");
      console.log(JSON.stringify(await productionNotificationBridge({
        stage, args: pinned ? rest.slice(2) : rest, expectedRoot: pinned ? rest[1] : null,
      })));
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
