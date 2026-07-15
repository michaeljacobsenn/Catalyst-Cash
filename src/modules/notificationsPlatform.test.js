import { afterEach, describe, expect, it, vi } from "vitest";

async function loadNotificationsModule({ native, pluginAvailable = false, financialConfig = null }) {
  vi.resetModules();
  const LocalNotifications = {
    requestPermissions: vi.fn(async () => ({ display: "granted" })),
    checkPermissions: vi.fn(async () => ({ display: "granted" })),
    schedule: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
  };
  const Preferences = {
    get: vi.fn(async ({ key }) => ({ value: key === "financial-config" && financialConfig ? JSON.stringify(financialConfig) : null })),
    set: vi.fn(async () => undefined),
  };

  vi.doMock("@capacitor/core", () => ({
    Capacitor: {
      isNativePlatform: () => native,
      getPlatform: () => (native ? "ios" : "web"),
      isPluginAvailable: () => pluginAvailable,
    },
  }));
  vi.doMock("@capacitor/local-notifications", () => ({
    LocalNotifications,
  }));
  vi.doMock("@capacitor/preferences", () => ({
    Preferences,
  }));

  const mod = await import("./notifications.js");
  return { mod, LocalNotifications, Preferences };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("notifications platform gating", () => {
  it("degrades cleanly on web without touching the native notifications plugin", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { mod, LocalNotifications } = await loadNotificationsModule({ native: false, pluginAvailable: false });

    await expect(mod.getNotificationPermission()).resolves.toBe("denied");
    await expect(mod.schedulePaydayReminder("Friday", "09:00")).resolves.toBe(false);
    await expect(mod.triggerStoreArrivalNotification("Whole Foods", "Use Gold card")).resolves.toBe(false);
    await expect(mod.scheduleBillReminders([{ nextDue: "2026-03-20", name: "Rent", amount: 1000 }])).resolves.toBe(0);
    await expect(mod.schedulePlaidReconnectNotification([{ id: "item-1", institutionName: "Chase", _needsReconnect: true }])).resolves.toBe(false);
    await expect(mod.schedulePlaidSyncReadyNotification(new Date(Date.now() + 60 * 60 * 1000))).resolves.toBe(false);
    await expect(mod.scheduleNotificationRuleNotification({ id: 6101, title: "Notice", body: "Open Catalyst Cash.", route: "cashflow" })).resolves.toBe(false);

    expect(LocalNotifications.checkPermissions).not.toHaveBeenCalled();
    expect(LocalNotifications.schedule).not.toHaveBeenCalled();
    expect(LocalNotifications.cancel).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("schedules a native store-arrival notification when local notifications are available", async () => {
    const { mod, LocalNotifications } = await loadNotificationsModule({ native: true, pluginAvailable: true });

    await expect(mod.triggerStoreArrivalNotification("Whole Foods", "Open Catalyst")).resolves.toBe(true);

    expect(LocalNotifications.checkPermissions).toHaveBeenCalledTimes(1);
    expect(LocalNotifications.cancel).toHaveBeenCalledWith({ notifications: [{ id: 3001 }] });
    expect(LocalNotifications.schedule).toHaveBeenCalledTimes(1);
  });

  it("uses privacy-safe registry copy for goal-flavored payday reminders", async () => {
    vi.useFakeTimers({ now: new Date(2026, 3, 28, 10, 0, 0, 0) });
    const { mod, LocalNotifications } = await loadNotificationsModule({
      native: true,
      pluginAvailable: true,
      financialConfig: { onboardingProfile: { intents: ["escape_debt"] } },
    });
    await expect(mod.schedulePaydayReminder("Wednesday", "18:00")).resolves.toBe(true);
    const notification = LocalNotifications.schedule.mock.calls[0][0].notifications[0];
    expect(notification).toMatchObject({ title: "Payday payoff check-in", body: "Open Catalyst to review the safest next move for your debt goal." });
    expect(`${notification.title} ${notification.body}`).not.toMatch(/\$|\d/);
  });

  it("schedules customer-friendly copy without em dashes", async () => {
    vi.useFakeTimers({ now: new Date(2026, 3, 28, 10, 0, 0, 0) });
    const { mod, LocalNotifications } = await loadNotificationsModule({ native: true, pluginAvailable: true });

    await expect(mod.schedulePaydayReminder("Wednesday", "18:00")).resolves.toBe(true);
    await expect(mod.triggerStoreArrivalNotification("Whole Foods", "Use Freedom Unlimited here for 3% back.", { forceReset: true })).resolves.toBe(true);
    await expect(mod.scheduleBillReminders([{ nextDue: "2026-05-20", name: "Phone", amount: 90 }])).resolves.toBe(1);
    await expect(mod.scheduleWeeklyAuditNudge()).resolves.toBe(true);
    await expect(mod.scheduleMidWeekCheckIn(200)).resolves.toBe(true);
    await expect(mod.scheduleMonthEndSummary()).resolves.toBe(true);
    await expect(mod.scheduleStreakAtRiskNudge(false)).resolves.toBe(true);
    await expect(mod.scheduleOverrunNotification([{ name: "Dining", amount: 100, actual: 135 }])).resolves.toBe(true);
    await expect(mod.schedulePostAuditCelebration(75, 2)).resolves.toBe(true);
    await expect(mod.schedulePlaidSyncReadyNotification(new Date(Date.now() + 60 * 60 * 1000), { institutionCount: 2 })).resolves.toBe(true);
    await expect(mod.scheduleNotificationRuleNotification({
      id: 6101,
      title: "Bill Change Coming Up",
      body: "A tracked bill is coming up soon. Open Catalyst Cash to review your cash plan.",
      route: "cashflow",
      ruleId: "renewalPriceRise",
      fireAt: new Date(Date.now() + 60 * 60 * 1000),
    })).resolves.toBe(true);

    const notificationText = LocalNotifications.schedule.mock.calls
      .flatMap(([payload]) => payload.notifications || [])
      .flatMap(notification => [notification.title, notification.body])
      .filter(Boolean)
      .join("\n");

    expect(notificationText).not.toMatch(/[—–]/);
    expect(notificationText).not.toMatch(/financial audit|Run Your Snapshot|Audit Complete|Streak Is at Risk/);
    expect(notificationText).toContain("Payday Check-In");
    expect(notificationText).toContain("Your Wednesday paycheck is expected today. Open Catalyst Cash to refresh your Money Snapshot before 6:00 PM.");
    expect(notificationText).toContain("Nearby Card Match");
    expect(notificationText).toContain("Plaid Sync Ready");
    expect(notificationText).toContain("Bill Change Coming Up");
    expect(notificationText).toContain("2 linked banks are ready for another live balance refresh. Open Catalyst Cash to update your Money Snapshot.");
    expect(notificationText).toContain("A two-minute midweek check");
    expect(notificationText).not.toMatch(/Dining|\$135|\$200 allowance|Health score: 75/);
  });

  it("adds one early heads-up for large bills without daily countdown spam", async () => {
    vi.useFakeTimers({ now: new Date(2026, 3, 28, 10, 0, 0, 0) });
    const { mod, LocalNotifications } = await loadNotificationsModule({ native: true, pluginAvailable: true });

    await expect(
      mod.scheduleBillReminders([
        { nextDue: "2026-05-06", name: "Rent", amount: 1600 },
        { nextDue: "2026-05-04", name: "Car insurance", amount: 650 },
        { nextDue: "2026-05-02", name: "Phone", amount: 90 },
      ])
    ).resolves.toBe(5);

    const scheduled = LocalNotifications.schedule.mock.calls.at(-1)?.[0]?.notifications || [];
    expect(scheduled.map((notification) => notification.id)).toEqual([2100, 2000, 2101, 2001, 2002]);
    expect(scheduled.map((notification) => notification.title)).toEqual([
      "A larger bill is coming up",
      "A tracked bill is due tomorrow",
      "A larger bill is coming up",
      "A tracked bill is due tomorrow",
      "A tracked bill is due tomorrow",
    ]);
    expect(scheduled[0]?.body).toBe("A larger tracked bill is due in 7 days. Open Bills to protect the cash you need for the week.");
    expect(scheduled[2]?.body).toBe("A larger tracked bill is due in 5 days. Open Bills to protect the cash you need for the week.");
    expect(JSON.stringify(scheduled)).not.toMatch(/Rent|Car insurance|Phone|\$1600|\$650/);
    expect(scheduled.some((notification) => /due in 6 days|due in 4 days|due in 3 days|due in 2 days/.test(notification.body))).toBe(false);
  });

  it("schedules Plaid reconnect notifications with cooldown-friendly copy", async () => {
    vi.useFakeTimers({ now: new Date(2026, 3, 29, 10, 0, 0, 0) });
    const { mod, LocalNotifications, Preferences } = await loadNotificationsModule({ native: true, pluginAvailable: true });

    await expect(
      mod.schedulePlaidReconnectNotification([
        { id: "item-chase", institutionName: "Chase", _needsReconnect: true },
        { id: "item-amex", institutionName: "American Express", _needsReconnect: true },
      ])
    ).resolves.toBe(true);

    const scheduled = LocalNotifications.schedule.mock.calls.at(-1)?.[0]?.notifications?.[0];
    expect(scheduled).toMatchObject({
      id: 5001,
      title: "Bank Connections Need Attention",
      extra: { route: "settings", destination: "plaid-settings" },
    });
    expect(scheduled.body).toBe("2 linked banks need reconnecting before live balances can refresh. Tap to open Bank Connections.");
    expect(`${scheduled.title}\n${scheduled.body}`).not.toMatch(/[—–]/);
    expect(Preferences.set).toHaveBeenCalledWith({
      key: "cc-plaid-reconnect-notification-v1",
      value: expect.stringContaining("item-amex|item-chase"),
    });
  });

  it("schedules Plaid sync-ready notifications for the next eligible live refresh", async () => {
    vi.useFakeTimers({ now: new Date(2026, 3, 29, 10, 0, 0, 0) });
    const { mod, LocalNotifications } = await loadNotificationsModule({ native: true, pluginAvailable: true });

    await expect(
      mod.schedulePlaidSyncReadyNotification(new Date(Date.now() + 24 * 60 * 60 * 1000), { institutionCount: 1 })
    ).resolves.toBe(true);

    const scheduled = LocalNotifications.schedule.mock.calls.at(-1)?.[0]?.notifications?.[0];
    expect(scheduled).toMatchObject({
      id: 5002,
      title: "Plaid Sync Ready",
      body: "Your linked bank is ready for another live balance refresh. Open Catalyst Cash to update your Money Snapshot.",
      extra: { route: "portfolio", destination: "portfolio-vault" },
    });
    expect(scheduled.schedule.at.getTime()).toBe(Date.now() + 24 * 60 * 60 * 1000);
    expect(`${scheduled.title}\n${scheduled.body}`).not.toMatch(/[—–]/);
  });

  it("skips Plaid sync-ready notifications for near-immediate fire times", async () => {
    vi.useFakeTimers({ now: new Date(2026, 3, 29, 10, 0, 0, 0) });
    const { mod, LocalNotifications } = await loadNotificationsModule({ native: true, pluginAvailable: true });

    await expect(mod.schedulePlaidSyncReadyNotification(new Date(Date.now() + 2 * 60 * 1000))).resolves.toBe(false);

    expect(LocalNotifications.schedule).not.toHaveBeenCalled();
    expect(LocalNotifications.cancel).not.toHaveBeenCalled();
  });
});
