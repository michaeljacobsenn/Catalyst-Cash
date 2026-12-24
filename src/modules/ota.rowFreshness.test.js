import { webcrypto } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { signCatalogEnvelope } from "../../shared/catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../shared/catalogSigningKeys.js";
import siteCatalog from "../../site/data/catalog.json" with { type: "json" };
import {
  OTA_VERIFIED_CATALOG_ENVELOPE_KEY,
  __resetAppliedReleaseDigestForTests,
  injectCachedOTA,
} from "./ota.js";
import { __resetSessionFloorForTests } from "./ota/acceptedReleaseFloor.js";
import { revokeDecisionSensitiveCatalogState } from "./ota/decisionStateRevocation.js";
import { __resetSectionLedgerForTests } from "./ota/sectionRollback.js";
import { getCardAnnualFeeEvidence, getHomeRewardRuleEvidence, getRewardsCatalogMetadata, resetRewardsCatalogToBundled } from "./rewardsCatalog.js";
import { getCancelUrl, getCancelUrlCheckedAt } from "./tabs/renewals/helpers";

// The daily catalog as the app sees it: a really signed envelope whose rows were checked at different
// times. Key material is generated here and discarded.
const subtle = webcrypto.subtle;
const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse("2026-12-24T12:00:00.000Z");
const FRESH_CARD = "Alliant Cashback Visa Signature Credit Card";
const [FEE_CARD, FEE_ROW] = Object.entries(siteCatalog.REWARDS_CATALOG)
  .find(([, row]) => row.annualFee > 0 && row.source?.startsWith("https://"));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear(),
};

let privateKeyPkcs8;
let pinnedKeys;
beforeAll(async () => {
  const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  privateKeyPkcs8 = Buffer.from(await subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
  pinnedKeys = {
    [ACTIVE_CATALOG_SIGNING_KEY_ID]: Buffer.from(await subtle.exportKey("spki", pair.publicKey)).toString("base64url"),
  };
});

async function reset() {
  storage.clear();
  __resetSessionFloorForTests();
  __resetAppliedReleaseDigestForTests();
  __resetSectionLedgerForTests();
  await revokeDecisionSensitiveCatalogState();
  resetRewardsCatalogToBundled();
}
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  await reset();
});
afterEach(async () => {
  await reset();
  vi.useRealTimers();
});

const daysBefore = (days) => new Date(START - days * DAY).toISOString();

function dailyRelease(rows, extra = {}) {
  return signCatalogEnvelope({
    schemaVersion: 2,
    version: "daily-2026-12-24.1",
    catalogVersion: "daily-2026-12-24.1",
    generatedAt: new Date(START).toISOString(),
    reviewedAt: new Date(START).toISOString(),
    REWARDS_CATALOG: siteCatalog.REWARDS_CATALOG,
    CANCELLATION_LINKS: siteCatalog.CANCELLATION_LINKS,
    ROW_FRESHNESS: { schemaVersion: 1, type: "catalog-row-freshness", rows },
    ...extra,
  }, { privateKeyPkcs8, keyId: ACTIVE_CATALOG_SIGNING_KEY_ID, subtle });
}
// The real start-up path: verify the signature, validate the content, then apply.
function apply(envelope) {
  localStorage.setItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY, JSON.stringify(envelope));
  return injectCachedOTA({ pinnedKeys, subtle });
}

describe("daily catalog row windows", () => {
  it("uses rows inside their window and hides each one as its own window ends", async () => {
    const envelope = await dailyRelease({
      REWARDS_CATALOG: { [FRESH_CARD]: daysBefore(0) },
      CANCELLATION_LINKS: { netflix: daysBefore(0), hulu: daysBefore(29), classpass: daysBefore(31) },
    });
    expect(await apply(envelope)).toBe(true);

    expect(getCancelUrl("Netflix")).toBe(siteCatalog.CANCELLATION_LINKS.netflix);
    expect(getCancelUrl("Hulu")).toBe(siteCatalog.CANCELLATION_LINKS.hulu);
    expect(getCancelUrl("ClassPass")).toBeNull();
    expect(getCancelUrlCheckedAt("Hulu")).toBe("2026-11-25");
    expect(getCancelUrlCheckedAt("ClassPass")).toBeNull();
    expect(getHomeRewardRuleEvidence(FRESH_CARD, new Date())).toMatchObject({
      eligible: true,
      ruleReviewedAt: "2026-12-24",
      ruleSourceUrl: siteCatalog.REWARDS_CATALOG[FRESH_CARD].source,
    });

    vi.setSystemTime(START + 2 * DAY);
    expect(getCancelUrl("Netflix")).toBe(siteCatalog.CANCELLATION_LINKS.netflix);
    expect(getCancelUrl("Hulu")).toBeNull();

    vi.setSystemTime(START + 31 * DAY);
    expect(getCancelUrl("Netflix")).toBeNull();
    expect(getHomeRewardRuleEvidence(FRESH_CARD, new Date()).eligible).toBe(false);
  });

  it("never treats a row without a recorded check as confirmed", async () => {
    const unchecked = Object.keys(siteCatalog.REWARDS_CATALOG).find((key) => key !== FRESH_CARD);
    expect(await apply(await dailyRelease({ REWARDS_CATALOG: { [FRESH_CARD]: daysBefore(0) } }))).toBe(true);
    expect(getHomeRewardRuleEvidence(unchecked, new Date()).eligible).toBe(false);
    expect(getCardAnnualFeeEvidence(unchecked, new Date()).eligible).toBe(false);
    expect(getCancelUrl("Netflix")).toBeNull();
  });

  it("confirms an annual fee only while its row is inside the window", async () => {
    expect(await apply(await dailyRelease({ REWARDS_CATALOG: { [FEE_CARD]: daysBefore(29) } }))).toBe(true);
    expect(getCardAnnualFeeEvidence(FEE_CARD, new Date()))
      .toMatchObject({ eligible: true, annualFee: FEE_ROW.annualFee, sourceUrl: FEE_ROW.source });
    vi.setSystemTime(START + 2 * DAY);
    expect(getCardAnnualFeeEvidence(FEE_CARD, new Date()).eligible).toBe(false);
  });

  it("holds back a card that inherits facts from a parent row nobody checked", async () => {
    const REWARDS_CATALOG = {
      ...siteCatalog.REWARDS_CATALOG,
      "Test Variant Card": { variantOf: FRESH_CARD, source: siteCatalog.REWARDS_CATALOG[FRESH_CARD].source },
    };
    const variantOnly = { REWARDS_CATALOG: { "Test Variant Card": daysBefore(0) } };
    expect(await apply(await dailyRelease(variantOnly, { REWARDS_CATALOG }))).toBe(true);
    expect(getHomeRewardRuleEvidence("Test Variant Card", new Date()).eligible).toBe(false);

    await reset();
    const both = { REWARDS_CATALOG: { "Test Variant Card": daysBefore(0), [FRESH_CARD]: daysBefore(3) } };
    expect(await apply(await dailyRelease(both, { REWARDS_CATALOG }))).toBe(true);
    expect(getHomeRewardRuleEvidence("Test Variant Card", new Date()))
      .toMatchObject({ eligible: true, ruleReviewedAt: "2026-12-21" });
  });

  it("calls a wallet current only when every card in it was checked", async () => {
    const wallet = [{ name: FRESH_CARD }, { name: FEE_CARD }];
    const now = () => getRewardsCatalogMetadata(new Date(), { cards: wallet });
    expect(now().evidenceAuthoritative).toBe(false);
    expect(await apply(await dailyRelease({ REWARDS_CATALOG: { [FRESH_CARD]: daysBefore(0) } }))).toBe(true);
    expect(now()).toMatchObject({ evidenceAuthoritative: false, isStale: true, reviewedAt: null });
    expect(getRewardsCatalogMetadata(new Date(), { cards: [{ name: FRESH_CARD }] }))
      .toMatchObject({ evidenceAuthoritative: true, isStale: false, status: "current", reviewedAt: "2026-12-24" });
  });

  it.each([
    ["a check for a row that is not in the catalog", { CANCELLATION_LINKS: { "not a merchant": daysBefore(0) } }],
    ["a check dated in the future", { CANCELLATION_LINKS: { netflix: daysBefore(-1) } }],
    ["a section it does not maintain", { NEGOTIATION_TEMPLATES: {} }],
  ])("refuses a catalog with %s", async (_label, rows) => {
    const envelope = await dailyRelease({ REWARDS_CATALOG: { [FRESH_CARD]: daysBefore(0) }, ...rows });
    expect(await apply(envelope)).toBe(false);
    expect(getCancelUrl("Netflix")).toBeNull();
  });

  it("refuses reward facts that carry neither row checks nor an evidence receipt", async () => {
    const envelope = await dailyRelease({ CANCELLATION_LINKS: { netflix: daysBefore(0) } });
    expect(await apply(envelope)).toBe(false);
  });

  it("refuses a catalog whose row checks were altered after signing", async () => {
    const envelope = structuredClone(await dailyRelease({
      REWARDS_CATALOG: { [FRESH_CARD]: daysBefore(0) },
      CANCELLATION_LINKS: { classpass: daysBefore(40) },
    }));
    envelope.ROW_FRESHNESS.rows.CANCELLATION_LINKS.classpass = daysBefore(0);
    expect(await apply(envelope)).toBe(false);
    expect(getCancelUrl("ClassPass")).toBeNull();
  });
});
