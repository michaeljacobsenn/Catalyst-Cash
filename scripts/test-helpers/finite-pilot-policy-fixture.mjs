// Original issuance APIs, disposable TEST keys and one immutable finite programme.
// No network, production key, actual ledger or counted calendar cycle.
import crypto from "node:crypto";
import { A6_FRESHNESS_CAPACITY as capacity, A6_PROSPECTIVE_WINDOW_DESIGN as design } from "../../shared/a6FreshnessCapacity.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../shared/catalogSigningKeys.js";
import { hashCatalogValueSync } from "../../shared/catalogValueHash.js";
import { buildA6AuthorityCore, createA6RolePacket, assembleA6AuthorityRequest } from "../a6-authority-issuance.mjs";
import { finitePilotWindowsForTest } from "./finite-pilot-window-fixture.mjs";
import { signTestStandingPolicy } from "./a6-standing-test-signer.mjs";
const hash = digit => digit.repeat(64);

export function finiteProgrammeAllocationForTest(records = finitePilotWindowsForTest()) {
  return { schemaVersion: 6, type: "a6-pilot-start-allocation", allocationId: "C231-TEST-fixed-programme",
    appSnapshotCommit: "a".repeat(40), manifestDigest: hash("0"), runtimeRootHash: hash("1"),
    selectionHash: hash("2"), sourceGroupsHash: hash("3"), releaseBindingHash: hash("4"),
    ledgerPath: capacity.ledgerPath, ledgerPrefixSha256: design.baselineSha256, ledgerPrefixRecords: 884,
    ledgerPrefixStarts: 884, globalConsumedStarts: 884, pilotConsumedStarts: 0, groupConsumedStarts: [0, 0],
    futurePilotStarts: 20, futureGroupStarts: [10, 10], choiceARemainingStarts: 263, reserveStarts: 31,
    globalCeiling: 1250, capacity, acquisitionWindow: records[0] };
}

export async function fixedProgrammePolicyForTest({ records = finitePilotWindowsForTest(), allocation = finiteProgrammeAllocationForTest(records), sourceGroups = null } = {}) {
  if (sourceGroups) allocation = { ...allocation, sourceGroupsHash: hashCatalogValueSync(sourceGroups) };
  const contexts = {}, roleKeys = {}, trustStoreSha256 = hash("7");
  const validFrom = new Date(Date.parse(records[0].effectiveFrom) - 86400000).toISOString();
  const validUntil = new Date(Date.parse(records.at(-1).expiresAt) + 86400000).toISOString();
  for (const role of ["reviewer", "judge"]) {
    const pair = crypto.generateKeyPairSync("ed25519");
    roleKeys[role] = { credentialId: "C231-TEST-" + role, principalId: "TEST-" + role,
      publicKeySpkiBase64: pair.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
      trustStoreSha256, validFrom, validUntil };
    contexts[role] = { privateKey: pair.privateKey, trustStore: { canonicalHash: trustStoreSha256 },
      trustedKey: { ...roleKeys[role], publicKey: pair.publicKey, validFromMs: Date.parse(validFrom), validUntilMs: Date.parse(validUntil) } };
  }
  const policy = { schemaVersion: 2, type: "a6-bounded-pilot-issuance-policy", scope: capacity.scope,
    ...Object.fromEntries(["appSnapshotCommit", "manifestDigest", "runtimeRootHash", "selectionHash", "sourceGroupsHash",
      "releaseBindingHash", "ledgerPath"].map(key => [key, allocation[key]])),
    releaseBindingReceiptCanonicalHash: hash("5"), watcherTrustHash: hash("6"), watcherPrincipalId: "TEST-watcher",
    stateRoot: "/TEST/state", releaseBundle: "/TEST/release", releaseBinding: "/TEST/release/binding.json",
    roles: { appSignerKeyId: ACTIVE_CATALOG_SIGNING_KEY_ID, judgePrincipalId: "TEST-judge",
      reviewerPrincipalId: "TEST-reviewer", revocationAuthorityId: "TEST-revocation", watcherPrincipalId: "TEST-watcher" },
    roleKeys, watcherEnvironment: { CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: "/TEST/official-trust.json",
      CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: trustStoreSha256, CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: "/TEST/watcher.key",
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: "/TEST/watcher-trust.json", CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: hash("8") },
    allocation, standingPolicy: { pending: true },
    budget: { baselineStarts: allocation.globalConsumedStarts, choiceARemainingStarts: allocation.choiceARemainingStarts,
      globalCeiling: allocation.globalCeiling, pilotMaxStarts: allocation.futurePilotStarts, sourceGroupMaxStarts: Math.max(...allocation.futureGroupStarts), reserveStarts: 31 },
    validity: { authorityMaxSeconds: 3600, clockSkewSeconds: 300, judgeMaxSeconds: 1800, reviewerMaxSeconds: 3600 } };
  policy.standingPolicy = await signTestStandingPolicy(policy, { now: new Date(records[0].effectiveFrom),
    windowStart: records[0].effectiveFrom, windowEnd: records.at(-1).expiresAt, maxRenewals: 7 });
  return { policy, judge: contexts.judge, async request(now, authorityEpoch = 1, predecessorUnsignedAuthorityHash = null) {
    const authorityCore = buildA6AuthorityCore(policy, { now, authorityEpoch, predecessorUnsignedAuthorityHash });
    const reviewerPacket = await createA6RolePacket({ policy, authorityCore, role: "reviewer", context: contexts.reviewer, now });
    const judgePacket = await createA6RolePacket({ policy, authorityCore, role: "judge", context: contexts.judge, reviewerPacket, now });
    return assembleA6AuthorityRequest({ policy, authorityCore, reviewerPacket, judgePacket, now });
  } };
}
