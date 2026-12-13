#!/usr/bin/env node

import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  A6_AUTHORITY_PATH,
  a6AuthorityId,
  a6AuthorityInternals,
  a6AuthorityLifecycleId,
  validateA6IssuancePolicy,
  validateA6RoleAuthorization,
  validateUnsignedA6Authority,
} from "../shared/a6BoundedPilotAuthority.js";
import {
  A6_AUTHORITY_CONTROL_PATH,
  a6UnsignedAuthorityHash,
  verifySignedA6Authority,
  verifySignedA6AuthorityControl,
} from "../shared/a6AuthorityRevocation.js";
import { verifyCatalogEnvelopeSignature } from "../shared/catalogEnvelopeSignature.js";
import { PINNED_CATALOG_PUBLIC_KEYS } from "../shared/catalogSigningKeys.js";
import { a6PilotScopeDecision } from "../shared/a6PilotScopes.js";
import { readC341IsolatedMacContext } from "./freshness-c341-isolated-context.mjs";

const MAX_JSON_BYTES = 64 * 1024;
const PRODUCTION_ISSUANCE_ORIGIN = "https://api.catalystcash.app";
const json = (value) => JSON.stringify(value, null, 2) + "\n";
const fail = (reason) => { throw new TypeError("A6 authority issuance: " + reason); };

export function assertA6AuthorityEndpoint(endpoint, pathname, stateRoot) {
  const isolated = readC341IsolatedMacContext({ stateRoot });
  const url = new URL(endpoint);
  if (url.origin !== (isolated?.target.origin ?? PRODUCTION_ISSUANCE_ORIGIN) || url.pathname !== pathname
    || url.username || url.password || url.search || url.hash)
    fail(pathname === A6_AUTHORITY_CONTROL_PATH ? "unsafe authority-control endpoint" : "unsafe issuance endpoint");
  return { url, isolated };
}

async function readBoundedResponseBody(response) {
  if (!response.body?.getReader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_JSON_BYTES) fail("Worker response is too large");
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_JSON_BYTES) {
        await reader.cancel("response-too-large");
        fail("Worker response is too large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function canonicalHash(value) {
  return crypto.createHash("sha256").update(a6AuthorityInternals.canonical(value)).digest("hex");
}

function rolePolicyBinding(context) {
  return {
    credentialId: context.trustedKey.credentialId,
    principalId: context.trustedKey.principalId,
    publicKeySpkiBase64: context.trustedKey.publicKey
      .export({ format: "der", type: "spki" })
      .toString("base64"),
    trustStoreSha256: context.trustStore.canonicalHash,
    validFrom: new Date(context.trustedKey.validFromMs).toISOString(),
    validUntil: new Date(context.trustedKey.validUntilMs).toISOString(),
  };
}

function assertRoleContext(policy, role, context) {
  if (a6AuthorityInternals.canonical(policy.roleKeys[role])
    !== a6AuthorityInternals.canonical(rolePolicyBinding(context))) {
    fail(role + " credential differs from the exact policy trust-store binding");
  }
}

export function buildA6AuthorityCore(policyInput, {
  now = new Date(),
  authorityEpoch = 1,
  predecessorUnsignedAuthorityHash = null,
} = {}) {
  const policy = validateA6IssuancePolicy(policyInput);
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs) || !Number.isSafeInteger(authorityEpoch) || authorityEpoch < 1
    || (authorityEpoch === 1
      ? predecessorUnsignedAuthorityHash !== null
      : !/^[a-f0-9]{64}$/.test(predecessorUnsignedAuthorityHash || ""))) {
    fail("invalid preparation identity or time");
  }
  const lifecycleId = a6AuthorityLifecycleId(policy);
  const validFrom = new Date(nowMs - 30_000).toISOString();
  const validUntil = new Date(nowMs + 25 * 60_000).toISOString();
  return {
    schemaVersion: policy.schemaVersion === 2 ? 3 : 2,
    type: "governed-bounded-pilot-authorization",
    lifecycleId,
    authorityId: a6AuthorityId(lifecycleId, authorityEpoch),
    authorityEpoch,
    supersedes: authorityEpoch === 1 ? null : {
      authorityId: a6AuthorityId(lifecycleId, authorityEpoch - 1),
      authorityEpoch: authorityEpoch - 1,
      unsignedAuthorityHash: predecessorUnsignedAuthorityHash,
    },
    mode: "SUPERVISED",
    scope: policy.scope,
    ...(policy.schemaVersion === 2 ? { allocation: policy.allocation, standingPolicy: policy.standingPolicy } : {}),
    closedAggregates: true,
    selectionAllowed: true,
    revoked: false,
    offlineTransport: null,
    qualificationPublicKey: null,
    manifestDigest: policy.manifestDigest,
    appSnapshotCommit: policy.appSnapshotCommit,
    runtimeRootHash: policy.runtimeRootHash,
    selectionHash: policy.selectionHash,
    sourceGroupsHash: policy.sourceGroupsHash,
    releaseBindingHash: policy.releaseBindingHash,
    policyHash: canonicalHash(policy),
    releaseBundle: policy.releaseBundle,
    releaseBinding: policy.releaseBinding,
    ledgerPath: policy.ledgerPath,
    stateRoot: policy.stateRoot,
    watcherPrincipalId: policy.watcherPrincipalId,
    watcherTrustHash: policy.watcherTrustHash,
    watcherEnvironment: policy.watcherEnvironment,
    roles: policy.roles,
    validFrom,
    validUntil,
    revocationAuthorization: {
      schemaVersion: 1,
      type: "bounded-pilot-revocation-authorization",
      authorityId: policy.roles.revocationAuthorityId,
      contract: "EXISTING_GOVERNED_RELEASE_VERIFICATION",
      status: "REQUIRE_CURRENT_AT_CHILD_START",
      manifestDigest: policy.manifestDigest,
      appSnapshotCommit: policy.appSnapshotCommit,
      releaseBindingHash: policy.releaseBindingHash,
      releaseBundle: policy.releaseBundle,
      releaseBinding: policy.releaseBinding,
    },
  };
}

export async function buildA6AuthorityControlRequest({
  policy: policyInput,
  authority,
  floor,
  action,
  successorAuthority = null,
  now = new Date(),
  pinnedKeys = PINNED_CATALOG_PUBLIC_KEYS,
}) {
  const policy = validateA6IssuancePolicy(policyInput);
  await verifySignedA6Authority(authority, policy, { now, pinnedKeys, restoreOnly: true });
  const unsignedAuthorityHash = await a6UnsignedAuthorityHash(authority);
  if (!floor.active || floor.active.authorityId !== authority.authorityId
    || floor.active.authorityEpoch !== authority.authorityEpoch
    || floor.active.unsignedAuthorityHash !== unsignedAuthorityHash) {
    fail("control target is not the exact active authority");
  }
  let successor = null;
  if (action === "SUPERSEDE") {
    const { signature: _successorSignature, ...unsignedSuccessor } = successorAuthority || {};
    await validateUnsignedA6Authority(unsignedSuccessor, policy, { now });
    if (successorAuthority.lifecycleId !== authority.lifecycleId
      || successorAuthority.authorityEpoch !== authority.authorityEpoch + 1
      || successorAuthority.supersedes?.authorityId !== authority.authorityId
      || successorAuthority.supersedes?.authorityEpoch !== authority.authorityEpoch
      || successorAuthority.supersedes?.unsignedAuthorityHash !== unsignedAuthorityHash) {
      fail("successor does not exactly supersede predecessor");
    }
    successor = {
      authorityId: successorAuthority.authorityId,
      authorityEpoch: successorAuthority.authorityEpoch,
      unsignedAuthorityHash: await a6UnsignedAuthorityHash(successorAuthority),
    };
  } else if (action !== "REVOKE" || successorAuthority !== null) {
    fail("invalid control action");
  }
  return {
    schemaVersion: 2,
    type: "a6-authority-control",
    action,
    reason: action === "REVOKE" ? "ROOT_REVOKE" : "ROOT_SUPERSEDE",
    revocationAuthorityId: policy.roles.revocationAuthorityId,
    lifecycleId: authority.lifecycleId,
    authorityId: authority.authorityId,
    authorityEpoch: authority.authorityEpoch,
    unsignedAuthorityHash,
    scope: policy.scope,
    manifestDigest: policy.manifestDigest,
    appSnapshotCommit: policy.appSnapshotCommit,
    releaseBindingHash: policy.releaseBindingHash,
    runtimeRootHash: policy.runtimeRootHash,
    selectionHash: policy.selectionHash,
    sourceGroupsHash: policy.sourceGroupsHash,
    policyHash: canonicalHash(policy),
    successor,
    sequence: floor.sequence + 1,
    controlId: authority.lifecycleId + "-control-" + (floor.sequence + 1),
    previousControlHash: floor.controlHash,
    issuedAt: now.toISOString(),
  };
}

export async function createA6RolePacket({
  policy: policyInput,
  authorityCore,
  role,
  context,
  reviewerPacket = null,
  now = new Date(),
}) {
  const policy = validateA6IssuancePolicy(policyInput);
  assertRoleContext(policy, role, context);
  const reviewer = role === "reviewer";
  let reviewerAuthorizationHash = null;
  if (!reviewer) {
    if (reviewerPacket?.type !== "a6-reviewer-authority-packet"
      || reviewerPacket.authorityCoreHash !== canonicalHash(authorityCore)
      || reviewerPacket.policyHash !== canonicalHash(policy)) fail("judge reviewer-packet binding mismatch");
    await validateA6RoleAuthorization(reviewerPacket.authorization, {
      authority: authorityCore,
      policy,
      role: "reviewer",
      now,
    });
    reviewerAuthorizationHash = canonicalHash(reviewerPacket.authorization);
  }
  const core = {
    schemaVersion: 1,
    type: "bounded-pilot-role-authorization",
    role: reviewer ? "REVIEWER" : "JUDGE",
    actor: reviewer ? "catalog-independent-safety-net" : "catalog-maintenance-judge",
    capability: reviewer ? "REVIEW_OFFICIAL_HOST" : "APPROVE_CATALOG_RECORD",
    credentialId: policy.roleKeys[role].credentialId,
    principalId: policy.roleKeys[role].principalId,
    lifecycleId: authorityCore.lifecycleId,
    authorityId: authorityCore.authorityId,
    authorityEpoch: authorityCore.authorityEpoch,
    manifestDigest: authorityCore.manifestDigest,
    appSnapshotCommit: authorityCore.appSnapshotCommit,
    runtimeRootHash: authorityCore.runtimeRootHash,
    selectionHash: authorityCore.selectionHash,
    sourceGroupsHash: authorityCore.sourceGroupsHash,
    releaseBindingHash: authorityCore.releaseBindingHash,
    scope: authorityCore.scope,
    closedAggregates: true,
    decision: a6PilotScopeDecision(authorityCore.scope),
    issuedAt: now.toISOString(),
    expiresAt: authorityCore.validUntil,
    nonce: reviewer
      ? crypto.randomBytes(18).toString("base64url")
      : Buffer.from(reviewerAuthorizationHash, "hex").toString("base64url"),
    signatureAlgorithm: "Ed25519",
  };
  const authorization = {
    ...core,
    signatureBase64: crypto.sign(
      null,
      Buffer.from(await a6AuthorityInternals.roleSigningBytes(core)),
      context.privateKey,
    ).toString("base64"),
  };
  await validateA6RoleAuthorization(authorization, { authority: authorityCore, policy, role, now });
  return {
    schemaVersion: 1,
    type: "a6-" + role + "-authority-packet",
    authorityCoreHash: canonicalHash(authorityCore),
    policyHash: canonicalHash(policy),
    ...(reviewer ? {} : { reviewerAuthorizationHash }),
    authorization,
  };
}

export async function assembleA6AuthorityRequest({ policy: policyInput, authorityCore, reviewerPacket, judgePacket, now = new Date() }) {
  const policy = validateA6IssuancePolicy(policyInput);
  const authorityCoreHash = canonicalHash(authorityCore);
  const policyHash = canonicalHash(policy);
  for (const [role, packet] of [["reviewer", reviewerPacket], ["judge", judgePacket]]) {
    if (packet?.schemaVersion !== 1 || packet?.type !== "a6-" + role + "-authority-packet"
      || packet.authorityCoreHash !== authorityCoreHash || packet.policyHash !== policyHash) {
      fail(role + " packet binding mismatch");
    }
    await validateA6RoleAuthorization(packet.authorization, { authority: authorityCore, policy, role, now });
  }
  const reviewerAuthorizationHash = canonicalHash(reviewerPacket.authorization);
  if (judgePacket.reviewerAuthorizationHash !== reviewerAuthorizationHash
    || judgePacket.authorization.nonce !== Buffer.from(reviewerAuthorizationHash, "hex").toString("base64url")) {
    fail("judge packet is not bound to the exact reviewer authorization");
  }
  const authority = {
    ...authorityCore,
    roleAuthorizations: {
      reviewer: reviewerPacket.authorization,
      judge: judgePacket.authorization,
    },
  };
  await validateUnsignedA6Authority(authority, policy, { now });
  return authority;
}

export async function issueA6Authority({ endpoint, token, request, fetchImpl = globalThis.fetch, pinnedKeys = PINNED_CATALOG_PUBLIC_KEYS }) {
  const { url, isolated } = assertA6AuthorityEndpoint(endpoint, A6_AUTHORITY_PATH, request?.stateRoot);
  if (typeof fetchImpl !== "function" || (isolated && (fetchImpl !== globalThis.fetch || pinnedKeys !== PINNED_CATALOG_PUBLIC_KEYS)))
    fail("unsafe issuance transport");
  if (!/^[^\s]{43,512}$/.test(token || "")) fail("invalid authority credential");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  let response;
  let body;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      redirect: "error",
      signal: controller.signal,
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
    if (response.status !== 201) fail("Worker refused issuance with status " + response.status);
    body = await readBoundedResponseBody(response);
  } finally {
    clearTimeout(timeout);
  }
  let payload;
  try { payload = JSON.parse(body); } catch { fail("Worker response is not JSON"); }
  const verified = await verifyCatalogEnvelopeSignature(payload?.authority, { pinnedKeys: isolated?.pinnedKeys ?? pinnedKeys });
  if (isolated && payload?.authority?.signature?.keyId !== isolated.keyId) fail("Worker authority signer mismatch");
  if (!verified.valid) fail("Worker returned an invalid authority signature");
  const { signature: _signature, ...unsigned } = payload.authority;
  if (a6AuthorityInternals.canonical(unsigned) !== a6AuthorityInternals.canonical(request)) {
    fail("Worker response differs from the submitted authority");
  }
  return payload.authority;
}

export async function issueA6AuthorityControl({
  endpoint,
  token,
  policy,
  request,
  successorAuthority = null,
  fetchImpl = globalThis.fetch,
  pinnedKeys = PINNED_CATALOG_PUBLIC_KEYS,
}) {
  const { url, isolated } = assertA6AuthorityEndpoint(endpoint, A6_AUTHORITY_CONTROL_PATH, policy?.stateRoot);
  if (typeof fetchImpl !== "function" || (isolated && (fetchImpl !== globalThis.fetch || pinnedKeys !== PINNED_CATALOG_PUBLIC_KEYS)))
    fail("unsafe authority-control transport");
  const trust = isolated ? { pinnedKeys: isolated.pinnedKeys, keyId: isolated.keyId } : { pinnedKeys };
  if (!/^[^\s]{43,512}$/.test(token || "")) fail("invalid authority-control credential");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  let response;
  let body;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      redirect: "error",
      signal: controller.signal,
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ control: request, successorAuthority }),
    });
    if (response.status !== 201) fail("Worker refused authority control with status " + response.status);
    body = await readBoundedResponseBody(response);
  } finally {
    clearTimeout(timeout);
  }
  let payload;
  try { payload = JSON.parse(body); } catch { fail("Worker response is not JSON"); }
  await verifySignedA6AuthorityControl(payload?.control, policy, trust);
  const { signature: _signature, ...unsigned } = payload.control;
  if (a6AuthorityInternals.canonical(unsigned) !== a6AuthorityInternals.canonical(request)) {
    fail("Worker response differs from the submitted authority control");
  }
  if (request.action === "SUPERSEDE") {
    await verifySignedA6Authority(payload?.successorAuthority, policy, trust);
    const { signature: _successorSignature, ...unsignedSuccessor } = payload.successorAuthority;
    if (a6AuthorityInternals.canonical(unsignedSuccessor)
      !== a6AuthorityInternals.canonical(successorAuthority)) {
      fail("Worker successor differs from the submitted successor authority");
    }
  } else if (payload.successorAuthority !== undefined) {
    fail("Worker returned an unexpected successor authority");
  }
  return { control: payload.control, successorAuthority: payload.successorAuthority || null };
}

// The command entry. `a6-authority-cli.mjs` imports this module, so the CLI must be loaded only
// after this module has finished evaluating: a top-level `await import(...)` here left the entry
// waiting on a module that waits on it, and every command exited 13 ("unsettled top-level
// await") before doing anything.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  import("./a6-authority-cli.mjs")
    .then(({ runA6AuthorityCli }) => runA6AuthorityCli(process.argv.slice(2)))
    .then((output) => process.stdout.write(json({ output })))
    .catch((error) => {
      process.stderr.write(String(error?.stack || error) + "\n");
      process.exitCode = 1;
    });
}
