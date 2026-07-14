import { afterEach, describe, expect, it, vi } from "vitest";

async function loadModule({
  native = true,
  permission = "granted",
}: {
  native?: boolean;
  permission?: string;
} = {}) {
  vi.resetModules();
  const LocalNotifications = {
    checkPermissions: vi.fn(async () => ({ display: permission })),
    schedule: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
  };
  vi.doMock("@capacitor/core", () => ({
    Capacitor: {
      isNativePlatform: () => native,
      getPlatform: () => (native ? "ios" : "web"),
      isPluginAvailable: () => native,
    },
  }));
  vi.doMock("@capacitor/local-notifications", () => ({ LocalNotifications }));
  const mod = await import("./cardIncentiveNotifications.js");
  return { mod, LocalNotifications };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("card incentive reminder scheduling", () => {
  it("schedules only future reminders with stable per-incentive ids", async () => {
    vi.useFakeTimers({ now: new Date("2026-04-01T12:00:00Z") });
    const { mod, LocalNotifications } = await loadModule();
    const reminders = [
      {
        key: "deadline_14d" as const,
        at: "2026-04-16T09:00:00",
        title: "Deadline",
        body: "Fourteen days remain.",
      },
      {
        key: "deadline_7d" as const,
        at: "2026-04-23T09:00:00",
        title: "Deadline",
        body: "Seven days remain.",
      },
      {
        key: "deadline_1d" as const,
        at: "2026-03-31T09:00:00",
        title: "Deadline",
        body: "Past reminder.",
      },
    ];

    await expect(mod.scheduleCardIncentiveReminders({
      incentiveId: "incentive:rise:card-1",
      reminders,
    })).resolves.toBe(2);

    expect(LocalNotifications.cancel).toHaveBeenCalledTimes(1);
    const scheduled = LocalNotifications.schedule.mock.calls[0]?.[0].notifications;
    expect(scheduled).toHaveLength(2);
    expect(scheduled[1].id).toBe(scheduled[0].id + 1);
    expect(scheduled[0]).toMatchObject({
      title: "Deadline",
      extra: {
        route: "portfolio",
        section: "rewards",
        incentiveId: "incentive:rise:card-1",
      },
    });
    expect(scheduled[0].schedule.at).toEqual(new Date("2026-04-16T09:00:00"));
  });

  it("does not prompt or schedule on web or without granted permission", async () => {
    const web = await loadModule({ native: false });
    await expect(web.mod.scheduleCardIncentiveReminders({
      incentiveId: "incentive:rise:card-1",
      reminders: [],
    })).resolves.toBe(0);
    expect(web.LocalNotifications.checkPermissions).not.toHaveBeenCalled();

    const denied = await loadModule({ permission: "denied" });
    await expect(denied.mod.scheduleCardIncentiveReminders({
      incentiveId: "incentive:rise:card-1",
      reminders: [],
    })).resolves.toBe(0);
    expect(denied.LocalNotifications.schedule).not.toHaveBeenCalled();
    expect(denied.LocalNotifications.cancel).not.toHaveBeenCalled();
  });

  it("cancels every reserved reminder slot when tracking ends", async () => {
    const { mod, LocalNotifications } = await loadModule();
    await expect(mod.cancelCardIncentiveReminders("incentive:rise:card-1")).resolves.toBe(true);
    const notifications = LocalNotifications.cancel.mock.calls[0]?.[0].notifications;
    expect(notifications).toHaveLength(5);
    expect(notifications.map((entry: { id: number }) => entry.id)).toEqual([
      notifications[0].id,
      notifications[0].id + 1,
      notifications[0].id + 2,
      notifications[0].id + 3,
      notifications[0].id + 4,
    ]);
  });
});
