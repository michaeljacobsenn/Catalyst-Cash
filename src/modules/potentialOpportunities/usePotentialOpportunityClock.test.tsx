/* @vitest-environment jsdom */

import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { usePotentialOpportunityClock } from "./usePotentialOpportunityClock.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("usePotentialOpportunityClock", () => {
  it("refreshes at an exact same-day Not Relevant expiry", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-22T12:00:00.000Z"));
    const refreshReferenceClock = vi.fn();

    renderHook(() => usePotentialOpportunityClock({
      snoozes: [],
      dispositions: [{
        id: "item-1",
        sourceKey: "source-1",
        status: "not_relevant",
        recordedAt: "2026-07-22T11:00:00.000Z",
        expiresAt: "2026-07-22T12:00:05.000Z",
      }],
      referenceTime: "2026-07-22T12:00:00.000Z",
      refreshReferenceClock,
      refreshSources: vi.fn(),
    }));

    act(() => vi.advanceTimersByTime(5_049));
    expect(refreshReferenceClock).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(refreshReferenceClock).toHaveBeenCalledTimes(1);
  });
});
