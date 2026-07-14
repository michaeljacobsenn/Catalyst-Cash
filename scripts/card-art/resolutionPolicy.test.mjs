import { describe, expect, it } from "vitest";

import {
  APPROVED_NATIVE_ONLY_POLICY,
  BASE_EDGE,
  resolveCardArtResolutionPolicy,
} from "./resolutionPolicy.mjs";

describe("card art resolution policy", () => {
  it("rejects a below-base source added after policy enforcement without approval", () => {
    expect(() =>
      resolveCardArtResolutionPolicy(
        "Future Card",
        { sourcedAt: "2026-07-13" },
        BASE_EDGE - 1
      )
    ).toThrow(/below the 480px base requirement/);
  });

  it("allows an explicitly approved native-only source", () => {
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
        BASE_EDGE - 1
      )
    ).toEqual({
      nativeOnly: false,
      severity: "BELOW-BASE LEGACY",
    });
  });

  it("does not require approval at or above the base floor", () => {
    expect(resolveCardArtResolutionPolicy("Normal Card", {}, BASE_EDGE)).toEqual({
      nativeOnly: false,
      severity: "below-retina",
    });
  });
});
