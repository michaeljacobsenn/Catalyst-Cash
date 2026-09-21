import { webcrypto } from "node:crypto";
import { vi } from "vitest";

import {
  a6AuthorityId,
  a6AuthorityInternals,
  a6AuthorityLifecycleId,
  a6IssuancePolicyHash,
} from "../../../shared/a6BoundedPilotAuthority.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../../shared/catalogSigningKeys.js";
import { standingCoreHash, standingSigningBytes } from "../../../shared/a6CaptureStandingPolicy.js";
import { RateLimiter } from "../lib/aiQuota.js";
import { handleCatalogControlRoute } from "./catalogControlRoutes.js";

const HASHES = Object.freeze({
  manifest: "0".repeat(64),
  runtime: "1".repeat(64),
  selection: "2".repeat(64),
  sourceGroups: "3".repeat(64),
  releaseBinding: "4".repeat(64),
  receipt: "5".repeat(64),
  watcher: "6".repeat(64),
  officialTrust: "7".repeat(64),
  transportTrust: "8".repeat(64),
});
export const AUTH_TOKEN = "a".repeat(48);
export const CONTROL_TOKEN = "c".repeat(48);
const HEARTBEAT_TOKEN = "h".repeat(48);
const STATUS_TOKEN = "s".repeat(48);

class A6RateLimitSql {
  constructor() { this.counts = new Map(); }
  exec(sql, ...params) {
    if (sql.includes("CREATE TABLE IF NOT EXISTS counts")) return [];
    if (sql.includes("INSERT INTO counts")) {
      this.counts.set(params[0], (this.counts.get(params[0]) || 0) + 1);
      return [];
    }
    if (sql.includes("SELECT count FROM counts WHERE period_key = ?")) {
      const count = this.counts.get(params[0]);
      return count == null ? [] : [{ count }];
    }
    if (sql.includes("SELECT period_key FROM counts ORDER BY period_key DESC")) {
      return [...this.counts.keys()].sort().reverse().map((period_key) => ({ period_key }));
    }
    if (sql.includes("DELETE FROM counts WHERE period_key = ?")) {
      this.counts.delete(params[0]);
      return [];
    }
    throw new Error("unexpected A6 rate-limit query");
  }
}

export function realRateLimiterBinding() {
  const limiter = new RateLimiter({ storage: { sql: new A6RateLimitSql() } });
  return {
    idFromName: () => "a6-rate-limit-id",
    get: () => ({ fetch: (input) => limiter.fetch(new Request(String(input))) }),
  };
}

function toBase64(bytes) {
  return Buffer.from(bytes).toString("base64");
}

function toBase64Url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

export async function signingMaterial() {
  const reviewer = await webcrypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const judge = await webcrypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const app = await webcrypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  return {
    reviewer,
    judge,
    appPrivateKeyPkcs8: toBase64Url(await webcrypto.subtle.exportKey("pkcs8", app.privateKey)),
    appPublicKeySpki: toBase64Url(await webcrypto.subtle.exportKey("spki", app.publicKey)),
  };
}

export async function makeStandingPolicy(material, { now = new Date(), windowBeforeMs = 60 * 60_000, windowAfterMs = 60 * 60_000, maxRenewals = 8 } = {}) {
  const windowStart = new Date(now.getTime() - windowBeforeMs).toISOString();
  const windowEnd = new Date(now.getTime() + windowAfterMs).toISOString();
  const standing = {
    schemaVersion: 1, type: "a6-capture-standing-policy", policyId: "test-standing-policy",
    ownerPrincipalId: "controller-owner", ownerEpoch: 1, windowStart, windowEnd,
    timezone: "America/New_York", localOccurrence: "09:00", maxCatchupsPerOccurrence: 1, maxRenewals,
    capabilities: ["CAPTURE_EXACT_COHORT", "REPORT_SCOPED_OUTCOME"], reviewerAuthorization: null, judgeAuthorization: null,
  };
  const hash = await standingCoreHash(standing);
  for (const [role, principalId, credentialId, key] of [
    ["reviewer", "reviewer-principal", "reviewer-credential", material.reviewer.privateKey],
    ["judge", "judge-principal", "judge-credential", material.judge.privateKey],
  ]) {
    const core = { schemaVersion: 1, type: "a6-capture-standing-role-authorization",
      role: role.toUpperCase(), capability: "AUTHORIZE_CAPTURE_STANDING_POLICY", policyId: standing.policyId,
      standingCoreHash: hash, credentialId, principalId, signatureAlgorithm: "Ed25519",
      nonce: role + "-standing-nonce-0001", issuedAt: windowStart, expiresAt: windowEnd };
    standing[role + "Authorization"] = { ...core,
      signatureBase64: toBase64(await webcrypto.subtle.sign("Ed25519", key, await standingSigningBytes(core))) };
  }
  return standing;
}

// `now` must be the same clock the caller gives makeStandingPolicy/makeAuthority: the role
// keys are valid for ±24 h around it, and a standing authorization issued at a fixed test
// instant stops satisfying `issued >= key.validFrom` one day later if the keys float on
// the real clock instead.
export async function makePolicy(material, { standingPolicy = null, now = new Date() } = {}) {
  const keyValidFrom = new Date(now.getTime() - 24 * 60 * 60_000).toISOString();
  const keyValidUntil = new Date(now.getTime() + 24 * 60 * 60_000).toISOString();
  return {
    schemaVersion: standingPolicy ? 2 : 1,
    type: "a6-bounded-pilot-issuance-policy",
    scope: "EXACT_TEN_RECORD_CAPTURE",
    appSnapshotCommit: "a".repeat(40),
    manifestDigest: HASHES.manifest,
    runtimeRootHash: HASHES.runtime,
    selectionHash: HASHES.selection,
    sourceGroupsHash: HASHES.sourceGroups,
    releaseBindingHash: HASHES.releaseBinding,
    releaseBindingReceiptCanonicalHash: HASHES.receipt,
    watcherTrustHash: HASHES.watcher,
    watcherPrincipalId: "watcher-principal",
    ledgerPath: "/var/lib/catalyst/catalog/ledger.json",
    stateRoot: "/var/lib/catalyst/catalog/state",
    releaseBundle: "/var/lib/catalyst/catalog/release",
    releaseBinding: "/var/lib/catalyst/catalog/release/binding.json",
    roles: {
      appSignerKeyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
      judgePrincipalId: "judge-principal",
      reviewerPrincipalId: "reviewer-principal",
      revocationAuthorityId: "revocation-principal",
      watcherPrincipalId: "watcher-principal",
    },
    roleKeys: {
      judge: {
        credentialId: "judge-credential",
        principalId: "judge-principal",
        publicKeySpkiBase64: toBase64(await webcrypto.subtle.exportKey("spki", material.judge.publicKey)),
        trustStoreSha256: HASHES.officialTrust,
        validFrom: keyValidFrom,
        validUntil: keyValidUntil,
      },
      reviewer: {
        credentialId: "reviewer-credential",
        principalId: "reviewer-principal",
        publicKeySpkiBase64: toBase64(await webcrypto.subtle.exportKey("spki", material.reviewer.publicKey)),
        trustStoreSha256: HASHES.officialTrust,
        validFrom: keyValidFrom,
        validUntil: keyValidUntil,
      },
    },
    watcherEnvironment: {
      CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: "/var/lib/catalyst/catalog/official-trust.json",
      CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: HASHES.officialTrust,
      CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: "/var/lib/catalyst/catalog/watcher.key",
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: "/var/lib/catalyst/catalog/watcher-trust.json",
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: HASHES.transportTrust,
    },
    ...(standingPolicy ? { standingPolicy, allocation: {
      schemaVersion: 2, type: "a6-pilot-start-allocation", allocationId: "test-pilot-allocation",
      appSnapshotCommit: "a".repeat(40), manifestDigest: HASHES.manifest, runtimeRootHash: HASHES.runtime,
      selectionHash: HASHES.selection, sourceGroupsHash: HASHES.sourceGroups, releaseBindingHash: HASHES.releaseBinding,
      ledgerPath: "/var/lib/catalyst/catalog/ledger.json", ledgerPrefixSha256: HASHES.officialTrust,
      ledgerPrefixRecords: 431, ledgerPrefixStarts: 431, globalConsumedStarts: 431, pilotConsumedStarts: 0, groupConsumedStarts: Array(10).fill(0),
      futurePilotStarts: 50, futureGroupStarts: Array(10).fill(5), choiceARemainingStarts: 88, reserveStarts: 31, globalCeiling: 600,
    } } : {}),
    budget: {
      baselineStarts: 431,
      choiceARemainingStarts: 88,
      globalCeiling: 600,
      pilotMaxStarts: 50,
      reserveStarts: 31,
      sourceGroupMaxStarts: 5,
    },
    validity: {
      authorityMaxSeconds: 3600,
      clockSkewSeconds: 300,
      judgeMaxSeconds: 1800,
      reviewerMaxSeconds: 3600,
    },
  };
}

export async function makeRoleAuthorization({ authority, policy, material, role, issuedAt, expiresAt, nonce }) {
  const isReviewer = role === "reviewer";
  const core = {
    schemaVersion: 1,
    type: "bounded-pilot-role-authorization",
    role: isReviewer ? "REVIEWER" : "JUDGE",
    actor: isReviewer ? "catalog-independent-safety-net" : "catalog-maintenance-judge",
    capability: isReviewer ? "REVIEW_OFFICIAL_HOST" : "APPROVE_CATALOG_RECORD",
    credentialId: policy.roleKeys[role].credentialId,
    principalId: policy.roleKeys[role].principalId,
    lifecycleId: authority.lifecycleId,
    authorityId: authority.authorityId,
    authorityEpoch: authority.authorityEpoch,
    manifestDigest: authority.manifestDigest,
    appSnapshotCommit: authority.appSnapshotCommit,
    runtimeRootHash: authority.runtimeRootHash,
    selectionHash: authority.selectionHash,
    sourceGroupsHash: authority.sourceGroupsHash,
    releaseBindingHash: authority.releaseBindingHash,
    scope: authority.scope,
    closedAggregates: true,
    decision: "AUTHORIZE_EXACT_TEN_RECORD_CAPTURE",
    signatureAlgorithm: "Ed25519",
    nonce: nonce || (isReviewer ? "reviewer" : "judge") + "-nonce-00000001",
    issuedAt,
    expiresAt,
  };
  const signature = await webcrypto.subtle.sign(
    "Ed25519",
    material[role].privateKey,
    await a6AuthorityInternals.roleSigningBytes(core),
  );
  return { ...core, signatureBase64: toBase64(signature) };
}

export async function makeAuthority(material, policy, now = new Date(), options = {}) {
  const validFrom = new Date(now.getTime() - 30_000).toISOString();
  const validUntil = new Date(now.getTime() + (options.validForMs || 25 * 60_000)).toISOString();
  const authority = {
    schemaVersion: policy.schemaVersion === 2 ? 3 : 2,
    type: "governed-bounded-pilot-authorization",
    lifecycleId: a6AuthorityLifecycleId(policy),
    authorityId: a6AuthorityId(a6AuthorityLifecycleId(policy), options.authorityEpoch || 1),
    authorityEpoch: options.authorityEpoch || 1,
    supersedes: options.supersedes || null,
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
    policyHash: await a6IssuancePolicyHash(policy),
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
    roleAuthorizations: {},
  };
  const reviewer = await makeRoleAuthorization({
    authority,
    policy,
    material,
    role: "reviewer",
    issuedAt: validFrom,
    expiresAt: validUntil,
  });
  authority.roleAuthorizations = {
    reviewer,
    judge: await makeRoleAuthorization({
      authority,
      policy,
      material,
      role: "judge",
      issuedAt: validFrom,
      expiresAt: validUntil,
      nonce: await a6AuthorityInternals.reviewerBindingNonce(reviewer),
    }),
  };
  return authority;
}

export class A6LifecycleD1 {
  constructor() { this.issuances = new Map(); this.controls = new Map(); this.failWrites = false; }
  async batch(statements) {
    const issuances = new Map(this.issuances), controls = new Map(this.controls);
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    } catch (error) {
      this.issuances = issuances;
      this.controls = controls;
      throw error;
    }
  }
  prepare(sql) {
    let params = [];
    const statement = {
      bind: (...values) => { params = values; return statement; },
      run: async () => {
        if (this.failWrites) throw new Error("simulated D1 failure");
        if (sql.includes("INSERT OR IGNORE INTO a6_authority_issuances")) {
          const [lifecycle, epoch, id, predecessorId, predecessorHash, unsignedHash, signedJson] = params;
          const key = lifecycle + ":" + epoch;
          if (this.issuances.has(key)) return { meta: { changes: 0 } };
          let allowed = epoch === 1 && ![...this.issuances.keys()].some((value) => value.startsWith(lifecycle + ":"));
          if (epoch > 1) {
            const prior = this.issuances.get(lifecycle + ":" + (epoch - 1));
            allowed = prior?.authority_id === predecessorId && prior?.unsigned_authority_hash === predecessorHash
              && [...this.controls.values()].some((control) => control.lifecycle_id === lifecycle
                && control.action === "SUPERSEDE" && control.authority_id === predecessorId
                && control.authority_epoch === epoch - 1 && control.unsigned_authority_hash === predecessorHash
                && control.successor_authority_id === id && control.successor_authority_epoch === epoch
                && control.successor_unsigned_authority_hash === unsignedHash);
          }
          if (!allowed) return { meta: { changes: 0 } };
          this.issuances.set(key, { authority_id: id, unsigned_authority_hash: unsignedHash,
            signed_authority_json: signedJson });
          return { meta: { changes: 1 } };
        }
        if (sql.includes("INSERT OR IGNORE INTO a6_authority_controls")) {
          const [lifecycle, sequence, controlId, action, authorityId, authorityEpoch, authorityHash,
            successorId, successorEpoch, successorHash, previousHash, unsignedHash, signedJson,
            signedSuccessorJson] = params;
          const maxRenewals = params[32];
          const key = lifecycle + ":" + sequence;
          if (this.controls.has(key)) return { meta: { changes: 0 } };
          const target = this.issuances.get(lifecycle + ":" + authorityEpoch);
          const prior = this.controls.get(lifecycle + ":" + (sequence - 1));
          let allowed = sequence === 1
            ? authorityEpoch === 1 && target?.authority_id === authorityId
              && target?.unsigned_authority_hash === authorityHash
              && ![...this.controls.keys()].some((value) => value.startsWith(lifecycle + ":"))
            : prior?.unsigned_control_hash === previousHash && prior?.action === "SUPERSEDE"
              && prior?.successor_authority_id === authorityId
              && prior?.successor_authority_epoch === authorityEpoch
              && prior?.successor_unsigned_authority_hash === authorityHash;
          if (allowed && maxRenewals !== null && sequence > 1) {
            allowed = JSON.parse(prior.signed_control_json).policyHash === params[31];
          }
          if (allowed && maxRenewals !== null) {
            allowed = [...this.controls.values()].filter((entry) => entry.lifecycle_id === lifecycle
              && entry.action === "SUPERSEDE").length < maxRenewals;
          }
          if (!allowed) return { meta: { changes: 0 } };
          this.controls.set(key, { lifecycle_id: lifecycle, sequence, control_id: controlId, action,
            authority_id: authorityId, authority_epoch: authorityEpoch, unsigned_authority_hash: authorityHash,
            successor_authority_id: successorId, successor_authority_epoch: successorEpoch,
            successor_unsigned_authority_hash: successorHash, unsigned_control_hash: unsignedHash,
            signed_control_json: signedJson, signed_successor_authority_json: signedSuccessorJson });
          return { meta: { changes: 1 } };
        }
        throw new Error("unexpected A6 lifecycle write");
      },
      first: async () => {
        if (sql.includes("FROM a6_authority_issuances")) {
          const row = this.issuances.get(params[0] + ":" + params[1]);
          return row ? { unsigned_authority_hash: row.unsigned_authority_hash,
            signed_authority_json: row.signed_authority_json } : null;
        }
        if (sql.includes("FROM a6_authority_controls")) {
          const row = this.controls.get(params[0] + ":" + params[1]);
          return row ? { unsigned_control_hash: row.unsigned_control_hash,
            signed_control_json: row.signed_control_json,
            signed_successor_authority_json: row.signed_successor_authority_json } : null;
        }
        throw new Error("unexpected A6 lifecycle read");
      },
    };
    return statement;
  }
}

export function makeEnv(material, policy, overrides = {}) {
  return {
    DB: new A6LifecycleD1(),
    RATE_LIMITER: {
      idFromName: vi.fn(() => "a6-rate-limit-id"),
      get: vi.fn(() => ({
        fetch: vi.fn(async () => new Response(JSON.stringify({ allowed: true }))),
      })),
    },
    CATALOG_A6_AUTHORITY_TOKEN: AUTH_TOKEN,
    CATALOG_A6_AUTHORITY_CONTROL_TOKEN: CONTROL_TOKEN,
    CATALOG_A6_ISSUANCE_POLICY_JSON: JSON.stringify(policy),
    CATALOG_CONTROL_HEARTBEAT_TOKEN: HEARTBEAT_TOKEN,
    CATALOG_CONTROL_STATUS_TOKEN: STATUS_TOKEN,
    CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: policy.appSnapshotCommit,
    CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH: policy.releaseBindingReceiptCanonicalHash,
    CATALOG_CONTROL_ADAPTER_CURRENT: "true",
    CATALOG_CONTROL_ADAPTER_STATUS: "FULL_PASS",
    CATALOG_SIGNING_KEY_ID: ACTIVE_CATALOG_SIGNING_KEY_ID,
    CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: material.appPrivateKeyPkcs8,
    ...overrides,
  };
}

export async function callRoute({ material, policy, authority, env = {}, method = "POST", token = AUTH_TOKEN,
  rawBody, routePath = "/api/admin/catalog-control/a6-authority" }) {
  const request = new Request("https://api.example.test" + routePath, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: method === "POST" ? (rawBody ?? JSON.stringify(authority)) : undefined,
  });
  return handleCatalogControlRoute({
    request,
    url: new URL(request.url),
    env: makeEnv(material, policy, env),
  });
}
