// Local TEST composition only. Ordinary bridge CLI has no route to these pins.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { types } from "node:util";
import { canonicalCatalogJson } from "../../shared/catalogEnvelopeSignature.js";
import { authenticateScopedAuthorityPair } from "./scoped-authority-pair.mjs";
import { admitAuthenticatedScopedOccurrence } from "../freshness-scoped-admission.mjs";
import { resolveCurrent341ScopedReportAssociation, verifiedScopedQualification } from "./scoped-qualification-bootstrap.mjs";
import { compileVerifiedScopedOccurrence } from "../bounded-scoped-compiler.mjs";

const fail = code => { throw new Error(code); };
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
function ownedPath(root, file, directory) {
  if (typeof file !== "string" || path.resolve(file) !== file || !file.startsWith(root + path.sep)
    || fs.realpathSync(file) !== file) fail("SCOPED_HARNESS_PATH_ESCAPE");
  const stat = fs.lstatSync(file);
  if (stat.uid !== process.getuid() || (stat.mode & 0o077)
    || (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)) fail("SCOPED_HARNESS_PATH_ESCAPE");
}
function exact(value, keys) {
  return value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).sort().join("\n") === [...keys].sort().join("\n");
}
export function readScopedHarnessRequest(file) {
  const request = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!exact(request, ["owner", "epoch", "assignment"])
    || !exact(request.assignment, ["selectionHash", "cohort"])) fail("SCOPED_HARNESS_REQUEST_ONLY");
  return request;
}

export async function runPairedScopedMaintenanceHarness({ qualification, pair, requestFile, authorityFile, maintenanceRoot,
  protectedRoot, stageDirectory, compiler, reportScoped, reportAssociation = null }) {
  const mark = phase => { if (reportAssociation !== null)
    console.log("CURRENT884_SCOPED_RUNTIME_PROGRESS " + JSON.stringify({ phase: "HARNESS_" + phase })); };
  mark("QUALIFICATION_BEGIN");
  // All arguments here are harness-owned. None are obtained from request JSON.
  const pinned = structuredClone(pair);
  const root = pinned.harnessRoot;
  const { selector, simulatedMaintenanceBridge } = await verifiedScopedQualification(qualification);
  mark("QUALIFICATION_DONE");
  const { supervisedExecutableSelection, verifyExecutableSelection } = selector;
  const authenticatedPair = await authenticateScopedAuthorityPair(pinned);
  mark("PAIR_DONE");
  for (const directory of [maintenanceRoot, protectedRoot, stageDirectory]) ownedPath(root, directory, true);
  for (const file of [requestFile, authorityFile]) ownedPath(root, file, false);
  const request = readScopedHarnessRequest(requestFile);
  mark("REPORT_ASSOCIATION_BEGIN");
  if (reportAssociation !== null) request.assignment.inventoryBinding = await resolveCurrent341ScopedReportAssociation(reportAssociation);
  mark("REPORT_ASSOCIATION_DONE");
  const authorityBytes = fs.readFileSync(authorityFile);
  if (canonicalCatalogJson(JSON.parse(authorityBytes)) !== canonicalCatalogJson(pinned.execution)) fail("SCOPED_HARNESS_AUTHORITY_CHANGED");
  const authorityFileHash = hash(authorityBytes);
  const stage = await verifyExecutableSelection(stageDirectory);
  mark("STAGE_DONE");
  if (stage.selectionHash !== pinned.execution.selectionHash) fail("SCOPED_HARNESS_SELECTION_MISMATCH");
  const manifest = JSON.parse(fs.readFileSync(stage.manifestFile, "utf8"));
  const cohort = manifest.selectedRecords.map(row => row.recordId).sort();
  if (request.owner !== pinned.admission.standingPolicy.ownerPrincipalId
    || request.epoch !== pinned.admission.standingPolicy.ownerEpoch
    || request.assignment.selectionHash !== stage.selectionHash
    || canonicalCatalogJson(request.assignment.cohort?.slice().sort()) !== canonicalCatalogJson(cohort)) fail("SCOPED_HARNESS_ASSIGNMENT_MISMATCH");
  // structuredClone uses the native Date prototype, including under the retained TEST clock.
  const now = types.isDate(pinned.now) ? Date.prototype.toISOString.call(pinned.now) : pinned.now;
  const trusted = { authority: pinned.admission, policy: pinned.policy, pinnedKeys: pinned.admissionKeys,
    floorRoot: path.join(pinned.admission.stateRoot, "a6-authority-revocations"), cohort };
  const authorityEvidence = Object.freeze({ admissionCanonicalHash: authenticatedPair.admissionHash,
    executionCanonicalHash: authenticatedPair.executionHash, executionBytesHash: authorityFileHash });
  const admit = async () => {
    const admitted = await admitAuthenticatedScopedOccurrence({ assignment: request.assignment,
      owner: request.owner, ownerEpoch: request.epoch, now, trusted });
    if (admitted.authorityHash !== authenticatedPair.admissionHash) fail("SCOPED_HARNESS_ADMISSION_HASH_MISMATCH");
    return { ...admitted, authorityEvidence };
  };
  const checkFloors = async () => {
    mark("FLOOR_QUALIFICATION_BEGIN");
    await verifiedScopedQualification(qualification);
    mark("FLOOR_QUALIFICATION_DONE");
    const authenticated = await authenticateScopedAuthorityPair(pinned);
    if (authenticated.admissionHash !== authenticatedPair.admissionHash
      || authenticated.executionHash !== authenticatedPair.executionHash) fail("SCOPED_HARNESS_PAIR_CHANGED");
    if (reportAssociation !== null) await resolveCurrent341ScopedReportAssociation(reportAssociation);
    mark("FLOOR_REPORT_ASSOCIATION_DONE");
    await admit();
    // Import only after the same qualified selector verified the runtime bytes.
    await verifyExecutableSelection(stageDirectory);
    const floor = await import(pathToFileURL(path.join(stageDirectory, "runtime/lib/a6-authority-revocation-floor.mjs")).href);
    floor.verifyA6RuntimeRevocationFloor({ root: path.join(pinned.execution.stateRoot, "a6-authority-revocations"), authority: pinned.execution });
    ownedPath(root, authorityFile, false);
    if (hash(fs.readFileSync(authorityFile)) !== authorityFileHash) fail("SCOPED_HARNESS_AUTHORITY_CHANGED");
    const pointer = JSON.parse(fs.readFileSync(path.join(protectedRoot, "current.json"), "utf8"));
    if (pointer.authorityFile !== authorityFile || pointer.authorityHash !== authorityFileHash
      || pointer.stageDirectory !== stageDirectory || pointer.selectionHash !== stage.selectionHash) fail("SCOPED_HARNESS_POINTER_MISMATCH");
    return authenticated;
  };
  await checkFloors();
  mark("FLOORS_DONE");
  const directory = fs.mkdtempSync(path.join(root, ".scoped-bridge-"));
  const inputFile = path.join(directory, "input.json");
  let originalClaim = null, execution = null, compiled = null;
  try {
    fs.writeFileSync(inputFile, JSON.stringify({ ...request, root: maintenanceRoot, now,
      assignment: { ...request.assignment, stageDirectory, protectedRoot } }), { mode: 0o600, flag: "wx" });
    mark("BRIDGE_BEGIN");
    const result = await simulatedMaintenanceBridge({ stage: stageDirectory, verifySelection: verifyExecutableSelection,
      args: ["scoped-run", "--scoped-input", inputFile], admitScoped: admit, reportScoped,
      executeSelection: async (selectedRoot, { claim, authorityHash }) => {
        mark("CLAIMED_EXECUTE_BEGIN");
        if (authorityHash !== authenticatedPair.admissionHash || claim.admissionAuthorityHash !== authorityHash
          || canonicalCatalogJson(claim.authorityEvidence) !== canonicalCatalogJson(authorityEvidence)) fail("SCOPED_HARNESS_ADMISSION_HASH_MISMATCH");
        if (selectedRoot !== protectedRoot || originalClaim !== null) fail("SCOPED_HARNESS_CLAIM_CHANGED");
        originalClaim = claim;
        const authenticated = await checkFloors();
        mark("ORIGINAL_EXECUTION_BEGIN");
        execution = await supervisedExecutableSelection(protectedRoot, { claim, authorityHash: authenticated.executionHash });
        mark("ORIGINAL_EXECUTION_DONE");
        return execution;
      },
      compileScoped: async ({ execution: selected, claim }) => {
        mark("ORIGINAL_COMPILE_BEGIN");
        if (claim !== originalClaim || selected !== execution) fail("SCOPED_HARNESS_CLAIM_CHANGED");
        compiled = await compileVerifiedScopedOccurrence({ ...compiler, attemptId: selected.attemptId,
          expected: selected.expected, authorityEvidence: selected.authorityEvidence, scopedRuntimeRoot: selected.runtimeRoot,
          appSnapshotCommit: pinned.execution.appSnapshotCommit, asOf: now, pilot: manifest,
          ledgerPath: pinned.execution.ledgerPath });
        mark("ORIGINAL_COMPILE_DONE");
        return compiled;
      } });
    mark("BRIDGE_DONE");
    return { ...result, claim: originalClaim, execution, compiled };
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
}
