import { beforeEach, describe, expect, it, vi } from "vitest";
import { beginExternalFlow, isExternalFlowActive, resetExternalFlowGuardsForTest } from "./externalFlowGuard";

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
});
