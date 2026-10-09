// PR2 historical prepared corrections retain their exact pre-adoption catalog and evidence.
// Current restricted currencies are checked separately; retained proposal statuses are immutable history.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { historicalV5PromotionFixture } from "./test-helpers/rewards-history-fixture.mjs";
import { RESTRICTED_REWARD_CURRENCIES } from "../shared/restrictedRewardPrograms.js";
import { validatePilotProofSpec } from "./freshness-pilot-proof-spec.mjs";
import { interpretSourceVisibleHtml } from "./runtime-patches/source-visible-html.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(ROOT, relative));
const json = (relative) => JSON.parse(read(relative));
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const CATALOG = json("public/data/catalog.json").REWARDS_CATALOG;
const HISTORICAL_CATALOG_BYTES = historicalV5PromotionFixture().catalogBytes;
const HISTORICAL_CATALOG = JSON.parse(HISTORICAL_CATALOG_BYTES).REWARDS_CATALOG;
const SPEC = json("catalog/pilot-record-proof-spec.json");
const correction = (name) => json(`catalog/prepared-corrections/${name}.json`);

function retained(relative) {
  const file = read(relative);
  const capture = JSON.parse(file).captures.find((candidate) => candidate.status === 200);
  const raw = Buffer.from(capture.bodyBase64, "base64");
  const visible = Buffer.from(interpretSourceVisibleHtml(raw).extract).toString("utf8");
  // The extract interleaves structure markers; the reader's scope text joins a node's words with single spaces.
  const text = visible.replace(/\b[OC]:[a-z0-9]+\b/gu, " ").replace(/\s+/gu, " ");
  return { fileSha256: sha256(file), rawSha256: sha256(raw), raw: raw.toString("utf8"), text };
}
const filled = (template, value) => template.replace("{value}", value);

describe("prepared correction: T-Mobile Visa earns TMOBILE_REWARDS (D1)", () => {
  const prepared = correction("tmobile-restricted-currency");
  const [evidence] = prepared.evidence;
  const page = retained(evidence.fixture);

  it("binds the historical CASH row and preserves the current adopted restricted currency", () => {
    expect(prepared.status).toBe("PREPARED_NOT_APPLIED");
    expect(sha256(HISTORICAL_CATALOG_BYTES)).toBe(prepared.canonicalCatalogSha256Before);
    expect(HISTORICAL_CATALOG[prepared.cardName].currency).toBe(prepared.change.from);
    expect(CATALOG[prepared.cardName].currency).toBe(prepared.change.to);
    expect(prepared.change.to).toBe(prepared.program.id);
  });

  it("names the admitted restricted program for this exact card, never cash", () => {
    const program = RESTRICTED_REWARD_CURRENCIES[prepared.program.id];
    expect(program.cardKeys).toContain(prepared.cardName);
    expect(Object.values(prepared.proofSpecDelta.add.renderings)).toEqual([prepared.program.id]);
    expect(Object.values(prepared.readerVocabularyDelta.add)).toEqual([prepared.program.id]);
    expect(Object.keys(prepared.proofSpecDelta.add.renderings)).toEqual(Object.keys(prepared.readerVocabularyDelta.add));
    expect(Object.keys(prepared.readerVocabularyDelta.add)).toEqual([program.label]);
  });

  it("binds the exact retained bytes it cites", () => {
    expect(page.fileSha256).toBe(evidence.fileSha256);
    expect(page.rawSha256).toBe(evidence.rawSha256);
    expect(SPEC.records.find((record) => record.recordId === prepared.proofSpecDelta.recordId).authoredAgainst.rawSha256)
      .toBe(evidence.rawSha256);
  });

  it("reads only visible issuer text; the template it replaces is on the page but hidden from the reader", () => {
    for (const statement of prepared.issuerStatements) expect(page.text).toContain(statement);
    for (const template of prepared.proofSpecDelta.replace.to) expect(page.text).toContain(filled(template, prepared.cardName));
    for (const template of prepared.proofSpecDelta.add.templates) {
      expect(page.text).toContain(filled(template, Object.keys(prepared.proofSpecDelta.add.renderings)[0]));
    }
    for (const template of prepared.proofSpecDelta.replace.from) {
      const sentence = filled(template, prepared.cardName);
      expect(page.raw).toContain(sentence);
      expect(page.text).not.toContain(sentence);
    }
  });

  it("yields a valid proof spec when applied to a copy, and the reader delta is not yet in the reviewed patch", () => {
    const spec = structuredClone(SPEC);
    const record = spec.records.find((candidate) => candidate.recordId === prepared.proofSpecDelta.recordId);
    const cardKey = record.assertions.find((assertion) => assertion.fieldPath === prepared.proofSpecDelta.replace.fieldPath);
    expect(cardKey.templates).toEqual(prepared.proofSpecDelta.replace.from);
    cardKey.templates = prepared.proofSpecDelta.replace.to;
    expect(record.assertions.some((assertion) => assertion.fieldPath === "/currency")).toBe(false);
    const { add } = prepared.proofSpecDelta;
    record.assertions.push({ fieldPath: add.fieldPath, basis: add.basis, encoding: add.encoding, templates: add.templates, renderings: add.renderings });
    expect(() => validatePilotProofSpec(spec)).not.toThrow();
    expect(read(prepared.readerVocabularyDelta.file).toString("utf8")).not.toContain(Object.keys(prepared.readerVocabularyDelta.add)[0]);
  });
});

describe("prepared correction: BECU Cash Back's dedicated page", () => {
  const prepared = correction("becu-dedicated-source");

  it("still applies to today's catalog row, stays on the reviewed host and is not applied", () => {
    expect(prepared.status).toBe("PREPARED_NOT_APPLIED");
    expect(CATALOG[prepared.cardName].source).toBe(prepared.change.from);
    expect(new URL(prepared.change.to).hostname).toBe(new URL(prepared.change.from).hostname);
    expect(prepared.proofSpecDraft.sourceUrl).toBe(prepared.change.to);
    expect(SPEC.records.some((record) => record.recordId === prepared.proofSpecDraft.recordId)).toBe(false);
  });

  it("labels its only evidence as unsigned diagnostic bytes, never release evidence", () => {
    expect(prepared.evidence.map((entry) => entry.provenance)).toEqual(["UNSIGNED_DIAGNOSTIC"]);
    expect(prepared.proofSpecDraft.authoredAgainstWhenAdopted).toMatch(/governed fresh capture/u);
    expect(prepared.adoptionPrerequisites[0]).toMatch(/governed capture/u);
  });

  it("is a valid proof-spec record whose filled name template is one of its recorded issuer statements", () => {
    const { authoredAgainstWhenAdopted: _later, ...draft } = prepared.proofSpecDraft;
    const [evidence] = prepared.evidence;
    const record = { ...draft, authoredAgainst: { retainedPackage: evidence.file, rawSha256: evidence.rawSha256,
      retrievedAt: evidence.retrievedAt, finalUrl: prepared.change.to } };
    expect(() => validatePilotProofSpec({ ...SPEC, records: [...SPEC.records, record] })).not.toThrow();
    const cardKey = draft.assertions.find((assertion) => assertion.fieldPath === "/cardKey");
    expect(prepared.issuerStatements).toContain(filled(cardKey.templates[0], prepared.cardName));
  });
});

describe("prepared correction: FNBO Evergreen stays blocked", () => {
  const prepared = correction("fnbo-evergreen-source");

  it("carries no applicable spec or change, only findings and an unreviewed alias draft", () => {
    expect(prepared.status).toBe("BLOCKED_NO_PROVABLE_SOURCE");
    expect(prepared).not.toHaveProperty("change");
    expect(prepared).not.toHaveProperty("proofSpecDraft");
    expect(prepared.draftAliasEntry.status).toMatch(/^DRAFT_UNREVIEWED/u);
    expect(prepared.draftAliasEntry.competingProducts.flat()).toContain("Evergreen Business Edition Credit Card");
    expect(prepared.evidence.map((entry) => entry.provenance)).toEqual(["UNSIGNED_DIAGNOSTIC"]);
    expect(SPEC.records.some((record) => record.recordId === "rewards-card:fnbo-evergreen-rewards-visa-card")).toBe(false);
  });
});

describe("prepared correction: L.L.Bean earns LLBEAN_BEAN_BUCKS (D-C7-2)", () => {
  const prepared = correction("llbean-restricted-currency");
  const [evidence] = prepared.evidence;
  const page = retained(evidence.fixture);

  it("binds historical and current currency states, retained bytes, and visible Bean Bucks", () => {
    expect(prepared.status).toBe("PREPARED_NOT_APPLIED");
    expect(sha256(HISTORICAL_CATALOG_BYTES)).toBe(prepared.canonicalCatalogSha256Before);
    expect(HISTORICAL_CATALOG[prepared.cardName].currency).toBe(prepared.change.from);
    expect(CATALOG[prepared.cardName].currency).toBe(prepared.change.to);
    expect([page.fileSha256, page.rawSha256]).toEqual([evidence.fileSha256, evidence.rawSha256]);
    const currency = SPEC.records.find((record) => record.recordId === "rewards-card:l-l-bean-mastercard")
      .assertions.find((assertion) => assertion.fieldPath === "/currency");
    expect(currency.renderings).toEqual({ "Bean Bucks": prepared.change.to });
    expect(page.text).toContain(filled(currency.templates[0], "Bean Bucks"));
  });
});
