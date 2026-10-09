import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createOfflineRoleAuthority } from "./test-helpers/bounded-offline.mjs";
import { a6AuthorityInternals, a6IssuancePolicyHash, validateUnsignedA6Authority } from "../shared/a6BoundedPilotAuthority.js";

// This is role-fixture compatibility proof, not SCOPED admission or operational authority.
test("offline role fixture satisfies supervised reviewer/judge binding and duration", async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-role-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const now = new Date(), validFrom = new Date(now.getTime() - 60_000).toISOString();
  const validUntil = new Date(Date.parse(validFrom) + 3_600_000).toISOString();
  const binding = { manifestDigest: "a".repeat(64), appSnapshotCommit: "b".repeat(40),
    runtimeRootHash: "c".repeat(64), selectionHash: "d".repeat(64), sourceGroupsHash: "e".repeat(64),
    releaseBindingHash: "f".repeat(64), lifecycleId: "a6-" + "f".repeat(64),
    authorityId: "a6-" + "f".repeat(64) + "-e1", authorityEpoch: 1,
    releaseBundle: path.join(root, "release"), releaseBinding: path.join(root, "binding.json"), validFrom, validUntil };
  const fixture = await createOfflineRoleAuthority(root, binding);
  const roleKeys = Object.fromEntries(["reviewer", "judge"].map(role => {
    const key = fixture.standingRoleKeys[role];
    return [role, Object.fromEntries(["credentialId", "principalId", "publicKeySpkiBase64", "validFrom", "validUntil"]
      .map(name => [name, key[name]]).concat([["trustStoreSha256", fixture.trustStoreCanonicalHash]]))];
  }));
  const policy = { schemaVersion: 1, type: "a6-bounded-pilot-issuance-policy", scope: "EXACT_TEN_RECORD_CAPTURE",
    ...Object.fromEntries(["manifestDigest", "appSnapshotCommit", "runtimeRootHash", "selectionHash", "sourceGroupsHash",
      "releaseBindingHash", "releaseBundle", "releaseBinding"].map(name => [name, binding[name]])),
    releaseBindingReceiptCanonicalHash: "1".repeat(64), watcherTrustHash: "2".repeat(64), watcherPrincipalId: "test-watcher",
    ledgerPath: path.join(root, "ledger.jsonl"), stateRoot: root,
    roles: { ...fixture.roles, appSignerKeyId: "catalog-p256-2026-07-30", watcherPrincipalId: "test-watcher",
      revocationAuthorityId: "test-revocation-authority" }, roleKeys,
    watcherEnvironment: { CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: fixture.trustStorePath,
      CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: fixture.trustStoreCanonicalHash,
      CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: path.join(root, "unused-test-key"),
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: path.join(root, "unused-test-trust.json"),
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: "2".repeat(64) },
    budget: { baselineStarts: 431, choiceARemainingStarts: 88, globalCeiling: 600, pilotMaxStarts: 50,
      reserveStarts: 31, sourceGroupMaxStarts: 5 },
    validity: { authorityMaxSeconds: 3600, clockSkewSeconds: 300, judgeMaxSeconds: 1800, reviewerMaxSeconds: 3600 } };
  const authority = { schemaVersion: 2, type: "governed-bounded-pilot-authorization", mode: "SUPERVISED",
    ...binding, scope: policy.scope, policyHash: await a6IssuancePolicyHash(policy), supersedes: null,
    offlineTransport: null, qualificationPublicKey: null, selectionAllowed: true, closedAggregates: true, revoked: false,
    ...Object.fromEntries(["ledgerPath", "stateRoot", "roles", "watcherEnvironment", "watcherPrincipalId", "watcherTrustHash"]
      .map(name => [name, policy[name]])),
    roleAuthorizations: fixture.roleAuthorizations, revocationAuthorization: fixture.revocationAuthorization };
  await validateUnsignedA6Authority(authority, policy, { now });
  const { reviewer, judge } = authority.roleAuthorizations;
  assert.equal(judge.nonce, await a6AuthorityInternals.reviewerBindingNonce(reviewer));
  assert.equal(Date.parse(judge.expiresAt) - Date.parse(judge.issuedAt), 1_800_000);
  assert.equal(Date.parse(reviewer.expiresAt) - Date.parse(reviewer.issuedAt), 3_600_000);
  const resign = async (role, authorization) => ({ ...authorization, signatureBase64: crypto.sign(null,
    await a6AuthorityInternals.roleSigningBytes(a6AuthorityInternals.roleCore(authorization)),
    fixture.standingSigners[role]).toString("base64") });
  // Otherwise-valid signatures distinguish binding/time refusal from a broken signature.
  const unrelated = structuredClone(authority);
  unrelated.roleAuthorizations.judge = await resign("judge", { ...judge, nonce: "unrelated-judge-nonce-0001" });
  await assert.rejects(validateUnsignedA6Authority(unrelated, policy, { now }), /judge_reviewer_binding_invalid/);
  const excessive = structuredClone(authority);
  excessive.roleAuthorizations.judge = await resign("judge", { ...judge, expiresAt: validUntil });
  await assert.rejects(validateUnsignedA6Authority(excessive, policy, { now }), /role_time_invalid/);
  const replacedReviewer = structuredClone(authority);
  replacedReviewer.roleAuthorizations.reviewer = await resign("reviewer", { ...reviewer, nonce: "replacement-reviewer-nonce" });
  await assert.rejects(validateUnsignedA6Authority(replacedReviewer, policy, { now }), /judge_reviewer_binding_invalid/);
});
