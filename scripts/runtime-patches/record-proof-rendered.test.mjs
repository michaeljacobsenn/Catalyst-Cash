// The rendered record-proof patch, tested against the archive it patches: version 3 locators keep
// their exact meaning, and each new rule refuses what it should.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyRecordProofRenderedPatch } from "./record-proof-rendered.mjs";
import { applySourceVisibleHtmlLayer } from "./source-visible-html-layer.mjs";
import { applyPilotRealPageRegistrationPatch } from "./pilot-real-page-registration-package.mjs";
import { intakeAuthenticatedNativeRewardsRelease } from "../rewards-native-record-consumer-compiler.mjs";

let tmp, archiveRoot, patchedRoot, base, patched;
const canon = (value) => Array.isArray(value) ? "[" + value.map(canon).join(",") + "]"
  : value && typeof value === "object" ? "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canon(value[key])).join(",") + "}"
    : JSON.stringify(value);
const hash = (value) => crypto.createHash("sha256").update(canon(value)).digest("hex");

function extract(root) {
  fs.mkdirSync(root, { recursive: true });
  for (const [name, encoded] of JSON.parse(zlib.gunzipSync(fs.readFileSync("scripts/runtime-patches/base-runtime.json.gz")))) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), Buffer.from(encoded, "base64"));
  }
}

function identity(name, id = name.toLowerCase().replace(/[^a-z0-9]+/gu, "-")) {
  const entity = "REWARDS_CATALOG:rewards-card:" + id;
  return { mode: "STRUCTURAL_SCOPE_V1", canonicalEntityId: entity, identityProofUnit: "identity:canonicalEntityId",
    runtimeAssertion: { field: "canonicalEntityId", operator: "IDENTITY", value: entity, unit: null, scope: entity },
    scopeAnchorFields: [{ proofUnit: "record:/cardKey", fieldPath: "/cardKey", fieldPattern: "/cardKey", type: "string", value: name, valueHash: hash(name) }],
    datasetRowIdentity: null, htmlStructuralScopeRequired: true, deterministicDatasetRowIdentity: false, identityPolicyHash: hash("policy"), errors: [] };
}

const page = (body) => patched.deriveCatalogRecordHtmlProofExtract({ captureBytes: Buffer.from(`<html><body><main>${body}</main></body></html>`) }).toString("utf8");

function v4(target, competing, args) {
  return patched.buildCatalogRecordHtmlProofLocator({ locatorVersion: 4, recordIdentity: target, siblingRecordIdentities: [],
    competingRecordIdentities: competing, ...args });
}
function resolve(text, target, competing, locator, fieldPath) {
  return patched.resolveCatalogRecordHtmlProof({ extractText: text, locator, fieldPath, expectedRecordIdentity: target,
    expectedSiblingRecordIdentities: [], expectedCanonicalEntityId: target.canonicalEntityId, expectedCompetingRecordIdentities: competing });
}

beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "record-proof-rendered-")));
  archiveRoot = path.join(tmp, "archive");
  patchedRoot = path.join(tmp, "patched");
  extract(archiveRoot);
  extract(patchedRoot);
  applyRecordProofRenderedPatch(patchedRoot);
  base = await import(pathToFileURL(path.join(archiveRoot, "lib/catalog-record-html-proof.mjs")).href);
  patched = await import(pathToFileURL(path.join(patchedRoot, "lib/catalog-record-html-proof.mjs")).href);
});
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("version 3 locators are unchanged", () => {
  it("builds the same locator and resolves it the same way, including its refusals", () => {
    const target = identity("Acme Cash Card");
    const text = base.deriveCatalogRecordHtmlProofExtract({ captureBytes: Buffer.from("<main>Acme Cash Card /catch-all 1.5</main>") }).toString("utf8");
    const args = { sourcePointer: "/catch-all", context: "/catch-all 1.5", valueText: "1.5", valueEncoding: "CANONICAL_JSON_SCALAR",
      recordIdentity: target, siblingRecordIdentities: [] };
    const locator = base.buildCatalogRecordHtmlProofLocator(args);
    expect(patched.buildCatalogRecordHtmlProofLocator(args)).toBe(locator);
    const request = { extractText: text, locator, fieldPath: "/catch-all", expectedRecordIdentity: target,
      expectedSiblingRecordIdentities: [], expectedCanonicalEntityId: target.canonicalEntityId };
    expect(patched.resolveCatalogRecordHtmlProof(request)).toEqual(base.resolveCatalogRecordHtmlProof(request));
    const twice = { ...request, extractText: text + " Acme Cash Card" };
    expect(patched.resolveCatalogRecordHtmlProof(twice)).toEqual(base.resolveCatalogRecordHtmlProof(twice));
    expect(patched.resolveCatalogRecordHtmlProof(twice).errors).toEqual(["SOURCE_LOCATOR_SCOPE_ANCHOR_AMBIGUOUS"]);
  });

  it("changes the contract hash, so no binding can claim the old contract under the new reader", () => {
    expect(patched.hashCatalogRecordHtmlProofContract()).not.toBe(base.hashCatalogRecordHtmlProofContract());
  });
});

describe("rendered locators (version 4)", () => {
  const card = identity("Acme Visa Card");
  const business = identity("Acme Visa Business Card");

  it("reads a trademark-marked, repeated name and a grouped number", () => {
    const text = page("Acme Visa<sup>®</sup> Card. The Acme Visa Card earns on the first $7,000 per year. Acme Visa Card.");
    const locator = v4(card, [business], { sourcePointer: "/caps/gas", context: "the first $7,000 per year",
      valueText: "7,000", valueEncoding: "GROUPED_DECIMAL_NUMBER" });
    expect(resolve(text, card, [business], locator, "/caps/gas")).toEqual({ errors: [], value: 7000 });
  });

  it("refuses malformed grouped numbers when the locator is built", () => {
    for (const valueText of ["7000", "07,000", "7,00", "1,000,0"]) {
      expect(() => v4(card, [], { sourcePointer: "/caps/gas", context: `first $${valueText} per year`, valueText,
        valueEncoding: "GROUPED_DECIMAL_NUMBER" })).toThrow(/rendered locator is invalid/u);
    }
  });

  it("refuses a declared term that is not a plain token, and a declared value on any other encoding", () => {
    expect(() => v4(card, [], { sourcePointer: "/currency", context: "1% cash back", valueText: "cash back",
      valueEncoding: "DECLARED_TERM", declaredValue: "cash back" })).toThrow(/rendered locator is invalid/u);
    expect(() => v4(card, [], { sourcePointer: "/catch-all", context: "1% cash back", valueText: "1",
      valueEncoding: "CANONICAL_JSON_SCALAR", declaredValue: "CASH" })).toThrow(/rendered locator is invalid/u);
    const text = page("Acme Visa Card: 1% cash back");
    const good = JSON.parse(v4(card, [], { sourcePointer: "/currency", context: "1% cash back", valueText: "cash back",
      valueEncoding: "DECLARED_TERM", declaredValue: "CASH" }));
    const tampered = canon({ ...good, valueEncoding: "EXACT_STRING" });
    expect(resolve(text, card, [], tampered, "/currency").errors).toEqual(["SOURCE_LOCATOR_VALUE_ENCODING_INVALID"]);
  });

  it("requires the identity to dominate: a cross-sell mention is not enough", () => {
    const text = page("Acme Visa Business Card. Acme Visa Business Card earns 1% cash back. See also the Acme Visa Card. Acme Visa Business Card.");
    const locator = v4(card, [business], { sourcePointer: "/catch-all", context: "earns 1% cash back", valueText: "1",
      valueEncoding: "CANONICAL_JSON_SCALAR" });
    expect(resolve(text, card, [business], locator, "/catch-all").errors).toEqual(["SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT"]);
    const own = v4(business, [card], { sourcePointer: "/catch-all", context: "earns 1% cash back", valueText: "1",
      valueEncoding: "CANONICAL_JSON_SCALAR" });
    expect(resolve(text, business, [card], own, "/catch-all")).toEqual({ errors: [], value: 1 });
  });

  it("gives an occurrence inside a longer name to the longer name", () => {
    const plus = identity("Acme Visa Card Plus");
    const text = page("Acme Visa Card Plus earns 2% cash back. Acme Visa Card Plus. Acme Visa Card.");
    const locator = v4(card, [plus], { sourcePointer: "/catch-all", context: "earns 2% cash back", valueText: "2",
      valueEncoding: "CANONICAL_JSON_SCALAR" });
    // Three raw mentions of "Acme Visa Card", but two belong to "Acme Visa Card Plus".
    expect(resolve(text, card, [plus], locator, "/catch-all").errors).toEqual(["SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT"]);
  });

  it("reads a value only as a whole token of the page, never inside a longer word or number", () => {
    const cases = [
      ["Acme Visa Card: 14% cash back on gas", "4% cash back on gas", "4", "CANONICAL_JSON_SCALAR"],
      ["Acme Visa Card: 1.55% cash back on gas", "55% cash back on gas", "55", "CANONICAL_JSON_SCALAR"],
      ["Acme Visa Card: the first $7,000,000 per year", "the first $7,000", "7,000", "GROUPED_DECIMAL_NUMBER"],
      ["Acme Visa Card: the first $7,000.50 per year", "the first $7,000", "7,000", "GROUPED_DECIMAL_NUMBER"],
    ];
    for (const [body, context, valueText, valueEncoding] of cases) {
      const locator = v4(card, [], { sourcePointer: "/gas", context, valueText, valueEncoding });
      expect(resolve(page(body), card, [], locator, "/gas").errors, body).toEqual(["SOURCE_LOCATOR_VALUE_NOT_A_WHOLE_TOKEN"]);
    }
    const fine = v4(card, [], { sourcePointer: "/gas", context: "4% cash back on gas", valueText: "4", valueEncoding: "CANONICAL_JSON_SCALAR" });
    expect(resolve(page("Acme Visa Card: 4% cash back on gas."), card, [], fine, "/gas")).toEqual({ errors: [], value: 4 });
  });

  it("accepts a declared term only from the reader's pinned vocabulary, at build and at read", () => {
    expect(() => v4(card, [], { sourcePointer: "/currency", context: "1% cash back", valueText: "cash back",
      valueEncoding: "DECLARED_TERM", declaredValue: "AA_AADVANTAGE" })).toThrow(/rendered locator is invalid/u);
    const good = JSON.parse(v4(card, [], { sourcePointer: "/currency", context: "1% cash back", valueText: "cash back",
      valueEncoding: "DECLARED_TERM", declaredValue: "CASH" }));
    const forged = canon({ ...good, declaredValue: "AA_AADVANTAGE" });
    expect(resolve(page("Acme Visa Card: 1% cash back"), card, [], forged, "/currency").errors)
      .toEqual(["SOURCE_LOCATOR_DECLARED_TERM_UNDECLARED"]);
    expect(resolve(page("Acme Visa Card: 1% cash back"), card, [], canon(good), "/currency")).toEqual({ errors: [], value: "CASH" });
  });

  it("counts a rival printed in capitals", () => {
    const text = page("ACME VISA BUSINESS CARD earns 1% cash back. ACME VISA BUSINESS CARD. Acme Visa Card.");
    const locator = v4(card, [business], { sourcePointer: "/catch-all", context: "earns 1% cash back", valueText: "1",
      valueEncoding: "CANONICAL_JSON_SCALAR" });
    expect(resolve(text, card, [business], locator, "/catch-all").errors).toEqual(["SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT"]);
  });

  it("on a shared source, reads only inside the record's own container", () => {
    const text = page("<ul><li>Acme Visa Card earns 1% cash back</li><li>Acme Visa Business Card earns 2% cash back</li></ul>");
    const shared = (context, valueText) => patched.buildCatalogRecordHtmlProofLocator({ locatorVersion: 4, recordIdentity: card,
      siblingRecordIdentities: [business], competingRecordIdentities: [business], sourcePointer: "/catch-all", context, valueText,
      valueEncoding: "CANONICAL_JSON_SCALAR" });
    const read = (locator) => patched.resolveCatalogRecordHtmlProof({ extractText: text, locator, fieldPath: "/catch-all",
      expectedRecordIdentity: card, expectedSiblingRecordIdentities: [business], expectedCanonicalEntityId: card.canonicalEntityId,
      expectedCompetingRecordIdentities: [business] });
    expect(read(shared("earns 1% cash back", "1"))).toEqual({ errors: [], value: 1 });
    expect(read(shared("earns 2% cash back", "2")).errors).toEqual(["SOURCE_LOCATOR_CONTEXT_UNRESOLVED"]);
  });

  it("refuses a locator whose competing-identity set differs from the reader's", () => {
    const other = identity("Other Card");
    const text = page("Acme Visa Card earns 1% cash back.");
    const locator = v4(card, [business], { sourcePointer: "/catch-all", context: "earns 1% cash back", valueText: "1",
      valueEncoding: "CANONICAL_JSON_SCALAR" });
    expect(resolve(text, card, [business, other], locator, "/catch-all").errors).toEqual(["SOURCE_LOCATOR_COMPETING_IDENTITIES_MISMATCH"]);
  });
});

describe("the patch applies wherever the runtime is prepared", () => {
  it("applies inside a directory nested in another git repository (the exact lane's placement)", async () => {
    // `git apply` resolves `diff --git` paths against an enclosing repository's root and silently
    // skips them; the patch is a plain unified diff so it applies relative to the runtime root.
    const repository = path.join(tmp, "enclosing-repository");
    fs.mkdirSync(repository);
    const { execFileSync } = await import("node:child_process");
    execFileSync("git", ["init", "-q"], { cwd: repository });
    const nested = path.join(repository, "tmp", "candidate", "runtime");
    extract(nested);
    expect(() => applyRecordProofRenderedPatch(nested)).not.toThrow();
  });
});

describe("the compiler accepts exactly the archive, or the verifier production prepares from this patch", () => {
  const intake = (root) => intakeAuthenticatedNativeRewardsRelease({ nativeRuntimeRoot: root, releaseDirectory: tmp,
    ledger: { db: {} }, appSnapshotCommit: "e".repeat(40), asOf: "2026-09-23T00:00:00.000Z" });
  // Production (prepareRecordProofNativeVerifier) follows this patch with the S3b interpretation
  // layer and the reviewed registration package; that whole verifier is what the compiler pins.
  let layeredRoot;
  beforeAll(async () => {
    layeredRoot = path.join(tmp, "layered");
    fs.cpSync(patchedRoot, layeredRoot, { recursive: true });
    await applySourceVisibleHtmlLayer(layeredRoot);
    await applyPilotRealPageRegistrationPatch(layeredRoot);
  });

  it("verifies both byte-sets, then refuses the fake ledger on identity", async () => {
    await expect(intake(archiveRoot)).rejects.toThrow(/native CatalogLedger identity required/u);
    await expect(intake(layeredRoot)).rejects.toThrow(/native CatalogLedger identity required/u);
  });

  it("refuses this patch without its successor layer: the regular-expression reader is superseded", async () => {
    await expect(intake(patchedRoot)).rejects.toThrow(/superseded pre-interpretation lib\/catalog-record-html-proof\.mjs/u);
    const halfLayered = path.join(tmp, "half-layered");
    fs.cpSync(layeredRoot, halfLayered, { recursive: true });
    fs.chmodSync(path.join(halfLayered, "lib/record-control.mjs"), 0o600);
    fs.copyFileSync(path.join(patchedRoot, "lib/record-control.mjs"), path.join(halfLayered, "lib/record-control.mjs"));
    await expect(intake(halfLayered)).rejects.toThrow(/superseded pre-interpretation lib\/record-control\.mjs/u);
  });

  it("refuses a layered verifier whose interpreter or parser closure drifted", async () => {
    for (const relative of ["lib/source-visible-html.mjs", "node_modules/parse5/package.json"]) {
      const drifted = path.join(tmp, "drifted-layer-" + path.basename(relative));
      fs.cpSync(layeredRoot, drifted, { recursive: true });
      fs.chmodSync(path.join(drifted, relative), 0o600);
      fs.appendFileSync(path.join(drifted, relative), "\n");
      await expect(intake(drifted)).rejects.toThrow(/differs from the reviewed layer/u);
    }
  });

  it("refuses any other byte change, in a pinned file or elsewhere", async () => {
    for (const [label, relative] of [["pinned", "lib/record-control.mjs"], ["unpinned", "lib/control-plane.mjs"]]) {
      const drifted = path.join(tmp, "drifted-" + label);
      fs.cpSync(layeredRoot, drifted, { recursive: true });
      fs.chmodSync(path.join(drifted, relative), 0o600);
      fs.appendFileSync(path.join(drifted, relative), "\n// drift\n");
      await expect(intake(drifted)).rejects.toThrow(/native verifier bytes drift/u);
    }
  });

  it("refuses a verifier that mixes archive and patched files", async () => {
    const mixed = path.join(tmp, "mixed");
    fs.cpSync(layeredRoot, mixed, { recursive: true });
    fs.copyFileSync(path.join(archiveRoot, "lib/record-control.mjs"), path.join(mixed, "lib/record-control.mjs"));
    await expect(intake(mixed)).rejects.toThrow(/mixes archive and patched/u);
  });
});
