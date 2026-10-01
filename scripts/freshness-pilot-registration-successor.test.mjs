// Registration byte policy (R-2, now v3 under S3b): PayPal registers from a page whose raw bytes
// differ from the reviewed capture but whose rendered text, as the one shared HTML5 interpretation
// reads it, does not. A page is refused exactly when what a browser renders (text, the document
// title, the disclosure panels read) differs from the reviewed page.
//
// What is real: the 09-24 diagnostic page bytes (unsigned; retained verbatim with their
// result.json hash index), the production candidate ingress and gateway of the production
// registration verifier (no TEST replay adapter), the catalog plan projected by production code,
// the reviewed proof spec, the anchor builder, the accepted reader and the compiler with its
// independent v6 replay. What is TEST: the network — dns and https are substituted in process and
// serve the retained bytes at their own retrieval instant (network transport simulated; no page
// was fetched) — the ledger, the host and record-judge keys, and the transport receipt signer.
// Nothing here is labelled fresh, and no retained file is modified.
//
// S3c: OnePay is the second reviewed record. Its page never prints the catalog's product name; the
// reader's reviewed alias, bound to OnePay's own source, carries the identity, and its reviewed page
// is the 09-24 rendering (the 09-12 page's text differs and is refused).
import { layGovernedRegistrationBase } from "./test-helpers/governed-pilot-release.mjs";
import crypto from "node:crypto";
import dnsPromises from "node:dns/promises";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { pilotCohortFromManifest, projectPilotRecordWatchPlan } from "./freshness-pilot-plan-projection.mjs";
import { validatePilotProofSpec } from "./freshness-pilot-proof-spec.mjs";
import { assemblePilotAnchorFromPublishedAttempt } from "./freshness-pilot-anchor-build.mjs";
import {
  compileAuthenticatedNativeRewardsConsumerReceipt, intakeAuthenticatedNativeRewardsRelease,
} from "./rewards-native-record-consumer-compiler.mjs";
import {
  createDisposableNativeRewards, disposableAnchorAssemblyInputs, disposableRecordJudgeSigner, prepareDisposableNativeRegistry,
  publishDisposableFullAttempt, registrationCaptureTemplate,
} from "./test-helpers/disposable-native-rewards.mjs";
import { completePilotRegistrationSource, derivePilotRegistrationTemplate } from "./freshness-pilot-registration-source.mjs";
import { getRewardsEvidenceFreshnessFailure, validateRewardsEvidenceReceipt } from "../src/modules/rewardsEvidenceRuntime.js";
import { PINNED_CATALOG_PUBLIC_KEYS } from "../shared/catalogSigningKeys.js";
import { testPilotDelivery } from "./test-helpers/test-pilot-delivery.mjs";
import { applyIsolatedPilotDelivery } from "../src/modules/ota/a6IsolatedPilotDelivery.js";
import { getActiveRewardsEvidenceReceipt, resetRewardsCatalogToBundled } from "../src/modules/rewardsCatalog.js";
import { REWARDS_EVIDENCE_RECEIPT } from "../src/modules/rewardsEvidenceReceipt.js";

// The production order (G1-R): lay the governed registration base (G2a) on the fixture root, then
// register through the reviewed schema-2 route.
const governedRegistry = async (f, now, options) => {
  await layGovernedRegistrationBase(f, { snapshot: SNAPSHOT, now });
  return prepareDisposableNativeRegistry(f, now, options);
};

const PAYPAL_ID = "rewards-card:paypal-cashback-mastercard";
const SNAPSHOT = "e".repeat(40);
const MANIFEST = JSON.parse(fs.readFileSync("catalog/option-b-pilot-manifest.json", "utf8"));
const SPEC = validatePilotProofSpec(JSON.parse(fs.readFileSync("catalog/pilot-record-proof-spec.json", "utf8")));
const POLICY = JSON.parse(fs.readFileSync("catalog/pilot-real-page-registration.json", "utf8"));
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const RESULT_SHA256 = "dd23af159213c426a02e84b7846b8dcb2ba0b380c67ab41a1facbafef42b47f4";

// The unsigned diagnostic files, byte-identical to the run's retained files (result.json index).
function diagnosticPage(name, fileSha256, rawSha256) {
  const fileBytes = fs.readFileSync(path.join("scripts/test-fixtures/retained-evidence", name));
  expect(sha256(fileBytes)).toBe(fileSha256);
  const capture = JSON.parse(fileBytes).captures[0];
  const bytes = Buffer.from(capture.bodyBase64, "base64");
  expect(sha256(bytes)).toBe(rawSha256);
  return { bytes, observedAt: capture.observedAt, sourceUrl: capture.sourceUrl };
}
const r1 = diagnosticPage("paypal-cashback-diagnostic-v2-round-1-5.json",
  "919fa2460e6a2a8578ef0419375f06588b4aa62ca9fa4a7c85b9655227c16add", "580483fcf0f92c516fac932070adf24215dd00eda8e096eaabcb56afaf05a8ed");
const r2 = diagnosticPage("paypal-cashback-diagnostic-v2-round-2-5.json",
  "2bec9c82b08dbd58d0072cd00c64ac48d663ad457c52ef30d5378f4657392e3e", "63fab91f291a0b05e5e8f83497bac98bda05c55cd8e2d76314670729bfdf6b8e");
const retained = Buffer.from(JSON.parse(fs.readFileSync("scripts/test-fixtures/retained-evidence/paypal-cashback-capture-11.json"))
  .captures.find((capture) => capture.status === 200).bodyBase64, "base64");
const ONEPAY_ID = "rewards-card:onepay-cashrewards-world-mastercard";
const onepay1 = diagnosticPage("onepay-cashrewards-diagnostic-v2-round-1-3.json",
  "48d58c9754ebdc18a984911d814efea2e4db30ec3bb9241cef97fd3f19970d4d", "f2aa0d27e456d9dcfd119d0dd18327387c6fbc55bb033eb2cd2a98edf6869d23");
const onepay2 = diagnosticPage("onepay-cashrewards-diagnostic-v2-round-2-3.json",
  "f6d3731428756af0c0d796d6c4002d02a0a5e663e8eed9c6ddf39ac452fdd411", "a4b31a9019f9ca90b84e5d8f71f31af7034bb70d4719f2dfb4cec2a894f9d83e");
const onepayRetained = Buffer.from(JSON.parse(fs.readFileSync("scripts/test-fixtures/retained-evidence/onepay-cashrewards-capture-10.json"))
  .captures.find((capture) => capture.status === 200).bodyBase64, "base64");
// TEST admission: the accounted scheduler (and the ledger it writes) is exercised in
// freshness-pilot-registration-capture.test.mjs; here the ingress's registration semantics are.
const TEST_ADMISSION = (_hostname, runAttempt) => runAttempt();
const LAYER_PINS = JSON.parse(fs.readFileSync("scripts/runtime-patches/source-visible-html.pins.json", "utf8"));
const edit = (bytes, from, to) => {
  const text = bytes.toString("utf8");
  expect(text.split(from).length, from).toBe(2);
  return Buffer.from(text.replace(from, to));
};

// Simulated network: one response per request, recorded; nothing leaves the process.
async function withSimulatedNetwork(responses, instant, run) {
  const { lookup } = dnsPromises, { request } = https;
  const requests = [];
  dnsPromises.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  https.request = (options, callback) => {
    const outgoing = new EventEmitter();
    outgoing.destroy = (error) => { if (error) outgoing.emit("error", error); };
    outgoing.end = () => queueMicrotask(() => {
      const next = responses[requests.length] ?? responses.at(-1);
      requests.push(options.hostname + options.path);
      const response = new PassThrough();
      response.statusCode = next.status ?? 200;
      response.headers = { "content-type": next.contentType ?? "text/html; charset=utf-8", ...(next.location ? { location: next.location } : {}) };
      response.setTimeout = () => response;
      callback(response);
      response.end(next.bytes ?? Buffer.alloc(0));
    });
    return outgoing;
  };
  vi.useFakeTimers({ now: new Date(instant), toFake: ["Date"] });
  try {
    return await run(requests);
  } finally {
    vi.useRealTimers();
    dnsPromises.lookup = lookup;
    https.request = request;
  }
}

const planFactory = (at) => async ({ hashJson }) => projectPilotRecordWatchPlan({
  appPlan: await buildCatalogRecordWatchPlan({ generatedAt: at }), cohort: pilotCohortFromManifest(MANIFEST), hashJson, generatedAt: at }).plan;
const productionFixture = (now, pages, recordId = PAYPAL_ID) => createDisposableNativeRewards({ now, snapshot: SNAPSHOT, parent: tmp,
  selected: [recordId], registrationPages: { [recordId]: pages.registration }, realPages: { [recordId]: pages.daily ?? pages.registration },
  proofSpecRecords: SPEC.records, planFactory: planFactory(now), testReplayVerifier: false,
  recordExpiryOffsetsMs: { [recordId]: 86_400_000 } });
const ingressWith = (f, responses, instant, seen = []) => async ({ source, sourceUrl, registrationPolicyHash }) => {
  const ingress = await f.native("lib/candidate-capture.mjs");
  return withSimulatedNetwork(responses, instant, async (requests) => {
    try {
      return await ingress.captureCandidateSource(f.ledger, source, { role: "PRIMARY", url: sourceUrl.url, registrationPolicyHash,
        requestScheduler: TEST_ADMISSION });
    } finally { seen.push(...requests); }
  });
};
function stateFiles(root) {
  const files = [];
  const walk = (directory) => { for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(file); else if (!file.endsWith("-journal") && !file.endsWith(".sqlite") && !file.endsWith("-wal") && !file.endsWith("-shm")) files.push(file);
  } };
  walk(root);
  return files.sort();
}

let tmp;
beforeAll(() => { tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pilot-registration-successor-"))); });
afterAll(() => { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

describe("the reviewed page is its rendered text under the shared interpretation, not its raw bytes", () => {
  it("pins the reviewed extract, reader, interpreter, title and disclosures, and keeps the review basis as documentation only", () => {
    const record = POLICY.records.find((row) => row.recordId === PAYPAL_ID);
    expect(POLICY).toMatchObject({ schemaVersion: 3, version: "paypal-cashback-v3+onepay-cashrewards-v1" });
    expect(POLICY.records.map((row) => row.recordId)).toEqual([PAYPAL_ID, ONEPAY_ID]);
    expect(record.registrationBytePolicy).toEqual({ mode: "REVIEWED_PROOF_EXTRACT_EXACT_V1",
      proofReaderPath: "lib/catalog-record-html-proof.mjs", proofReaderSha256: LAYER_PINS.reader.after,
      interpreterPath: "lib/source-visible-html.mjs", interpreterSha256: LAYER_PINS.interpreter,
      documentInterpretation: "SOURCE_VISIBLE_HTML5_DOM_V3", proofMode: "SOURCE_VISIBLE_STRUCTURAL_SCOPE_V2",
      reviewedScopeMode: "DEDICATED_SOURCE_DOMINANT_IDENTITY",
      // Byte-identical to the version-2 reviewed extract: PayPal's rendered text did not change.
      proofExtractSha256: "4acd0b5a835cf22604e6ee89c0dfb350e7ed3055eb87b50a1b2e6de43d635edf",
      reviewedTitle: "PayPal Cashback Mastercard®: Up to 3% Cash Back | PayPal US",
      reviewedDisclosedIds: Array.from({ length: 9 }, (_, index) => "accordion-content" + (index + 1)),
      // The product is named by the title (before ":") and the one h1, as before S3c; now stated in the policy.
      productHeading: { name: "PayPal Cashback Mastercard", titleSeparator: ":", h1: "NAME" },
      reviewBasis: record.registrationBytePolicy.reviewBasis });
    // Three different raw captures, one reviewed page; the two diagnostics are unsigned.
    expect(new Set([sha256(retained), sha256(r1.bytes), sha256(r2.bytes)]).size).toBe(3);
    expect(record.registrationBytePolicy.reviewBasis.map((entry) => [entry.rawSha256, entry.provenance, entry.resultSha256 ?? null]))
      .toEqual([[sha256(retained), "RETAINED_RELEASE_EVIDENCE_PACKAGE", null], [sha256(r1.bytes), "UNSIGNED_DIAGNOSTIC", RESULT_SHA256],
        [sha256(r2.bytes), "UNSIGNED_DIAGNOSTIC", RESULT_SHA256]]);
    // The review basis is never authority: no registration code reads it.
    for (const file of ["scripts/runtime-patches/pilot-real-page-registration.mjs", "scripts/runtime-patches/pilot-real-page-candidate-capture.mjs",
      "scripts/runtime-patches/pilot-real-page-test-candidate-capture.mjs"]) {
      expect(fs.readFileSync(file, "utf8")).not.toContain("reviewBasis");
    }
    // The TEST replay binding is unchanged: it still names the one retained package and its raw bytes.
    expect(record.historicalExample).toEqual({ retainedPackageSha256: "acef0256b094e7ea3c6842ca8c2794dd869514d1e83ed1e06abf90d486599e4b",
      rawSha256: sha256(retained), retrievedAt: "2026-09-12T02:08:15.601Z" });
  });
});

describe("OnePay: the second reviewed record, prepared for registration on its 09-24 rendering", () => {
  it("pins the 09-24 extract, title and disclosures, names the product by its reviewed alias, and names only unsigned diagnostics as review basis", () => {
    const record = POLICY.records.find((row) => row.recordId === ONEPAY_ID);
    expect(record.proofSpec).toEqual(SPEC.records.find((row) => row.recordId === ONEPAY_ID));
    expect([record.sourceUrl, record.allowedHosts, record.allowedFinalUrls, record.allowedRedirectHosts, record.pageShape])
      .toEqual(["https://www.onepay.com/credit-card", ["onepay.com"], ["https://www.onepay.com/credit-card"], ["onepay.com"], "SINGLE_PRODUCT"]);
    expect(record.registrationBytePolicy).toMatchObject({ proofReaderSha256: LAYER_PINS.reader.after, interpreterSha256: LAYER_PINS.interpreter,
      proofExtractSha256: "25d262e58c47b23e6eea2377d070c61ce8c0e7b0a20dbe25ba18d258340600c5",
      reviewedTitle: "OnePay CashRewards Card | Credit card that earns unlimited cash back",
      productHeading: { name: "OnePay CashRewards Card", titleSeparator: " |", h1: "UNNAMED" } });
    expect(record.registrationBytePolicy.reviewedDisclosedIds).toHaveLength(9);
    expect(record.registrationBytePolicy.reviewBasis.map((entry) => [entry.rawSha256, entry.provenance, entry.evidenceSha256]))
      .toEqual([[sha256(onepay1.bytes), "UNSIGNED_DIAGNOSTIC", "48d58c9754ebdc18a984911d814efea2e4db30ec3bb9241cef97fd3f19970d4d"],
        [sha256(onepay2.bytes), "UNSIGNED_DIAGNOSTIC", "f6d3731428756af0c0d796d6c4002d02a0a5e663e8eed9c6ddf39ac452fdd411"]]);
    // The TEST replay binding names the one retained 09-12 package, whose rendering is not the reviewed one.
    expect(record.historicalExample).toEqual({ retainedPackageSha256: "f8b32f40eae1613ed9b4dad500cfa3626109c79b46c53dac732e1e00fb3075ae",
      rawSha256: sha256(onepayRetained), retrievedAt: "2026-09-12T02:08:14.726Z" });
  });

  it("registers the 09-24 page through the production ingress and gateway, and a later capture reaches the anchor and the v6 consumer row", async () => {
    const f = await productionFixture(onepay2.observedAt, { registration: onepay1.bytes, daily: onepay2.bytes }, ONEPAY_ID);
    try {
      const requests = [];
      const registered = await governedRegistry(f, onepay2.observedAt,
        { registrationIngress: ingressWith(f, [{ bytes: onepay1.bytes }], onepay1.observedAt, requests) });
      expect(requests).toEqual(["www.onepay.com/credit-card"]);
      expect(registered.sets).toHaveLength(1);
      const rows = f.ledger.db.prepare("SELECT * FROM candidate_capture_receipts").all();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ content_hash: sha256(onepay1.bytes), retrieved_at: onepay1.observedAt, final_host: "onepay.com" });
      const attempt = await publishDisposableFullAttempt(f, { now: onepay2.observedAt, authority: registered, retrievedAtFor: () => onepay2.observedAt });
      const assembly = await disposableAnchorAssemblyInputs(f, { now: onepay2.observedAt, published: attempt });
      const anchor = await assemblePilotAnchorFromPublishedAttempt({ ...assembly, appSnapshotCommit: SNAPSHOT,
        signRecordJudge: await disposableRecordJudgeSigner(f, { attemptId: attempt.attempt.attemptId }) });
      if (!f.ledger.getMeta("governed_release_id")) f.ledger.setMeta("governed_release_id", assembly.releaseId);
      expect(anchor.bindings[0].sources[0].captureHash).toBe(sha256(onepay2.bytes));
      expect(JSON.parse(anchor.bindings[0].assertions.find((row) => row.fieldPath === "/cardKey").locator).identityAliasBindings)
        .toEqual([expect.objectContaining({ fieldPath: "/cardKey", sourceUrl: "https://www.onepay.com/credit-card" })]);
      const capability = await intakeAuthenticatedNativeRewardsRelease({ nativeRuntimeRoot: f.runtimeRoot,
        releaseDirectory: anchor.directory, ledger: f.ledger, appSnapshotCommit: SNAPSHOT, asOf: onepay2.observedAt });
      const compiled = await compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf: onepay2.observedAt });
      expect(compiled.receipt.rows["OnePay CashRewards World Mastercard"])
        .toMatchObject({ observedAt: onepay2.observedAt, provedClaimIds: ["bonus:0:merchantBrand:0:walmart", "rate:catch-all"] });
    } finally { f.cleanup(); }
  }, 300_000);

  // Both are refused by the reviewed-extract pin (any rendered change is); the identity checks are exercised below.
  it("refuses at ingress, retaining nothing, the 09-12 page and a page whose name sentence changed (both unreviewed renderings)", async () => {
    const f = await productionFixture(onepay1.observedAt, { registration: onepay1.bytes }, ONEPAY_ID);
    try {
      const capture = (bytes) => ingressWith(f, [{ bytes }], onepay1.observedAt)({ source: registrationCaptureTemplate(f.sources[0]), sourceUrl: f.sources[0].urls[0],
        registrationPolicyHash: sha256(fs.readFileSync("catalog/pilot-real-page-registration.json")) });
      for (const bytes of [onepayRetained, edit(onepay1.bytes, "<b>The OnePay CashRewards Mastercard is issued by Synchrony Bank",
        "<b>The OnePay Walmart Spend Card is issued by Synchrony Bank")]) {
        await expect(capture(bytes)).rejects.toMatchObject({ code: "REGISTRATION_CAPTURE_EXTRACT_UNREVIEWED" });
      }
      expect(f.ledger.sourceSnapshot(f.sources[0].sourceId)).toBeNull();
      expect(f.ledger.db.prepare("SELECT count(*) AS n FROM candidate_capture_receipts").get().n).toBe(0);
      expect((await capture(onepay2.bytes)).contentHash).toBe(sha256(onepay2.bytes));
    } finally { f.cleanup(); }
  }, 120_000);
});

// A disposable copy of a fixture's registration runtime whose pinned policy (and, where a case needs it,
// spec) is edited and re-pinned inside the copy, so only the named registration check can refuse.
async function registrationVariant(f, label, { policy: editPolicy = () => {}, spec: editSpec = null } = {}) {
  const root = path.join(tmp, "registration-variant-" + label);
  fs.cpSync(f.runtimeRoot, root, { recursive: true });
  const writable = (directory) => { fs.chmodSync(directory, 0o700); for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) writable(path.join(directory, entry.name)); } };
  writable(root);
  const lib = (name) => path.join(root, "lib", name);
  const put = (name, bytes) => { fs.chmodSync(lib(name), 0o600); fs.writeFileSync(lib(name), bytes); };
  const policy = JSON.parse(fs.readFileSync(lib("pilot-registration-policy.json"), "utf8"));
  if (editSpec) {
    const spec = JSON.parse(fs.readFileSync(lib("pilot-record-proof-spec.json"), "utf8"));
    editSpec(spec);
    const specBytes = Buffer.from(JSON.stringify(spec, null, 2) + "\n");
    put("pilot-record-proof-spec.json", specBytes);
    policy.reviewedProofSpecSha256 = sha256(specBytes);
    for (const record of policy.records) record.proofSpec = spec.records.find((row) => row.recordId === record.recordId);
  }
  editPolicy(policy);
  const policyBytes = Buffer.from(JSON.stringify(policy, null, 2) + "\n");
  put("pilot-registration-policy.json", policyBytes);
  const moduleText = fs.readFileSync(lib("pilot-real-page-registration.mjs"), "utf8");
  const pinned = /const POLICY_SHA256 = "([a-f0-9]{64})"/u.exec(moduleText)[1];
  put("pilot-real-page-registration.mjs", moduleText.replace(pinned, sha256(policyBytes)));
  return { policyHash: sha256(policyBytes), registration: await import(pathToFileURL(lib("pilot-real-page-registration.mjs")).href) };
}

describe("registration identity checks, each isolated in a disposable re-pinned policy copy", () => {
  let f;
  beforeAll(async () => { f = await productionFixture(onepay1.observedAt, { registration: onepay1.bytes }, ONEPAY_ID); }, 120_000);
  afterAll(() => f?.cleanup());
  const ONEPAY_URL = "https://www.onepay.com/credit-card";
  const request = ({ registration, policyHash }, url = ONEPAY_URL) => registration.assertReviewedRawCaptureRequest({ source: registrationCaptureTemplate(f.sources[0]),
    sourceUrl: { ...f.sources[0].urls[0], url }, registrationPolicyHash: policyHash });
  const verify = ({ registration, policyHash }, source = f.sources[0]) => registration.verifyReviewedRealPageFinding({
    packet: { schemaVersion: 2, registrationPolicyHash: policyHash, kind: "EXPANSION_CANDIDATE", mutation: { operation: "ADD_SOURCE" } },
    source, finding: { factId: ONEPAY_ID, surfaceId: "REWARDS_CATALOG" }, citation: { sourceRole: "PRIMARY", sourceId: source.sourceId },
    capture: { bytes: onepay1.bytes, receiptHash: "d".repeat(64), receipt: { receiptType: "CANDIDATE_PINNED_FETCH", transport: "PINNED_HTTPS",
      requestedUrl: ONEPAY_URL, finalUrl: ONEPAY_URL, allowedHosts: ["onepay.com"], redirectHosts: ["onepay.com"],
      contentHash: sha256(onepay1.bytes), byteLength: onepay1.bytes.length } } });
  const refusalCode = (fn) => { try { fn(); } catch (error) { return error.code; } return "NO_REFUSAL"; };

  it("the unedited copy accepts OnePay's reviewed page: the positive control for every case below", async () => {
    const base = await registrationVariant(f, "base");
    expect(base.policyHash).toBe(sha256(fs.readFileSync("catalog/pilot-real-page-registration.json")));
    expect(request(base).pageMatches(onepay1.bytes, "text/html; charset=utf-8")).toBe(true);
    expect(verify(base)).toMatchObject({ recordId: ONEPAY_ID, captureHash: sha256(onepay1.bytes) });
  }, 60_000);
  it("selects the reviewed record by the requested URL only: another record's URL, or an unregistered one, is refused", async () => {
    const base = await registrationVariant(f, "urls");
    // PayPal's own source and URL select PayPal's record, and its reviewed page matches.
    const paypal = POLICY.records.find((row) => row.recordId === PAYPAL_ID);
    // PayPal's own production template (derived exactly as the production command derives it).
    const paypalSource = derivePilotRegistrationTemplate({ policy: POLICY, verifiedAt: onepay1.observedAt,
      cohortRecord: { recordId: PAYPAL_ID, surfaceId: paypal.surfaceId, sourceUrl: paypal.sourceUrl } });
    expect(base.registration.assertReviewedRawCaptureRequest({ source: paypalSource, sourceUrl: paypalSource.urls[0],
      registrationPolicyHash: base.policyHash }).pageMatches(r1.bytes, "text/html; charset=utf-8")).toBe(true);
    expect(refusalCode(() => request(base, POLICY.records.find((row) => row.recordId === PAYPAL_ID).sourceUrl))).toBe("REGISTRATION_RAW_CAPTURE_UNAUTHORIZED");
    expect(refusalCode(() => request(base, ONEPAY_URL + "/"))).toBe("REGISTRATION_RAW_CAPTURE_UNAUTHORIZED");
    const paypalUrl = { ...f.sources[0], urls: [{ ...f.sources[0].urls[0], url: POLICY.records.find((row) => row.recordId === PAYPAL_ID).sourceUrl }] };
    expect(refusalCode(() => verify(base, paypalUrl))).toBe("REGISTRATION_BINDING_MISMATCH");
  }, 60_000);
  it("a product heading may name the product only by its catalog value or this record's own reviewed alias", async () => {
    const family = await registrationVariant(f, "heading-family", { policy: (policy) => {
      policy.records.find((row) => row.recordId === ONEPAY_ID).registrationBytePolicy.productHeading.name = "OnePay Card"; } });
    expect(refusalCode(() => request(family))).toBe("REGISTRATION_POLICY_INVALID");
    const borrowed = await registrationVariant(f, "heading-borrowed", { policy: (policy) => {
      policy.records.find((row) => row.recordId === PAYPAL_ID).registrationBytePolicy.productHeading.name = "OnePay CashRewards Card"; } });
    expect(refusalCode(() => request(borrowed))).toBe("REGISTRATION_POLICY_INVALID");
  }, 60_000);
  it("a spec alias the reader has not reviewed for this record and source is refused at registration", async () => {
    const unreviewed = await registrationVariant(f, "spec-alias", { spec: (spec) => {
      Object.assign(spec.records.find((row) => row.recordId === ONEPAY_ID).assertions.find((row) => row.fieldPath === "/cardKey"), {
        templates: ["When you apply for a {value}, you will first be considered"], aliases: { "OnePay Card": "OnePay CashRewards World Mastercard" } }); } });
    expect(request(unreviewed).pageMatches(onepay1.bytes, "text/html; charset=utf-8")).toBe(true);
    expect(refusalCode(() => verify(unreviewed))).toBe("REGISTRATION_IDENTITY_ALIAS_UNREVIEWED");
  }, 60_000);
});

describe("production ingress and gateway register a page served with different raw bytes (network simulated)", () => {
  it("retains the served bytes verbatim at their own instant, registers them, and a later differing capture reaches the v6 consumer receipt", async () => {
    const f = await productionFixture(r2.observedAt, { registration: r1.bytes, daily: r2.bytes });
    try {
      const requests = [];
      const registered = await governedRegistry(f, r2.observedAt,
        { registrationIngress: ingressWith(f, [{ bytes: r1.bytes }], r1.observedAt, requests) });
      expect(requests).toEqual(["www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard"]);
      expect(registered.sets).toHaveLength(1);
      expect(f.ledger.sourceSnapshot(f.sources[0].sourceId)?.active).toBe(true);
      // The receipt is the capture identity: raw hash of what was served, at the instant it was served.
      const rows = f.ledger.db.prepare("SELECT * FROM candidate_capture_receipts").all();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ content_hash: sha256(r1.bytes), byte_length: r1.bytes.length, retrieved_at: r1.observedAt,
        final_url: r1.sourceUrl, final_host: "paypal.com", redirect_hosts_json: "[\"paypal.com\"]" });
      const kept = await f.captures.readVerifiedCaptureObject(f.stateRoot, { contentHash: rows[0].content_hash,
        objectHash: rows[0].content_object_hash, byteLength: rows[0].byte_length });
      expect(Buffer.compare(kept.bytes, r1.bytes)).toBe(0);
      // A daily capture five minutes later differs again in raw bytes and flows through the anchor and compiler.
      const attempt = await publishDisposableFullAttempt(f, { now: r2.observedAt, authority: registered, retrievedAtFor: () => r2.observedAt });
      const assembly = await disposableAnchorAssemblyInputs(f, { now: r2.observedAt, published: attempt });
      const anchor = await assemblePilotAnchorFromPublishedAttempt({ ...assembly, appSnapshotCommit: SNAPSHOT,
        signRecordJudge: await disposableRecordJudgeSigner(f, { attemptId: attempt.attempt.attemptId }) });
      if (!f.ledger.getMeta("governed_release_id")) f.ledger.setMeta("governed_release_id", assembly.releaseId);
      expect(anchor.bindings[0].sources[0].captureHash).toBe(sha256(r2.bytes));
      const capability = await intakeAuthenticatedNativeRewardsRelease({ nativeRuntimeRoot: f.runtimeRoot,
        releaseDirectory: anchor.directory, ledger: f.ledger, appSnapshotCommit: SNAPSHOT, asOf: r2.observedAt });
      const compiled = await compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf: r2.observedAt });
      const row = compiled.receipt.rows["PayPal Cashback Mastercard"];
      expect(compiled.receipt.algorithmVersion).toBe("rewards-semantic-evidence-v6");
      expect(row).toMatchObject({ observedAt: r2.observedAt, provedClaimIds: ["rate:catch-all"] });
      const catalog = JSON.parse(fs.readFileSync("public/data/catalog.json", "utf8")).REWARDS_CATALOG;
      expect(validateRewardsEvidenceReceipt(compiled.receipt, catalog)).toBe(true);
      // Current only at its own (TEST, historical) instant; stale at any present-day reading.
      expect(getRewardsEvidenceFreshnessFailure(row, new Date(r2.observedAt), compiled.receipt.freshnessSlaDays)).toBeNull();
      expect(getRewardsEvidenceFreshnessFailure(row, new Date("2026-09-26T00:00:00.000Z"), compiled.receipt.freshnessSlaDays))
        .toBe("evidence_receipt_stale");
      // The app's pilot delivery path (A6 isolated delivery: signed envelope + compiler attestation) takes the
      // compiled receipt under TEST keys at its own instant, and refuses the same delivery under the production key.
      const delivery = await testPilotDelivery(compiled.receipt, catalog, r2.observedAt);
      resetRewardsCatalogToBundled();
      const production = await applyIsolatedPilotDelivery(delivery.value, { ...delivery.options, pinnedKeys: PINNED_CATALOG_PUBLIC_KEYS });
      expect(production).toMatchObject({ accepted: false, admission: "a6_isolated_pilot_envelope_signature_verification_failed" });
      expect(getActiveRewardsEvidenceReceipt()).toBe(REWARDS_EVIDENCE_RECEIPT);
      expect(await applyIsolatedPilotDelivery(delivery.value, delivery.options)).toMatchObject({ accepted: true });
      expect(getActiveRewardsEvidenceReceipt().algorithmVersion).toBe("rewards-semantic-evidence-v6");
      expect(Object.keys(getActiveRewardsEvidenceReceipt().rows)).toEqual(["PayPal Cashback Mastercard"]);
      resetRewardsCatalogToBundled();
    } finally { f.cleanup(); }
  }, 300_000);
});

describe("anything the reviewed page does not already say refuses at ingress, and nothing is retained", () => {
  let f;
  beforeAll(async () => { f = await productionFixture(r1.observedAt, { registration: r1.bytes }); }, 120_000);
  afterAll(() => f?.cleanup());
  // Registration refusals happen at the production ingress itself, before any proposal exists.
  const capture = (responses) => ingressWith(f, responses, r1.observedAt)({ source: registrationCaptureTemplate(f.sources[0]), sourceUrl: f.sources[0].urls[0],
    registrationPolicyHash: sha256(fs.readFileSync("catalog/pilot-real-page-registration.json")) });
  const refuse = async (responses, code) => {
    const before = stateFiles(f.stateRoot);
    const receipts = f.ledger.db.prepare("SELECT count(*) AS n FROM candidate_capture_receipts").get().n;
    await expect(capture(responses)).rejects.toMatchObject({ code });
    expect(f.ledger.sourceSnapshot(f.sources[0].sourceId)).toBeNull();
    expect(f.ledger.db.prepare("SELECT count(*) AS n FROM candidate_capture_receipts").get().n).toBe(receipts);
    // No object of any kind (raw capture or receipt) was written: captures live under untrusted/objects/<hash>.gz.
    expect(stateFiles(f.stateRoot).filter((file) => !before.includes(file))).toEqual([]);
  };
  // Each case names, by hand, whether a browser renders anything the reviewed page does not (text, the
  // document title, a disclosure panel). Rendered changes refuse; markup no browser renders registers.
  const RATE_ENDED = "<p>The 3% cash back rate has ended. You now earn 1% on PayPal purchases.</p>";
  it.each([
    ["a changed visible rate", () => edit(r1.bytes, "you earn unlimited 3% cash back<sup>1</sup>", "you earn unlimited 2% cash back<sup>1</sup>")],
    ["a changed title", () => Buffer.from(r1.bytes.toString("utf8").replace(/(<title(?:\s[^>]*)?>[^<]*)Up to 3%/u, "$1Up to 1%"))],
    ["content after </body> (the parser places it in the body)", () => edit(r1.bytes, "</body>\n</html>",
      "</body>\n<div><h2>Update</h2><p>The 3% rate has ended; earn 1% on PayPal purchases.</p></div></html>")],
    ["flow text inside <head>", () => edit(r1.bytes, "</head>", "<p>The 3% rate has ended; earn 1% on PayPal purchases.</p></head>")],
    ["flow text between </head> and <body>", () => edit(r1.bytes, "</head>", "</head><div>The 3% rate has ended.</div>")],
    ["bare text in <head>, with no element", () => edit(r1.bytes, "</head>", "The 3% rate has ended.</head>")],
    ["a second title opened as <title/>", () => edit(r1.bytes, "</head>", "<title/>PayPal Cashback Mastercard: Up to 1% Cash Back</title></head>")],
    ["an abrupt comment close in <head> (<!-->)", () => edit(r1.bytes, "</head>", "<!-->" + RATE_ENDED + "<!-- --></head>")],
    ["an abrupt comment close in <head> (<!--->)", () => edit(r1.bytes, "</head>", "<!--->" + RATE_ENDED + "<!-- --></head>")],
    ["a --!> comment close in <head>", () => edit(r1.bytes, "</head>", "<!-- a --!>" + RATE_ENDED + "<!-- --></head>")],
    ["a script end tag with an attribute in <head>", () => edit(r1.bytes, "</head>", "<script></script x>" + RATE_ENDED + "<script></script></head>")],
    ["a script end tag closed with / in <head>", () => edit(r1.bytes, "</head>", "<script></script/>" + RATE_ENDED + "<script></script></head>")],
    ["a style end tag with an attribute in <head>", () => edit(r1.bytes, "</head>", "<style></style x>" + RATE_ENDED + "<style></style></head>")],
    ["a template end tag with an attribute in <head>", () => edit(r1.bytes, "</head>", "<template></template x>" + RATE_ENDED + "<template></template></head>")],
    ["an abrupt comment close inside the body", () => edit(r1.bytes, "</body>", "<!-->" + RATE_ENDED + "<!-- --></body>")],
    ["a script end tag with an attribute inside the body", () => edit(r1.bytes, "</body>", "<script></script x>" + RATE_ENDED + "<script></script></body>")],
    ["<plaintext> (the rest of the document becomes text)", () => edit(r1.bytes, "</body>", "<plaintext></body>")],
    ["a custom element named like a raw-text one in <head> (<style-x>)", () => edit(r1.bytes, "</head>", "<style-x>" + RATE_ENDED + "<style></style></head>")],
    ["a comment opener inside a <head> script", () => edit(r1.bytes, "</head>", "<script>var a = \"<!--\";</script>" + RATE_ENDED + "<script>var b = \"-->\";</script></head>")],
    ["a second body with text", () => edit(r1.bytes, "</body>\n</html>", "</body><body><p>Earn 1%.</p></body>\n</html>")],
    ["a rival product inside the page", () => edit(r1.bytes, "</body>", "<section><h1>Another Card</h1>5% cash back on purchases</section></body>")],
    ["another card's name in place of this one", () => Buffer.from(r1.bytes.toString("utf8").replaceAll("PayPal Cashback Mastercard", "PayPal Rewards Mastercard"))],
    ["a disclosure panel whose control no longer discloses it", () => Buffer.from(r1.bytes.toString("utf8")
      .replace(/aria-controls="accordion-content1"/u, "aria-controls=\"accordion-content1-moved\""))],
    ["a new disclosure panel", () => edit(r1.bytes, "</body>", "<button aria-expanded=\"false\" aria-controls=\"late\">More</button><div id=\"late\" hidden>Earn 1%.</div></body>")],
    ["bytes that are not UTF-8", () => Buffer.concat([edit(r1.bytes, "</body>", "<p>x</p></body>").subarray(0, 1000), Buffer.from([0xff]),
      edit(r1.bytes, "</body>", "<p>x</p></body>").subarray(1000)])],
    ["a NUL byte", () => edit(r1.bytes, "</body>", "<p>\u0000</p></body>")],
  ])("refuses %s", async (_label, mutate) => {
    await refuse([{ bytes: mutate() }], "REGISTRATION_CAPTURE_EXTRACT_UNREVIEWED");
  }, 60_000);
  it("refuses a response whose HTTP charset is not UTF-8 (it outranks the page's own declaration)", async () => {
    await refuse([{ bytes: r1.bytes, contentType: "text/html; charset=iso-8859-1" }], "REGISTRATION_CAPTURE_EXTRACT_UNREVIEWED");
  }, 60_000);
  // Markup no browser renders as anything the reviewed page does not already show: these register,
  // retaining the served bytes verbatim. (The version-2 frame rule refused them; the parser decides now.)
  it.each([
    ["a non-head element in <head>, with no text", () => edit(r1.bytes, "</head>", "<img src=\"https://www.paypal.com/one-percent.png\" alt=\"\"></head>")],
    ["a CDATA section (a bogus comment in HTML)", () => edit(r1.bytes, "</body>", "<![CDATA[x]]></body>")],
    ["a processing instruction (a bogus comment)", () => edit(r1.bytes, "</body>", "<?x y?></body>")],
    ["a bogus <! declaration", () => edit(r1.bytes, "</body>", "<!x></body>")],
    ["a prefixed element name in <head> with no text (<link:x>)", () => edit(r1.bytes, "</head>", "<link:x></link:x></head>")],
    ["a second body opening tag that adds no text", () => edit(r1.bytes, "</body>", "<body></body>")],
    ["a page with no </body>", () => edit(r1.bytes, "</body>\n</html>", "</html>")],
    ["a changed rate inside a script", () => edit(r1.bytes, "</body>", "<script>window.rate = \"1%\";</script></body>")],
    ["a changed rate inside a noscript (not rendered with scripting on)", () => edit(r1.bytes, "</body>", "<noscript><p>Earn 1%.</p></noscript></body>")],
    ["a changed rate inside a hidden element that no control discloses", () => edit(r1.bytes, "</body>", "<div hidden><p>Earn 1%.</p></div></body>")],
  ])("registers %s", async (_label, mutate) => {
    const bytes = mutate();
    const citation = await capture([{ bytes }]);
    expect(citation.contentHash).toBe(sha256(bytes));
  }, 60_000);
  it("refuses a redirect off the source's exact host before any bytes are read", async () => {
    await refuse([{ status: 301, location: "https://paypal-offers.example/card" }, { bytes: r1.bytes }], "CANDIDATE_REDIRECT_UNSAFE");
  }, 60_000);
  it("refuses a response that is not HTML", async () => {
    await refuse([{ bytes: r1.bytes, contentType: "application/json" }], "CANDIDATE_CONTENT_TYPE_MISMATCH");
  }, 60_000);
  it("refuses under a runtime whose reader differs from the pinned reader", async () => {
    const reader = path.join(f.runtimeRoot, "lib/catalog-record-html-proof.mjs");
    const original = fs.readFileSync(reader);
    fs.chmodSync(reader, 0o600);
    fs.writeFileSync(reader, Buffer.concat([original, Buffer.from("\n// altered\n")]));
    try {
      await expect(capture([{ bytes: r1.bytes }])).rejects.toThrow("REGISTRATION_POLICY_READER_MISMATCH");
    } finally { fs.writeFileSync(reader, original); }
    expect(f.ledger.sourceSnapshot(f.sources[0].sourceId)).toBeNull();
  }, 60_000);
});

describe("the production lifecycle contract (review F4)", () => {
  it("registers the reviewed page on a governed base whose surfaces declare the production lifecycle fields (R1)", async () => {
    const f = await productionFixture(r1.observedAt, { registration: r1.bytes });
    try {
      await layGovernedRegistrationBase(f, { snapshot: SNAPSHOT, now: r1.observedAt, lifecycle: "production" });
      const contract = JSON.parse(fs.readFileSync("catalog/surface-contract.json", "utf8"));
      const declared = contract.surfaces.find((surface) => surface.id === "REWARDS_CATALOG").lifecycleFields;
      expect(declared.length).toBeGreaterThan(0);
      expect(f.ledger.surfaceSnapshot("REWARDS_CATALOG").manifest.lifecycleFields).toEqual(declared);
      const registered = await prepareDisposableNativeRegistry(f, r1.observedAt,
        { registrationIngress: ingressWith(f, [{ bytes: r1.bytes }], r1.observedAt) });
      expect(registered.sets).toHaveLength(1);
      // The exemption is the reviewed fact only: the registered source asserts no lifecycle field.
      const source = f.ledger.db.prepare("SELECT registry_json FROM sources WHERE active=1").get();
      const fact = JSON.parse(source.registry_json).facts[0];
      expect(fact.assertions.map((assertion) => assertion.field)).toEqual(["canonicalEntityId", "sourceUrl"]);
      expect(fact.lifecycleFields).toEqual([]);
    } finally { f.cleanup(); }
  }, 120_000);
});

describe("the boundary is stated honestly", () => {
  it("a change the reader does not keep (a script) registers: scripts are provenance, never reviewed", async () => {
    const scripted = edit(r1.bytes, "</body>", "<script>window.__unreviewed = \"Earn 1%\";</script></body>");
    const f = await productionFixture(r1.observedAt, { registration: scripted });
    try {
      const registered = await governedRegistry(f, r1.observedAt,
        { registrationIngress: ingressWith(f, [{ bytes: scripted }], r1.observedAt) });
      expect(registered.sets).toHaveLength(1);
      expect(f.ledger.db.prepare("SELECT content_hash FROM candidate_capture_receipts").get().content_hash).toBe(sha256(scripted));
    } finally { f.cleanup(); }
  }, 120_000);

  it("the gateway re-checks the page itself: a receipt row naming unreviewed bytes cannot register", async () => {
    // The fixture's host attestation is bound to the changed bytes too, so only the page check can refuse.
    const changed = edit(r1.bytes, "you earn unlimited 3% cash back<sup>1</sup>", "you earn unlimited 2% cash back<sup>1</sup>");
    const f = await productionFixture(r1.observedAt, { registration: changed });
    try {
      // Written straight into the state root, as a pre-S3a ingress or a tampered ledger would: only the gateway stands between it and registration.
      const direct = async ({ source, sourceUrl }) => {
        const { canonicalJson, hashJson } = f.control;
        const raw = f.captures.persistCaptureObject(f.stateRoot, changed);
        const put = (ref) => f.ledger.db.prepare("INSERT INTO capture_objects(object_hash,content_hash,byte_length,relative_path,created_at) VALUES (?,?,?,?,?) ON CONFLICT(object_hash) DO NOTHING")
          .run(ref.objectHash, ref.contentHash, ref.byteLength, path.relative(f.stateRoot, f.captures.readVerifiedCaptureObject(f.stateRoot, ref).path), r1.observedAt);
        put(raw);
        // Bound exactly as the ingress binds (G1-R R0): to the source completed with the captured hash.
        const receipt = { schemaVersion: 2, receiptType: "CANDIDATE_PINNED_FETCH", sourceId: source.sourceId,
          sourceRegistryHash: hashJson(completePilotRegistrationSource(source, raw.objectHash)),
          sourceRole: "PRIMARY", requestedUrl: sourceUrl.url, finalUrl: sourceUrl.url, finalHost: "paypal.com", allowedHosts: ["paypal.com"],
          redirectHosts: ["paypal.com"], sourceFetchMode: "HTTP", transport: "PINNED_HTTPS", httpStatus: 200, contentType: "text/html; charset=utf-8",
          selectorRef: null, contentHash: raw.contentHash, objectHash: raw.objectHash, byteLength: raw.byteLength, retrievedAt: r1.observedAt };
        const rr = f.captures.persistCaptureObject(f.stateRoot, Buffer.from(canonicalJson(receipt) + "\n"));
        put(rr);
        f.ledger.db.prepare(`INSERT INTO candidate_capture_receipts(receipt_hash,source_id,source_registry_hash,source_role,requested_url,final_url,
          final_host,allowed_hosts_json,redirect_hosts_json,fetch_mode,http_status,content_type,selector_ref,content_object_hash,content_hash,byte_length,retrieved_at,created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(rr.objectHash, source.sourceId, receipt.sourceRegistryHash, "PRIMARY", sourceUrl.url, sourceUrl.url,
          "paypal.com", "[\"paypal.com\"]", "[\"paypal.com\"]", "HTTP", 200, receipt.contentType, null, raw.objectHash, raw.contentHash, raw.byteLength, r1.observedAt, r1.observedAt);
        return { sourceId: source.sourceId, sourceRole: "PRIMARY", requestedUrl: sourceUrl.url, finalUrl: sourceUrl.url, contentHash: raw.contentHash,
          objectHash: raw.objectHash, byteLength: raw.byteLength, retrievedAt: r1.observedAt, selectorRef: null, receiptHash: rr.objectHash };
      };
      await expect(prepareDisposableNativeRegistry(f, r1.observedAt, { registrationIngress: direct }))
        .rejects.toThrow("REGISTRATION_BINDING_MISMATCH");
      expect(f.ledger.sourceSnapshot(f.sources[0].sourceId)).toBeNull();
    } finally { f.cleanup(); }
  }, 120_000);

  it("unsigned diagnostic bytes cannot enter through the TEST replay route, which stays bound to its one retained package", async () => {
    const f = await createDisposableNativeRewards({ now: r1.observedAt, snapshot: SNAPSHOT, parent: tmp, selected: [PAYPAL_ID],
      registrationPages: { [PAYPAL_ID]: r1.bytes }, planFactory: planFactory(r1.observedAt) });
    try {
      await expect(prepareDisposableNativeRegistry(f, r1.observedAt)).rejects.toMatchObject({ code: "TEST_REPLAY_PACKAGE_MISMATCH" });
      expect(f.ledger.sourceSnapshot(f.sources[0].sourceId)).toBeNull();
    } finally { f.cleanup(); }
  }, 120_000);
});
