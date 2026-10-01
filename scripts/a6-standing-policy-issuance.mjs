// Production operator tooling for the A6 capture standing policy.
//
// A schema-2 issuance policy carries `standingPolicy`: the standing terms (owner, daily window,
// renewal cap) plus one reviewer and one judge `AUTHORIZE_CAPTURE_STANDING_POLICY` Ed25519
// authorization over their canonical hash. Every authority built from the policy embeds it, and
// it is re-verified at assemble, by the Worker on issue and on every supersede, and by the runtime
// at admission (`shared/a6CaptureStandingPolicy.js`). Until now only test support produced it.
//
// Three steps, mirroring the per-authority review → judge → assemble flow:
//   core      the unsigned standing terms; owner and epoch are read from the protected
//             `scoped-run.json`, because admission requires them to match it exactly;
//   authorize one role signs, with its own credential loaded through the verified runtime's role
//             tooling and checked against the policy's exact role key and trust store (the same
//             custody as `review`/`judge`); the judge signs only over a verified reviewer
//             authorization and binds its nonce to it, as role packets do;
//   assemble  the two authorizations are verified with the shipped validator and the complete
//             policy is written. Nothing here holds a private key beyond the signing call.
import crypto from "node:crypto";

import { a6AuthorityInternals, validateA6IssuancePolicy } from "../shared/a6BoundedPilotAuthority.js";
import { standingCoreHash, standingSigningBytes, validateA6CaptureStandingPolicy } from "../shared/a6CaptureStandingPolicy.js";
import { assertRoleContext } from "./a6-authority-issuance.mjs";

const fail = (reason) => { throw new TypeError("A6 standing policy: " + reason); };
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
// The bridge's own owner rule (freshness-maintenance-bridge.mjs `TOKEN`): an owner it would refuse is refused here.
const OWNER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const CORE_KEYS = ["capabilities", "localOccurrence", "maxCatchupsPerOccurrence", "maxRenewals", "ownerEpoch",
  "ownerPrincipalId", "policyId", "schemaVersion", "timezone", "type", "windowEnd", "windowStart"];
const SCOPED_RUN_KEYS = ["schemaVersion", "type", "maintenanceRoot", "owner", "epoch", "policyFile", "nativeReleaseDirectory",
  "endpoint", "reportCredentialRef", "timeoutMs"];
const ROLE = Object.freeze({ reviewer: "REVIEWER", judge: "JUDGE" });
const MAX_WINDOW_MS = 366 * 24 * 60 * 60_000;

const sortedKeys = (value) => Object.keys(value || {}).sort().join("|");
function iso(value) {
  const parsed = Date.parse(value);
  return typeof value === "string" && Number.isFinite(parsed) && new Date(parsed).toISOString() === value ? parsed : null;
}
const reviewerBinding = (authorization) => Buffer.from(
  crypto.createHash("sha256").update(a6AuthorityInternals.canonical(authorization)).digest("hex"), "hex").toString("base64url");

function draftPolicy(policyInput) {
  const policy = validateA6IssuancePolicy(policyInput);
  if (policy.schemaVersion !== 2) fail("a standing policy belongs only to a schema-2 issuance policy");
  const { reviewer, judge } = policy.roleKeys;
  if (reviewer.credentialId === judge.credentialId || reviewer.principalId === judge.principalId
    || reviewer.publicKeySpkiBase64 === judge.publicKeySpkiBase64) fail("reviewer and judge must be distinct credentials and principals");
  return policy;
}

export function validateA6StandingCore(core) {
  if (sortedKeys(core) !== [...CORE_KEYS].sort().join("|") || core.schemaVersion !== 1 || core.type !== "a6-capture-standing-policy"
    || !ID.test(core.policyId || "") || !ID.test(core.ownerPrincipalId || "") || !Number.isSafeInteger(core.ownerEpoch) || core.ownerEpoch < 1
    || core.timezone !== "America/New_York" || core.localOccurrence !== "09:00" || core.maxCatchupsPerOccurrence !== 1
    || !Number.isSafeInteger(core.maxRenewals) || core.maxRenewals < 1
    || JSON.stringify(core.capabilities) !== JSON.stringify(["CAPTURE_EXACT_COHORT", "REPORT_SCOPED_OUTCOME"])) fail("standing core is invalid");
  const start = iso(core.windowStart);
  const end = iso(core.windowEnd);
  if (start === null || end === null || end <= start || end - start > MAX_WINDOW_MS) fail("standing window is invalid");
  return core;
}

export function scopedRunOwner(scopedRun) {
  if (sortedKeys(scopedRun) !== [...SCOPED_RUN_KEYS].sort().join("|") || scopedRun.schemaVersion !== 1
    || scopedRun.type !== "production-scoped-run" || !OWNER.test(scopedRun.owner || "")
    || !Number.isSafeInteger(scopedRun.epoch) || scopedRun.epoch < 1) fail("scoped-run configuration is invalid");
  return { ownerPrincipalId: scopedRun.owner, ownerEpoch: scopedRun.epoch };
}

export function buildA6StandingCore({ policyId, scopedRun, windowStart, windowEnd, maxRenewals }) {
  return validateA6StandingCore({
    schemaVersion: 1,
    type: "a6-capture-standing-policy",
    policyId,
    ...scopedRunOwner(scopedRun),
    timezone: "America/New_York",
    localOccurrence: "09:00",
    maxCatchupsPerOccurrence: 1,
    maxRenewals,
    capabilities: ["CAPTURE_EXACT_COHORT", "REPORT_SCOPED_OUTCOME"],
    windowStart,
    windowEnd,
  });
}

async function verifyRoleAuthorization(authorization, { core, policy, role }) {
  const key = policy.roleKeys[role];
  const { signatureBase64, ...unsigned } = authorization || {};
  if (authorization?.role !== ROLE[role] || authorization.capability !== "AUTHORIZE_CAPTURE_STANDING_POLICY"
    || authorization.policyId !== core.policyId || authorization.standingCoreHash !== await standingCoreHash(core)
    || authorization.credentialId !== key.credentialId || authorization.principalId !== key.principalId
    || typeof signatureBase64 !== "string"
    || !crypto.verify(null, Buffer.from(await standingSigningBytes(unsigned)),
      crypto.createPublicKey({ key: Buffer.from(key.publicKeySpkiBase64, "base64"), format: "der", type: "spki" }),
      Buffer.from(signatureBase64, "base64"))) fail(role + " standing authorization does not verify against the policy role key");
}

export async function createA6StandingRoleAuthorization({ policy: policyInput, core: coreInput, role, context,
  reviewerAuthorization = null, expiresAt = null, now = new Date() }) {
  if (!Object.hasOwn(ROLE, role)) fail("role must be reviewer or judge");
  const policy = draftPolicy(policyInput);
  const core = validateA6StandingCore(coreInput);
  assertRoleContext(policy, role, context);
  const key = policy.roleKeys[role];
  const issued = now.getTime();
  const expires = expiresAt === null ? Date.parse(core.windowEnd) : iso(expiresAt);
  if (!Number.isFinite(issued) || expires === null || issued < Date.parse(core.windowStart) || expires <= issued
    || expires > Date.parse(core.windowEnd) || issued < Date.parse(key.validFrom) || expires > Date.parse(key.validUntil)) {
    fail("authorization time is outside the standing window or the role key's validity");
  }
  let nonce;
  if (role === "judge") {
    await verifyRoleAuthorization(reviewerAuthorization, { core, policy, role: "reviewer" });
    // Countersign only a reviewer authorization that is itself currently valid and inside the window.
    const reviewerIssued = iso(reviewerAuthorization.issuedAt);
    const reviewerExpires = iso(reviewerAuthorization.expiresAt);
    if (reviewerIssued === null || reviewerExpires === null || reviewerIssued < Date.parse(core.windowStart)
      || reviewerExpires > Date.parse(core.windowEnd) || reviewerIssued > issued + 300_000 || issued >= reviewerExpires) {
      fail("reviewer standing authorization is not currently valid");
    }
    nonce = reviewerBinding(reviewerAuthorization);
  } else {
    if (reviewerAuthorization !== null) fail("the reviewer signs first and alone");
    nonce = crypto.randomBytes(18).toString("base64url");
  }
  const unsigned = {
    schemaVersion: 1,
    type: "a6-capture-standing-role-authorization",
    role: ROLE[role],
    capability: "AUTHORIZE_CAPTURE_STANDING_POLICY",
    policyId: core.policyId,
    standingCoreHash: await standingCoreHash(core),
    credentialId: key.credentialId,
    principalId: key.principalId,
    signatureAlgorithm: "Ed25519",
    nonce,
    issuedAt: new Date(issued).toISOString(),
    expiresAt: new Date(expires).toISOString(),
  };
  const authorization = { ...unsigned,
    signatureBase64: crypto.sign(null, Buffer.from(await standingSigningBytes(unsigned)), context.privateKey).toString("base64") };
  await verifyRoleAuthorization(authorization, { core, policy, role });
  return authorization;
}

export async function assembleA6StandingPolicy({ policy: policyInput, core: coreInput, reviewerAuthorization, judgeAuthorization,
  now = new Date() }) {
  const policy = draftPolicy(policyInput);
  const core = validateA6StandingCore(coreInput);
  await verifyRoleAuthorization(reviewerAuthorization, { core, policy, role: "reviewer" });
  await verifyRoleAuthorization(judgeAuthorization, { core, policy, role: "judge" });
  if (judgeAuthorization.nonce !== reviewerBinding(reviewerAuthorization)) fail("judge authorization is not bound to the exact reviewer authorization");
  const standingPolicy = { ...core, reviewerAuthorization, judgeAuthorization };
  try { await validateA6CaptureStandingPolicy(standingPolicy, { roleKeys: policy.roleKeys, now }); }
  catch (error) { fail("assembled standing policy is refused by the shipped validator (" + String(error?.message || error) + ")"); }
  return validateA6IssuancePolicy({ ...policy, standingPolicy });
}
