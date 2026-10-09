import crypto from "node:crypto";
import fs from "node:fs";

import { beforeAll, describe, expect, it } from "vitest";

import { historicalV5PromotionFixture } from "./test-helpers/rewards-history-fixture.mjs";
import { stableHash } from "./catalog-rewards-evidence-audit.mjs";
import { readEvaluatorIdentityRegistry } from "./rewards-evidence-evaluator-identity.mjs";
import {
  LEDGER_CLASS_PRECEDENCE,
  associateReceiptWithLedger,
  buildRewardsEvidenceSuccessorLedger,
  classifyLedgerEntry,
  interpretHistoricalV5,
  recoverParentObservations,
  verifyRewardsEvidenceSuccessorLedger,
} from "./rewards-evidence-successor-ledger.mjs";

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const darwinSandbox = process.platform === "darwin" && fs.existsSync("/usr/bin/sandbox-exec");
const V5 = "rewards-semantic-evidence-v5";
const V6 = "rewards-semantic-evidence-v6";

function entry(overrides = {}, association = {}) {
  const binding = { rowFactHash: "f".repeat(64), sourceUrl: "https://issuer.example/card", sourcePolicyHash: "p".repeat(64) };
  return {
    malformedReasons: [], duplicateOfIndex: null, identityRegistered: true, ...overrides,
    association: {
      recordedIdentity: V5, currentIdentity: V6, recorded: { ...binding }, production: { ...binding },
      current: { ...binding, claimSetHash: "c".repeat(64) },
      claimSetHash: { recorded: "c".repeat(64), reproducesUnderOwnIdentity: true, reproducesUnderOtherIdentity: true },
      captureHash: "k".repeat(64), ownIdentityReplay: { equalsRecorded: true }, ...association,
    },
  };
}

describe("successor ledger classification (pure)", () => {
  it.each([
    ["MALFORMED", entry({ malformedReasons: ["CAPTURE_UNDECODABLE"], duplicateOfIndex: 0, identityRegistered: false })],
    ["DUPLICATE", entry({ duplicateOfIndex: 3, identityRegistered: false })],
    ["UNSUPPORTED_EVALUATOR_IDENTITY", entry({ identityRegistered: false }, { current: null })],
    ["MISLABELLED_IDENTITY", entry({}, { claimSetHash: { recorded: "x", reproducesUnderOwnIdentity: false, reproducesUnderOtherIdentity: true }, current: null })],
    ["TARGET_REMOVED", entry({}, { current: null, production: null, claimSetHash: { recorded: "x", reproducesUnderOwnIdentity: null, reproducesUnderOtherIdentity: null } })],
    ["PRODUCTION_CATALOG_UNAVAILABLE", entry({}, { claimSetHash: { recorded: "x", reproducesUnderOwnIdentity: false, reproducesUnderOtherIdentity: false } })],
    ["SOURCE_CHANGED", entry({}, { current: { rowFactHash: "0".repeat(64), sourceUrl: "https://issuer.example/moved", sourcePolicyHash: "p".repeat(64), claimSetHash: "c".repeat(64) } })],
    ["FACT_CHANGED", entry({}, { current: { rowFactHash: "0".repeat(64), sourceUrl: "https://issuer.example/card", sourcePolicyHash: "p".repeat(64), claimSetHash: "c".repeat(64) } })],
    ["NO_CAPTURE", entry({}, { captureHash: null, ownIdentityReplay: null })],
    ["HISTORICAL_DISCREPANCY", entry({}, { ownIdentityReplay: { equalsRecorded: false } })],
    ["UNCHANGED_FACTS_PARSER_BINDING_CHANGED", entry()],
    ["UNCHANGED", entry({}, { recordedIdentity: V6 })],
  ])("classifies %s by precedence", (expected, candidate) => {
    expect(classifyLedgerEntry(candidate)).toBe(expected);
  });

  it("orders exactly the declared classes", () => {
    expect(LEDGER_CLASS_PRECEDENCE).toHaveLength(12);
    expect(new Set(LEDGER_CLASS_PRECEDENCE).size).toBe(12);
  });
});

describe.skipIf(!darwinSandbox)("successor ledger over the real retained artifact (pinned v5 interpreter, network-denied)", () => {
  const { parentBytes: parentArtifactBytes, catalogBytes } = historicalV5PromotionFixture();
  const receiptBytes = fs.readFileSync(new URL("./test-fixtures/rewards-receipt-v5-46bf0f78.json", import.meta.url));
  if (sha256(receiptBytes) !== "939d83295e8dc301f12426379cd8365206a2cfef315e0746cbee149cee295844") {
    throw new Error("TEST_V5_RECEIPT_BYTES_REFUSED");
  }
  const historicalReceipt = JSON.parse(receiptBytes).receipt;
  const registry = readEvaluatorIdentityRegistry();
  let canonical, mutated, mutatedBytes, historical;

  function ledgerFor(parentBytes, interpretation, currentCatalogBytes = catalogBytes) {
    return buildRewardsEvidenceSuccessorLedger({ parentArtifactBytes: parentBytes, parentArtifactSha256: sha256(parentBytes),
      productionCatalogBytes: catalogBytes, currentCatalogBytes, historicalInterpretation: interpretation, registry });
  }

  beforeAll(() => {
    historical = interpretHistoricalV5({ parentArtifactBytes, productionCatalogBytes: catalogBytes });
    canonical = ledgerFor(parentArtifactBytes, historical);
    // One mutated parent, each mutation on its own record, so one sandboxed interpreter run covers them.
    const parent = JSON.parse(parentArtifactBytes);
    const indexOf = (name) => parent.observations.findIndex((observation) => observation.cardName === name);
    const catalog = JSON.parse(catalogBytes);
    const unobserved = Object.keys(catalog.REWARDS_CATALOG).find((name) => indexOf(name) === -1 && !catalog.REWARDS_CATALOG[name].variantOf);
    mutated = {
      malformed: indexOf("Aeroplan"), alteredCapture: indexOf("Aer Lingus Visa Signature"), duplicate: indexOf("Air France KLM Visa Signature Credit Card"),
      unsupported: indexOf("Alaska Airlines Visa Signature credit card"), mislabelled: indexOf("Amazon Store Card"),
      claimBinding: indexOf("Alaska Airlines Visa Business card"), wrongRecord: indexOf("Alliant Cashback Visa Signature Credit Card"),
      removed: indexOf("Amtrak Guest Rewards Mastercard"),
    };
    expect(Object.values(mutated).every((index) => index > 0)).toBe(true);
    expect(new Set(Object.values(mutated)).size).toBe(Object.keys(mutated).length);
    parent.observations[mutated.malformed] = "not an observation";
    const capture = parent.observations[mutated.alteredCapture].evidenceCapture;
    parent.observations[mutated.alteredCapture].evidenceCapture = { ...capture, payload: (capture.payload[0] === "A" ? "B" : "A") + capture.payload.slice(1) };
    parent.observations[mutated.duplicate] = structuredClone(parent.observations[0]);
    parent.observations[mutated.unsupported].algorithmVersion = "rewards-semantic-evidence-v4";
    parent.observations[mutated.mislabelled].algorithmVersion = V6;
    parent.observations[mutated.claimBinding].claimSetHash = "e".repeat(64);
    parent.observations[mutated.wrongRecord].cardName = unobserved;
    parent.observations[mutated.removed].cardName = "Retired Example Card";
    mutatedBytes = Buffer.from(JSON.stringify(parent));
  }, 120_000);

  it("accounts for every retained observation: nothing dropped, nothing relabelled", () => {
    expect(canonical.accounting).toMatchObject({ parentObservationCount: 220, entryCount: 220,
      byClass: { MALFORMED: 0, DUPLICATE: 0, UNSUPPORTED_EVALUATOR_IDENTITY: 0, MISLABELLED_IDENTITY: 0, TARGET_REMOVED: 0,
        PRODUCTION_CATALOG_UNAVAILABLE: 0, SOURCE_CHANGED: 0, FACT_CHANGED: 0, NO_CAPTURE: 37, HISTORICAL_DISCREPANCY: 2,
        UNCHANGED_FACTS_PARSER_BINDING_CHANGED: 181, UNCHANGED: 0 },
      flagCounts: { claimSetDrift: 20, identityDiffers: 220, historicalDiscrepancy: 2, noCapture: 37, factChanged: 0, sourceChanged: 0 } });
    expect(canonical.entries.filter((entry) => entry.class === "HISTORICAL_DISCREPANCY").map((entry) => entry.cardName))
      .toEqual(["Marriott Bonvoy Boundless", "TD Cash Credit Card"]);
    expect(canonical.entries.every((entry) => entry.association.recordedIdentity === V5)).toBe(true);
    expect(canonical.operationalAuthorization).toBe(false);
    expect(verifyRewardsEvidenceSuccessorLedger(canonical, parentArtifactBytes)).toEqual([]);
    expect(recoverParentObservations(canonical, parentArtifactBytes)).toEqual(JSON.parse(parentArtifactBytes).observations);
  }, 60_000);

  it("reads the bundled receipt under its own v5 identity: all 15 rows reproduce exactly", () => {
    const rows = associateReceiptWithLedger(historicalReceipt, canonical);
    expect(rows).toHaveLength(15);
    expect(rows.every((row) => row.status === "INTERPRETED_EQUAL" && row.interpretedBy === "PINNED:0da71ba833ec17d86c64a435806c7f47625c2016")).toBe(true);
    // Under the successor the same captures still prove the same claims, but it is a v6 reading, recorded apart.
    const byName = new Map(canonical.entries.map((entry) => [entry.cardName, entry]));
    for (const row of rows) {
      const successor = byName.get(row.cardName).association.successorEvaluation;
      expect(successor.algorithmVersion).toBe(V6);
      expect(successor.provedClaimIds).toEqual([...historicalReceipt.rows[row.cardName].provedClaimIds].sort());
    }
  });

  it("classifies wrong records, wrong evaluators, altered captures and mismatched claim bindings without dropping them", () => {
    const ledger = ledgerFor(mutatedBytes, interpretHistoricalV5({ parentArtifactBytes: mutatedBytes, productionCatalogBytes: catalogBytes }));
    const classOf = (index) => ledger.entries[index].class;
    expect(classOf(mutated.malformed)).toBe("MALFORMED");
    expect(ledger.entries[mutated.malformed].malformedReasons).toEqual(["OBSERVATION_NOT_AN_OBJECT"]);
    expect(classOf(mutated.alteredCapture)).toBe("MALFORMED");
    expect(ledger.entries[mutated.alteredCapture].malformedReasons).toContain("CAPTURE_UNDECODABLE");
    expect(classOf(mutated.duplicate)).toBe("DUPLICATE");
    expect(ledger.entries[mutated.duplicate].duplicateOfIndex).toBe(0);
    expect(classOf(mutated.unsupported)).toBe("UNSUPPORTED_EVALUATOR_IDENTITY");
    expect(classOf(mutated.mislabelled)).toBe("MISLABELLED_IDENTITY");
    expect(classOf(mutated.claimBinding)).toBe("PRODUCTION_CATALOG_UNAVAILABLE");
    expect(classOf(mutated.wrongRecord)).toBe("PRODUCTION_CATALOG_UNAVAILABLE");
    expect(classOf(mutated.removed)).toBe("TARGET_REMOVED");
    expect(ledger.accounting.entryCount).toBe(220);
    expect(Object.values(ledger.accounting.byClass).reduce((sum, value) => sum + value, 0)).toBe(220);
    expect(verifyRewardsEvidenceSuccessorLedger(ledger, mutatedBytes)).toEqual([]);
    expect(recoverParentObservations(ledger, mutatedBytes)).toEqual(JSON.parse(mutatedBytes).observations);
  }, 120_000);

  it("the verifier is falsifiable: dropped, duplicated, reordered, reclassified or rehashed entries fail", () => {
    const tamper = (edit) => { const copy = structuredClone(canonical); edit(copy); return verifyRewardsEvidenceSuccessorLedger(copy, parentArtifactBytes); };
    expect(tamper((ledger) => ledger.entries.pop())).toEqual(expect.arrayContaining(["LEDGER_ENTRY_COUNT_MISMATCH", "LEDGER_HASH_MISMATCH"]));
    expect(tamper((ledger) => { ledger.entries[5] = structuredClone(ledger.entries[4]); })).toEqual(expect.arrayContaining(["LEDGER_INDEX_ORDER_INVALID:5"]));
    expect(tamper((ledger) => { [ledger.entries[1], ledger.entries[2]] = [ledger.entries[2], ledger.entries[1]]; }))
      .toEqual(expect.arrayContaining(["LEDGER_INDEX_ORDER_INVALID:1", "LEDGER_OBSERVATION_HASH_MISMATCH:1"]));
    expect(tamper((ledger) => { ledger.entries[0].class = "UNCHANGED"; })).toEqual(expect.arrayContaining(["LEDGER_CLASS_NOT_REPRODUCED:0"]));
    expect(tamper((ledger) => { ledger.accounting.byClass.NO_CAPTURE -= 1; })).toEqual(expect.arrayContaining(["LEDGER_ACCOUNTING_MISMATCH"]));
    expect(tamper((ledger) => { ledger.entries[7].observationHash = "0".repeat(64); })).toEqual(expect.arrayContaining(["LEDGER_OBSERVATION_HASH_MISMATCH:7"]));
    const altered = Buffer.from(parentArtifactBytes.toString("utf8").replace("\"Aeroplan\"", "\"Aeroplan \""));
    expect(verifyRewardsEvidenceSuccessorLedger(canonical, altered)).toEqual(["LEDGER_PARENT_BYTES_MISMATCH"]);
    expect(() => recoverParentObservations(canonical, altered)).toThrow("LEDGER_UNVERIFIED");
  });

  it("the verifier binds every association field to its source even when the tamperer recomputes the ledger hash", () => {
    const rebuildInputs = { productionCatalogBytes: catalogBytes, currentCatalogBytes: catalogBytes, historicalInterpretation: historical, registry };
    // A tamperer who edits entries also recomputes class, flags, accounting and ledgerHash, so only re-derivation can catch it.
    const rehashed = (edit, name) => {
      const copy = structuredClone(canonical);
      edit(copy);
      for (const changed of copy.entries) changed.class = classifyLedgerEntry(changed);
      copy.accounting.byClass = Object.fromEntries(LEDGER_CLASS_PRECEDENCE.map((name) => [name, copy.entries.filter((e) => e.class === name).length]));
      copy.accounting.flagCounts = Object.fromEntries(Object.keys(copy.entries[0].flags).map((flag) => [flag, copy.entries.filter((e) => e.flags[flag]).length]));
      const { ledgerHash, ...body } = copy;
      copy.ledgerHash = stableHash(body);
      expect(copy.ledgerHash, name + ": the tamper changed nothing").not.toBe(canonical.ledgerHash);
      return copy;
    };
    const verify = (ledger, withRebuild) => verifyRewardsEvidenceSuccessorLedger(ledger, parentArtifactBytes, withRebuild ? rebuildInputs : null);
    expect(verify(canonical, true)).toEqual([]);
    const at = (ledger, name) => ledger.entries.findIndex((e) => e.cardName === name);
    const capturedIndex = canonical.entries.findIndex((e) => e.class === "UNCHANGED_FACTS_PARSER_BINDING_CHANGED"
      && e.association.recordedProvedClaimIds.length > 0);
    // Fields stated about the parent record itself: refused by the structural check alone.
    const parentFieldTampers = {
      "relabel every recorded identity as v6": (l) => { for (const e of l.entries) { e.association.recordedIdentity = V6; e.flags.identityDiffers = false; } },
      "hide a capture (fake NO_CAPTURE)": (l) => { const e = l.entries[capturedIndex]; e.association.captureHash = null; e.association.ownIdentityReplay = null; e.flags.noCapture = true; },
      "move observedAt": (l) => { l.entries[capturedIndex].association.observedAt = "2026-09-24T00:00:00.000Z"; },
      "rename the record": (l) => { l.entries[3].cardName = "Other Card"; },
      "rewrite the recorded status": (l) => { const a = l.entries[capturedIndex].association; a.recordedStatus = a.recordedStatus === "VERIFIED" ? "EVIDENCE_DEBT" : "VERIFIED"; },
      "rewrite the recorded claim-set hash": (l) => { l.entries[capturedIndex].association.claimSetHash.recorded = "0".repeat(64); },
      "rewrite the recorded source": (l) => { l.entries[capturedIndex].association.recorded.sourceUrl = "https://issuer.example/other"; },
      "drop a proved claim": (l) => { l.entries[capturedIndex].association.recordedProvedClaimIds.pop(); },
      "invent a duplicate": (l) => { l.entries[4].duplicateOfIndex = 0; },
      "invent a malformed reason": (l) => { l.entries[4].malformedReasons = ["OBSERVATION_NOT_AN_OBJECT"]; },
    };
    for (const [name, edit] of Object.entries(parentFieldTampers)) {
      const errors = verify(rehashed(edit, name), false);
      expect(errors.some((error) => error.startsWith("LEDGER_PARENT_FIELDS_NOT_REPRODUCED:")), name).toBe(true);
      expect(errors, name).not.toContain("LEDGER_HASH_MISMATCH");
    }
    const unregistered = verify(rehashed((l) => { l.entries[2].identityRegistered = false; }, "unregister"), false);
    expect(unregistered).toContain("LEDGER_IDENTITY_REGISTRATION_NOT_REPRODUCED:2");
    // Readings of the record (pinned interpretation, successor evaluation, bindings under a catalog) are
    // reproduced only by rebuilding from the byte-identified inputs; the structural check alone cannot see them.
    const readingTampers = {
      "hide a historical discrepancy": (l) => { const e = l.entries[at(l, "Marriott Bonvoy Boundless")]; e.association.ownIdentityReplay.equalsRecorded = true; e.flags.historicalDiscrepancy = false; },
      "upgrade a successor reading": (l) => { l.entries[capturedIndex].association.successorEvaluation.semanticStatus = "VERIFIED"; l.entries[capturedIndex].association.successorEvaluation.provedClaimIds = ["rate:catch-all"]; },
      "claim the own-identity claim set reproduces": (l) => { const e = l.entries[at(l, "TD Cash Credit Card")]; e.association.claimSetHash.reproducesUnderOtherIdentity = !e.association.claimSetHash.reproducesUnderOtherIdentity; },
      "rebind the current catalog": (l) => { l.entries[capturedIndex].association.current.rowFactHash = "0".repeat(64); },
      "swap the interpretation hash": (l) => { l.historicalInterpretationHash = "0".repeat(64); },
    };
    for (const [name, edit] of Object.entries(readingTampers)) {
      const tampered = rehashed(edit, name);
      expect(verify(tampered, false), name).toEqual([]);
      expect(verify(tampered, true), name).toContain("LEDGER_REBUILD_MISMATCH");
    }
    // Rebuilding against other inputs than the ledger names is itself a mismatch, not a silent pass.
    const otherCatalog = JSON.parse(catalogBytes);
    otherCatalog.REWARDS_CATALOG["Aeroplan"].source = "https://www.chase.com/personal/credit-cards/aeroplan-moved";
    expect(verifyRewardsEvidenceSuccessorLedger(canonical, parentArtifactBytes,
      { ...rebuildInputs, currentCatalogBytes: Buffer.from(JSON.stringify(otherCatalog)) })).toEqual(["LEDGER_REBUILD_MISMATCH"]);
  }, 60_000);

  it("refuses an unparseable parent whole, and an interpretation bound to other bytes", () => {
    const garbage = Buffer.from("{not json");
    expect(() => ledgerFor(garbage, historical)).toThrow("LEDGER_PARENT_UNPARSEABLE");
    expect(() => ledgerFor(mutatedBytes, historical)).toThrow("LEDGER_HISTORICAL_INTERPRETATION_UNBOUND");
    expect(() => buildRewardsEvidenceSuccessorLedger({ parentArtifactBytes, parentArtifactSha256: "0".repeat(64),
      productionCatalogBytes: catalogBytes, currentCatalogBytes: catalogBytes, historicalInterpretation: historical, registry }))
      .toThrow("LEDGER_PARENT_BYTES_UNIDENTIFIED");
  });

  it("marks fact and source changes against the current catalog, and evaluates the restricted candidate rows as v6", () => {
    const catalog = JSON.parse(catalogBytes);
    catalog.REWARDS_CATALOG["L.L.Bean Mastercard"].currency = "LLBEAN_BEAN_BUCKS";
    catalog.REWARDS_CATALOG["T-Mobile Visa"].currency = "TMOBILE_REWARDS";
    catalog.REWARDS_CATALOG["Aeroplan"].source = "https://www.chase.com/personal/credit-cards/aeroplan-moved";
    const ledger = ledgerFor(parentArtifactBytes, historical, Buffer.from(JSON.stringify(catalog)));
    const byName = new Map(ledger.entries.map((entry) => [entry.cardName, entry]));
    for (const name of ["L.L.Bean Mastercard", "T-Mobile Visa"]) {
      const candidate = byName.get(name);
      expect(candidate.class).toBe("FACT_CHANGED");
      expect(candidate.association.ownIdentityReplay).toMatchObject({ equalsRecorded: true, semanticStatus: "VERIFIED" });
      expect(candidate.association.successorEvaluation).toMatchObject({ algorithmVersion: V6, semanticStatus: "VERIFIED" });
    }
    expect(byName.get("Aeroplan").class).toBe("SOURCE_CHANGED");
    expect(ledger.accounting.byClass).toMatchObject({ FACT_CHANGED: 2, SOURCE_CHANGED: 1, UNCHANGED_FACTS_PARSER_BINDING_CHANGED: 178 });
    expect(verifyRewardsEvidenceSuccessorLedger(ledger, parentArtifactBytes)).toEqual([]);
  }, 60_000);
});
