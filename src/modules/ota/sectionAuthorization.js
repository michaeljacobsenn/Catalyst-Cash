// Decides whether a section of an applied catalog may be used for decisions, and for how long.
import { isVerifiedCatalogEnvelope } from "../../../shared/catalogEnvelopeSignature.js";
import { ROW_FRESHNESS_KEY, sectionFreshUntil } from "../../../shared/catalogRowFreshness.js";
import { hashCatalogValueSync } from "../../../shared/catalogValueHash.js";
import {
  DECISION_RUNTIME_PAYLOAD_KEYS,
  grantDecisionSectionRuntimeAuthorization,
} from "../../../shared/recordCurrentnessRuntime.js";
import {
  isDecisionSectionReleaseAuthorized as isRecordDecisionSectionReleaseAuthorized,
} from "../../../shared/recordCurrentness.js";

export const DECISION_SENSITIVE_PAYLOAD_KEYS = new Set(DECISION_RUNTIME_PAYLOAD_KEYS);

function getRecordCurrentnessSection(envelope, payloadKey) {
  return envelope?.RECORD_CURRENTNESS?.sections
    ?.find((section) => section?.payloadKey === payloadKey) || null;
}

export function grantAppliedDecisionSection(envelope, payloadKey, options = {}) {
  const rowChecks = envelope?.[ROW_FRESHNESS_KEY]?.rows?.[payloadKey];
  if (rowChecks) {
    return grantDecisionSectionRuntimeAuthorization({
      payloadKey,
      releaseId: envelope.catalogVersion,
      payloadValueHash: hashCatalogValueSync(envelope[payloadKey]),
      expiresAt: sectionFreshUntil(envelope[ROW_FRESHNESS_KEY], payloadKey),
      rowChecks,
    }, { now: options.now });
  }
  const currentness = envelope?.RECORD_CURRENTNESS;
  return grantDecisionSectionRuntimeAuthorization({
    payloadKey,
    releaseId: currentness?.releaseId,
    payloadValueHash: getRecordCurrentnessSection(envelope, payloadKey)?.payloadValueHash,
    expiresAt: currentness?.expiresAt,
  }, { now: options.now });
}

export async function shouldApplySection(payload, payloadKey, options = {}) {
  // A daily catalog vouches for rows one by one, so a section applies while any of its rows is inside
  // its window. Sections it carries no checks for stay withheld.
  if (payload?.[ROW_FRESHNESS_KEY] != null && DECISION_SENSITIVE_PAYLOAD_KEYS.has(payloadKey)) {
    const freshUntil = Date.parse(sectionFreshUntil(payload[ROW_FRESHNESS_KEY], payloadKey) || "");
    return isVerifiedCatalogEnvelope(payload) && freshUntil > (options.now ? new Date(options.now) : new Date()).getTime();
  }
  return !DECISION_SENSITIVE_PAYLOAD_KEYS.has(payloadKey)
    || await isRecordDecisionSectionReleaseAuthorized(payload, payloadKey, options);
}
