// Reviewed identity aliases (R-1) in the accepted record-proof reader, under the conditions of review
// s3b-contract-r1 M7: (a) a rival's alias counts as the rival's name; (b) an alias is a full product name
// that neither contains nor lies inside a rival name, rivals are counted at every specificity the page
// prints, and a longer own-alias list never out-counts a rival; (c) an alias applies only to a capture
// requested from the source it was reviewed on, and the locator carries that binding to verification;
// (d) the alias proves only the record's own identity field; (e) each entry is pinned to its recorded
// basis. Pages are the authentic retained OnePay captures, or labelled synthetic pages.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyRecordProofRenderedPatch } from "./runtime-patches/record-proof-rendered.mjs";
import { applySourceVisibleHtmlLayer } from "./runtime-patches/source-visible-html-layer.mjs";

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const canonical = (value) => value === null || typeof value !== "object" ? JSON.stringify(value)
  : Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]"
    : "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
const FIXTURES = "scripts/test-fixtures/retained-evidence/";
const ONEPAY_URL = "https://www.onepay.com/credit-card";
const ONEPAY_NAME = "OnePay CashRewards World Mastercard";
const POLICY = JSON.parse(fs.readFileSync("catalog/pilot-real-page-registration.json", "utf8"));
const BASIS = JSON.parse(fs.readFileSync("catalog/reviewed-identity-alias-basis.json", "utf8"));
const policyRecord = (suffix) => POLICY.records.find((record) => record.recordId.endsWith(suffix));
const ONEPAY = policyRecord("onepay-cashrewards-world-mastercard");
const PAYPAL = policyRecord("paypal-cashback-mastercard");
const capturePage = (file) => {
  const response = [...JSON.parse(fs.readFileSync(FIXTURES + file)).captures].reverse().find((capture) => capture.status === 200 && capture.bodyBase64);
  return Buffer.from(response.bodyBase64, "base64");
};
const retained = capturePage("onepay-cashrewards-capture-10.json");
const r1 = capturePage("onepay-cashrewards-diagnostic-v2-round-1-3.json");
const r2 = capturePage("onepay-cashrewards-diagnostic-v2-round-2-3.json");
// A labelled synthetic page: one product section per entry, each name repeated as given.
const synthetic = (sections) => Buffer.from('<!doctype html><html><head><meta charset="utf-8"><title>T</title></head><body><main>'
  + sections.map(([name, times]) => `<section>${Array.from({ length: times }, () => `<p>${name} earns cash back.</p>`).join("")}</section>`).join("")
  + "</main></body></html>");
const identity = (id, name) => ({ mode: "STRUCTURAL_SCOPE_V1", canonicalEntityId: id, identityProofUnit: "identity:canonicalEntityId",
  runtimeAssertion: { field: "canonicalEntityId", operator: "IDENTITY", value: id, unit: null, scope: id },
  scopeAnchorFields: [{ proofUnit: "record:/cardKey", fieldPath: "/cardKey", fieldPattern: "/cardKey", type: "string", value: name,
    valueHash: sha256(canonical(name)) }],
  datasetRowIdentity: null, htmlStructuralScopeRequired: true, deterministicDatasetRowIdentity: false,
  identityPolicyHash: ONEPAY.recordIdentity.identityPolicyHash, errors: [] });
const refusal = (fn) => { try { fn(); } catch (error) { return error; } throw new Error("expected a refusal"); };

let tmp, runtime, html;
beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "reviewed-identity-alias-")));
  runtime = path.join(tmp, "runtime");
  for (const [name, encoded] of JSON.parse(zlib.gunzipSync(fs.readFileSync("scripts/runtime-patches/base-runtime.json.gz")))) {
    fs.mkdirSync(path.dirname(path.join(runtime, name)), { recursive: true });
    fs.writeFileSync(path.join(runtime, name), Buffer.from(encoded, "base64"));
  }
  applyRecordProofRenderedPatch(runtime);
  await applySourceVisibleHtmlLayer(runtime);
  html = await import(pathToFileURL(path.join(runtime, "lib/catalog-record-html-proof.mjs")).href);
}, 120_000);
afterAll(() => { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

const extractOf = (bytes, reader = html) => reader.deriveCatalogRecordHtmlProofExtract({ captureBytes: bytes }).toString("utf8");
// The extract's structure tokens (record-separator / unit-separator delimited) removed: the read text alone.
const STRUCTURE_TOKEN = new RegExp(String.fromCharCode(30) + "[OCU]:[a-z-]+" + String.fromCharCode(31), "gu");
const visibleText = (bytes) => html.presentationNormalizedCatalogRecordHtmlProofText(extractOf(bytes).replace(STRUCTURE_TOKEN, " "));
const scope = (bytes, { record = ONEPAY, sourceUrl = ONEPAY_URL, competing = record.competingRecordIdentities, siblings = [], reader = html } = {}) =>
  reader.renderedCatalogRecordHtmlProofScope({ extractText: extractOf(bytes, reader), captureBytes: bytes, recordIdentity: record.recordIdentity,
    siblingRecordIdentities: siblings, competingRecordIdentities: competing, sourceUrl });
// A labelled mutation of a real page: markup added just before its one </body>.
const injected = (bytes, markup) => {
  const text = bytes.toString("utf8");
  expect(text.split("</body>").length).toBe(2);
  return Buffer.from(text.replace("</body>", markup + "</body>"));
};
const repeat = (markup, times) => Array.from({ length: times }, () => markup).join("");

describe("(e) the table entry is its recorded basis, and the basis is the retained issuer text", () => {
  it("pins the basis entry by hash, carries exactly its names, and every quoted statement is visible in every capture", () => {
    const [entry] = html.catalogRecordHtmlProofReviewedIdentityAliases();
    const [basis] = BASIS.entries;
    expect(entry.basisSha256).toBe(sha256(canonical(basis)));
    expect([entry.canonicalEntityId, entry.fieldPath, entry.value, entry.sourceUrl])
      .toEqual([basis.canonicalEntityId, basis.fieldPath, basis.value, basis.sourceUrl]);
    expect(entry.aliases).toEqual(basis.aliases);
    expect(entry.competingProducts).toEqual(basis.competingProducts.map((product) => product.names));
    expect([basis.canonicalEntityId, basis.value, basis.sourceUrl])
      .toEqual([ONEPAY.recordIdentity.canonicalEntityId, ONEPAY.requiredAssertions.find((row) => row.fieldPath === "/cardKey").value, ONEPAY.sourceUrl]);
    for (const [evidence, bytes] of basis.evidence.map((item, index) => [item, [retained, r1, r2][index]])) {
      expect(sha256(fs.readFileSync(evidence.fixture))).toBe(evidence.fileSha256);
      expect(sha256(bytes)).toBe(evidence.rawSha256);
      expect(sha256(extractOf(bytes))).toBe(evidence.extractSha256);
      const text = visibleText(bytes);
      for (const statement of basis.issuerStatements) expect(text.split(statement).length - 1, statement).toBe(1);
      // The catalog's own wording is printed nowhere: the alias alone carries the identity (M7e).
      expect(text.toLowerCase().split(ONEPAY_NAME.toLowerCase()).length - 1).toBe(0);
      expect(html.interpretCatalogRecordHtmlDocument({ captureBytes: bytes }).title).toBe(basis.documentTitle);
    }
  });
});

describe("(c) an alias applies only to a capture requested from its reviewed source", () => {
  it.each([["09-12 retained", () => retained], ["09-24 round 1", () => r1], ["09-24 round 2", () => r2]])("%s: resolves for the exact source URL only", (_label, bytes) => {
    const bound = scope(bytes());
    expect(bound).toMatchObject({ errors: [], scopeMode: "DEDICATED_SOURCE_DOMINANT_IDENTITY" });
    expect(bound.identityAliasBindings).toEqual([{ aliasEntryHash: sha256(canonical(html.catalogRecordHtmlProofReviewedIdentityAliases()[0])),
      fieldPath: "/cardKey", sourceUrl: ONEPAY_URL }]);
    for (const sourceUrl of [null, ONEPAY_URL + "/", "https://www.onepay.com/", "http://www.onepay.com/credit-card", "https://onepay.com/credit-card",
      ONEPAY_URL + "?utm_source=x"]) {
      expect(scope(bytes(), { sourceUrl }).errors, String(sourceUrl)).toEqual(["SOURCE_LOCATOR_SCOPE_ANCHOR_UNRESOLVED"]);
    }
    expect(scope(bytes(), { sourceUrl: 42 }).errors).toEqual(["SOURCE_LOCATOR_EXPECTED_IDENTITY_INVALID"]);
  });
  it("an entry reviewed for another catalog name refuses: a renamed record never inherits the old review", () => {
    const renamed = { ...ONEPAY, recordIdentity: identity(ONEPAY.recordIdentity.canonicalEntityId, "OnePay CashRewards Mastercard Plus") };
    expect(scope(r1, { record: renamed }).errors).toEqual(["SOURCE_LOCATOR_EXPECTED_IDENTITY_INVALID"]);
    expect(scope(r1, { record: renamed, sourceUrl: null }).errors).toEqual(["SOURCE_LOCATOR_EXPECTED_IDENTITY_INVALID"]);
  });
  it("never applies to a shared source: a container must state the catalog value itself", () => {
    const shared = scope(r1, { siblings: [PAYPAL.recordIdentity] });
    expect(shared.errors).toEqual(["SOURCE_LOCATOR_SCOPE_UNRESOLVED"]);
    // A shared page that does resolve (the catalog value in its own container) applies no alias, even
    // for the entry's own source, and an alias locator cannot be built there (labelled synthetic page).
    const page = Buffer.from('<!doctype html><html><head><meta charset="utf-8"><title>T</title></head><body><main>'
      + `<section><h2>${ONEPAY_NAME}</h2><p>Earn 1.5% cash back.</p></section>`
      + "<section><h2>PayPal Cashback Mastercard</h2><p>Earn 3% cash back.</p></section></main></body></html>");
    const resolved = scope(page, { siblings: [PAYPAL.recordIdentity] });
    expect(resolved).toMatchObject({ errors: [], scopeMode: "MINIMAL_UNIQUE_CONTAINER_SHARED_SOURCE", identityAliasBindings: [] });
    expect(() => html.buildCatalogRecordHtmlProofLocator({ locatorVersion: 5, sourcePointer: "/cardKey",
      context: "The OnePay CashRewards Mastercard is issued", valueText: "OnePay CashRewards Mastercard",
      valueEncoding: "REVIEWED_IDENTITY_ALIAS", declaredValue: ONEPAY_NAME, recordIdentity: ONEPAY.recordIdentity,
      siblingRecordIdentities: [PAYPAL.recordIdentity], competingRecordIdentities: ONEPAY.competingRecordIdentities, sourceUrl: ONEPAY_URL }))
      .toThrow(/rendered locator is invalid/u);
  });
});

describe("(b) rivals are counted at every specificity, hidden or not; the own count is one name, never a sum", () => {
  // Measured on the page: best own name "OnePay CashRewards Card" 15; the Walmart Spend product 11 across its three names.
  it("the Walmart Spend product counts all its names together, and hidden mentions count against the record", () => {
    expect(scope(injected(r1, repeat("<p>Walmart Spend</p>", 3))).errors).toEqual([]);
    expect(scope(injected(r1, repeat("<p>Walmart Spend</p>", 4))).errors).toEqual(["SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT"]);
    expect(scope(injected(r1, repeat("<p>Walmart Spend Card</p>", 4))).errors).toEqual(["SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT"]);
    expect(scope(injected(r1, `<div style="display:none">${repeat("<p>OnePay Walmart Spend Card</p>", 4)}</div>`)).errors)
      .toEqual(["SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT"]);
  });
  it("two own aliases printed three times each do not out-count a rival printed four times (labelled synthetic page)", () => {
    const own = [["OnePay CashRewards Card", 3], ["OnePay CashRewards Mastercard", 3]];
    expect(scope(synthetic([...own, ["Builder Card", 4]])).errors).toEqual(["SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT"]);
    expect(scope(synthetic([...own, ["Builder Card", 2]])).errors).toEqual([]);
    // Presence: an own name must be printed in its own case in the read text.
    expect(scope(synthetic([["ONEPAY CASHREWARDS CARD", 5]])).errors).toEqual(["SOURCE_LOCATOR_SCOPE_ANCHOR_UNRESOLVED"]);
  });
  it("an alias that lies inside, or contains, a plan rival's name refuses", () => {
    for (const rival of ["OnePay CashRewards Card Plus", "OnePay CashRewards Card", "CashRewards Mastercard"]) {
      const competing = [...ONEPAY.competingRecordIdentities, identity("REWARDS_CATALOG:rewards-card:synthetic-rival", rival)];
      expect(scope(r1, { competing }).errors, rival).toEqual(["SOURCE_LOCATOR_IDENTITY_ALIAS_RIVAL_OVERLAP"]);
    }
    // Whole-word containment only: a name merely sharing letters is a different name.
    const competing = [...ONEPAY.competingRecordIdentities, identity("REWARDS_CATALOG:rewards-card:synthetic-rival", "Rewards Card")];
    expect(scope(r1, { competing }).errors).toEqual([]);
  });
});

describe("(a) a record's alias is its name when another record is resolved", () => {
  const paypalOn = (sections) => scope(synthetic(sections), { record: PAYPAL, sourceUrl: PAYPAL.sourceUrl });
  it("a reviewed name of one rival may not overlap another rival's name: the longer would claim the shorter's mentions", () => {
    // Review s3c-r1 L1: with a plan rival named "CashRewards Mastercard", OnePay's alias "OnePay CashRewards
    // Mastercard" would claim that rival's mentions and lower its count below PayPal's (labelled synthetic page).
    const competing = [...PAYPAL.competingRecordIdentities, identity("REWARDS_CATALOG:rewards-card:synthetic-rival", "CashRewards Mastercard")];
    const page = synthetic([["PayPal Cashback Mastercard", 3], ["OnePay CashRewards Mastercard", 2], ["CashRewards Mastercard", 2]]);
    expect(scope(page, { record: PAYPAL, sourceUrl: PAYPAL.sourceUrl, competing }).errors).toEqual(["SOURCE_LOCATOR_IDENTITY_ALIAS_RIVAL_OVERLAP"]);
    // A plan name merely sharing letters with a reviewed name is a different name, and competes normally.
    const unrelated = [...PAYPAL.competingRecordIdentities, identity("REWARDS_CATALOG:rewards-card:synthetic-rival", "Rewards Mastercard")];
    expect(scope(page, { record: PAYPAL, sourceUrl: PAYPAL.sourceUrl, competing: unrelated }).errors).toEqual([]);
  });
  it("OnePay's aliases compete against PayPal on any source, together", () => {
    expect(PAYPAL.competingRecordIdentities.some((candidate) => candidate.canonicalEntityId === ONEPAY.recordIdentity.canonicalEntityId)).toBe(true);
    expect(paypalOn([["PayPal Cashback Mastercard", 2], ["OnePay CashRewards Card", 1]]).errors).toEqual([]);
    expect(paypalOn([["PayPal Cashback Mastercard", 2], ["OnePay CashRewards Card", 2]]).errors).toEqual(["SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT"]);
    expect(paypalOn([["PayPal Cashback Mastercard", 2], ["OnePay CashRewards Card", 1], ["OnePay CashRewards Mastercard", 1]]).errors)
      .toEqual(["SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT"]);
    // OnePay's own competing products are its review's statement about its page, not rivals of every record.
    expect(paypalOn([["PayPal Cashback Mastercard", 2], ["Walmart Spend", 3]]).errors).toEqual([]);
  });
});

describe("(d) the alias proves only the record's own identity field, and the locator carries the binding to verification", () => {
  const context = "The OnePay CashRewards Mastercard is issued by Synchrony Bank pursuant to a license by Mastercard International Incorporated.";
  const build = (overrides = {}) => html.buildCatalogRecordHtmlProofLocator({ locatorVersion: 5, sourcePointer: "/cardKey", context,
    valueText: "OnePay CashRewards Mastercard", valueEncoding: "REVIEWED_IDENTITY_ALIAS", declaredValue: ONEPAY_NAME,
    recordIdentity: ONEPAY.recordIdentity, siblingRecordIdentities: [], competingRecordIdentities: ONEPAY.competingRecordIdentities,
    sourceUrl: ONEPAY_URL, ...overrides });
  const resolve = (locator, overrides = {}) => html.resolveCatalogRecordHtmlProof({ extractText: extractOf(r1), captureBytes: r1, locator,
    fieldPath: "/cardKey", expectedRecordIdentity: ONEPAY.recordIdentity, expectedSiblingRecordIdentities: [],
    expectedCanonicalEntityId: ONEPAY.recordIdentity.canonicalEntityId, expectedCompetingRecordIdentities: ONEPAY.competingRecordIdentities,
    sourceUrl: ONEPAY_URL, ...overrides });
  // A tampered locator re-serialized canonically, with its text hashes kept consistent, so only the named check can refuse.
  const tampered = (locator, change) => {
    const value = JSON.parse(locator);
    change(value);
    value.valueTextHash = sha256(Buffer.from(value.valueText, "utf8"));
    value.contextHash = sha256(Buffer.from(value.context, "utf8"));
    return canonical(value);
  };

  it("reads the catalog value from the issuer's own name, on the reviewed source", () => {
    const locator = build();
    expect(JSON.parse(locator)).toMatchObject({ locatorVersion: 5, valueEncoding: "REVIEWED_IDENTITY_ALIAS", declaredValue: ONEPAY_NAME,
      identityAliasBindings: [{ fieldPath: "/cardKey", sourceUrl: ONEPAY_URL }] });
    expect(resolve(locator)).toEqual({ errors: [], value: ONEPAY_NAME });
  });
  it("refuses to build for any other field, value, wording or source", () => {
    const invalid = /rendered locator is invalid/u;
    expect(refusal(() => build({ sourcePointer: "/catch-all" })).message).toMatch(invalid);
    expect(refusal(() => build({ declaredValue: "OnePay CashRewards Mastercard" })).message).toMatch(invalid);
    expect(refusal(() => build({ valueText: "OnePay Walmart Spend Card",
      context: "if you do not qualify for a OnePay CashRewards Card, you will be considered for a OnePay Walmart Spend Card" })).message).toMatch(invalid);
    expect(refusal(() => build({ sourceUrl: null })).message).toMatch(invalid);
    expect(refusal(() => build({ sourceUrl: ONEPAY_URL + "/" })).message).toMatch(invalid);
    expect(refusal(() => build({ recordIdentity: PAYPAL.recordIdentity, competingRecordIdentities: PAYPAL.competingRecordIdentities })).message).toMatch(invalid);
  });
  it("refuses at verification a different source, a tampered or removed binding, an undeclared value and another record", () => {
    const locator = build();
    expect(resolve(locator, { sourceUrl: null })).toEqual({ errors: ["SOURCE_LOCATOR_IDENTITY_ALIAS_BINDING_MISMATCH"] });
    expect(resolve(locator, { sourceUrl: "https://www.onepay.com/" })).toEqual({ errors: ["SOURCE_LOCATOR_IDENTITY_ALIAS_BINDING_MISMATCH"] });
    expect(resolve(tampered(locator, (value) => { value.identityAliasBindings[0].aliasEntryHash = "0".repeat(64); })))
      .toEqual({ errors: ["SOURCE_LOCATOR_IDENTITY_ALIAS_BINDING_MISMATCH"] });
    expect(resolve(tampered(locator, (value) => { value.identityAliasBindings[0].sourceUrl = "https://www.onepay.com/"; })))
      .toEqual({ errors: ["SOURCE_LOCATOR_IDENTITY_ALIAS_BINDING_MISMATCH"] });
    expect(resolve(tampered(locator, (value) => { value.identityAliasBindings = []; })))
      .toEqual({ errors: ["SOURCE_LOCATOR_IDENTITY_ALIAS_BINDING_MISMATCH"] });
    expect(resolve(tampered(locator, (value) => { value.identityAliasBindings[0].extra = true; })))
      .toEqual({ errors: ["SOURCE_LOCATOR_SOURCE_VISIBLE_STRUCTURAL_INVALID"] });
    expect(resolve(tampered(locator, (value) => { value.declaredValue = "PayPal Cashback Mastercard"; })))
      .toEqual({ errors: ["SOURCE_LOCATOR_IDENTITY_ALIAS_UNDECLARED"] });
    expect(resolve(tampered(locator, (value) => { value.valueText = "OnePay CashRewards"; value.context = "The OnePay CashRewards"; })))
      .toEqual({ errors: ["SOURCE_LOCATOR_IDENTITY_ALIAS_UNDECLARED"] });
    expect(resolve(tampered(locator, (value) => { value.sourcePointer = "/currency"; }), { fieldPath: "/currency" }))
      .toEqual({ errors: ["SOURCE_LOCATOR_IDENTITY_ALIAS_UNDECLARED"] });
    expect(resolve(locator, { expectedRecordIdentity: PAYPAL.recordIdentity, expectedCanonicalEntityId: null,
      expectedCompetingRecordIdentities: PAYPAL.competingRecordIdentities, sourceUrl: PAYPAL.sourceUrl }))
      .toEqual({ errors: ["SOURCE_LOCATOR_RECORD_IDENTITY_MISMATCH"] });
  });
  it("a record without an entry carries an empty binding, and a version-4 locator is superseded", () => {
    const page = synthetic([["PayPal Cashback Mastercard", 2]]);
    const locator = html.buildCatalogRecordHtmlProofLocator({ locatorVersion: 5, sourcePointer: "/cardKey",
      context: "PayPal Cashback Mastercard earns cash back.", valueText: "PayPal Cashback Mastercard", recordIdentity: PAYPAL.recordIdentity,
      siblingRecordIdentities: [], competingRecordIdentities: PAYPAL.competingRecordIdentities, sourceUrl: PAYPAL.sourceUrl });
    expect(JSON.parse(locator).identityAliasBindings).toEqual([]);
    const read = (text, sourceUrl) => html.resolveCatalogRecordHtmlProof({ extractText: extractOf(page), captureBytes: page, locator: text,
      fieldPath: "/cardKey", expectedRecordIdentity: PAYPAL.recordIdentity, expectedSiblingRecordIdentities: [],
      expectedCanonicalEntityId: null, expectedCompetingRecordIdentities: PAYPAL.competingRecordIdentities, sourceUrl });
    expect(read(locator, PAYPAL.sourceUrl)).toEqual({ errors: [], value: "PayPal Cashback Mastercard" });
    expect(read(locator, null)).toEqual({ errors: [], value: "PayPal Cashback Mastercard" });
    const v4 = JSON.parse(locator);
    delete v4.identityAliasBindings;
    expect(read(canonical({ ...v4, locatorVersion: 4 }), PAYPAL.sourceUrl)).toEqual({ errors: ["SOURCE_LOCATOR_VERSION_SUPERSEDED"] });
  });
});

describe("declared-term vocabulary additions are exact and per field", () => {
  const record = identity("REWARDS_CATALOG:rewards-card:l-l-bean-mastercard", "L.L.Bean Mastercard");
  const build = (sourcePointer, valueText, declaredValue) => html.buildCatalogRecordHtmlProofLocator({ locatorVersion: 5, sourcePointer,
    context: `Earn ${valueText} everywhere`, valueText, valueEncoding: "DECLARED_TERM", declaredValue, recordIdentity: record,
    siblingRecordIdentities: [], competingRecordIdentities: [] });
  it("Bean Bucks is L.L.Bean's program token for /currency only, never CASH; L.L.Bean and Walmart are merchant brands", () => {
    expect(typeof build("/currency", "Bean Bucks", "LLBEAN_BEAN_BUCKS")).toBe("string");
    expect(typeof build("/bonusRules/0/merchantBrands/0", "L.L.Bean", "llbean")).toBe("string");
    expect(typeof build("/bonusRules/0/merchantBrands/0", "Walmart", "walmart")).toBe("string");
    for (const [pointer, text, value] of [["/currency", "Bean Bucks", "CASH"], ["/bonusRules/0/merchantBrands/0", "Bean Bucks", "LLBEAN_BEAN_BUCKS"],
      ["/currency", "L.L.Bean", "llbean"], ["/currency", "bean bucks", "LLBEAN_BEAN_BUCKS"]]) {
      expect(refusal(() => build(pointer, text, value)).message, `${pointer} ${text}`).toMatch(/rendered locator is invalid/u);
    }
  });
  it("the historical version-2 contract still hashes to its recorded value", () => {
    expect(html.hashCatalogRecordHtmlProofContractV2()).toBe(html.CATALOG_RECORD_HTML_PROOF_V2_CONTRACT_HASH);
  });
});

describe("an invalid table refuses every rendered resolution (reader bytes edited in a disposable copy)", () => {
  const variant = async (label, from, to) => {
    const copy = path.join(tmp, "variant-" + label);
    fs.cpSync(runtime, copy, { recursive: true });
    const file = path.join(copy, "lib/catalog-record-html-proof.mjs");
    const text = fs.readFileSync(file, "utf8");
    expect(text.split(from).length - 1, from).toBe(1);
    fs.chmodSync(file, 0o600);
    fs.writeFileSync(file, text.replace(from, to));
    return import(pathToFileURL(file).href + "?" + label);
  };
  it.each([
    ["two-word-alias", '"OnePay CashRewards Card", "OnePay CashRewards Mastercard"]', '"OnePay CashRewards", "OnePay CashRewards Mastercard"]'],
    ["no-product-noun", '"OnePay CashRewards Card", "OnePay CashRewards Mastercard"]', '"OnePay CashRewards Card", "OnePay CashRewards Program"]'],
    ["alias-inside-competing", '["Builder Card"],', '["Builder Card"], ["The OnePay CashRewards Card Plus"],'],
    ["competing-inside-alias", '["Builder Card"],', '["Builder Card"], ["CashRewards Card"],'],
    ["source-with-query", 'sourceUrl: "https://www.onepay.com/credit-card",', 'sourceUrl: "https://www.onepay.com/credit-card?x=1",'],
    ["basis-not-hash", 'basisSha256: "8780ae2cdf77c02e48f1b9395b4f2d221b87d146af4aa0d5635e0e36508b7cdd"', 'basisSha256: "unreviewed"'],
  ])("%s", async (label, from, to) => {
    const reader = await variant(label, from, to);
    expect(reader.catalogRecordHtmlProofReviewedIdentityAliases()).toBeNull();
    expect(scope(r1, { reader }).errors).toEqual(["SOURCE_LOCATOR_EXPECTED_IDENTITY_INVALID"]);
    expect(scope(synthetic([["PayPal Cashback Mastercard", 2]]), { record: PAYPAL, sourceUrl: PAYPAL.sourceUrl, reader }).errors)
      .toEqual(["SOURCE_LOCATOR_EXPECTED_IDENTITY_INVALID"]);
  }, 60_000);
});
