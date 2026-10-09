// One cohort record proven from an authentic issuer page, end to end.
//
// The page is Citi's Costco Anywhere Visa Card by Citi, retained 2026-09-12T02:08:12.949Z (after a 301 at .887Z) by the
// accounted release-evidence acquisition (`real-source-evidence-20260910/release-evidence-package/
// capture-7.json`, copied verbatim into test fixtures and pinned by the pilot manifest). It is
// historical evidence: every TEST instant below is its own retrieval time, so nothing here is
// relabelled as fresh. Mutations are applied only to copies and are named as mutations.
//
// What is real: the page bytes, the catalog plan projected by production code, the reviewed proof
// spec, the production anchor builder, the accepted reader (archive + the pinned rendered-proof
// patch), and the compiler with its independent v5 replay of the same bytes. What is TEST: the
// transport receipt signer and its clock, the official-host and record-judge keys, and the ledger.
// Also TEST: source registration uses the fixture's own candidate page (no issuer page carries the
// scope marker the registration gateway requires), the fixture records the FULL observation's
// watcher fact bindings as satisfied, and the TEST receipt records no redirect although the real
// Costco capture went through a 301 (its requested URL is what the record's /source proves).
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runHistoricalNativeCashControl } from "./test-helpers/historical-native-cash-control.mjs";
import { buildCurrentPilotTestPlan } from "./test-helpers/current-pilot-test-cohort.mjs";
import { getRewardsEvidenceFreshnessFailure, validateRewardsEvidenceReceipt } from "../src/modules/rewardsEvidenceRuntime.js";
import { buildPilotAnchorReceiptBindings } from "./freshness-pilot-anchor-build.mjs";
import { assemblePilotScopedRecordRelease, writePilotScopedRecordRelease } from "./freshness-pilot-record-release.mjs";
import { validatePilotProofSpec } from "./freshness-pilot-proof-spec.mjs";
import { applyRecordProofRenderedPatch } from "./runtime-patches/record-proof-rendered.mjs";
import { applySourceVisibleHtmlLayer } from "./runtime-patches/source-visible-html-layer.mjs";
import { applyPilotRealPageRegistrationPatch } from "./runtime-patches/pilot-real-page-registration-package.mjs";
import {
  buildNativeRewardsBridgeCandidate, compileAuthenticatedNativeRewardsConsumerReceipt, intakeAuthenticatedNativeRewardsRelease,
} from "./rewards-native-record-consumer-compiler.mjs";
import {
  createDisposableNativeRewards, disposableAnchorAssemblyInputs, disposableRecordJudgeSigner, prepareDisposableNativeRegistry,
  publishDisposableFullAttempt,
} from "./test-helpers/disposable-native-rewards.mjs";
import { assemblePilotAnchorFromPublishedAttempt } from "./freshness-pilot-anchor-build.mjs";
import { layGovernedRegistrationBase } from "./test-helpers/governed-pilot-release.mjs";

const RECORD_ID = "rewards-card:costco-anywhere-visa-card-by-citi";
const RETRIEVED_AT = "2026-09-12T02:08:12.949Z";
const SNAPSHOT = "e".repeat(40);
const MANIFEST = JSON.parse(fs.readFileSync("catalog/option-b-pilot-manifest.json", "utf8"));
const SPEC = validatePilotProofSpec(JSON.parse(fs.readFileSync("catalog/pilot-record-proof-spec.json", "utf8")));
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

function retainedPage(name) {
  const packageBytes = fs.readFileSync(path.join("scripts/test-fixtures/retained-evidence", name));
  const retained = JSON.parse(packageBytes);
  const response = retained.captures.find((capture) => capture.status === 200);
  return { packageBytes, retained, response, bytes: Buffer.from(response.bodyBase64, "base64") };
}

const personal = retainedPage("costco-anywhere-visa-capture-7.json");
const business = retainedPage("costco-anywhere-visa-business-capture-6.json");
const selected = MANIFEST.selectedRecords.find((row) => row.recordId === RECORD_ID);

// The production order (G1-R): a governed registration base (G2a) before any registration.
const governedBase = (probe, now = probe.ledger.clock().toISOString()) => layGovernedRegistrationBase(probe, { snapshot: SNAPSHOT, now });

let tmp, html, hashJson, plan, record, productionGateway;

beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pilot-real-page-")));
  const runtime = path.join(tmp, "runtime");
  for (const [name, encoded] of JSON.parse(zlib.gunzipSync(fs.readFileSync("scripts/runtime-patches/base-runtime.json.gz")))) {
    fs.mkdirSync(path.dirname(path.join(runtime, name)), { recursive: true });
    fs.writeFileSync(path.join(runtime, name), Buffer.from(encoded, "base64"));
  }
  applyRecordProofRenderedPatch(runtime);
  await applySourceVisibleHtmlLayer(runtime);
  const productionRuntime = path.join(tmp, "production-verifier");
  fs.cpSync(runtime, productionRuntime, { recursive: true });
  await applyPilotRealPageRegistrationPatch(productionRuntime);
  productionGateway = await import(pathToFileURL(path.join(productionRuntime, "lib/proposal-gateway.mjs")).href);
  html = await import(pathToFileURL(path.join(runtime, "lib/catalog-record-html-proof.mjs")).href);
  hashJson = (await import(pathToFileURL(path.join(runtime, "lib/control-plane.mjs")).href)).hashJson;
  plan = await buildCurrentPilotTestPlan({ generatedAt: RETRIEVED_AT, hashJson });
  record = plan.records.find((candidate) => candidate.recordId === RECORD_ID);
}, 180_000);

afterAll(() => { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

/** The production builder over one capture, with only the receipt's own fields supplied. */
function bind(bytes, { spec = SPEC, target = record } = {}) {
  const contentHash = sha256(bytes);
  const url = selected.sourceUrl;
  return buildPilotAnchorReceiptBindings({
    html, hashJson, plan, records: [target], proofSpec: spec,
    exported: { artifacts: [{ name: "captures/" + contentHash + ".bin", bytes }] },
    receipts: [{ sourceId: "costco-source", sourceRole: "PRIMARY", sourceRegistryEntryHash: "a".repeat(64), requestedUrl: url,
      finalUrl: personal.retained.captures.at(-1).sourceUrl, capture: { contentHash, kind: "WATCHER_RAW_RESPONSE_BYTES" },
      mediaTypeEssence: "text/html", receiptCanonicalHash: "b".repeat(64), retrievedAt: RETRIEVED_AT, redirectHosts: ["citi.com"] }],
    approvalSetBySourceId: new Map([["costco-source", { approvalSetCanonicalHash: "c".repeat(64) }]]),
    sourceIdForRecord: () => "costco-source",
  });
}

const mutated = (edit) => Buffer.from(edit(personal.bytes.toString("utf8")));
// The reviewed spec entry for the record under test, found by identity rather than position.
const specFor = (spec, recordId = RECORD_ID) => spec.records.find((entry) => entry.recordId === recordId);
const refusal = (fn) => { try { fn(); } catch (error) { return error; } throw new Error("expected a refusal"); };

describe("the inputs are the authentic retained bytes the manifest pins", () => {
  it("matches the manifest's package and wire hashes, with the redirect it was captured through", () => {
    expect(sha256(personal.packageBytes)).toBe(selected.retainedPreparation.retainedPackageBytesHash);
    expect(sha256(personal.bytes)).toBe(selected.retainedPreparation.wireResponseHash);
    expect(personal.retained.captures.map((capture) => [capture.status, capture.sourceUrl])).toEqual([
      [301, "https://www.citi.com/credit-cards/citi-costco-anywhere-visa-credit-card"],
      [200, "https://www.citi.com/credit-cards/costco-anywhere-visa-card"],
    ]);
    expect(personal.response.observedAt).toBe(RETRIEVED_AT);
    const spec = SPEC.records.find((entry) => entry.recordId === RECORD_ID);
    expect(spec.authoredAgainst.rawSha256).toBe(sha256(personal.bytes));
  });

  it("projects the record as a dedicated source whose identity is the card's name alone", () => {
    expect(record.watchState).toBe("DETERMINISTIC_EXTRACTION_READY");
    expect(record.sourceSiblingRosters.find((roster) => roster.url === selected.sourceUrl).siblings).toEqual([]);
    expect(record.recordIdentity.scopeAnchorFields.map((anchor) => [anchor.fieldPath, anchor.value]))
      .toEqual([["/cardKey", "Costco Anywhere Visa Card by Citi"]]);
  });
});

describe("every required fact is read from the issuer's own wording", () => {
  it("binds all fifteen required fields, each on its declared basis, with the exact sentence it came from", () => {
    const { bindings, resolutions } = bind(personal.bytes);
    expect(bindings).toHaveLength(1);
    expect(bindings[0].assertions.map((assertion) => assertion.fieldPath)).toEqual(record.requiredAssertions.map((a) => a.fieldPath));
    const facts = Object.fromEntries(resolutions[0].facts.map((fact) => [fact.fieldPath, fact]));
    const read = (field) => [facts[field].basis, facts[field].valueText, facts[field].context];
    expect(read("/gas")).toEqual(["ISSUER_STATED", "4",
      "4% cash back on other eligible gas and electric vehicle (EV) charging purchases worldwide"]);
    expect(read("/caps/gas")).toEqual(["ISSUER_STATED", "7,000",
      "for the first $7,000 per year in combined Costco and other eligible gas"]);
    expect(read("/bonusRules/0/multiplier")).toEqual(["ISSUER_STATED", "5",
      "5% cash back on gas purchased at Costco warehouse locations worldwide."]);
    expect(read("/bonusRules/1/merchantBrands/0")).toEqual(["DERIVED_FROM_ISSUER_TEXT", "Costco",
      "2% cash back on all other purchases from Costco and Costco.com"]);
    expect(read("/currency")).toEqual(["DERIVED_FROM_ISSUER_TEXT", "cash back",
      "1% cash back on all other purchases, including non-qualifying purchases listed above."]);
    expect(read("/cardKey")).toEqual(["ISSUER_STATED", "Costco Anywhere Visa Card by Citi",
      "Cash back earned from your Costco Anywhere Visa Card by Citi will be provided as an annual credit card reward certificate"]);
    // Two statements of the cap on the page agree; both were read.
    expect(facts["/caps/gas"].statements).toBe(2);
    expect(facts["/gas"].templatesMatched).toBe(2);
    expect(facts["/source"]).toEqual({ fieldPath: "/source", basis: "TRANSPORT_RECEIPT", target: "REQUESTED_URL" });
  });

  it("keeps our review date as internal metadata: never read from the page, never a page locator", () => {
    const { bindings, resolutions } = bind(personal.bytes);
    const reviewed = bindings[0].assertions.find((assertion) => assertion.fieldPath === "/lastReviewed");
    expect(JSON.parse(reviewed.locator)).toEqual({ kind: "INTERNAL_RECORD_METADATA", metadataClass: "INTERNAL_REVIEW_DATE",
      sourcePointer: "/lastReviewed" });
    expect(resolutions[0].facts.find((fact) => fact.fieldPath === "/lastReviewed")).toEqual({ fieldPath: "/lastReviewed",
      basis: "INTERNAL_REVIEW_METADATA" });
    const spec = structuredClone(SPEC);
    specFor(spec).assertions.find((entry) => entry.fieldPath === "/lastReviewed").basis = "ISSUER_STATED";
    Object.assign(specFor(spec).assertions.find((entry) => entry.fieldPath === "/lastReviewed"),
      { encoding: "EXACT_STRING", templates: ["Reviewed {value} today"] });
    expect(refusal(() => bind(personal.bytes, { spec: validatePilotProofSpec(spec) })).code).toBe("PILOT_PROOF_SPEC_BASIS_NOT_ALLOWED");
  });

  it("accepts the card's name repeated across its own page instead of assuming it appears once", () => {
    const scope = html.presentationNormalizedCatalogRecordHtmlProofText(
      html.deriveCatalogRecordHtmlProofExtract({ captureBytes: personal.bytes }).toString("utf8"));
    expect(scope.split("Costco Anywhere Visa Card by Citi").length - 1).toBeGreaterThanOrEqual(20);
    expect(bind(personal.bytes).bindings).toHaveLength(1);
  });
});

describe("unsupported, ambiguous, missing, contradictory and changed evidence is refused before anything is signed", () => {
  it("refuses the personal card on the Business card's page, which names it once in a cross-sell", () => {
    const error = refusal(() => bind(business.bytes));
    expect(error.code).toBe("ANCHOR_RECORD_IDENTITY_UNRESOLVED");
    expect(error.errors).toEqual(["SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT"]);
  });

  it("refuses a page on which the card is not named at all", () => {
    const error = refusal(() => bind(mutated((page) => page.replaceAll(/Costco Anywhere Visa(<sup>)?(&reg;|®)?(<\/sup>)? Card by Citi/giu, "the card"))));
    expect(error.code).toBe("ANCHOR_RECORD_IDENTITY_UNRESOLVED");
    expect(error.errors).toEqual(["SOURCE_LOCATOR_SCOPE_ANCHOR_UNRESOLVED"]);
  });

  it("refuses a fact whose statement is gone (mutation: the gas earn sentence removed)", () => {
    const error = refusal(() => bind(mutated((page) => page.replaceAll("<strong>4% cash back </strong>on other eligible gas", "<strong>Earn </strong>on other eligible gas"))));
    expect([error.code, error.fieldPath]).toEqual(["PILOT_PROOF_FACT_MISSING", "/gas"]);
  });

  it("refuses two statements that disagree (mutation: one cap statement says $8,000)", () => {
    const error = refusal(() => bind(mutated((page) => page.replace("combined $7,000 spend", "combined $8,000 spend"))));
    expect([error.code, error.fieldPath, error.observed]).toEqual(["PILOT_PROOF_FACT_CONTRADICTORY", "/caps/gas", ["7000", "8000"]]);
  });

  it("detects a material change and reports both values (mutation: 4% becomes 3% everywhere)", () => {
    const error = refusal(() => bind(mutated((page) => page.replaceAll("<strong>4% cash back </strong>on other eligible gas", "<strong>3% cash back </strong>on other eligible gas")
      .replaceAll("5% and 4% earn", "5% and 3% earn"))));
    expect([error.code, error.fieldPath, error.observed, error.expected]).toEqual(["PILOT_PROOF_FACT_CHANGED", "/gas", "3", "4"]);
  });

  it("refuses a spec that calls this dedicated page a shared listing", () => {
    const spec = structuredClone(SPEC);
    spec.records.find((entry) => entry.recordId === RECORD_ID).pageShape = "SHARED";
    expect(refusal(() => bind(personal.bytes, { spec: validatePilotProofSpec(spec) })).code).toBe("PILOT_PROOF_SPEC_PAGE_SHAPE_MISMATCH");
  });

  it("refuses a page that names the card only in capitals (mutation: every exact-case mention removed)", () => {
    const error = refusal(() => bind(mutated((page) => page.replaceAll(/Costco Anywhere Visa(<sup>)?(&reg;|®)?(<\/sup>)? Card by Citi/gu, "the card"))));
    expect([error.code, error.errors]).toEqual(["ANCHOR_RECORD_IDENTITY_UNRESOLVED", ["SOURCE_LOCATOR_SCOPE_ANCHOR_UNRESOLVED"]]);
  });

  it("refuses a record with no reviewed spec, and a spec that does not cover the record's fields", () => {
    const unrelated = structuredClone(SPEC);
    specFor(unrelated).recordId = "rewards-card:some-other-card";
    expect(refusal(() => bind(personal.bytes, { spec: validatePilotProofSpec(unrelated) })).code).toBe("PILOT_PROOF_SPEC_MISSING");
    const spec = structuredClone(SPEC);
    specFor(spec).assertions = specFor(spec).assertions.filter((entry) => entry.fieldPath !== "/travel");
    expect(refusal(() => bind(personal.bytes, { spec: validatePilotProofSpec(spec) })).code).toBe("PILOT_PROOF_SPEC_INCOMPLETE");
  });

  it("never derives a monetary number from a declared term", () => {
    const spec = structuredClone(SPEC);
    Object.assign(specFor(spec).assertions.find((entry) => entry.fieldPath === "/gas"),
      { basis: "DERIVED_FROM_ISSUER_TEXT", encoding: "DECLARED_TERM", renderings: { four: "four" } });
    expect(refusal(() => bind(personal.bytes, { spec: validatePilotProofSpec(spec) })).code).toBe("PILOT_PROOF_SPEC_BASIS_NOT_ALLOWED");
  });
});

describe("through the production anchor, the accepted reader and the compiler (TEST keys, historical instants)", () => {
  // PayPal's retained page (capture-11, 2026-09-12T02:08:15.601Z) rides beside Costco so the
  // compiler half is shown on a record the compiler is allowed to serve: both Costco records
  // are held by an existing, reviewed policy debt until a fresh record-bound proof exists.
  const PAYPAL_ID = "rewards-card:paypal-cashback-mastercard";
  const paypal = retainedPage("paypal-cashback-capture-11.json");
  const retrievedAt = { [selected.sourceUrl]: RETRIEVED_AT, [paypal.response.sourceUrl]: paypal.response.observedAt };
  const LATEST = paypal.response.observedAt;
  let f, published, inputs, anchor;

  beforeAll(async () => {
    expect(sha256(paypal.packageBytes)).toBe(MANIFEST.selectedRecords.find((row) => row.recordId === PAYPAL_ID)
      .retainedPreparation.retainedPackageBytesHash);
    f = await createDisposableNativeRewards({ now: RETRIEVED_AT, snapshot: SNAPSHOT, parent: tmp, selected: [RECORD_ID, PAYPAL_ID],
      realPages: { [RECORD_ID]: personal.bytes, [PAYPAL_ID]: paypal.bytes }, proofSpecRecords: SPEC.records,
      planFactory: async ({ hashJson: runtimeHash }) => await buildCurrentPilotTestPlan({ generatedAt: RETRIEVED_AT, hashJson: runtimeHash }),
      recordExpiryOffsetsMs: { [RECORD_ID]: 86_400_000, [PAYPAL_ID]: 86_400_000 } });
    published = await publishDisposableFullAttempt(f, { now: RETRIEVED_AT, retrievedAtFor: (source) => retrievedAt[source.urls[0].url] });
    inputs = await disposableAnchorAssemblyInputs(f, { now: LATEST, published });
    anchor = await assemblePilotAnchorFromPublishedAttempt({ ...inputs, appSnapshotCommit: SNAPSHOT,
      signRecordJudge: await disposableRecordJudgeSigner(f, { attemptId: published.attempt.attemptId }) });
    if (!f.ledger.getMeta("governed_release_id")) f.ledger.setMeta("governed_release_id", inputs.releaseId);
  }, 300_000);

  afterAll(() => f?.cleanup());

  it("the reviewed gateway registers authentic PayPal bytes and feeds the builder, reader and compiler under TEST provenance", async () => {
    const probe = await createDisposableNativeRewards({ now: LATEST, snapshot: SNAPSHOT, parent: tmp,
      selected: [PAYPAL_ID], registrationPages: { [PAYPAL_ID]: paypal.bytes },
      realPages: { [PAYPAL_ID]: paypal.bytes }, proofSpecRecords: SPEC.records,
      planFactory: async ({ hashJson: runtimeHash }) => await buildCurrentPilotTestPlan({ generatedAt: LATEST, hashJson: runtimeHash }) });
    try {
      await governedBase(probe);
      const registered = await prepareDisposableNativeRegistry(probe, LATEST);
      expect(registered.sets).toHaveLength(1);
      expect(probe.ledger.sourceSnapshot(probe.sources[0].sourceId)?.active).toBe(true);
      const attempt = await publishDisposableFullAttempt(probe, { now: LATEST, authority: registered,
        retrievedAtFor: () => paypal.response.observedAt });
      const assembly = await disposableAnchorAssemblyInputs(probe, { now: LATEST, published: attempt });
      const realAnchor = await assemblePilotAnchorFromPublishedAttempt({ ...assembly,
        appSnapshotCommit: SNAPSHOT, signRecordJudge: await disposableRecordJudgeSigner(probe,
          { attemptId: attempt.attempt.attemptId }) });
      if (!probe.ledger.getMeta("governed_release_id")) probe.ledger.setMeta("governed_release_id", assembly.releaseId);
      const capability = await intakeAuthenticatedNativeRewardsRelease({ nativeRuntimeRoot: probe.runtimeRoot,
        releaseDirectory: realAnchor.directory, ledger: probe.ledger, appSnapshotCommit: SNAPSHOT, asOf: LATEST });
      const compiled = await compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf: LATEST });
      expect(compiled.receipt.rows["PayPal Cashback Mastercard"]?.provedClaimIds).toEqual(["rate:catch-all"]);
      expect(realAnchor.bindings[0].sources[0].captureHash).toBe(sha256(paypal.bytes));
    } finally { probe.cleanup(); }
  }, 180_000);

  it("captured the authentic bytes unchanged, at their own retrieval instants, and the accepted reader verified the signed anchor", () => {
    const byRecord = Object.fromEntries(anchor.bindings.map((binding) => [binding.recordId, binding]));
    expect(byRecord[RECORD_ID].sources[0].captureHash).toBe(sha256(personal.bytes));
    expect(byRecord[PAYPAL_ID].sources[0].captureHash).toBe(sha256(paypal.bytes));
    expect(byRecord[RECORD_ID].observedAt).toBe(RETRIEVED_AT);
    expect(byRecord[PAYPAL_ID].observedAt).toBe(LATEST);
    expect(anchor.verified.receiptProof.rawEvidenceNumerator).toBe(2);
    expect(byRecord[RECORD_ID].assertions).toHaveLength(15);
    expect(byRecord[PAYPAL_ID].assertions).toHaveLength(5);
  });

  it.each([
    ["wrong card on the PayPal host", "GATEWAY_BINDING_MISMATCH", { mutateRegistrationPacket: (packet) => {
      packet.findings[0].factId = "rewards-card:some-other-paypal-card";
    } }],
    ["altered reviewed manifest digest", "REGISTRATION_POLICY_MISMATCH", { mutateRegistrationPacket: (packet) => {
      packet.registrationPolicyHash = "0".repeat(64);
    } }],
    ["mismatched record and source fact", "GATEWAY_BINDING_MISMATCH", { mutateRegistrationPacket: (packet) => {
      packet.mutation.source.facts[0].factId = "rewards-card:some-other-paypal-card";
    } }],
    ["a receipt naming an unapproved redirect destination (refused first by the exact-package check)", "TEST_REPLAY_PACKAGE_MISMATCH", { mutateRegistrationReceipt: (receipt) => {
      receipt.finalUrl = "https://unreviewed.example/paypal-card";
      receipt.finalHost = "unreviewed.example";
      receipt.redirectHosts.push("unreviewed.example");
    } }],
    ["altered HTML without the product identity (refused first by the exact-package check)", "TEST_REPLAY_PACKAGE_MISMATCH", { mutateRegistrationBytes: (bytes) =>
      Buffer.from(bytes.toString("utf8").replaceAll("PayPal Cashback Mastercard", "a different card")) }],
    ["a rival product appended to the page (refused first by the exact-package check)", "TEST_REPLAY_PACKAGE_MISMATCH", { mutateRegistrationBytes: (bytes) =>
      Buffer.concat([bytes, Buffer.from("<section><h1>Another Card</h1>5% cash back on purchases</section>")]) }],
    ["replay package authority mismatch", "TEST_REPLAY_PACKAGE_MISMATCH", { mutateRegistrationReceipt: (receipt) => {
      receipt.replayPackageSha256 = "0".repeat(64);
    } }],
  // Each refusal is pinned to its code (a bare toThrow() passed on an unrelated refusal while the root
  // had no governed release). Under TEST replay authority the exact-package check refuses any
  // receipt or byte change first; the redirect, identity and ambiguity checks behind it are
  // exercised with live-shaped captures in the registration successor suite.
  ])("the gateway refuses %s", async (_label, code, mutation) => {
    const probe = await createDisposableNativeRewards({ now: LATEST, snapshot: SNAPSHOT, parent: tmp,
      selected: [PAYPAL_ID], registrationPages: { [PAYPAL_ID]: paypal.bytes },
      planFactory: async ({ hashJson: runtimeHash }) => await buildCurrentPilotTestPlan({ generatedAt: LATEST, hashJson: runtimeHash }) });
    try {
      await governedBase(probe);
      await expect(prepareDisposableNativeRegistry(probe, LATEST, mutation)).rejects.toMatchObject({ code });
      expect(probe.ledger.sourceSnapshot(probe.sources[0].sourceId)).toBeNull();
    } finally { probe.cleanup(); }
  }, 60_000);

  it("the production gateway rejects an otherwise valid retained TEST replay receipt", async () => {
    const probe = await createDisposableNativeRewards({ now: LATEST, snapshot: SNAPSHOT, parent: tmp,
      selected: [PAYPAL_ID], registrationPages: { [PAYPAL_ID]: paypal.bytes },
      planFactory: async ({ hashJson: runtimeHash }) => await buildCurrentPilotTestPlan({ generatedAt: LATEST, hashJson: runtimeHash }) });
    try {
      let packet;
      await governedBase(probe);
      await expect(prepareDisposableNativeRegistry(probe, LATEST, {
        mutateRegistrationPacket: (candidate) => { packet = structuredClone(candidate); throw new Error("PACKET_RETAINED_FOR_PRODUCTION_BOUNDARY"); },
      })).rejects.toThrow("PACKET_RETAINED_FOR_PRODUCTION_BOUNDARY");
      expect(packet?.schemaVersion).toBe(2);
      const error = refusal(() => productionGateway.validateDiscoveryProposal(probe.ledger, packet));
      expect([error.code, error.message]).toEqual(["SCHEMA_INVALID", "candidate receipt shape is invalid"]);
      expect(probe.ledger.sourceSnapshot(probe.sources[0].sourceId)).toBeNull();
    } finally { probe.cleanup(); }
  }, 60_000);

  it("serves PayPal from its real page, with the compiler's independent v5 replay agreeing, and holds Costco as its explicit policy debt", async () => {
    const capability = await intakeAuthenticatedNativeRewardsRelease({ nativeRuntimeRoot: f.runtimeRoot,
      releaseDirectory: anchor.directory, ledger: f.ledger, appSnapshotCommit: SNAPSHOT, asOf: LATEST });
    const compiled = await compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf: LATEST });
    const outcomes = Object.fromEntries(compiled.outcomes.map((outcome) => [outcome.recordId, outcome]));
    expect(outcomes[PAYPAL_ID], JSON.stringify(compiled.outcomes)).toMatchObject({ runtimeBindingPrepared: true, reasonCodes: [] });
    expect(outcomes[RECORD_ID]).toMatchObject({ runtimeBindingPrepared: false, reasonCodes: ["POLICY_DEBT_COSTCO_PARSER_BINDING_UNRESOLVED"] });
    const row = compiled.receipt.rows["PayPal Cashback Mastercard"];
    expect(row.observedAt).toBe(LATEST);
    expect(row.provedClaimIds).toEqual(["rate:catch-all"]);
    // The consumer's covered units are issuer claims and receipt facts; our review date is not one.
    expect(row.recordEvidenceBinding.coveredProofUnits).toEqual(
      ["claim:rate:catch-all", "identity:product", "receipt:observedAt", "receipt:sourceAuthority", "receipt:sourcePolicy"]);
    expect(compiled.receipt.rows["Costco Anywhere Visa Card by Citi"]).toBeUndefined();
  });

  it("refuses missing currency proof and adversarial cash wording against the adopted T-Mobile Rewards token", async () => {
    const TMOBILE_ID = "rewards-card:t-mobile-visa";
    const tmobile = retainedPage("t-mobile-visa-capture-14.json");
    const instant = tmobile.response.observedAt;
    // The reviewed registration gateway admits only its pinned PayPal package, so this record rides the
    // unregistered disposable path of the Costco/PayPal anchor above (TEST keys, its own retrieval instant).
    async function anchorWith(proofSpecRecords, pageBytes, use) {
      const probe = await createDisposableNativeRewards({ now: instant, snapshot: SNAPSHOT, parent: tmp,
        selected: [TMOBILE_ID], realPages: { [TMOBILE_ID]: pageBytes }, proofSpecRecords,
        planFactory: async ({ hashJson: runtimeHash }) => await buildCurrentPilotTestPlan({ generatedAt: instant, hashJson: runtimeHash }),
        recordExpiryOffsetsMs: { [TMOBILE_ID]: 86_400_000 } });
      try {
        const attempt = await publishDisposableFullAttempt(probe, { now: instant, retrievedAtFor: () => instant });
        const assembly = await disposableAnchorAssemblyInputs(probe, { now: instant, published: attempt });
        const realAnchor = await assemblePilotAnchorFromPublishedAttempt({ ...assembly, appSnapshotCommit: SNAPSHOT,
          signRecordJudge: await disposableRecordJudgeSigner(probe, { attemptId: attempt.attempt.attemptId }) });
        if (!probe.ledger.getMeta("governed_release_id")) probe.ledger.setMeta("governed_release_id", assembly.releaseId);
        await use(probe, realAnchor);
      } finally { probe.cleanup(); }
    }
    const withCurrency = (template) => {
      const records = structuredClone(SPEC.records);
      const record = Array.isArray(records) ? records.find((entry) => entry.recordId === TMOBILE_ID) : records[TMOBILE_ID];
      record.assertions.push({ fieldPath: "/currency", basis: "DERIVED_FROM_ISSUER_TEXT", encoding: "DECLARED_TERM",
        templates: [template], renderings: { "cash back": "CASH" } });
      return records;
    };
    // 1. The reviewed spec has no basis for the card's /currency (the issuer never states cash): the builder refuses.
    await expect(anchorWith(SPEC.records, tmobile.bytes, async () => {})).rejects.toThrow("PILOT_PROOF_SPEC_INCOMPLETE");
    // 2. A forged TEST spec entry cannot make the real page say cash: nothing it needs is rendered (under the
    //    shared interpretation the page's one name statement is in a display:none FAQ item, so the name
    //    refuses first; the cash wording is not on the page at all).
    await expect(anchorWith(withCurrency("Earn 2% {value} with the T-Mobile Visa."), tmobile.bytes, async () => {}))
      .rejects.toThrow("PILOT_PROOF_FACT_MISSING");
    // 3. SYNTHETIC adversarial substitution: the retained page with two inserted, rendered sentences at the top of
    //    its body: the name statement and a false cash statement the forged spec reads as CASH.
    //    The adopted restricted token now makes the unchanged builder refuse before signing.
    const page = tmobile.bytes.toString("utf8");
    const bodyOpen = page.indexOf(">", page.search(/<body[\s>]/u)) + 1;
    const adversarialBytes = Buffer.from(page.slice(0, bodyOpen)
      + "<p>There is no annual fee with the T-Mobile Visa.</p><p>Earn 2% cash back with the T-Mobile Visa.</p>" + page.slice(bodyOpen));
    await expect(anchorWith(withCurrency("Earn 2% {value} with the T-Mobile Visa."), adversarialBytes, async () => {}))
      .rejects.toMatchObject({ code: "PILOT_PROOF_FACT_CHANGED", recordId: TMOBILE_ID, fieldPath: "/currency",
        observed: JSON.stringify("CASH"), expected: JSON.stringify("TMOBILE_REWARDS") });
  }, 300_000);

  it("names the successor evaluator identity end to end, and the runtime refuses relabelled, altered and stale receipts", async () => {
    const capability = await intakeAuthenticatedNativeRewardsRelease({ nativeRuntimeRoot: f.runtimeRoot,
      releaseDirectory: anchor.directory, ledger: f.ledger, appSnapshotCommit: SNAPSHOT, asOf: LATEST });
    const compiled = await compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf: LATEST });
    const receipt = compiled.receipt;
    const row = receipt.rows["PayPal Cashback Mastercard"];
    expect(receipt.algorithmVersion).toBe("rewards-semantic-evidence-v6");
    expect(row.recordEvidenceBinding.adapterId).toBe("rewards-semantic-evidence-v6");
    expect(row.recordEvidenceProvenance.type).toBe("native-to-v6-derived-provenance");
    const catalog = JSON.parse(fs.readFileSync("public/data/catalog.json", "utf8")).REWARDS_CATALOG;
    expect(validateRewardsEvidenceReceipt(receipt, catalog)).toBe(true);
    // Wrong evaluator: the same v6-built rows under a v5 label, or a binding naming another identity.
    expect(validateRewardsEvidenceReceipt({ ...receipt, algorithmVersion: "rewards-semantic-evidence-v5" }, catalog)).toBe(false);
    const mixed = structuredClone(receipt);
    mixed.rows["PayPal Cashback Mastercard"].recordEvidenceBinding.adapterId = "rewards-semantic-evidence-v5";
    expect(validateRewardsEvidenceReceipt(mixed, catalog)).toBe(false);
    const wrongProvenance = structuredClone(receipt);
    wrongProvenance.rows["PayPal Cashback Mastercard"].recordEvidenceProvenance.type = "native-to-v5-derived-provenance";
    expect(validateRewardsEvidenceReceipt(wrongProvenance, catalog)).toBe(false);
    // Altered capture: the semantic capture hash no longer matches the native association.
    const alteredCapture = structuredClone(receipt);
    alteredCapture.rows["PayPal Cashback Mastercard"].evidenceCaptureHash = "0".repeat(64);
    expect(validateRewardsEvidenceReceipt(alteredCapture, catalog)).toBe(false);
    // Wrong record: the row presented under another card's name.
    const wrongRecord = structuredClone(receipt);
    wrongRecord.rows = { "Quicksilver Cash Rewards": receipt.rows["PayPal Cashback Mastercard"] };
    expect(validateRewardsEvidenceReceipt(wrongRecord, catalog)).toBe(false);
    // Stale: the TEST receipt is current only at its own historical instant, never at the present.
    expect(getRewardsEvidenceFreshnessFailure(row, new Date(LATEST), receipt.freshnessSlaDays)).toBeNull();
    expect(getRewardsEvidenceFreshnessFailure(row, new Date("2026-09-24T12:00:00.000Z"), receipt.freshnessSlaDays)).not.toBeNull();
  });

  it("the reader itself refuses an internal-metadata locator on a monetary fact, and a declared term for a number", async () => {
    const recordControl = await f.native("lib/record-control.mjs");
    const judge = await disposableRecordJudgeSigner(f, { attemptId: published.attempt.attemptId });
    const reassemble = async (mutate, label) => {
      const bindings = structuredClone(anchor.bindings);
      const assertion = bindings.find((binding) => binding.recordId === RECORD_ID).assertions.find((entry) => entry.fieldPath === "/catch-all");
      assertion.locator = mutate(assertion);
      const { locatorHash: _unused, ...rest } = assertion;
      assertion.locatorHash = hashJson({ schemaVersion: 3, ...rest });
      const exported = anchor.exported;
      const receiptsArtifact = exported.artifacts.find((artifact) => artifact.name === "transport-provenance-receipts.json");
      const contentArtifacts = exported.artifacts.filter((artifact) => artifact.name !== "transport-provenance-receipts.json")
        .map((artifact) => ({ ...artifact, bytes: Buffer.from(artifact.bytes) }));
      for (const page of [personal.bytes, paypal.bytes]) {
        const derived = html.deriveCatalogRecordHtmlProofExtract({ captureBytes: page });
        contentArtifacts.push({ name: "record-extracts/" + sha256(derived) + ".txt", bytes: derived });
      }
      const provenance = {
        sourceRegistryCanonicalHash: f.ledger.getMeta("registry_hash"),
        watcherRuntimePackageRootHash: f.ledger.watcherTransportRuntimePackageRootHash,
        officialHostRoleTrustStoreCanonicalHash: f.ledger.officialHostTrustStore.canonicalHash,
        watcherTransportTrustStoreCanonicalHash: f.ledger.watcherTransportTrustStore.canonicalHash,
      };
      const collections = { "host-approvals.json": inputs.hostApprovals, "host-attestations.json": inputs.hostAttestations,
        "judge-acknowledgements.json": [], "official-host-approval-sets.json": inputs.approvalSets,
        "receipt-bindings.json": bindings, "transport-provenance-receipts.json": JSON.parse(Buffer.from(receiptsArtifact.bytes).toString("utf8")) };
      const args = { generatedAt: LATEST, recordContractHash: f.plan.recordContractHash,
        manifestId: "catalog-record-pilot-anchor-bridge", provenance, collections, contentArtifacts };
      const unsigned = buildNativeRewardsBridgeCandidate(args);
      const embedded = new Map(unsigned.artifacts.map((artifact) => [artifact.name, { ...artifact, bytes: Buffer.from(artifact.bytesBase64, "base64") }]));
      collections["judge-acknowledgements.json"] = await Promise.all(bindings.map((binding, index) => judge({ binding, index,
        recordContractHash: f.plan.recordContractHash, bridge: { document: unsigned, embedded }, approvedAt: LATEST })));
      const release = assemblePilotScopedRecordRelease({ plan: f.plan, appSnapshotCommit: SNAPSHOT, releaseId: inputs.releaseId + "-" + label,
        generatedAt: LATEST, receiptBridge: buildNativeRewardsBridgeCandidate(args), bindings, guidance: inputs.guidance,
        reconciliationVersion: inputs.reconciliationVersion, hashJson, approvalRoles: ["catalog-independent-safety-net", "catalog-maintenance-judge"] });
      const directory = writePilotScopedRecordRelease(path.join(f.root, "tampered-" + label), release);
      return refusal(() => recordControl.readCatalogRecordRelease({ ledger: f.ledger, directory, expectedAppCommit: SNAPSHOT, now: new Date(LATEST) }));
    };
    const internal = await reassemble(() => JSON.stringify({ kind: "INTERNAL_RECORD_METADATA", metadataClass: "INTERNAL_REVIEW_DATE",
      sourcePointer: "/catch-all" }), "internal");
    expect(internal.message).toMatch(/internal metadata locator is invalid/u);
    // The builder refuses to write this (the vocabulary has no /catch-all entry); the reader must
    // refuse it on its own, so the locator is the valid /currency one re-pointed by hand.
    const currencyLocator = JSON.parse(anchor.bindings.find((binding) => binding.recordId === RECORD_ID).assertions
      .find((entry) => entry.fieldPath === "/currency").locator);
    const canonical = (value) => Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]"
      : value && typeof value === "object" ? "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}"
        : JSON.stringify(value);
    const declared = await reassemble(() => canonical({ ...currencyLocator, sourcePointer: "/catch-all" }), "declared");
    expect(declared.message).toMatch(/declared term is not permitted/u);
  }, 120_000);
});

describe("the current compiler UNIT control under authentic historical CASH context (offline TEST authority)", () => {
  it("reaches authenticated native intake, then omits adversarial T-Mobile cash with the restricted-currency reason", () => {
    const control = runHistoricalNativeCashControl();
    expect(control.historicalApplication).toBe("6607330903d6a13172f024b9c270246895705109");
    expect(control.compilerDigest).toBe("c01c87720eb3d147c71732724594f3d1870d8446173bc0ad7dfbd12e3d42a708");
    expect(control.prepared).toMatchObject({ observations: 0, promotions: 0, currentReceiptRows: 0,
      parentDigest: "0d2f74651fe7fde260a9b40e7300284bc3ba2402f19e048a5f2e0d5394a2b909", retentionOnly: true });
    expect(control.compiled).toMatchObject({ nativeIntakeSucceeded: true, recordCount: 339, currency: "CASH",
      compilerUnitControl: true, currentBuilderHistoricalRefusal: true, fullHistoricalPlanRecords: 2026,
      compilerPlanCalls: [{ generatedAt: "2026-10-08T12:00:00.000Z" }],
      outcome: { runtimeBindingPrepared: false, reasonCodes: ["RESTRICTED_PROGRAM_CURRENCY_MISMATCH"] },
      operationalAuthorization: false });
    expect(control.compiled.compiledRows).not.toContain("T-Mobile Visa");
    expect(control.compiled.syntheticPageDigest).not.toBe(control.compiled.retainedPageDigest);
    expect(control.compiled.retainedObservedAt).toBe("2026-09-12T02:08:17.992Z");
  }, 300_000);
});
