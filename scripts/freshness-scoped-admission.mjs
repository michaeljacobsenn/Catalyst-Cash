// Local SCOPED admission. Trust material is injected by the caller, never selected by scoped JSON.
import crypto from "node:crypto";
import { types } from "node:util";
import { verifySignedA6Authority } from "../shared/a6AuthorityRevocation.js";
import { assertA6AuthorityNotRevoked } from "./a6-authority-revocation-floor.mjs";
import { a6PilotScopeNameForRecords, isExactA6PilotScope } from "../shared/a6PilotScopes.js";

const HASH = /^[a-f0-9]{64}$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const hashMembers = (members) => crypto.createHash("sha256").update(JSON.stringify([...members].sort())).digest("hex");
const fail = (code) => { throw new Error(code); };

function snapshot(value, depth = 0) {
  if (value === null || ["string", "boolean"].includes(typeof value)) return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (!value || typeof value !== "object" || types.isProxy(value) || depth > 32)
    fail("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
  const array = Array.isArray(value), keys = Reflect.ownKeys(value);
  if (keys.length > 10000 || keys.some(key => typeof key !== "string")
    || Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype))
    fail("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (array) {
    const length = descriptors.length.value;
    if (keys.length !== length + 1) fail("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
    return Object.freeze(Array.from({ length }, (_, index) => {
      const field = descriptors[String(index)];
      if (!field?.enumerable || !Object.hasOwn(field, "value")) fail("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
      return snapshot(field.value, depth + 1);
    }));
  }
  return Object.freeze(Object.fromEntries(keys.map(key => {
    const field = descriptors[key];
    if (!field.enumerable || !Object.hasOwn(field, "value")) fail("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
    return [key, snapshot(field.value, depth + 1)];
  })));
}

/** Observes signed local authority/floor only; does not claim, initialize or repair anything. */
export async function readAuthenticatedScopedContext(input) {
  const { assignment, owner, ownerEpoch, now, trusted } = snapshot(input);
  if (!trusted || typeof trusted !== "object" || !trusted.authority || !trusted.policy || !trusted.pinnedKeys
    || typeof trusted.floorRoot !== "string" || !Array.isArray(trusted.cohort) || !TOKEN.test(owner || "")
    || !Number.isSafeInteger(ownerEpoch) || ownerEpoch < 1 || !HASH.test(assignment?.selectionHash || "")
    || !Array.isArray(assignment.cohort) || a6PilotScopeNameForRecords(assignment.cohort) === null) fail("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
  const verificationNow = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(verificationNow.getTime()) || verificationNow.toISOString() !== now) fail("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
  const verified = await verifySignedA6Authority(trusted.authority, trusted.policy, { now: verificationNow, pinnedKeys: trusted.pinnedKeys });
  const current = await assertA6AuthorityNotRevoked({ root: trusted.floorRoot, policy: trusted.policy, authority: verified, now: verificationNow, pinnedKeys: trusted.pinnedKeys });
  // The assigned cohort is exactly the verified authority's scope.
  if (!isExactA6PilotScope(verified.scope, assignment.cohort)) fail("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
  const cohortHash = hashMembers(assignment.cohort);
  if (verified.selectionHash !== assignment.selectionHash || hashMembers(trusted.cohort) !== cohortHash
    || trusted.policy.selectionHash !== assignment.selectionHash || trusted.policy.manifestDigest !== verified.manifestDigest
    || trusted.policy.appSnapshotCommit !== verified.appSnapshotCommit || trusted.policy.runtimeRootHash !== verified.runtimeRootHash
    || trusted.policy.releaseBindingHash !== verified.releaseBindingHash || trusted.policy.ledgerPath !== verified.ledgerPath
    || verified.standingPolicy?.ownerPrincipalId !== owner || verified.standingPolicy?.ownerEpoch !== ownerEpoch) fail("SCOPED_AUTHENTICATED_BINDING_REQUIRED");
  const context = Object.freeze({ id: verified.authorityId, epoch: verified.authorityEpoch, validFrom: verified.validFrom,
    validUntil: verified.validUntil, selectionHash: verified.selectionHash, cohortHash, allocation: verified.allocation,
    manifestDigest: verified.manifestDigest, appSnapshotCommit: verified.appSnapshotCommit, runtimeRootHash: verified.runtimeRootHash,
    releaseBindingHash: verified.releaseBindingHash, sourceGroupsHash: verified.sourceGroupsHash });
  return Object.freeze({ schemaVersion: 1, type: "authenticated-scoped-local-context", verifiedAt: now,
    authority: context, authorityHash: current.unsignedAuthorityHash,
    floorSequence: current.floorSequence, floorControlHash: current.floorControlHash,
    executionAuthority: false, claimAllowed: false, workerCurrentnessQualified: false,
    limit: "Signed local floor observation; a fresh authenticated Worker witness and full preclaim remain required." });
}

/** Existing admission contract is preserved; occurrence ownership stays with its original caller. */
export async function admitAuthenticatedScopedOccurrence(input) {
  const observed = await readAuthenticatedScopedContext(input);
  return Object.freeze({ authority: observed.authority, authorityHash: observed.authorityHash,
    floorSequence: observed.floorSequence });
}
