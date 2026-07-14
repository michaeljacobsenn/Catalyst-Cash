import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";

import type { CardIncentiveReminder } from "./cardIncentiveTaskChain.js";
import { log } from "./logger.js";

const CARD_INCENTIVE_REMINDER_BASE_ID = 4400;
const CARD_INCENTIVE_REMINDER_SLOTS = 5;
const REMINDER_KEYS: CardIncentiveReminder["key"][] = [
  "deadline_14d",
  "deadline_7d",
  "deadline_1d",
  "hold_complete",
  "posting_latest",
];

function supportsLocalNotifications() {
  return (
    Capacitor.isNativePlatform() &&
    Capacitor.getPlatform() !== "web" &&
    (typeof Capacitor.isPluginAvailable !== "function" ||
      Capacitor.isPluginAvailable("LocalNotifications"))
  );
}

function stableReminderBase(value: string) {
  let hash = 0;
  for (const character of String(value || "card-incentive")) {
    hash = (hash * 31 + character.charCodeAt(0)) % 500;
  }
  return CARD_INCENTIVE_REMINDER_BASE_ID + hash * CARD_INCENTIVE_REMINDER_SLOTS;
}

function reminderIds(incentiveId: string) {
  const base = stableReminderBase(incentiveId);
  return REMINDER_KEYS.map((_, index) => ({ id: base + index }));
}

export async function cancelCardIncentiveReminders(incentiveId: string) {
  if (!supportsLocalNotifications()) return false;
  try {
    await LocalNotifications.cancel({ notifications: reminderIds(incentiveId) });
    return true;
  } catch (error) {
    void log.warn("notifications", "cancelCardIncentiveReminders failed", { error });
    return false;
  }
}

export async function scheduleCardIncentiveReminders({
  incentiveId,
  reminders,
}: {
  incentiveId: string;
  reminders: CardIncentiveReminder[];
}) {
  if (!supportsLocalNotifications()) return 0;
  try {
    const { display } = await LocalNotifications.checkPermissions();
    if (display !== "granted") return 0;

    const ids = reminderIds(incentiveId);
    await LocalNotifications.cancel({ notifications: ids });
    const base = stableReminderBase(incentiveId);
    const notifications = reminders.flatMap((reminder) => {
      const offset = REMINDER_KEYS.indexOf(reminder.key);
      const at = new Date(reminder.at);
      if (offset < 0 || !Number.isFinite(at.getTime()) || at.getTime() <= Date.now()) return [];
      return [{
        id: base + offset,
        title: reminder.title,
        body: reminder.body,
        schedule: { at, allowWhileIdle: true },
        sound: "default",
        smallIcon: "ic_stat_icon_config_sample",
        iconColor: "#6C5CE7",
        extra: { route: "portfolio", section: "rewards", incentiveId },
      }];
    });

    if (notifications.length > 0) {
      await LocalNotifications.schedule({ notifications });
    }
    return notifications.length;
  } catch (error) {
    void log.warn("notifications", "scheduleCardIncentiveReminders failed", { error });
    return 0;
  }
}
