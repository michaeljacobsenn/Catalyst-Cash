/**
 * winbackNotifications.js — day-3/day-7 win-back local notifications.
 *
 * Implements docs/ai/proposals/2026-07-02-winback-local-notification.md as
 * approved 2026-07-02 with three amendments:
 *  1. No reschedule-after-return: any app open cancels ALL pending win-back
 *     notifications permanently. The lifetime cap of 2 applies to the single
 *     schedule attempt at onboarding completion; it is never re-armed.
 *  2. The winbackNotifications flag ships { enabled: false } in the bundled
 *     configs; activation is a remote-config publish only Michael executes.
 *  3. The schedule attempt records a privacy-safe permission-coverage boolean
 *     through the once-ever funnel milestone `winback_scheduled`.
 *
 * Never prompts for notification permission. Restore/repair paths that mark
 * onboarding complete for returning users do not schedule win-back.
 */

import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";

import { getFlag } from "./appConfig.js";
import { trackFunnel } from "./funnelAnalytics.js";
import { log } from "./logger.js";
import { getPrimaryIntent, INTENTS } from "./onboarding/intents.js";
import { db } from "./utils.js";

// IDs 4300-4309 reserved for win-back (rewards milestones own 4100-4299).
export const WINBACK_NOTIFICATION_IDS = { day3: 4300, day7: 4301, trialExpiry: 4302 };
const WINBACK_SCHEDULED_KEY = "winback-scheduled";
const TRIAL_EXPIRY_WINBACK_SCHEDULED_KEY = "trial-expiry-winback-scheduled";
const WINBACK_REMINDERS_ENABLED_KEY = "winback-reminders-enabled";
const DAY_MS = 24 * 60 * 60 * 1000;

function supportsLocalNotifications() {
  return (
    Capacitor.isNativePlatform() &&
    Capacitor.getPlatform() !== "web" &&
    (typeof Capacitor.isPluginAvailable !== "function" || Capacitor.isPluginAvailable("LocalNotifications"))
  );
}

function atLocalEvening(baseMs, daysAhead) {
  const date = new Date(baseMs + daysAhead * DAY_MS);
  date.setHours(18, 30, 0, 0);
  return date;
}

/**
 * Copy is computed from data already on device at schedule time. No dollar
 * amounts, no fabricated claims; counts only when the audit produced them.
 */
export function buildWinbackCopy(flaggedRecurringCount = 0, primaryIntent = null) {
  const goalCopy = primaryIntent && primaryIntent !== "explore"
    ? INTENTS[primaryIntent]?.notificationCopy?.winback
    : null;
  if (goalCopy) {
    return {
      day3: { ...goalCopy },
      day7: { ...goalCopy },
    };
  }
  const count = Math.max(0, Math.floor(Number(flaggedRecurringCount) || 0));
  if (count >= 1) {
    return {
      day3: {
        title: "Flagged recurring charges",
        body: `Your audit flagged ${count} recurring charges worth a second look. They're still waiting in Catalyst.`,
      },
      day7: {
        title: "Still worth a look",
        body: `Still ${count} flagged recurring charges in your audit. Two minutes to review them.`,
      },
    };
  }
  return {
    day3: {
      title: "Your setup is saved",
      body: "Run your first audit when you are ready to turn setup details into a verified next move.",
    },
    day7: {
      title: "Continue from your saved setup",
      body: "Your setup is still here. A first audit can verify the next detail worth acting on.",
    },
  };
}

export async function getWinbackRemindersEnabled() {
  try {
    const enabled = await db.get(WINBACK_REMINDERS_ENABLED_KEY);
    return enabled !== false;
  } catch {
    return true;
  }
}

export async function setWinbackRemindersEnabled(enabled) {
  const nextEnabled = enabled !== false;
  await db.set(WINBACK_REMINDERS_ENABLED_KEY, nextEnabled);
  if (!nextEnabled) await cancelPendingWinbackNotifications();
  return nextEnabled;
}

/**
 * Amendment 1: called on every app open (and whenever the flag or the
 * Reminders toggle turns off). A user who returns is not lapsed.
 */
export async function cancelPendingWinbackNotifications() {
  if (!supportsLocalNotifications()) return false;
  try {
    await LocalNotifications.cancel({
      notifications: [
        { id: WINBACK_NOTIFICATION_IDS.day3 },
        { id: WINBACK_NOTIFICATION_IDS.day7 },
        { id: WINBACK_NOTIFICATION_IDS.trialExpiry },
      ],
    });
    return true;
  } catch (err) {
    void log.warn("notifications", "cancelPendingWinbackNotifications failed", { error: err });
    return false;
  }
}

/**
 * One capped post-expiry touch. It shares the global kill switch, Reminders
 * opt-out, permission policy, cancel-on-open behavior, and reserved ID range.
 */
export async function scheduleTrialExpiryWinback({ expiredAt = new Date().toISOString() } = {}) {
  if (!getFlag("winbackNotifications")) return false;
  if (!supportsLocalNotifications()) return false;
  try {
    if (!(await getWinbackRemindersEnabled())) return false;
    const prior = await db.get(TRIAL_EXPIRY_WINBACK_SCHEDULED_KEY);
    if (prior?.recordedAt) return false;

    const { display } = await LocalNotifications.checkPermissions();
    const permissionGranted = display === "granted";
    await db.set(TRIAL_EXPIRY_WINBACK_SCHEDULED_KEY, { recordedAt: Date.now(), permissionGranted });
    void trackFunnel("winback_scheduled", { permissionGranted, source: "trial_expiry" });
    if (!permissionGranted) return false;

    const expiredTime = new Date(expiredAt).getTime();
    const baseTime = Number.isFinite(expiredTime) ? Math.max(Date.now(), expiredTime) : Date.now();
    await LocalNotifications.schedule({
      notifications: [{
        id: WINBACK_NOTIFICATION_IDS.trialExpiry,
        title: "Your free plan is still here",
        body: "Your 7-day Pro trial ended without a charge. Review your trial summary whenever you're ready.",
        schedule: { at: atLocalEvening(baseTime, 2), allowWhileIdle: true },
        sound: "default",
        smallIcon: "ic_stat_icon_config_sample",
        iconColor: "#7B69D8",
        extra: { route: "dashboard", ruleId: "trial_expiry_winback" },
      }],
    });
    return true;
  } catch (err) {
    void log.warn("notifications", "scheduleTrialExpiryWinback failed", { error: err });
    return false;
  }
}

/**
 * One lifetime schedule attempt, made from the onboarding-complete path.
 * Never prompts: schedules only if notification permission is already
 * granted, and records permission coverage either way (amendment 3).
 */
export async function scheduleWinbackNotifications({ flaggedRecurringCount = 0 } = {}) {
  if (!getFlag("winbackNotifications")) return false;
  if (!supportsLocalNotifications()) return false;
  try {
    if (!(await getWinbackRemindersEnabled())) return false;
    const lifetimeRecord = await db.get(WINBACK_SCHEDULED_KEY);
    if (lifetimeRecord?.recordedAt) return false;

    const { display } = await LocalNotifications.checkPermissions();
    const permissionGranted = display === "granted";
    await db.set(WINBACK_SCHEDULED_KEY, { recordedAt: Date.now(), permissionGranted });
    void trackFunnel("winback_scheduled", { permissionGranted });
    if (!permissionGranted) return false;

    const now = Date.now();
    const financialConfig = await db.get("financial-config").catch(() => null);
    const copy = buildWinbackCopy(flaggedRecurringCount, getPrimaryIntent(financialConfig?.onboardingProfile));
    await LocalNotifications.schedule({
      notifications: [
        {
          id: WINBACK_NOTIFICATION_IDS.day3,
          title: copy.day3.title,
          body: copy.day3.body,
          schedule: { at: atLocalEvening(now, 3), allowWhileIdle: true },
          sound: "default",
          smallIcon: "ic_stat_icon_config_sample",
          iconColor: "#2ECC71",
          extra: { route: "dashboard", ruleId: "winback_d3" },
        },
        {
          id: WINBACK_NOTIFICATION_IDS.day7,
          title: copy.day7.title,
          body: copy.day7.body,
          schedule: { at: atLocalEvening(now, 7), allowWhileIdle: true },
          sound: "default",
          smallIcon: "ic_stat_icon_config_sample",
          iconColor: "#2ECC71",
          extra: { route: "dashboard", ruleId: "winback_d7" },
        },
      ],
    });
    return true;
  } catch (err) {
    void log.warn("notifications", "scheduleWinbackNotifications failed", { error: err });
    return false;
  }
}

/**
 * App-open hook: enforce amendment 1 and the kill-switch. Cancelling is
 * unconditional — pending win-back notifications never survive an open.
 */
export async function handleWinbackAppOpen() {
  return cancelPendingWinbackNotifications();
}
