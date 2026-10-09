// Called only after protected selection and its authority have been verified.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { a6UnsignedAuthorityHash } from "../shared/a6AuthorityRevocation.js";
import { verifyScopedSelectorResult } from "./bounded-scoped-selector-result.mjs";

import { retainScopedAttemptEvidence, verifyScopedAuthorityPairEvidence } from "./freshness-scoped-authority-evidence.mjs";
import { isExactA6PilotScope } from "../shared/a6PilotScopes.js";

const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
export async function scopedSelectionContext({ claim, authorityHash, authority, authorityBytes, stage }) {
  if (!claim || !/^daily:\d{4}-\d\d-\d\d$/.test(claim.occurrence || "") || !TOKEN.test(claim.claimToken || "")
    || !TOKEN.test(claim.owner || "") || !Number.isSafeInteger(claim.ownerEpoch) || claim.ownerEpoch < 1
    || authorityHash !== await a6UnsignedAuthorityHash(authority)
    || claim.selectionHash !== stage.selectionHash || authority.selectionHash !== stage.selectionHash
    || claim.authority?.id !== authority.authorityId || claim.authority?.epoch !== authority.authorityEpoch
    || JSON.stringify(JSON.parse(authorityBytes)) !== JSON.stringify(authority)) throw new Error("SCOPED_SELECTION_CLAIM_MISMATCH");
  if (claim.authorityEvidence) {
    const pair = verifyScopedAuthorityPairEvidence(claim.authorityEvidence, claim.admissionAuthorityHash);
    if (pair.executionCanonicalHash !== authorityHash || pair.executionBytesHash !== hash(authorityBytes)) throw new Error("SCOPED_AUTHORITY_EVIDENCE_MISMATCH");
  }
  const manifest = JSON.parse(fs.readFileSync(stage.manifestFile, "utf8"));
  const cohort = manifest.selectedRecords?.map(record => record.recordId);
  // The manifest's cohort is exactly the authority's scope.
  if (!Array.isArray(cohort) || cohort.some(id => !TOKEN.test(id)) || !isExactA6PilotScope(authority.scope, cohort)) throw new Error("SCOPED_SELECTION_COHORT_INVALID");
  const cohortHash = hash(JSON.stringify(cohort.sort()));
  if (claim.authority.cohortHash !== cohortHash) throw new Error("SCOPED_SELECTION_COHORT_MISMATCH");
  if (authority.standingPolicy && (authority.standingPolicy.ownerPrincipalId !== claim.owner || authority.standingPolicy.ownerEpoch !== claim.ownerEpoch)) throw new Error("SCOPED_SELECTION_OWNER_MISMATCH");
  return Object.freeze({ occurrence: claim.occurrence, claimToken: claim.claimToken, owner: claim.owner,
    ownerEpoch: claim.ownerEpoch, authorityHash: hash(authorityBytes), authorityEpoch: authority.authorityEpoch,
    cohortHash, selectionHash: stage.selectionHash });
}
function capture(args, cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", outputBytes = 0, overflow = false;
    const collect = (bytes, retain) => {
      outputBytes += bytes.length;
      if (outputBytes > 1024 * 1024) { overflow = true; child.kill("SIGTERM"); }
      else if (retain) stdout += bytes.toString("utf8");
    };
    child.stdout.on("data", bytes => collect(bytes, true));
    child.stderr.on("data", bytes => collect(bytes, false));
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code: overflow ? 78 : code ?? 78, signal, stdout, overflow }));
  });
}
export async function executeVerifiedScopedSelection({ stage, authority, authorityBytes, args, environment, claim, authorityHash }) {
  const expected = await scopedSelectionContext({ stage, authority, authorityBytes, claim, authorityHash });
  const runtimeRoot = path.join(stage.directory, "runtime");
  const directory = fs.mkdtempSync(path.join(authority.stateRoot, ".scoped-context-"));
  const contextFile = path.join(directory, "context.json");
  try {
    fs.writeFileSync(contextFile, JSON.stringify(expected), { mode: 0o600, flag: "wx" });
    const result = await capture(args, runtimeRoot, { ...environment, CATALOG_SCOPED_OCCURRENCE_CONTEXT_PATH: contextFile });
    if (result.code !== 0) throw new Error("SCOPED_SELECTOR_EXECUTION_FAILED");
    const provenance = await verifyScopedSelectorResult({ stdout: result.stdout, runtimeRoot, stateRoot: authority.stateRoot,
      runtimeRootHash: stage.candidate.rootHash, watcherEnvironment: authority.watcherEnvironment, expected });
    return { code: 0, signal: result.signal, scheduled: false, attemptId: provenance.attemptId, expected,
      ...(claim.authorityEvidence ? { authorityEvidence: retainScopedAttemptEvidence(claim, { attemptId: provenance.attemptId, expected }) } : {}),
      runtimeRoot, stateRoot: authority.stateRoot, runtimeRootHash: stage.candidate.rootHash,
      watcherEnvironment: structuredClone(authority.watcherEnvironment), provenance };
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
}
