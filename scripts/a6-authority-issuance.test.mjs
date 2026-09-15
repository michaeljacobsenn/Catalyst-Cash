import crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import {
  assembleA6AuthorityRequest,
  buildA6AuthorityCore,
  createA6RolePacket,
  issueA6Authority,
} from "./a6-authority-issuance.mjs";
import {
  validateUnsignedA6Authority,
} from "../shared/a6BoundedPilotAuthority.js";
import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../shared/catalogSigningKeys.js";

const hash = (character) => character.repeat(64);

function context(role, trustStoreSha256, validFrom, validUntil) {
  const pair = crypto.generateKeyPairSync("ed25519");
  const reviewer = role === "reviewer";
  return {
    privateKey: pair.privateKey,
    trustStore: { canonicalHash: trustStoreSha256 },
    trustedKey: {
      credentialId: role + "-credential",
      principalId: role + "-principal",
      publicKey: pair.publicKey,
      validFromMs: Date.parse(validFrom),
      validUntilMs: Date.parse(validUntil),
      actor: reviewer ? "catalog-independent-safety-net" : "catalog-maintenance-judge",
    },
  };
}

function policyAndContexts(now = new Date()) {
  const trustStoreSha256 = hash("7");
  const validFrom = new Date(now.getTime() - 86_400_000).toISOString();
  const validUntil = new Date(now.getTime() + 86_400_000).toISOString();
  const reviewer = context("reviewer", trustStoreSha256, validFrom, validUntil);
  const judge = context("judge", trustStoreSha256, validFrom, validUntil);
  const roleKey = (value) => ({
    credentialId: value.trustedKey.credentialId,
    principalId: value.trustedKey.principalId,
    publicKeySpkiBase64: value.trustedKey.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    trustStoreSha256,
    validFrom,
    validUntil,
  });
  return {
    reviewer,
    judge,
    policy: {
      schemaVersion: 1,
      type: "a6-bounded-pilot-issuance-policy",
      scope: "EXACT_TEN_RECORD_CAPTURE",
      appSnapshotCommit: "a".repeat(40),
      manifestDigest: hash("0"),
      runtimeRootHash: hash("1"),
      selectionHash: hash("2"),
      sourceGroupsHash: hash("3"),
      releaseBindingHash: hash("4"),
      releaseBindingReceiptCanonicalHash: hash("5"),
      watcherTrustHash: hash("6"),
      watcherPrincipalId: "watcher-principal",
      ledgerPath: "/var/lib/catalyst/catalog/ledger.json",
      stateRoot: "/var/lib/catalyst/catalog/state",
      releaseBundle: "/var/lib/catalyst/catalog/release",
      releaseBinding: "/var/lib/catalyst/catalog/release/binding.json",
      roles: {
        appSignerKeyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
        judgePrincipalId: judge.trustedKey.principalId,
        reviewerPrincipalId: reviewer.trustedKey.principalId,
        revocationAuthorityId: "revocation-principal",
        watcherPrincipalId: "watcher-principal",
      },
      roleKeys: { judge: roleKey(judge), reviewer: roleKey(reviewer) },
      watcherEnvironment: {
        CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: "/var/lib/catalyst/catalog/official-trust.json",
        CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: trustStoreSha256,
        CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: "/var/lib/catalyst/catalog/watcher.key",
        CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: "/var/lib/catalyst/catalog/watcher-trust.json",
        CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: hash("8"),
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
    },
  };
}

describe("A6 authority operator tooling", () => {
  it("builds runtime-compatible short-lived role authorizations from exact protected contexts", async () => {
    const now = new Date();
    const fixture = policyAndContexts(now);
    const authorityCore = buildA6AuthorityCore(fixture.policy, { now });
    const reviewerPacket = await createA6RolePacket({
      ...fixture,
      authorityCore,
      role: "reviewer",
      context: fixture.reviewer,
      now,
    });
    const judgePacket = await createA6RolePacket({
      ...fixture,
      authorityCore,
      role: "judge",
      context: fixture.judge,
      reviewerPacket,
      now,
    });
    const authority = await assembleA6AuthorityRequest({
      ...fixture,
      authorityCore,
      reviewerPacket,
      judgePacket,
      now,
    });

    await expect(validateUnsignedA6Authority(authority, fixture.policy, { now })).resolves.toBe(authority);
    expect(Date.parse(authority.validUntil) - now.getTime()).toBe(25 * 60_000);
    expect(authority.roleAuthorizations.reviewer.principalId).not.toBe(
      authority.roleAuthorizations.judge.principalId,
    );
    expect(judgePacket.authorization.nonce).toBe(
      Buffer.from(judgePacket.reviewerAuthorizationHash, "hex").toString("base64url"),
    );
  });

  it("refuses a role context that differs from the policy-bound trust store", async () => {
    const now = new Date();
    const fixture = policyAndContexts(now);
    fixture.reviewer.trustStore.canonicalHash = hash("9");
    const authorityCore = buildA6AuthorityCore(fixture.policy, { now });

    await expect(createA6RolePacket({
      ...fixture,
      authorityCore,
      role: "reviewer",
      context: fixture.reviewer,
      now,
    }))
      .rejects.toThrow("reviewer credential differs from the exact policy trust-store binding");
  });

  it("uses one no-redirect request and accepts only a pinned valid Worker signature", async () => {
    const now = new Date();
    const fixture = policyAndContexts(now);
    const authorityCore = buildA6AuthorityCore(fixture.policy, { now });
    const reviewerPacket = await createA6RolePacket({ ...fixture, authorityCore, role: "reviewer", context: fixture.reviewer, now });
    const judgePacket = await createA6RolePacket({ ...fixture, authorityCore, role: "judge", context: fixture.judge, reviewerPacket, now });
    const request = await assembleA6AuthorityRequest({ ...fixture, authorityCore, reviewerPacket, judgePacket, now });
    const app = await crypto.webcrypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
    const privateKeyPkcs8 = Buffer.from(
      await crypto.webcrypto.subtle.exportKey("pkcs8", app.privateKey),
    ).toString("base64url");
    const signed = await signCatalogEnvelope(request, {
      keyId: "test-a6-operator",
      privateKeyPkcs8,
      subtle: crypto.webcrypto.subtle,
    });
    const publicKey = Buffer.from(
      await crypto.webcrypto.subtle.exportKey("spki", app.publicKey),
    ).toString("base64url");
    const fetchImpl = vi.fn(async (_url, options) => {
      expect(options.redirect).toBe("error");
      return new Response(JSON.stringify({ authority: signed }), { status: 201 });
    });

    await expect(issueA6Authority({
      endpoint: "https://api.catalystcash.app/api/admin/catalog-control/a6-authority",
      token: "t".repeat(48),
      request,
      fetchImpl,
      pinnedKeys: { "test-a6-operator": publicKey },
    })).resolves.toEqual(signed);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await expect(issueA6Authority({
      endpoint: "https://attacker.example/api/admin/catalog-control/a6-authority",
      token: "t".repeat(48),
      request,
      fetchImpl,
      pinnedKeys: { "test-a6-operator": publicKey },
    })).rejects.toThrow("unsafe issuance endpoint");
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await expect(issueA6Authority({
      endpoint: "https://api.catalystcash.app:8443/api/admin/catalog-control/a6-authority",
      token: "t".repeat(48),
      request,
      fetchImpl,
      pinnedKeys: { "test-a6-operator": publicKey },
    })).rejects.toThrow("unsafe issuance endpoint");
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const changed = { ...request, validUntil: new Date(Date.parse(request.validUntil) - 1_000).toISOString() };
    const changedSigned = await signCatalogEnvelope(changed, {
      keyId: "test-a6-operator",
      privateKeyPkcs8,
      subtle: crypto.webcrypto.subtle,
    });
    const replayFetch = vi.fn(async () => new Response(
      JSON.stringify({ authority: changedSigned }),
      { status: 201 },
    ));
    await expect(issueA6Authority({
      endpoint: "https://api.catalystcash.app/api/admin/catalog-control/a6-authority",
      token: "t".repeat(48),
      request,
      fetchImpl: replayFetch,
      pinnedKeys: { "test-a6-operator": publicKey },
    })).rejects.toThrow("response differs from the submitted authority");
  });
});
