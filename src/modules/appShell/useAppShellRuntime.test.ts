import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveNotificationNavigation, scheduleAfterStartupIdle, shouldRefreshOnResume } from "./useAppShellRuntime";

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

describe("resolveNotificationNavigation", () => {
  it("opens missed-reward notifications in the Ledger review overlay", () => {
    expect(resolveNotificationNavigation({ route: "portfolio", ruleId: "missedRewardsWeekly" })).toEqual({
      tab: "portfolio",
      viewState: { portfolioView: "ledger", ledgerFilter: "reward-misses" },
    });
  });

  it("opens renewal and bank-repair notifications on their action surfaces", () => {
    expect(resolveNotificationNavigation({ route: "cashflow", ruleId: "renewalPriceRise" })).toEqual({
      tab: "cashflow",
      viewState: { cashflowView: "renewals", setupHighlight: "cashflow-renewal-savings" },
    });
    expect(resolveNotificationNavigation({ route: "settings", destination: "plaid-settings" })).toEqual({
      tab: "settings",
      viewState: { settingsMenu: "plaid", settingsHighlight: "bank-connections" },
    });
  });

  it("ignores untrusted destination values and falls back to an allowlisted tab", () => {
    expect(resolveNotificationNavigation({ route: "settings", destination: "javascript:alert(1)" })).toEqual({ tab: "settings" });
    expect(resolveNotificationNavigation({ route: "unknown", ruleId: "unknown" })).toEqual({ tab: "dashboard" });
  });
});
