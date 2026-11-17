// Disposable TEST role authorization shared by native finite SCOPED qualification.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { a6PilotScopeDecision } from "../../shared/a6PilotScopes.js";
import { a6AuthorityInternals } from "../../shared/a6BoundedPilotAuthority.js";
export async function createLocalRoleAuthority(runtimeRoot, root, binding, { hostTrust = null } = {}) {
  const official = await import(pathToFileURL(path.join(runtimeRoot, "lib/official-host-role-auth.mjs")).href);
  const bounded = await import(pathToFileURL(path.join(runtimeRoot, "lib/bounded-pilot-authorization.mjs")).href);
  const keyStart = new Date(Date.parse(binding.validFrom) - 60_000).toISOString();
  const keyEnd = new Date(Date.parse(binding.validUntil) + 60_000).toISOString();
  const generated = hostTrust ? null : { reviewer: crypto.generateKeyPairSync('ed25519'), judge: crypto.generateKeyPairSync('ed25519') };
  const reviewer = hostTrust ? { privateKey: hostTrust.reviewerPrivateKey } : generated.reviewer;
  const judge = hostTrust ? { privateKey: hostTrust.judgePrivateKey } : generated.judge;
  const keys = hostTrust ? [hostTrust.keys[0], hostTrust.keys[1]] : [{ credentialId: 'test-bounded-reviewer-credential', principalId: 'test-independent-reviewer',
    actor: 'catalog-independent-safety-net', capabilities: ['REVIEW_OFFICIAL_HOST'], algorithm: 'Ed25519',
    publicKeySpkiBase64: generated.reviewer.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    validFrom: keyStart, validUntil: keyEnd },
  { credentialId: 'test-bounded-judge-credential', principalId: 'test-maintenance-judge',
    actor: 'catalog-maintenance-judge', capabilities: ['APPROVE_CATALOG_RECORD', 'APPROVE_OFFICIAL_HOST'], algorithm: 'Ed25519',
    publicKeySpkiBase64: generated.judge.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    validFrom: keyStart, validUntil: keyEnd }];
  if (hostTrust && (keys[0].actor !== 'catalog-independent-safety-net' || keys[1].actor !== 'catalog-maintenance-judge')) throw new Error('host trust roles are not the reviewer/judge pair');
  const trustCore = { schemaVersion: 1, type: 'catalog-official-host-role-trust-store', keys };
  const trustStoreCanonicalHash = official.officialHostTrustStoreCanonicalHash(trustCore);
  if (hostTrust && trustStoreCanonicalHash !== hostTrust.trustStoreCanonicalHash) throw new Error('host trust store hash differs from its keys');
  const trustStorePath = hostTrust ? hostTrust.trustPolicy.trustStorePath : path.join(root, 'official-role-trust.json');
  if (!hostTrust) fs.writeFileSync(trustStorePath, official.canonicalOfficialHostJson({ ...trustCore, trustStoreCanonicalHash }) + '\n', { mode: 0o600 });
  const signRole = (role, actor, capability, credentialId, principalId, privateKey, nonce) => {
    const core = { schemaVersion: 1, type: 'bounded-pilot-role-authorization', role, actor, capability,
      credentialId, principalId, manifestDigest: binding.manifestDigest,
      lifecycleId: binding.lifecycleId, authorityId: binding.authorityId, authorityEpoch: binding.authorityEpoch,
      appSnapshotCommit: binding.appSnapshotCommit, runtimeRootHash: binding.runtimeRootHash,
      selectionHash: binding.selectionHash, sourceGroupsHash: binding.sourceGroupsHash,
      releaseBindingHash: binding.releaseBindingHash, scope: binding.scope ?? 'EXACT_TEN_RECORD_CAPTURE', closedAggregates: true,
      decision: a6PilotScopeDecision(binding.scope ?? 'EXACT_TEN_RECORD_CAPTURE'), issuedAt: binding.validFrom,
      expiresAt: new Date(Math.min(Date.parse(binding.validUntil), Date.parse(binding.validFrom) + (role === 'JUDGE' ? 1800 : 3600) * 1000)).toISOString(),
      nonce, signatureAlgorithm: 'Ed25519' };
    return { ...core, signatureBase64: crypto.sign(null, bounded.roleSigningBytes(core), privateKey).toString('base64') };
  };
  const reviewerAuthorization = signRole('REVIEWER', keys[0].actor, 'REVIEW_OFFICIAL_HOST', keys[0].credentialId,
    keys[0].principalId, reviewer.privateKey, 'bounded-pilot-reviewer-nonce');
  const judgeAuthorization = signRole('JUDGE', keys[1].actor, 'APPROVE_CATALOG_RECORD', keys[1].credentialId,
    keys[1].principalId, judge.privateKey, await a6AuthorityInternals.reviewerBindingNonce(reviewerAuthorization));
  return { trustStorePath, trustStoreCanonicalHash,
    roles: { reviewerPrincipalId: keys[0].principalId, judgePrincipalId: keys[1].principalId },
    roleAuthorizations: { reviewer: reviewerAuthorization, judge: judgeAuthorization },
    standingSigners: { reviewer: reviewer.privateKey, judge: judge.privateKey },
    standingRoleKeys: { reviewer: keys[0], judge: keys[1] },
    revocationAuthorization: { schemaVersion: 1, type: 'bounded-pilot-revocation-authorization',
      authorityId: 'test-revocation-authority', contract: 'EXISTING_GOVERNED_RELEASE_VERIFICATION',
      status: 'REQUIRE_CURRENT_AT_CHILD_START', manifestDigest: binding.manifestDigest,
      appSnapshotCommit: binding.appSnapshotCommit, releaseBindingHash: binding.releaseBindingHash,
      releaseBundle: binding.releaseBundle, releaseBinding: binding.releaseBinding } };
}

