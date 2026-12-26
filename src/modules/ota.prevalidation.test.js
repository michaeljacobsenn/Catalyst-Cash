import { webcrypto } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { signCatalogEnvelope } from "../../shared/catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../shared/catalogSigningKeys.js";
import {
  OTA_VERIFIED_CATALOG_ENVELOPE_KEY,
  __resetAppliedReleaseDigestForTests,
  injectCachedOTA,
} from "./ota.js";
import { __resetSessionFloorForTests } from "./ota/acceptedReleaseFloor.js";
import { getActiveCardArtManifest, resetCardArtToBundled } from "./cardArt/index.js";
import { getActiveNegotiableMerchants, resetNegotiationTemplatesToBundled } from "./negotiation.js";

// Prevalidation and safe partial application, through the real cache path.
//
// The injectors validate and mutate in one step. A candidate whose seventh
// section was malformed used to leave the first six applied, decision grants
// revoked, and the client's previous state destroyed — a worse position than
// refusing the release outright. Every section is now checked before any of
// them is applied.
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

const CARD_ART = {
  "Test Card": {
    slug: "test-card",
    path: "/img/card-art/test-card.123456789abc.webp",
    retinaPath: "/img/card-art/test-card.123456789abc@2x.webp",
    bundled: false,
    aspect: 1.586,
    orientation: "landscape",
    accent: "#123456",
    source: "https://example.com/test-card",
    sourcedAt: "2026-07-27",
  },
};

function daysAgo(days) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

async function release({ day = 20, sections = { CARD_ART } } = {}) {
  const date = daysAgo(day);
  return signCatalogEnvelope({
    schemaVersion: 2,
    version: `${date}.1`,
    generatedAt: `${date}T00:00:00.000Z`,
    reviewedAt: `${date}T00:00:00.000Z`,
    ...sections,
  }, { privateKeyPkcs8, keyId: ACTIVE_CATALOG_SIGNING_KEY_ID, subtle: TEST_SUBTLE });
}

const options = () => ({ pinnedKeys, subtle: TEST_SUBTLE });

async function cacheAndInject(envelope) {
  localStorage.setItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY, JSON.stringify(envelope));
  return injectCachedOTA(options());
}

function reset() {
  __resetSessionFloorForTests();
  __resetAppliedReleaseDigestForTests();
  resetCardArtToBundled();
  resetNegotiationTemplatesToBundled();
}

beforeEach(() => {
  storage.clear();
  reset();
});

afterEach(() => {
  reset();
  storage.clear();
});

describe("nothing mutates until every section has been checked", () => {
  it("leaves a good release in place when a later candidate has one bad section", async () => {
    // The whole point: the bad section is NEGOTIATION_TEMPLATES, which the loop
    // reaches after CARD_ART. Before prevalidation, CARD_ART was applied and
    // then the release was refused, leaving the client holding half of a
    // rejected candidate.
    expect(await cacheAndInject(await release({ day: 20 }))).toBe(true);
    expect(getActiveCardArtManifest()["Test Card"]?.accent).toBe("#123456");

    const bad = await release({
      day: 10,
      sections: {
        CARD_ART: { "Test Card": { ...CARD_ART["Test Card"], accent: "#ffffff", path: "/img/card-art/test-card.aaaaaaaaaaaa.webp", retinaPath: "/img/card-art/test-card.aaaaaaaaaaaa@2x.webp" } },
        NEGOTIATION_TEMPLATES: [{ merchant: "" }],
      },
    });
    expect(await cacheAndInject(bad)).toBe(false);

    // The previously accepted card art is untouched.
    expect(getActiveCardArtManifest()["Test Card"]?.accent).toBe("#123456");
  });

  it("refuses an oversized candidate without reading it into live state", async () => {
    expect(await cacheAndInject(await release({ day: 20 }))).toBe(true);
    const bulky = await release({
      day: 10,
      sections: {
        CARD_ART,
        NEGOTIATION_TEMPLATES: Array.from({ length: 40_000 }, (_, index) => ({
          merchant: `merchant-${index}`,
          script: "x".repeat(400),
        })),
      },
    });
    expect(await cacheAndInject(bulky)).toBe(false);
    expect(getActiveCardArtManifest()["Test Card"]?.accent).toBe("#123456");
  });

  it("keeps bundled state when the very first release is malformed", async () => {
    // No prior release to preserve; the client must simply stay on its bundle.
    const bad = await release({ sections: { CARD_ART, NEGOTIATION_TEMPLATES: [{ merchant: "" }] } });
    expect(await cacheAndInject(bad)).toBe(false);
    expect(getActiveCardArtManifest()["Test Card"]).toBeUndefined();
    expect(getActiveNegotiableMerchants().every(({ merchant }) => merchant)).toBe(true);
  });
});

describe("an unchanged release is not applied twice", () => {
  it("reports the second identical poll as accepted without re-running injectors", async () => {
    const envelope = await release({ day: 20 });
    expect(await cacheAndInject(envelope)).toBe(true);
    resetCardArtToBundled();

    // Same content digest, so the injectors are skipped entirely: re-running
    // them to arrive at values already in place is pure risk.
    expect(await cacheAndInject(envelope)).toBe(true);
    expect(getActiveCardArtManifest()["Test Card"]).toBeUndefined();
  });

  it("applies it again after a restart, when nothing is in memory", async () => {
    const envelope = await release({ day: 20 });
    expect(await cacheAndInject(envelope)).toBe(true);
    reset();
    expect(await cacheAndInject(envelope)).toBe(true);
    expect(getActiveCardArtManifest()["Test Card"]?.accent).toBe("#123456");
  });
});

describe("sections this build cannot apply", () => {
  it("accepts the release and does not activate the unknown section", async () => {
    // A newer backend must not silently switch on a field this client cannot
    // handle, and an old client must not refuse a good release for carrying one.
    const envelope = await release({
      day: 20,
      sections: { CARD_ART, SOME_FUTURE_SECTION: { enabled: true } },
    });
    expect(await cacheAndInject(envelope)).toBe(true);
    expect(getActiveCardArtManifest()["Test Card"]?.accent).toBe("#123456");
  });
});
