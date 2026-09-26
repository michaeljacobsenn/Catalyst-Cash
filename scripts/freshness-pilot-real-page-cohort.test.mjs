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
//   * OnePay CashRewards World Mastercard: the page never prints the catalog's product name, only the
//     issuer's own ("OnePay CashRewards Mastercard", "OnePay CashRewards Card"); with the reader's
//     reviewed, source-bound alias (S3c) every required field binds through the production builder,
//     and the accepted reader verifies the signed anchor.
//   * AA MileUp, L.L.Bean, T-Mobile: every fact the page supports is authored and read, and the
//     record refuses on exactly the fields a named decision still owns (a boolean basis, the rewards
//     currency) — never on a guess. L.L.Bean's currency is read as Bean Bucks and refused as CHANGED
//     against the plan's CASH.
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
function bind(bytes, { target, spec = SPEC, page = pages[target], reader = html, finalUrl = page.retained.captures.at(-1).sourceUrl }) {
  const contentHash = sha256(bytes);
  const record = recordFor(target);
  return buildPilotAnchorReceiptBindings({
    html: reader, hashJson, plan, records: [record], proofSpec: spec,
    exported: { artifacts: [{ name: "captures/" + contentHash + ".bin", bytes }] },
    receipts: [{ sourceId: "cohort-source", sourceRole: "PRIMARY", sourceRegistryEntryHash: "a".repeat(64),
      requestedUrl: selectedFor(target).sourceUrl, finalUrl,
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
function authoredFacts(recordId, scopeText, { except = [] } = {}) {
  const record = recordFor(recordId);
  return Object.fromEntries(specFor(recordId).assertions
    .filter((entry) => ["ISSUER_STATED", "DERIVED_FROM_ISSUER_TEXT", "ISSUER_STATED_REVIEWED_ALIAS"].includes(entry.basis))
    .filter((entry) => !except.includes(entry.fieldPath))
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

describe("OnePay through the production anchor, the accepted reader and the compiler (TEST keys, historical instant)", () => {
  const RETRIEVED_AT = pages[ONEPAY].response.observedAt;
  let f, anchor;

  beforeAll(async () => {
    f = await createDisposableNativeRewards({ now: RETRIEVED_AT, snapshot: SNAPSHOT, parent: tmp, selected: [ONEPAY],
      realPages: { [ONEPAY]: pages[ONEPAY].bytes }, proofSpecRecords: SPEC.records,
      planFactory: async ({ hashJson: runtimeHash }) => projectPilotRecordWatchPlan({
        appPlan: await buildCatalogRecordWatchPlan({ generatedAt: RETRIEVED_AT }), cohort: pilotCohortFromManifest(MANIFEST),
        hashJson: runtimeHash, generatedAt: RETRIEVED_AT }).plan,
      recordExpiryOffsetsMs: { [ONEPAY]: 86_400_000 } });
    const published = await publishDisposableFullAttempt(f, { now: RETRIEVED_AT, retrievedAtFor: () => RETRIEVED_AT });
    const inputs = await disposableAnchorAssemblyInputs(f, { now: RETRIEVED_AT, published });
    anchor = await assemblePilotAnchorFromPublishedAttempt({ ...inputs, appSnapshotCommit: SNAPSHOT,
      signRecordJudge: await disposableRecordJudgeSigner(f, { attemptId: published.attempt.attemptId }) });
    if (!f.ledger.getMeta("governed_release_id")) f.ledger.setMeta("governed_release_id", inputs.releaseId);
  }, 300_000);

  afterAll(() => f?.cleanup());

  it("the accepted reader (record control, given the receipt's requested URL) verifies the alias-bound anchor", () => {
    const [binding] = anchor.bindings;
    expect(binding.recordId).toBe(ONEPAY);
    expect(binding.sources[0].url).toBe(selectedFor(ONEPAY).sourceUrl);
    expect(binding.sources[0].captureHash).toBe(sha256(pages[ONEPAY].bytes));
    expect(binding.assertions).toHaveLength(7);
    expect(JSON.parse(binding.assertions.find((assertion) => assertion.fieldPath === "/cardKey").locator).valueEncoding)
      .toBe("REVIEWED_IDENTITY_ALIAS");
    expect(anchor.verified.receiptProof.rawEvidenceNumerator).toBe(1);
  });

  it("the compiler prepares the record's binding, and the frozen v6 replay independently proves its consumer row", async () => {
    const capability = await intakeAuthenticatedNativeRewardsRelease({ nativeRuntimeRoot: f.runtimeRoot,
      releaseDirectory: anchor.directory, ledger: f.ledger, appSnapshotCommit: SNAPSHOT, asOf: RETRIEVED_AT });
    const compiled = await compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf: RETRIEVED_AT });
    const outcome = compiled.outcomes.find((candidate) => candidate.recordId === ONEPAY);
    expect(outcome).toEqual({ cardName: "OnePay CashRewards World Mastercard", reasonCodes: [], recordId: ONEPAY, runtimeBindingPrepared: true });
    // The consumer row rests on v6's own reading of the page (its claim set and identity proof), never on
    // the reader's alias: the alias only lets the record-proof path prove what the plan requires.
    const row = compiled.receipt.rows["OnePay CashRewards World Mastercard"];
    expect(Object.keys(compiled.receipt.rows)).toEqual(["OnePay CashRewards World Mastercard"]);
    expect(row).toMatchObject({ observedAt: RETRIEVED_AT, provedClaimIds: ["bonus:0:merchantBrand:0:walmart", "rate:catch-all"] });
    expect(row.recordEvidenceBinding.sources.map((source) => source.url)).toEqual([selectedFor(ONEPAY).sourceUrl]);
  });
});

// Review s3c-r2 N1: record control applies OnePay's alias only when the signed receipt was both requested from
// and finally served from the alias's source. The production builder applies the same rule and so refuses a
// redirected capture first; here a deliberately defective builder (labelled: it applies the alias whatever the
// receipt says) builds and signs the anchor, so only record control's own rule stands between it and acceptance.
describe("record control's own redirect rule, reached past a defective builder (TEST keys, historical instant)", () => {
  const RETRIEVED_AT = pages[ONEPAY].response.observedAt;
  const ONEPAY_URL = selectedFor(ONEPAY).sourceUrl;
  const defectiveBuilder = (reader) => ({ ...reader,
    renderedCatalogRecordHtmlProofScope: (input) => reader.renderedCatalogRecordHtmlProofScope({ ...input, sourceUrl: ONEPAY_URL }),
    buildCatalogRecordHtmlProofLocator: (input) => reader.buildCatalogRecordHtmlProofLocator({ ...input, sourceUrl: ONEPAY_URL }),
    resolveCatalogRecordHtmlProof: (input) => reader.resolveCatalogRecordHtmlProof({ ...input, sourceUrl: ONEPAY_URL }) });
  // The fixture's TEST transport, except that the signed receipt records the given final URL (same host).
  const redirectingTransport = (f, provenance, finalUrl) => ({ ...f.transport,
    documents: ({ source, sourceRegistryHash, attemptId, phase, retrievedAt, valuesByRole = {} }) => source.urls.map((sourceUrl) => {
      const captureBytes = Buffer.from(String(valuesByRole[sourceUrl.role]), "utf8");
      const mediaType = "text/html; charset=utf-8";
      const extraction = provenance.deriveWatcherTransportExtract({ captureBytes, captureKind: provenance.WATCHER_CAPTURE_KINDS.RAW_RESPONSE,
        mediaType, expectedContentType: sourceUrl.contentType, recipe: source.recipe });
      const persisted = provenance.persistWatcherTransportReceipt({ context: f.transport.context, stateRoot: f.stateRoot, source,
        sourceRegistryHash, sourceUrl, attemptId, phase, retrievedAt, requestedUrl: sourceUrl.url, finalUrl,
        redirectHosts: [new URL(finalUrl).hostname], transportMode: "http", httpStatus: 200, mediaType,
        transportMetadata: { cacheOutcome: "MISS_STORED", conditionalRequest: false, revalidationStatus: null, attempts: 1, retryCount: 0,
          retryDelayMs: 0, retryEvents: [] },
        captureKind: provenance.WATCHER_CAPTURE_KINDS.RAW_RESPONSE, captureBytes, extraction, selectorRef: null, selectorSet: [] });
      if (!persisted.available) throw new Error(persisted.reasonCode || "TEST_TRANSPORT_PROVENANCE_FAILED");
      return { role: sourceUrl.role, phase, contentHash: persisted.extractReference.contentHash, objectHash: persisted.extractReference.objectHash,
        byteLength: persisted.extractReference.byteLength, retrievedAt, selectorRef: null, captureKind: provenance.WATCHER_CAPTURE_KINDS.RAW_RESPONSE,
        rawContentHash: persisted.rawReference.contentHash, rawObjectHash: persisted.rawReference.objectHash,
        rawByteLength: persisted.rawReference.byteLength, extractAlgorithm: extraction.algorithm, extractContractHash: extraction.contractHash,
        automaticBindingEligible: persisted.automaticBindingEligible, provenanceDebtReason: persisted.reasonCode,
        receiptContentHash: persisted.receiptReference.contentHash, receiptObjectHash: persisted.receiptReference.objectHash,
        receiptByteLength: persisted.receiptReference.byteLength, receiptCanonicalHash: persisted.receipt.receiptCanonicalHash,
        receiptSchemaHash: persisted.receipt.schemaHash, signerFingerprint: persisted.receipt.signer.keyFingerprint,
        trustStoreCanonicalHash: persisted.receipt.signer.trustStoreCanonicalHash };
    }) });
  async function anchorThroughDefectiveBuilder(finalUrl) {
    const f = await createDisposableNativeRewards({ now: RETRIEVED_AT, snapshot: SNAPSHOT, parent: tmp, selected: [ONEPAY],
      realPages: { [ONEPAY]: pages[ONEPAY].bytes }, proofSpecRecords: SPEC.records,
      planFactory: async ({ hashJson: runtimeHash }) => projectPilotRecordWatchPlan({
        appPlan: await buildCatalogRecordWatchPlan({ generatedAt: RETRIEVED_AT }), cohort: pilotCohortFromManifest(MANIFEST),
        hashJson: runtimeHash, generatedAt: RETRIEVED_AT }).plan,
      recordExpiryOffsetsMs: { [ONEPAY]: 86_400_000 } });
    try {
      const provenance = await f.native("lib/watcher-transport-provenance.mjs");
      const published = await publishDisposableFullAttempt({ ...f, transport: redirectingTransport(f, provenance, finalUrl) },
        { now: RETRIEVED_AT, retrievedAtFor: () => RETRIEVED_AT });
      const inputs = await disposableAnchorAssemblyInputs(f, { now: RETRIEVED_AT, published });
      const anchor = await assemblePilotAnchorFromPublishedAttempt({ ...inputs, html: defectiveBuilder(inputs.html), appSnapshotCommit: SNAPSHOT,
        signRecordJudge: await disposableRecordJudgeSigner(f, { attemptId: published.attempt.attemptId }) });
      return { anchor };
    } catch (error) {
      return { error };
    } finally { f.cleanup(); }
  }

  it("positive control: the same defective builder over an unredirected capture is accepted (the wrapper alone changes nothing)", async () => {
    const { anchor, error } = await anchorThroughDefectiveBuilder(ONEPAY_URL);
    expect(error).toBeUndefined();
    expect(anchor.bindings[0].sources[0]).toMatchObject({ url: ONEPAY_URL, finalUrl: ONEPAY_URL });
    expect(anchor.verified.receiptProof.rawEvidenceNumerator).toBe(1);
  }, 300_000);

  it("a signed receipt redirected on the same host is refused by record control itself, not by the builder", async () => {
    const redirected = "https://www.onepay.com/walmart-spend-card";
    const { anchor, error } = await anchorThroughDefectiveBuilder(redirected);
    expect(anchor).toBeUndefined();
    expect(String(error?.message)).toContain("record receipt HTML locator proof is invalid: SOURCE_LOCATOR_IDENTITY_ALIAS_BINDING_MISMATCH");
  }, 300_000);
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

  it("L.L.Bean Mastercard: name, brand and rates bind; the currency is read as Bean Bucks and refused as CHANGED against CASH", () => {
    const text = dedicatedText(LLBEAN);
    expect(authoredFacts(LLBEAN, text, { except: ["/currency"] })).toEqual({
      "/bonusRules/0/merchantBrands/0": ["L.L.Bean", "5% at L.L.Bean, 2% at restaurants, 1% all other purchases."],
      "/bonusRules/0/multiplier": ["5", "5% at L.L.Bean, 2% at restaurants, 1% all other purchases."],
      "/cardKey": ["L.L.Bean Mastercard", "At L.L.Bean upon approval with the L.L.Bean Mastercard ."],
      "/catch-all": ["1", "5% at L.L.Bean, 2% at restaurants, 1% all other purchases."],
      "/dining": ["2", "5% at L.L.Bean, 2% at restaurants, 1% all other purchases."],
    });
    // The page's currency is its own restricted program, never cash: the record refuses as a material
    // change until the catalog row carries the program's token (a catalog decision, not a reader one).
    const error = refusal(() => bind(pages[LLBEAN].bytes, { target: LLBEAN }));
    expect([error.code, error.fieldPath, error.observed, error.expected])
      .toEqual(["PILOT_PROOF_FACT_CHANGED", "/currency", JSON.stringify("LLBEAN_BEAN_BUCKS"), JSON.stringify("CASH")]);
    expect(count(text.toLowerCase(), "cash back")).toBe(0);
    expect(count(text, "Earn Bean Bucks everywhere you shop")).toBe(3);
    expect(text).toContain("Earn Bean Bucks at L.L.Bean and everywhere Mastercard is accepted");
    expect(text).toContain("1 Bean Buck = $1 savings on your future L.L.Bean purchases");
    // The reader, not the spec, decides which issuer wording may stand for one of our tokens: "L.L.Bean"
    // is now reviewed for merchant brands (as "Costco" is), and "Bean Bucks" is never CASH.
    expect(typeof declaredLocator(BUSINESS, "/bonusRules/0/merchantBrands/0", dedicatedText(BUSINESS))).toBe("string");
    expect(typeof declaredLocator(LLBEAN, "/bonusRules/0/merchantBrands/0", text)).toBe("string");
    const spec = structuredClone(SPEC);
    specFor(LLBEAN, spec).assertions.find((entry) => entry.fieldPath === "/currency").renderings = { "Bean Bucks": "CASH" };
    // A spec that mapped Bean Bucks to CASH would read, and the reader still refuses to build it.
    const cash = refusal(() => bind(pages[LLBEAN].bytes, { target: LLBEAN, spec: validatePilotProofSpec(spec) }));
    expect(cash.message).toMatch(/rendered locator is invalid/u);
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

  it("OnePay: the page never prints the catalog's product name; the reviewed, source-bound alias binds every field", () => {
    const text = dedicatedText(ONEPAY);
    expect(authoredFacts(ONEPAY, text)).toEqual({
      "/bonusRules/0/merchantBrands/0": ["Walmart", "earns unlimited 3% cash back at Walmart (and 5% cash back for Walmart+ members)"],
      "/bonusRules/0/multiplier": ["3", "Walmart+ members earn unlimited 5% cash back at Walmart, non-members earn 3% cash back."],
      "/cardKey": ["OnePay CashRewards Mastercard",
        "The OnePay CashRewards Mastercard is issued by Synchrony Bank pursuant to a license by Mastercard International Incorporated."],
      "/catch-all": ["1.5", "After your first 90 days, earn 1.5% cash back everywhere else."],
      "/currency": ["cash back", "It also earns 1.5% cash back on all other purchases, everywhere Mastercard is accepted."],
    });
    expect(count(text, "OnePay CashRewards World Mastercard")).toBe(0);
    expect(count(text, "OnePay CashRewards Card")).toBeGreaterThan(5);
    const { bindings, resolutions } = bind(pages[ONEPAY].bytes, { target: ONEPAY });
    expect(bindings[0].assertions.map((assertion) => assertion.fieldPath))
      .toEqual(recordFor(ONEPAY).requiredAssertions.map((assertion) => assertion.fieldPath));
    const cardKey = bindings[0].assertions.find((assertion) => assertion.fieldPath === "/cardKey");
    expect(JSON.parse(cardKey.locator)).toMatchObject({ locatorVersion: 5, valueEncoding: "REVIEWED_IDENTITY_ALIAS",
      valueText: "OnePay CashRewards Mastercard", declaredValue: "OnePay CashRewards World Mastercard",
      identityAliasBindings: [{ fieldPath: "/cardKey", sourceUrl: selectedFor(ONEPAY).sourceUrl }] });
    // Every locator of the record carries the binding, not only the name's.
    expect(bindings[0].assertions.filter((assertion) => JSON.parse(assertion.locator).kind === "SOURCE_VISIBLE_STRUCTURAL_SCOPE")
      .every((assertion) => JSON.parse(assertion.locator).identityAliasBindings.length === 1)).toBe(true);
    expect(resolutions[0].facts.find((fact) => fact.fieldPath === "/cardKey").basis).toBe("ISSUER_STATED_REVIEWED_ALIAS");
    // Printed wording read as an exact string never proves the catalog name: the issuer's formal name is
    // a different string, and the question form names a second OnePay credit product too.
    const spec = structuredClone(SPEC);
    Object.assign(specFor(ONEPAY, spec).assertions.find((entry) => entry.fieldPath === "/cardKey"), { basis: "ISSUER_STATED", encoding: "EXACT_STRING" });
    delete specFor(ONEPAY, spec).assertions.find((entry) => entry.fieldPath === "/cardKey").aliases;
    const exact = refusal(() => bind(pages[ONEPAY].bytes, { target: ONEPAY, spec: validatePilotProofSpec(spec) }));
    expect([exact.code, exact.fieldPath]).toEqual(["PILOT_PROOF_FACT_CHANGED", "/cardKey"]);
    expect(exact.observed).not.toBe(JSON.stringify("OnePay CashRewards World Mastercard"));
    const question = { fieldPath: "/cardKey", basis: "ISSUER_STATED", encoding: "EXACT_STRING", templates: ["What is the {value}?"] };
    const fact = refusal(() => readPilotPageFact({ entry: question,
      assertion: recordFor(ONEPAY).requiredAssertions.find((candidate) => candidate.fieldPath === "/cardKey"), scopeText: text, recordId: ONEPAY }));
    expect([fact.code, fact.observed]).toEqual(["PILOT_PROOF_FACT_CONTRADICTORY",
      [JSON.stringify("OnePay CashRewards Card"), JSON.stringify("OnePay Walmart Spend Card")]]);
    // A spec alias the reader has not reviewed for this record is refused by the reader, not trusted from the spec.
    const unreviewed = structuredClone(SPEC);
    specFor(ONEPAY, unreviewed).assertions.find((entry) => entry.fieldPath === "/cardKey").aliases = { "OnePay Card": "OnePay CashRewards World Mastercard" };
    specFor(ONEPAY, unreviewed).assertions.find((entry) => entry.fieldPath === "/cardKey").templates = ["When you apply for a {value}, you will first be considered"];
    expect(text).toContain("When you apply for a OnePay Card, you will first be considered");
    const notReviewed = refusal(() => bind(pages[ONEPAY].bytes, { target: ONEPAY, spec: validatePilotProofSpec(unreviewed) }));
    expect(notReviewed.message).toMatch(/rendered locator is invalid/u);
  });

  it("no plan identity's name overlaps a reviewed alias or competing product (a new catalog card that did would refuse every page)", () => {
    // Review s3c-r2 N2: the reader refuses when a reviewed name overlaps another rival's name, whatever the page says.
    // This keeps the catalog from reaching that state unnoticed.
    const table = html.catalogRecordHtmlProofReviewedIdentityAliases();
    expect(table).not.toBeNull();
    const words = (value) => ` ${value.toLowerCase()} `;
    for (const entry of table) {
      for (const name of [...entry.aliases, ...entry.competingProducts.flat()]) {
        const overlapping = plan.records.filter((record) => record.recordIdentity?.canonicalEntityId !== entry.canonicalEntityId)
          .flatMap((record) => (record.recordIdentity?.scopeAnchorFields || []).map((anchor) => String(anchor.value)))
          .filter((value) => words(value).includes(words(name)) || words(name).includes(words(value)));
        expect(overlapping, name).toEqual([]);
      }
    }
  });

  it("OnePay: a capture redirected away from the reviewed source applies no alias, even on the same host", () => {
    const error = refusal(() => bind(pages[ONEPAY].bytes, { target: ONEPAY, finalUrl: "https://www.onepay.com/walmart-spend-card" }));
    expect([error.code, error.errors]).toEqual(["ANCHOR_RECORD_IDENTITY_UNRESOLVED", ["SOURCE_LOCATOR_SCOPE_ANCHOR_UNRESOLVED"]]);
  });

  it("OnePay: a capture filed under any other source applies no alias and refuses", () => {
    const record = recordFor(ONEPAY);
    const scoped = html.renderedCatalogRecordHtmlProofScope({ extractText: html.deriveCatalogRecordHtmlProofExtract({ captureBytes: pages[ONEPAY].bytes }).toString("utf8"),
      captureBytes: pages[ONEPAY].bytes, recordIdentity: record.recordIdentity, siblingRecordIdentities: [],
      competingRecordIdentities: html.catalogRecordHtmlProofCompetingIdentities(plan.records.map((candidate) => candidate.recordIdentity), record.recordIdentity.canonicalEntityId),
      sourceUrl: "https://www.onepay.com/" });
    expect(scoped.errors).toEqual(["SOURCE_LOCATOR_SCOPE_ANCHOR_UNRESOLVED"]);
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
    locatorVersion: 5, sourcePointer: fieldPath, ...fact.locatorInputs, recordIdentity: record.recordIdentity,
    siblingRecordIdentities: [], competingRecordIdentities: html.catalogRecordHtmlProofCompetingIdentities(
      plan.records.map((candidate) => candidate.recordIdentity), record.recordIdentity.canonicalEntityId),
  });
}
const declaredLocatorRefusal = (recordId, fieldPath, scopeText) => refusal(() => declaredLocator(recordId, fieldPath, scopeText)).message;
