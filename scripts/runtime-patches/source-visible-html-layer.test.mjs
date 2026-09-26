// The S3b successor layer and the reader contract's identity (review r1 M5).
//
// The shared HTML5 interpretation replaces the regular-expression reader through a pinned layer on
// top of the rendered record-proof patch. The contract hash must carry all of its behaviour (the
// interpreter's own bytes included), the version-2 contract must stay reproducible from its
// preserved descriptor and interpreter, and version 2 is reachable only by its hash.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyRecordProofRenderedPatch } from "./record-proof-rendered.mjs";
import { applySourceVisibleHtmlLayer, readSourceVisibleHtmlLayer } from "./source-visible-html-layer.mjs";

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const V2_CONTRACT = "32e00abc24f96ceccb8d326b6cba90d9a7e991059b2e19cb48844ec31ea8c4bd";
const REVIEWED_PAYPAL_EXTRACT = "4acd0b5a835cf22604e6ee89c0dfb350e7ed3055eb87b50a1b2e6de43d635edf";
const retained = (name) => Buffer.from(JSON.parse(fs.readFileSync("scripts/test-fixtures/retained-evidence/" + name, "utf8"))
  .captures.filter((capture) => capture.status === 200 && capture.bodyBase64).at(-1).bodyBase64, "base64");

let tmp, historical, layered;
const extract = (root) => {
  for (const [name, encoded] of JSON.parse(zlib.gunzipSync(fs.readFileSync("scripts/runtime-patches/base-runtime.json.gz")))) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), Buffer.from(encoded, "base64"));
  }
};
const reader = (root) => import(pathToFileURL(path.join(root, "lib/catalog-record-html-proof.mjs")).href);

beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "source-visible-html-layer-")));
  historical = path.join(tmp, "historical");
  layered = path.join(tmp, "layered");
  extract(historical);
  applyRecordProofRenderedPatch(historical);
  fs.cpSync(historical, layered, { recursive: true });
  await applySourceVisibleHtmlLayer(layered);
}, 120_000);
afterAll(() => { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

describe("the layer: pinned inputs, a pinned starting point, plain files", () => {
  it("applies only on top of the rendered reader and record control, and only once", async () => {
    const bare = path.join(tmp, "bare");
    extract(bare);
    await expect(applySourceVisibleHtmlLayer(bare)).rejects.toMatchObject({ code: "BEFORE_MISMATCH" });
    await expect(applySourceVisibleHtmlLayer(layered)).rejects.toMatchObject({ code: "BEFORE_MISMATCH" });
  });
  it("copies the parser closure into the runtime as regular files and seals the manifest over them", () => {
    const { closure, pins } = readSourceVisibleHtmlLayer();
    for (const file of closure.files) {
      const target = path.join(layered, "node_modules", file.path);
      expect(fs.lstatSync(target).isFile()).toBe(true);
      expect(sha256(fs.readFileSync(target))).toBe(file.sha256);
    }
    expect(sha256(fs.readFileSync(path.join(layered, "lib/source-visible-html.mjs")))).toBe(pins.interpreter);
    const manifest = JSON.parse(fs.readFileSync(path.join(layered, "runtime-package-manifest-v19.1.json"), "utf8"));
    const listed = new Map(manifest.files.map((file) => [file.path, file.sha256]));
    expect(listed.get("lib/source-visible-html.mjs")).toBe(pins.interpreter);
    expect(listed.get("node_modules/parse5/dist/index.js")).toBe(closure.files.find((file) => file.path === "parse5/dist/index.js").sha256);
  });
});

describe("the parser closure comes from the install the caller names", () => {
  // An exact run prepares the runtime inside a fresh checkout with no node_modules, and names the
  // launcher's install instead (found by the exact lane on 945e7b78).
  it("copies the closure from a named install, and refuses by name when a closure file is missing", async () => {
    const { closure } = readSourceVisibleHtmlLayer();
    const install = path.join(tmp, "named-install");
    for (const file of closure.files) {
      fs.mkdirSync(path.dirname(path.join(install, file.path)), { recursive: true });
      fs.copyFileSync(path.join("node_modules", file.path), path.join(install, file.path));
    }
    const fresh = (name) => {
      const root = path.join(tmp, name);
      fs.cpSync(historical, root, { recursive: true });
      return root;
    };
    const named = fresh("layered-from-named-install");
    await applySourceVisibleHtmlLayer(named, { nodeModules: install });
    for (const file of closure.files) {
      expect(sha256(fs.readFileSync(path.join(named, "node_modules", file.path)))).toBe(file.sha256);
    }
    const empty = path.join(tmp, "empty-install");
    fs.mkdirSync(empty);
    await expect(applySourceVisibleHtmlLayer(fresh("layered-from-empty-install"), { nodeModules: empty }))
      .rejects.toThrow(/CLOSURE_SOURCE_MISSING/u);
    const tampered = path.join(tmp, "tampered-install");
    fs.cpSync(install, tampered, { recursive: true });
    fs.appendFileSync(path.join(tampered, closure.files[0].path), "\n");
    await expect(applySourceVisibleHtmlLayer(fresh("layered-from-tampered-install"), { nodeModules: tampered }))
      .rejects.toThrow(/CLOSURE_SOURCE_MISMATCH/u);
  });
});

describe("M5: the contract hash carries the behaviour; version 2 is preserved and reachable by hash only", () => {
  it("the preserved version-2 descriptor reproduces the version-2 contract hash, which the historical reader still computes", async () => {
    const current = await reader(layered);
    const old = await reader(historical);
    expect(current.hashCatalogRecordHtmlProofContractV2()).toBe(V2_CONTRACT);
    expect(old.hashCatalogRecordHtmlProofContract()).toBe(V2_CONTRACT);
    expect(current.CATALOG_RECORD_HTML_PROOF_V2_CONTRACT_HASH).toBe(V2_CONTRACT);
    expect(current.hashCatalogRecordHtmlProofContract()).not.toBe(V2_CONTRACT);
    expect(current.CATALOG_RECORD_HTML_PROOF_CONTRACT_VERSION).toBe(3);
  });
  it("the historical interpreter replays the reviewed PayPal extract and the historical reader's L.L.Bean extract", async () => {
    const current = await reader(layered);
    const old = await reader(historical);
    const paypal = retained("paypal-cashback-capture-11.json");
    expect(sha256(current.deriveCatalogRecordHtmlProofExtractV2({ captureBytes: paypal }))).toBe(REVIEWED_PAYPAL_EXTRACT);
    const llbean = retained("llbean-capture-9.json");
    const v2 = current.deriveCatalogRecordHtmlProofExtractV2({ captureBytes: llbean });
    expect(v2.equals(old.deriveCatalogRecordHtmlProofExtract({ captureBytes: llbean }))).toBe(true);
    // The two interpretations differ on this page (hidden FAQ and navigation text), so an extract
    // is tied to its interpreter by the contract hash, never by the algorithm name alone.
    expect(v2.equals(current.deriveCatalogRecordHtmlProofExtract({ captureBytes: llbean }))).toBe(false);
  });
  it("selects an interpreter by contract hash: the current one, version 2, or none", async () => {
    const current = await reader(layered);
    expect(current.catalogRecordHtmlProofInterpreterForContract(current.hashCatalogRecordHtmlProofContract())).toMatchObject({ contractVersion: 3 });
    expect(current.catalogRecordHtmlProofInterpreterForContract(V2_CONTRACT)).toMatchObject({ contractVersion: 2 });
    expect(current.catalogRecordHtmlProofInterpreterForContract("0".repeat(64))).toBeNull();
    // The accept paths compare the contract hash with the current one; version 2 has no name-dispatch route.
    const control = fs.readFileSync(path.join(layered, "lib/record-control.mjs"), "utf8");
    expect(control).not.toContain("deriveCatalogRecordHtmlProofExtractV2");
    expect(control).not.toContain("catalogRecordHtmlProofInterpreterForContract");
  });
  it("any change to the reader's own bytes changes the contract hash", async () => {
    const changed = path.join(tmp, "changed-reader");
    fs.cpSync(layered, changed, { recursive: true });
    const file = path.join(changed, "lib/catalog-record-html-proof.mjs");
    fs.chmodSync(file, 0o600);
    fs.appendFileSync(file, "\n// one more line\n");
    const [a, b] = [await reader(layered), await reader(changed)];
    expect(a.hashCatalogRecordHtmlProofContract()).not.toBe(b.hashCatalogRecordHtmlProofContract());
  });
  it("a version-3 locator is refused under contract 3: it would resolve its scope without the capture or competition", async () => {
    const current = await reader(layered);
    const old = await reader(historical);
    // A shared page: Alpha's container states 3%; a sibling (Beta) is in hidden text inside the same container.
    const page = Buffer.from('<!doctype html><html><head><meta charset="utf-8"><title>T</title></head><body><section><h2>Alpha Card</h2>'
      + '<p>Earn 3% cash back</p><div hidden><h2>Beta Card</h2><p>Earn 5% cash back</p></div></section></body></html>');
    const canonical = (value) => value === null || typeof value !== "object" ? JSON.stringify(value)
      : Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]"
        : "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
    const identity = (id, name) => ({ mode: "STRUCTURAL_SCOPE_V1", canonicalEntityId: id, identityProofUnit: "identity:canonicalEntityId",
      runtimeAssertion: { field: "canonicalEntityId", operator: "IDENTITY", value: id, unit: null, scope: id },
      scopeAnchorFields: [{ proofUnit: "record:/cardName", fieldPath: "/cardName", fieldPattern: "/cardName", type: "string", value: name,
        valueHash: sha256(canonical(name)) }],
      datasetRowIdentity: null, htmlStructuralScopeRequired: true, deterministicDatasetRowIdentity: false, identityPolicyHash: "a".repeat(64), errors: [] });
    const alpha = identity("card:a", "Alpha Card");
    const beta = identity("card:b", "Beta Card");
    const locator = current.buildCatalogRecordHtmlProofLocator({ sourcePointer: "/rate", context: "Earn 3% cash back", valueText: "3",
      recordIdentity: alpha, siblingRecordIdentities: [beta] });
    expect(JSON.parse(locator).locatorVersion).toBe(3);
    const request = (module) => module.resolveCatalogRecordHtmlProof({ extractText: module.deriveCatalogRecordHtmlProofExtract({ captureBytes: page }).toString("utf8"),
      captureBytes: page, locator, fieldPath: "/rate", expectedRecordIdentity: alpha, expectedSiblingRecordIdentities: [beta],
      expectedCanonicalEntityId: "card:a" });
    expect(request(current).errors).toEqual(["SOURCE_LOCATOR_VERSION_SUPERSEDED"]);
    // The historical reader, whose extract kept the hidden sibling, refused the container too.
    expect(request(old).errors).toEqual(["SOURCE_LOCATOR_SCOPE_UNRESOLVED"]);
  });
  // Replacement coverage for the runtime's four superseded V2 reader tests (test/catalog-record-html-proof.test.mjs:
  // raw-HTML reduction, single-record whole document, shared-page minimal container, donor and malformed locators).
  // They assert V2 extract bytes and version-3 locators, which contract 3 refuses; the behaviour they protect is
  // asserted here for rendered (version-5) locators on the layered reader, with the capture. Expected values are
  // written by hand.
  it("replaces the superseded V2 reader tests: own container, whole single-record page, donor and malformed locators", async () => {
    const current = await reader(layered);
    const canonical = (value) => value === null || typeof value !== "object" ? JSON.stringify(value)
      : Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]"
        : "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
    const identity = (id, name) => ({ mode: "STRUCTURAL_SCOPE_V1", canonicalEntityId: id, identityProofUnit: "identity:canonicalEntityId",
      runtimeAssertion: { field: "canonicalEntityId", operator: "IDENTITY", value: id, unit: null, scope: id },
      scopeAnchorFields: [{ proofUnit: "record:/cardName", fieldPath: "/cardName", fieldPattern: "/cardName", type: "string", value: name,
        valueHash: sha256(canonical(name)) }],
      datasetRowIdentity: null, htmlStructuralScopeRequired: true, deterministicDatasetRowIdentity: false, identityPolicyHash: "a".repeat(64), errors: [] });
    const [alpha, beta, gamma] = [identity("card:a", "Alpha Card"), identity("card:b", "Beta Card"), identity("card:c", "Gamma Card")];
    const doc = (body) => Buffer.from('<!doctype html><html><head><meta charset="utf-8"><title>T</title></head><body><main>' + body + "</main></body></html>");
    const section = (name, rate, attributes = "") => `<section${attributes}><h2>${name}</h2><p>Earn ${rate}% cash back</p></section>`;
    const locator = (target, siblings, context, valueText) => current.buildCatalogRecordHtmlProofLocator({ locatorVersion: 5, recordIdentity: target,
      siblingRecordIdentities: siblings, competingRecordIdentities: siblings, sourcePointer: "/rate", context, valueText,
      valueEncoding: "CANONICAL_JSON_SCALAR" });
    const read = (page, text, siblings = [beta], overrides = {}) => current.resolveCatalogRecordHtmlProof({
      extractText: current.deriveCatalogRecordHtmlProofExtract({ captureBytes: page }).toString("utf8"), captureBytes: page, locator: text,
      fieldPath: "/rate", expectedRecordIdentity: alpha, expectedSiblingRecordIdentities: siblings, expectedCanonicalEntityId: "card:a",
      expectedCompetingRecordIdentities: siblings, ...overrides });
    const shared = doc(section("Alpha Card", 3) + section("Beta Card", 5));
    const own = locator(alpha, [beta], "Earn 3% cash back", "3");
    expect(JSON.parse(own).locatorVersion).toBe(5);
    // A version-4 locator (no identity-alias binding) is superseded under this contract.
    const v4 = JSON.parse(own);
    delete v4.identityAliasBindings;
    expect(read(shared, canonical({ ...v4, locatorVersion: 4 }))).toEqual({ errors: ["SOURCE_LOCATOR_VERSION_SUPERSEDED"] });
    // Shared page: the record's own container, never its sibling's.
    expect(read(shared, own)).toEqual({ errors: [], value: 3 });
    expect(read(shared, locator(alpha, [beta], "Earn 5% cash back", "5"))).toEqual({ errors: ["SOURCE_LOCATOR_CONTEXT_UNRESOLVED"] });
    expect(read(doc(section("Alpha Card", 3, " hidden") + section("Beta Card", 5)), own)).toEqual({ errors: ["SOURCE_LOCATOR_SCOPE_UNRESOLVED"] });
    // Single-record page: the whole document.
    expect(read(doc("<h1>Alpha Card</h1><p>Earn 3% cash back</p>"), locator(alpha, [], "Earn 3% cash back", "3"), []))
      .toEqual({ errors: [], value: 3 });
    // A self-consistent proof built for another record, and malformed locator inputs, fail closed.
    expect(read(doc(section("Gamma Card", 3) + section("Beta Card", 5)), locator(gamma, [beta], "Earn 3% cash back", "3")))
      .toEqual({ errors: ["SOURCE_LOCATOR_RECORD_IDENTITY_MISMATCH"] });
    expect(read(shared, own.replace('"locatorVersion":5', '"locatorVersion":5,"locatorVersion":5')))
      .toEqual({ errors: ["SOURCE_LOCATOR_CANONICAL_JSON_REQUIRED"] });
    expect(read(shared, own, [beta], { expectedSiblingRecordIdentities: null })).toEqual({ errors: ["SOURCE_LOCATOR_EXPECTED_IDENTITY_INVALID"] });
    expect(read(shared, own, [beta], { expectedSiblingRecordIdentities: [gamma] })).toEqual({ errors: ["SOURCE_LOCATOR_SIBLING_ROSTER_MISMATCH"] });
  });
  it("any change to the interpreter's bytes changes the contract hash", async () => {
    const changed = path.join(tmp, "changed-interpreter");
    fs.cpSync(layered, changed, { recursive: true });
    const interpreter = path.join(changed, "lib/source-visible-html.mjs");
    fs.chmodSync(interpreter, 0o600);
    fs.appendFileSync(interpreter, "\n// one more line\n");
    const [a, b] = [await reader(layered), await reader(changed)];
    expect(a.hashCatalogRecordHtmlProofContract()).not.toBe(b.hashCatalogRecordHtmlProofContract());
    const interpretation = await import(pathToFileURL(path.join(layered, "lib/source-visible-html.mjs")).href);
    expect(interpretation.sourceVisibleHtmlPolicyDescriptor().interpreterSha256)
      .toBe(sha256(fs.readFileSync(path.join(layered, "lib/source-visible-html.mjs"))));
  });
  it("a rendered scope cannot be resolved without the capture, or from an extract that is not the capture's interpretation", async () => {
    const current = await reader(layered);
    const llbean = retained("llbean-capture-9.json");
    const v3 = current.deriveCatalogRecordHtmlProofExtract({ captureBytes: llbean }).toString("utf8");
    const v2 = current.deriveCatalogRecordHtmlProofExtractV2({ captureBytes: llbean }).toString("utf8");
    const real = JSON.parse(fs.readFileSync("catalog/pilot-real-page-registration.json", "utf8")).records[0];
    const resolve = (extractText, captureBytes) => current.renderedCatalogRecordHtmlProofScope({ extractText, captureBytes,
      recordIdentity: real.recordIdentity, competingRecordIdentities: real.competingRecordIdentities }).errors;
    expect(resolve(v3, null)).toEqual(["SOURCE_LOCATOR_COMPETITION_CAPTURE_REQUIRED"]);
    expect(resolve(v2, llbean)).toEqual(["SOURCE_EXTRACT_CAPTURE_MISMATCH"]);
    const paypal = retained("paypal-cashback-capture-11.json");
    expect(resolve(current.deriveCatalogRecordHtmlProofExtract({ captureBytes: paypal }).toString("utf8"), paypal)).toEqual([]);
  });
});

// The dedicated-page occurrence counter was rewritten from a nested containment search (quadratic in
// the occurrences of each name and the longer names containing it) to one sweep in start order, and
// absent names are no longer searched. Its counts must be exactly the original's. The original counter
// is kept here verbatim as the oracle; the layered reader's private counter is reached through a copy
// of the runtime whose reader only appends an export.
describe("the occurrence counter is the original counter, only cheaper", () => {
  function originalClaimedOccurrenceCounts(text, names, exactTypedOccurrences) {
    const unique = [...new Set(names)];
    const spans = new Map(unique.map((name) => [name,
      exactTypedOccurrences(text, name).map((start) => [start, start + name.length])]));
    const counts = new Map();
    for (const name of unique) {
      const longer = unique.filter((other) => other.length > name.length && other.includes(name));
      counts.set(name, spans.get(name).filter(([start, end]) => !longer.some((other) =>
        spans.get(other).some(([otherStart, otherEnd]) => otherStart <= start && end <= otherEnd))).length);
    }
    return counts;
  }
  // mulberry32: a fixed seed, so every run checks the same cases.
  const generator = (seed) => () => {
    seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  let probe, interpretation;
  beforeAll(async () => {
    const root = path.join(tmp, "occurrence-probe");
    fs.cpSync(layered, root, { recursive: true });
    const file = path.join(root, "lib/catalog-record-html-proof.mjs");
    fs.chmodSync(file, 0o600);
    fs.appendFileSync(file, "\nexport { claimedOccurrenceCounts, unclaimedSpanCount, exactTypedOccurrences };\n");
    probe = await reader(root);
    interpretation = await import(pathToFileURL(path.join(root, "lib/source-visible-html.mjs")).href);
  }, 120_000);
  const compare = (text, names) => {
    const expected = [...originalClaimedOccurrenceCounts(text, names, probe.exactTypedOccurrences)];
    expect([...probe.claimedOccurrenceCounts(text, names)]).toEqual(expected);
    return expected;
  };

  it("counts a name only where no longer name containing it is printed around it", () => {
    const names = ["visa", "visa card", "visa business card"];
    expect(compare("visa business card and visa card; visa card", names))
      .toEqual([["visa", 0], ["visa card", 2], ["visa business card", 1]]);
  });

  it("matches on the retained pages' four views with the real plan's names and page phrases", () => {
    const random = generator(0x5eed1234);
    const plan = JSON.parse(fs.readFileSync("catalog/pilot-real-page-registration.json", "utf8")).records[0];
    const planNames = [...new Set([plan.recordIdentity, ...plan.competingRecordIdentities]
      .flatMap((identity) => identity.scopeAnchorFields.map((anchor) => probe.presentationNormalizedCatalogRecordHtmlProofText(String(anchor.value)).toLowerCase())))];
    let present = 0;
    let claimed = 0;
    for (const page of ["paypal-cashback-capture-11.json", "llbean-capture-9.json", "costco-anywhere-visa-capture-7.json", "t-mobile-visa-capture-14.json"]) {
      const { extract, competition } = interpretation.interpretSourceVisibleHtml(retained(page));
      for (const view of [extract.toString("utf8"), competition.readJoined, competition.superset, competition.supersetJoined]) {
        const text = probe.presentationNormalizedCatalogRecordHtmlProofText(view).toLowerCase();
        const words = text.split(" ");
        const phrase = () => {
          const start = Math.floor(random() * words.length);
          return words.slice(start, start + 1 + Math.floor(random() * 5)).join(" ");
        };
        for (const names of [planNames, [...planNames, ...Array.from({ length: 80 }, phrase)], Array.from({ length: 60 }, phrase)]) {
          for (const [name, count] of compare(text, names)) {
            const printed = probe.exactTypedOccurrences(text, name).length;
            if (count > 0) present += 1;
            if (count < printed) claimed += 1;
          }
        }
      }
    }
    // The pages exercise both outcomes: names that count, and occurrences claimed by longer names.
    expect(present).toBeGreaterThan(500);
    expect(claimed).toBeGreaterThan(100);
  }, 30_000);

  it("matches on random texts and names: nesting, overlap, duplicates, empty names, case, astral and combining characters", () => {
    const random = generator(0xc0ffee);
    const alphabet = ["a", "b", "c", "A", "B", " ", "-", "é", "1", "İ", "ß", "😀", "\u0301", "."];
    const text = (max) => Array.from({ length: Math.floor(random() * (max + 1)) }, () => alphabet[Math.floor(random() * alphabet.length)]).join("");
    for (let index = 0; index < 3000; index += 1) {
      const page = text(90);
      const slice = () => {
        const start = Math.floor(random() * (page.length + 1));
        return page.slice(start, start + Math.floor(random() * 9));
      };
      const names = Array.from({ length: 1 + Math.floor(random() * 12) }, () => {
        const pick = random();
        return pick < 0.55 ? slice() : pick < 0.8 ? slice() + slice() : pick < 0.95 ? text(5) : "";
      });
      if (random() < 0.3) names.push(names[Math.floor(random() * names.length)]);
      compare(page, names);
    }
    // The oracle compiles a Unicode-property expression for every name; it takes most of this test's time.
  }, 30_000);

  it("the sweep counts exactly the spans inside no claiming span, for any span sets in any order", () => {
    const random = generator(0xfeed);
    const span = () => {
      const start = Math.floor(random() * 30);
      return [start, start + Math.floor(random() * (random() < 0.2 ? 1 : 12))];
    };
    for (let index = 0; index < 20000; index += 1) {
      const spans = Array.from({ length: Math.floor(random() * 15) }, span);
      const claiming = Array.from({ length: Math.floor(random() * 15) }, span);
      if (spans.length > 0 && random() < 0.2) claiming.push([...spans[Math.floor(random() * spans.length)]]);
      const inside = ([start, end]) => claiming.some(([claimStart, claimEnd]) => claimStart <= start && end <= claimEnd);
      expect(probe.unclaimedSpanCount(spans, claiming)).toBe(spans.filter((candidate) => !inside(candidate)).length);
    }
  });
});

// Each view is counted once and the counts are shared: the record's own count must stay the lower of
// the two read views (the read text and its block join), never one of them alone and never a superset
// view, where hidden text may lengthen its name into a rival's. Expected values are written by hand.
describe("a dedicated page's own name counts in the two read views only, and the lower of them", () => {
  it("is the lower read count, and hidden text never lowers it", async () => {
    const current = await reader(layered);
    const canonical = (value) => value === null || typeof value !== "object" ? JSON.stringify(value)
      : Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]"
        : "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
    const identity = (id, name) => ({ mode: "STRUCTURAL_SCOPE_V1", canonicalEntityId: id, identityProofUnit: "identity:canonicalEntityId",
      runtimeAssertion: { field: "canonicalEntityId", operator: "IDENTITY", value: id, unit: null, scope: id },
      scopeAnchorFields: [{ proofUnit: "record:/cardName", fieldPath: "/cardName", fieldPattern: "/cardName", type: "string", value: name,
        valueHash: sha256(canonical(name)) }],
      datasetRowIdentity: null, htmlStructuralScopeRequired: true, deterministicDatasetRowIdentity: false, identityPolicyHash: "a".repeat(64), errors: [] });
    const [alpha, beta, plus] = [identity("card:a", "Alpha Card"), identity("card:b", "Beta Card"), identity("card:p", "Alpha Card Plus")];
    const scope = (body) => {
      const page = Buffer.from('<!doctype html><html><head><meta charset="utf-8"><title>T</title></head><body><main>' + body + "</main></body></html>");
      return current.renderedCatalogRecordHtmlProofScope({ extractText: current.deriveCatalogRecordHtmlProofExtract({ captureBytes: page }).toString("utf8"),
        captureBytes: page, recordIdentity: alpha, competingRecordIdentities: [beta, plus] }).errors;
    };
    const p = (text) => "<p>" + text + "</p>";
    // Three against two: dominant.
    expect(scope(p("Alpha Card").repeat(3) + p("Beta Card").repeat(2))).toEqual([]);
    // Read 3, joined 1 ("Alpha Cards" twice): the joined count decides, and two rivals are not fewer.
    expect(scope(p("<span>Alpha Card</span><span>s</span>").repeat(2) + p("Alpha Card") + p("Beta Card").repeat(2)))
      .toEqual(["SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT"]);
    // Read 1 ("Alph a Card" twice), joined 3: the read count decides.
    expect(scope(p("Alph<span>a Card</span>").repeat(2) + p("Alpha Card") + p("Beta Card").repeat(2)))
      .toEqual(["SOURCE_LOCATOR_SCOPE_IDENTITY_NOT_DOMINANT"]);
    // Read and joined 3; in both superset views two of them become "Alpha Card Plus". The rival counts 2
    // there, but the own count is still 3, so the page stays dominant.
    expect(scope(p("Alpha Card<span hidden> Plus</span>").repeat(2) + p("Alpha Card"))).toEqual([]);
  });
});
