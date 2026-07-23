/* @vitest-environment jsdom */

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RenewalSavingsOpportunity } from "./savingsModel.js";
import { usePotentialOpportunityRealizationAttribution } from "./usePotentialOpportunityRealizationAttribution.js";

const OPPORTUNITY: RenewalSavingsOpportunity = {
  id: "price-hike:streaming",
  kind: "price_hike",
  source: "local",
  renewalId: "renewal-1",
  renewalIndex: 0,
  name: "Streaming",
  cadence: "monthly",
  beforeCents: 12000,
  afterCents: 18000,
  annualDeltaCents: 6000,
  detectedAt: "2026-07-20",
  confidence: "high",
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("usePotentialOpportunityRealizationAttribution", () => {
  it("attributes and then consumes only the exact Dashboard-focused opportunity", () => {
    const { result } = renderHook(() =>
      usePotentialOpportunityRealizationAttribution({
        opportunityId: "renewal-1",
        origin: "dashboard_potential_opportunities",
        observedAt: "2026-07-20",
        nonce: 42,
      })
    );

    expect(result.current.getRealizationForOpportunity({
      ...OPPORTUNITY,
      renewalId: "other-renewal",
    })).toBeUndefined();
    expect(result.current.getRealizationForOpportunity(OPPORTUNITY)).toEqual({
      sourceType: "renewal_savings",
      opportunityId: "renewal-1",
      evidenceFingerprint: expect.any(String),
      observedAt: "2026-07-20",
    });
    expect(result.current.getRealizationForOpportunity({
      ...OPPORTUNITY,
      detectedAt: "2026-07-21",
    })).toBeUndefined();

    act(() => {
      result.current.consumeRealizationForOpportunity(OPPORTUNITY);
    });
    expect(result.current.getRealizationForOpportunity(OPPORTUNITY)).toBeUndefined();
  });

  it("does not attribute organic or malformed focus requests", () => {
    const { result, rerender } = renderHook(
      ({ origin, observedAt }: {
        origin?: "dashboard_potential_opportunities";
        observedAt: string;
      }) => usePotentialOpportunityRealizationAttribution({
        opportunityId: "renewal-1",
        origin,
        observedAt,
        nonce: 42,
      }),
      {
        initialProps: {
          origin: undefined,
          observedAt: "2026-07-20",
        },
      }
    );

    expect(result.current.getRealizationForOpportunity(OPPORTUNITY)).toBeUndefined();

    rerender({
      origin: "dashboard_potential_opportunities",
      observedAt: "2026-02-31",
    });
    expect(result.current.getRealizationForOpportunity(OPPORTUNITY)).toBeUndefined();
  });

  it("expires in-memory attribution after thirty minutes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-21T12:00:00.000Z"));
    const { result } = renderHook(() =>
      usePotentialOpportunityRealizationAttribution({
        opportunityId: "renewal-1",
        origin: "dashboard_potential_opportunities",
        observedAt: "2026-07-20",
        nonce: 42,
      })
    );

    act(() => {
      vi.advanceTimersByTime(30 * 60 * 1000 + 1);
    });

    expect(result.current.getRealizationForOpportunity(OPPORTUNITY)).toBeUndefined();
  });
});
