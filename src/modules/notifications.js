import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { Preferences } from "@capacitor/preferences";
import { getNotificationConfig } from "./appConfig.js";
import { log } from "./logger.js";
import { getPrimaryIntent, INTENTS } from "./onboarding/intents.js";

const PAYDAY_REMINDER_ID = 1001;
const WEEKLY_AUDIT_NUDGE_ID = 1002;
const BILL_REMINDER_BASE_ID = 2000; // IDs 2000-2099 reserved for due-tomorrow bill reminders
const LARGE_BILL_REMINDER_BASE_ID = 2100; // IDs 2100-2199 reserved for one early large-bill heads-up
const GEOFENCE_SIM_NOTIFICATION_ID = 3001;
const PLAID_RECONNECT_NOTIFICATION_ID = 5001;
const PLAID_SYNC_READY_NOTIFICATION_ID = 5002;
const PLAID_RECONNECT_NOTIFICATION_KEY = "cc-plaid-reconnect-notification-v1";
const PLAID_RECONNECT_NOTIFICATION_COOLDOWN_MS = 12 * 60 * 60 * 1000;
const LARGE_BILL_REMINDER_TIERS = [
  { minAmount: 1000, daysBefore: 7 },
  { minAmount: 500, daysBefore: 5 },
  { minAmount: 250, daysBefore: 3 },
];

const DAY_MAP = {
  Sunday: 0,
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6,
};

function supportsLocalNotifications() {
  return (
    Capacitor.isNativePlatform() &&
    Capacitor.getPlatform() !== "web" &&
    (typeof Capacitor.isPluginAvailable !== "function" || Capacitor.isPluginAvailable("LocalNotifications"))
  );
}

/**
 * Request iOS notification permission.
 * Returns true if granted, false otherwise.
 */
export async function requestNotificationPermission() {
  if (!supportsLocalNotifications()) return false;
  try {
    const { display } = await LocalNotifications.requestPermissions();
    return display === "granted";
  } catch {
    return false;
  }
}

/**
 * Check current permission status without prompting.
 */
export async function getNotificationPermission() {
  if (!supportsLocalNotifications()) return "denied";
  try {
    const { display } = await LocalNotifications.checkPermissions();
    return display; // "granted" | "denied" | "prompt"
  } catch {
    return "denied";
  }
}

export async function scheduleNotificationRuleNotification({
  id,
  title,
  body,
  route,
  iconColor = "#2ECC71",
  fireAt = new Date(Date.now() + 5 * 60 * 1000),
  ruleId,
} = {}) {
  if (!supportsLocalNotifications()) return false;
  try {
    const { display } = await LocalNotifications.checkPermissions();
    if (display !== "granted") return false;
    const numericId = Number(id);
    if (!Number.isInteger(numericId) || numericId <= 0) return false;
    const at = fireAt instanceof Date ? fireAt : new Date(fireAt);
    if (!Number.isFinite(at.getTime()) || at.getTime() <= Date.now()) return false;
    await LocalNotifications.cancel({ notifications: [{ id: numericId }] });
    await LocalNotifications.schedule({
      notifications: [{
        id: numericId,
        title: String(title || "Catalyst Cash"),
        body: String(body || "Open Catalyst Cash to review your plan."),
        schedule: { at, allowWhileIdle: true },
        sound: "default",
        smallIcon: "ic_stat_icon_config_sample",
        iconColor,
        extra: { route, ruleId },
      }],
    });
    return true;
  } catch (error) {
    void log.warn("notifications", "scheduleNotificationRuleNotification failed", { error });
    return false;
  }
}

// Prevents notification spam when a user lingers near or re-enters a store.
// Per-store cooldown: 30 minutes before we re-alert for the same location.
// Global cooldown: 5 minutes between any geo-fence alert for different stores.
const GEO_PER_STORE_COOLDOWN_MS = 30 * 60 * 1000; // 30 min
const GEO_GLOBAL_COOLDOWN_MS = 5 * 60 * 1000;     // 5 min
const _geoPerStoreCooldowns = new Map();            // store name to last fired ts
let _geoLastFiredTs = 0;                            // timestamp of last any-store alert

/**
 * Returns true if the store has been notified recently (within cooldown windows).
 * Pass forceReset=true in QA/simulation context to bypass and reset cooldowns.
 */
function isGeoOnCooldown(store, forceReset = false) {
  if (forceReset) {
    _geoPerStoreCooldowns.delete(store);
    _geoLastFiredTs = 0;
    return false;
  }
  const now = Date.now();
  if (now - _geoLastFiredTs < GEO_GLOBAL_COOLDOWN_MS) return true;
  const lastStore = _geoPerStoreCooldowns.get(store) || 0;
  if (now - lastStore < GEO_PER_STORE_COOLDOWN_MS) return true;
  return false;
}

function recordGeoFired(store) {
  const now = Date.now();
  _geoLastFiredTs = now;
  _geoPerStoreCooldowns.set(store, now);
}

function getReconnectableConnections(connections = []) {
  return (Array.isArray(connections) ? connections : [])
    .map((connection) => ({
      id: String(connection?.id || connection?.itemId || "").trim(),
      institutionName: String(connection?.institutionName || connection?.name || "Linked bank").trim() || "Linked bank",
      needsReconnect: Boolean(connection?._needsReconnect || connection?.reconnectRequired || connection?.needsReconnect),
    }))
    .filter((connection) => connection.needsReconnect);
}

function buildReconnectFingerprint(connections = []) {
  return getReconnectableConnections(connections)
    .map((connection) => connection.id || connection.institutionName.toLowerCase())
    .filter(Boolean)
    .sort()
    .join("|");
}

function buildPlaidReconnectBody(connections = []) {
  const reconnectable = getReconnectableConnections(connections);
  const count = reconnectable.length;
  if (count === 1) {
    return "A linked bank needs a quick reconnect before live balances can refresh. Tap to repair it in Bank Connections.";
  }
  return `${count} linked banks need reconnecting before live balances can refresh. Tap to open Bank Connections.`;
}

function getLargeBillLeadDays(amount) {
  const normalizedAmount = Number(amount);
  if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) return 0;
  return LARGE_BILL_REMINDER_TIERS.find((tier) => normalizedAmount >= tier.minAmount)?.daysBefore || 0;
}

async function shouldThrottlePlaidReconnectNotification(fingerprint) {
  if (!fingerprint) return true;
  try {
    const { value } = await Preferences.get({ key: PLAID_RECONNECT_NOTIFICATION_KEY });
    const previous = value ? JSON.parse(value) : null;
    const previousTimestamp = Number(previous?.timestamp || 0);
    const previousFingerprint = String(previous?.fingerprint || "");
    if (
      previousFingerprint === fingerprint &&
      previousTimestamp > 0 &&
      Date.now() - previousTimestamp < PLAID_RECONNECT_NOTIFICATION_COOLDOWN_MS
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

async function recordPlaidReconnectNotification(fingerprint) {
  try {
    await Preferences.set({
      key: PLAID_RECONNECT_NOTIFICATION_KEY,
      value: JSON.stringify({ fingerprint, timestamp: Date.now() }),
    });
  } catch {
    // Best-effort cooldown only.
  }
}

export async function triggerStoreArrivalNotification(store, body, { forceReset = false } = {}) {
  // Anti-spam: skip if within cooldown windows (QA preview bypasses this)
  if (isGeoOnCooldown(store, forceReset)) {
    void log.info("notifications", "Geo-fence notification suppressed by cooldown", { store });
    return false;
  }

  if (!supportsLocalNotifications()) return false;
  try {
    let { display } = await LocalNotifications.checkPermissions();
    if (display === "prompt") {
      const permissionResult = await LocalNotifications.requestPermissions();
      display = permissionResult.display;
    }
    if (display !== "granted") return false;

    await LocalNotifications.cancel({ notifications: [{ id: GEOFENCE_SIM_NOTIFICATION_ID }] });
    await LocalNotifications.schedule({
      notifications: [
        {
          id: GEOFENCE_SIM_NOTIFICATION_ID,
          title: "Nearby Card Match",
          body,
          schedule: { at: new Date(Date.now() + 750), allowWhileIdle: true },
          sound: "default",
          smallIcon: "ic_stat_icon_config_sample",
          iconColor: "#7C6FFF",
          extra: { route: "portfolio", destination: "best-card" },
        },
      ],
    });
    recordGeoFired(store);
    return true;
  } catch (err) {
    void log.warn("notifications", "triggerStoreArrivalNotification failed", { error: err });
    return false;
  }
}

export async function schedulePlaidReconnectNotification(connections = [], { force = false } = {}) {
  const reconnectable = getReconnectableConnections(connections);
  if (!supportsLocalNotifications() || reconnectable.length === 0) return false;

  const fingerprint = buildReconnectFingerprint(reconnectable);
  if (!force && (await shouldThrottlePlaidReconnectNotification(fingerprint))) return false;

  try {
    const { display } = await LocalNotifications.checkPermissions();
    if (display !== "granted") return false;

    await LocalNotifications.cancel({ notifications: [{ id: PLAID_RECONNECT_NOTIFICATION_ID }] });
    await LocalNotifications.schedule({
      notifications: [
        {
          id: PLAID_RECONNECT_NOTIFICATION_ID,
          title: reconnectable.length === 1 ? "Bank Reconnect Needed" : "Bank Connections Need Attention",
          body: buildPlaidReconnectBody(reconnectable),
          schedule: { at: new Date(Date.now() + 2500), allowWhileIdle: true },
          sound: "default",
          smallIcon: "ic_stat_icon_config_sample",
          iconColor: "#FF7A86",
          extra: { route: "settings", destination: "plaid-settings" },
        },
      ],
    });
    await recordPlaidReconnectNotification(fingerprint);
    return true;
  } catch (err) {
    void log.warn("notifications", "schedulePlaidReconnectNotification failed", { error: err });
    return false;
  }
}

export async function schedulePlaidSyncReadyNotification(fireAt, { institutionCount = 0 } = {}) {
  if (!supportsLocalNotifications()) return false;
  const notificationConfig = getNotificationConfig("plaidSyncReady");
  if (!notificationConfig?.enabled) return false;

  const scheduledAt = fireAt instanceof Date ? fireAt : new Date(fireAt);
  const scheduledTimestamp = scheduledAt.getTime();
  const minDelayMs = Math.max(1, Number(notificationConfig.minDelayMinutes) || 5) * 60 * 1000;
  if (!Number.isFinite(scheduledTimestamp) || scheduledTimestamp - Date.now() < minDelayMs) {
    return false;
  }

  try {
    const { display } = await LocalNotifications.checkPermissions();
    if (display !== "granted") return false;

    const count = Math.max(0, Number(institutionCount) || 0);
    const bodyTemplate = count > 1 ? notificationConfig.bodyPlural : notificationConfig.bodySingular;
    const notificationId = Number(notificationConfig.id) || PLAID_SYNC_READY_NOTIFICATION_ID;
    const cancelIds = [{ id: PLAID_SYNC_READY_NOTIFICATION_ID }];
    if (notificationId !== PLAID_SYNC_READY_NOTIFICATION_ID) cancelIds.push({ id: notificationId });

    await LocalNotifications.cancel({ notifications: cancelIds });
    await LocalNotifications.schedule({
      notifications: [
        {
          id: notificationId,
          title: notificationConfig.title,
          body: String(bodyTemplate || "").replaceAll("{count}", String(count)),
          schedule: { at: scheduledAt, allowWhileIdle: true },
          sound: "default",
          smallIcon: "ic_stat_icon_config_sample",
          iconColor: notificationConfig.iconColor,
          extra: { route: notificationConfig.route, destination: "portfolio-vault" },
        },
      ],
    });
    return true;
  } catch (err) {
    void log.warn("notifications", "schedulePlaidSyncReadyNotification failed", { error: err });
    return false;
  }
}

/**
 * Compute the Date object for the next payday reminder.
 *
 * Fires before paycheckTime on payday so users can refresh their snapshot.
 * Defaults to 09:00 on payday if paycheckTime is missing.
 * Always targets strictly the NEXT occurrence (never today if it already passed).
 */
export function computeNextReminderDate(payday, paycheckTime) {
  const targetDay = DAY_MAP[payday];
  if (targetDay === undefined) return null;

  const parsedTime = parseClockTime(paycheckTime);

  let notifyDay = targetDay;
  let notifyHour, notifyMin;

  if (parsedTime) {
    // Fire 12 hours before the paycheck arrives, with day rollover
    const { hour: h, minute: m } = parsedTime;
    let totalNotifyMin = h * 60 + m - 12 * 60;
    if (totalNotifyMin < 0) {
      totalNotifyMin += 24 * 60;
      notifyDay = (targetDay - 1 + 7) % 7;
    }
    notifyHour = Math.floor(totalNotifyMin / 60);
    notifyMin = totalNotifyMin % 60;
  } else {
    // No time known, fire at 09:00 on payday
    notifyHour = 9;
    notifyMin = 0;
  }

  const now = new Date();
  const diff = (notifyDay - now.getDay() + 7) % 7;

  const candidate = new Date(
    now.getFullYear(), now.getMonth(), now.getDate() + diff,
    notifyHour, notifyMin, 0, 0
  );

  // If that moment is already in the past (or within 5 min), push to next week
  if (candidate.getTime() - now.getTime() < 5 * 60 * 1000) {
    candidate.setDate(candidate.getDate() + 7);
  }

  return candidate;
}

function parseClockTime(value) {
  const match = String(value || "").match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

function formatPaycheckTimeLabel(paycheckTime) {
  const parsedTime = parseClockTime(paycheckTime);
  if (!parsedTime) return "";
  const { hour, minute } = parsedTime;
  const suffix = hour >= 12 ? "PM" : "AM";
  const displayHour = hour % 12 || 12;
  return `${displayHour}:${String(minute).padStart(2, "0")} ${suffix}`;
}

function buildPaydayReminderBody(payday, paycheckTime) {
  const dayName = payday || "payday";
  const timeLabel = formatPaycheckTimeLabel(paycheckTime);
  if (timeLabel) {
    return `Your ${dayName} paycheck is expected today. Open Catalyst Cash to refresh your Money Snapshot before ${timeLabel}.`;
  }
  return `Your ${dayName} paycheck is expected today. Open Catalyst Cash to refresh your Money Snapshot.`;
}

export function buildPaydayReminderCopy(payday, paycheckTime, primaryIntent = null) {
  const goalCopy = primaryIntent && primaryIntent !== "explore"
    ? INTENTS[primaryIntent]?.notificationCopy?.payday
    : null;
  return goalCopy || {
    title: "Payday Check-In",
    body: buildPaydayReminderBody(payday, paycheckTime),
  };
}

async function getStoredFinancialConfig() {
  try {
    const { value } = await Preferences.get({ key: "financial-config" });
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

/**
 * Cancel any existing payday reminder and schedule a new one.
 * Call this on app start and whenever payday/paycheckTime/toggle changes.
 */
export async function schedulePaydayReminder(payday, paycheckTime) {
  if (!supportsLocalNotifications()) return false;
  try {
    // Guard: verify notification permission before scheduling
    const { display } = await LocalNotifications.checkPermissions();
    if (display !== "granted") {
      void log.info("notifications", "schedulePaydayReminder skipped: permission not granted", { display });
      return false;
    }

    await LocalNotifications.cancel({ notifications: [{ id: PAYDAY_REMINDER_ID }] });

    const fireAt = computeNextReminderDate(payday, paycheckTime);
    if (!fireAt) return false;

    const financialConfig = await getStoredFinancialConfig();
    const copy = buildPaydayReminderCopy(payday, paycheckTime, getPrimaryIntent(financialConfig?.onboardingProfile));
    await LocalNotifications.schedule({
      notifications: [
        {
          id: PAYDAY_REMINDER_ID,
          title: copy.title,
          body: copy.body,
          schedule: { at: fireAt, allowWhileIdle: true },
          sound: "default",
          smallIcon: "ic_stat_icon_config_sample",
          iconColor: "#7C6FFF",
          extra: { route: "audit", destination: "audit" },
        },
      ],
    });

    return true;
  } catch (err) {
    void log.warn("notifications", "schedulePaydayReminder failed", { error: err });
    return false;
  }
}

/**
 * Cancel the payday reminder entirely.
 */
export async function cancelPaydayReminder() {
  if (!supportsLocalNotifications()) return false;
  try {
    await LocalNotifications.cancel({ notifications: [{ id: PAYDAY_REMINDER_ID }] });
  } catch {
    // silently ignore
  }
  return true;
}

// BUDGET OVERRUN ALERT: fires immediately after snapshot completes
// when one or more budget lines exceeded their per-cycle target.
const BUDGET_OVERRUN_ID = 4001;

/**
 * Fire a budget overrun notification after a real audit.
 * @param {Array<{name: string, icon: string, amount: number, actual: number}>} overruns
 */
export async function scheduleOverrunNotification(overruns) {
  if (!supportsLocalNotifications() || !overruns?.length) return false;
  try {
    const { display } = await LocalNotifications.checkPermissions();
    if (display !== "granted") return false;

    await LocalNotifications.cancel({ notifications: [{ id: BUDGET_OVERRUN_ID }] });

    const overCount = overruns.filter((line) => {
      const target = Number(line?.amount);
      const actual = Number(line?.actual);
      return Number.isFinite(target) && Number.isFinite(actual) && actual > target;
    }).length;
    if (overCount === 0) return false;
    const title = overCount === 1
      ? "One category needs a quick check"
      : `${overCount} categories need a quick check`;
    const body = overCount === 1
      ? "One category is ahead of plan this cycle. Review Budget now to make the rest of the month more comfortable."
      : "A few categories are ahead of plan this cycle. Review Budget now and rebalance what still matters.";

    await LocalNotifications.schedule({
      notifications: [{
        id: BUDGET_OVERRUN_ID,
        title,
        body,
        schedule: { at: new Date(Date.now() + 2000) }, // fire ~2s after audit saves
        sound: undefined,
        smallIcon: "ic_stat_notify",
        iconColor: "#FF6B6B",
        extra: { route: "budget", destination: "budget" },
      }],
    });
    return true;
  } catch (e) {
    void log.warn("notifications", "scheduleOverrunNotification failed", { error: e });
    return false;
  }
}

// POST-SNAPSHOT CELEBRATION: fires 3 hours after a snapshot
const POST_AUDIT_CELEBRATION_ID = 1004;

/**
 * Schedule a celebratory notification 3 hours after completing a snapshot.
 * Reinforces the habit with positive feedback.
 */
export async function schedulePostAuditCelebration(score, streak) {
  if (!supportsLocalNotifications()) return false;
  try {
    await LocalNotifications.cancel({ notifications: [{ id: POST_AUDIT_CELEBRATION_ID }] });

    const { display } = await LocalNotifications.checkPermissions();
    if (display !== "granted") return false;

    const fireAt = new Date(Date.now() + 3 * 60 * 60 * 1000); // 3 hours from now

    const normalizedScore = Number(score);
    let body = Number.isFinite(normalizedScore) && normalizedScore >= 75
      ? "Strong check-in. Your updated plan and next move are ready on Home."
      : "Nice work checking in. Your updated plan and next move are ready on Home.";
    const normalizedStreak = Math.max(0, Math.floor(Number(streak) || 0));
    if (normalizedStreak > 1) body += ` Your ${normalizedStreak}-week rhythm is still going.`;

    await LocalNotifications.schedule({
      notifications: [
        {
          id: POST_AUDIT_CELEBRATION_ID,
          title: "Your money plan is up to date",
          body,
          schedule: { at: fireAt, allowWhileIdle: true },
          sound: "default",
          smallIcon: "ic_stat_icon_config_sample",
          iconColor: "#2ECC71",
          extra: { route: "dashboard", destination: "dashboard" },
        },
      ],
    });
    return true;
  } catch (err) {
    void log.warn("notifications", "schedulePostAuditCelebration failed", { error: err });
    return false;
  }
}

// MID-WEEK CHECK-IN: fires Wednesday at noon
const MID_WEEK_CHECK_IN_ID = 1005;

export async function scheduleMidWeekCheckIn(_weeklyAllowance) {
  if (!supportsLocalNotifications()) return false;
  try {
    await LocalNotifications.cancel({ notifications: [{ id: MID_WEEK_CHECK_IN_ID }] });

    const { display } = await LocalNotifications.checkPermissions();
    if (display !== "granted") return false;

    const now = new Date();
    let daysUntilWed = (3 - now.getDay() + 7) % 7;
    if (daysUntilWed === 0 && now.getHours() >= 12) daysUntilWed = 7;

    const fireAt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysUntilWed, 12, 0, 0, 0);

    const body = "A quick look now can keep the rest of the week comfortable. Open Budget to check spending and adjust early.";

    await LocalNotifications.schedule({
      notifications: [
        {
          id: MID_WEEK_CHECK_IN_ID,
          title: "A two-minute midweek check",
          body,
          schedule: { at: fireAt, every: "week", allowWhileIdle: true },
          sound: "default",
          smallIcon: "ic_stat_icon_config_sample",
          iconColor: "#7B5EA7",
          extra: { route: "budget", destination: "budget" },
        },
      ],
    });
    return true;
  } catch (err) {
    void log.warn("notifications", "scheduleMidWeekCheckIn failed", { error: err });
    return false;
  }
}

// MONTH-END SUMMARY: fires 28th of each month at 10am
const MONTH_END_SUMMARY_ID = 1006;

export async function scheduleMonthEndSummary() {
  if (!supportsLocalNotifications()) return false;
  try {
    await LocalNotifications.cancel({ notifications: [{ id: MONTH_END_SUMMARY_ID }] });

    const { display } = await LocalNotifications.checkPermissions();
    if (display !== "granted") return false;

    const now = new Date();
    let fireAt = new Date(now.getFullYear(), now.getMonth(), 28, 10, 0, 0, 0);
    if (fireAt.getTime() <= now.getTime()) {
      // Next month's 28th
      fireAt = new Date(now.getFullYear(), now.getMonth() + 1, 28, 10, 0, 0, 0);
    }

    await LocalNotifications.schedule({
      notifications: [
        {
          id: MONTH_END_SUMMARY_ID,
          title: "Close the month with a clear plan",
          body: "Refresh your Money Snapshot before month-end so next month's first move starts with current numbers.",
          schedule: { at: fireAt, every: "month", allowWhileIdle: true },
          sound: "default",
          smallIcon: "ic_stat_icon_config_sample",
          iconColor: "#E0A84D",
          extra: { route: "audit", destination: "audit" },
        },
      ],
    });
    return true;
  } catch (err) {
    void log.warn("notifications", "scheduleMonthEndSummary failed", { error: err });
    return false;
  }
}

// WEEKLY SNAPSHOT NUDGE: fires every Sunday at 10am, repeating
export async function scheduleWeeklyAuditNudge() {
  if (!supportsLocalNotifications()) return false;
  try {
    await LocalNotifications.cancel({ notifications: [{ id: WEEKLY_AUDIT_NUDGE_ID }] });

    // Find next Sunday at 10:00
    const now = new Date();
    let daysUntilSunday = (7 - now.getDay()) % 7;
    if (daysUntilSunday === 0) {
      // If it's Sunday, check if 10am has passed
      if (now.getHours() >= 10) daysUntilSunday = 7;
    }

    const fireAt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysUntilSunday, 10, 0, 0, 0);

    await LocalNotifications.schedule({
      notifications: [
        {
          id: WEEKLY_AUDIT_NUDGE_ID,
          title: "Your weekly money reset is ready",
          body: "Two minutes now keeps balances, bills, and your next move current for the week ahead.",
          schedule: { at: fireAt, every: "week", allowWhileIdle: true },
          sound: "default",
          smallIcon: "ic_stat_icon_config_sample",
          iconColor: "#2ECC71",
          extra: { route: "audit", destination: "audit" },
        },
      ],
    });

    return true;
  } catch (err) {
    void log.warn("notifications", "scheduleWeeklyAuditNudge failed", { error: err });
    return false;
  }
}

/**
 * Cancel the weekly audit nudge.
 */
export async function cancelWeeklyAuditNudge() {
  if (!supportsLocalNotifications()) return false;
  try {
    await LocalNotifications.cancel({ notifications: [{ id: WEEKLY_AUDIT_NUDGE_ID }] });
  } catch {
    /* ignore */
  }
  return true;
}

// STREAK AT RISK NUDGE: fires Saturday 6pm if no snapshot this week
const STREAK_AT_RISK_ID = 1003;

/**
 * Schedule a streak-at-risk reminder for Saturday at 6pm.
 * Only schedules if `hasAuditThisWeek` is false.
 * Call this on app start and after each audit (to cancel if audit done).
 */
export async function scheduleStreakAtRiskNudge(hasAuditThisWeek) {
  if (!supportsLocalNotifications()) return false;
  try {
    // Always cancel first
    await LocalNotifications.cancel({ notifications: [{ id: STREAK_AT_RISK_ID }] });

    // If user already ran a snapshot this week, skip the reminder.
    if (hasAuditThisWeek) return false;

    const { display } = await LocalNotifications.checkPermissions();
    if (display !== "granted") return false;

    // Find next Saturday at 18:00
    const now = new Date();
    let daysUntilSat = (6 - now.getDay() + 7) % 7;
    if (daysUntilSat === 0 && now.getHours() >= 18) daysUntilSat = 7;

    const fireAt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysUntilSat, 18, 0, 0, 0);

    // Don't schedule if it's already past Saturday 6pm this week
    if (fireAt.getTime() <= now.getTime()) return false;

    await LocalNotifications.schedule({
      notifications: [
        {
          id: STREAK_AT_RISK_ID,
          title: "Keep your weekly rhythm",
          body: "One quick Money Snapshot before the weekend ends keeps your plan current and your progress visible.",
          schedule: { at: fireAt, allowWhileIdle: true },
          sound: "default",
          smallIcon: "ic_stat_icon_config_sample",
          iconColor: "#E85C6A",
          extra: { route: "audit", destination: "audit" },
        },
      ],
    });

    return true;
  } catch (err) {
    void log.warn("notifications", "scheduleStreakAtRiskNudge failed", { error: err });
    return false;
  }
}

/**
 * Cancel the streak at risk nudge (call after user runs an audit).
 */
export async function cancelStreakAtRiskNudge() {
  if (!supportsLocalNotifications()) return false;
  try {
    await LocalNotifications.cancel({ notifications: [{ id: STREAK_AT_RISK_ID }] });
  } catch {
    /* ignore */
  }
  return true;
}

// BILL DUE REMINDERS: schedule from renewals data
// Fires at 9am the day before due date
export async function scheduleBillReminders(renewals = []) {
  if (!supportsLocalNotifications()) return 0;
  try {
    // Cancel all existing bill reminders (IDs 2000-2199)
    const cancelIds = [];
    for (let i = 0; i < 100; i++) {
      cancelIds.push({ id: BILL_REMINDER_BASE_ID + i });
      cancelIds.push({ id: LARGE_BILL_REMINDER_BASE_ID + i });
    }
    await LocalNotifications.cancel({ notifications: cancelIds });

    const now = new Date();
    const notifications = [];

    renewals.forEach((renewal, idx) => {
      if (idx >= 100) return; // max 100 bill reminders
      if (!renewal.nextDue) return;

      const dueDate = new Date(renewal.nextDue + "T12:00:00");
      if (isNaN(dueDate.getTime())) return;

      const rawAmount = Number(renewal.amount);

      const largeBillLeadDays = getLargeBillLeadDays(rawAmount);
      if (largeBillLeadDays > 1) {
        const earlyFireAt = new Date(dueDate);
        earlyFireAt.setDate(earlyFireAt.getDate() - largeBillLeadDays);
        earlyFireAt.setHours(9, 0, 0, 0);

        if (earlyFireAt.getTime() > now.getTime()) {
          notifications.push({
            id: LARGE_BILL_REMINDER_BASE_ID + idx,
            title: "A larger bill is coming up",
            body: `A larger tracked bill is due in ${largeBillLeadDays} days. Open Bills to protect the cash you need for the week.`,
            schedule: { at: earlyFireAt, allowWhileIdle: true },
            sound: "default",
            smallIcon: "ic_stat_icon_config_sample",
            iconColor: "#E0A84D",
            extra: { route: "cashflow", destination: "bills" },
          });
        }
      }

      // Notify at 9am the day before
      const fireAt = new Date(dueDate);
      fireAt.setDate(fireAt.getDate() - 1);
      fireAt.setHours(9, 0, 0, 0);

      // Only schedule if the notification is in the future
      if (fireAt.getTime() <= now.getTime()) return;

      notifications.push({
        id: BILL_REMINDER_BASE_ID + idx,
        title: "A tracked bill is due tomorrow",
        body: "Open Bills to check the due item and your cash timing before it posts.",
        schedule: { at: fireAt, allowWhileIdle: true },
        sound: "default",
        smallIcon: "ic_stat_icon_config_sample",
        iconColor: "#E0A84D",
        extra: { route: "cashflow", destination: "bills" },
      });
    });

    if (notifications.length > 0) {
      await LocalNotifications.schedule({ notifications });
    }

    return notifications.length;
  } catch (err) {
    void log.warn("notifications", "scheduleBillReminders failed", { error: err });
    return 0;
  }
}

// NOTIFICATION DEEP-LINK LISTENER
let _listenerRegistered = false;

/**
 * Register a listener for notification taps that navigates to the
 * correct app tab. Call once on app boot. Dispatches a custom event
 * `app-notification-route` with `detail = { route: string }` that
 * the app shell should handle.
 */
export async function registerNotificationDeepLinks() {
  if (!supportsLocalNotifications() || _listenerRegistered) return;
  _listenerRegistered = true;
  try {
    await LocalNotifications.addListener(
      "localNotificationActionPerformed",
      async (action) => {
        const notificationId = action?.notification?.id;
        const route = action?.notification?.extra?.route;
        const ruleId = action?.notification?.extra?.ruleId;
        const destination = action?.notification?.extra?.destination;
        if (ruleId && typeof ruleId === "string") {
          try {
            const { trackNotificationTapped } = await import("./funnelAnalytics.js");
            void trackNotificationTapped(ruleId);
          } catch {
            // telemetry must never affect the tap flow
          }
        }
        if (
          (route && typeof route === "string") ||
          (destination && typeof destination === "string") ||
          (ruleId && typeof ruleId === "string")
        ) {
          log.info("notifications", "Deep-link tap", { route, destination, ruleId, id: notificationId });
          window.dispatchEvent(
            new CustomEvent("app-notification-route", { detail: { route, destination, ruleId } })
          );
        }

        // Re-schedule payday reminder for the next week after it fires
        if (notificationId === PAYDAY_REMINDER_ID) {
          try {
            const { db: utilsDb } = await import("./utils.js");
            const config = await utilsDb.get("financial-config");
            const payday = config?.payday;
            const paycheckTime = config?.paycheckTime;
            if (payday) {
              await schedulePaydayReminder(payday, paycheckTime || undefined);
              void log.info("notifications", "Payday reminder re-scheduled for next week", { payday });
            }
          } catch (rescheduleErr) {
            void log.warn("notifications", "Payday re-schedule failed", { error: rescheduleErr });
          }
        }
      }
    );
  } catch (err) {
    void log.warn("notifications", "registerNotificationDeepLinks failed", { error: err });
  }
}
