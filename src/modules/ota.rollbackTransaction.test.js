import { webcrypto } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Two collaborators of the acceptance path are forced to refuse, one test at a
// time. Everything else — verification, admission, prevalidation, the real
// injectors, the floor — runs for real. A refused monetary grant and a
// revocation timer that will not arm have no natural trigger that leaves the
// rest of the release valid, and they are exactly the post-application failures
// that used to return without restoring anything.
const control = vi.hoisted(() => ({ refuseGrantFor: null, refuseSchedule: false }));

vi.mock("../../shared/recordCurrentnessRuntime.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    grantDecisionSectionRuntimeAuthorization: (capability, options) => (
      capability?.payloadKey === control.refuseGrantFor
        ? false
        : actual.grantDecisionSectionRuntimeAuthorization(capability, options)
    ),
  };
});

vi.mock("./ota/decisionStateRevocation.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    scheduleDecisionStateRevocation: (envelope, options) => (
      control.refuseSchedule ? false : actual.scheduleDecisionStateRevocation(envelope, options)
    ),
  };
});

import { signCatalogEnvelope } from "../../shared/catalogEnvelopeSignature.js";
import { compilerAttestationHash, signCompilerAttestation } from "../../shared/a6CompilerAttestation.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../shared/catalogSigningKeys.js";
import { DECISION_SECTION_SURFACES, hashCatalogValue } from "../../shared/recordCurrentness.js";
import {
  isDecisionSectionRuntimeAuthorized,
  revokeAllDecisionSectionRuntimeAuthorizations,
} from "../../shared/recordCurrentnessRuntime.js";
import {
  OTA_VERIFIED_CATALOG_ENVELOPE_KEY,
  __resetAppliedReleaseDigestForTests,
  applyVerifiedCatalogEnvelope,
  validateSignedOtaCatalogEnvelope,
} from "./ota.js";
import {
  ACCEPTED_RELEASE_FLOOR_KEY,
  __resetSessionFloorForTests,
} from "./ota/acceptedReleaseFloor.js";
import { A6_ISOLATED_PILOT_CACHE_KEY, applyIsolatedPilotDelivery, rollbackIsolatedPilotDelivery } from "./ota/a6IsolatedPilotDelivery.js";
import { clearScheduledDecisionStateRevocationForTests } from "./ota/decisionStateRevocation.js";
import {
  __resetSectionLedgerForTests,
  rollbackCapableSectionKeys,
  sectionAction,
} from "./ota/sectionRollback.js";
import { getActiveCardArtManifest, resetCardArtToBundled } from "./cardArt/index.js";
import {
  getBrandAssetRegistry,
  resetBrandAssetRegistryForTests,
} from "./brandAssets/brandAssetRegistryCatalog.js";
import {
  getActivePublicOffers,
  resetPublicOffersToBundled,
} from "./publicOffersCatalog.js";
import {
  BUNDLED_IDLE_CASH_RATE_POLICY,
  getIdleCashRatePolicy,
  isIdleCashRatePolicyDecisionReady,
  resetIdleCashRatePolicyForTests,
} from "./idleCashRatePolicy.js";
import bundledBrandAssetRegistry from "../../catalog/sections/brand-asset-registry.json" with { type: "json" };
import publishedCatalog from "../../public/data/catalog.json" with { type: "json" };
import { REWARDS_EVIDENCE_RECEIPT } from "./rewardsEvidenceReceipt.js";
import { resetRewardsCatalogToBundled } from "./rewardsCatalog.js";
import { resetRewardsRecords } from "./ota/rewardsRecordAdmission.js";

// Ephemeral test-only key material. It exercises the real verifier and confers
// no issuer evidence, production authority or delivery proof.
const TEST_SUBTLE = webcrypto.subtle;
const storage = new Map();

globalThis.localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) || null : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear(),
};

let privateKeyPkcs8;
let pinnedKeys;
let compilerPrivateKeyPkcs8;
let compilerPublicKeySpki;

beforeAll(async () => {
  const pair = await TEST_SUBTLE.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  privateKeyPkcs8 = Buffer.from(await TEST_SUBTLE.exportKey("pkcs8", pair.privateKey)).toString("base64url");
  pinnedKeys = {
    [ACTIVE_CATALOG_SIGNING_KEY_ID]: Buffer.from(await TEST_SUBTLE.exportKey("spki", pair.publicKey)).toString("base64url"),
  };
  const compilerPair = await TEST_SUBTLE.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  compilerPrivateKeyPkcs8 = Buffer.from(await TEST_SUBTLE.exportKey("pkcs8", compilerPair.privateKey)).toString("base64url");
  compilerPublicKeySpki = Buffer.from(await TEST_SUBTLE.exportKey("spki", compilerPair.publicKey)).toString("base64url");
});

function daysAgo(days) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function cardArt(accent, hash) {
  return {
    "Test Card": {
      slug: "test-card",
      path: `/img/card-art/test-card.${hash}.webp`,
      retinaPath: `/img/card-art/test-card.${hash}@2x.webp`,
      bundled: false,
      aspect: 1.586,
      orientation: "landscape",
      accent,
      source: "https://example.com/test-card",
      sourcedAt: daysAgo(30),
    },
  };
}

// The registry enforces baseline minimums, so the fixture is the committed
// payload with one domain added rather than a toy object that prevalidation
// would refuse before the injector was ever reached.
function brandAssets(domain) {
  const registry = structuredClone(bundledBrandAssetRegistry);
  registry.domains.merchant.teststore = domain;
  return registry;
}

const PUBLIC_OFFERS = [
  {
    id: "pub:test-dining-credit",
    title: "Test Dining Credit",
    merchantName: "Test Merchant",
    category: "dining",
    cardName: "Chase Freedom Unlimited",
    fixedValue: 10,
    cardMatchers: [{ issuer: "Chase", names: ["Freedom Unlimited"] }],
  },
];

function idlePolicy(apy) {
  return {
    ...BUNDLED_IDLE_CASH_RATE_POLICY,
    lastUpdated: daysAgo(1),
    benchmarkRates: [{ ...BUNDLED_IDLE_CASH_RATE_POLICY.benchmarkRates[0], apy, asOf: daysAgo(1) }],
  };
}

/** The signed record-currentness section the decision-sensitive keys need. */
async function recordCurrentness(sectionPayloads) {
  const generatedAt = new Date();
  const sections = [];
  for (const payloadKey of Object.keys(DECISION_SECTION_SURFACES).sort()) {
    const surfaceStates = DECISION_SECTION_SURFACES[payloadKey].map((descriptor, index) => {
      const external = descriptor.maintenanceClass === "EXTERNAL_RECORD";
      return {
        surfaceId: descriptor.surfaceId,
        maintenanceClass: descriptor.maintenanceClass,
        current: true,
        verifiedRecords: external ? 1 : 0,
        recordDenominator: external ? 1 : 0,
        evidenceHash: (index % 2 === 0 ? "a" : "b").repeat(64),
      };
    });
    const recordDenominator = surfaceStates.reduce((sum, state) => sum + state.recordDenominator, 0);
    const payloadPresent = Object.hasOwn(sectionPayloads, payloadKey);
    sections.push({
      payloadKey,
      payloadPresent,
      payloadValueHash: payloadPresent
        ? await hashCatalogValue(sectionPayloads[payloadKey], TEST_SUBTLE)
        : null,
      surfaceStates,
      recordDenominator,
      receiptBackedRecordCount: recordDenominator,
      withheldRecordCount: 0,
      current: payloadPresent,
    });
  }
  return {
    schemaVersion: 1,
    type: "catalog-record-currentness",
    recordMetricVersion: "catalog-external-records-v2",
    releaseId: "ota-rollback-transaction-test",
    appSnapshotCommit: "d".repeat(40),
    generatedAt: generatedAt.toISOString(),
    expiresAt: new Date(generatedAt.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    recordContractHash: "a".repeat(64),
    evidenceRowsHash: "b".repeat(64),
    nonExternalMaintenanceContractHash: "c".repeat(64),
    sections,
  };
}

/** A signed release. `decisionSections` also produce the currentness section. */
async function release({ day, sections = {}, decisionSections = null }) {
  const date = daysAgo(day);
  const body = { ...sections, ...(decisionSections || {}) };
  return signCatalogEnvelope({
    schemaVersion: 2,
    version: `${date}.1`,
    generatedAt: `${date}T00:00:00.000Z`,
    reviewedAt: `${date}T00:00:00.000Z`,
    ...body,
    ...(decisionSections ? { RECORD_CURRENTNESS: await recordCurrentness(decisionSections) } : {}),
  }, { privateKeyPkcs8, keyId: ACTIVE_CATALOG_SIGNING_KEY_ID, subtle: TEST_SUBTLE });
}

/** The real acceptance path, after the real signature verification. */
async function accept(envelope, overrides = {}) {
  const verified = await validateSignedOtaCatalogEnvelope(envelope, { pinnedKeys, subtle: TEST_SUBTLE });
  expect(verified.valid).toBe(true);
  return applyVerifiedCatalogEnvelope(envelope, { pinnedKeys, subtle: TEST_SUBTLE, ...overrides });
}

async function isolatedDelivery(envelope) {
  const { signature: _signature, ...unsigned } = envelope;
  const compiledAt = new Date().toISOString();
  const attestation = await signCompilerAttestation({
    type: "a6-compiler-delivery-attestation-v1", compilerKeyId: "test-key", authorityId: "test-authority", authorityEpoch: 1,
    appSnapshotCommit: "d".repeat(40), nativeReleaseId: "test-release", runtimeRootHash: "1".repeat(64), baselineHash: "2".repeat(64),
    evidenceHash: await compilerAttestationHash(envelope.REWARDS_EVIDENCE, { subtle: TEST_SUBTLE }), envelopeHash: await compilerAttestationHash(unsigned, { subtle: TEST_SUBTLE }), outcomesHash: "3".repeat(64),
    recordDenominator: 339, selectedRecordCount: 10, eligibleRecordCount: 8, selectedDebtRecordCount: 2, unavailableRecordCount: 331,
    occurrence: "daily:2026-09-18", destination: "pilot", sequence: 1, predecessorHash: null, compiledAt,
    expiresAt: new Date(Date.parse(compiledAt) + 300_000).toISOString(),
  }, { privateKeyPkcs8Base64Url: compilerPrivateKeyPkcs8, subtle: TEST_SUBTLE });
  return { attestation, envelope };
}

function isolatedOptions(storage) {
  return { storage, pinnedKeys, subtle: TEST_SUBTLE, now: new Date(), compilerAttestation: {
    publicKeySpkiBase64Url: compilerPublicKeySpki,
    binding: { compilerKeyId: "test-key", authorityId: "test-authority", authorityEpoch: 1, appSnapshotCommit: "d".repeat(40), runtimeRootHash: "1".repeat(64), baselineHash: "2".repeat(64), nativeReleaseId: "test-release", destination: "pilot" },
  } };
}

/**
 * An injector that performs the real mutation and only then fails, once.
 *
 * This is the case a success-only ledger misses: the section is not recorded as
 * applied, so nothing puts it back and the refused candidate's values stay
 * live. Failing only the first call models a transient runtime or storage fault
 * during application rather than a permanently broken injector, so the restore
 * that follows exercises the real one.
 */
function mutateThenFail(payloadKey, mode) {
  const real = sectionAction(payloadKey);
  let faulted = false;
  return {
    [payloadKey]: {
      inject: async (payload) => {
        const applied = await real.inject(payload);
        if (faulted) return applied;
        faulted = true;
        if (mode === "throw") throw new Error("faulted after mutating");
        return false;
      },
      reset: real.reset,
    },
  };
}

function reset() {
  __resetSessionFloorForTests();
  __resetAppliedReleaseDigestForTests();
  __resetSectionLedgerForTests();
  clearScheduledDecisionStateRevocationForTests();
  resetCardArtToBundled();
  resetBrandAssetRegistryForTests();
  resetPublicOffersToBundled();
  resetIdleCashRatePolicyForTests();
  resetRewardsRecords();
  resetRewardsCatalogToBundled();
  revokeAllDecisionSectionRuntimeAuthorizations();
  control.refuseGrantFor = null;
  control.refuseSchedule = false;
}

beforeEach(() => {
  storage.clear();
  reset();
  vi.restoreAllMocks();
});

afterEach(() => {
  reset();
  storage.clear();
});

describe("the real application transaction keeps isolated cache and floor coherent", () => {
  it("reapplies an approved cached target and refuses it after a newer floor without fallback", async () => {
    const isolatedStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: (key) => storage.delete(key) };
    const target = await isolatedDelivery(await release({
      day: 20,
      sections: { REWARDS_CATALOG: publishedCatalog.REWARDS_CATALOG, REWARDS_EVIDENCE: REWARDS_EVIDENCE_RECEIPT, VALUATIONS: publishedCatalog.VALUATIONS, VALUATIONS_METADATA: publishedCatalog.VALUATIONS_METADATA, CARD_ART: cardArt("#123456", "123456789abc") },
      decisionSections: { REWARDS_CATALOG: publishedCatalog.REWARDS_CATALOG, VALUATIONS: publishedCatalog.VALUATIONS },
    }));
    const options = isolatedOptions(isolatedStorage);
    await expect(applyIsolatedPilotDelivery(target, options)).resolves.toMatchObject({ accepted: true });
    __resetAppliedReleaseDigestForTests();
    expect(await rollbackIsolatedPilotDelivery(target, options)).toMatchObject({ accepted: true });
    const newer = await release({ day: 10, sections: { CARD_ART: cardArt("#ffffff", "abcdef012345") } });
    expect((await accept(newer, { storage: isolatedStorage })).accepted).toBe(true);
    __resetAppliedReleaseDigestForTests();
    const refused = await rollbackIsolatedPilotDelivery(target, options);
    expect(refused).toMatchObject({ accepted: false, admission: "REFUSED_BY_FLOOR" });
    expect(getActiveCardArtManifest()["Test Card"].accent).toBe("#ffffff");
  });

  it("rolls runtime and isolated cache back when storage silently drops the pre-floor cache write", async () => {
    const values = new Map([[A6_ISOLATED_PILOT_CACHE_KEY, "prior-cache"]]);
    const isolatedStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { if (key !== A6_ISOLATED_PILOT_CACHE_KEY) values.set(key, String(value)); },
      removeItem: (key) => values.delete(key),
    };
    const accepted = await release({ day: 20, sections: { CARD_ART: cardArt("#123456", "123456789abc") } });
    expect((await accept(accepted, { storage: isolatedStorage })).accepted).toBe(true);
    const floorBefore = isolatedStorage.getItem(ACCEPTED_RELEASE_FLOOR_KEY);
    const candidate = await release({ day: 10, sections: { CARD_ART: cardArt("#ffffff", "abcdef012345") } });
    const result = await accept(candidate, {
      storage: isolatedStorage,
      cache: true,
      cacheKey: A6_ISOLATED_PILOT_CACHE_KEY,
      cacheValue: "candidate-cache",
    });
    expect(result).toMatchObject({ accepted: false, failedStage: "CANDIDATE_CACHE" });
    expect(getActiveCardArtManifest()["Test Card"].accent).toBe("#123456");
    expect(isolatedStorage.getItem(A6_ISOLATED_PILOT_CACHE_KEY)).toBe("prior-cache");
    expect(isolatedStorage.getItem(ACCEPTED_RELEASE_FLOOR_KEY)).toBe(floorBefore);
  });
});

describe("a section that mutates and then fails is still rolled back", () => {
  it("restores the previously accepted payload when the injector throws after mutating", async () => {
    const accepted = await release({
      day: 20,
      sections: { CARD_ART: cardArt("#123456", "123456789abc"), BRAND_ASSET_REGISTRY: brandAssets("accepted.example.com") },
    });
    expect((await accept(accepted)).accepted).toBe(true);

    const candidate = await release({
      day: 10,
      sections: { CARD_ART: cardArt("#ffffff", "abcdef012345"), BRAND_ASSET_REGISTRY: brandAssets("candidate.example.com") },
    });
    const result = await accept(candidate, {
      sectionActions: mutateThenFail("BRAND_ASSET_REGISTRY", "throw"),
    });

    expect(result.accepted).toBe(false);
    // The section that threw had already changed the registry. A ledger written
    // only on success would have skipped it and left the candidate's domain.
    expect(getBrandAssetRegistry().domains.merchant.teststore).toBe("accepted.example.com");
    expect(getActiveCardArtManifest()["Test Card"].accent).toBe("#123456");
    expect(result.rollback.restored).toContain("BRAND_ASSET_REGISTRY");
  });

  it("returns to bundled when the first release mutates and then reports false", async () => {
    const candidate = await release({
      day: 20,
      sections: { CARD_ART: cardArt("#123456", "123456789abc"), BRAND_ASSET_REGISTRY: brandAssets("candidate.example.com") },
    });
    const result = await accept(candidate, {
      sectionActions: mutateThenFail("BRAND_ASSET_REGISTRY", "false"),
    });

    expect(result.accepted).toBe(false);
    expect(result.failedSection).toBe("BRAND_ASSET_REGISTRY");
    // Nothing was accepted before, so bundled is the valid state — not the half
    // of a candidate that happened to land.
    expect(getBrandAssetRegistry().domains.merchant.teststore).toBeUndefined();
    expect(getActiveCardArtManifest()["Test Card"]).toBeUndefined();
  });
});

describe("every failure after application begins takes the same path", () => {
  async function acceptedThen(candidateOverrides, options) {
    const accepted = await release({
      day: 20,
      sections: { CARD_ART: cardArt("#123456", "123456789abc") },
    });
    expect((await accept(accepted)).accepted).toBe(true);
    const candidate = await release({
      day: 10,
      sections: { CARD_ART: cardArt("#ffffff", "abcdef012345") },
      decisionSections: { PUBLIC_OFFERS },
      ...candidateOverrides,
    });
    return { candidate, result: await accept(candidate, options) };
  }

  it("rolls back applied sections when a monetary grant is refused", async () => {
    control.refuseGrantFor = "PUBLIC_OFFERS";
    const { result } = await acceptedThen();

    expect(result.accepted).toBe(false);
    expect(result.failedStage).toBe("DECISION_GRANT");
    expect(result.failedSection).toBe("PUBLIC_OFFERS");
    // Card art is not decision-sensitive, so revocation does not touch it. Only
    // the rollback can put the accepted release's art back.
    expect(getActiveCardArtManifest()["Test Card"].accent).toBe("#123456");
    expect(isDecisionSectionRuntimeAuthorized("PUBLIC_OFFERS")).toBe(false);
    expect(getActivePublicOffers().some((offer) => offer.id === PUBLIC_OFFERS[0].id)).toBe(false);
  });

  it("rolls back applied sections when revocation scheduling will not arm", async () => {
    control.refuseSchedule = true;
    const { result } = await acceptedThen();

    expect(result.accepted).toBe(false);
    expect(result.failedStage).toBe("REVOCATION_SCHEDULE");
    expect(getActiveCardArtManifest()["Test Card"].accent).toBe("#123456");
    expect(isDecisionSectionRuntimeAuthorized("PUBLIC_OFFERS")).toBe(false);
  });

  it("rolls back and stays unaccepted when the durable candidate write fails", async () => {
    const write = globalThis.localStorage.setItem;
    vi.spyOn(globalThis.localStorage, "setItem").mockImplementation((key, value) => {
      if (key === OTA_VERIFIED_CATALOG_ENVELOPE_KEY) throw new Error("quota exceeded");
      return write(key, value);
    });
    const { result } = await acceptedThen(undefined, { cache: true });

    expect(result.accepted).toBe(false);
    expect(result.failedStage).toBe("CANDIDATE_CACHE");
    expect(getActiveCardArtManifest()["Test Card"].accent).toBe("#123456");
    // The floor is the commit point and comes after the cache write, so it must
    // not have advanced to a release that was never cached.
    expect(JSON.parse(storage.get(ACCEPTED_RELEASE_FLOOR_KEY)).reviewedAt)
      .toBe(new Date(`${daysAgo(20)}T00:00:00.000Z`).getTime());
  });

  it("refuses before the floor when durable candidate cache readback fails", async () => {
    // A storage object that accepts writes and keeps none must fail at the
    // reversible candidate cache stage, before the accepted-release floor.
    const dropping = {
      getItem: (key) => globalThis.localStorage.getItem(key),
      setItem: () => {},
      removeItem: (key) => globalThis.localStorage.removeItem(key),
    };
    const candidate = await release({
      day: 10,
      sections: { CARD_ART: cardArt("#ffffff", "abcdef012345") },
      decisionSections: { IDLE_CASH_RATE_POLICY: idlePolicy(3.6) },
    });
    const result = await accept(candidate, { cache: true, storage: dropping });

    expect(result.accepted).toBe(false);
    expect(result.failedStage).toBe("CANDIDATE_CACHE");
    // A rejected candidate left in the durable cache is re-injected on the next
    // boot, which is how a refused release becomes an applied one.
    expect(storage.get(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBeUndefined();
    expect(getActiveCardArtManifest()["Test Card"]).toBeUndefined();
    expect(getIdleCashRatePolicy()).toBe(BUNDLED_IDLE_CASH_RATE_POLICY);
  });
});

describe("the ledger tracks the last accepted release, not the last attempt", () => {
  it("snapshots the accepted state again on a retry after a failure", async () => {
    const accepted = await release({
      day: 30,
      sections: { CARD_ART: cardArt("#123456", "123456789abc"), BRAND_ASSET_REGISTRY: brandAssets("accepted.example.com") },
    });
    expect((await accept(accepted)).accepted).toBe(true);

    for (const [day, accent, hash] of [[20, "#aaaaaa", "aaaaaaaaaaaa"], [10, "#bbbbbb", "bbbbbbbbbbbb"]]) {
      const candidate = await release({
        day,
        sections: { CARD_ART: cardArt(accent, hash), BRAND_ASSET_REGISTRY: brandAssets(`candidate-${day}.example.com`) },
      });
      expect((await accept(candidate, { sectionActions: mutateThenFail("BRAND_ASSET_REGISTRY", "throw") })).accepted)
        .toBe(false);
      // The second failure must restore the accepted release, not the first
      // candidate that was rolled back.
      expect(getActiveCardArtManifest()["Test Card"].accent).toBe("#123456");
      expect(getBrandAssetRegistry().domains.merchant.teststore).toBe("accepted.example.com");
    }
  });

  it("names every section it could not restore and stays unaccepted", async () => {
    const accepted = await release({
      day: 20,
      sections: { CARD_ART: cardArt("#123456", "123456789abc"), BRAND_ASSET_REGISTRY: brandAssets("accepted.example.com") },
    });
    expect((await accept(accepted)).accepted).toBe(true);

    // Both injectors fail on the way in and again on the way back, which is the
    // one outcome the client cannot recover from on its own. Card art reports
    // false rather than throwing so the run reaches the second section, and a
    // restore that reports false is a failed restore.
    const hostile = {
      CARD_ART: { inject: async () => false, reset: sectionAction("CARD_ART").reset },
      BRAND_ASSET_REGISTRY: { inject: async () => { throw new Error("cannot apply or restore"); }, reset: sectionAction("BRAND_ASSET_REGISTRY").reset },
    };
    const candidate = await release({
      day: 10,
      sections: { CARD_ART: cardArt("#ffffff", "abcdef012345"), BRAND_ASSET_REGISTRY: brandAssets("candidate.example.com") },
    });
    const result = await accept(candidate, { sectionActions: hostile });

    expect(result.accepted).toBe(false);
    expect(result.rollback.complete).toBe(false);
    expect(result.rollback.unrestored).toEqual(["BRAND_ASSET_REGISTRY", "CARD_ART"]);
  });
});

describe("every section the acceptance path can mutate has a rollback", () => {
  it("registers one, including the ones applied through composite handlers", () => {
    // REWARDS_EVIDENCE, VALUATIONS and VALUATIONS_METADATA have no injector of
    // their own: the rewards package applies all four in one atomic step, so
    // restoring REWARDS_CATALOG restores them.
    expect(rollbackCapableSectionKeys()).toEqual([
      "BRAND_ASSET_REGISTRY",
      "CANCELLATION_LINKS",
      "CARD_ART",
      "FINANCIAL_POLICY_CATALOG",
      "FINANCIAL_SAFETY_SUPPORT_RESOURCES",
      "IDLE_CASH_RATE_POLICY",
      "ISSUER_CARD_PICKER",
      "LOYALTY_PROGRAMS",
      "MERCHANT_DATABASE",
      "MERCHANT_IDENTITY_RULES",
      "NEGOTIATION_TEMPLATES",
      "PUBLIC_CARD_INCENTIVES",
      "PUBLIC_OFFERS",
      "PUBLIC_WELCOME_BONUSES",
      "REWARDS_CATALOG",
    ]);
  });

  it("applies the idle-cash rate policy through its registered action", async () => {
    // The section had no rollback action and was applied through the handler
    // table instead, so a later failure left it holding the refused release's
    // rates. Applying it now goes through the attempt, which refuses any
    // section it could not put back.
    const candidate = await release({
      day: 10,
      sections: { CARD_ART: cardArt("#123456", "123456789abc") },
      decisionSections: { IDLE_CASH_RATE_POLICY: idlePolicy(3.6) },
    });
    const result = await accept(candidate);

    expect(result.accepted).toBe(true);
    expect(getIdleCashRatePolicy().benchmarkRates[0].apy).toBe(3.6);
    expect(isIdleCashRatePolicyDecisionReady()).toBe(true);
  });

  it("refuses to apply a section it cannot roll back", async () => {
    const candidate = await release({
      day: 10,
      sections: { CARD_ART: cardArt("#123456", "123456789abc") },
    });
    // An action map that removes CARD_ART's entry stands in for a section added
    // to the acceptance path and never registered here.
    const result = await accept(candidate, { sectionActions: { CARD_ART: undefined } });

    expect(result.accepted).toBe(false);
    expect(result.failedStage).toBe("UNCAUGHT");
    expect(getActiveCardArtManifest()["Test Card"]).toBeUndefined();
  });
});

describe("the rewards package is one section to the rollback", () => {
  // The published rewards catalog and its evidence receipt, so the package
  // passes its own validation instead of being refused before it applies.
  const rewards = () => ({
    REWARDS_CATALOG: publishedCatalog.REWARDS_CATALOG,
    REWARDS_EVIDENCE: REWARDS_EVIDENCE_RECEIPT,
    VALUATIONS: publishedCatalog.VALUATIONS,
    VALUATIONS_METADATA: publishedCatalog.VALUATIONS_METADATA,
  });

  it("applies through its registered action", async () => {
    const candidate = await release({
      day: 5,
      sections: rewards(),
      decisionSections: {
        REWARDS_CATALOG: publishedCatalog.REWARDS_CATALOG,
        VALUATIONS: publishedCatalog.VALUATIONS,
      },
    });
    const result = await accept(candidate);

    expect(result.accepted).toBe(true);
    expect(isDecisionSectionRuntimeAuthorized("REWARDS_CATALOG")).toBe(true);
    expect(isDecisionSectionRuntimeAuthorized("VALUATIONS")).toBe(true);
  });

  it("is restored with everything else when a later section fails", async () => {
    // Rewards, its evidence, the valuations and their metadata are one atomic
    // application, so the rollback restores them as one entry rather than
    // leaving the refused release's monetary values live.
    const candidate = await release({
      day: 5,
      sections: { ...rewards(), CARD_ART: cardArt("#123456", "123456789abc"), BRAND_ASSET_REGISTRY: brandAssets("candidate.example.com") },
      decisionSections: {
        REWARDS_CATALOG: publishedCatalog.REWARDS_CATALOG,
        VALUATIONS: publishedCatalog.VALUATIONS,
      },
    });
    const result = await accept(candidate, { sectionActions: mutateThenFail("BRAND_ASSET_REGISTRY", "throw") });

    expect(result.accepted).toBe(false);
    expect(result.rollback.restored).toEqual(["BRAND_ASSET_REGISTRY", "CARD_ART", "REWARDS_CATALOG"]);
    expect(result.rollback.complete).toBe(true);
    expect(isDecisionSectionRuntimeAuthorized("REWARDS_CATALOG")).toBe(false);
  });
});

describe("a failed restoration never becomes the next restore point", () => {
  /**
   * Card art that applies once and cannot be put back.
   *
   * A fresh instance is passed per attempt, so the first inject is that
   * attempt's application and anything after it is the rollback restoring the
   * committed payload. The reset throws too, so the first-release case — where
   * restoring means returning to bundled — fails the same way.
   */
  function cardArtThatCannotRestore() {
    const real = sectionAction("CARD_ART");
    let calls = 0;
    return {
      CARD_ART: {
        inject: async (payload) => {
          calls += 1;
          if (calls > 1) throw new Error("restore injector faulted");
          return real.inject(payload);
        },
        reset: async () => { throw new Error("restore reset faulted"); },
      },
    };
  }

  /** Card art that cannot be applied or restored at all. */
  function cardArtStillBroken() {
    return {
      CARD_ART: {
        inject: async () => { throw new Error("still faulted"); },
        reset: async () => { throw new Error("still faulted"); },
      },
    };
  }

  /**
   * The later section that abandons the attempt. It faults before mutating and
   * only on the way in, so it restores cleanly and leaves card art as the one
   * section whose state is in question.
   */
  function brandRegistryThatFaultsOnce() {
    const real = sectionAction("BRAND_ASSET_REGISTRY");
    let calls = 0;
    return {
      BRAND_ASSET_REGISTRY: {
        inject: async (payload) => {
          calls += 1;
          if (calls === 1) throw new Error("faulted after prevalidation");
          return real.inject(payload);
        },
        reset: real.reset,
      },
    };
  }

  const cardArtRelease = (day, accent, hash, domain) => release({
    day,
    sections: { CARD_ART: cardArt(accent, hash), BRAND_ASSET_REGISTRY: brandAssets(domain) },
  });

  it("restores the accepted release after an earlier restoration failed", async () => {
    const accepted = await cardArtRelease(30, "#aaaaaa", "aaaaaaaaaaaa", "accepted.example.com");
    expect((await accept(accepted, { cache: true })).accepted).toBe(true);
    const acceptedBytes = storage.get(OTA_VERIFIED_CATALOG_ENVELOPE_KEY);
    const acceptedFloor = storage.get(ACCEPTED_RELEASE_FLOOR_KEY);

    const rejected = await cardArtRelease(20, "#bbbbbb", "bbbbbbbbbbbb", "candidate-b.example.com");
    const stranded = await accept(rejected, {
      cache: true,
      sectionActions: { ...cardArtThatCannotRestore(), ...brandRegistryThatFaultsOnce() },
    });
    expect(stranded.accepted).toBe(false);
    expect(stranded.rollback.complete).toBe(false);
    expect(stranded.rollback.unresolved).toEqual(["CARD_ART"]);
    // The restore could not run, so the rejected candidate's art is still live.
    // That is the honest state, and it must not be mistaken for an accepted one.
    expect(getActiveCardArtManifest()["Test Card"].accent).toBe("#bbbbbb");

    const next = await cardArtRelease(10, "#cccccc", "cccccccccccc", "candidate-c.example.com");
    const recovered = await accept(next, { cache: true, sectionActions: brandRegistryThatFaultsOnce() });

    expect(recovered.accepted).toBe(false);
    // The last committed release, not the candidate the previous attempt could
    // not undo. Writing the ledger during application made the rejected
    // candidate the baseline this rollback would have restored to.
    expect(getActiveCardArtManifest()["Test Card"].accent).toBe("#aaaaaa");
    expect(getBrandAssetRegistry().domains.merchant.teststore).toBe("accepted.example.com");
    expect(recovered.rollback.complete).toBe(true);
    expect(recovered.rollback.unresolved).toEqual([]);
    expect(storage.get(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBe(acceptedBytes);
    expect(storage.get(ACCEPTED_RELEASE_FLOOR_KEY)).toBe(acceptedFloor);
  });

  it("returns to bundled after a failed reset, not to the rejected candidate", async () => {
    const rejected = await cardArtRelease(20, "#bbbbbb", "bbbbbbbbbbbb", "candidate-b.example.com");
    const stranded = await accept(rejected, {
      cache: true,
      sectionActions: { ...cardArtThatCannotRestore(), ...brandRegistryThatFaultsOnce() },
    });
    expect(stranded.rollback.unresolved).toEqual(["CARD_ART"]);
    expect(getActiveCardArtManifest()["Test Card"].accent).toBe("#bbbbbb");

    const next = await cardArtRelease(10, "#cccccc", "cccccccccccc", "candidate-c.example.com");
    const recovered = await accept(next, { cache: true, sectionActions: brandRegistryThatFaultsOnce() });

    expect(recovered.accepted).toBe(false);
    // Nothing was ever committed, so bundled is the baseline — not the first
    // candidate that failed to come back out.
    expect(getActiveCardArtManifest()["Test Card"]).toBeUndefined();
    expect(getBrandAssetRegistry().domains.merchant.teststore).toBeUndefined();
    expect(recovered.rollback.complete).toBe(true);
    expect(storage.get(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBeUndefined();
    expect(storage.get(ACCEPTED_RELEASE_FLOOR_KEY)).toBeUndefined();
  });

  it("carries an unresolved section forward until something can put it back", async () => {
    const accepted = await cardArtRelease(30, "#aaaaaa", "aaaaaaaaaaaa", "accepted.example.com");
    expect((await accept(accepted)).accepted).toBe(true);
    const rejected = await cardArtRelease(20, "#bbbbbb", "bbbbbbbbbbbb", "candidate-b.example.com");
    await accept(rejected, {
      sectionActions: { ...cardArtThatCannotRestore(), ...brandRegistryThatFaultsOnce() },
    });

    // A candidate that carries no card art at all. The section is still in an
    // unknown state, so no rollback may report itself complete.
    const unrelated = await release({ day: 15, sections: { BRAND_ASSET_REGISTRY: brandAssets("candidate-d.example.com") } });
    const stillBroken = await accept(unrelated, {
      sectionActions: { ...cardArtStillBroken(), ...brandRegistryThatFaultsOnce() },
    });
    expect(stillBroken.rollback.complete).toBe(false);
    expect(stillBroken.rollback.unresolved).toEqual(["CARD_ART"]);

    // Once the injector works, a rollback that never applied card art still
    // puts the committed payload back.
    const healing = await release({ day: 12, sections: { BRAND_ASSET_REGISTRY: brandAssets("candidate-e.example.com") } });
    const healed = await accept(healing, { sectionActions: brandRegistryThatFaultsOnce() });
    expect(healed.rollback.complete).toBe(true);
    expect(healed.rollback.restored).toContain("CARD_ART");
    expect(getActiveCardArtManifest()["Test Card"].accent).toBe("#aaaaaa");
  });
});

describe("acceptance does not quietly absorb an unresolved section", () => {
  function cardArtThatCannotRestore() {
    const real = sectionAction("CARD_ART");
    let calls = 0;
    return {
      CARD_ART: {
        inject: async (payload) => {
          calls += 1;
          if (calls > 1) throw new Error("restore injector faulted");
          return real.inject(payload);
        },
        reset: async () => { throw new Error("restore reset faulted"); },
      },
    };
  }

  function cardArtStillBroken() {
    return {
      CARD_ART: {
        inject: async () => { throw new Error("still faulted"); },
        reset: async () => { throw new Error("still faulted"); },
      },
    };
  }

  function brandRegistryThatFaultsOnce() {
    const real = sectionAction("BRAND_ASSET_REGISTRY");
    let calls = 0;
    return {
      BRAND_ASSET_REGISTRY: {
        inject: async (payload) => {
          calls += 1;
          if (calls === 1) throw new Error("faulted after prevalidation");
          return real.inject(payload);
        },
        reset: real.reset,
      },
    };
  }

  /** Accept A, then strand card art in an unknown state. */
  async function strandCardArt() {
    const accepted = await release({
      day: 30,
      sections: { CARD_ART: cardArt("#aaaaaa", "aaaaaaaaaaaa"), BRAND_ASSET_REGISTRY: brandAssets("accepted.example.com") },
    });
    expect((await accept(accepted, { cache: true })).accepted).toBe(true);
    const stranding = await release({
      day: 20,
      sections: { CARD_ART: cardArt("#bbbbbb", "bbbbbbbbbbbb"), BRAND_ASSET_REGISTRY: brandAssets("candidate-b.example.com") },
    });
    const stranded = await accept(stranding, {
      cache: true,
      sectionActions: { ...cardArtThatCannotRestore(), ...brandRegistryThatFaultsOnce() },
    });
    expect(stranded.rollback.unresolved).toEqual(["CARD_ART"]);
    expect(getActiveCardArtManifest()["Test Card"].accent).toBe("#bbbbbb");
  }

  it("recovers a stranded section before the floor commits", async () => {
    await strandCardArt();
    // A perfectly good later release that carries no card art at all. Nothing in
    // it touches the stranded section, so only the recovery pass can put it back
    // — and it has to run before the commit, not after.
    const next = await release({ day: 10, sections: { BRAND_ASSET_REGISTRY: brandAssets("candidate-c.example.com") } });
    const result = await accept(next, { cache: true });

    expect(result.accepted).toBe(true);
    expect(result.unresolvedSections).toEqual([]);
    expect(getActiveCardArtManifest()["Test Card"].accent).toBe("#aaaaaa");
    expect(getBrandAssetRegistry().domains.merchant.teststore).toBe("candidate-c.example.com");
  });

  it("names what is still unknown instead of reporting a clean acceptance", async () => {
    await strandCardArt();
    const next = await release({ day: 10, sections: { BRAND_ASSET_REGISTRY: brandAssets("candidate-c.example.com") } });
    const result = await accept(next, { cache: true, sectionActions: cardArtStillBroken() });

    // Accepting is right — refusing every future release over one stranded
    // section would be worse — but the runtime is not completely applied.
    expect(result.accepted).toBe(true);
    expect(result.unresolvedSections).toEqual(["CARD_ART"]);
    expect(getActiveCardArtManifest()["Test Card"].accent).toBe("#bbbbbb");
  });

  it("keeps retrying while the same release is the newest one offered", async () => {
    await strandCardArt();
    const next = await release({ day: 10, sections: { BRAND_ASSET_REGISTRY: brandAssets("candidate-c.example.com") } });
    expect((await accept(next, { cache: true, sectionActions: cardArtStillBroken() })).unresolvedSections)
      .toEqual(["CARD_ART"]);

    // The same digest again. Without a recovery pass on the unchanged path, a
    // section would stay unknown for as long as this release is the newest one,
    // which could be indefinitely.
    const unchanged = await accept(next, { cache: true });

    expect(unchanged.unchanged).toBe(true);
    expect(unchanged.unresolvedSections).toEqual([]);
    expect(getActiveCardArtManifest()["Test Card"].accent).toBe("#aaaaaa");
  });

  it("never leaves a decision section unresolved, because revocation makes it known", async () => {
    // Revoking returns every decision-sensitive surface to bundled. That is a
    // known state, so the ledger must stop calling it unknown and stop claiming
    // a payload the runtime no longer holds.
    const { unresolvedSectionKeys } = await import("./ota/sectionRollback.js");
    const stranding = await release({
      day: 20,
      sections: { CARD_ART: cardArt("#bbbbbb", "bbbbbbbbbbbb"), BRAND_ASSET_REGISTRY: brandAssets("candidate-b.example.com") },
      decisionSections: { PUBLIC_OFFERS },
    });
    const offers = sectionAction("PUBLIC_OFFERS");
    let calls = 0;
    const result = await accept(stranding, {
      sectionActions: {
        PUBLIC_OFFERS: {
          inject: async (payload) => {
            calls += 1;
            if (calls > 1) throw new Error("restore injector faulted");
            return offers.inject(payload);
          },
          reset: async () => { throw new Error("restore reset faulted"); },
        },
        ...brandRegistryThatFaultsOnce(),
      },
    });

    expect(result.accepted).toBe(false);
    expect(unresolvedSectionKeys()).not.toContain("PUBLIC_OFFERS");
    expect(isDecisionSectionRuntimeAuthorized("PUBLIC_OFFERS")).toBe(false);
    expect(getActivePublicOffers().some((offer) => offer.id === PUBLIC_OFFERS[0].id)).toBe(false);
  });
});
