// The rest of the ten-record cohort, read from the authentic retained issuer pages.
//
// Every page here is a verbatim copy of the accounted 2026-09-12T02:08Z release-evidence acquisition
// (`real-source-evidence-20260910/release-evidence-package/capture-N.json`), pinned by the pilot
// manifest's package and wire hashes. It is historical evidence: every TEST instant below is the
// page's own retrieval time, nothing is relabelled as fresh, and mutations are applied only to
// copies and named as mutations. These pages qualify extraction behaviour; they establish neither a
// current offer nor an authenticated network fetch.
//
// What each record shows:
//   * Costco Anywhere Visa Business Card by Citi: the reviewed spec binds all fifteen required
//     fields through the production builder and the accepted reader, and the compiler still
//     withholds it under the existing Costco policy debt.
//   * AA MileUp, L.L.Bean, OnePay, T-Mobile: every fact the page supports is authored and read, and
//     the record refuses on exactly the fields a named decision still owns (a boolean basis, the
//     rewards currency, the product name) — never on a guess.
//   * BECU, FNBO, Synchrony: no spec; the accepted reader refuses the page's structure or identity
//     before any fact could be read.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { pilotCohortFromManifest, projectPilotRecordWatchPlan } from "./freshness-pilot-plan-projection.mjs";
import { assemblePilotAnchorFromPublishedAttempt, buildPilotAnchorReceiptBindings } from "./freshness-pilot-anchor-build.mjs";
import { readPilotPageFact, validatePilotProofSpec } from "./freshness-pilot-proof-spec.mjs";
import { applyRecordProofRenderedPatch } from "./runtime-patches/record-proof-rendered.mjs";
import { applySourceVisibleHtmlLayer } from "./runtime-patches/source-visible-html-layer.mjs";
import {
  compileAuthenticatedNativeRewardsConsumerReceipt, intakeAuthenticatedNativeRewardsRelease,
} from "./rewards-native-record-consumer-compiler.mjs";
import {
  createDisposableNativeRewards, disposableAnchorAssemblyInputs, disposableRecordJudgeSigner, publishDisposableFullAttempt,
} from "./test-helpers/disposable-native-rewards.mjs";

const SNAPSHOT = "e".repeat(40);
const MANIFEST = JSON.parse(fs.readFileSync("catalog/option-b-pilot-manifest.json", "utf8"));
const SPEC = validatePilotProofSpec(JSON.parse(fs.readFileSync("catalog/pilot-record-proof-spec.json", "utf8")));
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const refusal = (fn) => { try { fn(); } catch (error) { return error; } throw new Error("expected a refusal"); };

const AA = "rewards-card:american-airlines-aadvantage-mileup-card";
const BECU = "rewards-card:becu-cash-back-credit-card";
const BUSINESS = "rewards-card:costco-anywhere-visa-business-card-by-citi";
const PERSONAL = "rewards-card:costco-anywhere-visa-card-by-citi";
const FNBO = "rewards-card:fnbo-evergreen-rewards-visa-card";
const LLBEAN = "rewards-card:l-l-bean-mastercard";
const ONEPAY = "rewards-card:onepay-cashrewards-world-mastercard";
const SYNCHRONY = "rewards-card:synchrony-premier-world-mastercard";
const TMOBILE = "rewards-card:t-mobile-visa";

const FIXTURES = {
  [AA]: "aadvantage-mileup-capture-1.json",
  [BECU]: "becu-cash-back-capture-5.json",
  [BUSINESS]: "costco-anywhere-visa-business-capture-6.json",
  [PERSONAL]: "costco-anywhere-visa-capture-7.json",
  [FNBO]: "fnbo-credit-cards-capture-8.json",
  [LLBEAN]: "llbean-capture-9.json",
  [ONEPAY]: "onepay-cashrewards-capture-10.json",
  [SYNCHRONY]: "synchrony-mastercards-capture-13.json",
  [TMOBILE]: "t-mobile-visa-capture-14.json",
};

function retainedPage(recordId) {
  const packageBytes = fs.readFileSync(path.join("scripts/test-fixtures/retained-evidence", FIXTURES[recordId]));
  const retained = JSON.parse(packageBytes);
  const response = retained.captures.find((capture) => capture.status === 200);
  return { packageBytes, retained, response, bytes: Buffer.from(response.bodyBase64, "base64") };
}
const pages = Object.fromEntries(Object.keys(FIXTURES).map((recordId) => [recordId, retainedPage(recordId)]));
const selectedFor = (recordId) => MANIFEST.selectedRecords.find((row) => row.recordId === recordId);
const specFor = (recordId, spec = SPEC) => spec.records.find((entry) => entry.recordId === recordId);

let tmp, html, hashJson, plan;
const recordFor = (recordId) => plan.records.find((candidate) => candidate.recordId === recordId);

beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pilot-real-page-cohort-")));
  const runtime = path.join(tmp, "runtime");
  for (const [name, encoded] of JSON.parse(zlib.gunzipSync(fs.readFileSync("scripts/runtime-patches/base-runtime.json.gz")))) {
    fs.mkdirSync(path.dirname(path.join(runtime, name)), { recursive: true });
    fs.writeFileSync(path.join(runtime, name), Buffer.from(encoded, "base64"));
  }
  applyRecordProofRenderedPatch(runtime);
  await applySourceVisibleHtmlLayer(runtime);
  html = await import(pathToFileURL(path.join(runtime, "lib/catalog-record-html-proof.mjs")).href);
  hashJson = (await import(pathToFileURL(path.join(runtime, "lib/control-plane.mjs")).href)).hashJson;
  const generatedAt = pages[BUSINESS].response.observedAt;
  const appPlan = await buildCatalogRecordWatchPlan({ generatedAt });
  plan = projectPilotRecordWatchPlan({ appPlan, cohort: pilotCohortFromManifest(MANIFEST), hashJson, generatedAt }).plan;
}, 180_000);

afterAll(() => { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

/** The production builder over one retained capture, filed under the target record's own source. */
function bind(bytes, { target, spec = SPEC, page = pages[target], reader = html }) {
  const contentHash = sha256(bytes);
  const record = recordFor(target);
  return buildPilotAnchorReceiptBindings({
    html: reader, hashJson, plan, records: [record], proofSpec: spec,
    exported: { artifacts: [{ name: "captures/" + contentHash + ".bin", bytes }] },
    receipts: [{ sourceId: "cohort-source", sourceRole: "PRIMARY", sourceRegistryEntryHash: "a".repeat(64),
      requestedUrl: selectedFor(target).sourceUrl, finalUrl: page.retained.captures.at(-1).sourceUrl,
      capture: { contentHash, kind: "WATCHER_RAW_RESPONSE_BYTES" }, mediaTypeEssence: "text/html",
      receiptCanonicalHash: "b".repeat(64), retrievedAt: page.response.observedAt,
      redirectHosts: [new URL(selectedFor(target).sourceUrl).hostname.replace(/^www\./u, "")] }],
    approvalSetBySourceId: new Map([["cohort-source", { approvalSetCanonicalHash: "c".repeat(64) }]]),
    sourceIdForRecord: () => "cohort-source",
  });
}

/** The page text the reader resolves a dedicated (single-product) page against. */
const dedicatedText = (recordId) => html.presentationNormalizedCatalogRecordHtmlProofText(
  html.deriveCatalogRecordHtmlProofExtract({ captureBytes: pages[recordId].bytes }).toString("utf8"));
const edited = (recordId, edit) => Buffer.from(edit(pages[recordId].bytes.toString("utf8")));
const count = (text, needle) => text.split(needle).length - 1;

/** Every page-read fact a spec authors for a record, read against the page with the plan's values. */
function authoredFacts(recordId, scopeText) {
  const record = recordFor(recordId);
  return Object.fromEntries(specFor(recordId).assertions
    .filter((entry) => entry.basis === "ISSUER_STATED" || entry.basis === "DERIVED_FROM_ISSUER_TEXT")
    .map((entry) => {
      const assertion = record.requiredAssertions.find((candidate) => candidate.fieldPath === entry.fieldPath);
      const fact = readPilotPageFact({ entry, assertion, scopeText, recordId });
      return [entry.fieldPath, [fact.locatorInputs.valueText, fact.evidence.context]];
    }));
}

const missingFields = (error) => /missing ([^;]*);/u.exec(error.message)?.[1];

describe("the inputs are the authentic retained bytes the manifest pins", () => {
  it.each(Object.keys(FIXTURES))("%s: package, wire bytes, retrieval instant and final URL", (recordId) => {
    const { packageBytes, response, retained, bytes } = pages[recordId];
    const preparation = selectedFor(recordId).retainedPreparation;
    expect(sha256(packageBytes)).toBe(preparation.retainedPackageBytesHash);
    expect(sha256(bytes)).toBe(preparation.wireResponseHash);
    expect(retained.captures[0].sourceUrl).toBe(selectedFor(recordId).sourceUrl);
    const spec = specFor(recordId);
    if (spec) {
      expect(spec.authoredAgainst).toEqual({ retainedPackage: "real-source-evidence-20260910/release-evidence-package/"
        + preparation.retainedPackageFile, rawSha256: sha256(bytes), retrievedAt: response.observedAt,
      finalUrl: retained.captures.at(-1).sourceUrl });
      expect(spec.sourceUrl).toBe(selectedFor(recordId).sourceUrl);
    }
  });
});

describe("Costco Anywhere Visa Business Card by Citi: every required field from the issuer's own wording", () => {
  it("binds all fifteen fields on the business page, naming the business card", () => {
    const { bindings, resolutions } = bind(pages[BUSINESS].bytes, { target: BUSINESS });
    expect(bindings).toHaveLength(1);
    expect(bindings[0].recordId).toBe(BUSINESS);
    expect(bindings[0].assertions.map((assertion) => assertion.fieldPath))
      .toEqual(recordFor(BUSINESS).requiredAssertions.map((assertion) => assertion.fieldPath));
    const facts = Object.fromEntries(resolutions[0].facts.map((fact) => [fact.fieldPath, fact]));
    const read = (field) => [facts[field].basis, facts[field].valueText, facts[field].context];
    expect(read("/cardKey")).toEqual(["ISSUER_STATED", "Costco Anywhere Visa Business Card by Citi",
      "Can you use the Costco Anywhere Visa Business Card by Citi for small business?"]);
    expect(read("/gas")).toEqual(["ISSUER_STATED", "4",
      "4% cash back on other eligible gas and electric vehicle (EV) charging purchases worldwide"]);
    expect(read("/caps/gas")).toEqual(["ISSUER_STATED", "7,000",
      "for the first $7,000 per year in combined Costco and other eligible gas"]);
    expect(read("/currency")).toEqual(["DERIVED_FROM_ISSUER_TEXT", "cash back",
      "1% cash back on all other purchases, including non-qualifying purchases listed above."]);
    expect(facts["/caps/gas"].statements).toBe(2);
    expect(facts["/source"]).toEqual({ fieldPath: "/source", basis: "TRANSPORT_RECEIPT", target: "REQUESTED_URL" });
    expect(facts["/lastReviewed"]).toEqual({ fieldPath: "/lastReviewed", basis: "INTERNAL_REVIEW_METADATA" });
    expect(resolutions[0].errors).toEqual([]);
  });

  it("refuses the wrong product: the personal card's page for the business record, and the reverse", () => {
    const personalAsBusiness = refusal(() => bind(pages[PERSONAL].bytes, { target: BUSINESS, page: pages[PERSONAL] }));
    expect(personalAsBusiness.code).toBe("ANCHOR_RECORD_IDENTITY_UNRESOLVED");
    const businessAsPersonal = refusal(() => bind(pages[BUSINESS].bytes, { target: PERSONAL, page: pages[BUSINESS] }));
    expect(businessAsPersonal.code).toBe("ANCHOR_RECORD_IDENTITY_UNRESOLVED");
  });

  it("refuses a materially changed fact, and a page that states two values for one fact (labelled mutations)", () => {
    // The raw page repeats each sentence in its markup and embedded data; every copy is edited.
    const gasBoth = edited(BUSINESS, (page) => page
      .replaceAll("<strong>4% cash back</strong> on other eligible gas", "<strong>3% cash back</strong> on other eligible gas")
      .replaceAll("5% and 4% earn", "5% and 3% earn"));
    const changed = refusal(() => bind(gasBoth, { target: BUSINESS }));
    expect([changed.code, changed.fieldPath, changed.observed, changed.expected]).toEqual(["PILOT_PROOF_FACT_CHANGED", "/gas", "3", "4"]);
    // The cap's own sentences carry the amount, so a changed cap is first missed where the spec reads its period.
    const cap = refusal(() => bind(edited(BUSINESS, (page) => page.replaceAll("$7,000", "$8,000")), { target: BUSINESS }));
    expect([cap.code, cap.fieldPath]).toEqual(["PILOT_PROOF_FACT_MISSING", "/capPeriods/gas"]);
    const gasOne = edited(BUSINESS, (page) => page.replaceAll("<strong>4% cash back</strong> on other eligible gas", "<strong>3% cash back</strong> on other eligible gas"));
    const contradictory = refusal(() => bind(gasOne, { target: BUSINESS }));
    expect([contradictory.code, contradictory.fieldPath, contradictory.observed]).toEqual(["PILOT_PROOF_FACT_CONTRADICTORY", "/gas", ["3", "4"]]);
  });

  it("refuses a page where the statement the spec names is gone (labelled mutation)", () => {
    const removed = edited(BUSINESS, (page) => page.replaceAll(/Can you use the Costco Anywhere Visa(<sup>)?(&reg;|®)?(<\/sup>)? Business Card by Citi for small business\?/gu,
      "Can small businesses use this card?"));
    const error = refusal(() => bind(removed, { target: BUSINESS }));
    expect([error.code, error.fieldPath]).toEqual(["PILOT_PROOF_FACT_MISSING", "/cardKey"]);
  });

  it("refuses to derive a monetary number from a declared term", () => {
    const spec = structuredClone(SPEC);
    Object.assign(specFor(BUSINESS, spec).assertions.find((entry) => entry.fieldPath === "/caps/gas"),
      { basis: "DERIVED_FROM_ISSUER_TEXT", encoding: "DECLARED_TERM", renderings: { "seven thousand": "seven" } });
    expect(refusal(() => bind(pages[BUSINESS].bytes, { target: BUSINESS, spec: validatePilotProofSpec(spec) })).code)
      .toBe("PILOT_PROOF_SPEC_BASIS_NOT_ALLOWED");
  });
});

describe("the business record through the production anchor, the accepted reader and the compiler (TEST keys, historical instant)", () => {
  const RETRIEVED_AT = pages[BUSINESS].response.observedAt;
  let f, anchor;

  beforeAll(async () => {
    f = await createDisposableNativeRewards({ now: RETRIEVED_AT, snapshot: SNAPSHOT, parent: tmp, selected: [BUSINESS],
      realPages: { [BUSINESS]: pages[BUSINESS].bytes }, proofSpecRecords: SPEC.records,
      planFactory: async ({ hashJson: runtimeHash }) => projectPilotRecordWatchPlan({
        appPlan: await buildCatalogRecordWatchPlan({ generatedAt: RETRIEVED_AT }), cohort: pilotCohortFromManifest(MANIFEST),
        hashJson: runtimeHash, generatedAt: RETRIEVED_AT }).plan,
      recordExpiryOffsetsMs: { [BUSINESS]: 86_400_000 } });
    const published = await publishDisposableFullAttempt(f, { now: RETRIEVED_AT, retrievedAtFor: () => RETRIEVED_AT });
    const inputs = await disposableAnchorAssemblyInputs(f, { now: RETRIEVED_AT, published });
    anchor = await assemblePilotAnchorFromPublishedAttempt({ ...inputs, appSnapshotCommit: SNAPSHOT,
      signRecordJudge: await disposableRecordJudgeSigner(f, { attemptId: published.attempt.attemptId }) });
    if (!f.ledger.getMeta("governed_release_id")) f.ledger.setMeta("governed_release_id", inputs.releaseId);
  }, 300_000);

  afterAll(() => f?.cleanup());

  it("the accepted reader verifies the signed anchor over the authentic bytes at their own retrieval instant", () => {
    const [binding] = anchor.bindings;
    expect(binding.recordId).toBe(BUSINESS);
    expect(binding.sources[0].captureHash).toBe(sha256(pages[BUSINESS].bytes));
    expect(binding.observedAt).toBe(RETRIEVED_AT);
    expect(binding.assertions).toHaveLength(15);
    expect(anchor.verified.receiptProof.rawEvidenceNumerator).toBe(1);
  });

  it("the compiler still withholds the record under the existing Costco policy debt", async () => {
    const capability = await intakeAuthenticatedNativeRewardsRelease({ nativeRuntimeRoot: f.runtimeRoot,
      releaseDirectory: anchor.directory, ledger: f.ledger, appSnapshotCommit: SNAPSHOT, asOf: RETRIEVED_AT });
    const compiled = await compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf: RETRIEVED_AT });
    const outcome = compiled.outcomes.find((candidate) => candidate.recordId === BUSINESS);
    expect(outcome).toMatchObject({ runtimeBindingPrepared: false, reasonCodes: ["POLICY_DEBT_COSTCO_PARSER_BINDING_UNRESOLVED"] });
    expect(compiled.receipt.rows["Costco Anywhere Visa Business Card by Citi"]).toBeUndefined();
  });
});

describe("records held by a named decision: every supported fact authored, the rest refused", () => {
  it("T-Mobile Visa: only the rate binds; the name's one statement is on a display:none FAQ page, which is not read; the currency is never cash back", () => {
    const text = dedicatedText(TMOBILE);
    // Under the shared interpretation the reviewed name template is not on the rendered page: its one
    // occurrence sits in a paginated FAQ item hidden by an inline display:none (the version-2 reader
    // read it). Nothing replaces it; the name is refused rather than proven from unrendered text.
    const nameError = refusal(() => authoredFacts(TMOBILE, text));
    expect([nameError.code, nameError.fieldPath]).toEqual(["PILOT_PROOF_FACT_MISSING", "/cardKey"]);
    expect(pages[TMOBILE].bytes.toString("utf8")).toContain("There is no annual fee with the T-Mobile Visa");
    const rate = specFor(TMOBILE).assertions.find((entry) => entry.fieldPath === "/catch-all");
    const rateFact = readPilotPageFact({ entry: rate, assertion: recordFor(TMOBILE).requiredAssertions
      .find((candidate) => candidate.fieldPath === "/catch-all"), scopeText: text, recordId: TMOBILE });
    expect([rateFact.locatorInputs.valueText, rateFact.evidence.context])
      .toEqual(["2", "Earn 2% in rewards on every purchase, every day and 5% in rewards on T-Mobile purchases."]);
    const error = refusal(() => bind(pages[TMOBILE].bytes, { target: TMOBILE }));
    expect([error.code, missingFields(error)]).toEqual(["PILOT_PROOF_SPEC_INCOMPLETE", "/currency"]);
    // The only reviewed wording for CASH is "cash back"; the issuer's own currency is T-Mobile Rewards,
    // redeemable only toward T-Mobile bills and devices. ("Cash Back" appears only as a label in
    // Capital One's site navigation: twice in the markup, once rendered.)
    expect(count(text, "cash back")).toBe(0);
    expect(count(text, " Cash Back ")).toBe(1);
    const spec = structuredClone(SPEC);
    specFor(TMOBILE, spec).assertions.push({ fieldPath: "/currency", basis: "DERIVED_FROM_ISSUER_TEXT", encoding: "DECLARED_TERM",
      templates: ["Earn 2% in {value} on every purchase, every day"], renderings: { "cash back": "CASH" } });
    // Binding now stops at the name (above); the currency, read on its own, is refused too.
    const bound = refusal(() => bind(pages[TMOBILE].bytes, { target: TMOBILE, spec: validatePilotProofSpec(spec) }));
    expect([bound.code, bound.fieldPath]).toEqual(["PILOT_PROOF_FACT_MISSING", "/cardKey"]);
    const currency = refusal(() => readPilotPageFact({ entry: specFor(TMOBILE, spec).assertions.at(-1),
      assertion: recordFor(TMOBILE).requiredAssertions.find((candidate) => candidate.fieldPath === "/currency"), scopeText: text, recordId: TMOBILE }));
    expect([currency.code, currency.fieldPath]).toEqual(["PILOT_PROOF_FACT_MISSING", "/currency"]);
    // The statement is there; only the wording differs. Mapping "rewards" to CASH would read it —
    // which is exactly the equivalence the catalog decision has to make, and no spec here makes.
    const unreviewed = { ...specFor(TMOBILE, spec).assertions.at(-1), renderings: { rewards: "CASH" } };
    const read = readPilotPageFact({ entry: unreviewed, assertion: recordFor(TMOBILE).requiredAssertions
      .find((candidate) => candidate.fieldPath === "/currency"), scopeText: text, recordId: TMOBILE });
    expect(read.locatorInputs.valueText).toBe("rewards");
    // The redemption restriction is in the page's markup but, like the name, only in the hidden FAQ.
    expect(pages[TMOBILE].bytes.toString("utf8")).toContain("Accumulated T-Mobile Rewards may only be redeemed to pay your T-Mobile wireless bill");
    expect(text).not.toContain("Accumulated T-Mobile Rewards may only be redeemed to pay your T-Mobile wireless bill");
  });

  it("an extract from the historical version-2 reader cannot be bound: every reader path re-derives the capture's interpretation", () => {
    // The Costco business page binds under the current reader (above); its two extracts differ.
    const v2 = html.deriveCatalogRecordHtmlProofExtractV2({ captureBytes: pages[BUSINESS].bytes });
    expect(v2.equals(html.deriveCatalogRecordHtmlProofExtract({ captureBytes: pages[BUSINESS].bytes }))).toBe(false);
    const historical = { ...html, deriveCatalogRecordHtmlProofExtract: html.deriveCatalogRecordHtmlProofExtractV2 };
    const error = refusal(() => bind(pages[BUSINESS].bytes, { target: BUSINESS, reader: historical }));
    expect([error.code, error.errors]).toEqual(["ANCHOR_RECORD_IDENTITY_UNRESOLVED", ["SOURCE_EXTRACT_CAPTURE_MISMATCH"]]);
  });

  it("L.L.Bean Mastercard: name and rates bind; Bean Bucks are not cash, and the brand token awaits the reader's vocabulary", () => {
    const text = dedicatedText(LLBEAN);
    expect(authoredFacts(LLBEAN, text)).toEqual({
      "/bonusRules/0/merchantBrands/0": ["L.L.Bean", "5% at L.L.Bean, 2% at restaurants, 1% all other purchases."],
      "/bonusRules/0/multiplier": ["5", "5% at L.L.Bean, 2% at restaurants, 1% all other purchases."],
      "/cardKey": ["L.L.Bean Mastercard", "At L.L.Bean upon approval with the L.L.Bean Mastercard ."],
      "/catch-all": ["1", "5% at L.L.Bean, 2% at restaurants, 1% all other purchases."],
      "/dining": ["2", "5% at L.L.Bean, 2% at restaurants, 1% all other purchases."],
    });
    const error = refusal(() => bind(pages[LLBEAN].bytes, { target: LLBEAN }));
    expect([error.code, missingFields(error)]).toEqual(["PILOT_PROOF_SPEC_INCOMPLETE", "/currency"]);
    expect(count(text.toLowerCase(), "cash back")).toBe(0);
    expect(text).toContain("Earn Bean Bucks at L.L.Bean and everywhere Mastercard is accepted");
    expect(text).toContain("1 Bean Buck = $1 savings on your future L.L.Bean purchases");
    // The reader, not the spec, decides which issuer wording may stand for one of our tokens: the same
    // construction builds for Costco's reviewed "Costco" and refuses L.L.Bean's unreviewed "L.L.Bean".
    expect(typeof declaredLocator(BUSINESS, "/bonusRules/0/merchantBrands/0", dedicatedText(BUSINESS))).toBe("string");
    expect(declaredLocatorRefusal(LLBEAN, "/bonusRules/0/merchantBrands/0", text)).toMatch(/rendered locator is invalid/u);
  });

  it("AA MileUp: rates, name, miles and brand are printed; the direct-only rule shape is not", () => {
    const text = dedicatedText(AA);
    expect(authoredFacts(AA, text)).toEqual({
      "/bonusRules/0/merchantBrands/0": ["American Airlines", "Earn 2 AAdvantage miles for every $1 spent on eligible American Airlines purchases"],
      "/bonusRules/0/multiplier": ["2", "Earn 2 AAdvantage miles for every $1 spent on eligible American Airlines purchases"],
      "/cardKey": ["American Airlines AAdvantage MileUp Card", "Absolutely! The American Airlines AAdvantage MileUp Card issued by Citi was designed"],
      "/catch-all": ["1", "Earn 1 AAdvantage mile for every $1 spent on all other purchases"],
      "/currency": ["AAdvantage miles", "AAdvantage miles for every $1 spent on eligible American Airlines purchases"],
      "/groceries": ["2", "Earn 2 AAdvantage miles for each $1 spent at grocery stores, including grocery delivery services"],
    });
    const error = refusal(() => bind(pages[AA].bytes, { target: AA }));
    expect([error.code, missingFields(error)])
      .toEqual(["PILOT_PROOF_SPEC_INCOMPLETE", "/bonusRules/0/categories/0,/bonusRules/0/directOnly,/bonusRules/0/merchantTypes/0"]);
    // `directOnly: true` is a positive boolean the page never states: no "direct" wording anywhere.
    expect(count(text.toLowerCase(), "direct")).toBe(0);
    expect(declaredLocatorRefusal(AA, "/currency", text)).toMatch(/rendered locator is invalid/u);
    expect(declaredLocatorRefusal(AA, "/bonusRules/0/merchantBrands/0", text)).toMatch(/rendered locator is invalid/u);
  });

  it("OnePay: rates, brand and currency bind; the page never prints the catalog's product name", () => {
    const text = dedicatedText(ONEPAY);
    expect(authoredFacts(ONEPAY, text)).toEqual({
      "/bonusRules/0/merchantBrands/0": ["Walmart", "earns unlimited 3% cash back at Walmart (and 5% cash back for Walmart+ members)"],
      "/bonusRules/0/multiplier": ["3", "Walmart+ members earn unlimited 5% cash back at Walmart, non-members earn 3% cash back."],
      "/catch-all": ["1.5", "After your first 90 days, earn 1.5% cash back everywhere else."],
      "/currency": ["cash back", "It also earns 1.5% cash back on all other purchases, everywhere Mastercard is accepted."],
    });
    const error = refusal(() => bind(pages[ONEPAY].bytes, { target: ONEPAY }));
    expect([error.code, missingFields(error)]).toEqual(["PILOT_PROOF_SPEC_INCOMPLETE", "/cardKey"]);
    expect(count(text, "OnePay CashRewards World Mastercard")).toBe(0);
    expect(count(text, "OnePay CashRewards Card")).toBeGreaterThan(5);
    expect(text).toContain("The OnePay CashRewards Mastercard is issued by Synchrony Bank");
    // A spec that named the page's own wording would not establish the plan's identity, and the page
    // names a second, distinct OnePay credit product in the same form: both refuse.
    const spec = structuredClone(SPEC);
    specFor(ONEPAY, spec).assertions.push({ fieldPath: "/cardKey", basis: "ISSUER_STATED", encoding: "EXACT_STRING",
      templates: ["What is the {value}?"] });
    const identity = refusal(() => bind(pages[ONEPAY].bytes, { target: ONEPAY, spec: validatePilotProofSpec(spec) }));
    expect([identity.code, identity.errors]).toEqual(["ANCHOR_RECORD_IDENTITY_UNRESOLVED", ["SOURCE_LOCATOR_SCOPE_ANCHOR_UNRESOLVED"]]);
    const fact = refusal(() => readPilotPageFact({ entry: specFor(ONEPAY, spec).assertions.at(-1),
      assertion: recordFor(ONEPAY).requiredAssertions.find((candidate) => candidate.fieldPath === "/cardKey"), scopeText: text, recordId: ONEPAY }));
    expect([fact.code, fact.observed]).toEqual(["PILOT_PROOF_FACT_CONTRADICTORY",
      [JSON.stringify("OnePay CashRewards Card"), JSON.stringify("OnePay Walmart Spend Card")]]);
  });
});

describe("records the accepted reader refuses before any fact could be read (no spec)", () => {
  it.each([
    [BECU, "SOURCE_LOCATOR_SCOPE_UNCHECKED_EMBED"],
    [FNBO, "SOURCE_LOCATOR_SCOPE_UNRESOLVED"],
    // Synchrony's scope tree was invalid under the version-2 reader (an implied </li>); parsed as
    // HTML5 it is valid and the identity resolves. It still has no reviewed spec, so nothing binds.
    [SYNCHRONY, null],
  ])("%s refuses as %s on its real page, and has no reviewed spec", (recordId, code) => {
    const record = recordFor(recordId);
    const siblings = record.sourceSiblingRosters.find((roster) => roster.url === selectedFor(recordId).sourceUrl).siblings
      .map((sibling) => recordFor(sibling.recordId).recordIdentity);
    const scoped = html.renderedCatalogRecordHtmlProofScope({
      extractText: html.deriveCatalogRecordHtmlProofExtract({ captureBytes: pages[recordId].bytes }).toString("utf8"),
      captureBytes: pages[recordId].bytes,
      recordIdentity: record.recordIdentity, siblingRecordIdentities: siblings,
      competingRecordIdentities: html.catalogRecordHtmlProofCompetingIdentities(
        plan.records.map((candidate) => candidate.recordIdentity), record.recordIdentity.canonicalEntityId),
    });
    expect(scoped.errors).toEqual(code === null ? [] : [code]);
    expect(specFor(recordId)).toBeUndefined();
    expect(refusal(() => bind(pages[recordId].bytes, { target: recordId })).code).toBe("PILOT_PROOF_SPEC_MISSING");
  });
});

/** Build the rendered locator a declared term needs, exactly as the production builder does. */
function declaredLocator(recordId, fieldPath, scopeText) {
  const record = recordFor(recordId);
  const entry = specFor(recordId).assertions.find((candidate) => candidate.fieldPath === fieldPath);
  const assertion = record.requiredAssertions.find((candidate) => candidate.fieldPath === fieldPath);
  const fact = readPilotPageFact({ entry, assertion, scopeText, recordId });
  return html.buildCatalogRecordHtmlProofLocator({
    locatorVersion: 4, sourcePointer: fieldPath, ...fact.locatorInputs, recordIdentity: record.recordIdentity,
    siblingRecordIdentities: [], competingRecordIdentities: html.catalogRecordHtmlProofCompetingIdentities(
      plan.records.map((candidate) => candidate.recordIdentity), record.recordIdentity.canonicalEntityId),
  });
}
const declaredLocatorRefusal = (recordId, fieldPath, scopeText) => refusal(() => declaredLocator(recordId, fieldPath, scopeText)).message;
