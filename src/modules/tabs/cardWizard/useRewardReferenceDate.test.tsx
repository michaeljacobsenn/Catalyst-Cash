/* @vitest-environment jsdom */

import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useRewardReferenceDate } from "./useRewardReferenceDate.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("useRewardReferenceDate", () => {
  it("rolls live calculations forward at local midnight", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-22T23:59:59.000"));
    const { result } = renderHook(() => useRewardReferenceDate());
    expect(result.current.getDate()).toBe(22);
    act(() => vi.advanceTimersByTime(2_000));
    expect(result.current.getDate()).toBe(23);
  });

  it("keeps demo calculations pinned to the audit date", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-22T12:00:00.000"));
    const { result } = renderHook(() => useRewardReferenceDate("2026-01-15"));
    act(() => vi.advanceTimersByTime(14 * 24 * 60 * 60 * 1_000));
    expect(result.current.toISOString().slice(0, 10)).toBe("2026-01-15");
  });
});
