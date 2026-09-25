import assert from "node:assert/strict";
import test from "node:test";
import { boundedScopedCompilerInternals, compileVerifiedScopedOccurrence } from "./bounded-scoped-compiler.mjs";

const expected = { occurrence: "daily:2026-09-20", claimToken: "claim-token", owner: "owner", ownerEpoch: 1, authorityHash: "a".repeat(64), authorityEpoch: 1, cohortHash: "b".repeat(64), selectionHash: "c".repeat(64) };

test("refuses compilation before native intake when the published SCOPED attempt is unavailable", async () => {
  await assert.rejects(compileVerifiedScopedOccurrence({
    catalogLedger: { verifyPublishedAttempt: () => null }, attemptId: "scoped-attempt", expected,
    nativeRuntimeRoot: "/unreachable", releaseDirectory: "/unreachable", appSnapshotCommit: "e".repeat(40),
    asOf: "2026-09-20T13:05:00.000Z", pilot: {}, ledgerPath: "/unreachable",
  }), /PUBLISHED_ATTEMPT_REQUIRED/);
});

test("projects changed SCOPED native-replayed bytes as selected debt", () => {
  const record = { recordId: "record-0", recordValueHash: "a".repeat(64), proofTargetHash: "b".repeat(64), sourceUrl: "https://issuer.example/terms" };
  const fullBinding = { recordValueHash: record.recordValueHash, proofTargetHash: record.proofTargetHash,
    sources: [{ url: record.sourceUrl, finalUrl: record.sourceUrl, captureHash: "c".repeat(64), contentHash: "d".repeat(64), sourceRole: "PRIMARY" }] };
  const receipt = { requestedUrl: record.sourceUrl, finalUrl: record.sourceUrl, capture: { contentHash: "c".repeat(64) }, sourceRole: "PRIMARY" };
  assert.deepEqual(boundedScopedCompilerInternals.unchangedFullEvidence(record, { runtimeBindingPrepared: true },
    fullBinding, receipt, "e".repeat(64)), { recordId: record.recordId, runtimeBindingPrepared: false,
    reasonCodes: ["SCOPED_FULL_EVIDENCE_CHANGED"] });
});

// The comparison's state matrix: the record extract and the V5 replay decide, never the raw bytes alone.
test("an unchanged extract and V5 replay are unchanged evidence whatever the raw bytes; any other change is debt", () => {
  const h = (character) => character.repeat(64);
  const record = { recordId: "record-0", recordValueHash: h("a"), proofTargetHash: h("b"), sourceUrl: "https://issuer.example/card" };
  const fullBinding = { recordValueHash: record.recordValueHash, proofTargetHash: record.proofTargetHash,
    sources: [{ url: record.sourceUrl, finalUrl: record.sourceUrl + "/", captureHash: h("c"), contentHash: h("d"), sourceRole: "PRIMARY", captureMediaType: "text/html" }] };
  const fullRow = { contentHash: h("5"), evidenceCaptureHash: h("6"), recordEvidenceBinding: { recordId: record.recordId } };
  const semantic = { semanticStatus: "VERIFIED", contentHash: h("5"), evidenceCaptureHash: h("6") };
  const receipt = (captureHash) => ({ requestedUrl: record.sourceUrl, finalUrl: record.sourceUrl + "/", capture: { contentHash: captureHash },
    sourceRole: "PRIMARY", mediaTypeEssence: "text/html" });
  const compare = (overrides = {}) => boundedScopedCompilerInternals.unchangedFullEvidence(overrides.record ?? record,
    { runtimeBindingPrepared: true }, overrides.fullBinding ?? fullBinding, overrides.receipt ?? receipt(h("c")),
    "extract" in overrides ? overrides.extract : h("d"), "fullRow" in overrides ? overrides.fullRow : fullRow,
    "semantic" in overrides ? overrides.semantic : semantic);
  const eligible = { recordId: "record-0", runtimeBindingPrepared: true, reasonCodes: [] };
  const changed = { recordId: "record-0", runtimeBindingPrepared: false, reasonCodes: ["SCOPED_FULL_EVIDENCE_CHANGED"] };
  const source = (edit) => ({ ...fullBinding, sources: [{ ...fullBinding.sources[0], ...edit }] });
  assert.deepEqual(compare(), eligible);
  assert.deepEqual(compare({ receipt: receipt(h("f")) }), eligible, "same extract and V5 view, different raw bytes");
  const debtCases = {
    "both changed": { receipt: receipt(h("f")), extract: h("e") },
    "same raw hash, different extract": { extract: h("e") },
    "no SCOPED extract": { extract: undefined },
    "receipt without a capture hash": { receipt: receipt(undefined) },
    "malformed capture hash": { receipt: receipt("not-a-hash") },
    "other requested URL": { receipt: { ...receipt(h("c")), requestedUrl: "https://issuer.example/other" } },
    // Review C-2: the same host and bytes, but the redirect now ends somewhere else.
    "other final URL on the same host": { receipt: { ...receipt(h("c")), finalUrl: "https://issuer.example/card-v2" } },
    "no redirect where FULL was redirected": { receipt: { ...receipt(h("c")), finalUrl: record.sourceUrl } },
    "receipt without a final URL": { receipt: { ...receipt(h("c")), finalUrl: undefined } },
    "anchor without a final URL": { fullBinding: source({ finalUrl: undefined }) },
    "neither side has a final URL": { fullBinding: source({ finalUrl: undefined }), receipt: { ...receipt(h("c")), finalUrl: undefined } },
    "other role": { receipt: { ...receipt(h("c")), sourceRole: "SECONDARY" } },
    "other media type": { receipt: { ...receipt(h("c")), mediaTypeEssence: "application/json" } },
    "other record value": { record: { ...record, recordValueHash: h("9") } },
    "other proof target": { record: { ...record, proofTargetHash: h("8") } },
    "anchor for another URL": { fullBinding: source({ url: "https://issuer.example/other" }) },
    "anchor without a raw capture hash": { fullBinding: source({ captureHash: undefined }) },
    "no FULL row": { fullRow: null },
    "FULL row for another record": { fullRow: { ...fullRow, recordEvidenceBinding: { recordId: "record-1" } } },
    "no SCOPED V5 replay": { semantic: null },
    "V5 replay not verified": { semantic: { ...semantic, semanticStatus: "EVIDENCE_DEBT" } },
    "V5 content changed": { semantic: { ...semantic, contentHash: h("7") } },
    "V5 capture changed": { semantic: { ...semantic, evidenceCaptureHash: h("7") } },
  };
  for (const [label, overrides] of Object.entries(debtCases)) assert.deepEqual(compare(overrides), changed, label);
});

test("real Citi bytes: renewed CSP nonces are unchanged evidence; visible, hidden-state and title changes are not (labelled mutations)", async () => {
  const crypto = await import("node:crypto");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const zlib = await import("node:zlib");
  const { pathToFileURL } = await import("node:url");
  const { applyRecordProofRenderedPatch } = await import("./runtime-patches/record-proof-rendered.mjs");
  const { applySourceVisibleHtmlLayer } = await import("./runtime-patches/source-visible-html-layer.mjs");
  const { replayRewardsSemanticCapture } = await import("./rewards-native-record-consumer-compiler.mjs");
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "scoped-compare-real-")));
  try {
    const runtime = path.join(tmp, "runtime");
    for (const [name, encoded] of JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL("./runtime-patches/base-runtime.json.gz", import.meta.url))))) {
      fs.mkdirSync(path.dirname(path.join(runtime, name)), { recursive: true });
      fs.writeFileSync(path.join(runtime, name), Buffer.from(encoded, "base64"));
    }
    applyRecordProofRenderedPatch(runtime);
    await applySourceVisibleHtmlLayer(runtime);
    const { deriveCatalogRecordHtmlProofExtract } = await import(pathToFileURL(path.join(runtime, "lib/catalog-record-html-proof.mjs")).href);
    const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
    const retained = JSON.parse(fs.readFileSync(new URL("./test-fixtures/retained-evidence/costco-anywhere-visa-capture-7.json", import.meta.url)));
    const page = Buffer.from(retained.captures.find((capture) => capture.status === 200).bodyBase64, "base64").toString("utf8");
    const nonces = [...new Set([...page.matchAll(/\bnonce="([^"]{8,})"/gu)].map((match) => match[1]))];
    assert.equal([...page.matchAll(/\bnonce="/gu)].length, 52, "the retained page carries 52 nonce attributes");
    // A new response: every nonce value regenerated at the same length.
    const regenerate = (text) => nonces.reduce((current, nonce, index) => current.split(nonce)
      .join(sha256("regenerated-" + index).slice(0, nonce.length)), text);
    const cardName = "Costco Anywhere Visa Card by Citi";
    const extractHash = (text) => sha256(deriveCatalogRecordHtmlProofExtract({ captureBytes: Buffer.from(text) }));
    const v5 = (text) => replayRewardsSemanticCapture({ cardName, captureBytes: Buffer.from(text), mediaType: "text/html" });
    const anchored = v5(page);
    assert.equal(anchored.semanticStatus, "VERIFIED", "the retained page is V5-verified, as FULL compilation requires");
    const record = { recordId: "rewards-card:costco-anywhere-visa-card-by-citi", recordValueHash: "a".repeat(64), proofTargetHash: "b".repeat(64),
      sourceUrl: "https://www.citi.com/credit-cards/citi-costco-anywhere-visa-credit-card" };
    const fullBinding = { recordValueHash: record.recordValueHash, proofTargetHash: record.proofTargetHash,
      sources: [{ url: record.sourceUrl, finalUrl: "https://www.citi.com/credit-cards/costco-anywhere-visa-card", captureHash: sha256(page),
        contentHash: extractHash(page), sourceRole: "PRIMARY", captureMediaType: "text/html" }] };
    const fullRow = { contentHash: anchored.contentHash, evidenceCaptureHash: anchored.evidenceCaptureHash, recordEvidenceBinding: { recordId: record.recordId } };
    const scoped = (text) => boundedScopedCompilerInternals.unchangedFullEvidence(record, { runtimeBindingPrepared: true }, fullBinding,
      { requestedUrl: record.sourceUrl, finalUrl: "https://www.citi.com/credit-cards/costco-anywhere-visa-card", capture: { contentHash: sha256(text) },
        sourceRole: "PRIMARY", mediaTypeEssence: "text/html" },
      extractHash(text), fullRow, v5(text)).reasonCodes;
    const edited = (text, from, to) => {
      const result = text.replaceAll(from, to);
      assert.notEqual(result, text, "the labelled mutation edits the page: " + String(from));
      return result;
    };
    const renewed = regenerate(page);
    assert.notEqual(sha256(renewed), sha256(page));
    assert.equal(nonces.some((nonce) => deriveCatalogRecordHtmlProofExtract({ captureBytes: Buffer.from(page) }).toString("utf8").includes(nonce)), false);
    assert.deepEqual(scoped(renewed), []);
    const CHANGED = ["SCOPED_FULL_EVIDENCE_CHANGED"];
    assert.deepEqual(scoped(regenerate(edited(page, "<strong>4% cash back </strong>on other eligible gas", "<strong>3% cash back </strong>on other eligible gas"))), CHANGED);
    assert.deepEqual(scoped(regenerate(edited(page, "Costco Anywhere Visa", "Costco Anywhere Visa Business"))), CHANGED);
    // The extract drops attributes and the <title>; the V5 view reads both (review C-1).
    const hidden = edited(page, "<li>", "<li hidden>");
    assert.equal(extractHash(hidden), extractHash(page), "hiding list items leaves the record extract unchanged");
    assert.deepEqual(scoped(regenerate(hidden)), CHANGED);
    const retitled = edited(page, /<title>[^<]*<\/title>/gu, "<title>Another card | Citi.com</title>");
    assert.equal(extractHash(retitled), extractHash(page), "a new title leaves the record extract unchanged");
    assert.deepEqual(scoped(regenerate(retitled)), CHANGED);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
