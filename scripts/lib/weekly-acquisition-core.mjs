const DAY_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_EXPERIMENT_START = "2026-07-13";
export const AMPLITUDE_DATE_FLOOR = "2026-07-03";

export function parseIsoDate(value, label = "date") {
  const normalized = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    throw new Error(`${label} must use YYYY-MM-DD`);
  }
  const date = new Date(`${normalized}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== normalized) {
    throw new Error(`${label} is not a valid calendar date`);
  }
  return date;
}

export function toIsoDate(date) {
  return date.toISOString().slice(0, 10);
}

export function addDays(value, days) {
  const date = typeof value === "string" ? parseIsoDate(value) : value;
  return new Date(date.getTime() + days * DAY_MS);
}

export function diffDays(start, end) {
  return Math.floor((parseIsoDate(end).getTime() - parseIsoDate(start).getTime()) / DAY_MS);
}

export function trailingCompletedWeek(asOf) {
  const date = parseIsoDate(asOf, "as-of date");
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  const currentMonday = addDays(date, -daysSinceMonday);
  return {
    start: toIsoDate(addDays(currentMonday, -7)),
    end: toIsoDate(addDays(currentMonday, -1)),
  };
}

export function weekFromEnding(weekEnding) {
  const end = parseIsoDate(weekEnding, "week-ending date");
  if (end.getUTCDay() !== 0) {
    throw new Error("week-ending date must be a Sunday");
  }
  return { start: toIsoDate(addDays(end, -6)), end: toIsoDate(end) };
}

export function checkpointFor(experimentStart, weekEnd) {
  const elapsedDays = diffDays(experimentStart, weekEnd);
  if (elapsedDays >= 90) return { day: 90, elapsedDays };
  if (elapsedDays >= 60) return { day: 60, elapsedDays };
  if (elapsedDays >= 30) return { day: 30, elapsedDays };
  return { day: null, elapsedDays };
}

export function available(value, source, mode = "api") {
  return { status: "available", value, source, mode };
}

export function unavailable(reason, source) {
  return { status: "unavailable", reason: String(reason), source };
}

export function isAvailable(metric) {
  return metric?.status === "available";
}

function numeric(metric) {
  return isAvailable(metric) && Number.isFinite(Number(metric.value)) ? Number(metric.value) : null;
}

function boolean(metric) {
  return isAvailable(metric) && typeof metric.value === "boolean" ? metric.value : null;
}

function criterion(day, status, evidence) {
  return { day, status, evidence };
}

export function evaluateKillCriteria({
  experimentStart,
  weekEnd,
  attributableInstalls,
  cleanInstalls,
  repeatableGrowth,
  growthChannel,
  firstAudits,
  organicPaidConversions,
}) {
  const checkpoint = checkpointFor(experimentStart, weekEnd);
  const attributable = numeric(attributableInstalls);
  const clean = numeric(cleanInstalls);
  const growth = boolean(repeatableGrowth);
  const audits = numeric(firstAudits);
  const organicPaid = numeric(organicPaidConversions);
  const activation = clean == null || audits == null
    ? null
    : clean === 0
      ? 0
      : audits / clean;

  let day30 = criterion(30, "WATCH", "Not due yet.");
  if (checkpoint.elapsedDays >= 30) {
    day30 = attributable == null
      ? criterion(30, "WATCH", "Attributable installs are unavailable.")
      : attributable > 0
        ? criterion(30, "PASS", `${attributable} attributable install(s) in the reviewed week.`)
        : criterion(30, "KILL-TRIGGERED", "Zero attributable installs in the reviewed week.");
  }

  let day60 = criterion(60, "WATCH", "Not due yet.");
  if (checkpoint.elapsedDays >= 60) {
    if (clean != null && clean >= 50) {
      day60 = criterion(60, "PASS", `${clean} clean installs meet the 50/week threshold.`);
    } else if (growth === true) {
      day60 = criterion(
        60,
        "PASS",
        `Repeatable week-over-week growth is confirmed${growthChannel ? ` for ${growthChannel}` : ""}.`
      );
    } else if (clean != null && growth === false) {
      day60 = criterion(
        60,
        "KILL-TRIGGERED",
        `${clean} clean installs and no repeatable week-over-week channel growth.`
      );
    } else {
      day60 = criterion(60, "WATCH", "Clean installs or repeatable channel-growth evidence is unavailable.");
    }
  }

  let day90 = criterion(90, "WATCH", "Not due yet.");
  if (checkpoint.elapsedDays >= 90) {
    const activationPass = activation != null ? activation >= 0.2 : null;
    const organicPaidPass = organicPaid != null ? organicPaid >= 1 : null;
    const activationText = activation == null
      ? "activation unavailable"
      : `activation ${(activation * 100).toFixed(1)}%`;
    const paidText = organicPaid == null
      ? "organic paid conversions unavailable"
      : `${organicPaid} organic paid conversion(s)`;

    if (activationPass === true && organicPaidPass === true) {
      day90 = criterion(90, "PASS", `${activationText}; ${paidText}.`);
    } else if (activationPass === false || organicPaidPass === false) {
      day90 = criterion(90, "KILL-TRIGGERED", `${activationText}; ${paidText}.`);
    } else {
      day90 = criterion(90, "WATCH", `${activationText}; ${paidText}.`);
    }
  }

  const criteria = [day30, day60, day90];
  const active = checkpoint.day == null
    ? criterion(
        null,
        "WATCH",
        checkpoint.elapsedDays < 0
          ? `Experiment starts in ${Math.abs(checkpoint.elapsedDays)} day(s); Day 30 is not due.`
          : `Day 30 is not due; ${checkpoint.elapsedDays} day(s) elapsed.`
      )
    : criteria.find((item) => item.day === checkpoint.day);

  return { checkpoint, active, criteria, activation };
}

export function recommendOneChange(evaluation, { attributableInstalls, firstAudits, cleanInstalls, organicPaidConversions }) {
  if (evaluation.active.status === "KILL-TRIGGERED") {
    if (evaluation.checkpoint.day === 30) {
      return "Pause every acquisition workstream except one ASO iteration, then reassess scope.";
    }
    if (evaluation.checkpoint.day === 60) {
      return "Pause the non-growing channels and run one more week only on the strongest attributable channel.";
    }
    return "Stop feature work and schedule the evidence-based project-future reassessment.";
  }

  const attributable = numeric(attributableInstalls);
  const audits = numeric(firstAudits);
  const clean = numeric(cleanInstalls);
  const organicPaid = numeric(organicPaidConversions);

  if (attributable == null) {
    return "Add one complete channel-attribution read next week so the Day 30 criterion is decidable.";
  }
  if (attributable === 0) {
    return "Run one ASO variable test next week and leave every other acquisition variable unchanged.";
  }
  if (clean != null && audits != null && (clean === 0 || audits / clean < 0.2)) {
    return "Draft one onboarding change aimed only at getting more installers to their first audit.";
  }
  if (organicPaid != null && organicPaid === 0) {
    return "Draft one conversion experiment for activated users and hold all acquisition variables constant.";
  }
  return "Repeat the strongest attributable channel unchanged for one week to test whether its growth is repeatable.";
}

export function formatMetric(metric, formatter = String) {
  if (!isAvailable(metric)) return `UNAVAILABLE (${metric?.reason || "unknown reason"})`;
  return formatter(metric.value);
}

export function markdownSafe(value) {
  return String(value ?? "").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ").trim();
}
