import { webcrypto } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { signCatalogEnvelope } from "../../shared/catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../shared/catalogSigningKeys.js";
import { isDecisionSectionRuntimeAuthorized, setDecisionRowWindows } from "../../shared/recordCurrentnessRuntime.js";
import { buildDailyCatalogStart } from "../../scripts/build-daily-catalog-start.mjs";
import { OTA_VERIFIED_CATALOG_ENVELOPE_KEY, __resetAppliedReleaseDigestForTests, injectCachedOTA, syncOTAData } from "./ota.js";
import { __resetSessionFloorForTests } from "./ota/acceptedReleaseFloor.js";
import { revokeDecisionSensitiveCatalogState } from "./ota/decisionStateRevocation.js";
import { __resetSectionLedgerForTests } from "./ota/sectionRollback.js";
import { getHomeRewardRuleEvidence, resetRewardsCatalogToBundled } from "./rewardsCatalog.js";
import { isPublicWelcomeBonusFresh } from "./publicWelcomeBonusCatalog.js";
import { getCancelUrl } from "./tabs/renewals/helpers";

// The app in customers' hands (2.1.6, build 81) replaced by this one, on a phone with data on it.
// Key material is generated here and discarded.
const subtle = webcrypto.subtle;
const DAY = 86_400_000;
const START = Date.parse("2026-12-28T12:00:00.000Z");
const FRESH_CARD = "Alliant Cashback Visa Signature Credit Card";
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear(),
  key: (index) => [...storage.keys()][index] ?? null,
  get length() { return storage.size; },
};
const personal = {
  "renewals": JSON.stringify([{ id: "r1", name: "Netflix", amount: 15.49 }]),
  "card-portfolio": JSON.stringify([{ id: "c1", name: "Chase Sapphire Preferred", bonusProgress: 1200 }]),
  "financial-config": "{\"checkingBuffer\":500}",
  "ui-theme": "dark",
};

let privateKeyPkcs8;
let pinnedKeys;
let start;
beforeAll(async () => {
  const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  privateKeyPkcs8 = Buffer.from(await subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
  pinnedKeys = { [ACTIVE_CATALOG_SIGNING_KEY_ID]: Buffer.from(await subtle.exportKey("spki", pair.publicKey)).toString("base64url") };
  start = (await buildDailyCatalogStart()).content;
});

/** Everything build 81 keeps on the phone after a sync, under the names it used (commit f1e3c01a). */
function leaveBuild81Caches() {
  const save = (key, value) => localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
  save("ota_catalog", { ...start.REWARDS_CATALOG, [FRESH_CARD]: { ...start.REWARDS_CATALOG[FRESH_CARD], "catch-all": 9 } });
  save("ota_valuations", start.VALUATIONS);
  save("ota_cancellation_links", { ...start.CANCELLATION_LINKS, netflix: "https://www.netflix.com/old-address" });
  save("ota_public_welcome_bonuses", start.PUBLIC_WELCOME_BONUSES.map((row) => ({ ...row, rewardAmount: 1 })));
  save("ota_negotiation_templates", start.NEGOTIATION_TEMPLATES);
  save("ota_loyalty_programs", start.LOYALTY_PROGRAMS);
  save("ota_catalog_version", "2026-07-30");
  save("ota_catalog_reviewed_at", "2099-01-01T00:00:00.000Z");
  save("ota_catalog_synced_at", "2026-12-20T00:00:00.000Z");
  for (const [key, value] of Object.entries(personal)) save(key, value);
}

/** A new process: memory is gone, storage stays. */
async function restart() {
  __resetSessionFloorForTests();
  __resetAppliedReleaseDigestForTests();
  __resetSectionLedgerForTests();
  await revokeDecisionSensitiveCatalogState();
  setDecisionRowWindows(null);
  resetRewardsCatalogToBundled();
  return injectCachedOTA({ pinnedKeys, subtle });
}

function sign(content, at = START, version = "daily-2026-12-28.1") {
  const stamp = new Date(at).toISOString();
  return signCatalogEnvelope({ schemaVersion: 2, version, catalogVersion: version, generatedAt: stamp, reviewedAt: stamp, ...content },
    { privateKeyPkcs8, keyId: ACTIVE_CATALOG_SIGNING_KEY_ID, subtle });
}

function checked(at = START) {
  const stamp = new Date(at).toISOString();
  const bonus = start.PUBLIC_WELCOME_BONUSES.find((row) => !row.endsAt && !row.endsAtInstant && !row.startsAt);
  return { bonus, content: { ...start, ROW_FRESHNESS: { ...start.ROW_FRESHNESS, rows: { ...start.ROW_FRESHNESS.rows,
    REWARDS_CATALOG: { [FRESH_CARD]: stamp }, CANCELLATION_LINKS: { netflix: stamp }, PUBLIC_WELCOME_BONUSES: { [bonus.id]: stamp } } } } };
}

/** The network as the app reaches it: null means no connection. */
async function sync(envelope) {
  vi.stubGlobal("fetch", vi.fn(async (url) => {
    if (!envelope) throw new TypeError("offline");
    const body = JSON.stringify(/catalog/i.test(String(url)) ? envelope : {});
    return new Response(body, { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  await syncOTAData({ pinnedKeys, subtle });
}
const personalNow = () => Object.fromEntries(Object.keys(personal).map((key) => [key, storage.get(key)]));

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  storage.clear();
  leaveBuild81Caches();
});
afterEach(async () => {
  await revokeDecisionSensitiveCatalogState();
  setDecisionRowWindows(null);
  resetRewardsCatalogToBundled();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("upgrading from build 81", () => {
  it("starts offline without using what the old build cached, and leaves personal data alone", async () => {
    expect(await restart()).toBe(false);
    await sync(null);
    expect(getCancelUrl("Netflix")).not.toBe("https://www.netflix.com/old-address");
    expect(getHomeRewardRuleEvidence(FRESH_CARD, new Date())).not.toMatchObject({ eligible: true });
    // None of the old unsigned catalog may come back on a later start.
    expect([...storage.keys()].filter((key) => ["ota_catalog", "ota_valuations", "ota_cancellation_links", "ota_public_welcome_bonuses", "ota_loyalty_programs"].includes(key))).toEqual([]);
    expect(personalNow()).toEqual(personal);
  });

  it("applies the daily catalog after the upgrade and keeps it through an offline restart", async () => {
    await restart();
    const { bonus, content } = checked();
    await sync(await sign(content));
    const works = () => {
      expect(getCancelUrl("Netflix")).toBe(start.CANCELLATION_LINKS.netflix);
      expect(getHomeRewardRuleEvidence(FRESH_CARD, new Date())).toMatchObject({ eligible: true });
      expect(isPublicWelcomeBonusFresh(bonus, new Date())).toBe(true);
    };
    works();
    expect(await restart()).toBe(true);
    await sync(null);
    works();
    expect(personalNow()).toEqual(personal);
    // Eight days without a connection: the offer goes, the 30-day rows stay.
    vi.setSystemTime(START + 8 * DAY);
    expect(await restart()).toBe(true);
    expect(isPublicWelcomeBonusFresh(bonus, new Date())).toBe(false);
    expect(getCancelUrl("Netflix")).toBe(start.CANCELLATION_LINKS.netflix);
    vi.setSystemTime(START + 31 * DAY);
    await restart();
    expect(getHomeRewardRuleEvidence(FRESH_CARD, new Date())).not.toMatchObject({ eligible: true });
  });

  it("moves from the starting catalog, which shows nothing as checked, to the first daily one", async () => {
    await restart();
    await sync(await sign(start));
    expect(storage.has(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBe(true);
    expect(getHomeRewardRuleEvidence(FRESH_CARD, new Date())).not.toMatchObject({ eligible: true });
    vi.setSystemTime(START + DAY);
    await sync(await sign(checked(START + DAY).content, START + DAY, "daily-2026-12-29.1"));
    expect(getHomeRewardRuleEvidence(FRESH_CARD, new Date())).toMatchObject({ eligible: true });
  });

  it.each([
    ["is altered after signing", (envelope) => ({ ...envelope, CANCELLATION_LINKS: { ...envelope.CANCELLATION_LINKS, netflix: "https://evil.example/cancel" } })],
    ["has an unreadable check list", null, { ROW_FRESHNESS: { schemaVersion: 1, type: "catalog-row-freshness", rows: { CANCELLATION_LINKS: { netflix: "yesterday" } } } }],
    ["has a malformed section", null, { REWARDS_CATALOG: { [FRESH_CARD]: { "catch-all": "lots" } } }],
  ])("keeps the last good catalog when a new one %s", async (_name, damage, extra) => {
    await restart();
    const { content } = checked();
    await sync(await sign(content));
    vi.setSystemTime(START + DAY);
    const next = await sign({ ...checked(START + DAY).content, ...extra }, START + DAY, "daily-2026-12-29.1");
    await sync(damage ? damage(next) : next);
    expect(getCancelUrl("Netflix")).toBe(start.CANCELLATION_LINKS.netflix);
    expect(isDecisionSectionRuntimeAuthorized("REWARDS_CATALOG")).toBe(true);
    expect(await restart()).toBe(true);
    expect(getCancelUrl("Netflix")).toBe(start.CANCELLATION_LINKS.netflix);
    expect(personalNow()).toEqual(personal);
  });

  it("ignores a signed section this build has never heard of", async () => {
    await restart();
    await sync(await sign({ ...checked().content, NEXT_YEARS_IDEA: { a: 1 } }));
    expect(getHomeRewardRuleEvidence(FRESH_CARD, new Date())).toMatchObject({ eligible: true });
    expect(await restart()).toBe(true);
  });
});
