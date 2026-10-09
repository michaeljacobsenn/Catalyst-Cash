import { localIsoDate } from "./dateHelpers.js";

export interface TaskProgressEntry {
  taskId: string;
  completedAt: string;
}

export interface TaskChainTask {
  id: string;
  dueOffsetDays?: number | null;
  dueOffsetMonths?: number | null;
  dependsOn?: string | null;
  waitAfterDependencyDays?: number | null;
}

export interface TaskChainQualification {
  completionWindow?: {
    days?: number | null;
    months?: number | null;
  };
  tasks: TaskChainTask[];
  postingWindowDays: {
    minimum: number;
    maximum: number;
  };
}

export interface TaskChainTimeline {
  enrollmentTaskId: string;
  holdTaskId: string | null;
  enrollmentDeadlineAt: string;
  enrolledAt: string | null;
  holdEndsAt: string | null;
  holdConfirmedAt: string | null;
  postingEarliestAt: string | null;
  postingLatestAt: string | null;
}

export interface CardIncentiveReminder {
  key: "deadline_14d" | "deadline_7d" | "deadline_1d" | "hold_complete" | "posting_latest";
  at: string;
  title: string;
  body: string;
}

function parseDateKey(value: unknown): Date | null {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T12:00:00.000Z`);
  return Number.isFinite(date.getTime()) ? date : null;
}

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

export function addCalendarDays(value: string, days: number): string | null {
  const date = parseDateKey(value);
  if (!date || !Number.isInteger(days)) return null;
  date.setUTCDate(date.getUTCDate() + days);
  return dateKey(date);
}

export function addCalendarMonthsClamped(value: string, months: number): string | null {
  const date = parseDateKey(value);
  if (!date || !Number.isInteger(months)) return null;
  const sourceDay = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0, 12)).getUTCDate();
  date.setUTCDate(Math.min(sourceDay, lastDay));
  return dateKey(date);
}

function resolveEnrollmentDeadline(
  accountOpenedAt: string,
  qualification: TaskChainQualification,
  enrollmentTask: TaskChainTask
) {
  const months = enrollmentTask.dueOffsetMonths ?? qualification.completionWindow?.months;
  if (Number.isInteger(months)) return addCalendarMonthsClamped(accountOpenedAt, Number(months));
  const days = enrollmentTask.dueOffsetDays ?? qualification.completionWindow?.days;
  if (Number.isInteger(days)) return addCalendarDays(accountOpenedAt, Number(days));
  return null;
}

function completionFor(taskId: string, taskProgress: TaskProgressEntry[]) {
  return taskProgress.find((entry) => entry.taskId === taskId)?.completedAt || null;
}

function referenceCalendarDate(value: string | Date): string | null {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isFinite(parsed.getTime()) ? localIsoDate(parsed) : null;
}

export function deriveTaskChainTimeline({
  accountOpenedAt,
  qualification,
  taskProgress = [],
}: {
  accountOpenedAt: string;
  qualification: TaskChainQualification;
  taskProgress?: TaskProgressEntry[];
}): TaskChainTimeline | null {
  const enrollmentTask = qualification.tasks.find(
    (task) => task.dueOffsetDays != null || task.dueOffsetMonths != null
  ) || qualification.tasks[0];
  if (!enrollmentTask) return null;
  const enrollmentDeadlineAt = resolveEnrollmentDeadline(accountOpenedAt, qualification, enrollmentTask);
  if (!enrollmentDeadlineAt) return null;

  const holdTask = qualification.tasks.find((task) => task.dependsOn === enrollmentTask.id) || null;
  const enrolledAt = completionFor(enrollmentTask.id, taskProgress);
  const holdConfirmedAt = holdTask ? completionFor(holdTask.id, taskProgress) : null;
  const holdDays = holdTask?.waitAfterDependencyDays;
  const holdEndsAt =
    enrolledAt && Number.isInteger(holdDays)
      ? addCalendarDays(enrolledAt, Number(holdDays))
      : null;
  const postingEarliestAt =
    holdEndsAt == null
      ? null
      : addCalendarDays(holdEndsAt, qualification.postingWindowDays.minimum);
  const postingLatestAt =
    holdEndsAt == null
      ? null
      : addCalendarDays(holdEndsAt, qualification.postingWindowDays.maximum);

  return {
    enrollmentTaskId: enrollmentTask.id,
    holdTaskId: holdTask?.id || null,
    enrollmentDeadlineAt,
    enrolledAt,
    holdEndsAt,
    holdConfirmedAt,
    postingEarliestAt,
    postingLatestAt,
  };
}

export function getTaskChainStatus(
  timeline: TaskChainTimeline,
  currentStatus: string,
  referenceDate: string | Date = new Date()
) {
  if (currentStatus === "received" || currentStatus === "cancelled" || currentStatus === "missed") {
    return currentStatus;
  }
  const today = referenceCalendarDate(referenceDate);
  if (!today) return currentStatus;
  if (!timeline.enrolledAt) {
    return today > timeline.enrollmentDeadlineAt ? "missed" : "action_required";
  }
  if (!timeline.holdEndsAt) return "action_required";
  if (!timeline.holdConfirmedAt) {
    return today < timeline.holdEndsAt ? "holding" : "action_required";
  }
  return "awaiting_post";
}

function reminderAt(date: string, hour = 9) {
  return `${date}T${String(hour).padStart(2, "0")}:00:00`;
}

export function buildTaskChainReminderSchedule({
  timeline,
  referenceDate = new Date(),
}: {
  timeline: TaskChainTimeline;
  referenceDate?: string | Date;
}): CardIncentiveReminder[] {
  const now = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  if (!Number.isFinite(now.getTime())) return [];
  const reminders: CardIncentiveReminder[] = [];

  if (!timeline.enrolledAt) {
    for (const days of [14, 7, 1] as const) {
      const date = addCalendarDays(timeline.enrollmentDeadlineAt, -days);
      if (!date) continue;
      reminders.push({
        key: `deadline_${days}d` as CardIncentiveReminder["key"],
        at: reminderAt(date),
        title: "Freedom Rise auto-pay deadline",
        body: `Set up automatic payments by ${timeline.enrollmentDeadlineAt} to keep the $25 offer on track.`,
      });
    }
  } else if (!timeline.holdConfirmedAt && timeline.holdEndsAt) {
    reminders.push({
      key: "hold_complete",
      at: reminderAt(timeline.holdEndsAt),
      title: "Check Freedom Rise auto-pay",
      body: "Your 90-day enrollment period has ended. Confirm auto-pay stayed active.",
    });
  } else if (timeline.postingLatestAt) {
    reminders.push({
      key: "posting_latest",
      at: reminderAt(timeline.postingLatestAt),
      title: "Check for your Freedom Rise credit",
      body: "Chase’s 8-week posting window ends today. Confirm only if the credit appears.",
    });
  }

  return reminders.filter((reminder) => new Date(reminder.at).getTime() > now.getTime());
}
