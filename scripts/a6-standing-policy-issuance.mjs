// Production operator tooling for the A6 capture standing policy (schema 2).
//
// A schema-2 issuance policy carries `standingPolicy`: the standing terms (owner, daily window,
// renewal cap), the exact binding to the policy's scope and release, the two scoped standing role
// keys, and one reviewer and one judge AUTHORIZE_CAPTURE_STANDING_POLICY Ed25519 authorization over
// their canonical hash. It is re-verified at assemble, by the Worker on issue and on every
// supersede, and by the runtime at admission (`shared/a6CaptureStandingPolicy.js`).
//
//   core      the unsigned terms: owner and epoch from the protected `scoped-run.json` (admission
//             requires them to match it), the binding read from the draft policy, the role keys
//             from the scoped standing trust file pinned by hash;
//   authorize one role signs with its scoped standing credential, loaded under the standing
//             custody rules (`a6-standing-credential.mjs`) and required to be exactly the key the
//             core pins; the judge signs only over a currently valid reviewer authorization and
//             binds its nonce to it;
//   assemble  the shipped validator decides; the complete policy is written.
// Official-host keys are never used here: they do not carry this capability.
import crypto from "node:crypto";

import { validateA6IssuancePolicy } from "../shared/a6BoundedPilotAuthority.js";
import {
  a6StandingPolicyBinding,
  STANDING_CAPABILITY,
  standingCoreHash,
  standingReviewerBindingNonce,
  standingSigningBytes,
  validateA6CaptureStandingPolicy,
} from "../shared/a6CaptureStandingPolicy.js";

const fail = (reason) => { throw new TypeError("A6 standing policy: " + reason); };
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
// The bridge's own owner rule (freshness-maintenance-bridge.mjs `TOKEN`): an owner it would refuse is refused here.
const OWNER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const CORE_KEYS = ["binding", "capabilities", "localOccurrence", "maxCatchupsPerOccurrence", "maxRenewals", "ownerEpoch",
  "ownerPrincipalId", "policyId", "roleKeys", "schemaVersion", "timezone", "type", "windowEnd", "windowStart"];
const SCOPED_RUN_KEYS = ["schemaVersion", "type", "maintenanceRoot", "owner", "epoch", "policyFile", "nativeReleaseDirectory",
  "endpoint", "reportCredentialRef", "timeoutMs"];
const ROLE = Object.freeze({ reviewer: "REVIEWER", judge: "JUDGE" });
const MAX_WINDOW_MS = 366 * 24 * 60 * 60_000;

const sortedKeys = (value) => Object.keys(value || {}).sort().join("|");
function iso(value) {
  const parsed = Date.parse(value);
  return typeof value === "string" && Number.isFinite(parsed) && new Date(parsed).toISOString() === value ? parsed : null;
}

function draftPolicy(policyInput) {
  const policy = validateA6IssuancePolicy(policyInput);
  if (policy.schemaVersion !== 2) fail("a standing policy belongs only to a schema-2 issuance policy");
  return policy;
}

export function validateA6StandingCore(core) {
  if (sortedKeys(core) !== [...CORE_KEYS].sort().join("|") || core.schemaVersion !== 2 || core.type !== "a6-capture-standing-policy"
    || !ID.test(core.policyId || "") || !OWNER.test(core.ownerPrincipalId || "") || !Number.isSafeInteger(core.ownerEpoch) || core.ownerEpoch < 1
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

/** `standingRoleKeys` are the policy entries a pinned standing trust file yields (`standingPolicyRoleKeys`). */
export async function buildA6StandingCore({ policyId, scopedRun, policy: policyInput, standingRoleKeys, windowStart, windowEnd, maxRenewals }) {
  const policy = draftPolicy(policyInput);
  for (const [role, principal] of [["reviewer", policy.roles.reviewerPrincipalId], ["judge", policy.roles.judgePrincipalId]]) {
    if (standingRoleKeys?.[role]?.principalId !== principal || standingRoleKeys[role].capability !== STANDING_CAPABILITY) {
      fail(role + " standing key must belong to the policy's " + role + " principal and carry only the standing capability");
    }
  }
  return validateA6StandingCore({
    schemaVersion: 2,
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
    binding: await a6StandingPolicyBinding(policy),
    roleKeys: { reviewer: { ...standingRoleKeys.reviewer }, judge: { ...standingRoleKeys.judge } },
  });
}

async function verifyRoleAuthorization(authorization, { core, role }) {
  const key = core.roleKeys[role];
  const { signatureBase64, ...unsigned } = authorization || {};
  if (authorization?.role !== ROLE[role] || authorization.capability !== STANDING_CAPABILITY
    || authorization.policyId !== core.policyId || authorization.standingCoreHash !== await standingCoreHash(core)
    || authorization.credentialId !== key.credentialId || authorization.principalId !== key.principalId
    || typeof signatureBase64 !== "string"
    || !crypto.verify(null, Buffer.from(await standingSigningBytes(unsigned)),
      crypto.createPublicKey({ key: Buffer.from(key.publicKeySpkiBase64, "base64"), format: "der", type: "spki" }),
      Buffer.from(signatureBase64, "base64"))) fail(role + " standing authorization does not verify against the pinned standing key");
}

/** `context` comes from `loadA6StandingSigningContext` for the trust file the core pins. */
export async function createA6StandingRoleAuthorization({ policy: policyInput, core: coreInput, role, context,
  reviewerAuthorization = null, expiresAt = null, now = new Date() }) {
  if (!Object.hasOwn(ROLE, role)) fail("role must be reviewer or judge");
  const policy = draftPolicy(policyInput);
  const core = validateA6StandingCore(coreInput);
  const key = core.roleKeys[role];
  // The credential must be exactly the scoped key the core pins, for this role.
  if (context?.role !== role || context.roleKey?.credentialId !== key.credentialId
    || context.roleKey.publicKeySpkiBase64 !== key.publicKeySpkiBase64 || context.roleKey.trustStoreSha256 !== key.trustStoreSha256
    || context.trustedKey?.capability !== STANDING_CAPABILITY) fail(role + " credential is not the pinned scoped standing key");
  for (const official of [policy.roleKeys.reviewer, policy.roleKeys.judge]) {
    if (official.credentialId === key.credentialId || official.publicKeySpkiBase64 === key.publicKeySpkiBase64) {
      fail("an official-host key cannot sign a standing authorization");
    }
  }
  const issued = now.getTime();
  const expires = expiresAt === null ? Date.parse(core.windowEnd) : iso(expiresAt);
  if (!Number.isFinite(issued) || expires === null || issued < Date.parse(core.windowStart) || expires <= issued
    || expires > Date.parse(core.windowEnd) || issued < Date.parse(key.validFrom) || expires > Date.parse(key.validUntil)) {
    fail("authorization time is outside the standing window or the role key's validity");
  }
  let nonce;
  if (role === "judge") {
    await verifyRoleAuthorization(reviewerAuthorization, { core, role: "reviewer" });
    // Countersign only a reviewer authorization that is itself currently valid and inside the window.
    const reviewerIssued = iso(reviewerAuthorization.issuedAt);
    const reviewerExpires = iso(reviewerAuthorization.expiresAt);
    if (reviewerIssued === null || reviewerExpires === null || reviewerIssued < Date.parse(core.windowStart)
      || reviewerExpires > Date.parse(core.windowEnd) || reviewerIssued > issued || issued >= reviewerExpires) {
      fail("reviewer standing authorization is not currently valid");
    }
    nonce = await standingReviewerBindingNonce(reviewerAuthorization);
  } else {
    if (reviewerAuthorization !== null) fail("the reviewer signs first and alone");
    nonce = crypto.randomBytes(18).toString("base64url");
  }
  const unsigned = {
    schemaVersion: 2,
    type: "a6-capture-standing-role-authorization",
    role: ROLE[role],
    capability: STANDING_CAPABILITY,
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
  await verifyRoleAuthorization(authorization, { core, role });
  return authorization;
}

export async function assembleA6StandingPolicy({ policy: policyInput, core: coreInput, reviewerAuthorization, judgeAuthorization,
  now = new Date() }) {
  const policy = draftPolicy(policyInput);
  const core = validateA6StandingCore(coreInput);
  const standingPolicy = { ...core, reviewerAuthorization, judgeAuthorization };
  try { await validateA6CaptureStandingPolicy(standingPolicy, { subject: policy, officialRoleKeys: policy.roleKeys, now }); }
  catch (error) { fail("assembled standing policy is refused by the shipped validator (" + String(error?.message || error) + ")"); }
  return validateA6IssuancePolicy({ ...policy, standingPolicy });
}
