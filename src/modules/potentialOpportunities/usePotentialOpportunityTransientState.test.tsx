/* @vitest-environment jsdom */

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { usePotentialOpportunityTransientState } from "./usePotentialOpportunityTransientState";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("usePotentialOpportunityTransientState", () => {
  it("enforces the restored ranking pin deadline even while its row owns focus", () => {
    vi.useFakeTimers();
    const row = document.createElement("div");
    row.dataset.potentialOpportunitySourceKey = "renewal:streaming";
    const action = document.createElement("button");
    row.appendChild(action);
    document.body.appendChild(row);

    const { result } = renderHook(() => usePotentialOpportunityTransientState(null));
    act(() => {
      result.current.setPinnedSourceKey("renewal:streaming");
      action.focus();
    });
    expect(document.activeElement).toBe(action);
    expect(result.current.pinnedSourceKey).toBe("renewal:streaming");

    act(() => {
      vi.advanceTimersByTime(30_000);
    });

    expect(document.activeElement).toBe(action);
    expect(result.current.pinnedSourceKey).toBeNull();
  });

  it("drops the pin as soon as the dashboard is hidden by navigation", () => {
    const { result } = renderHook(() => usePotentialOpportunityTransientState(null));
    act(() => {
      result.current.setPinnedSourceKey("renewal:streaming");
    });
    expect(result.current.pinnedSourceKey).toBe("renewal:streaming");

    act(() => {
      window.dispatchEvent(new CustomEvent("app-scroll-to-tab", { detail: "portfolio" }));
    });

    expect(result.current.pinnedSourceKey).toBeNull();
  });
});
