export const MIN_SOURCE_LONG_EDGE = 360;
export const STANDARD_OUTPUT_LONG_EDGE = 480;
export const RETINA_TARGET_LONG_EDGE = 960;
export const REVIEWED_NATIVE_ONLY_POLICY = "reviewed-native-only";
export const APPROVED_NATIVE_ONLY_POLICY = "approved-native-only";
export const BELOW_BASE_ENFORCEMENT_DATE = "2026-07-13";

export function classifyHarvestedCardArtSource(sourceLongEdge) {
  if (!Number.isFinite(sourceLongEdge) || sourceLongEdge <= 0) {
    throw new Error("Invalid harvested card-art source resolution");
  }

  if (sourceLongEdge < MIN_SOURCE_LONG_EDGE) return "reject-below-minimum";
  if (sourceLongEdge < STANDARD_OUTPUT_LONG_EDGE) return "review-native-only";
  if (sourceLongEdge < RETINA_TARGET_LONG_EDGE) return "pass-below-retina";
  return "pass";
}

export function resolveCardArtOutputTargets(sourceLongEdge, resolutionPolicy) {
  if (!Number.isFinite(sourceLongEdge) || sourceLongEdge <= 0) {
    throw new Error("Invalid card-art output source resolution");
  }
  if (!resolutionPolicy || typeof resolutionPolicy.nativeOnly !== "boolean") {
    throw new Error("Missing resolved card-art resolution policy");
  }

  return resolutionPolicy.nativeOnly
    ? { standardLongEdge: sourceLongEdge, retinaLongEdge: null }
    : {
        standardLongEdge: STANDARD_OUTPUT_LONG_EDGE,
        retinaLongEdge: RETINA_TARGET_LONG_EDGE,
      };
}

function isIsoDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function resolveCardArtResolutionPolicy(cardName, sourceConfig, sourceLongEdge) {
  if (!Number.isFinite(sourceLongEdge) || sourceLongEdge <= 0) {
    throw new Error(`Invalid source resolution for ${cardName}`);
  }

  if (sourceLongEdge >= STANDARD_OUTPUT_LONG_EDGE) {
    return {
      nativeOnly: false,
      severity: sourceLongEdge < RETINA_TARGET_LONG_EDGE ? "below-retina" : null,
    };
  }

  const explicitlyApprovedBelowMinimum =
    sourceConfig?.resolutionPolicy === APPROVED_NATIVE_ONLY_POLICY &&
    typeof sourceConfig?.resolutionApprovedBy === "string" &&
    sourceConfig.resolutionApprovedBy.trim().length > 0 &&
    isIsoDate(sourceConfig?.resolutionApprovedAt);

  if (explicitlyApprovedBelowMinimum) {
    return {
      nativeOnly: true,
      severity: "BELOW-BASE APPROVED-NATIVE",
    };
  }

  const reviewedNativeOnly =
    sourceConfig?.resolutionPolicy === REVIEWED_NATIVE_ONLY_POLICY &&
    typeof sourceConfig?.resolutionReviewedBy === "string" &&
    sourceConfig.resolutionReviewedBy.trim().length > 0 &&
    isIsoDate(sourceConfig?.resolutionReviewedAt);

  if (isIsoDate(sourceConfig?.sourcedAt) && sourceConfig.sourcedAt < BELOW_BASE_ENFORCEMENT_DATE) {
    return {
      nativeOnly: false,
      severity: "BELOW-BASE LEGACY",
    };
  }

  if (sourceLongEdge >= MIN_SOURCE_LONG_EDGE) {
    if (reviewedNativeOnly) {
      return {
        nativeOnly: true,
        severity: "BELOW-STANDARD REVIEWED-NATIVE",
      };
    }

    throw new Error(
      `${cardName} is ${sourceLongEdge}px on its long edge: above the ${MIN_SOURCE_LONG_EDGE}px admission floor ` +
        `but below the ${STANDARD_OUTPUT_LONG_EDGE}px standard output target. Add an explicit ` +
        `${REVIEWED_NATIVE_ONLY_POLICY} policy only after the official-source, identity, geometry, duplicate, ` +
        `current-design, provenance, and real-browser visual gates pass.`
    );
  }

  throw new Error(
    `${cardName} is ${sourceLongEdge}px on its long edge, below the ${MIN_SOURCE_LONG_EDGE}px source admission floor. ` +
      `Provide a larger official source or record Michael's explicit exact-asset ${APPROVED_NATIVE_ONLY_POLICY} approval.`
  );
}
