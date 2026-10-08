import fs from "node:fs";
import { webcrypto } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { buildRewardsEvidenceTargets } from "../../../scripts/catalog-rewards-evidence-audit.mjs";
import {
  buildCatalogRecordEvidence,
  hashCatalogRecordEvidenceState,
} from "../../../scripts/catalog-record-evidence.mjs";
import { buildRecordCurrentnessPayload } from "../../../scripts/catalog-record-currentness-payload.mjs";
import {
  completeDisposableNativeRelease,
  createDisposableNativeRewards,
} from "../../../scripts/test-helpers/disposable-native-rewards.mjs";
import { validateNativeRewardsProofAssociation } from "../../../shared/catalogValueHash.js";
import { signCatalogEnvelope } from "../../../shared/catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../../shared/catalogSigningKeys.js";
import { authenticateNativeRewardsAuthority, createNativeCompilerDelivery } from "../../../shared/nativeRewardsAuthority.js";
import {
  RECORD_AUTHORIZATION_MODES,
  hashRecordAvailabilityStates,
  resolveTrustedRewardsBaseline,
  rewardsBaselineReleaseDigest,
} from "../../../shared/recordAvailability.js";
import { deriveRewardsAvailabilityRecords } from "../../../shared/rewardsRecordIdentity.js";
import { isRewardsRecordCapability } from "../../../shared/rewardsRecordCapability.js";
import { getChatSystemPrompt } from "../../../worker/src/chatPromptBuilders.js";
import {
  getCardAnnualFeeEvidence,
  getHomeRewardRuleEvidence,
  getRewardsCatalogMetadata,
  getVerifiedCardMultiplier,
  rankOptimalCards,
  resetRewardsCatalogToBundled,
  validateRewardsEvidenceReceipt,
} from "../rewardsCatalog.js";
import {
  __resetAppliedReleaseDigestForTests,
  applyVerifiedCatalogEnvelope,
  injectCachedOTA,
  OTA_VERIFIED_CATALOG_ENVELOPE_KEY,
  validateSignedOtaCatalogEnvelope,
} from "../ota.js";
import { __resetSessionFloorForTests } from "./acceptedReleaseFloor.js";
import {
  clearScheduledDecisionStateRevocationForTests,
  revokeDecisionSensitiveCatalogState,
} from "./decisionStateRevocation.js";
import {
  commitRewardsRecords,
  getRewardsRecordAccess,
  prepareRewardsRecordAdmission,
  resetRewardsRecords,
} from "./rewardsRecordAdmission.js";
import { __resetSectionLedgerForTests, sectionAction } from "./sectionRollback.js";
import { signPublicCatalogEnvelope } from "../../../worker/src/routes/catalogRoutes.js";
import { buildCompactFinancialBrief } from "../tabs/aiChat/transport.ts";

const NOW = "2026-09-12T16:00:00.000Z";
const SNAPSHOT = "a3be06205cfa903843f7fe11c8f8cf928d01555a";
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear(),
};

let disposable;
let signedEnvelope;
let pinnedKeys;
let signingKey;
let catalogDocument;
let evidenceDocument;
let receiptDocument;
let trustedBaseline;
let authenticatedAuthority;
let nativeReceiptCapability;
let annualFeeSourceUrl;
let rotatingBaseSourceUrl;

function semanticText(target) {
  return target.claims.map((claim) => `<p>${[
    ...claim.anchorGroups.map((group) => group[0]),
    claim.valueTokens[0],
  ].join(" ")}</p>`).join("");
}

async function buildSignedCohort({
  releaseId = "disposable-option-b-app-release",
  version = "2026.09.12.option-b.1",
  generatedAt = NOW,
  evidenceOverride = null,
  mutateBeforeSign = null,
  bypassWorkerPreparation = false,
  legacy339 = false,
} = {}) {
  const rewardsCatalog = structuredClone(catalogDocument.REWARDS_CATALOG);
  if (legacy339) {
    delete rewardsCatalog["Chase Freedom"].rotatingCalendar["2026-Q4"];
    delete rewardsCatalog["Chase Freedom Flex"].rotatingCalendar["2026-Q4"];
  }
  const baselineRecords = deriveRewardsAvailabilityRecords(rewardsCatalog);
  const cohortBaseline = legacy339 ? resolveTrustedRewardsBaseline({ kind: "BUILT_IN", records: baselineRecords,
    releaseDigest: rewardsBaselineReleaseDigest({ kind: "BUILT_IN", records: baselineRecords }) }) : trustedBaseline;
  const evidence = evidenceOverride ?? (generatedAt === NOW ? evidenceDocument : await buildCatalogRecordEvidence({
    asOf: generatedAt,
    nativeReceiptBridge: nativeReceiptCapability,
  }));
  const receipt = evidenceOverride || generatedAt !== NOW ? {
    ...receiptDocument,
    recordEvidenceState: { generatedAt, rows: evidence.rows },
  } : receiptDocument;
  const currentness = await buildRecordCurrentnessPayload({
    catalog: { REWARDS_CATALOG: rewardsCatalog },
    evidence,
    releaseId,
    appSnapshotCommit: SNAPSHOT,
    generatedAt,
    rewardsAuthorizationMode: RECORD_AUTHORIZATION_MODES.PER_RECORD,
    trustedRewardsBaseline: cohortBaseline,
    rewardsEvidenceReceipt: receipt,
    acceptedNativeBridgeCapability: authenticatedAuthority,
  });
  const payload = {
    schemaVersion: 2,
    version,
    generatedAt,
    reviewedAt: generatedAt,
    REWARDS_CATALOG: rewardsCatalog,
    REWARDS_EVIDENCE: structuredClone(receipt),
    RECORD_CURRENTNESS: currentness,
  };
  mutateBeforeSign?.(payload);
  if (bypassWorkerPreparation) {
    return signCatalogEnvelope(payload, {
      privateKeyPkcs8: signingKey,
      keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
      subtle: webcrypto.subtle,
    });
  }
  return signPublicCatalogEnvelope(payload, {
    CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: signingKey,
    CATALOG_SIGNING_KEY_ID: ACTIVE_CATALOG_SIGNING_KEY_ID,
  }, {
    now: new Date(generatedAt),
    trustedRewardsBaseline: cohortBaseline,
    rewardsEvidenceReceipt: receipt,
    evidenceRows: evidence.rows,
    acceptedNativeBridgeCapability: authenticatedAuthority,
  });
}

beforeAll(async () => {
  const catalog = JSON.parse(fs.readFileSync("public/data/catalog.json", "utf8"));
  catalogDocument = catalog;
  const records = deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG);
  const cardKeys = [
    "Quicksilver Cash Rewards",
    "American Express Blue Cash Preferred Card",
    "Chase Freedom",
  ];
  const selected = records.filter((record) => cardKeys.includes(record.cardKey)
    && (record.surfaceId === "REWARDS_CATALOG"
      || (record.cardKey === "Chase Freedom" && record.recordId.endsWith(":2026-Q3"))));
  const targets = new Map(buildRewardsEvidenceTargets(catalog)
    .filter((target) => cardKeys.includes(target.cardName))
    .map((target) => [target.cardName, target]));
  annualFeeSourceUrl = targets.get("American Express Blue Cash Preferred Card").sourceUrl;
  rotatingBaseSourceUrl = targets.get("Chase Freedom").sourceUrl;
  const texts = Object.fromEntries(selected.map((record) => [
    record.recordId,
    semanticText(targets.get(record.cardKey)),
  ]));
  const rotatingQuarter = selected.find((record) => record.cardKey === "Chase Freedom"
    && record.surfaceId === "ROTATING_CATEGORIES");
  disposable = await createDisposableNativeRewards({
    now: NOW,
    snapshot: SNAPSHOT,
    selected: selected.map((record) => record.recordId),
    texts,
    sourceOverrides: Object.fromEntries(selected.map((record) => [record.recordId,
      record === rotatingQuarter
        ? "https://media.chase.com/news/disposable-freedom-2026-q3"
        : targets.get(record.cardKey).sourceUrl])),
    recordExpiryOffsetsMs: Object.fromEntries(selected.map((record) => [record.recordId,
      record === rotatingQuarter
        ? 10 * 60_000
        : record.cardKey === "Quicksilver Cash Rewards"
          ? 15 * 60_000
          : record.cardKey === "American Express Blue Cash Preferred Card"
            ? 20 * 60_000
            : 30 * 60_000])),
  });
  const nativeRelease = await completeDisposableNativeRelease(disposable, { now: NOW, snapshot: SNAPSHOT });
  const authenticated = await authenticateNativeRewardsAuthority({
    nativeRuntimeRoot: disposable.runtimeRoot,
    releaseDirectory: nativeRelease.directory,
    ledger: disposable.ledger,
    appSnapshotCommit: SNAPSHOT,
    asOf: NOW,
  });
  expect(authenticated.outcomes.every((outcome) => outcome.runtimeBindingPrepared)).toBe(true);
  expect(Object.keys(authenticated.receipt.rows).sort(), JSON.stringify({
    outcomes: authenticated.outcomes,
    native: authenticated.nativeReconciliation.filter((row) => selected.some((record) =>
      record.recordId === row.recordId)),
  }))
    .toEqual([...cardKeys].sort());
  const evidence = await buildCatalogRecordEvidence({
    asOf: NOW,
    nativeReceiptBridge: authenticated.capability,
  });
  evidenceDocument = evidence;
  const baselineRecords = deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG);
  trustedBaseline = resolveTrustedRewardsBaseline({
    kind: "BUILT_IN",
    records: baselineRecords,
    releaseDigest: rewardsBaselineReleaseDigest({ kind: "BUILT_IN", records: baselineRecords }),
  });
  const receipt = {
    ...authenticated.receipt,
    recordEvidenceState: { generatedAt: NOW, rows: evidence.rows },
  };
  receiptDocument = receipt;
  authenticatedAuthority = authenticated.authority;
  nativeReceiptCapability = authenticated.capability;
  for (const [cardName, row] of Object.entries(receipt.rows)) {
    expect(validateNativeRewardsProofAssociation(receipt, row), cardName).toBe(true);
    expect(validateRewardsEvidenceReceipt({ ...receipt, rows: { [cardName]: row } },
      catalog.REWARDS_CATALOG), cardName).toBe(true);
  }
  const pair = await webcrypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"],
  );
  pinnedKeys = {
    [ACTIVE_CATALOG_SIGNING_KEY_ID]: Buffer.from(
      await webcrypto.subtle.exportKey("spki", pair.publicKey),
    ).toString("base64url"),
  };
  signingKey = Buffer.from(await webcrypto.subtle.exportKey("pkcs8", pair.privateKey))
    .toString("base64url");
  signedEnvelope = await buildSignedCohort();
}, 60_000);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  storage.clear();
  resetRewardsRecords();
  resetRewardsCatalogToBundled();
  __resetAppliedReleaseDigestForTests();
  __resetSessionFloorForTests();
  __resetSectionLedgerForTests();
  clearScheduledDecisionStateRevocationForTests();
});

afterEach(() => {
  clearScheduledDecisionStateRevocationForTests();
  resetRewardsRecords();
  vi.useRealTimers();
});

afterAll(() => disposable?.cleanup());

async function applyCohort(options = {}, candidate = signedEnvelope) {
  const envelope = structuredClone(candidate);
  const verification = await validateSignedOtaCatalogEnvelope(envelope, {
    pinnedKeys,
    subtle: webcrypto.subtle,
  });
  expect(verification.valid).toBe(true);
  const result = await applyVerifiedCatalogEnvelope(envelope, {
    pinnedKeys,
    subtle: webcrypto.subtle,
    ...options,
  });
  expect(result.accepted, JSON.stringify(result)).toBe(true);
  return envelope;
}

describe("Option B native record consumer path", () => {
  it("refuses a legacy339 payload paired with current341 evidence and native authority", async () => {
    await expect(buildSignedCohort({ legacy339: true, version: "2026.09.12.legacy339" }))
      .rejects.toThrow("PER_RECORD requires the complete exact rewards payload");
    expect(getRewardsCatalogMetadata().coverage).toEqual({ eligible: 0, unavailable: 341, denominator: 341 });
  }, 30_000);

  it("does not accept a caller-provided built-in baseline", async () => {
    const attacker = vi.fn(() => {
      const catalog = structuredClone(catalogDocument.REWARDS_CATALOG);
      catalog["Quicksilver Cash Rewards"]["catch-all"] = 99;
      return catalog;
    });
    const envelope = structuredClone(signedEnvelope);
    expect((await validateSignedOtaCatalogEnvelope(envelope, {
      pinnedKeys,
      subtle: webcrypto.subtle,
    })).valid).toBe(true);
    const prepared = await prepareRewardsRecordAdmission(envelope, {
      getBuiltInRewardsCatalog: attacker,
    });
    expect(attacker).not.toHaveBeenCalled();
    commitRewardsRecords(prepared);
    expect(getRewardsRecordAccess("Quicksilver Cash Rewards", envelope.REWARDS_CATALOG,
      envelope.REWARDS_EVIDENCE)).not.toBeNull();
  });

  it("refuses M2 delivery from a general authority before signing", async () => {
    const pair = await webcrypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"],
    );
    await expect(createNativeCompilerDelivery({
      authority: authenticatedAuthority, envelope: signedEnvelope, authorityId: "general-authority",
      authorityEpoch: 1, compilerKeyId: "general-compiler", destination: "isolated-pilot",
      occurrence: "daily:2026-09-12", sequence: 1, baseline: trustedBaseline, asOf: NOW,
      expiresAt: "2026-09-12T16:05:00.000Z",
      privateKeyPkcs8Base64Url: Buffer.from(await webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url"),
      subtle: webcrypto.subtle,
    })).rejects.toThrow("authenticated bounded dispatch proof required");
  });

  it("admits a real disposable native cohort into exact consumers while aggregates stay closed", async () => {
    const envelope = await applyCohort({ cache: true });
    expect(getRewardsCatalogMetadata().coverage).toEqual({
      eligible: 4,
      unavailable: 337,
      denominator: 341,
    });
    const availability = envelope.RECORD_CURRENTNESS.sections
      .find((section) => section.payloadKey === "REWARDS_CATALOG").recordAvailability;
    for (const id of ["rotating:chase-freedom:2026-Q4", "rotating:chase-freedom-flex:2026-Q4"]) {
      expect(availability.recordStates.find((state) => state.recordId === id))
        .toMatchObject({ status: "UNAVAILABLE", nativeBindingHash: null, evidenceBindingHash: null });
    }
    const quicksilverEvidence = getHomeRewardRuleEvidence("Quicksilver Cash Rewards");
    expect(quicksilverEvidence.eligible, JSON.stringify(quicksilverEvidence)).toBe(true);
    expect(quicksilverEvidence.cardKey).toBe("Quicksilver Cash Rewards");
    expect(getCardAnnualFeeEvidence("American Express Blue Cash Preferred Card"))
      .toMatchObject({
        eligible: true,
        annualFee: 95,
        sourceUrl: annualFeeSourceUrl,
      });
    expect(getCardAnnualFeeEvidence("The Ritz-Carlton Credit Card"))
      .toMatchObject({ eligible: false, annualFee: null });

    const rotating = { name: "Chase Freedom", activeRotatingCategories: ["gas", "groceries"] };
    const rotatingEvidence = getHomeRewardRuleEvidence("Chase Freedom");
    expect(rotatingEvidence.ruleSourceUrl).toBe(rotatingBaseSourceUrl);
    expect(getVerifiedCardMultiplier(rotating, "gas", { referenceDate: new Date(NOW) })?.multiplier,
      JSON.stringify(rotatingEvidence)).toBe(5);
    expect(getVerifiedCardMultiplier(rotating, "gas", {
      referenceDate: new Date(NOW),
      transactionDate: "2026-09-12T15:00:00.000Z",
    })).toBeNull();
    expect(getVerifiedCardMultiplier(rotating, "gas", {
      referenceDate: new Date(NOW),
      transactionDate: NOW,
    })?.multiplier).toBe(5);
    expect(getVerifiedCardMultiplier(rotating, "groceries", { referenceDate: new Date(NOW) })?.multiplier).toBe(1);
    expect(getRewardsRecordAccess("Chase Freedom", envelope.REWARDS_CATALOG,
      envelope.REWARDS_EVIDENCE, { quarter: "2026-Q2" })).toBeNull();

    expect(rankOptimalCards([
      { id: "quick", name: "Quicksilver Cash Rewards" },
      { id: "custom", name: "Citi Custom Cash Card" },
    ], "groceries")).toBeNull();
    expect(getHomeRewardRuleEvidence("Quicksilver Cash Rewards", new Date(NOW),
      { transactionDate: "2026-09-12T15:00:00.000Z" }).eligible).toBe(false);
  });

  it("reconstructs the complete declared wallet at transaction time before ranking", async () => {
    await applyCohort();
    const wallet = [
      { id: "quick", name: "Quicksilver Cash Rewards", ownedSince: "2020-01-01" },
      {
        id: "bcp",
        name: "American Express Blue Cash Preferred Card",
        ownedSince: "2020-01-01",
        isCancelled: true,
        cancelledAt: "2026-09-12T17:00:00.000Z",
      },
    ];
    const options = { transactionDate: NOW, evidenceReferenceDate: new Date(NOW) };

    expect(rankOptimalCards(wallet, "groceries", {}, options)?.[0]?.id).toBe("bcp");
    expect(rankOptimalCards(wallet.map((card) => ({ ...card, cancelledAt:
      card.id === "bcp" ? "2026-09-12T15:00:00.000Z" : card.cancelledAt })),
    "groceries", {}, options)?.[0]?.id).toBe("quick");
    expect(rankOptimalCards(wallet.map((card) => card.id === "bcp"
      ? { ...card, cancelledAt: "2026-09-12" }
      : card), "groceries", {}, options)).toBeNull();
    expect(rankOptimalCards(wallet.map((card) => card.id === "quick"
      ? { ...card, ownedSince: undefined }
      : card), "groceries", {}, options)).toBeNull();
    expect(rankOptimalCards([...wallet, {
      id: "duplicate",
      name: "Quicksilver Cash Rewards",
      ownedSince: "2020-01-01",
    }], "groceries", {}, options)).toBeNull();
    expect(rankOptimalCards([...wallet, {
      id: "unknown",
      name: "Unknown Card",
      ownedSince: "2020-01-01",
    }], "groceries", {}, options)).toBeNull();

    const sameDayCard = [{ id: "quick", name: "Quicksilver Cash Rewards" }];
    expect(rankOptimalCards([{ ...sameDayCard[0], ownedSince: "2026-09-12" }],
      "groceries", {}, options)).toBeNull();
    expect(rankOptimalCards([{ ...sameDayCard[0], ownedSince: "2026-09-12T15:00:00.000Z" }],
      "groceries", {}, options)?.[0]?.id).toBe("quick");
    expect(rankOptimalCards([{ ...sameDayCard[0], ownedSince: "2026-09-12T17:00:00.000Z" }],
      "groceries", {}, options)).toEqual([]);
    expect(rankOptimalCards([{ ...sameDayCard[0], ownedSince: "2026-09-12T15:00:00.000Z" }],
      "groceries", {}, { ...options, transactionDate: "2026-09-12" })).toBeNull();
    expect(rankOptimalCards([{ ...sameDayCard[0], ownedSince: "2026-09-12T15:00" }],
      "groceries", {}, options)).toBeNull();
    expect(rankOptimalCards(wallet.map((card) => card.id === "bcp"
      ? { ...card, cancelledAt: "2026-09-12T17:00" }
      : card), "groceries", {}, options)).toBeNull();
  });

  it("derives Chase child dependency withholding from parent evidence while unrelated records progress", async () => {
    const parentRecordId = "rewards-card:chase-freedom";
    const childRecordId = "rotating:chase-freedom:2026-Q3";
    const evidence = structuredClone(evidenceDocument);
    const parent = evidence.rows.find((row) => row.recordId === parentRecordId);
    const child = evidence.rows.find((row) => row.recordId === childRecordId);
    expect(parent).toMatchObject({ state: "VERIFIED", servingDisposition: "RECEIPT_BACKED" });
    expect(child).toMatchObject({ state: "VERIFIED", servingDisposition: "RECEIPT_BACKED" });
    Object.assign(parent, {
      state: "EVIDENCE_DEBT", reasonCodes: ["PARENT_SOURCE_UNAVAILABLE"],
      servingDisposition: "WITHHOLD", automaticMonetaryGuidanceEligible: false, evidence: [],
    });
    const parentSummary = evidence.surfaceSummaries.find((summary) => summary.surfaceId === parent.surfaceId);
    parentSummary.verified -= 1;
    parentSummary.evidenceDebt += 1;
    parentSummary.rawBreadthPercent = (parentSummary.verified / parentSummary.denominator) * 100;
    parentSummary.fullyCurrent = false;
    evidence.evidenceRowsHash = hashCatalogRecordEvidenceState({ generatedAt: evidence.generatedAt, rows: evidence.rows });
    const withheld = await buildSignedCohort({
      releaseId: "disposable-option-b-withheld-chase-parent",
      version: "2026.09.12.option-b.withheld-parent",
      evidenceOverride: evidence,
      bypassWorkerPreparation: true,
    });
    const availability = withheld.RECORD_CURRENTNESS.sections
      .find((section) => section.payloadKey === "REWARDS_CATALOG").recordAvailability;
    const computedParent = availability.recordStates.find((state) => state.recordId === parentRecordId);
    const computedChild = availability.recordStates.find((state) => state.recordId === childRecordId);
    expect(computedParent).toMatchObject({ status: "UNAVAILABLE", unavailableReasonCodes: ["PARENT_SOURCE_UNAVAILABLE"] });
    expect(computedChild).toMatchObject({ status: "UNAVAILABLE", dependencies: [parentRecordId],
      unavailableReasonCodes: ["DEPENDENCY_UNAVAILABLE"] });
    expect(availability.eligibleRecordCount).toBe(2);
    expect(availability.unavailableRecordCount).toBe(339);
    expect(availability.recordStatesHash).toBe(hashRecordAvailabilityStates(availability.recordStates));
    expect((await validateSignedOtaCatalogEnvelope(withheld, { pinnedKeys, subtle: webcrypto.subtle })).valid).toBe(true);
    await applyCohort({ cache: true }, withheld);
    expect(storage.has(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBe(true);
    expect(getHomeRewardRuleEvidence("Quicksilver Cash Rewards").eligible).toBe(true);
    expect(getHomeRewardRuleEvidence("Chase Freedom").eligible).toBe(false);
    expect(getVerifiedCardMultiplier({ name: "Chase Freedom", activeRotatingCategories: ["gas"] }, "gas",
      { referenceDate: new Date(NOW) })).toBeNull();
    expect(getRewardsCatalogMetadata().coverage).toEqual({ eligible: 2, unavailable: 339, denominator: 341 });
    resetRewardsRecords();
    resetRewardsCatalogToBundled();
    __resetAppliedReleaseDigestForTests();
    __resetSessionFloorForTests();
    expect(await injectCachedOTA({ pinnedKeys, subtle: webcrypto.subtle })).toBe(true);
    expect(getHomeRewardRuleEvidence("Quicksilver Cash Rewards").eligible).toBe(true);
    expect(getHomeRewardRuleEvidence("Chase Freedom").eligible).toBe(false);
  }, 30_000);

  it("rejects a downstream native binding mismatch after authenticating the disposable release", async () => {
    await applyCohort();
    const blocked = await buildSignedCohort({
      releaseId: "disposable-option-b-downstream-binding-mismatch",
      version: "2026.09.12.option-b.binding-mismatch",
      bypassWorkerPreparation: true,
      mutateBeforeSign: (payload) => {
        const availability = payload.RECORD_CURRENTNESS.sections
          .find((section) => section.payloadKey === "REWARDS_CATALOG").recordAvailability;
        const record = availability.recordStates.find((state) =>
          state.recordId === "rewards-card:quicksilver-cash-rewards");
        record.nativeBindingHash = "0".repeat(64);
        availability.recordStatesHash = hashRecordAvailabilityStates(availability.recordStates);
      },
    });
    expect((await validateSignedOtaCatalogEnvelope(blocked, { pinnedKeys, subtle: webcrypto.subtle })).valid).toBe(true);
    await expect(prepareRewardsRecordAdmission(blocked)).rejects
      .toThrow("record_availability_signed_association_invalid:rewards-card:quicksilver-cash-rewards");
    expect(getHomeRewardRuleEvidence("Quicksilver Cash Rewards").eligible).toBe(true);
  }, 30_000);

  it("keeps a valid native cohort usable when one downstream app-contract row is debt", async () => {
    const debt = await buildSignedCohort({
      releaseId: "disposable-option-b-record-local-app-contract-debt",
      version: "2026.09.12.option-b.app-contract-debt",
      bypassWorkerPreparation: true,
      mutateBeforeSign: (payload) => {
        const availability = payload.RECORD_CURRENTNESS.sections
          .find((section) => section.payloadKey === "REWARDS_CATALOG").recordAvailability;
        const record = availability.recordStates.find((state) =>
          state.recordId === "rewards-card:quicksilver-cash-rewards");
        expect(validateNativeRewardsProofAssociation(payload.REWARDS_EVIDENCE,
          payload.REWARDS_EVIDENCE.rows["Quicksilver Cash Rewards"])).toBe(true);
        Object.assign(record, {
          status: "UNAVAILABLE", baselineRecordValueHash: record.recordValueHash, dependencies: [],
          effectiveFrom: null, effectiveThrough: null, evidenceBindingHash: null, expiresAt: null,
          nativeBindingHash: null, nativeBridgeHash: null, observedAt: null, parentReceiptRowHash: null,
          parentRecordId: null, receiptRowHash: null,
          unavailableReasonCodes: ["NATIVE_TO_APP_RECORD_CONTRACT_MISMATCH"],
        });
        availability.eligibleRecordCount -= 1;
        availability.unavailableRecordCount += 1;
        availability.recordStatesHash = hashRecordAvailabilityStates(availability.recordStates);
      },
    });
    expect((await validateSignedOtaCatalogEnvelope(debt, { pinnedKeys, subtle: webcrypto.subtle })).valid).toBe(true);
    await applyCohort({}, debt);
    expect(getRewardsCatalogMetadata().coverage).toEqual({ eligible: 3, unavailable: 338, denominator: 341 });
    expect(getHomeRewardRuleEvidence("Quicksilver Cash Rewards").eligible).toBe(false);
    expect(getCardAnnualFeeEvidence("American Express Blue Cash Preferred Card").eligible).toBe(true);
    expect(getVerifiedCardMultiplier({ name: "Chase Freedom", activeRotatingCategories: ["gas"] }, "gas",
      { referenceDate: new Date(NOW) })?.multiplier).toBe(5);
  }, 30_000);

  it("expires records independently and replays only the still-current cached cohort", async () => {
    await applyCohort({ cache: true });
    expect(storage.has(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBe(true);
    vi.advanceTimersByTime(10 * 60_000 + 1);
    expect(getHomeRewardRuleEvidence("Chase Freedom")).toMatchObject({
      eligible: true,
      rotatingEligible: false,
    });
    expect(getRewardsCatalogMetadata().coverage).toEqual({
      eligible: 3,
      unavailable: 338,
      denominator: 341,
    });
    resetRewardsRecords();
    resetRewardsCatalogToBundled();
    __resetAppliedReleaseDigestForTests();
    clearScheduledDecisionStateRevocationForTests();
    expect(getHomeRewardRuleEvidence("Quicksilver Cash Rewards").eligible).toBe(false);
    expect(await injectCachedOTA({ pinnedKeys, subtle: webcrypto.subtle })).toBe(true);
    expect(getHomeRewardRuleEvidence("Quicksilver Cash Rewards").eligible).toBe(true);
    expect(getRewardsCatalogMetadata().coverage.eligible).toBe(3);

    vi.advanceTimersByTime(5 * 60_000);
    expect(getHomeRewardRuleEvidence("Quicksilver Cash Rewards").eligible).toBe(false);
    expect(getCardAnnualFeeEvidence("American Express Blue Cash Preferred Card").eligible).toBe(true);
    expect(getRewardsCatalogMetadata().coverage.eligible).toBe(2);
    vi.advanceTimersByTime(5 * 60_000);
    expect(getCardAnnualFeeEvidence("American Express Blue Cash Preferred Card").eligible).toBe(false);
    expect(getHomeRewardRuleEvidence("Chase Freedom").eligible).toBe(true);
    expect(getRewardsCatalogMetadata().coverage.eligible).toBe(1);

    vi.advanceTimersByTime(Date.parse(signedEnvelope.RECORD_CURRENTNESS.expiresAt) - Date.now() + 1);
    resetRewardsCatalogToBundled();
    __resetAppliedReleaseDigestForTests();
    expect(await injectCachedOTA({ pinnedKeys, subtle: webcrypto.subtle })).toBe(false);
    expect(storage.has(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBe(false);
  });

  it("keeps base earn facts while expired rotating evidence stays out of the real brief and prompt", async () => {
    await applyCohort();
    vi.advanceTimersByTime(10 * 60_000 + 1);
    const ruleEvidence = getHomeRewardRuleEvidence("Chase Freedom");
    expect(ruleEvidence).toMatchObject({ eligible: true, rotatingEligible: false });

    const brief = buildCompactFinancialBrief({
      current: { date: "2026-09-12", ts: new Date().toISOString(), parsed: null },
      financialConfig: {},
      cards: [{ id: "chase", name: "Chase Freedom", activeRotatingCategories: ["gas"] }],
      bankAccounts: [],
      renewals: [],
      history: [],
      trendContext: [],
      transactions: [],
    });
    const earn = brief.cards.find((card) => card.name === "Chase Freedom")?.earn;
    expect(earn?.catchAllMultiplier).toBe(1);
    expect(earn?.rotatingCategories).toEqual([]);
    const prompt = getChatSystemPrompt(
      null, {}, [], [], [], null, "", null, null, "openai", "", [], null, null,
      brief, "What does my Chase Freedom card earn?",
    );
    expect(prompt).toContain("base 1x");
    expect(prompt).not.toContain("rotating now");
  }, 30_000);

  it("revokes live record authority without touching user-owned storage", async () => {
    await applyCohort();
    storage.set("user-owned-annual-fee", "275");
    expect(getCardAnnualFeeEvidence("American Express Blue Cash Preferred Card").eligible).toBe(true);
    await revokeDecisionSensitiveCatalogState();
    expect(getCardAnnualFeeEvidence("American Express Blue Cash Preferred Card"))
      .toMatchObject({ eligible: false, annualFee: null });
    expect(storage.get("user-owned-annual-fee")).toBe("275");
  });

  it("rejects forged capability objects, signed wrong values and signed mixed releases", async () => {
    expect(isRewardsRecordCapability(Object.freeze({
      type: "rewards-record-capability-v1",
      getRecord: () => ({ status: "ELIGIBLE" }),
    }))).toBe(false);
    expect(getHomeRewardRuleEvidence("Quicksilver Cash Rewards").eligible).toBe(false);

    const unsigned = structuredClone(signedEnvelope);
    delete unsigned.signature;
    await expect(signPublicCatalogEnvelope(unsigned, {
      CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: signingKey,
      CATALOG_SIGNING_KEY_ID: ACTIVE_CATALOG_SIGNING_KEY_ID,
    }, {
      now: new Date(NOW),
      acceptedNativeBridgeCapability: Object.freeze({ type: "forged" }),
    })).rejects.toThrow("catalog_native_compiler_authority_required");

    const wrongValue = await buildSignedCohort({
      releaseId: "disposable-option-b-wrong-value",
      version: "2026.09.12.option-b.2",
      bypassWorkerPreparation: true,
      mutateBeforeSign: (payload) => {
        payload.REWARDS_CATALOG["Quicksilver Cash Rewards"]["catch-all"] = 99;
      },
    });
    expect((await validateSignedOtaCatalogEnvelope(wrongValue, {
      pinnedKeys, subtle: webcrypto.subtle,
    })).valid).toBe(true);
    expect((await applyVerifiedCatalogEnvelope(wrongValue, {
      pinnedKeys, subtle: webcrypto.subtle,
    })).accepted).toBe(false);

    const mixedRelease = await buildSignedCohort({
      releaseId: "disposable-option-b-mixed-release",
      version: "2026.09.12.option-b.3",
      bypassWorkerPreparation: true,
      mutateBeforeSign: (payload) => {
        const eligible = payload.RECORD_CURRENTNESS.sections
          .find((section) => section.payloadKey === "REWARDS_CATALOG")
          .recordAvailability.recordStates.find((state) => state.status === "ELIGIBLE");
        eligible.releaseId = "another-release";
      },
    });
    expect((await validateSignedOtaCatalogEnvelope(mixedRelease, {
      pinnedKeys, subtle: webcrypto.subtle,
    })).valid).toBe(true);
    expect((await applyVerifiedCatalogEnvelope(mixedRelease, {
      pinnedKeys, subtle: webcrypto.subtle,
    })).accepted).toBe(false);
  }, 30_000);

  it("rejects mutation after signature verification", async () => {
    const envelope = structuredClone(signedEnvelope);
    expect((await validateSignedOtaCatalogEnvelope(envelope, {
      pinnedKeys, subtle: webcrypto.subtle,
    })).valid).toBe(true);
    envelope.REWARDS_CATALOG["Quicksilver Cash Rewards"]["catch-all"] = 12;
    expect((await applyVerifiedCatalogEnvelope(envelope, {
      pinnedKeys, subtle: webcrypto.subtle,
    })).accepted).toBe(false);
    expect(getHomeRewardRuleEvidence("Quicksilver Cash Rewards").eligible).toBe(false);
  });

  it("rolls an interrupted replacement back to the prior complete snapshot", async () => {
    await applyCohort();
    const successor = await buildSignedCohort({
      releaseId: "disposable-option-b-successor",
      version: "2026.09.12.option-b.4",
      generatedAt: "2026-09-12T16:00:01.000Z",
    });
    expect((await validateSignedOtaCatalogEnvelope(successor, {
      pinnedKeys, subtle: webcrypto.subtle,
    })).valid).toBe(true);
    const realRewards = sectionAction("REWARDS_CATALOG");
    let interrupt = true;
    const result = await applyVerifiedCatalogEnvelope(successor, {
      pinnedKeys,
      subtle: webcrypto.subtle,
      sectionActions: {
        REWARDS_CATALOG: {
          reset: realRewards.reset,
          inject: async (payload) => {
            const applied = await realRewards.inject(payload);
            if (interrupt) {
              interrupt = false;
              throw new Error("disposable interruption");
            }
            return applied;
          },
        },
      },
    });
    expect(result).toMatchObject({ accepted: false, failedStage: "UNCAUGHT" });
    expect(result.rollback.complete).toBe(true);
    expect(getHomeRewardRuleEvidence("Quicksilver Cash Rewards").eligible).toBe(true);
  }, 30_000);

  it("does not resurrect expired records when a replacement is refused", async () => {
    await applyCohort();
    const successor = await buildSignedCohort({
      releaseId: "disposable-option-b-expired-successor",
      version: "2026.09.12.option-b.5",
      generatedAt: "2026-09-12T16:00:01.000Z",
      bypassWorkerPreparation: true,
      mutateBeforeSign: (payload) => {
        payload.REWARDS_CATALOG["Quicksilver Cash Rewards"]["catch-all"] = 99;
      },
    });
    vi.advanceTimersByTime(30 * 60_000 + 1);
    expect(getHomeRewardRuleEvidence("Quicksilver Cash Rewards").eligible).toBe(false);
    expect((await validateSignedOtaCatalogEnvelope(successor, {
      pinnedKeys, subtle: webcrypto.subtle,
    })).valid).toBe(true);
    expect((await applyVerifiedCatalogEnvelope(successor, {
      pinnedKeys, subtle: webcrypto.subtle,
    })).accepted).toBe(false);
    expect(getHomeRewardRuleEvidence("Quicksilver Cash Rewards").eligible).toBe(false);
  }, 30_000);
});
