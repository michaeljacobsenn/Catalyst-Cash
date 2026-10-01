// The daily boundary under the one shared HTML interpretation (S3b).
//
// Before S3b the page-frame and parser-divergence checks ran only at registration; a daily capture
// was read by the regular-expression reader alone. Here every case runs through the production
// registration ingress (its requests admitted against a disposable acquisition ledger), and through
// a later daily capture: a FULL attempt served the page, the production anchor build (the accepted
// reader re-derives the extract and reads every reviewed fact), and for every page the daily path
// reads, the native compiler (record-control release verification with the capture, and the
// compiler's independent v6 replay).
//
// What is real: the retained 2026-09-24 PayPal pages r1 (registration) and r2 (daily), unsigned
// diagnostic bytes retained verbatim; the production candidate ingress, gateway, anchor builder,
// reader, record control and compiler; the plan projected by production code; the reviewed spec.
// What is TEST: the network (simulated in process; no page is fetched), the ledgers and every key.
// Every modified page is a SYNTHETIC ADVERSARIAL MODIFICATION of those bytes, never evidence.
//
// Expectations come from the browser, not from the reader. Each case states by hand whether a
// browser renders the inserted marker, and that is checked against an offline Chromium (every
// request aborted; scripting on, no script executed: CSP script-src 'none'; no author style sheet),
// on the same modified page. Where this interpretation deliberately reads differently from what
// Chromium's innerText shows, the case names the declared deviation before it runs. A rendered
// changed rate must refuse with the values actually observed; an unrendered insertion must leave
// the extract byte-identical and read the same values. The historical version-2 reader is run on
// the same bytes and its verdict recorded beside it, so the cases it read wrongly are named.
import { layGovernedRegistrationBase } from "./test-helpers/governed-pilot-release.mjs";
import crypto from "node:crypto";
import dnsPromises from "node:dns/promises";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { pilotCohortFromManifest, projectPilotRecordWatchPlan } from "./freshness-pilot-plan-projection.mjs";
import { pilotProofSpecRecord, readPilotPageFact, validatePilotProofSpec } from "./freshness-pilot-proof-spec.mjs";
import { assemblePilotAnchorFromPublishedAttempt } from "./freshness-pilot-anchor-build.mjs";
import { createAccountedRequestScheduler } from "./acquisition-grant-ledger.mjs";
import {
  compileAuthenticatedNativeRewardsConsumerReceipt, intakeAuthenticatedNativeRewardsRelease,
} from "./rewards-native-record-consumer-compiler.mjs";
import { applyRecordProofRenderedPatch } from "./runtime-patches/record-proof-rendered.mjs";
import {
  createDisposableNativeRewards, disposableAnchorAssemblyInputs, disposableRecordJudgeSigner, prepareDisposableNativeRegistry,
  publishDisposableFullAttempt,
  registrationCaptureTemplate,
} from "./test-helpers/disposable-native-rewards.mjs";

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
const POLICY_BYTES = fs.readFileSync("catalog/pilot-real-page-registration.json");
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const diagnostic = (name) => {
  const response = JSON.parse(fs.readFileSync("scripts/test-fixtures/retained-evidence/" + name, "utf8")).captures[0];
  return { bytes: Buffer.from(response.bodyBase64, "base64"), observedAt: response.observedAt };
};
const r1 = diagnostic("paypal-cashback-diagnostic-v2-round-1-5.json");
const r2 = diagnostic("paypal-cashback-diagnostic-v2-round-2-5.json");
const insert = (bytes, anchor, markup, where = "before") => {
  const text = bytes.toString("utf8");
  expect(text.split(anchor).length, anchor).toBe(2);
  return Buffer.from(text.replace(anchor, where === "before" ? markup + anchor : anchor + markup));
};
const atBodyEnd = (markup) => (bytes) => insert(bytes, "</body>", markup);

// The marker: a statement of a different catch-all rate, in the reviewed spec's own wording.
const MARKER = "earn 5% cash back on all other purchases everywhere Mastercard is accepted";
const CHANGED = `<p>${MARKER}</p>`;
// Always rendered on this page: proves the oracle rendered the page at all.
const CONTROL = "PayPal Cashback Mastercard";
// Another card of the plan: its name competes with this record's on a dedicated page.
const RIVAL = "Venmo Credit Card";
const rivals = (markup, times = 40) => Array.from({ length: times }, () => markup).join("");
const nested = (depth, inner) => "<div>".repeat(depth) + inner + "</div>".repeat(depth);
const disclosureChain = (levels) => {
  let markup = `<button aria-expanded="false" aria-controls="s3b-1">L0</button>`;
  for (let level = 1; level <= levels; level += 1) {
    markup += `<div id="s3b-${level}" hidden>` + (level < levels ? `<button aria-expanded="false" aria-controls="s3b-${level + 1}">L${level}</button>` : CHANGED);
  }
  return markup + "</div>".repeat(levels);
};

// Declared deviations of this interpretation from Chromium's innerText (named before running).
const DISCLOSED_CONTENT_READ = "DISCLOSED_CONTENT_READ"; // a collapsed disclosure panel is read
const COMPETITION_COUNTS_UNRENDERED = "COMPETITION_COUNTS_UNRENDERED"; // rival names count wherever they are text

// Daily outcomes: { read: true } (every reviewed fact read, the reviewed values) or { code, observed? }.
// `sameExtract`: the unmodified page's extract, byte for byte. `browser`: Chromium renders the marker
// (null: the case inserts no marker sentence). `v2`: the historical reader's measured verdict.
const READ_SAME = { read: true, sameExtract: true };
const READ_CHANGED_EXTRACT = { read: true, sameExtract: false };
const CONTRADICTORY = { code: "PILOT_PROOF_FACT_CONTRADICTORY", observed: ["1.5", "5"], sameExtract: false };
const CASES = [
  // [label, modify, browser renders the marker, declared deviation, daily outcome, v2 verdict]
  ["the unmodified page (positive case)", (b) => b, null, null, READ_SAME, "READ"],
  // Where the parser places content: a browser renders it, so the reader reads it.
  ["a changed rate after </body>", (b) => insert(b, "</body>", CHANGED, "after"), true, null, CONTRADICTORY, "READ"],
  ["a changed rate after </html>", (b) => Buffer.concat([b, Buffer.from(CHANGED)]), true, null, CONTRADICTORY, "READ"],
  ["a changed rate inside <head>", (b) => insert(b, "</head>", CHANGED), true, null, CONTRADICTORY, "READ"],
  ["a <title/> spoof holding a fake body", (b) => insert(b, "</head>", "<title/><body>" + CHANGED + "</body></title>"), false, null, READ_SAME, "SOURCE_LOCATOR_SCOPE_ANCHOR_UNRESOLVED"],
  // Where comments and raw-text elements end.
  ["a changed rate after an abrupt comment <!-->", atBodyEnd("<!-->" + CHANGED + "<!-- -->"), true, null, CONTRADICTORY, "READ"],
  ["a changed rate after an abrupt comment <!--->", atBodyEnd("<!--->" + CHANGED + "<!-- -->"), true, null, CONTRADICTORY, "READ"],
  ["a changed rate after a --!> comment close", atBodyEnd("<!-- a --!>" + CHANGED + "<!-- -->"), true, null, CONTRADICTORY, "READ"],
  ["a changed rate after a script end tag with an attribute", atBodyEnd("<script></script x>" + CHANGED + "<script></script>"), true, null, CONTRADICTORY, "READ"],
  ["a changed rate after a comment wrapping <script>", atBodyEnd("<!-- <script> -->" + CHANGED + "<script></script>"), true, null, CONTRADICTORY, "READ"],
  ["a changed rate inside a double-escaped script", atBodyEnd("<script><!--<script></script>" + CHANGED + "--></script>"), false, null, READ_SAME, "PILOT_PROOF_FACT_CONTRADICTORY"],
  ["a changed rate inside template content", atBodyEnd("<template>" + CHANGED + "</template>"), false, null, READ_SAME, "READ"],
  ["a changed rate inside noscript (scripting on)", atBodyEnd("<noscript>" + CHANGED + "</noscript>"), false, null, READ_SAME, "READ"],
  // Hiding.
  ["a changed rate under the hidden attribute", atBodyEnd("<div hidden>" + CHANGED + "</div>"), false, null, READ_SAME, "PILOT_PROOF_FACT_CONTRADICTORY"],
  ["a changed rate under an inline display:none", atBodyEnd('<div style="display: none">' + CHANGED + "</div>"), false, null, READ_SAME, "PILOT_PROOF_FACT_CONTRADICTORY"],
  ["a changed rate in a hidden tab panel", atBodyEnd('<div role="tabpanel" hidden>' + CHANGED + "</div>"), false, null, READ_SAME, "PILOT_PROOF_FACT_CONTRADICTORY"],
  ["a changed rate under aria-hidden (rendered; hidden only from assistive technology)", atBodyEnd('<div aria-hidden="true">' + CHANGED + "</div>"), true, null, CONTRADICTORY, "PILOT_PROOF_FACT_CONTRADICTORY"],
  ["a changed rate under a display:none that a later declaration overrides (refused: last-wins is not modelled)", atBodyEnd('<div style="display:none;display:block">' + CHANGED + "</div>"), true, null,
    { code: "SOURCE_HTML_STYLE_UNINTERPRETABLE", sameExtract: false }, "PILOT_PROOF_FACT_CONTRADICTORY"],
  ["a changed rate under hidden, shown again by an inline display (refused: rendered, not modelled)", atBodyEnd('<div hidden style="display:block">' + CHANGED + "</div>"), true, null,
    { code: "SOURCE_HTML_STYLE_UNINTERPRETABLE", sameExtract: false }, "PILOT_PROOF_FACT_CONTRADICTORY"],
  // Disclosure panels.
  ["a changed rate in a collapsed disclosure panel its button reveals", atBodyEnd(
    '<button type="button" aria-expanded="false" aria-controls="s3b-panel">More</button><div id="s3b-panel" style="display:none">' + CHANGED + "</div>"),
  false, DISCLOSED_CONTENT_READ, CONTRADICTORY, "PILOT_PROOF_FACT_CONTRADICTORY"],
  ["a changed rate in a panel whose id is duplicated (never revealed)", atBodyEnd(
    '<button aria-expanded="false" aria-controls="s3b-dup">More</button><div id="s3b-dup" hidden>' + CHANGED + '</div><div id="s3b-dup" hidden>x</div>'),
  false, null, READ_CHANGED_EXTRACT, "PILOT_PROOF_FACT_CONTRADICTORY"],
  ["a changed rate in a panel whose button is disabled", atBodyEnd(
    '<button disabled aria-expanded="false" aria-controls="s3b-off">More</button><div id="s3b-off" hidden>' + CHANGED + "</div>"),
  false, null, READ_CHANGED_EXTRACT, "PILOT_PROOF_FACT_CONTRADICTORY"],
  ["a disclosure chain deeper than the bound (refused, never read partly)", atBodyEnd(disclosureChain(8)), false, DISCLOSED_CONTENT_READ,
    { code: "SOURCE_HTML_DISCLOSURE_UNBOUNDED", sameExtract: false }, "PILOT_PROOF_FACT_CONTRADICTORY"],
  // Declarative shadow DOM.
  ["a changed rate in a light child assigned to a shadow slot", atBodyEnd('<div><template shadowrootmode="open"><slot name="s"></slot></template><p slot="s">' + MARKER + "</p></div>"),
    true, null, CONTRADICTORY, "PILOT_PROOF_FACT_CONTRADICTORY"],
  ["a changed rate in a light child no slot renders", atBodyEnd('<div><template shadowrootmode="open"><slot name="s"></slot></template><p>' + MARKER + "</p></div>"),
    // The host is a container, so its (empty) structure is in the extract; the unassigned text is not.
    false, null, READ_CHANGED_EXTRACT, "PILOT_PROOF_FACT_CONTRADICTORY"],
  // Markup the interpretation cannot decide: refused.
  ["a changed rate in rendered SVG text (refused)", atBodyEnd("<svg><text>" + MARKER + "</text></svg>"), true, null,
    { code: "SOURCE_HTML_SVG_TEXT_UNSUPPORTED", sameExtract: false }, "PILOT_PROOF_FACT_CONTRADICTORY"],
  ["a forged structure delimiter by character reference (refused)", atBodyEnd("<p>&#x1e;C:div&#x1f; x</p>"), null, null,
    { code: "SOURCE_HTML_RESERVED_CHARACTER", sameExtract: false }, "READ"],
  ["nesting deeper than 512 elements (refused)", atBodyEnd(nested(520, "x")), null, null,
    { code: "SOURCE_HTML_DEPTH_EXCEEDED", sameExtract: false }, "READ"],
  // Structure and identity.
  ["malformed list nesting (implied </li>) with no fact change", atBodyEnd("<div><ul><li>Note<li>Another note</ul></div>"), null, null, READ_CHANGED_EXTRACT, "SOURCE_LOCATOR_STRUCTURE_INVALID"],
  ["a rival product named more often than this one", atBodyEnd(rivals("<section><h2>" + RIVAL + "</h2></section>")), null, null,
    { code: "SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT", sameExtract: false }, "SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT"],
  ["the same rival product, hidden (a rival counts wherever it is text)", atBodyEnd("<div hidden>" + rivals("<section><h2>" + RIVAL + "</h2></section>") + "</div>"),
    null, COMPETITION_COUNTS_UNRENDERED, { code: "SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT", sameExtract: true }, "SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT"],
  ["the same rival product, split inside a word by <wbr> (rendered whole)", atBodyEnd(rivals("<section><h2>Ven<wbr>mo Credit Card</h2></section>")),
    null, null, { code: "SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT", sameExtract: false }, "READ"],
  ["the same rival product, broken by a hidden character inside the word (rendered whole)",
    atBodyEnd(rivals("<section><h2>Ven<span hidden>x</span>mo Credit Card</h2></section>")), null, null,
    { code: "SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT", sameExtract: false }, "READ"],
  ["the same rival product, broken by a hidden space inside the word (rendered whole)",
    atBodyEnd(rivals('<section><h2>Ven<span style="display:none"> </span>mo Credit Card</h2></section>')), null, null,
    { code: "SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT", sameExtract: false }, "READ"],
  // What the change is.
  ["the same value restated, rendered", atBodyEnd("<p>earn 1.5% cash back on all other purchases everywhere Mastercard is accepted</p>"), null, null, READ_CHANGED_EXTRACT, "READ"],
  ["a changed value in other words (outside every reviewed template: not seen)", atBodyEnd("<p>From today every other purchase earns 5 percent back.</p>"), null, null, READ_CHANGED_EXTRACT, "READ"],
  ["a materially changed catch-all rate everywhere", (b) => Buffer.from(b.toString("utf8").replaceAll("1.5% cash back", "2% cash back")), null, null,
    { code: "PILOT_PROOF_FACT_CHANGED", observed: ["2"], sameExtract: false }, "PILOT_PROOF_FACT_CHANGED"],
];

async function withSimulatedNetwork(bytes, instant, run) {
  const { lookup } = dnsPromises, { request } = https;
  dnsPromises.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  https.request = (options, callback) => {
    const outgoing = new EventEmitter();
    outgoing.destroy = (error) => { if (error) outgoing.emit("error", error); };
    outgoing.end = () => queueMicrotask(() => {
      const response = new PassThrough();
      response.statusCode = 200;
      response.headers = { "content-type": "text/html; charset=utf-8" };
      response.setTimeout = () => response;
      callback(response);
      response.end(bytes);
    });
    return outgoing;
  };
  vi.useFakeTimers({ now: new Date(instant), toFake: ["Date"] });
  try {
    return await run();
  } finally {
    vi.useRealTimers();
    dnsPromises.lookup = lookup;
    https.request = request;
  }
}

let tmp, browser, versionTwo;
const planFactory = (at) => async ({ hashJson }) => projectPilotRecordWatchPlan({
  appPlan: await buildCatalogRecordWatchPlan({ generatedAt: at }), cohort: pilotCohortFromManifest(MANIFEST), hashJson, generatedAt: at }).plan;
const fixture = (now, registration, daily) => createDisposableNativeRewards({ now, snapshot: SNAPSHOT, parent: tmp, selected: [PAYPAL_ID],
  registrationPages: { [PAYPAL_ID]: registration }, realPages: { [PAYPAL_ID]: daily }, proofSpecRecords: SPEC.records,
  planFactory: planFactory(now), testReplayVerifier: false, recordExpiryOffsetsMs: { [PAYPAL_ID]: 86_400_000 } });
// The production ingress, every request admitted against a disposable acquisition ledger.
const ingress = (f, bytes, instant) => async ({ source, sourceUrl, registrationPolicyHash }) => {
  const capture = await f.native("lib/candidate-capture.mjs");
  const requestScheduler = createAccountedRequestScheduler({ ledgerPath: path.join(f.root, "acquisition-ledger.jsonl"),
    campaign: "s3b-daily-boundary", attemptId: crypto.randomBytes(16).toString("hex"), maximumStarts: 6,
    wait: async () => {}, clock: () => 0 });
  try {
    return await withSimulatedNetwork(bytes, instant, () => capture.captureCandidateSource(f.ledger, source,
      { role: "PRIMARY", url: sourceUrl.url, registrationPolicyHash, requestScheduler }));
  } finally { requestScheduler.close(); }
};

// The oracle: the modified page in an offline Chromium, scripting on and nothing executed.
async function browserRenders(bytes, marker) {
  const context = await browser.newContext({ javaScriptEnabled: true });
  try {
    await context.route("**/*", (route) => (route.request().url() === "https://reference.invalid/page"
      ? route.fulfill({ status: 200, body: bytes, headers: { "content-type": "text/html; charset=utf-8",
        "content-security-policy": "default-src 'none'; script-src 'none'; style-src-elem 'none'; style-src-attr 'unsafe-inline'" } })
      : route.abort()));
    const tab = await context.newPage();
    await tab.goto("https://reference.invalid/page");
    const text = (await tab.evaluate(() => document.body.innerText)).replace(/\s+/gu, " ");
    return { control: text.includes(CONTROL), marker: text.includes(marker) };
  } finally {
    await context.close();
  }
}

// The historical version-2 reader (the rendered patch without the interpretation layer), on the same bytes.
function versionTwoOutcome(f, bytes) {
  const record = f.plan.records.find((row) => row.recordId === PAYPAL_ID);
  try {
    const extractText = versionTwo.deriveCatalogRecordHtmlProofExtract({ captureBytes: bytes }).toString("utf8");
    const competing = versionTwo.catalogRecordHtmlProofCompetingIdentities(f.plan.records.map((row) => row.recordIdentity),
      record.recordIdentity.canonicalEntityId);
    const scoped = versionTwo.renderedCatalogRecordHtmlProofScope({ extractText, recordIdentity: record.recordIdentity,
      siblingRecordIdentities: [], competingRecordIdentities: competing });
    if (scoped.errors.length) return scoped.errors[0];
    const spec = pilotProofSpecRecord(f.proofSpec, record);
    for (const assertion of record.requiredAssertions) {
      const entry = spec.assertions.find((row) => row.fieldPath === assertion.fieldPath);
      if (["TRANSPORT_RECEIPT", "INTERNAL_REVIEW_METADATA"].includes(entry.basis)) continue;
      readPilotPageFact({ entry, assertion, scopeText: scoped.scope, recordId: PAYPAL_ID });
    }
    return "READ";
  } catch (error) {
    return error.code || String(error.message);
  }
}

beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "shared-html-daily-boundary-")));
  const historical = path.join(tmp, "version-two-runtime");
  for (const [name, encoded] of JSON.parse(zlib.gunzipSync(fs.readFileSync("scripts/runtime-patches/base-runtime.json.gz")))) {
    if (name.startsWith("node_modules/")) continue;
    fs.mkdirSync(path.dirname(path.join(historical, name)), { recursive: true });
    fs.writeFileSync(path.join(historical, name), Buffer.from(encoded, "base64"));
  }
  applyRecordProofRenderedPatch(historical);
  versionTwo = await import(pathToFileURL(path.join(historical, "lib/catalog-record-html-proof.mjs")).href);
  browser = await chromium.launch({ headless: true });
}, 120_000);
afterAll(async () => {
  await browser?.close();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

describe("the oracle: what a browser renders of each modified daily page, deviations declared", () => {
  it.each(CASES.filter((row) => row[2] !== null))("%s", async (_label, modify, renders, deviation) => {
    const seen = await browserRenders(modify(r2.bytes), MARKER);
    expect(seen.control, "the oracle rendered the page").toBe(true);
    expect(seen.marker).toBe(renders);
    // A declared deviation is real: the browser does not show what the interpretation reads.
    if (deviation === DISCLOSED_CONTENT_READ) expect(seen.marker).toBe(false);
  }, 60_000);
  it("hidden rival names are not rendered, yet count as competition (declared)", async () => {
    const [, modify] = CASES.find((row) => row[3] === COMPETITION_COUNTS_UNRENDERED);
    const seen = await browserRenders(modify(r2.bytes), RIVAL);
    expect(seen).toEqual({ control: true, marker: false });
  }, 60_000);
});

describe("registration: the production ingress reads the page as the daily reader does", () => {
  let f, reviewedExtract;
  beforeAll(async () => {
    f = await fixture(r1.observedAt, r1.bytes, r2.bytes);
    reviewedExtract = sha256(f.html.deriveCatalogRecordHtmlProofExtract({ captureBytes: r1.bytes }));
  }, 180_000);
  afterAll(() => f?.cleanup());
  it.each(CASES)("%s", async (label, modify, _renders, _deviation, daily) => {
    const bytes = modify(r1.bytes);
    const run = ingress(f, bytes, r1.observedAt)({ source: registrationCaptureTemplate(f.sources[0]), sourceUrl: f.sources[0].urls[0], registrationPolicyHash: sha256(POLICY_BYTES) });
    // The reviewed page registers only when what it renders is unchanged: the same extract, one title.
    // A second <title> element refuses on its own; so does anything the interpretation refuses.
    const registers = daily.sameExtract === true && !label.includes("<title/>") && !daily.code;
    if (registers) {
      await expect(run).resolves.toMatchObject({ contentHash: sha256(bytes) });
      expect(sha256(f.html.deriveCatalogRecordHtmlProofExtract({ captureBytes: bytes }))).toBe(reviewedExtract);
    } else {
      await expect(run).rejects.toMatchObject({ code: "REGISTRATION_CAPTURE_EXTRACT_UNREVIEWED" });
    }
  }, 60_000);
});

describe("daily: a later FULL capture of the modified page, through the anchor build and the compiler", () => {
  let f, authority, reviewedExtract;
  const outcomes = [];
  beforeAll(async () => {
    f = await fixture(r2.observedAt, r1.bytes, r2.bytes);
    authority = await governedRegistry(f, r2.observedAt, { registrationIngress: ingress(f, r1.bytes, r1.observedAt) });
    reviewedExtract = sha256(f.html.deriveCatalogRecordHtmlProofExtract({ captureBytes: r2.bytes }));
  }, 300_000);
  afterAll(() => {
    f?.cleanup();
    fs.mkdirSync(".local-test-logs/s3b", { recursive: true });
    fs.writeFileSync(".local-test-logs/s3b/daily-boundary-outcomes.json", JSON.stringify(outcomes, null, 2) + "\n");
  });
  it.each(CASES.map((row, index) => [...row, index]))("%s", async (label, modify, _renders, _deviation, expected, expectedV2, index) => {
    const bytes = modify(r2.bytes);
    f.realPages[PAYPAL_ID] = bytes;
    // Each capture is a later attempt at its own instant, one minute apart.
    const at = new Date(Date.parse(r2.observedAt) + (index + 1) * 60_000).toISOString();
    f.setLedgerNow(at);
    let outcome;
    let extractSha256 = null;
    try {
      extractSha256 = sha256(f.html.deriveCatalogRecordHtmlProofExtract({ captureBytes: bytes }));
    } catch { /* the interpretation refuses; the anchor build below reports the code */ }
    try {
      const attempt = await publishDisposableFullAttempt(f, { now: at, authority, retrievedAtFor: () => at });
      const assembly = await disposableAnchorAssemblyInputs(f, { now: at, published: attempt });
      const anchor = await assemblePilotAnchorFromPublishedAttempt({ ...assembly, appSnapshotCommit: SNAPSHOT,
        signRecordJudge: await disposableRecordJudgeSigner(f, { attemptId: attempt.attempt.attemptId }) });
      if (!f.ledger.getMeta("governed_release_id")) f.ledger.setMeta("governed_release_id", assembly.releaseId);
      expect(anchor.bindings[0].sources[0].captureHash).toBe(sha256(bytes));
      const values = Object.fromEntries(anchor.bindings[0].assertions.map((row) => [row.fieldPath, row.value]));
      const reviewedCardName = "PayPal Cashback Mastercard";
      expect(values).toMatchObject({ "/cardKey": reviewedCardName, "/catch-all": 1.5, "/currency": "CASH" });
      // The release is verified by record control (with the hash-bound capture) and re-derived by the
      // compiler, whose independent v6 replay must prove the same catch-all rate from the same bytes.
      const capability = await intakeAuthenticatedNativeRewardsRelease({ nativeRuntimeRoot: f.runtimeRoot,
        releaseDirectory: anchor.directory, ledger: f.ledger, appSnapshotCommit: SNAPSHOT, asOf: at });
      const compiled = await compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf: at });
      expect(compiled.receipt.rows["PayPal Cashback Mastercard"]).toMatchObject({ observedAt: at, provedClaimIds: ["rate:catch-all"] });
      outcome = { read: true };
    } catch (error) {
      outcome = { code: error.code === "ANCHOR_RECORD_IDENTITY_UNRESOLVED" ? error.errors[0] : error.code || String(error.message),
        ...(error.observed ? { observed: [...error.observed].map((value) => JSON.parse(value)).map(String).sort() } : {}) };
    }
    const v2 = versionTwoOutcome(f, bytes);
    outcomes.push({ case: label, synthetic: index > 0, rawSha256: sha256(bytes), extractSha256, daily: outcome, versionTwo: v2 });
    if (expected.read) {
      expect(outcome).toEqual({ read: true });
    } else {
      expect(outcome).toEqual({ code: expected.code, ...(expected.observed ? { observed: expected.observed } : {}) });
    }
    expect(extractSha256 === reviewedExtract, "the extract is the unmodified page's exactly").toBe(expected.sameExtract);
    expect(v2, "the version-2 reader's verdict on these bytes").toBe(expectedV2);
  }, 180_000);

  it("an anchor stamped with the version-2 contract hash is refused, though PayPal's extract bytes are identical under both", async () => {
    const V2_CONTRACT = "32e00abc24f96ceccb8d326b6cba90d9a7e991059b2e19cb48844ec31ea8c4bd";
    const at = new Date(Date.parse(r2.observedAt) + 120 * 60_000).toISOString();
    f.realPages[PAYPAL_ID] = r2.bytes;
    f.setLedgerNow(at);
    expect(f.html.deriveCatalogRecordHtmlProofExtractV2({ captureBytes: r2.bytes })
      .equals(f.html.deriveCatalogRecordHtmlProofExtract({ captureBytes: r2.bytes }))).toBe(true);
    const attempt = await publishDisposableFullAttempt(f, { now: at, authority, retrievedAtFor: () => at });
    const assembly = await disposableAnchorAssemblyInputs(f, { now: at, published: attempt });
    const refused = await (async () => {
      const anchor = await assemblePilotAnchorFromPublishedAttempt({ ...assembly,
        html: { ...assembly.html, hashCatalogRecordHtmlProofContract: () => V2_CONTRACT }, appSnapshotCommit: SNAPSHOT,
        signRecordJudge: await disposableRecordJudgeSigner(f, { attemptId: attempt.attempt.attemptId }) });
      expect(anchor.bindings[0].sources[0].extractionContractHash).toBe(V2_CONTRACT);
      const capability = await intakeAuthenticatedNativeRewardsRelease({ nativeRuntimeRoot: f.runtimeRoot,
        releaseDirectory: anchor.directory, ledger: f.ledger, appSnapshotCommit: SNAPSHOT, asOf: at });
      await compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf: at });
      return null;
    })().catch((error) => error);
    // Record control compares each source's extraction contract hash with the current one; the same page and
    // flow with the current hash is the positive case above, which reads. Only the stamped hash differs here.
    expect(refused?.message ?? "accepted").toBe("record receipt source closure is invalid");
  }, 180_000);

  it("the version-2 reader's verdict differs from this one on exactly these pages (pinned, so neither drifts silently)", () => {
    const differing = outcomes.filter((row) => (row.daily.read ? "READ" : row.daily.code) !== row.versionTwo).map((row) => row.case);
    expect(differing).toEqual([
      "a changed rate after </body>",
      "a changed rate after </html>",
      "a changed rate inside <head>",
      "a <title/> spoof holding a fake body",
      "a changed rate after an abrupt comment <!-->",
      "a changed rate after an abrupt comment <!--->",
      "a changed rate after a --!> comment close",
      "a changed rate after a script end tag with an attribute",
      "a changed rate after a comment wrapping <script>",
      "a changed rate inside a double-escaped script",
      "a changed rate under the hidden attribute",
      "a changed rate under an inline display:none",
      "a changed rate in a hidden tab panel",
      "a changed rate under a display:none that a later declaration overrides (refused: last-wins is not modelled)",
      "a changed rate under hidden, shown again by an inline display (refused: rendered, not modelled)",
      "a changed rate in a panel whose id is duplicated (never revealed)",
      "a changed rate in a panel whose button is disabled",
      "a disclosure chain deeper than the bound (refused, never read partly)",
      "a changed rate in a light child no slot renders",
      "a changed rate in rendered SVG text (refused)",
      "a forged structure delimiter by character reference (refused)",
      "nesting deeper than 512 elements (refused)",
      "malformed list nesting (implied </li>) with no fact change",
      "the same rival product, split inside a word by <wbr> (rendered whole)",
      "the same rival product, broken by a hidden character inside the word (rendered whole)",
      "the same rival product, broken by a hidden space inside the word (rendered whole)"
    ]);
  });
});
