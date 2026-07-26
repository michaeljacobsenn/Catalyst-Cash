import { describe, expect, it } from "vitest";
import { catalogControlInternals } from "./catalogControlRoutes.js";
import {
  EXPECTED,
  FAKE_NOW,
  makeCounts,
  makeCurrentness,
  makeHeartbeat,
} from "./catalogControlTestSupport.js";

describe("catalog control currentness edge validation", () => {
  it("requires machine debt for uncategorized ineligible sources", () => {
    const currentness = makeCurrentness({
      fullyCurrent: false,
      reasons: ["SOURCE_MACHINE_ELIGIBILITY_UNRESOLVED"],
      unresolvedSourceCount: 1,
      sourceEligibilityDebtCounts: {
        ineligibleSources: 1,
        otherSources: 1,
      },
    });
    expect(
      catalogControlInternals.normalizeHeartbeat(
        makeHeartbeat({ status: "degraded", currentness }),
        FAKE_NOW,
        EXPECTED
      ).ok
    ).toBe(true);

    const missing = catalogControlInternals.normalizeHeartbeat(
      makeHeartbeat({
        currentness: { ...currentness, reasons: [] },
      }),
      FAKE_NOW,
      EXPECTED
    );
    expect(missing.error).toBe("invalid_heartbeat_currentness");
  });

  it("validates required-source zero-fact surfaces exactly and against known ids", () => {
    const currentness = makeCurrentness({
      fullyCurrent: false,
      reasons: ["SURFACE_SOURCE_FACTS_UNRESOLVED"],
      zeroFactRequiredSourceSurfaceCount: 1,
      zeroFactRequiredSourceSurfaceIds: ["PUBLIC_OFFERS"],
    });
    expect(
      catalogControlInternals.normalizeHeartbeat(
        makeHeartbeat({ status: "degraded", currentness }),
        FAKE_NOW,
        EXPECTED
      ).ok
    ).toBe(true);

    for (const invalidCurrentness of [
      { ...currentness, reasons: [] },
      {
        ...currentness,
        zeroFactRequiredSourceSurfaceCount: 2,
      },
      {
        ...currentness,
        zeroFactRequiredSourceSurfaceIds: ["UNKNOWN_SURFACE"],
      },
      {
        ...currentness,
        zeroFactRequiredSourceSurfaceCount: 2,
        zeroFactRequiredSourceSurfaceIds: ["PUBLIC_OFFERS", "BANK_CATALOG"],
      },
      makeCurrentness({
        fullyCurrent: false,
        reasons: ["SURFACE_SOURCE_FACTS_UNRESOLVED"],
      }),
    ]) {
      const result = catalogControlInternals.normalizeHeartbeat(
        makeHeartbeat({ currentness: invalidCurrentness }),
        FAKE_NOW,
        EXPECTED
      );
      expect(result.error).toBe("invalid_heartbeat_currentness");
    }
  });

  it("requires completed status exactly when currentness is fully current", () => {
    const completedWithFalseCurrentness = catalogControlInternals.normalizeHeartbeat(
      makeHeartbeat({
        currentness: makeCurrentness({ fullyCurrent: false }),
      }),
      FAKE_NOW,
      EXPECTED
    );
    expect(completedWithFalseCurrentness.error).toBe(
      "contradictory_heartbeat_currentness"
    );

    for (const status of ["degraded", "failed"]) {
      const falseGreen = catalogControlInternals.normalizeHeartbeat(
        makeHeartbeat({ status, currentness: makeCurrentness() }),
        FAKE_NOW,
        EXPECTED
      );
      expect(falseGreen.error).toBe("contradictory_heartbeat_currentness");

      const validNonCurrent = catalogControlInternals.normalizeHeartbeat(
        makeHeartbeat({ status }),
        FAKE_NOW,
        EXPECTED
      );
      expect(validNonCurrent.ok).toBe(true);
      expect(validNonCurrent.value.currentness.fullyCurrent).toBe(false);
    }
  });

  it.each([
    ["zero sources", { sourcesTotal: 0, sourcesProcessed: 0 }, "invalid_completed_heartbeat"],
    ["partial processing", { sourcesProcessed: 315 }, "invalid_completed_heartbeat"],
    ["surface regression", { surfacesDiscovered: 26 }, "contradictory_heartbeat_currentness"],
    ["component regression", { componentsDiscovered: 83 }, "contradictory_heartbeat_currentness"],
    ["state corruption", { stateCorrupt: 1 }, "contradictory_heartbeat_currentness"],
    ["unowned surface", { unownedSurfaces: 1 }, "contradictory_heartbeat_currentness"],
    ["unowned component", { unownedComponents: 1 }, "contradictory_heartbeat_currentness"],
    ["broken source", { brokenSource: 1 }, "contradictory_heartbeat_currentness"],
    ["fetch error", { fetchError: 1 }, "contradictory_heartbeat_currentness"],
    ["security review", { securityReview: 1 }, "contradictory_heartbeat_currentness"],
    ["binding miss", { bindingMiss: 1 }, "contradictory_heartbeat_currentness"],
  ])("rejects completed false-health: %s", (_label, countOverrides, expectedError) => {
    const result = catalogControlInternals.normalizeHeartbeat(
      makeHeartbeat({ counts: makeCounts(countOverrides) }),
      FAKE_NOW,
      EXPECTED
    );
    expect(result.error).toBe(expectedError);
  });
});
