import { webcrypto } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { automatedCatalogSections } from "../../shared/catalogRowFreshness.js";
import { signCatalogEnvelope } from "../../shared/catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../shared/catalogSigningKeys.js";
import { isDecisionSectionRuntimeAuthorized, setDecisionRowWindows } from "../../shared/recordCurrentnessRuntime.js";
import { buildCardEarnProfile } from "./cardEarnProfile";
import { buildDailyCatalogStart } from "../../scripts/build-daily-catalog-start.mjs";
import siteCatalog from "../../site/data/catalog.json" with { type: "json" };
import {
  OTA_VERIFIED_CATALOG_ENVELOPE_KEY,
  __resetAppliedReleaseDigestForTests,
  injectCachedOTA,
} from "./ota.js";
import { __resetSessionFloorForTests } from "./ota/acceptedReleaseFloor.js";
import { revokeDecisionSensitiveCatalogState } from "./ota/decisionStateRevocation.js";
import { __resetSectionLedgerForTests } from "./ota/sectionRollback.js";
import { getCardAnnualFeeEvidence, getCardMultiplier, getHomeRewardRuleEvidence, getRewardsCatalogMetadata, getVerifiedCardMultiplier, resetRewardsCatalogToBundled } from "./rewardsCatalog.js";
import { getBundledPublicCardIncentivesPayloadEnvelope, getPublicCardIncentivesFromOtaEnvelope, isPublicCardIncentiveReviewCurrent } from "./publicCardIncentiveCatalog.js";
import { isPublicWelcomeBonusFresh } from "./publicWelcomeBonusCatalog.js";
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
  setDecisionRowWindows(null);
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

  it.each([
    ["shortens a window", { CANCELLATION_LINKS: 14 }, true, false],
    ["cannot lengthen one past the app's maximum", { CANCELLATION_LINKS: 365 }, true, true],
    ["switches a section off", { CANCELLATION_LINKS: 0 }, false, false],
    ["switches a section off when its window is unreadable", { CANCELLATION_LINKS: "30" }, false, false],
  ])("the signed catalog %s", async (_name, windows, showsRecent, showsOlder) => {
    const rows = { REWARDS_CATALOG: { [FRESH_CARD]: daysBefore(0) },
      CANCELLATION_LINKS: { netflix: daysBefore(1), hulu: daysBefore(29), classpass: daysBefore(31) } };
    expect(await apply(await dailyRelease(rows, {
      ROW_FRESHNESS: { schemaVersion: 1, type: "catalog-row-freshness", rows, windows },
    }))).toBe(true);
    expect(getCancelUrl("Netflix") !== null).toBe(showsRecent);
    expect(getCancelUrl("Hulu") !== null).toBe(showsOlder);
    expect(getCancelUrl("ClassPass")).toBeNull();
    // Other sections are unaffected.
    expect(getHomeRewardRuleEvidence(FRESH_CARD, new Date())).toMatchObject({ eligible: true });
  });

  it("applies the signed window to welcome bonuses", async () => {
    const bonus = siteCatalog.PUBLIC_WELCOME_BONUSES.find((row) => !row.endsAt && !row.endsAtInstant && !row.startsAt);
    const release = (days) => {
      const rows = { REWARDS_CATALOG: { [FRESH_CARD]: daysBefore(0) }, PUBLIC_WELCOME_BONUSES: { [bonus.id]: daysBefore(5) } };
      return dailyRelease(rows, {
        PUBLIC_WELCOME_BONUSES: [{ ...bonus, verifiedAt: daysBefore(5).slice(0, 10) }],
        ROW_FRESHNESS: { schemaVersion: 1, type: "catalog-row-freshness", rows, windows: { PUBLIC_WELCOME_BONUSES: days } },
      });
    };
    const row = { ...bonus, verifiedAt: daysBefore(5).slice(0, 10) };
    expect(await apply(await release(7))).toBe(true);
    expect(isPublicWelcomeBonusFresh(row, new Date())).toBe(true);
    await reset();
    expect(await apply(await release(3))).toBe(true);
    expect(isPublicWelcomeBonusFresh(row, new Date())).toBe(false);
    // Switched off stays off, even for the rows the app shipped with and after the release expires.
    await reset();
    expect(await apply(await release(0))).toBe(true);
    const bundledToday = { ...bonus, verifiedAt: daysBefore(0).slice(0, 10) };
    expect(isPublicWelcomeBonusFresh(bundledToday, new Date())).toBe(false);
    await revokeDecisionSensitiveCatalogState();
    expect(isPublicWelcomeBonusFresh(bundledToday, new Date())).toBe(false);
  });

  it("shows an offer only on its own signed check, to the minute, whatever its review date says", async () => {
    const [checked, sibling] = siteCatalog.PUBLIC_WELCOME_BONUSES.filter((row) => !row.endsAt && !row.endsAtInstant && !row.startsAt)
      .map((row) => ({ ...row, verifiedAt: daysBefore(0).slice(0, 10) }));
    const incentive = { ...getBundledPublicCardIncentivesPayloadEnvelope().payload.PUBLIC_CARD_INCENTIVES[0], verifiedAt: daysBefore(0).slice(0, 10) };
    // One minute short of seven days old, so the section itself is still inside its window.
    const almostOld = new Date(START - 7 * 86_400_000 + 60_000).toISOString();
    const rows = { REWARDS_CATALOG: { [FRESH_CARD]: daysBefore(0) }, PUBLIC_WELCOME_BONUSES: { [checked.id]: almostOld },
      PUBLIC_CARD_INCENTIVES: { [incentive.id]: almostOld } };
    expect(await apply(await dailyRelease(rows, { PUBLIC_WELCOME_BONUSES: [checked, sibling], PUBLIC_CARD_INCENTIVES: [incentive] }))).toBe(true);
    const later = new Date(START + 120_000);
    expect(isPublicWelcomeBonusFresh(checked, new Date(START))).toBe(true);
    expect(isPublicWelcomeBonusFresh(checked, later)).toBe(false);
    expect(isPublicWelcomeBonusFresh(sibling, new Date(START))).toBe(false);
    expect(isPublicCardIncentiveReviewCurrent(incentive, new Date(START))).toBe(true);
    expect(isPublicCardIncentiveReviewCurrent(incentive, later)).toBe(false);
  });

  it("applies the actual starting catalog, which claims no checks and so shows no row", async () => {
    const { content } = await buildDailyCatalogStart();
    expect(content.ROW_FRESHNESS.rows).toEqual({ CANCELLATION_LINKS: {}, PUBLIC_CARD_INCENTIVES: {}, PUBLIC_WELCOME_BONUSES: {}, REWARDS_CATALOG: {}, VALUATIONS: {} });
    expect(await apply(await dailyRelease({}, content))).toBe(true);
    expect(getHomeRewardRuleEvidence(FRESH_CARD, new Date())).not.toMatchObject({ eligible: true });
    for (const bonus of content.PUBLIC_WELCOME_BONUSES) expect(isPublicWelcomeBonusFresh(bonus, new Date())).toBe(false);
  });

  it("applies the limits that the starting catalog records for three cards", async () => {
    const { content } = await buildDailyCatalogStart();
    const names = ["American Express Business Gold Card", "Venture X Business", "Citi Prestige Card"];
    const rate = (name, category, options = {}) => getCardMultiplier(name, category, {}, options);
    expect(rate("Venture X Business", "travel").multiplier).toBe(5);
    expect(await apply(await dailyRelease({
      REWARDS_CATALOG: Object.fromEntries(names.map((name) => [name, daysBefore(0)])),
      VALUATIONS: Object.fromEntries(["AMEX_MR", "CAPITAL_ONE", "CHASE_UR", "CITI_TYP"].map((currency) => [currency, daysBefore(0)])),
    }, Object.fromEntries(["REWARDS_CATALOG", "VALUATIONS", "VALUATIONS_METADATA"].filter((key) => content[key]).map((key) => [key, content[key]]))))).toBe(true);
    for (const name of names) expect(getHomeRewardRuleEvidence(name, new Date())).toMatchObject({ eligible: true });
    // Its yearly limit restarts on the account anniversary, which the app cannot follow, so nobody confirms this
    // card and the app gives no rate for it, on travel or anything else.
    const unconfirmed = "Ink Business Preferred";
    expect(getHomeRewardRuleEvidence(unconfirmed, new Date()).eligible).toBe(false);
    for (const category of ["travel", "shipping", "catch-all"]) expect(getVerifiedCardMultiplier(unconfirmed, category)).toBeNull();
    expect(buildCardEarnProfile({ name: unconfirmed }, {}, new Date())).toBeNull();
    expect(getVerifiedCardMultiplier(names[0], "catch-all")).not.toBeNull();
    expect(rate("American Express Business Gold Card", "gas", { highestSpendCategory: "gas" })).toMatchObject({ cap: 150000, capPeriod: "year" });
    expect(["", "Delta Air Lines", "Marriott"].map((merchantName) => rate("Venture X Business", "travel", { merchantName }).multiplier)).toEqual([2, 2, 2]);
    for (const merchantName of ["Capital One Business Travel", "CAPITAL ONE BUSINESS TRAVEL 800-555-0100", "Capital One Travel"]) {
      // A flight, a hotel, and rental cars under both kinds of merchant code.
      expect([4511, 7011, 3389, 7512].map((merchantMcc) => rate("Venture X Business", "travel", { merchantName, merchantMcc }).multiplier), merchantName).toEqual([5, 10, 10, 10]);
    }
    expect(["", "Delta Air Lines", "Marriott"].map((merchantName) => rate("Citi Prestige Card", "travel", { merchantName }).multiplier)).toEqual([1, 5, 3]);
  });

  it("recognizes the official name of the travel portal of every card with a portal-only rate", async () => {
    // As the issuers' own card pages wrote them on 2026-12-26.
    const officialNames = {
      amex_travel: ["American Express Travel®", "American Express Travel® Online", "AmexTravel.com", "Amex Travel App™"],
      capital_one_travel: ["Capital One Travel", "Capital One Business Travel"],
      chase_travel: ["Chase Travel℠"],
      citi_travel: ["Citi Travel®", "cititravel.com"],
    };
    const mccs = { airline: 4511, hotel: 7011, rental_car: 7512 };
    const { content } = await buildDailyCatalogStart();
    const cards = Object.entries(content.REWARDS_CATALOG).filter(([, row]) => row.bonusRules?.some(({ portalOnly }) => portalOnly));
    expect(cards.length).toBeGreaterThan(15);
    expect(await apply(await dailyRelease({ REWARDS_CATALOG: Object.fromEntries(cards.map(([name]) => [name, daysBefore(0)])) }, { REWARDS_CATALOG: content.REWARDS_CATALOG }))).toBe(true);
    for (const [name, row] of cards) {
      for (const { portalOnly, portalPrograms, merchantTypes = Object.keys(mccs), multiplier } of row.bonusRules) {
        if (!portalOnly) continue;
        const names = portalPrograms.flatMap((program) => officialNames[program] ?? [`no official name for ${program}`]);
        for (const merchantName of names) {
          for (const type of merchantTypes) {
            expect(getCardMultiplier(name, "travel", {}, { merchantName, merchantMcc: mccs[type] }).multiplier, `${name}: ${type} from ${merchantName}`).toBe(multiplier);
          }
        }
      }
    }
  });

  it("keeps rows for their full 30 days in a session that is never restarted", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: START });
    const rows = { REWARDS_CATALOG: { [FRESH_CARD]: daysBefore(0) }, CANCELLATION_LINKS: { netflix: daysBefore(0) } };
    expect(await apply(await dailyRelease(rows))).toBe(true);
    await vi.advanceTimersByTimeAsync(26 * 86_400_000);
    expect(getCancelUrl("Netflix")).not.toBeNull();
    expect(isDecisionSectionRuntimeAuthorized("REWARDS_CATALOG")).toBe(true);
    await vi.advanceTimersByTimeAsync(5 * 86_400_000);
    expect(isDecisionSectionRuntimeAuthorized("REWARDS_CATALOG")).toBe(false);
  });

  it("replaces a running release with one that switches every section off", async () => {
    const rows = { REWARDS_CATALOG: { [FRESH_CARD]: daysBefore(0) }, CANCELLATION_LINKS: { netflix: daysBefore(0) } };
    expect(await apply(await dailyRelease(rows))).toBe(true);
    expect(getCancelUrl("Netflix")).not.toBeNull();
    vi.setSystemTime(START + 2000);
    const off = Object.fromEntries(automatedCatalogSections().map((section) => [section, 0]));
    expect(await apply(await dailyRelease(rows, {
      version: "daily-2026-12-24.2", catalogVersion: "daily-2026-12-24.2",
      generatedAt: new Date(START + 1000).toISOString(), reviewedAt: new Date(START + 1000).toISOString(),
      ROW_FRESHNESS: { schemaVersion: 1, type: "catalog-row-freshness", rows, windows: off },
    }))).toBe(true);
    expect(getCancelUrl("Netflix")).toBeNull();
    expect(getHomeRewardRuleEvidence(FRESH_CARD, new Date())).not.toMatchObject({ eligible: true });
  });

  it("ignores settings and sections a later catalog adds, and still applies the rest", async () => {
    const rows = { REWARDS_CATALOG: { [FRESH_CARD]: daysBefore(0) }, CANCELLATION_LINKS: { netflix: daysBefore(0) },
      SOME_FUTURE_SECTION: { x: daysBefore(0) }, NEGOTIATION_TEMPLATES: { x: daysBefore(0) } };
    expect(await apply(await dailyRelease(rows, {
      SOME_FUTURE_SECTION: { x: 1 },
      ROW_FRESHNESS: { schemaVersion: 1, type: "catalog-row-freshness", rows, futureSetting: { a: 1 }, windows: { SOME_FUTURE_SECTION: 5 } },
      NEGOTIATION_TEMPLATES: siteCatalog.NEGOTIATION_TEMPLATES,
    }))).toBe(true);
    expect(getCancelUrl("Netflix")).toBe(siteCatalog.CANCELLATION_LINKS.netflix);
    // A check for a section without an approved window vouches for nothing.
    expect(isDecisionSectionRuntimeAuthorized("NEGOTIATION_TEMPLATES")).toBe(false);
  });

  it("applies the whole real catalog, including sections nobody checks daily", async () => {
    const { version: _v, generatedAt: _g, reviewedAt: _r, schemaVersion: _s, REWARDS_EVIDENCE: _e, ...content } = siteCatalog;
    const rows = { REWARDS_CATALOG: { [FRESH_CARD]: daysBefore(0) }, CANCELLATION_LINKS: { netflix: daysBefore(0) } };
    expect(await apply(await dailyRelease(rows, content))).toBe(true);
    expect(getCancelUrl("Netflix")).toBe(siteCatalog.CANCELLATION_LINKS.netflix);
    expect(getHomeRewardRuleEvidence(FRESH_CARD, new Date())).toMatchObject({ eligible: true });
  });

  it("ranks a points card only while its point value is inside 90 days, and says it is an estimate", async () => {
    const [card] = Object.entries(siteCatalog.REWARDS_CATALOG)
      .find(([, row]) => row.currency === "AMEX_MR" && row.dining > 1 && row.source && row.annualFee > 0 && row.pointValuation == null && !row.variantOf);
    const evidence = async (checks, windows) => {
      await reset();
      const rows = { REWARDS_CATALOG: { [card]: daysBefore(0) }, ...(checks ? { VALUATIONS: checks } : {}) };
      expect(await apply(await dailyRelease(rows, {
        VALUATIONS: siteCatalog.VALUATIONS, VALUATIONS_METADATA: siteCatalog.VALUATIONS_METADATA,
        ROW_FRESHNESS: { schemaVersion: 1, type: "catalog-row-freshness", rows, ...(windows ? { windows } : {}) },
      }))).toBe(true);
      return getHomeRewardRuleEvidence(card, new Date());
    };
    expect(await evidence({ AMEX_MR: daysBefore(89) })).toMatchObject({
      eligible: true, valueEstimated: true, valuationReviewedAt: daysBefore(89).slice(0, 10),
      valuationSourceUrl: siteCatalog.VALUATIONS_METADATA.AMEX_MR.source,
    });
    expect(getVerifiedCardMultiplier(card, "dining")?.cpp).toBe(siteCatalog.VALUATIONS.AMEX_MR);
    for (const [checks, windows] of [
      [{ AMEX_MR: daysBefore(91) }], [{ BILT: daysBefore(0) }], [undefined],
      [{ AMEX_MR: daysBefore(40) }, { VALUATIONS: 30 }], [{ AMEX_MR: daysBefore(0) }, { VALUATIONS: 0 }],
    ]) {
      expect(await evidence(checks, windows)).toMatchObject({ eligible: false, reason: "valuation_unverified" });
      expect(getVerifiedCardMultiplier(card, "dining")).toBeNull();
      expect(getCardAnnualFeeEvidence(card, new Date()).eligible).toBe(true);
    }
  });

  it("applies rows that carry a field this build does not know", async () => {
    const bonus = siteCatalog.PUBLIC_WELCOME_BONUSES[0];
    const [incentive] = getPublicCardIncentivesFromOtaEnvelope(getBundledPublicCardIncentivesPayloadEnvelope());
    const later = (row) => ({ ...row, someLaterField: { a: 1 } });
    const rows = { REWARDS_CATALOG: { [FRESH_CARD]: daysBefore(0) }, PUBLIC_WELCOME_BONUSES: { [bonus.id]: daysBefore(0) },
      PUBLIC_CARD_INCENTIVES: { [incentive.id]: daysBefore(0) } };
    expect(await apply(await dailyRelease(rows, {
      REWARDS_CATALOG: { ...siteCatalog.REWARDS_CATALOG, [FRESH_CARD]: later(siteCatalog.REWARDS_CATALOG[FRESH_CARD]) },
      PUBLIC_WELCOME_BONUSES: [later(bonus)],
      PUBLIC_CARD_INCENTIVES: [later(incentive)],
    }))).toBe(true);
    expect(getHomeRewardRuleEvidence(FRESH_CARD, new Date())).toMatchObject({ eligible: true });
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
