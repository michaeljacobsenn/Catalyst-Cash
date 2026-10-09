// Restricted-token candidate: L.L.Bean Mastercard and T-Mobile Visa carry their program as
// currency in an isolated, in-memory candidate catalog. The canonical catalog, the bundled
// receipt and the observations are never written. Evidence is the retained 2026-09-12
// issuer response bytes (committed fixtures, byte-identical to the release-evidence package),
// served to the real observation builder by an injected in-memory transport (a declared TEST
// substitution for the network) at their own retrieval instant. The "capture instant" receipt
// below is a TEST reading at that time, never current and never adoptable.
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";

import { beforeAll, describe, expect, it } from "vitest";

import { REWARDS_EVIDENCE_RECEIPT as CURRENT_REWARDS_EVIDENCE_RECEIPT } from "../src/modules/rewardsEvidenceReceipt.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";
import {
  HISTORICAL_V5_REWARDS_EVIDENCE_OBSERVATIONS,
  HISTORICAL_V5_REWARDS_EVIDENCE_RECEIPT_HASHES,
  getRewardsEvidenceFreshnessFailure,
  validateRewardsEvidenceReceipt,
} from "../src/modules/rewardsEvidenceRuntime.js";
import {
  buildRewardsEvidenceTargets,
  fetchRewardsEvidenceObservation,
  getRewardsSurfaceContractHash,
  replayRewardsEvidenceObservation,
  stableHash,
  validateRewardsEvidenceArtifact,
} from "./catalog-rewards-evidence-audit.mjs";
import { buildRewardsEvidenceReceipt, rewardsSurfaceFromContract } from "./generate-rewards-evidence-receipt.mjs";
import { testPilotDelivery } from "./test-helpers/test-pilot-delivery.mjs";
import { applyIsolatedPilotDelivery } from "../src/modules/ota/a6IsolatedPilotDelivery.js";
import { getActiveRewardsEvidenceReceipt, resetRewardsCatalogToBundled } from "../src/modules/rewardsCatalog.js";
import { PINNED_CATALOG_PUBLIC_KEYS } from "../shared/catalogSigningKeys.js";
import { historicalV5PromotionFixture } from "./test-helpers/rewards-history-fixture.mjs";

const CARDS = { "L.L.Bean Mastercard": "LLBEAN_BEAN_BUCKS", "T-Mobile Visa": "TMOBILE_REWARDS" };
const FIXTURES = { "L.L.Bean Mastercard": "llbean-capture-9.json", "T-Mobile Visa": "t-mobile-visa-capture-14.json" };
const FIXTURE_SHA256 = {
  "L.L.Bean Mastercard": "b2a191375eac38f7a2417b3c99904d49be7e9b9fbcbcd2bcd3cb00ebd36366f4",
  "T-Mobile Visa": "71692f466345976451b2df49c1b3579a5181a6b4d505a46b9cccadfce3b1f402",
};
const PRESENT = new Date("2026-09-24T12:00:00.000Z");
const { parentBytes, catalogBytes } = historicalV5PromotionFixture();
const canonical = JSON.parse(catalogBytes);
const retained = JSON.parse(parentBytes);
const receiptBytes = execFileSync("git", ["cat-file", "blob", "feca46b7cf055fde9d73cd2c9c70bf281b2c24e0"]);
if (crypto.createHash("sha256").update(receiptBytes).digest("hex") !== "1ed08dd3999b9c5ec62a9a9987fec0a7e70d322aacaf1b9ab3ebc3dba3a5afe3") {
  throw new Error("HISTORICAL_RESTRICTED_RECEIPT_REFUSED");
}
const REWARDS_EVIDENCE_RECEIPT = JSON.parse(receiptBytes.toString("utf8")
  .match(/export const REWARDS_EVIDENCE_RECEIPT = Object\.freeze\((\{.*\})\);\s*$/s)[1]);
const surface = rewardsSurfaceFromContract(JSON.parse(fs.readFileSync("catalog/surface-contract.json", "utf8")));

function candidateCatalog() {
  const catalog = structuredClone(canonical);
  for (const [cardName, program] of Object.entries(CARDS)) catalog.REWARDS_CATALOG[cardName].currency = program;
  return catalog;
}

function catalogDebt(targets, observations) {
  const byName = new Map(observations.map((observation) => [observation.cardName, observation]));
  return targets.filter((target) => target.cohort !== "PROMOTED_VERIFIED").map((target) => ({
    cardName: target.cardName, cohort: target.cohort, sourceOrigin: target.sourceOrigin, candidateSource: target.sourceUrl,
    exactRawName: target.exactRawName, bonusId: target.bonusId, urlPolicyStatus: target.urlPolicyStatus,
    semanticStatus: target.cohort === "EXACT_NAME_CANDIDATE_DEBT" ? byName.get(target.cardName)?.semanticStatus || "NOT_OBSERVED" : "NO_EXACT_RAW_NAME_SOURCE",
    proposal: { category: byName.get(target.cardName)?.fetchStatus === "BROKEN" ? "REPLACEMENT_SOURCE" : "WATCHER_MISS",
      owner: "catalog-daily-investigator", workflowPhase: "RESEARCH", autoPromotion: false },
    promotionPolicy: "Candidate evidence never mutates or promotes a catalog row automatically",
  }));
}

function retainedResponse(cardName) {
  const bytes = fs.readFileSync("scripts/test-fixtures/retained-evidence/" + FIXTURES[cardName]);
  const response = JSON.parse(bytes).captures.find((capture) => capture.status === 200);
  return { packageSha256: crypto.createHash("sha256").update(bytes).digest("hex"), response, body: Buffer.from(response.bodyBase64, "base64") };
}

// New v6 observations of the retained bytes, built by the real observation builder.
async function v6Artifact(catalog) {
  const targets = buildRewardsEvidenceTargets(catalog);
  const observations = [];
  for (const cardName of Object.keys(CARDS)) {
    const { response, body } = retainedResponse(cardName);
    const target = targets.find((entry) => entry.cardName === cardName);
    observations.push(await fetchRewardsEvidenceObservation(target, 5_000, {
      allowedHosts: new Set(target.allowedHosts), resolver: async () => [{ address: "8.8.8.8", family: 4 }],
      requestImpl: async () => ({ status: 200, headers: { "content-type": response.headers["content-type"] }, body }),
      now: () => new Date(response.observedAt),
    }));
  }
  const debt = catalogDebt(targets, observations);
  return {
    targets, observations,
    artifact: { schemaVersion: 2, algorithmVersion: "rewards-semantic-evidence-v6", catalogVersion: String(catalog.version || "unknown"),
      generatedAt: observations.map((entry) => entry.observedAt).sort().at(-1), rewardsCatalogHash: stableHash(catalog.REWARDS_CATALOG),
      surfaceContractHash: getRewardsSurfaceContractHash(),
      sourceRegistryHash: stableHash(targets.map((target) => ({ cardName: target.cardName, sourcePolicyHash: target.sourcePolicyHash }))),
      policy: { freshnessSlaDays: 1 }, catalogDebt: debt, catalogDebtHash: stableHash(debt), observations, observationsHash: stableHash(observations) },
  };
}

describe("restricted-token candidate (isolated, retained evidence, TEST instant only)", () => {
  const candidate = candidateCatalog();
  let targets, observations, artifact, testInstant;

  beforeAll(async () => {
    ({ targets, observations, artifact } = await v6Artifact(candidate));
    testInstant = new Date(Date.parse(artifact.generatedAt) + 60_000);
  });

  it("uses the retained issuer bytes unchanged", () => {
    for (const cardName of Object.keys(CARDS)) {
      const { packageSha256, response, body } = retainedResponse(cardName);
      expect(packageSha256).toBe(FIXTURE_SHA256[cardName]);
      expect(crypto.createHash("sha256").update(body).digest("hex")).toBe(response.sha256);
    }
  });

  it("the replay entrypoint refuses to re-read recorded evidence against changed facts", () => {
    for (const cardName of Object.keys(CARDS)) {
      const parent = retained.observations.find((entry) => entry.cardName === cardName);
      expect(replayRewardsEvidenceObservation(targets.find((entry) => entry.cardName === cardName), parent))
        .toMatchObject({ semanticStatus: "EVIDENCE_DEBT", semanticReason: "TARGET_CONTRACT_DRIFT" });
    }
  });

  it("observes the retained issuer bytes as v6 evidence for the program rows, at their own retrieval time", () => {
    for (const observation of observations) {
      const parent = retained.observations.find((entry) => entry.cardName === observation.cardName);
      const { response } = retainedResponse(observation.cardName);
      expect(observation).toMatchObject({ algorithmVersion: "rewards-semantic-evidence-v6", semanticStatus: "VERIFIED",
        fetchStatus: "OK", observedAt: response.observedAt, contentHash: parent.contentHash });
      const target = targets.find((entry) => entry.cardName === observation.cardName);
      expect(observation.rowFactHash).toBe(target.rowFactHash);
      expect(observation.rowFactHash).not.toBe(parent.rowFactHash);
      expect(target.claims.every((claim) => claim.metadata.denomination === CARDS[observation.cardName]
        && claim.valueTokens.every((token) => !/cash/.test(token)))).toBe(true);
      expect(observation.claimResults.every((claim) => claim.status === "PROVED" && claim.denominationProof?.excerpt)).toBe(true);
    }
    const validation = validateRewardsEvidenceArtifact(artifact, candidate, { now: testInstant, freshnessSlaDays: 1, enforcePromotedGate: false });
    expect(validation.structuralErrors).toEqual([]);
    const promotedDebtNames = validation.promotedDebt.map((entry) => entry.cardName);
    for (const cardName of Object.keys(CARDS)) expect(promotedDebtNames, cardName).not.toContain(cardName);
    expect(observations.map((observation) => observation.cardName).sort()).toEqual(Object.keys(CARDS).sort());
  });

  it("at the present the real generator issues no row: the 2026-09-12 evidence is stale and stays refused", () => {
    const receipt = buildRewardsEvidenceReceipt({ artifact, catalog: candidate, surface, now: PRESENT, verifiedPromotedCardNames: Object.keys(CARDS) });
    expect(receipt.algorithmVersion).toBe("rewards-semantic-evidence-v6");
    expect(receipt.rows).toEqual({});
    expect(validateRewardsEvidenceReceipt(receipt, candidate.REWARDS_CATALOG)).toBe(false);
    const validation = validateRewardsEvidenceArtifact(artifact, candidate, { now: PRESENT, freshnessSlaDays: 1, enforcePromotedGate: false });
    for (const cardName of Object.keys(CARDS)) {
      expect(validation.promotedDebt.find((entry) => entry.cardName === cardName)?.debt).toContain("observation exceeds 1-day SLA");
    }
  });

  it("at the capture's own instant (TEST) the receipt carries the program tokens and the runtime accepts it only with the candidate catalog", () => {
    const receipt = buildRewardsEvidenceReceipt({ artifact, catalog: candidate, surface, now: testInstant, verifiedPromotedCardNames: Object.keys(CARDS) });
    expect(Object.fromEntries(Object.entries(receipt.rows).map(([name, row]) => [name, row.resolvedRow.currency]))).toEqual(CARDS);
    expect(validateRewardsEvidenceReceipt(receipt, candidate.REWARDS_CATALOG)).toBe(true);
    expect(validateRewardsEvidenceReceipt(receipt, canonical.REWARDS_CATALOG)).toBe(false);
    for (const row of Object.values(receipt.rows)) {
      expect(getRewardsEvidenceFreshnessFailure(row, testInstant, receipt.freshnessSlaDays)).toBeNull();
      expect(getRewardsEvidenceFreshnessFailure(row, PRESENT, receipt.freshnessSlaDays)).not.toBeNull();
    }
  });

  it("reaches the app's pilot delivery path only as one candidate package, only under TEST keys, at the capture instant", async () => {
    const receipt = buildRewardsEvidenceReceipt({ artifact, catalog: candidate, surface, now: testInstant, verifiedPromotedCardNames: Object.keys(CARDS) });
    const instant = testInstant.toISOString();
    try {
      // The program rows and their receipt arrive together; either one beside the canonical other is refused.
      const beside = await testPilotDelivery(receipt, canonical.REWARDS_CATALOG, instant);
      expect((await applyIsolatedPilotDelivery(beside.value, beside.options)).accepted).toBe(false);
      expect(getActiveRewardsEvidenceReceipt()).toBe(CURRENT_REWARDS_EVIDENCE_RECEIPT);
      const bundledBeside = await testPilotDelivery(REWARDS_EVIDENCE_RECEIPT, candidate.REWARDS_CATALOG, instant);
      expect((await applyIsolatedPilotDelivery(bundledBeside.value, bundledBeside.options)).accepted).toBe(false);
      const delivery = await testPilotDelivery(receipt, candidate.REWARDS_CATALOG, instant);
      expect((await applyIsolatedPilotDelivery(delivery.value, { ...delivery.options, pinnedKeys: PINNED_CATALOG_PUBLIC_KEYS })).accepted).toBe(false);
      expect(getActiveRewardsEvidenceReceipt()).toBe(CURRENT_REWARDS_EVIDENCE_RECEIPT);
      expect(await applyIsolatedPilotDelivery(delivery.value, delivery.options)).toMatchObject({ accepted: true });
      expect(Object.fromEntries(Object.entries(getActiveRewardsEvidenceReceipt().rows).map(([name, row]) => [name, row.resolvedRow.currency])))
        .toEqual(CARDS);
    } finally { resetRewardsCatalogToBundled(); }
  }, 60_000);

  it("never certifies these cards as cash: a v6 receipt over the canonical CASH rows is refused", async () => {
    const { artifact: cashArtifact, observations: cashObservations } = await v6Artifact(canonical);
    expect(cashObservations.every((observation) => observation.semanticStatus === "VERIFIED")).toBe(true);
    const cashInstant = new Date(Date.parse(cashArtifact.generatedAt) + 60_000);
    expect(() => buildRewardsEvidenceReceipt({ artifact: cashArtifact, catalog: canonical, surface, now: cashInstant,
      verifiedPromotedCardNames: ["L.L.Bean Mastercard"] })).toThrow("would certify a LLBEAN_BEAN_BUCKS card as CASH");
    expect(() => buildRewardsEvidenceReceipt({ artifact: cashArtifact, catalog: canonical, surface, now: cashInstant,
      verifiedPromotedCardNames: ["T-Mobile Visa"] })).toThrow("would certify a TMOBILE_REWARDS card as CASH");
  });

  it("keeps the pinned historical v5 receipt valid only for its historical catalog, while the candidate stays isolated", () => {
    expect(validateRewardsEvidenceReceipt(REWARDS_EVIDENCE_RECEIPT, canonical.REWARDS_CATALOG)).toBe(true);
    const currentCatalog = JSON.parse(fs.readFileSync("public/data/catalog.json", "utf8"));
    expect(currentCatalog.REWARDS_CATALOG["L.L.Bean Mastercard"].currency).toBe(CARDS["L.L.Bean Mastercard"]);
    expect(currentCatalog.REWARDS_CATALOG["T-Mobile Visa"].currency).toBe(CARDS["T-Mobile Visa"]);
    expect(validateRewardsEvidenceReceipt(REWARDS_EVIDENCE_RECEIPT, currentCatalog.REWARDS_CATALOG)).toBe(false);
    expect(validateRewardsEvidenceReceipt(REWARDS_EVIDENCE_RECEIPT, candidate.REWARDS_CATALOG)).toBe(false);
    // A v5 label is admitted only for the bundled receipt's exact bytes.
    const edited = structuredClone(REWARDS_EVIDENCE_RECEIPT);
    edited.generatedAt = "2026-09-12T11:28:09.004Z";
    expect(validateRewardsEvidenceReceipt(edited, canonical.REWARDS_CATALOG)).toBe(false);
  });

  it("never admits the historical v5 observations under the successor label, however the rest of the receipt changes", () => {
    const V6 = "rewards-semantic-evidence-v6";
    const valid = (receipt) => validateRewardsEvidenceReceipt(receipt, canonical.REWARDS_CATALOG);
    const relabelled = (edit = () => {}) => { const copy = structuredClone(REWARDS_EVIDENCE_RECEIPT); copy.algorithmVersion = V6; edit(copy); return copy; };
    const names = Object.keys(REWARDS_EVIDENCE_RECEIPT.rows);
    expect(names).toHaveLength(15);
    // The pinned table is exactly the bundled pinned receipt's observations.
    expect(hashCatalogValueSync(REWARDS_EVIDENCE_RECEIPT)).toBe(HISTORICAL_V5_REWARDS_EVIDENCE_RECEIPT_HASHES[0]);
    expect([...HISTORICAL_V5_REWARDS_EVIDENCE_OBSERVATIONS].sort()).toEqual(
      Object.values(REWARDS_EVIDENCE_RECEIPT.rows).map((row) => row.evidenceCaptureHash + "@" + row.observedAt).sort());
    expect(valid(relabelled())).toBe(false);
    expect(valid(relabelled((r) => { r.generatedAt = "2026-09-24T00:00:00.000Z"; }))).toBe(false);
    expect(valid(relabelled((r) => { delete r.rows[names[0]]; }))).toBe(false);
    // Every single historical row is refused on its own under the successor label.
    for (const name of names) {
      expect(valid(relabelled((r) => { r.rows = { [name]: r.rows[name] }; r.generatedAt = "2026-09-24T00:00:00.000Z"; })), name).toBe(false);
    }
    // The same instant written another way is the same observation; a non-canonical timestamp is refused outright.
    const reformatted = (format) => relabelled((r) => { for (const row of Object.values(r.rows)) row.observedAt = format(row.observedAt); });
    expect(valid(reformatted((value) => value.replace("Z", "+00:00")))).toBe(false);
    expect(valid(reformatted((value) => value.replace(/\.\d{3}Z$/, "Z")))).toBe(false);
    expect(valid(reformatted((value) => new Date(value).toUTCString()))).toBe(false);
    // Control: the same row with a different observation instant is not the historical observation, so this
    // rule does not refuse it (it is then only as valid as the rest of the runtime checks make it).
    const moved = relabelled((r) => { r.rows = { [names[0]]: { ...r.rows[names[0]], observedAt: "2026-09-12T11:28:09.004Z" } }; });
    const V5 = "rewards-semantic-evidence-v5";
    expect(valid({ ...moved, algorithmVersion: V5 })).toBe(false);
    expect(valid(moved)).toBe(true);
  });

  it("does not keep an admission after the admitted receipt is changed in place", () => {
    const receipt = structuredClone(REWARDS_EVIDENCE_RECEIPT);
    expect(validateRewardsEvidenceReceipt(receipt, canonical.REWARDS_CATALOG)).toBe(true);
    delete receipt.rows[Object.keys(receipt.rows)[0]];
    expect(validateRewardsEvidenceReceipt(receipt, canonical.REWARDS_CATALOG)).toBe(false);
    const restaled = structuredClone(REWARDS_EVIDENCE_RECEIPT);
    expect(validateRewardsEvidenceReceipt(restaled, canonical.REWARDS_CATALOG)).toBe(true);
    const first = Object.values(restaled.rows)[0];
    first.observedAt = new Date(Date.parse(first.observedAt) + 86_400_000).toISOString();
    expect(validateRewardsEvidenceReceipt(restaled, canonical.REWARDS_CATALOG)).toBe(false);
  });
});
