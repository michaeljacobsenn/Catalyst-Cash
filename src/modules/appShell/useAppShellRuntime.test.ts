import { afterEach, describe, expect, it, vi } from "vitest";
import { scheduleAfterStartupIdle, shouldRefreshOnResume } from "./useAppShellRuntime";

afterEach(() => {
  vi.useRealTimers();
});

describe("shouldRefreshOnResume", () => {
  it("skips foreground refresh during biometric interactions", () => {
    expect(
      shouldRefreshOnResume({
        biometricInteractionActive: true,
      })
    ).toBe(false);
  });

  it("allows foreground refresh during normal resumes", () => {
    expect(
      shouldRefreshOnResume({
        biometricInteractionActive: false,
        backgroundDurationMs: 10 * 60 * 1000,
      })
    ).toBe(true);
  });

  it("skips foreground refresh for quick bank-app handoffs", () => {
    expect(
      shouldRefreshOnResume({
        biometricInteractionActive: false,
        backgroundDurationMs: 30 * 1000,
      })
    ).toBe(false);
  });

  it("defers startup work until after the first idle window", () => {
    vi.useFakeTimers();
    const task = vi.fn();

    const cancel = scheduleAfterStartupIdle(task, 250);
    vi.advanceTimersByTime(249);
    expect(task).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(task).toHaveBeenCalledTimes(1);
    cancel();
  });
});
