import { localIsoDate } from "../dateHelpers.js";
import { getProjectedRenewalNextDue, normalizeRenewalIntervalUnit } from "../renewalSchedule";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const DAILY_CHECK_IN_OPTIONS = Object.freeze([
  { id: "no_change", label: "No change", shortLabel: "No change", impact: "Uses your normal plan." },
  { id: "bill_paid", label: "Bill paid", shortLabel: "Bill paid", impact: "Notes the change without loosening safety." },
  { id: "payday", label: "Payday", impact: "Notes the change without counting future income early." },
  { id: "big_purchase", label: "Big buy", impact: "Adds caution until the next paycheck." },
  { id: "unexpected_expense", label: "Surprise cost", shortLabel: "Surprise cost", impact: "Adds caution until the next paycheck." },
]);

const DAILY_CHECK_IN_IDS = new Set(DAILY_CHECK_IN_OPTIONS.map((option) => option.id));
const UNUSUAL_SPEND_SIGNALS = new Set(["big_purchase", "unexpected_expense"]);

function toNumber(value) {
  const num = Number(String(value ?? "").replace(/[$,\s]/g, ""));
  return Number.isFinite(num) ? num : 0;
}

function isoToday(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return localIsoDate();
}

function dateAtNoon(dateStr) {
  const date = new Date(`${dateStr}T12:00:00Z`);
  return Number.isFinite(date.getTime()) ? date : null;
}

function daysBetween(startDate, endDate) {
  const start = dateAtNoon(startDate);
  const end = dateAtNoon(endDate);
  if (!start || !end) return null;
  return Math.round((end.getTime() - start.getTime()) / 86400000);
}

function normalizeDueDate(value, todayStr) {
  const raw = String(value || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  if (!/^\d{2}\/\d{2}$/.test(raw)) return null;
  const [month, day] = raw.split("/").map(Number);
  if (!month || !day) return null;
  const today = dateAtNoon(todayStr);
  if (!today) return null;
  let candidate = new Date(Date.UTC(today.getUTCFullYear(), month - 1, day, 12));
  if (candidate.getTime() < today.getTime()) {
    candidate = new Date(Date.UTC(today.getUTCFullYear() + 1, month - 1, day, 12));
  }
  return candidate.toISOString().split("T")[0];
}

function getDaysToPayday(payday, todayStr) {
  const today = dateAtNoon(todayStr);
  const targetIndex = DAY_NAMES.indexOf(String(payday || ""));
  if (!today || targetIndex < 0) return 7;
  const todayIndex = today.getUTCDay();
  const delta = (targetIndex - todayIndex + 7) % 7;
  return delta === 0 ? 7 : delta;
}

function collectTransactions(cards = [], bankAccounts = []) {
  return [...(cards || []), ...(bankAccounts || [])].flatMap((account) => {
    const transactions = account?._plaidTransactions;
    return Array.isArray(transactions) ? transactions : [];
  });
}

function isOutflow(transaction) {
  if (!transaction) return false;
  if (typeof transaction.amount !== "number" || transaction.amount <= 0) return false;
  const name = String(transaction.name || transaction.merchant_name || "").toLowerCase();
  const primary = String(transaction.personal_finance_category?.primary || transaction.category || "").toUpperCase();
  if (/payment|transfer|ach credit|deposit|payroll/.test(name)) return false;
  if (primary.includes("TRANSFER") || primary.includes("LOAN_PAYMENTS")) return false;
  return true;
}

function collectUpcomingBills(renewals = [], todayStr) {
  return (Array.isArray(renewals) ? renewals : [])
    .filter((renewal) => renewal && !renewal.isCancelled && !renewal.archivedAt)
    .map((renewal) => {
      if (
        normalizeRenewalIntervalUnit(renewal.intervalUnit) === "one-time" &&
        typeof renewal.nextDue === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(renewal.nextDue) &&
        renewal.nextDue < todayStr
      ) {
        return null;
      }
      const effectiveNextDue = getProjectedRenewalNextDue(renewal, todayStr) || renewal.nextDue;
      const due = normalizeDueDate(effectiveNextDue, todayStr);
      const daysUntilDue = due ? daysBetween(todayStr, due) : null;
      return {
        id: renewal.id || renewal.name,
        name: renewal.name || "Upcoming bill",
        amount: Math.max(0, toNumber(renewal.amount)),
        due,
        daysUntilDue,
      };
    })
    .filter(Boolean)
    .filter((bill) => bill.amount > 0 && bill.daysUntilDue != null && bill.daysUntilDue >= 0 && bill.daysUntilDue <= 30)
    .sort((a, b) => a.daysUntilDue - b.daysUntilDue || b.amount - a.amount);
}

function buildSpendPace({ transactions, todayStr, weeklySpendAllowance }) {
  const today = dateAtNoon(todayStr);
  if (!today) return { spent7d: 0, allowance: weeklySpendAllowance, percent: null, label: "No recent spend data", level: "unknown" };
  const sevenDaysAgo = new Date(today);
  sevenDaysAgo.setUTCDate(today.getUTCDate() - 6);

  const spent7d = transactions
    .filter(isOutflow)
    .reduce((sum, transaction) => {
      const txDate = dateAtNoon(transaction.date);
      if (!txDate || txDate < sevenDaysAgo || txDate > today) return sum;
      return sum + toNumber(transaction.amount);
    }, 0);

  const allowance = Math.max(0, toNumber(weeklySpendAllowance));
  if (allowance <= 0) {
    return {
      spent7d,
      allowance,
      percent: null,
      label: spent7d > 0 ? "Set a weekly spend target" : "No recent spend data",
      level: "unknown",
    };
  }

  const percent = Math.round((spent7d / allowance) * 100);
  const level = percent >= 105 ? "hot" : percent >= 82 ? "watch" : "calm";
  const label =
    level === "hot" ? "Spending is ahead of pace" :
    level === "watch" ? "Spending is close to pace" :
    "Spending pace is controlled";
  return { spent7d, allowance, percent, label, level };
}

function formatMoney(value) {
  const amount = Math.abs(toNumber(value));
  const rounded = amount >= 100 ? Math.round(amount).toLocaleString("en-US") : amount.toFixed(2).replace(/\.00$/, "");
  return `$${rounded}`;
}

function friendlySpendIncrement(value) {
  const amount = Math.abs(toNumber(value));
  if (amount < 100) return 25;
  if (amount < 500) return 50;
  if (amount < 1000) return 100;
  return 250;
}

function roundDownFriendlySpend(value) {
  const amount = Math.max(1, toNumber(value));
  const increment = friendlySpendIncrement(amount);
  return Math.max(25, Math.floor(amount / increment) * increment);
}

export function buildSpendCheckPresets(todayRoom) {
  const room = Math.max(0, Math.round(toNumber(todayRoom)));
  if (room <= 0) return [25, 50, 100];

  const maxPreset = Math.max(25, Math.min(500, room));
  const candidates = [
    25,
    roundDownFriendlySpend(room * 0.25),
    roundDownFriendlySpend(room * 0.5),
    roundDownFriendlySpend(room * 0.75),
    maxPreset,
  ];

  const presets = [];
  for (const candidate of candidates) {
    const capped = Math.max(1, Math.min(maxPreset, candidate));
    if (!presets.includes(capped)) presets.push(capped);
    if (presets.length === 3) return presets;
  }

  for (const candidate of [50, 75, 100, 150, 200, 250, 300, 400, 500]) {
    const capped = Math.max(1, Math.min(maxPreset, candidate));
    if (!presets.includes(capped)) presets.push(capped);
    if (presets.length === 3) return presets;
  }

  return presets;
}

function firstReason(reasons, fallback) {
  return reasons.find(Boolean) || fallback;
}

export function normalizeDailySignal(signal) {
  const normalized = String(signal || "").trim();
  return DAILY_CHECK_IN_IDS.has(normalized) ? normalized : "";
}

function getDailySignalReason(signal) {
  const normalized = normalizeDailySignal(signal);
  if (UNUSUAL_SPEND_SIGNALS.has(normalized)) return "You flagged unusual spending today.";
  return "";
}

function buildTodayMove({ level, spendPace, nextBill, pendingCharges, todayRoom, daysToPayday }) {
  const normalizedLevel = String(level || "").toLowerCase();
  const normalizedPace = String(spendPace?.level || "").toLowerCase();
  const safeTodayRoom = Math.max(0, toNumber(todayRoom));
  const days = Number.isFinite(Number(daysToPayday)) ? Number(daysToPayday) : 7;

  if (normalizedLevel === "urgent") {
    return {
      tone: "blocked",
      title: "Cover essentials first",
      detail: "Optional spending should wait until bills, card minimums, and your protected floor are covered.",
    };
  }
  if (safeTodayRoom <= 0) {
    return {
      tone: "caution",
      title: "No extra spending room before payday",
      detail: "Optional purchases should wait until cash, bills, or pending charges update.",
    };
  }
  if (normalizedPace === "hot") {
    return {
      tone: "caution",
      title: "This week is running hot",
      detail: "Essentials are fine, but optional purchases need a clear tradeoff.",
    };
  }
  if (normalizedPace === "unknown") {
    return {
      tone: "watch",
      title: "Weekly target missing",
      detail: "Add a weekly spending target so the payday plan can be more precise.",
    };
  }
  if (nextBill && nextBill.daysUntilDue != null && nextBill.daysUntilDue <= 2) {
    return {
      tone: "caution",
      title: `${nextBill.name || "Next bill"} comes first`,
      detail: "Keep this bill reserved before optional purchases.",
    };
  }
  if (pendingCharges > 0) {
    return {
      tone: "watch",
      title: "Pending charges still count",
      detail: `${formatMoney(pendingCharges)} has not cleared yet, so the payday plan stays conservative.`,
    };
  }
  if (days <= 1) {
    return {
      tone: "clear",
      title: "Payday is close",
      detail: "Stay inside the remaining plan so you do not borrow from the next paycheck early.",
    };
  }
  return {
    tone: "clear",
    title: "Stay inside the payday plan",
    detail: `You have about ${formatMoney(safeTodayRoom)} per day until payday unless Ask AI finds a clear tradeoff.`,
  };
}

function buildQuickPrompts({ safeToSpend, todayRoom, nextBill, spendPace, pendingCharges, daysToPayday }) {
  const windowRoom = Math.max(0, toNumber(safeToSpend));
  const safeTodayRoom = Math.max(0, toNumber(todayRoom));
  const prompts = [`Can I spend ${formatMoney(Math.min(50, windowRoom || safeTodayRoom || 50))} before payday?`];

  if (pendingCharges > 0) {
    prompts.push(`What should wait until ${formatMoney(pendingCharges)} pending clears?`);
  } else if (nextBill?.daysUntilDue != null && nextBill.daysUntilDue <= 7) {
    prompts.push(`What should I avoid before ${nextBill.name || "my next bill"}?`);
  } else if (String(spendPace?.level || "").toLowerCase() === "hot") {
    prompts.push("How do I cool down this week's spending?");
  } else {
    prompts.push(`Build a simple plan for ${formatMoney(windowRoom)} until payday.`);
  }

  prompts.push(daysToPayday <= 2 ? "What can safely wait until payday?" : "What should I avoid until payday?");
  return prompts;
}

export function buildDailyBriefModel({
  safetySnapshot = {},
  financialConfig = {},
  renewals = [],
  cards = [],
  bankAccounts = [],
  dashboardMetrics = {},
  asOfDate,
} = {}) {
  const todayStr = isoToday(asOfDate);
  const rawSafeToSpend = toNumber(safetySnapshot.safeToSpend);
  const safeToSpend = Math.max(0, rawSafeToSpend);
  const protectedNeed = Math.max(0, toNumber(safetySnapshot.protectedNeed));
  const daysToPayday = getDaysToPayday(financialConfig.payday, todayStr);
  const dayCount = Math.max(1, Math.min(14, daysToPayday));
  const todayRoom = safeToSpend > 0 ? safeToSpend / dayCount : 0;
  const upcomingBills = collectUpcomingBills(renewals, todayStr);
  const nextBill = upcomingBills[0] || null;
  const transactions = collectTransactions(cards, bankAccounts);
  const spendPace = buildSpendPace({
    transactions,
    todayStr,
    weeklySpendAllowance: financialConfig.weeklySpendAllowance,
  });

  const pendingCharges = Math.max(0, toNumber(safetySnapshot.pendingCharges ?? dashboardMetrics.pending));
  const level = String(safetySnapshot.level || "stable").toLowerCase();
  const action =
    level === "urgent"
      ? "Pause optional spending until your protected cash is rebuilt."
      : spendPace.level === "hot"
        ? "Spending is running high, so keep the payday plan tight."
        : nextBill && nextBill.daysUntilDue <= 2
          ? `Keep ${nextBill.name} covered inside this payday plan.`
          : pendingCharges > 0
            ? "Pending charges are already counted in this payday plan."
            : `Use this until payday; about ${formatMoney(todayRoom)}/day keeps you on track.`;

  const headline =
    level === "urgent"
      ? "Hold optional spending until payday."
      : safeToSpend > 0
        ? `You have ${formatMoney(safeToSpend)} until payday.`
        : "Keep spending tight until payday.";

  return {
    todayStr,
    headline,
    action,
    safeToSpend,
    rawSafeToSpend,
    protectedNeed,
    level,
    runwayWeeks: safetySnapshot.runwayWeeks ?? null,
    todayRoom,
    paycheckSpend: safeToSpend,
    dailyAverageSpend: todayRoom,
    daysToPayday,
    pendingCharges,
    nextBill,
    spendPace,
    todayMove: buildTodayMove({
      level,
      spendPace,
      nextBill,
      pendingCharges,
      todayRoom,
      daysToPayday,
    }),
    quickPrompts: buildQuickPrompts({
      safeToSpend,
      todayRoom,
      nextBill,
      spendPace,
      pendingCharges,
      daysToPayday,
    }),
  };
}

export function evaluateBeforeSpend(amount, dailyBrief = {}) {
  const spend = Math.max(0, toNumber(amount));
  const rawSafeToSpend = Number.isFinite(Number(dailyBrief.rawSafeToSpend))
    ? toNumber(dailyBrief.rawSafeToSpend)
    : toNumber(dailyBrief.safeToSpend);
  const safeToSpend = Math.max(0, rawSafeToSpend);
  const todayRoom = Math.max(0, toNumber(dailyBrief.todayRoom));
  const remaining = rawSafeToSpend - spend;
  const level = String(dailyBrief.level || "").toLowerCase();
  const spendPaceLevel = String(dailyBrief.spendPace?.level || "").toLowerCase();
  const nextBill = dailyBrief.nextBill || null;
  const nextBillDays = nextBill?.daysUntilDue;
  const pendingCharges = Math.max(0, toNumber(dailyBrief.pendingCharges));
  const protectedNeed = Math.max(0, toNumber(dailyBrief.protectedNeed));
  const runwayWeeks = Number(dailyBrief.runwayWeeks);
  const allowance = Math.max(0, toNumber(dailyBrief.spendPace?.allowance));
  const dailySignal = normalizeDailySignal(dailyBrief.dailySignal);
  const nearBillDue = nextBill && nextBillDays != null && nextBillDays <= 2;
  const sameWeekBillDue = nextBill && nextBillDays != null && nextBillDays <= 7;

  if (spend <= 0) {
    return {
      level: "idle",
      title: "Enter a purchase amount",
      message: "Catalyst checks money left until payday, bills, pending charges, weekly pace, and your protected floor.",
      remaining: safeToSpend,
    };
  }

  const blockReasons = [];
  if (level === "urgent" || rawSafeToSpend <= 0) {
    blockReasons.push("Protected cash is not fully covered yet.");
  }
  if (remaining < 0) {
    blockReasons.push(`This would put you ${formatMoney(Math.abs(remaining))} below the protected cash layer.`);
  }
  if (todayRoom <= 0 && spend > 0) {
    blockReasons.push("There is no safe extra spending room before payday.");
  }

  if (blockReasons.length > 0) {
    return {
      level: "blocked",
      title: "Not safe right now",
      message: `${firstReason(blockReasons, "This would breach the protected cash layer.")} Delay it, reduce it, or ask AI for tradeoffs.`,
      remaining,
      reasons: blockReasons,
    };
  }

  const cautionReasons = [];
  if (spend > todayRoom) {
    cautionReasons.push(`It is ${formatMoney(spend - todayRoom)} above the daily pace.`);
  }
  if (spendPaceLevel === "hot") {
    cautionReasons.push("Spending is already ahead of your weekly pace.");
  } else if (spendPaceLevel === "watch") {
    cautionReasons.push("Spending is close to your weekly pace.");
  }
  const dailySignalReason = getDailySignalReason(dailySignal);
  if (dailySignalReason) cautionReasons.push(dailySignalReason);
  if (nearBillDue) {
    cautionReasons.push(`${nextBill.name || "A bill"} is due ${nextBillDays === 0 ? "today" : "soon"}.`);
  } else if (sameWeekBillDue && spend > Math.max(25, todayRoom * 0.65)) {
    cautionReasons.push(`${nextBill.name || "A bill"} is due within a week.`);
  }
  if (pendingCharges > 0 && spend > Math.max(25, todayRoom * 0.5)) {
    cautionReasons.push(`${formatMoney(pendingCharges)} in pending charges has not settled yet.`);
  }
  if (allowance <= 0) {
    cautionReasons.push("Your weekly spending allowance is not set, so confidence is limited.");
  }
  if (Number.isFinite(runwayWeeks) && runwayWeeks < 1.5) {
    cautionReasons.push("Cash runway is thin before the next normal cycle.");
  }
  if (protectedNeed > 0 && remaining < Math.max(50, protectedNeed * 0.08)) {
    cautionReasons.push("The remaining buffer would be thin after this purchase.");
  }
  if (cautionReasons.length > 0) {
    return {
      level: "caution",
      title: "Use caution",
      message: `${firstReason(cautionReasons, "This is possible, but not casual")} It does not breach protected cash, but it needs a deliberate tradeoff.`,
      remaining,
      reasons: cautionReasons,
    };
  }

  return {
    level: "clear",
    title: "Fits the plan",
    message: "This fits the money left until payday, protected cash, upcoming bills, and current weekly pace.",
    remaining,
    reasons: [],
  };
}
