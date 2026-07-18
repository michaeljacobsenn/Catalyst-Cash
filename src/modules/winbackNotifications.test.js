import { afterEach, describe, expect, it, vi } from "vitest";

async function loadWinbackModule({
  native = true,
  flagEnabled = true,
  permission = "granted",
  storedRecord = null,
  trialExpiryRecord = null,
  remindersEnabled = null,
  financialConfig = null,
} = {}) {
  vi.resetModules();

  const LocalNotifications = {
    checkPermissions: vi.fn(async () => ({ display: permission })),
    requestPermissions: vi.fn(async () => ({ display: permission })),
    schedule: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
  };

  const store = new Map();
  if (storedRecord) store.set("winback-scheduled", storedRecord);
  if (trialExpiryRecord) store.set("trial-expiry-winback-scheduled", trialExpiryRecord);
  if (remindersEnabled != null) store.set("winback-reminders-enabled", remindersEnabled);
  if (financialConfig != null) store.set("financial-config", financialConfig);
  const db = {
    get: vi.fn(async (key) => (store.has(key) ? store.get(key) : null)),
    set: vi.fn(async (key, value) => {
      store.set(key, value);
    }),
    del: vi.fn(async (key) => {
      store.delete(key);
    }),
  };

  const trackFunnel = vi.fn(async () => true);

  vi.doMock("@capacitor/core", () => ({
    Capacitor: {
      isNativePlatform: () => native,
      getPlatform: () => (native ? "ios" : "web"),
      isPluginAvailable: () => native,
    },
  }));
  vi.doMock("@capacitor/local-notifications", () => ({ LocalNotifications }));
  vi.doMock("./appConfig.js", () => ({ getFlag: vi.fn(() => flagEnabled) }));
  vi.doMock("./funnelAnalytics.js", () => ({ trackFunnel }));
  vi.doMock("./utils.js", () => ({ db }));
  vi.doMock("./logger.js", () => ({
    log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  }));

  const mod = await import("./winbackNotifications.js");
  return { mod, LocalNotifications, db, store, trackFunnel };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("winbackNotifications copy selection", () => {
  it("uses the honest audit variant only when a positive flagged count exists", async () => {
    const { mod } = await loadWinbackModule();

    const withCount = mod.buildWinbackCopy(3);
    expect(withCount.day3.body).toBe("Your audit flagged 3 recurring charges worth a second look. They're still waiting in Catalyst.");
    expect(withCount.day7.body).toBe("Still 3 flagged recurring charges in your audit. Two minutes to review them.");

    for (const count of [0, -2, null, undefined, "not-a-number"]) {
      const copy = mod.buildWinbackCopy(count);
      expect(copy.day3.body).toBe("Run your first audit when you are ready to turn setup details into a verified next move.");
      expect(copy.day7.body).toBe("Your setup is still here. A first audit can verify the next detail worth acting on.");
    }
  });

  it("never fabricates dollar amounts in any copy variant", async () => {
    const { mod } = await loadWinbackModule();
    for (const count of [0, 5]) {
      const copy = mod.buildWinbackCopy(count);
      expect(JSON.stringify(copy)).not.toMatch(/\$|found money|we found/i);
    }
  });

  it("uses registry win-back copy for a primary goal", async () => {
    const { mod } = await loadWinbackModule();
    const copy = mod.buildWinbackCopy(4, "build_savings");
    expect(copy.day3).toEqual({ title: "Return to your savings plan", body: "Your savings path is ready for a quick progress check." });
    expect(copy.day7).toEqual(copy.day3);
    expect(Object.values(copy).flatMap((variant) => [variant.title, variant.body]).join(" ")).not.toMatch(/\$|\d/);
  });
});

describe("scheduleWinbackNotifications", () => {
  it("schedules day-3 and day-7 at 18:30 local with win-back ruleIds and records coverage", async () => {
    vi.useFakeTimers({ now: new Date(2026, 6, 2, 10, 0, 0, 0) });
    const { mod, LocalNotifications, trackFunnel, store } = await loadWinbackModule();

    await expect(mod.scheduleWinbackNotifications()).resolves.toBe(true);

    expect(trackFunnel).toHaveBeenCalledWith("winback_scheduled", { permissionGranted: true });
    expect(LocalNotifications.schedule).toHaveBeenCalledTimes(1);
    const { notifications } = LocalNotifications.schedule.mock.calls[0][0];
    expect(notifications).toHaveLength(2);
    expect(notifications[0].id).toBe(4300);
    expect(notifications[0].extra).toEqual({ route: "dashboard", ruleId: "winback_d3" });
    expect(notifications[1].id).toBe(4301);
    expect(notifications[1].extra).toEqual({ route: "dashboard", ruleId: "winback_d7" });
    for (const [index, days] of [[0, 3], [1, 7]]) {
      const at = notifications[index].schedule.at;
      expect(at.getDate()).toBe(2 + days);
      expect(at.getHours()).toBe(18);
      expect(at.getMinutes()).toBe(30);
    }
    expect(store.get("winback-scheduled")).toMatchObject({ permissionGranted: true });
  });

  it("schedules goal-flavored registry copy without changing the lifetime flow", async () => {
    const { mod, LocalNotifications } = await loadWinbackModule({
      financialConfig: { onboardingProfile: { intents: ["maximize_rewards"] } },
    });
    await expect(mod.scheduleWinbackNotifications()).resolves.toBe(true);
    const { notifications } = LocalNotifications.schedule.mock.calls[0][0];
    expect(notifications[0]).toMatchObject({ title: "Review your rewards plan", body: "Your card strategy is ready for another quick check." });
    expect(notifications[1]).toMatchObject({ title: "Review your rewards plan", body: "Your card strategy is ready for another quick check." });
  });

  it("does nothing when the remote-config flag is off (amendment 2)", async () => {
    const { mod, LocalNotifications, trackFunnel, db } = await loadWinbackModule({ flagEnabled: false });

    await expect(mod.scheduleWinbackNotifications()).resolves.toBe(false);
    expect(LocalNotifications.schedule).not.toHaveBeenCalled();
    expect(trackFunnel).not.toHaveBeenCalled();
    expect(db.set).not.toHaveBeenCalled();
  });

  it("records coverage but never prompts nor schedules when permission is not granted (amendment 3)", async () => {
    const { mod, LocalNotifications, trackFunnel, store } = await loadWinbackModule({ permission: "prompt" });

    await expect(mod.scheduleWinbackNotifications()).resolves.toBe(false);
    expect(trackFunnel).toHaveBeenCalledWith("winback_scheduled", { permissionGranted: false });
    expect(LocalNotifications.requestPermissions).not.toHaveBeenCalled();
    expect(LocalNotifications.schedule).not.toHaveBeenCalled();
    expect(store.get("winback-scheduled")).toMatchObject({ permissionGranted: false });
  });

  it("is a lifetime one-shot: a prior record blocks any re-arm, even after permission denial (amendment 1)", async () => {
    const { mod, LocalNotifications, trackFunnel } = await loadWinbackModule({
      storedRecord: { recordedAt: 1234, permissionGranted: false },
    });

    await expect(mod.scheduleWinbackNotifications()).resolves.toBe(false);
    expect(LocalNotifications.schedule).not.toHaveBeenCalled();
    expect(trackFunnel).not.toHaveBeenCalled();
  });

  it("respects the Reminders toggle without consuming the lifetime record", async () => {
    const { mod, LocalNotifications, store } = await loadWinbackModule({ remindersEnabled: false });

    await expect(mod.scheduleWinbackNotifications()).resolves.toBe(false);
    expect(LocalNotifications.schedule).not.toHaveBeenCalled();
    expect(store.has("winback-scheduled")).toBe(false);
  });

  it("degrades cleanly off native platforms", async () => {
    const { mod, LocalNotifications } = await loadWinbackModule({ native: false });

    await expect(mod.scheduleWinbackNotifications()).resolves.toBe(false);
    await expect(mod.cancelPendingWinbackNotifications()).resolves.toBe(false);
    expect(LocalNotifications.schedule).not.toHaveBeenCalled();
    expect(LocalNotifications.cancel).not.toHaveBeenCalled();
  });
});

describe("cancel-on-open and opt-out", () => {
  it("cancels both pending win-back notifications on app open", async () => {
    const { mod, LocalNotifications } = await loadWinbackModule();

    await expect(mod.handleWinbackAppOpen()).resolves.toBe(true);
    expect(LocalNotifications.cancel).toHaveBeenCalledWith({
      notifications: [{ id: 4300 }, { id: 4301 }, { id: 4302 }],
    });
  });

  it("turning the Reminders toggle off cancels pending notifications and persists the opt-out", async () => {
    const { mod, LocalNotifications, store } = await loadWinbackModule();

    await expect(mod.setWinbackRemindersEnabled(false)).resolves.toBe(false);
    expect(store.get("winback-reminders-enabled")).toBe(false);
    expect(LocalNotifications.cancel).toHaveBeenCalledTimes(1);

    await expect(mod.setWinbackRemindersEnabled(true)).resolves.toBe(true);
    expect(store.get("winback-reminders-enabled")).toBe(true);
    expect(LocalNotifications.cancel).toHaveBeenCalledTimes(1);
  });
});

describe("post-trial win-back", () => {
  it("schedules one post-expiry touch through the shared policy and caps repeats", async () => {
    vi.useFakeTimers({ now: new Date(2026, 6, 16, 10, 0, 0, 0) });
    const { mod, LocalNotifications, store, trackFunnel } = await loadWinbackModule();

    await expect(mod.scheduleTrialExpiryWinback({ expiredAt: "2026-07-16T09:00:00.000Z" })).resolves.toBe(true);
    expect(LocalNotifications.schedule).toHaveBeenCalledWith({
      notifications: [expect.objectContaining({
        id: 4302,
        title: "Your free plan is still here",
        extra: { route: "dashboard", ruleId: "trial_expiry_winback" },
      })],
    });
    expect(store.get("trial-expiry-winback-scheduled")).toMatchObject({ permissionGranted: true });
    expect(trackFunnel).toHaveBeenCalledWith("winback_scheduled", { permissionGranted: true, source: "trial_expiry" });
    await expect(mod.scheduleTrialExpiryWinback()).resolves.toBe(false);
    expect(LocalNotifications.schedule).toHaveBeenCalledTimes(1);
  });

  it("respects the global kill switch and Reminders opt-out", async () => {
    const disabled = await loadWinbackModule({ flagEnabled: false });
    await expect(disabled.mod.scheduleTrialExpiryWinback()).resolves.toBe(false);
    expect(disabled.LocalNotifications.schedule).not.toHaveBeenCalled();

    const optedOut = await loadWinbackModule({ remindersEnabled: false });
    await expect(optedOut.mod.scheduleTrialExpiryWinback()).resolves.toBe(false);
    expect(optedOut.LocalNotifications.schedule).not.toHaveBeenCalled();
  });
});
