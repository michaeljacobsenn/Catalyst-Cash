import { webcrypto } from "node:crypto";
import { vi } from "vitest";

import { a6AuthorityInternals } from "../../../shared/a6BoundedPilotAuthority.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../../shared/catalogSigningKeys.js";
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

export async function makePolicy(material) {
  const keyValidFrom = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  const keyValidUntil = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
  return {
    schemaVersion: 1,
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

export async function makeAuthority(material, policy, now = new Date()) {
  const validFrom = new Date(now.getTime() - 30_000).toISOString();
  const validUntil = new Date(now.getTime() + 25 * 60_000).toISOString();
  const authority = {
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

export function makeEnv(material, policy, overrides = {}) {
  return {
    DB: {},
    RATE_LIMITER: {
      idFromName: vi.fn(() => "a6-rate-limit-id"),
      get: vi.fn(() => ({
        fetch: vi.fn(async () => new Response(JSON.stringify({ allowed: true }))),
      })),
    },
    CATALOG_A6_AUTHORITY_TOKEN: AUTH_TOKEN,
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

export async function callRoute({ material, policy, authority, env = {}, method = "POST", token = AUTH_TOKEN, rawBody }) {
  const request = new Request("https://api.example.test/api/admin/catalog-control/a6-authority", {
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
