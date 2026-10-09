import { webcrypto } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { signCatalogEnvelope } from "../../shared/catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../shared/catalogSigningKeys.js";
import {
  OTA_VERIFIED_CATALOG_ENVELOPE_KEY,
  __resetAppliedReleaseDigestForTests,
  injectCachedOTA,
} from "./ota.js";
import { __resetSessionFloorForTests } from "./ota/acceptedReleaseFloor.js";
import { __resetSectionLedgerForTests, sectionAction } from "./ota/sectionRollback.js";
import { getActiveCardArtManifest, resetCardArtToBundled } from "./cardArt/index.js";
import { getBrandAssetRegistry, resetBrandAssetRegistryForTests } from "./brandAssets/brandAssetRegistryCatalog.js";
import bundledBrandAssetRegistry from "../../catalog/sections/brand-asset-registry.json" with { type: "json" };

// The case prevalidation cannot cover.
//
// Every section with a checkable payload is validated before anything mutates,
// which removes the malformed-payload path. It does not make application
// transactional: an injector that throws — a runtime error, a storage fault,
// a shape nothing validated — still leaves the sections before it mutated, and
// the client then holds part of a release it went on to refuse.
//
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

beforeAll(async () => {
  const pair = await TEST_SUBTLE.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  privateKeyPkcs8 = Buffer.from(await TEST_SUBTLE.exportKey("pkcs8", pair.privateKey)).toString("base64url");
  pinnedKeys = {
    [ACTIVE_CATALOG_SIGNING_KEY_ID]: Buffer.from(await TEST_SUBTLE.exportKey("spki", pair.publicKey)).toString("base64url"),
  };
});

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
      sourcedAt: "2026-07-27",
    },
  };
}

// Two non-decision sections: CARD_ART applies first, BRAND_ASSET_REGISTRY
// second. Decision-sensitive sections are withheld without record-currentness
// authorization, so their injectors never run and cannot be the ones that throw.
//
// The registry enforces baseline minimums, so the fixture is the committed
// payload with one domain added rather than a toy object that would be refused
// by prevalidation before the injector was ever reached.
const BRAND_ASSETS = structuredClone(bundledBrandAssetRegistry);
BRAND_ASSETS.domains.merchant.teststore = "teststore.example.com";

function daysAgo(days) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

async function release({ day, sections }) {
  const date = daysAgo(day);
  return signCatalogEnvelope({
    schemaVersion: 2,
    version: `${date}.1`,
    generatedAt: `${date}T00:00:00.000Z`,
    reviewedAt: `${date}T00:00:00.000Z`,
    ...sections,
  }, { privateKeyPkcs8, keyId: ACTIVE_CATALOG_SIGNING_KEY_ID, subtle: TEST_SUBTLE });
}

const options = (overrides = {}) => ({ pinnedKeys, subtle: TEST_SUBTLE, ...overrides });

async function cacheAndInject(envelope, overrides) {
  localStorage.setItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY, JSON.stringify(envelope));
  return injectCachedOTA(options(overrides));
}

/** A section whose injector throws, standing in for an unexpected runtime fault. */
function throwingAction(payloadKey) {
  return {
    [payloadKey]: {
      inject: async () => { throw new Error("injector exploded"); },
      reset: sectionAction(payloadKey).reset,
    },
  };
}

function reset() {
  __resetSessionFloorForTests();
  __resetAppliedReleaseDigestForTests();
  __resetSectionLedgerForTests();
  resetCardArtToBundled();
  resetBrandAssetRegistryForTests();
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

describe("a throwing injector does not leave the release half applied", () => {
  it("restores the previously applied section when a later one throws", async () => {
    // CARD_ART applies first; NEGOTIATION_TEMPLATES then throws. Without the
    // rollback the client keeps the refused candidate's card art.
    const good = await release({ day: 20, sections: { CARD_ART: cardArt("#123456", "123456789abc"), BRAND_ASSET_REGISTRY: BRAND_ASSETS } });
    expect(await cacheAndInject(good)).toBe(true);
    expect(getActiveCardArtManifest()["Test Card"]?.accent).toBe("#123456");
    expect(getBrandAssetRegistry().domains.merchant.teststore).toBe("teststore.example.com");

    const next = await release({
      day: 10,
      sections: {
        CARD_ART: cardArt("#ffffff", "abcdef012345"),
        BRAND_ASSET_REGISTRY: BRAND_ASSETS,
      },
    });
    expect(await cacheAndInject(next, { sectionActions: throwingAction("BRAND_ASSET_REGISTRY") })).toBe(false);

    // The candidate's card art is gone and the accepted release's is back.
    expect(getActiveCardArtManifest()["Test Card"]?.accent).toBe("#123456");
  });

  it("returns to bundled when the failed candidate was the first release", async () => {
    // Nothing was applied before, so the valid state is the bundle — not the
    // half of a candidate that happened to land.
    const first = await release({
      day: 20,
      sections: { CARD_ART: cardArt("#123456", "123456789abc"), BRAND_ASSET_REGISTRY: BRAND_ASSETS },
    });
    expect(await cacheAndInject(first, { sectionActions: throwingAction("BRAND_ASSET_REGISTRY") })).toBe(false);

    expect(getActiveCardArtManifest()["Test Card"]).toBeUndefined();
    expect(getBrandAssetRegistry().domains.merchant.teststore).toBeUndefined();
  });

  it("reports which sections were restored and which were not", async () => {
    const good = await release({ day: 20, sections: { CARD_ART: cardArt("#123456", "123456789abc") } });
    expect(await cacheAndInject(good)).toBe(true);

    // A restore that itself fails must be surfaced, not swallowed.
    const hostile = {
      CARD_ART: {
        inject: async () => { throw new Error("cannot apply or restore"); },
        reset: sectionAction("CARD_ART").reset,
      },
      BRAND_ASSET_REGISTRY: { inject: async () => { throw new Error("boom"); }, reset: async () => {} },
    };
    const next = await release({
      day: 10,
      sections: { CARD_ART: cardArt("#ffffff", "abcdef012345"), BRAND_ASSET_REGISTRY: BRAND_ASSETS },
    });
    expect(await cacheAndInject(next, { sectionActions: hostile })).toBe(false);
  });

  it("withholds monetary authorization when the application failed", async () => {
    const { isDecisionSectionRuntimeAuthorized } = await import("../../shared/recordCurrentnessRuntime.js");
    const next = await release({
      day: 20,
      sections: { CARD_ART: cardArt("#123456", "123456789abc"), BRAND_ASSET_REGISTRY: BRAND_ASSETS },
    });
    expect(await cacheAndInject(next, { sectionActions: throwingAction("BRAND_ASSET_REGISTRY") })).toBe(false);
    for (const key of ["REWARDS_CATALOG", "VALUATIONS", "MERCHANT_DATABASE"]) {
      expect(isDecisionSectionRuntimeAuthorized(key)).toBe(false);
    }
  });

  it("leaves a successful application untouched by the rollback path", async () => {
    const good = await release({ day: 20, sections: { CARD_ART: cardArt("#123456", "123456789abc"), BRAND_ASSET_REGISTRY: BRAND_ASSETS } });
    expect(await cacheAndInject(good)).toBe(true);
    expect(getActiveCardArtManifest()["Test Card"]?.accent).toBe("#123456");
    expect(getBrandAssetRegistry().domains.merchant.teststore).toBe("teststore.example.com");
  });
});
