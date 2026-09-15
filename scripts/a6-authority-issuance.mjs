#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  A6_AUTHORITY_PATH,
  a6AuthorityInternals,
  validateA6IssuancePolicy,
  validateA6RoleAuthorization,
  validateUnsignedA6Authority,
} from "../shared/a6BoundedPilotAuthority.js";
import { verifyCatalogEnvelopeSignature } from "../shared/catalogEnvelopeSignature.js";
import { PINNED_CATALOG_PUBLIC_KEYS } from "../shared/catalogSigningKeys.js";
import { verifyRuntime } from "./option-b-installation-contract.mjs";

const MAX_JSON_BYTES = 64 * 1024;
const PRODUCTION_ISSUANCE_ORIGIN = "https://api.catalystcash.app";
const json = (value) => JSON.stringify(value, null, 2) + "\n";
const fail = (reason) => { throw new TypeError("A6 authority issuance: " + reason); };

function canonicalHash(value) {
  return crypto.createHash("sha256").update(a6AuthorityInternals.canonical(value)).digest("hex");
}

function readProtected(file, maximumBytes = MAX_JSON_BYTES) {
  const resolved = path.resolve(file);
  if (path.normalize(resolved) !== resolved) fail("noncanonical input path");
  const stat = fs.lstatSync(resolved);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || (stat.mode & 0o077)) {
    fail("input is not a protected regular file");
  }
  if (stat.size < 2 || stat.size > maximumBytes) fail("input size is invalid");
  return fs.readFileSync(resolved);
}

function readJson(file) {
  try {
    return JSON.parse(readProtected(file).toString("utf8"));
  } catch (error) {
    if (String(error?.message || "").startsWith("A6 authority issuance:")) throw error;
    fail("input is not valid JSON");
  }
}

function writeNew(file, value) {
  const resolved = path.resolve(file);
  const parent = fs.realpathSync(path.dirname(resolved));
  if (parent !== path.dirname(resolved)) fail("output parent is not canonical");
  fs.writeFileSync(resolved, json(value), { flag: "wx", mode: 0o600 });
  return resolved;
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

export function buildA6AuthorityCore(policyInput, { now = new Date() } = {}) {
  const policy = validateA6IssuancePolicy(policyInput);
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) fail("invalid preparation time");
  const validFrom = new Date(nowMs - 30_000).toISOString();
  const validUntil = new Date(nowMs + 25 * 60_000).toISOString();
  return {
    schemaVersion: 1,
    type: "governed-bounded-pilot-authorization",
    mode: "SUPERVISED",
    scope: policy.scope,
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
    manifestDigest: authorityCore.manifestDigest,
    appSnapshotCommit: authorityCore.appSnapshotCommit,
    runtimeRootHash: authorityCore.runtimeRootHash,
    selectionHash: authorityCore.selectionHash,
    sourceGroupsHash: authorityCore.sourceGroupsHash,
    releaseBindingHash: authorityCore.releaseBindingHash,
    scope: authorityCore.scope,
    closedAggregates: true,
    decision: "AUTHORIZE_EXACT_TEN_RECORD_CAPTURE",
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
  const url = new URL(endpoint);
  if (url.origin !== PRODUCTION_ISSUANCE_ORIGIN || url.pathname !== A6_AUTHORITY_PATH
    || url.username || url.password || url.search || url.hash || typeof fetchImpl !== "function") {
    fail("unsafe issuance endpoint");
  }
  if (!/^[^\s]{43,512}$/.test(token || "")) fail("invalid authority credential");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  let response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      redirect: "error",
      signal: controller.signal,
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
  } finally {
    clearTimeout(timeout);
  }
  if (response.status !== 201) fail("Worker refused issuance with status " + response.status);
  const body = await response.text();
  if (new TextEncoder().encode(body).length > MAX_JSON_BYTES) fail("Worker response is too large");
  let payload;
  try { payload = JSON.parse(body); } catch { fail("Worker response is not JSON"); }
  const verified = await verifyCatalogEnvelopeSignature(payload?.authority, { pinnedKeys });
  if (!verified.valid) fail("Worker returned an invalid authority signature");
  const { signature: _signature, ...unsigned } = payload.authority;
  if (a6AuthorityInternals.canonical(unsigned) !== a6AuthorityInternals.canonical(request)) {
    fail("Worker response differs from the submitted authority");
  }
  return payload.authority;
}

function parseArgs(args) {
  const command = args.shift();
  const values = {};
  if (!command || args.length % 2) fail("command and flag/value pairs are required");
  for (let index = 0; index < args.length; index += 2) {
    if (!args[index].startsWith("--") || values[args[index]]) fail("duplicate or invalid flag");
    values[args[index]] = args[index + 1];
  }
  return { command, values };
}

async function roleContext(values, policy, role) {
  for (const flag of ["--runtime", "--policy", "--authority-core", "--credential", "--output"]) {
    if (!values[flag]) fail("missing " + flag);
  }
  const runtime = fs.realpathSync(values["--runtime"]);
  await verifyRuntime(runtime, policy.runtimeRootHash);
  const tooling = await import(pathToFileURL(path.join(runtime, "lib/authenticated-role-tooling.mjs")).href);
  const trustPolicy = {
    trustStorePath: policy.watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH,
    expectedTrustStoreHash: policy.watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256,
  };
  return tooling.loadOfficialHostSigningContext({
    role,
    credentialPath: path.resolve(values["--credential"]),
    trustPolicy,
    stateRoot: policy.stateRoot,
  });
}

async function main(args) {
  const { command, values } = parseArgs([...args]);
  if (command === "core") {
    if (!values["--policy"] || !values["--output"]) fail("core requires --policy and --output");
    return writeNew(values["--output"], buildA6AuthorityCore(readJson(values["--policy"])));
  }
  if (command === "review" || command === "judge") {
    const role = command === "review" ? "reviewer" : "judge";
    const policy = validateA6IssuancePolicy(readJson(values["--policy"]));
    const authorityCore = readJson(values["--authority-core"]);
    const context = await roleContext(values, policy, role);
    const reviewerPacket = role === "judge"
      ? readJson(values["--reviewer-packet"] || fail("judge requires --reviewer-packet"))
      : null;
    return writeNew(values["--output"], await createA6RolePacket({
      policy,
      authorityCore,
      role,
      context,
      reviewerPacket,
    }));
  }
  if (command === "assemble") {
    for (const flag of ["--policy", "--authority-core", "--reviewer-packet", "--judge-packet", "--output"]) {
      if (!values[flag]) fail("missing " + flag);
    }
    return writeNew(values["--output"], await assembleA6AuthorityRequest({
      policy: readJson(values["--policy"]),
      authorityCore: readJson(values["--authority-core"]),
      reviewerPacket: readJson(values["--reviewer-packet"]),
      judgePacket: readJson(values["--judge-packet"]),
    }));
  }
  if (command === "issue") {
    for (const flag of ["--endpoint", "--token-file", "--request", "--output"]) {
      if (!values[flag]) fail("missing " + flag);
    }
    const token = readProtected(values["--token-file"], 1024).toString("utf8").trim();
    return writeNew(values["--output"], await issueA6Authority({
      endpoint: values["--endpoint"],
      token,
      request: readJson(values["--request"]),
    }));
  }
  fail("command must be core, review, judge, assemble, or issue");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(json({ output: await main(process.argv.slice(2)) }));
}
