import { describe, expect, it } from "vitest";

import {
  APPROVED_NATIVE_ONLY_POLICY,
  MIN_SOURCE_LONG_EDGE,
  RETINA_TARGET_LONG_EDGE,
  REVIEWED_NATIVE_ONLY_POLICY,
  STANDARD_OUTPUT_LONG_EDGE,
  classifyHarvestedCardArtSource,
  resolveCardArtOutputTargets,
  resolveCardArtResolutionPolicy,
} from "./resolutionPolicy.mjs";

describe("card art resolution policy", () => {
  it("rejects a 360-479px source until its non-resolution gates are reviewed", () => {
    expect(() =>
      resolveCardArtResolutionPolicy(
        "Unreviewed Native Card",
        { sourcedAt: "2026-07-13" },
        STANDARD_OUTPUT_LONG_EDGE - 1
      )
    ).toThrow(/reviewed-native-only/);
  });

  it("admits a reviewed 360-479px source as native-only with retained debt", () => {
    expect(
      resolveCardArtResolutionPolicy(
        "Reviewed Native Card",
        {
          resolutionPolicy: REVIEWED_NATIVE_ONLY_POLICY,
          resolutionReviewedBy: "Catalog Autopilot release writer",
          resolutionReviewedAt: "2026-07-22",
          sourcedAt: "2026-07-22",
        },
        MIN_SOURCE_LONG_EDGE
      )
    ).toEqual({
      nativeOnly: true,
      severity: "BELOW-STANDARD REVIEWED-NATIVE",
    });
  });

  it("rejects a post-policy source below 360px without exact Michael approval", () => {
    expect(() =>
      resolveCardArtResolutionPolicy(
        "Below Minimum Card",
        {
          resolutionPolicy: REVIEWED_NATIVE_ONLY_POLICY,
          resolutionReviewedBy: "Catalog Autopilot release writer",
          resolutionReviewedAt: "2026-07-22",
          sourcedAt: "2026-07-22",
        },
        MIN_SOURCE_LONG_EDGE - 1
      )
    ).toThrow(/below the 360px source admission floor/);
  });

  it("allows an explicitly approved exact asset below 360px", () => {
    expect(
      resolveCardArtResolutionPolicy(
        "Approved Card",
        {
          resolutionPolicy: APPROVED_NATIVE_ONLY_POLICY,
          resolutionApprovedBy: "Michael",
          resolutionApprovedAt: "2026-07-13",
          sourcedAt: "2026-07-13",
        },
        315
      )
    ).toEqual({
      nativeOnly: true,
      severity: "BELOW-BASE APPROVED-NATIVE",
    });
  });

  it("keeps pre-policy low-resolution outputs rebuildable and visibly legacy", () => {
    expect(
      resolveCardArtResolutionPolicy(
        "Legacy Card",
        { sourcedAt: "2026-07-12" },
        STANDARD_OUTPUT_LONG_EDGE - 1
      )
    ).toEqual({
      nativeOnly: false,
      severity: "BELOW-BASE LEGACY",
    });
  });

  it("does not require native-only review at the 480px standard target", () => {
    expect(resolveCardArtResolutionPolicy("Normal Card", {}, STANDARD_OUTPUT_LONG_EDGE)).toEqual({
      nativeOnly: false,
      severity: "below-retina",
    });
  });

  it("clears resolution debt at the 960px retina target", () => {
    expect(resolveCardArtResolutionPolicy("Retina Card", {}, RETINA_TARGET_LONG_EDGE)).toEqual({
      nativeOnly: false,
      severity: null,
    });
  });

  it("classifies every admission and output boundary with shared harvester thresholds", () => {
    expect(classifyHarvestedCardArtSource(MIN_SOURCE_LONG_EDGE - 1)).toBe(
      "reject-below-minimum"
    );
    expect(classifyHarvestedCardArtSource(MIN_SOURCE_LONG_EDGE)).toBe("review-native-only");
    expect(classifyHarvestedCardArtSource(STANDARD_OUTPUT_LONG_EDGE - 1)).toBe(
      "review-native-only"
    );
    expect(classifyHarvestedCardArtSource(STANDARD_OUTPUT_LONG_EDGE)).toBe("pass-below-retina");
    expect(classifyHarvestedCardArtSource(RETINA_TARGET_LONG_EDGE - 1)).toBe(
      "pass-below-retina"
    );
    expect(classifyHarvestedCardArtSource(RETINA_TARGET_LONG_EDGE)).toBe("pass");
  });

  it("keeps reviewed native-only output at source size and omits retina", () => {
    expect(
      resolveCardArtOutputTargets(380, {
        nativeOnly: true,
        severity: "BELOW-STANDARD REVIEWED-NATIVE",
      })
    ).toEqual({ standardLongEdge: 380, retinaLongEdge: null });
  });

  it("keeps normal output targets at 480px and 960px", () => {
    expect(
      resolveCardArtOutputTargets(STANDARD_OUTPUT_LONG_EDGE, {
        nativeOnly: false,
        severity: "below-retina",
      })
    ).toEqual({
      standardLongEdge: STANDARD_OUTPUT_LONG_EDGE,
      retinaLongEdge: RETINA_TARGET_LONG_EDGE,
    });
  });
});
