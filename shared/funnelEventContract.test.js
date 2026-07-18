import { describe, expect, it } from "vitest";
import {
  ACQUISITION_REPORT_EVENT_NAMES,
  ALL_KNOWN_FUNNEL_EVENT_NAMES,
  CLIENT_INGEST_FUNNEL_EVENT_NAMES,
  FUNNEL_PROGRESSION_PATHS,
  INTERACTION_EVENT_NAMES,
  REPEATABLE_FUNNEL_EVENT_NAMES,
  VALID_FUNNEL_EVENT_NAMES,
  normalizeTelemetryExposureId,
} from "./funnelEventContract.js";

describe("shared funnel event contract", () => {
  it("keeps every client event unique and accepted by the shared ingest contract", () => {
    expect(new Set(CLIENT_INGEST_FUNNEL_EVENT_NAMES).size).toBe(CLIENT_INGEST_FUNNEL_EVENT_NAMES.length);
    for (const eventName of [...VALID_FUNNEL_EVENT_NAMES, ...INTERACTION_EVENT_NAMES]) {
      expect(CLIENT_INGEST_FUNNEL_EVENT_NAMES).toContain(eventName);
    }
  });

  it("treats trial offer impressions and deferrals as repeatable events", () => {
    expect(REPEATABLE_FUNNEL_EVENT_NAMES).toEqual(
      expect.arrayContaining(["trial_offer_seen", "trial_offer_deferred"])
    );
    expect(VALID_FUNNEL_EVENT_NAMES).toEqual(
      expect.arrayContaining(["trial_offer_seen", "trial_offer_deferred"])
    );
  });

  it("defines separate direct-purchase and trial-conversion paths", () => {
    const directPurchase = FUNNEL_PROGRESSION_PATHS.find((path) => path.id === "direct_purchase");
    const trialConversion = FUNNEL_PROGRESSION_PATHS.find((path) => path.id === "trial_conversion");

    expect(directPurchase).toMatchObject({
      events: ["paywall_viewed", "converted"],
      excludeDevicesWithEvents: ["trial_started"],
    });
    expect(trialConversion).toMatchObject({
      events: ["trial_started", "trial_converted"],
    });

    for (const path of FUNNEL_PROGRESSION_PATHS) {
      for (const eventName of [...path.events, ...(path.excludeDevicesWithEvents || [])]) {
        expect(ALL_KNOWN_FUNNEL_EVENT_NAMES).toContain(eventName);
      }
    }
  });

  it("links a personal-value exposure to the onboarding trial decision", () => {
    expect(INTERACTION_EVENT_NAMES).toContain("setup_personal_value_shown");
    expect(INTERACTION_EVENT_NAMES).toContain("setup_plan_committed");
    expect(FUNNEL_PROGRESSION_PATHS.find((path) => path.id === "value_before_trial")).toMatchObject({
      events: ["setup_personal_value_shown", "setup_plan_committed", "trial_offer_seen", "trial_started"],
    });
  });

  it("keeps acquisition reporting on canonical event names", () => {
    expect(ACQUISITION_REPORT_EVENT_NAMES).toEqual(
      expect.arrayContaining(["trial_started", "trial_converted", "converted", "pro_unlocked"])
    );
    for (const eventName of ACQUISITION_REPORT_EVENT_NAMES) {
      expect(ALL_KNOWN_FUNNEL_EVENT_NAMES).toContain(eventName);
    }
  });

  it("accepts only explicitly ephemeral exposure identifiers", () => {
    expect(normalizeTelemetryExposureId("exp_A1b2C3d4")).toBe("exp_A1b2C3d4");
    expect(normalizeTelemetryExposureId("  exp_checkout-1234  ")).toBe("exp_checkout-1234");
    expect(normalizeTelemetryExposureId("person@example.com")).toBeUndefined();
    expect(normalizeTelemetryExposureId("550e8400-e29b-41d4-a716-446655440000")).toBeUndefined();
    expect(normalizeTelemetryExposureId("exp_short")).toBeUndefined();
  });
});
