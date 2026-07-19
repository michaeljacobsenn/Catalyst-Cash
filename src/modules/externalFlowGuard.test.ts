import { beforeEach, describe, expect, it, vi } from "vitest";
import { beginExternalFlow, isExternalFlowActive, resetExternalFlowGuardsForTest, subscribeExternalFlowEnd } from "./externalFlowGuard";

describe("externalFlowGuard", () => {
  beforeEach(() => {
    resetExternalFlowGuardsForTest();
    vi.useRealTimers();
  });

  it("keeps an external handoff active until the flow ends", () => {
    const endFlow = beginExternalFlow(0);

    expect(isExternalFlowActive()).toBe(true);

    endFlow();

    expect(isExternalFlowActive(Date.now() + 1)).toBe(false);
  });

  it("keeps a short grace window after an external flow returns", () => {
    const now = Date.now();
    vi.setSystemTime(now);

    const endFlow = beginExternalFlow(1_000);
    endFlow();

    expect(isExternalFlowActive(now + 999)).toBe(true);
    expect(isExternalFlowActive(now + 1_001)).toBe(false);

    vi.useRealTimers();
  });

  it("notifies relock consumers only after the final external flow ends", () => {
    const onEnd = vi.fn();
    const unsubscribe = subscribeExternalFlowEnd(onEnd);
    const endFirst = beginExternalFlow(1_000);
    const endSecond = beginExternalFlow(2_000);

    endFirst();
    expect(onEnd).not.toHaveBeenCalled();

    const beforeEnd = Date.now();
    endSecond();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd.mock.calls[0]?.[0]).toBeGreaterThanOrEqual(beforeEnd + 2_000);

    unsubscribe();
  });
});
