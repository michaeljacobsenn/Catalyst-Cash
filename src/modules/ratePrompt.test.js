// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map();
const openUrl = vi.fn(async () => undefined);
const isNativePlatform = vi.fn(() => true);
const logInfo = vi.fn();
const logWarn = vi.fn();

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform,
  },
}));

vi.mock("@capacitor/app", () => ({
  App: {
    openUrl,
  },
}));

vi.mock("./utils.js", () => ({
  db: {
    get: vi.fn(async (key) => store.get(key)),
    set: vi.fn(async (key, value) => {
      store.set(key, value);
    }),
    del: vi.fn(async (key) => {
      store.delete(key);
    }),
  },
}));

vi.mock("./logger.js", () => ({
  log: {
    info: logInfo,
    warn: logWarn,
  },
}));

describe("ratePrompt", () => {
  beforeEach(() => {
    store.clear();
    openUrl.mockClear();
    isNativePlatform.mockReset();
    isNativePlatform.mockReturnValue(true);
    logInfo.mockClear();
    logWarn.mockClear();
    window.sessionStorage.clear();
    delete window.__E2E_FORCE_RATE_PROMPT__;
    delete window.__CATALYST_RATE_PROMPT_PENDING__;
  });

  it("dispatches the rating popup event after enough real audit usage", async () => {
    const { RATE_PROMPT_EVENT, maybeRequestReview } = await import("./ratePrompt.js");
    const listener = vi.fn();
    window.addEventListener(RATE_PROMPT_EVENT, listener);

    await maybeRequestReview(3);

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0].detail.trigger).toBe("audit_count_3");
    expect(openUrl).not.toHaveBeenCalled();

    window.removeEventListener(RATE_PROMPT_EVENT, listener);
  });

  it("records value moments without asking before enough usage", async () => {
    const { RATE_PROMPT_EVENT, maybeRequestReviewForValue } = await import("./ratePrompt.js");
    const listener = vi.fn();
    window.addEventListener(RATE_PROMPT_EVENT, listener);

    await maybeRequestReviewForValue("first_bank_connection");

    expect(listener).not.toHaveBeenCalled();
    expect(openUrl).not.toHaveBeenCalled();

    window.removeEventListener(RATE_PROMPT_EVENT, listener);
  });

  it("can prompt from non-audit value moments after sustained usage", async () => {
    const { RATE_PROMPT_EVENT, maybeRequestReviewForValue } = await import("./ratePrompt.js");
    const listener = vi.fn();
    window.addEventListener(RATE_PROMPT_EVENT, listener);
    store.set("rate-prompt-state-v2", {
      launchCount: 3,
      activeDayKeys: ["2026-05-30", "2026-05-31"],
      realAuditCount: 0,
    });

    await maybeRequestReviewForValue("first_bank_connection");

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0].detail.trigger).toBe("value_moment_first_bank_connection");
    expect(listener.mock.calls[0][0].detail.usage.realAuditCount).toBe(0);

    window.removeEventListener(RATE_PROMPT_EVENT, listener);
  });

  it("can prompt from deep multi-surface usage without audits", async () => {
    const { RATE_PROMPT_EVENT, recordAppRatingSurfaceVisit } = await import("./ratePrompt.js");
    const listener = vi.fn();
    window.addEventListener(RATE_PROMPT_EVENT, listener);
    store.set("rate-prompt-state-v2", {
      launchCount: 3,
      activeDayKeys: ["2026-05-30", "2026-05-31"],
      realAuditCount: 0,
    });

    await recordAppRatingSurfaceVisit("dashboard");
    await recordAppRatingSurfaceVisit("cashflow");
    await recordAppRatingSurfaceVisit("portfolio");
    await recordAppRatingSurfaceVisit("dashboard");
    await recordAppRatingSurfaceVisit("cashflow");
    await recordAppRatingSurfaceVisit("portfolio");
    await recordAppRatingSurfaceVisit("chat");
    await recordAppRatingSurfaceVisit("portfolio");

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0].detail.trigger).toBe("surface_portfolio");
    expect(listener.mock.calls[0][0].detail.usage.realAuditCount).toBe(0);
    expect(listener.mock.calls[0][0].detail.usage.surfaceCount).toBe(4);

    window.removeEventListener(RATE_PROMPT_EVENT, listener);
  });

  it("does not prompt on non-native platforms unless e2e override is set", async () => {
    const { RATE_PROMPT_EVENT, maybeRequestReview } = await import("./ratePrompt.js");
    const listener = vi.fn();
    isNativePlatform.mockReturnValue(false);
    window.addEventListener(RATE_PROMPT_EVENT, listener);

    await maybeRequestReview(3);
    expect(listener).not.toHaveBeenCalled();

    window.__E2E_FORCE_RATE_PROMPT__ = true;
    await maybeRequestReview(4);
    expect(listener).toHaveBeenCalledTimes(1);

    window.removeEventListener(RATE_PROMPT_EVENT, listener);
  });

  it("honors the never ask again dismissal", async () => {
    const { RATE_PROMPT_EVENT, markReviewPromptDismissed, maybeRequestReview } = await import("./ratePrompt.js");
    const listener = vi.fn();
    window.addEventListener(RATE_PROMPT_EVENT, listener);

    await markReviewPromptDismissed({ forever: true });
    await maybeRequestReview(3);

    expect(listener).not.toHaveBeenCalled();

    window.removeEventListener(RATE_PROMPT_EVENT, listener);
  });

  it("opens the App Store review URL only from the explicit action", async () => {
    const { APP_STORE_REVIEW_URL, openAppStoreReview } = await import("./ratePrompt.js");

    await openAppStoreReview();

    expect(openUrl).toHaveBeenCalledWith({ url: APP_STORE_REVIEW_URL });
  });
});
