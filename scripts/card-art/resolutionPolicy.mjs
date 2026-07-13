export const BASE_EDGE = 480;
export const RETINA_EDGE = 960;
export const APPROVED_NATIVE_ONLY_POLICY = "approved-native-only";
export const BELOW_BASE_ENFORCEMENT_DATE = "2026-07-13";

function isIsoDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function resolveCardArtResolutionPolicy(cardName, sourceConfig, sourceLongEdge) {
  if (!Number.isFinite(sourceLongEdge) || sourceLongEdge <= 0) {
    throw new Error(`Invalid source resolution for ${cardName}`);
  }

  if (sourceLongEdge >= BASE_EDGE) {
    return {
      nativeOnly: false,
      severity: sourceLongEdge < RETINA_EDGE ? "below-retina" : null,
    };
  }

  const explicitlyApproved =
    sourceConfig?.resolutionPolicy === APPROVED_NATIVE_ONLY_POLICY &&
    typeof sourceConfig?.resolutionApprovedBy === "string" &&
    sourceConfig.resolutionApprovedBy.trim().length > 0 &&
    isIsoDate(sourceConfig?.resolutionApprovedAt);

  if (explicitlyApproved) {
    return {
      nativeOnly: true,
      severity: "BELOW-BASE APPROVED-NATIVE",
    };
  }

  if (isIsoDate(sourceConfig?.sourcedAt) && sourceConfig.sourcedAt < BELOW_BASE_ENFORCEMENT_DATE) {
    return {
      nativeOnly: false,
      severity: "BELOW-BASE LEGACY",
    };
  }

  throw new Error(
    `${cardName} is ${sourceLongEdge}px on its long edge, below the ${BASE_EDGE}px base requirement. ` +
      `Add an explicit ${APPROVED_NATIVE_ONLY_POLICY} approval or provide a larger official source.`
  );
}
