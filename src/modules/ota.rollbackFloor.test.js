import { webcrypto } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { signCatalogEnvelope } from "../../shared/catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../shared/catalogSigningKeys.js";
import { OTA_VERIFIED_CATALOG_ENVELOPE_KEY, __resetAppliedReleaseDigestForTests, injectCachedOTA } from "./ota.js";
import {
  ACCEPTED_RELEASE_FLOOR_KEY,
  __resetSessionFloorForTests,
} from "./ota/acceptedReleaseFloor.js";
import { getActiveCardArtManifest, resetCardArtToBundled } from "./cardArt/index.js";

// Rollback protection through the real acceptance path.
//
// The helper tests establish the ordering rules. They do not establish that a
// signed v3 -> v2 sequence is actually refused by the code a client runs, which
// is the only thing that matters: the floor is read, written and consulted
// across three modules and a storage boundary, and every one of those seams has
// already been wrong once.
//
// Test-only key material, generated per run. It exercises the real verifier and
// confers no issuer evidence, production authority or delivery proof.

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

// A hashed card-art path is immutable, so a release that changes the image
// changes the path too. Reusing one path with different bytes is itself a
// violation the card-art validator rejects, which is not what these tests are
// about.
function cardArt(accent, hash = "123456789abc") {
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

async function release({ reviewedAt, version, accent = "#123456", hash }) {
  return signCatalogEnvelope({
    schemaVersion: 2,
    version,
    generatedAt: `${reviewedAt}T00:00:00.000Z`,
    reviewedAt: `${reviewedAt}T00:00:00.000Z`,
    CARD_ART: cardArt(accent, hash),
  }, { privateKeyPkcs8, keyId: ACTIVE_CATALOG_SIGNING_KEY_ID, subtle: TEST_SUBTLE });
}

const options = () => ({ pinnedKeys, subtle: TEST_SUBTLE });

async function cacheAndInject(envelope) {
  localStorage.setItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY, JSON.stringify(envelope));
  return injectCachedOTA(options());
}

/** Everything a process restart forgets, and nothing a device forgets. */
function restart() {
  __resetSessionFloorForTests();
  // A process restart forgets which release is applied in memory, so a cached
  // envelope is applied again rather than short-circuited as unchanged.
  __resetAppliedReleaseDigestForTests();
  resetCardArtToBundled();
}

// Dates are derived from the clock rather than written down. The transport
// check refuses an envelope generated more than a few minutes in the future,
// which is a different refusal from the one under test, and a hard-coded date
// turns into that refusal the moment the calendar passes it.
const DAY = 24 * 60 * 60 * 1000;
function daysAgo(days) {
  const iso = new Date(Date.now() - days * DAY).toISOString().slice(0, 10);
  return { reviewedAt: iso, version: `${iso}.1` };
}
const V2 = daysAgo(30);
const V3 = daysAgo(20);
const V4 = daysAgo(10);

beforeEach(() => {
  storage.clear();
  restart();
});

afterEach(() => {
  restart();
  storage.clear();
});

describe("a signed rollback is refused by the real acceptance path", () => {
  it("accepts v3, then refuses v2 and keeps v3's data", async () => {
    expect(await cacheAndInject(await release(V3))).toBe(true);
    expect(getActiveCardArtManifest()["Test Card"]?.accent).toBe("#123456");

    const older = await release({ ...V2, accent: "#654321" });
    expect(await cacheAndInject(older)).toBe(false);
    // v2's payload never reached the manifest.
    expect(getActiveCardArtManifest()["Test Card"]?.accent).toBe("#123456");
  });

  it("still refuses v2 after a restart, from the durable floor alone", async () => {
    expect(await cacheAndInject(await release(V3))).toBe(true);
    restart();
    expect(storage.get(ACCEPTED_RELEASE_FLOOR_KEY)).toBeTruthy();

    expect(await cacheAndInject(await release({ ...V2, accent: "#654321" }))).toBe(false);
    expect(getActiveCardArtManifest()["Test Card"]).toBeUndefined();
  });

  it("refuses a rollback when the durable floor was corrupted", async () => {
    // Damaging one value used to disable the protection entirely.
    expect(await cacheAndInject(await release(V3))).toBe(true);
    restart();
    storage.set(ACCEPTED_RELEASE_FLOOR_KEY, "{ truncated");

    expect(await cacheAndInject(await release({ ...V2, accent: "#654321" }))).toBe(false);
  });

  it("refuses a different payload wearing the accepted release's labels", async () => {
    // Same date, same version, different signed content.
    expect(await cacheAndInject(await release(V3))).toBe(true);
    expect(await cacheAndInject(await release({ ...V3, accent: "#abcdef" }))).toBe(false);
    expect(getActiveCardArtManifest()["Test Card"]?.accent).toBe("#123456");
  });

  it("accepts the identical release again without disturbing anything", async () => {
    const envelope = await release(V3);
    expect(await cacheAndInject(envelope)).toBe(true);
    expect(await cacheAndInject(envelope)).toBe(true);
    expect(getActiveCardArtManifest()["Test Card"]?.accent).toBe("#123456");
  });

  it("accepts a genuinely newer release over the floor", async () => {
    expect(await cacheAndInject(await release(V3))).toBe(true);
    const newer = await release({ ...V4, accent: "#0f0f0f", hash: "abcdef012345" });
    expect(await cacheAndInject(newer)).toBe(true);
    expect(getActiveCardArtManifest()["Test Card"]?.accent).toBe("#0f0f0f");
  });
});

describe("a refused rollback keeps what the client already had", () => {
  it("leaves the cached envelope in place when only the floor refused it", async () => {
    // The envelope may be perfectly good and the floor merely unreadable.
    // Discarding it would turn "cannot tell" into permanent data loss.
    expect(await cacheAndInject(await release(V3))).toBe(true);
    restart();
    storage.set(ACCEPTED_RELEASE_FLOOR_KEY, "{ truncated");
    const candidate = await release(V3);

    expect(await cacheAndInject(candidate)).toBe(false);
    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBeTruthy();
  });

  it("still discards an envelope that failed verification", async () => {
    const tampered = await release(V3);
    tampered.CARD_ART["Test Card"].accent = "#999999";
    localStorage.setItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY, JSON.stringify(tampered));

    expect(await injectCachedOTA(options())).toBe(false);
    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBeNull();
  });
});

describe("the durable commit is part of acceptance", () => {
  it("refuses the release when the floor cannot be written", async () => {
    // Not "applied, and by the way the protection was never saved". A client
    // that cannot record what it accepted cannot order the next release.
    const original = globalThis.localStorage.setItem;
    globalThis.localStorage.setItem = (key, value) => {
      if (key === ACCEPTED_RELEASE_FLOOR_KEY) return;
      storage.set(key, String(value));
    };
    try {
      expect(await cacheAndInject(await release(V3))).toBe(false);
      expect(storage.has(ACCEPTED_RELEASE_FLOOR_KEY)).toBe(false);
    } finally {
      globalThis.localStorage.setItem = original;
    }
  });
});

describe("reordered acceptance cannot lower the floor", () => {
  it("refuses an older release that settles after a newer one", async () => {
    // Both envelopes are prepared while no floor exists, so both would have
    // been admissible at the moment they were fetched. The older one arrives
    // second and must lose, because admission is re-evaluated against the floor
    // as it stands when the envelope is actually applied.
    const newer = await release({ ...V4, accent: "#0f0f0f", hash: "abcdef012345" });
    const older = await release({ ...V2, accent: "#654321", hash: "0000feed0000" });

    expect(await cacheAndInject(newer)).toBe(true);
    expect(await cacheAndInject(older)).toBe(false);

    const floor = JSON.parse(storage.get(ACCEPTED_RELEASE_FLOOR_KEY));
    expect(floor.reviewedAt).toBe(Date.parse(`${V4.reviewedAt}T00:00:00.000Z`));
    expect(getActiveCardArtManifest()["Test Card"]?.accent).toBe("#0f0f0f");
  });

  it("does not let a late commit of an older release lower the floor", async () => {
    // The commit path is checked directly: even if an older acceptance somehow
    // reached it, the recorder refuses to move the floor backwards.
    expect(await cacheAndInject(await release({ ...V4, hash: "abcdef012345" }))).toBe(true);
    const before = storage.get(ACCEPTED_RELEASE_FLOOR_KEY);
    const { recordAcceptedRelease } = await import("./ota/acceptedReleaseFloor.js");
    const outcome = await recordAcceptedRelease(await release({ ...V2, hash: "0000feed0000" }), { subtle: TEST_SUBTLE });
    expect(outcome).toMatchObject({ recorded: false, reason: "WOULD_LOWER_THE_FLOOR" });
    expect(storage.get(ACCEPTED_RELEASE_FLOOR_KEY)).toBe(before);
  });
});
