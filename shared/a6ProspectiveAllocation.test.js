// Structural accounting and genuine original role/standing-signature flows with TEST keys only.
// No Worker, source request, production custody, ledger mutation or counted cycle is exercised.
import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { A6_FRESHNESS_CAPACITY as capacity, A6_PROSPECTIVE_WINDOW_DESIGN as design,
  A6_PROSPECTIVE_WINDOW_RECORD_TYPE, A6_PROSPECTIVE_WINDOW_DECISION } from "./a6FreshnessCapacity.js";
import { validateA6PilotAllocation, admitA6PilotStart } from "./a6PilotAllocation.js";
import { validateUnsignedA6Authority } from "./a6BoundedPilotAuthority.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "./catalogSigningKeys.js";
import { buildA6AuthorityCore, createA6RolePacket, assembleA6AuthorityRequest } from "../scripts/a6-authority-issuance.mjs";
import { signTestStandingPolicy } from "../scripts/test-helpers/a6-standing-test-signer.mjs";
import { inspectRecordedProspectiveWindows } from "../scripts/acquisition-successor-grant-record.mjs";

const hash = value => value.repeat(64);
const windowRecord = () => ({ schemaVersion: 1, type: A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  windowId: "approved-prospective-freshness-window-TEST-only", approvalDecision: A6_PROSPECTIVE_WINDOW_DECISION,
  approvalReference: "TEST ONLY hypothetical explicit source and operating approval, not actual user consent.",
  approvalReceiptSha256: hash("a"), transportPolicySha256: hash("b"),
  approvedAt: "2026-10-14T13:00:00.000Z", effectiveFrom: "2026-10-14T13:00:00.000Z", expiresAt: "2026-10-15T13:00:00.000Z",
  ledgerPath: capacity.ledgerPath, baselineLines: 884, baselineStarts: 884, baselineSha256: design.baselineSha256,
  baselineProgrammeStarts: 0, sourceIntakeSha256: design.sourceIntakeSha256, cancellationUrlSetSha256: design.cancellationUrlSetSha256,
  operatingCeilingBefore: 913, operatingCeiling: 1133, globalCeiling: 1250, reservationStarts: 103,
  programmeStarts: 72, reserveStarts: 31, scope: capacity.scope, phaseMaxima: design.phaseMaxima });
const allocation = () => ({ schemaVersion: 4, type: "a6-pilot-start-allocation", allocationId: "TEST-window-allocation",
  appSnapshotCommit: "a".repeat(40), manifestDigest: hash("0"), runtimeRootHash: hash("1"),
  selectionHash: hash("2"), sourceGroupsHash: hash("3"), releaseBindingHash: hash("4"),
  ledgerPath: capacity.ledgerPath, ledgerPrefixSha256: design.baselineSha256, ledgerPrefixRecords: 884,
  ledgerPrefixStarts: 884, globalConsumedStarts: 884, pilotConsumedStarts: 0, groupConsumedStarts: [0, 0],
  futurePilotStarts: 4, futureGroupStarts: [2, 2], choiceARemainingStarts: 263, reserveStarts: 31,
  globalCeiling: 1250, capacity, acquisitionWindow: windowRecord() });
function legacy() { const value = allocation(); delete value.acquisitionWindow; return { ...value, schemaVersion: 3 }; }
async function formal(value, now, standingRange = null) {
  const contexts = {}, roleKeys = {}, trustStoreSha256 = hash("7");
  for (const role of ["reviewer", "judge"]) {
    const pair = crypto.generateKeyPairSync("ed25519");
    const validFrom = new Date(now.getTime() - 2 * 86400000).toISOString();
    const validUntil = new Date(now.getTime() + 2 * 86400000).toISOString();
    roleKeys[role] = { credentialId: "TEST-" + role + "-credential", principalId: "TEST-" + role,
      publicKeySpkiBase64: pair.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
      trustStoreSha256, validFrom, validUntil };
    contexts[role] = { privateKey: pair.privateKey, trustStore: { canonicalHash: trustStoreSha256 },
      trustedKey: { ...roleKeys[role], publicKey: pair.publicKey, validFromMs: Date.parse(validFrom), validUntilMs: Date.parse(validUntil) } };
  }
  const policy = { schemaVersion: 2, type: "a6-bounded-pilot-issuance-policy", scope: capacity.scope,
    appSnapshotCommit: value.appSnapshotCommit, manifestDigest: value.manifestDigest,
    runtimeRootHash: value.runtimeRootHash, selectionHash: value.selectionHash, sourceGroupsHash: value.sourceGroupsHash,
    releaseBindingHash: value.releaseBindingHash, releaseBindingReceiptCanonicalHash: hash("5"),
    watcherTrustHash: hash("6"), watcherPrincipalId: "TEST-watcher", ledgerPath: value.ledgerPath,
    stateRoot: "/TEST/state", releaseBundle: "/TEST/release", releaseBinding: "/TEST/release/binding.json",
    roles: { appSignerKeyId: ACTIVE_CATALOG_SIGNING_KEY_ID, judgePrincipalId: "TEST-judge",
      reviewerPrincipalId: "TEST-reviewer", revocationAuthorityId: "TEST-revocation", watcherPrincipalId: "TEST-watcher" },
    roleKeys, watcherEnvironment: { CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: "/TEST/official-trust.json",
      CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: trustStoreSha256, CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: "/TEST/watcher.key",
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: "/TEST/watcher-trust.json", CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: hash("8") },
    allocation: value, standingPolicy: { pending: true },
    budget: { baselineStarts: value.globalConsumedStarts, choiceARemainingStarts: value.choiceARemainingStarts,
      globalCeiling: 1250, pilotMaxStarts: value.futurePilotStarts, sourceGroupMaxStarts: Math.max(...value.futureGroupStarts), reserveStarts: 31 },
    validity: { authorityMaxSeconds: 3600, clockSkewSeconds: 300, judgeMaxSeconds: 1800, reviewerMaxSeconds: 3600 } };
  const range = standingRange ?? value.acquisitionWindow ?? capacity;
  policy.standingPolicy = await signTestStandingPolicy(policy, { now,
    windowStart: new Date(Date.parse(range.effectiveFrom) - 3600000).toISOString(),
    windowEnd: new Date(Date.parse(range.expiresAt) + 3600000).toISOString(), maxRenewals: 1 });
  return { policy, async request(at) {
    const authorityCore = buildA6AuthorityCore(policy, { now: at });
    const reviewerPacket = await createA6RolePacket({ policy, authorityCore, role: "reviewer", context: contexts.reviewer, now: at });
    const judgePacket = await createA6RolePacket({ policy, authorityCore, role: "judge", context: contexts.judge, reviewerPacket, now: at });
    return assembleA6AuthorityRequest({ policy, authorityCore, reviewerPacket, judgePacket, now: at });
  } };
}
describe("prospective-window allocation4 in the existing authority3 envelope", () => {
  it("binds immutable exact metadata while production registry and actual913 remain closed", () => {
    const input = allocation(), output = validateA6PilotAllocation(input);
    expect(output.acquisitionWindow).toEqual(input.acquisitionWindow);
    expect(Object.isFrozen(output.acquisitionWindow)).toBe(true);
    input.acquisitionWindow.windowId = "changed"; expect(output.acquisitionWindow.windowId).not.toBe("changed");
    expect(inspectRecordedProspectiveWindows()).toMatchObject({ recordedWindows: 0, actualOperatingCeiling: 913, executionAuthority: false });
  });
  it.each([
    { futurePilotStarts: 6, futureGroupStarts: [3, 3] },
    { pilotConsumedStarts: 2, groupConsumedStarts: [1, 1], futurePilotStarts: 4, futureGroupStarts: [2, 2] },
    { futurePilotStarts: 4, futureGroupStarts: [1, 3] },
    { ledgerPrefixRecords: 883 }, { ledgerPrefixSha256: hash("9") },
    { globalConsumedStarts: 883, ledgerPrefixStarts: 883, choiceARemainingStarts: 264 },
    { globalConsumedStarts: 1130, ledgerPrefixStarts: 1130, choiceARemainingStarts: 17 },
    { globalCeiling: 1133 }, { reserveStarts: 0 }, { capacity: { ...capacity, expiresAt: "2099-01-01T00:00:00.000Z" } },
  ])("refuses counter, prefix, ceiling or historical-capacity substitution %j", patch => {
    expect(() => validateA6PilotAllocation({ ...allocation(), ...patch })).toThrow();
  });
  it("intersects global1133 and remaining per-group programme limits without phase borrowing", () => {
    const value = { ...allocation(), globalConsumedStarts: 1131, ledgerPrefixStarts: 1131, ledgerPrefixRecords: 1131,
      choiceARemainingStarts: 16, pilotConsumedStarts: 2, groupConsumedStarts: [1, 1], futurePilotStarts: 2, futureGroupStarts: [1, 1] };
    expect(admitA6PilotStart(value, { globalStarts: 1132, pilotStarts: 3, groupIndex: 0, groupStarts: 1,
      ledgerPrefixSha256: value.ledgerPrefixSha256 })).toEqual({ globalLimit: 1133, pilotLimit: 4, groupLimit: 2 });
    expect(() => admitA6PilotStart(value, { globalStarts: 1133, pilotStarts: 3, groupIndex: 0, groupStarts: 1,
      ledgerPrefixSha256: value.ledgerPrefixSha256 })).toThrow("window_exhausted");
    expect(() => admitA6PilotStart(value, { globalStarts: 1132, pilotStarts: 3, groupIndex: 0, groupStarts: 2,
      ledgerPrefixSha256: value.ledgerPrefixSha256 })).toThrow("group_exhausted");
  });
  it("keeps legacy3 capacity limits and strict key sets rather than reclassifying an old grant", () => {
    expect(validateA6PilotAllocation({ ...legacy(), futurePilotStarts: 20, futureGroupStarts: [10, 10] }).schemaVersion).toBe(3);
    expect(() => validateA6PilotAllocation({ ...legacy(), acquisitionWindow: windowRecord() })).toThrow("invalid");
    const missing = allocation(); delete missing.acquisitionWindow;
    expect(() => validateA6PilotAllocation(missing)).toThrow("invalid");
  });
  it("original producer and genuine TEST standing/reviewer/judge signatures carry allocation4 within authority3", async () => {
    const now = new Date("2026-10-14T13:05:00.000Z"), f = await formal(allocation(), now);
    const authority = await f.request(now);
    expect(authority.schemaVersion).toBe(3); expect(authority.allocation.schemaVersion).toBe(4);
    expect(authority.roleAuthorizations.reviewer.signatureBase64).toBeTruthy();
    expect(authority.roleAuthorizations.judge.signatureBase64).toBeTruthy();
    await expect(validateUnsignedA6Authority(authority, f.policy, { now })).resolves.toBe(authority);
  });
  it.each(["2026-10-14T13:00:00.000Z", "2026-10-15T12:55:00.000Z"])(
    "original producer refuses authority interval crossing prospective window at %s", async instant => {
      const now = new Date(instant), f = await formal(allocation(), now);
      await expect(f.request(now)).rejects.toThrow("prospective_window_invalid");
    });
  it("legacy3 genuine TEST authority remains inside its original expired capacity interval", async () => {
    const then = new Date("2026-10-06T13:05:00.000Z"), good = await formal(legacy(), then);
    expect((await good.request(then)).allocation.schemaVersion).toBe(3);
    const later = new Date("2026-10-14T13:05:00.000Z"), expired = await formal(legacy(), later, {
      effectiveFrom: "2026-10-14T12:00:00.000Z", expiresAt: "2026-10-14T15:00:00.000Z" });
    await expect(expired.request(later)).rejects.toThrow("capacity_window_invalid");
  });
});
