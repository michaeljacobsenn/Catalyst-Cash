import {
  canonicalCatalogJson,
  isVerifiedCatalogEnvelope,
} from "./catalogEnvelopeSignature.js";
import { validateRewardsAvailabilityProjection } from "./recordAvailability.js";
import { deriveRewardsAvailabilityRecords } from "./rewardsRecordIdentity.js";
import { hashCatalogValueSync } from "./catalogValueHash.js";

export const RECORD_CURRENTNESS_SCHEMA_VERSION = 1;
export const RECORD_CURRENTNESS_SCHEMA_VERSION_PER_RECORD = 2;
export const RECORD_CURRENTNESS_TYPE = "catalog-record-currentness";
export const RECORD_CURRENTNESS_MAX_LIFETIME_MS = 25 * 60 * 60 * 1000;

export const DECISION_SECTION_SURFACES = Object.freeze({
  CANCELLATION_LINKS: Object.freeze([
    Object.freeze({ surfaceId: "CANCELLATION_LINKS", maintenanceClass: "EXTERNAL_RECORD" }),
  ]),
  FINANCIAL_SAFETY_SUPPORT_RESOURCES: Object.freeze([
    Object.freeze({ surfaceId: "FINANCIAL_SAFETY_SUPPORT_RESOURCES", maintenanceClass: "EXTERNAL_RECORD" }),
  ]),
  FINANCIAL_POLICY_CATALOG: Object.freeze([
    Object.freeze({ surfaceId: "RETIREMENT_AND_PUBLIC_BENEFIT_POLICY", maintenanceClass: "EXTERNAL_RECORD" }),
    Object.freeze({ surfaceId: "TAX_POLICY_TABLES", maintenanceClass: "EXTERNAL_RECORD" }),
  ]),
  IDLE_CASH_RATE_POLICY: Object.freeze([
    Object.freeze({ surfaceId: "IDLE_CASH_RATE_POLICY", maintenanceClass: "EXTERNAL_RECORD" }),
  ]),
  LOYALTY_PROGRAMS: Object.freeze([
    Object.freeze({ surfaceId: "LOYALTY_PROGRAMS", maintenanceClass: "EXTERNAL_RECORD" }),
  ]),
  MERCHANT_DATABASE: Object.freeze([
    Object.freeze({ surfaceId: "MERCHANT_DATABASE", maintenanceClass: "DETERMINISTIC_POLICY" }),
  ]),
  MERCHANT_IDENTITY_RULES: Object.freeze([
    Object.freeze({ surfaceId: "MERCHANT_IDENTITY_RULES", maintenanceClass: "DETERMINISTIC_POLICY" }),
  ]),
  NEGOTIATION_TEMPLATES: Object.freeze([
    Object.freeze({ surfaceId: "NEGOTIATION_TEMPLATES", maintenanceClass: "EDITORIAL_OR_BUSINESS" }),
  ]),
  PUBLIC_CARD_INCENTIVES: Object.freeze([
    Object.freeze({ surfaceId: "PUBLIC_CARD_INCENTIVES", maintenanceClass: "EXTERNAL_RECORD" }),
  ]),
  PUBLIC_OFFERS: Object.freeze([
    Object.freeze({ surfaceId: "PUBLIC_OFFERS", maintenanceClass: "EXTERNAL_RECORD" }),
  ]),
  PUBLIC_WELCOME_BONUSES: Object.freeze([
    Object.freeze({ surfaceId: "PUBLIC_WELCOME_BONUSES", maintenanceClass: "EXTERNAL_RECORD" }),
  ]),
  REWARDS_CATALOG: Object.freeze([
    Object.freeze({ surfaceId: "REWARDS_CATALOG", maintenanceClass: "EXTERNAL_RECORD" }),
    Object.freeze({ surfaceId: "ROTATING_CATEGORIES", maintenanceClass: "EXTERNAL_RECORD" }),
  ]),
  VALUATIONS: Object.freeze([
    Object.freeze({ surfaceId: "VALUATIONS", maintenanceClass: "EDITORIAL_OR_BUSINESS" }),
  ]),
});

const HASH_PATTERN = /^[a-f0-9]{64}$/;
const COMMIT_PATTERN = /^[a-f0-9]{40}$/;
const VERSION_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const ROOT_KEYS = Object.freeze([
  "appSnapshotCommit",
  "evidenceRowsHash",
  "expiresAt",
  "generatedAt",
  "nonExternalMaintenanceContractHash",
  "recordContractHash",
  "recordMetricVersion",
  "releaseId",
  "schemaVersion",
  "sections",
  "type",
]);
const SECTION_KEYS = Object.freeze([
  "current",
  "payloadKey",
  "payloadPresent",
  "payloadValueHash",
  "receiptBackedRecordCount",
  "recordDenominator",
  "surfaceStates",
  "withheldRecordCount",
]);
const SECTION_KEYS_PER_RECORD = Object.freeze([
  ...SECTION_KEYS,
  "authorizationMode",
  "recordAvailability",
]);
const SURFACE_STATE_KEYS = Object.freeze([
  "current",
  "evidenceHash",
  "maintenanceClass",
  "recordDenominator",
  "surfaceId",
  "verifiedRecords",
]);

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function exactKeys(value, expected) {
  if (!isPlainObject(value)) return false;
  const actual = Object.keys(value).sort();
  const required = [...expected].sort();
  return actual.length === required.length
    && actual.every((key, index) => key === required[index]);
}

function canonicalIso(value) {
  if (typeof value !== "string") return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function toHex(bytes) {
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function hashCatalogValue(value, subtle = globalThis.crypto?.subtle) {
  if (!subtle || typeof subtle.digest !== "function") {
    throw new Error("record_currentness_crypto_unavailable");
  }
  const bytes = new globalThis.TextEncoder().encode(canonicalCatalogJson(value));
  return toHex(await subtle.digest("SHA-256", bytes));
}

function expectedSurfaceDescriptors(payloadKey) {
  return DECISION_SECTION_SURFACES[payloadKey] || null;
}

function deriveExpectedRewardsRecords(value) {
  if (!isPlainObject(value)) return undefined;
  try {
    return deriveRewardsAvailabilityRecords(value);
  } catch {
    return undefined;
  }
}

export function validateRecordCurrentnessPayload(payload, options = {}) {
  const errors = [];
  if (!exactKeys(payload, ROOT_KEYS)) return ["record_currentness_shape_invalid"];
  if (![RECORD_CURRENTNESS_SCHEMA_VERSION, RECORD_CURRENTNESS_SCHEMA_VERSION_PER_RECORD]
    .includes(payload.schemaVersion)
    || payload.type !== RECORD_CURRENTNESS_TYPE) {
    errors.push("record_currentness_header_invalid");
  }
  if (!VERSION_PATTERN.test(payload.recordMetricVersion || "")
    || !VERSION_PATTERN.test(payload.releaseId || "")
    || !COMMIT_PATTERN.test(payload.appSnapshotCommit || "")) {
    errors.push("record_currentness_identity_invalid");
  }
  for (const field of [
    "recordContractHash",
    "evidenceRowsHash",
    "nonExternalMaintenanceContractHash",
  ]) {
    if (!HASH_PATTERN.test(payload[field] || "")) {
      errors.push("record_currentness_hash_invalid:" + field);
    }
  }

  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)
    || !canonicalIso(payload.generatedAt)
    || !canonicalIso(payload.expiresAt)) {
    errors.push("record_currentness_lifecycle_invalid");
  } else {
    const generatedMs = Date.parse(payload.generatedAt);
    const expiresMs = Date.parse(payload.expiresAt);
    if (generatedMs > nowMs + 5 * 60 * 1000) errors.push("record_currentness_from_future");
    if (expiresMs <= nowMs) errors.push("record_currentness_expired");
    if (expiresMs <= generatedMs
      || expiresMs - generatedMs > RECORD_CURRENTNESS_MAX_LIFETIME_MS) {
      errors.push("record_currentness_lifetime_invalid");
    }
  }

  if (!Array.isArray(payload.sections)) {
    errors.push("record_currentness_sections_invalid");
    return [...new Set(errors)].sort();
  }
  const expectedKeys = Object.keys(DECISION_SECTION_SURFACES).sort();
  const actualKeys = payload.sections.map((section) => section?.payloadKey);
  if (new Set(actualKeys).size !== actualKeys.length
    || JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)) {
    errors.push("record_currentness_section_closure_invalid");
  }

  for (const section of payload.sections) {
    const prefix = "record_currentness_section:" + String(section?.payloadKey || "unknown");
    const sectionKeys = payload.schemaVersion === RECORD_CURRENTNESS_SCHEMA_VERSION_PER_RECORD
      ? SECTION_KEYS_PER_RECORD
      : SECTION_KEYS;
    if (!exactKeys(section, sectionKeys)) {
      errors.push(prefix + ":shape_invalid");
      continue;
    }
    const descriptors = expectedSurfaceDescriptors(section.payloadKey);
    if (!descriptors
      || typeof section.payloadPresent !== "boolean"
      || (section.payloadPresent
        ? !HASH_PATTERN.test(section.payloadValueHash || "")
        : section.payloadValueHash !== null)) {
      errors.push(prefix + ":identity_invalid");
      continue;
    }
    if (payload.schemaVersion === RECORD_CURRENTNESS_SCHEMA_VERSION_PER_RECORD) {
      const isPerRecord = section.payloadKey === "REWARDS_CATALOG"
        && section.authorizationMode === "PER_RECORD";
      if (!isPerRecord && section.authorizationMode !== "FULL_SECTION") {
        errors.push(prefix + ":authorization_mode_invalid");
      }
      if (isPerRecord) {
        const availabilityErrors = validateRewardsAvailabilityProjection(
          section.recordAvailability,
          {
            trustedBaseline: options.trustedRewardsBaseline,
            expectedRecords: options.expectedRewardsRecords
              || deriveExpectedRewardsRecords(payload.REWARDS_CATALOG),
            rewardsEvidenceReceipt: options.rewardsEvidenceReceipt
              || payload.REWARDS_EVIDENCE,
            evidenceRows: options.evidenceRows,
            acceptedNativeBridgeCapability: options.acceptedNativeBridgeCapability,
            signedEnvelope: options.signedEnvelope,
            releaseId: payload.releaseId,
            appSnapshotCommit: payload.appSnapshotCommit,
            generatedAt: payload.generatedAt,
            now,
          },
        );
        errors.push(...availabilityErrors.map((error) => prefix + ":" + error));
      } else if (section.recordAvailability !== null) {
        errors.push(prefix + ":record_availability_forbidden");
      }
    }
    if (!Array.isArray(section.surfaceStates)
      || section.surfaceStates.length !== descriptors.length) {
      errors.push(prefix + ":surface_state_closure_invalid");
      continue;
    }
    let recordDenominator = 0;
    let receiptBackedRecordCount = 0;
    let allCurrent = true;
    for (let index = 0; index < descriptors.length; index += 1) {
      const state = section.surfaceStates[index];
      const expected = descriptors[index];
      if (!exactKeys(state, SURFACE_STATE_KEYS)
        || state.surfaceId !== expected.surfaceId
        || state.maintenanceClass !== expected.maintenanceClass
        || typeof state.current !== "boolean"
        || !safeCount(state.recordDenominator)
        || !safeCount(state.verifiedRecords)
        || state.verifiedRecords > state.recordDenominator
        || (state.current ? !HASH_PATTERN.test(state.evidenceHash || "") : state.evidenceHash !== null)) {
        errors.push(prefix + ":surface_state_invalid:" + expected.surfaceId);
        allCurrent = false;
        continue;
      }
      if (state.maintenanceClass !== "EXTERNAL_RECORD"
        && (state.recordDenominator !== 0 || state.verifiedRecords !== 0)) {
        errors.push(prefix + ":non_external_record_counts_forbidden:" + expected.surfaceId);
      }
      if (state.maintenanceClass === "EXTERNAL_RECORD"
        && state.current !== (
          state.recordDenominator > 0
          && state.verifiedRecords === state.recordDenominator
        )) {
        errors.push(prefix + ":external_currentness_inconsistent:" + expected.surfaceId);
      }
      recordDenominator += state.recordDenominator;
      receiptBackedRecordCount += state.verifiedRecords;
      allCurrent = allCurrent && state.current;
    }
    if (!safeCount(section.recordDenominator)
      || !safeCount(section.receiptBackedRecordCount)
      || !safeCount(section.withheldRecordCount)
      || section.recordDenominator !== recordDenominator
      || section.receiptBackedRecordCount !== receiptBackedRecordCount
      || section.withheldRecordCount !== recordDenominator - receiptBackedRecordCount
      || typeof section.current !== "boolean"
      || section.current !== (
        section.payloadPresent
        && allCurrent
        && section.withheldRecordCount === 0
      )) {
      errors.push(prefix + ":summary_invalid");
    }
  }
  return [...new Set(errors)].sort();
}

export async function validateRecordCurrentnessEnvelopeBinding(
  envelope,
  options = {},
) {
  const signedEvidence = envelope?.REWARDS_EVIDENCE?.recordEvidenceState;
  const perRecord = envelope?.RECORD_CURRENTNESS?.sections?.some((section) => section.authorizationMode === "PER_RECORD");
  if (perRecord && (!signedEvidence || !Array.isArray(signedEvidence.rows)
    || signedEvidence.generatedAt !== envelope.RECORD_CURRENTNESS.generatedAt
    || hashCatalogValueSync({ schemaVersion: 1, type: "catalog-record-evidence-state",
      generatedAt: signedEvidence.generatedAt, rows: signedEvidence.rows }) !== envelope.RECORD_CURRENTNESS.evidenceRowsHash
    || (options.evidenceRows && hashCatalogValueSync(options.evidenceRows) !== hashCatalogValueSync(signedEvidence.rows)))) {
    return ["record_currentness_envelope:signed_evidence_state_required"];
  }
  const errors = validateRecordCurrentnessPayload(
    envelope?.RECORD_CURRENTNESS,
    {
      ...options,
      signedEnvelope: options.compilerOnly && !options.acceptedNativeBridgeCapability ? null : envelope,
      evidenceRows: options.evidenceRows || envelope?.REWARDS_EVIDENCE?.recordEvidenceState?.rows,
      expectedRewardsRecords: options.expectedRewardsRecords
        || deriveExpectedRewardsRecords(envelope?.REWARDS_CATALOG),
      rewardsEvidenceReceipt: options.rewardsEvidenceReceipt || envelope?.REWARDS_EVIDENCE,
    },
  );
  if (errors.length > 0) return errors;

  for (const section of envelope.RECORD_CURRENTNESS.sections) {
    const hasPayload = Object.hasOwn(envelope, section.payloadKey);
    const prefix = "record_currentness_envelope:" + section.payloadKey;
    if (hasPayload !== section.payloadPresent) {
      errors.push(prefix + ":presence_mismatch");
      continue;
    }
    if (!hasPayload) continue;
    const perRecordRewards = envelope.RECORD_CURRENTNESS.schemaVersion === 2
      && section.payloadKey === "REWARDS_CATALOG"
      && section.authorizationMode === "PER_RECORD";
    if (!section.current && !perRecordRewards) {
      errors.push(prefix + ":uncurrent_payload_forbidden");
      continue;
    }
    try {
      const actualHash = await hashCatalogValue(envelope[section.payloadKey], options.subtle);
      if (actualHash !== section.payloadValueHash) {
        errors.push(prefix + ":payload_hash_mismatch");
      }
    } catch (error) {
      errors.push(prefix + ":" + String(
        error?.message || "record_currentness_crypto_unavailable",
      ));
    }
  }
  return [...new Set(errors)].sort();
}

export async function getDecisionSectionAuthorizationFailure(
  envelope,
  payloadKey,
  options = {},
) {
  if (!isVerifiedCatalogEnvelope(envelope)) return "catalog_envelope_not_verified";
  const expected = expectedSurfaceDescriptors(payloadKey);
  if (!expected) return "decision_section_unknown";
  const currentness = envelope?.RECORD_CURRENTNESS;
  const errors = validateRecordCurrentnessPayload(currentness, options);
  if (errors.length > 0) return errors[0];
  const section = currentness.sections.find((row) => row.payloadKey === payloadKey);
  if (!section?.current) return "decision_section_not_current";
  if (!Object.hasOwn(envelope, payloadKey)) return "decision_section_payload_missing";
  let actualHash;
  try {
    actualHash = await hashCatalogValue(envelope[payloadKey], options.subtle);
  } catch (error) {
    return String(error?.message || "record_currentness_crypto_unavailable");
  }
  return actualHash === section.payloadValueHash
    ? null
    : "decision_section_payload_hash_mismatch";
}

export async function isDecisionSectionReleaseAuthorized(
  envelope,
  payloadKey,
  options = {},
) {
  return await getDecisionSectionAuthorizationFailure(
    envelope,
    payloadKey,
    options,
  ) === null;
}
