#!/usr/bin/env node
// Offline operations proposals only. Credentials and live authority are never resolved.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { calendarStatus, verifyLocalOwnerClaim } from "./freshness-calendar-owner.mjs";
import { outboxStatus } from "./freshness-notification-outbox.mjs";
import { ANCHOR_RENEWAL_CONFIG, readAnchorRenewalConfiguration } from "./freshness-pilot-anchor-renewal.mjs";

const HASH = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const REF = /^keychain:[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/;
const ROLES = ["runtimeDescriptor", "selection", "renewalDescriptor", "calendar", "outbox", "priorLaunchConfig"];
const COMMANDS = ["scripts/freshness-pilot-daily-cycle.mjs", "scripts/freshness-maintenance-bridge.mjs", "scripts/freshness-pilot-wake.mjs"];
export const MONITOR_CRONS = Object.freeze(["30 13 * * *", "30 14 * * *"]);
const json = value => JSON.stringify(value, null, 2) + "\n";
export const operationsHash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
function requireValue(ok, code) { if (!ok) throw new Error(code); }
function exact(value, names) {
  requireValue(value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).sort().join("|") === [...names].sort().join("|"), "OPS_SCHEMA_INVALID");
}
function canonical(file, directory = false) {
  requireValue(typeof file === "string" && path.isAbsolute(file) && path.resolve(file) === file, "OPS_PATH_INVALID");
  const stat = fs.lstatSync(file);
  requireValue(!stat.isSymbolicLink() && fs.realpathSync(file) === file
    && (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1 && stat.size <= 4 * 1024 * 1024), "OPS_PATH_UNSAFE");
  return file;
}
function regular(file) { canonical(file); return fs.readFileSync(file); }
function document(file) { return JSON.parse(regular(file)); }
function repository(root, commit) {
  canonical(root, true);
  requireValue(COMMIT.test(commit), "OPS_COMMIT_INVALID");
  const observed = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", timeout: 10_000 }).trim();
  requireValue(observed === commit, "OPS_COMMIT_CHANGED");
  const dirty = execFileSync("git", ["-C", root, "status", "--porcelain", "--untracked-files=all"],
    { encoding: "utf8", timeout: 10_000 }).trim();
  requireValue(dirty === "", "OPS_SNAPSHOT_DIRTY");
}
function pinned(input) {
  exact(input, ["path", "sha256"]);
  requireValue(HASH.test(input.sha256) && operationsHash(regular(input.path)) === input.sha256, "OPS_INPUT_CHANGED");
  return input;
}
function inspect(spec) {
  exact(spec, ["schemaVersion", "implementationRoot", "implementationCommit", "applicationRoot", "applicationCommit",
    "runtimeRootHash", "selectionHash", "manifestDigest", "maintenanceRoot", "owner", "epoch", "credentialReferences", "inputs"]);
  requireValue(spec.schemaVersion === 1 && HASH.test(spec.runtimeRootHash) && HASH.test(spec.selectionHash)
    && HASH.test(spec.manifestDigest) && TOKEN.test(spec.owner) && Number.isSafeInteger(spec.epoch) && spec.epoch > 0, "OPS_BINDING_INVALID");
  repository(spec.implementationRoot, spec.implementationCommit);
  repository(spec.applicationRoot, spec.applicationCommit);
  canonical(spec.maintenanceRoot, true);
  exact(spec.credentialReferences, ["send", "report", "captureLiveness", "authority", "authorityControl"]);
  for (const ref of Object.values(spec.credentialReferences)) requireValue(REF.test(ref), "OPS_CREDENTIAL_REFERENCE_INVALID");
  exact(spec.inputs, ROLES);
  for (const input of Object.values(spec.inputs)) pinned(input);
  const runtime = document(spec.inputs.runtimeDescriptor.path);
  const selection = document(spec.inputs.selection.path);
  const { selectionHash, ...body } = selection;
  requireValue(runtime.rootHash === spec.runtimeRootHash && selection.candidate?.rootHash === spec.runtimeRootHash
    && selectionHash === spec.selectionHash && operationsHash(json(body)) === selectionHash
    && selection.manifestDigest === spec.manifestDigest && selection.app?.applicationSnapshotCommit === spec.applicationCommit
    && selection.app?.checkout === spec.applicationRoot && selection.scheduled === false && selection.config?.Disabled === true,
  "OPS_SELECTION_MISMATCH");
  requireValue(path.basename(spec.inputs.selection.path) === "selection.json"
    && path.basename(spec.inputs.renewalDescriptor.path) === ANCHOR_RENEWAL_CONFIG, "OPS_CONSUMER_PATH_MISMATCH");
  requireValue(document(spec.inputs.renewalDescriptor.path).activation === "INACTIVE", "OPS_RENEWAL_NOT_INACTIVE");
  const renewal = readAnchorRenewalConfiguration(path.dirname(spec.inputs.renewalDescriptor.path));
  requireValue(renewal.appSnapshotCommit === spec.applicationCommit && renewal.ownerPrincipalId === spec.owner
    && renewal.ownerEpoch === spec.epoch, "OPS_RENEWAL_BINDING_MISMATCH");
  const calendar = calendarStatus(spec.maintenanceRoot);
  verifyLocalOwnerClaim(spec.maintenanceRoot, calendar);
  const states = { calendar, outbox: outboxStatus(spec.maintenanceRoot) };
  for (const [role, state] of Object.entries(states)) {
    const ownershipValid = state.ownership === "ACTIVE" || role === "outbox" && state.ownership === undefined;
    requireValue(spec.inputs[role].path === path.join(spec.maintenanceRoot, role + ".json")
      && state.owner === spec.owner && state.epoch === spec.epoch && ownershipValid, "OPS_OWNER_MISMATCH");
  }
  const entrypoints = Object.fromEntries(COMMANDS.map(name => [name, { path: path.join(spec.implementationRoot, name),
    sha256: operationsHash(regular(path.join(spec.implementationRoot, name))) }]));
  return { entrypoints, renewalRoot: path.dirname(spec.inputs.renewalDescriptor.path), stageRoot: path.dirname(spec.inputs.selection.path) };
}
function proposals(spec, checked) {
  const common = { Disabled: true, WorkingDirectory: spec.implementationRoot, EnvironmentVariables: {}, ProcessType: "Background", Umask: 63 };
  return {
    daily: { ...common, Label: "com.catalystcash.freshness-daily-proposal", ProgramArguments: [process.execPath,
      checked.entrypoints[COMMANDS[0]].path, "--root", checked.renewalRoot],
    proposedSchedule: { timeZone: "America/New_York", hour: 9, minute: 0 }, dynamicArguments: [] },
    wake: { ...common, Label: "com.catalystcash.freshness-wake-proposal", ProgramArguments: [process.execPath,
      checked.entrypoints[COMMANDS[2]].path, "--root", checked.renewalRoot], proposedSchedule: null, dynamicArguments: [] },
    notification: { ...common, Label: "com.catalystcash.freshness-notice-proposal", ProgramArguments: [process.execPath,
      checked.entrypoints[COMMANDS[1]].path, "--notification-stage", checked.stageRoot, "--expect-root", spec.maintenanceRoot,
      "wake", "--root", spec.maintenanceRoot, "--owner", spec.owner, "--epoch", String(spec.epoch),
      "--now", "<invocation-utc-instant>", "--online", "<actual-online-state>", "--transport", "resend", "--credential-ref", spec.credentialReferences.send],
    proposedSchedule: null, dynamicArguments: ["invocation-utc-instant", "actual-online-state"] },
  };
}
function request(spec) {
  return { type: "SCOPED_WORKER_CONFIGURATION_REQUEST", authorized: false,
    bindings: { CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING: MONITOR_CRONS.join(","),
      CATALOG_CONTROL_SCOPED_REPORT_TOKEN: { credentialReference: spec.credentialReferences.report },
      CATALOG_CONTROL_SCOPED_RESEND_API_KEY: { credentialReference: spec.credentialReferences.send },
      CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN: { credentialReference: spec.credentialReferences.captureLiveness },
      CATALOG_A6_AUTHORITY_TOKEN: { credentialReference: spec.credentialReferences.authority },
      CATALOG_A6_AUTHORITY_CONTROL_TOKEN: { credentialReference: spec.credentialReferences.authorityControl },
      CATALOG_CONTROL_SCOPED_STANDING_CONFIG: { required: "fresh approved authority/epoch, cohort, owner, selection and civil window" },
      CATALOG_A6_ISSUANCE_POLICY_JSON: { required: "separately approved exact release-bound standing policy" } },
    existingCronDeclarationsRequired: MONITOR_CRONS, statusCredential: "FULL_ACCESS_DEFERRED_NOT_A_COUNTED_PILOT_PREREQUISITE" };
}
const RULES = Object.freeze({
  wake: ["Reconcile existing CLAIMED/REPORT_PENDING using option-b-protected-selection --reconcile; no renewal or recapture.",
    "New latest eligible civil day may use the root-only daily or wake entrypoint only with fresh approved authority and original K1 presence; a caller name is not presence.",
    "Existing anchor/registration claim without settled completion requires a decision receipt; never blindly rerun renewal.",
    "Completed occurrence is quiet; offline/asleep is deferred; one latest civil occurrence, never a backlog burst."],
  repair: ["Failure projection uses existing enqueueRepairReport urgent seam with an explicitly assigned settled immutable snapshot.",
    "No fabricated SIMULATED_COMPLETED provenance for successful scoped execution; passing tests/packets never close an incident."],
  blocks: ["No installation, scheduling, launchctl, credential resolution, capture, signing, authority issuance, paid calls, or deployment.",
    "Renewed acquisition grants, authentic rehearsal/cycle dates, distinct standing credentials and live binding custody need explicit approval.",
    "Unattended operation still requires qualified delegated production ownership, role custody, current authority and independent Worker association; unattended counted cycles are not authorized.",
    "Existing sending-only key is retained; historical acceptance email 01a0f7e2-25bb-78fa-b21c-7d8e7f97d6b1 must NEVER be resent.",
    "Daily and wake proposals use the original actual-clock and presence checks. Notification invocation still requires approved clock/availability handling; its dynamic placeholders are not executable authorization."],
  rollback: ["Restore only explicitly approved prior code/config/selection bytes; reconcile dead-writer state before retry.",
    "Never restore ledger, delete evidence, repeat completed migrations, or perform whole-D1 restore without its own approval."],
});
export function buildInactiveOperationsPackage(spec) {
  const checked = inspect(spec);
  const body = { schemaVersion: 1, type: "inactive-freshness-operations-package", status: "INACTIVE",
    installed: false, scheduled: false, active: false, launchAllowed: false, operationalCredit: "NONE",
    spec, entrypoints: checked.entrypoints, launchdProposals: proposals(spec, checked), workerRequest: request(spec), rules: RULES };
  return { ...body, packageHash: operationsHash(json(body)) };
}
export function verifyInactiveOperationsPackage(file) {
  const saved = document(file);
  const expected = buildInactiveOperationsPackage(saved.spec);
  requireValue(json(saved) === json(expected), "OPS_PACKAGE_CHANGED");
  return { status: "INACTIVE", verified: true, packageHash: saved.packageHash, launchAllowed: false, operationalCredit: "NONE" };
}
export function writeInactiveOperationsPackage({ specFile, output }) {
  const spec = document(specFile);
  const prepared = buildInactiveOperationsPackage(spec);
  canonical(path.dirname(output), true);
  requireValue(path.isAbsolute(output) && path.resolve(output) === output && !fs.existsSync(output), "OPS_OUTPUT_EXISTS_OR_INVALID");
  const fd = fs.openSync(output, "wx", 0o600);
  try { fs.writeFileSync(fd, json(prepared)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  return verifyInactiveOperationsPackage(output);
}
export function operationsPackageCLI(args) {
  if (args[0] === "--launch") throw new Error("OPS_LIVE_INVOCATION_REFUSED");
  if (args.length === 2 && args[0] === "--verify") return verifyInactiveOperationsPackage(args[1]);
  if (args.length === 4 && args[0] === "--prepare" && args[2] === "--output")
    return writeInactiveOperationsPackage({ specFile: args[1], output: args[3] });
  throw new Error("OPS_USAGE_PREPARE_OR_VERIFY_ONLY");
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.stdout.write(json(operationsPackageCLI(process.argv.slice(2)))); }
  catch (error) { process.stderr.write(error.message + "\n"); process.exitCode = 78; }
}
