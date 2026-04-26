import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";

import { log } from "./logger.js";

const SIGNUP_BONUS_COMPLETE_BASE_ID = 4100; // IDs 4100-4299 reserved for rewards milestones

function supportsLocalNotifications() {
  return (
    Capacitor.isNativePlatform() &&
    Capacitor.getPlatform() !== "web" &&
    (typeof Capacitor.isPluginAvailable !== "function" || Capacitor.isPluginAvailable("LocalNotifications"))
  );
}

function stableNotificationOffset(value) {
  const source = String(value || "signup-bonus");
  let hash = 0;
  for (let i = 0; i < source.length; i += 1) {
    hash = (hash * 31 + source.charCodeAt(i)) % 200;
  }
  return hash;
}

export async function scheduleSignupBonusCompletionNotification({ id, cardName, rewardLabel } = {}) {
  if (!supportsLocalNotifications()) return false;
  try {
    const { display } = await LocalNotifications.checkPermissions();
    if (display !== "granted") return false;

    const notificationId = SIGNUP_BONUS_COMPLETE_BASE_ID + stableNotificationOffset(id || cardName);
    const cleanCardName = String(cardName || "your card").trim() || "your card";
    const cleanReward = String(rewardLabel || "the bonus").trim() || "the bonus";

    await LocalNotifications.cancel({ notifications: [{ id: notificationId }] });
    await LocalNotifications.schedule({
      notifications: [
        {
          id: notificationId,
          title: "Welcome Bonus Hit",
          body: `You reached the spend target on ${cleanCardName}. ${cleanReward} is now ready to confirm with the issuer.`,
          schedule: { at: new Date(Date.now() + 1000), allowWhileIdle: true },
          sound: "default",
          smallIcon: "ic_stat_icon_config_sample",
          iconColor: "#2ECC71",
          extra: { route: "portfolio" },
        },
      ],
    });
    return true;
  } catch (err) {
    void log.warn("notifications", "scheduleSignupBonusCompletionNotification failed", { error: err });
    return false;
  }
}
