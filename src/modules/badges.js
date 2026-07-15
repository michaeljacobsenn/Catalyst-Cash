// ACHIEVEMENT BADGES — Unlockable gamification system
import { showAchievementCelebration } from "./achievementCelebration.js";
import { db } from "./utils.js";

export const BADGES_UPDATED_EVENT = "catalyst:badges-updated";

export const BADGE_DEFINITIONS = [
  // Onboarding
  { id: "first_audit", emoji: "✅", name: "First Audit", desc: "Completed your first financial audit", tier: "bronze" },
  {
    id: "profile_complete",
    emoji: "📋",
    name: "Profile Pro",
    desc: "Fully configured your financial profile",
    tier: "bronze",
  },

  // Consistency
  { id: "streak_4", emoji: "🔥", name: "Momentum", desc: "Hit a 4-week audit streak", tier: "silver" },
  { id: "streak_8", emoji: "🔥", name: "On Fire", desc: "Hit an 8-week audit streak", tier: "gold" },
  { id: "streak_12", emoji: "💎", name: "Streak Master", desc: "12-week audit streak, unstoppable", tier: "platinum" },

  // Financial milestones
  { id: "score_80", emoji: "🏆", name: "A-Player", desc: "Reached a health score of 80+", tier: "silver" },
  { id: "score_90", emoji: "👑", name: "Elite Status", desc: "Reached a health score of 90+", tier: "gold" },
  {
    id: "debt_destroyer",
    emoji: "💀",
    name: "Debt Destroyer",
    desc: "Paid off a credit card completely",
    tier: "gold",
  },
  { id: "savings_1k", emoji: "🏦", name: "Savings Starter", desc: "Saved $1,000+ in your vault", tier: "silver" },
  { id: "savings_5k", emoji: "💰", name: "Savings Machine", desc: "Saved $5,000+ in your vault", tier: "gold" },
  {
    id: "net_worth_positive",
    emoji: "📈",
    name: "In the Green",
    desc: "Achieved a positive net worth",
    tier: "silver",
  },

  // Engagement
  { id: "shared_score", emoji: "📤", name: "Progress Shared", desc: "Shared your first money snapshot", tier: "bronze" },
  { id: "persona_set", emoji: "🎭", name: "My Style", desc: "Chose an AI style", tier: "bronze" },
  { id: "budget_boss", emoji: "👑", name: "Budget Boss", desc: "4 consecutive weeks under budget", tier: "gold" },
  {
    id: "challenge_complete",
    emoji: "⚡",
    name: "Challenge Accepted",
    desc: "Completed a weekly micro-challenge",
    tier: "silver",
  },
  {
    id: "challenge_streak_4",
    emoji: "🎯",
    name: "Challenge Master",
    desc: "Completed 4 weekly challenges in a row",
    tier: "gold",
  },

  // Extended milestones
  { id: "savings_10k", emoji: "🏰", name: "Vault Legend", desc: "Saved $10,000+ in your vault", tier: "gold" },
  { id: "investor", emoji: "📊", name: "Investor", desc: "Added your first investment holding", tier: "silver" },
  { id: "debt_halved", emoji: "✂️", name: "Half Down", desc: "Reduced total debt by 50% or more", tier: "gold" },
  { id: "year_one", emoji: "🗓️", name: "Year One", desc: "Completed 52+ audits in a full year", tier: "platinum" },
  { id: "export_first", emoji: "📁", name: "Data Miner", desc: "Exported your first report", tier: "bronze" },
  { id: "plaid_connected", emoji: "🔗", name: "Linked Up", desc: "Connected a bank account via Plaid", tier: "silver" },
  { id: "night_owl", emoji: "🦉", name: "Night Owl", desc: "Submitted an audit after 9 PM", tier: "bronze" },
];

const TIER_COLORS = {
  bronze: { bg: "#CD7F3220", border: "#CD7F3250", text: "#CD7F32" },
  silver: { bg: "#C0C0C020", border: "#C0C0C050", text: "#C0C0C0" },
  gold: { bg: "#FFD70020", border: "#FFD70050", text: "#FFD700" },
  platinum: { bg: "#E5E4E220", border: "#E5E4E260", text: "#E5E4E2" },
};

export { TIER_COLORS };

function finiteNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function nonNegativeAmount(value) {
  return Math.max(0, finiteNumber(value));
}

function auditTimestamp(audit) {
  const direct = finiteNumber(audit?.ts, NaN);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const parsed = new Date(String(audit?.date || "")).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function debtTotal(audit) {
  return (Array.isArray(audit?.form?.debts) ? audit.form.debts : [])
    .reduce((sum, debt) => sum + nonNegativeAmount(debt?.balance), 0);
}

function normalizeUnlockedBadges(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const knownIds = new Set(BADGE_DEFINITIONS.map((badge) => badge.id));
  return Object.fromEntries(
    Object.entries(value)
      .filter(([id, unlockedAt]) => knownIds.has(id) && finiteNumber(unlockedAt) > 0)
      .map(([id, unlockedAt]) => [id, finiteNumber(unlockedAt)])
  );
}

function publishBadgeUpdate(unlocked, newlyUnlocked) {
  if (!Array.isArray(newlyUnlocked) || newlyUnlocked.length === 0) return;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(BADGES_UPDATED_EVENT, {
      detail: { badges: { ...unlocked }, newlyUnlocked: [...newlyUnlocked] },
    }));
  }
  showAchievementCelebration(newlyUnlocked);
}

// BADGE EVALUATION — checks history + state and returns newly unlocked badges
export async function evaluateBadges({ history, streak, financialConfig, persona, current }) {
  const existing = normalizeUnlockedBadges(await db.get("unlocked-badges"));
  if (current?.isTest || financialConfig?.isDemoConfig) {
    return { unlocked: existing, newlyUnlocked: [] };
  }
  const newlyUnlocked = [];

  const check = id => {
    if (!existing[id]) {
      existing[id] = Date.now();
      newlyUnlocked.push(id);
    }
  };

  const realAudits = (Array.isArray(history) ? history : [])
    .filter((audit) => audit && !audit.isTest)
    .sort((left, right) => auditTimestamp(right) - auditTimestamp(left));

  // First audit
  if (realAudits.length >= 1) check("first_audit");

  // Streaks
  if (streak >= 4) check("streak_4");
  if (streak >= 8) check("streak_8");
  if (streak >= 12) check("streak_12");

  // Health score milestones
  const latestScore = finiteNumber(current?.parsed?.healthScore?.score, NaN);
  if (Number.isFinite(latestScore) && latestScore >= 80) check("score_80");
  if (Number.isFinite(latestScore) && latestScore >= 90) check("score_90");

  // Debt destroyer — check if any card has $0 balance in latest but had balance in prior audits
  if (realAudits.length >= 2 && Array.isArray(current?.form?.debts)) {
    const currentDebts = current.form.debts;
    const currentTimestamp = auditTimestamp(current);
    const previousAudit = realAudits.find((audit) => audit !== current && auditTimestamp(audit) < currentTimestamp)
      || realAudits.find((audit) => audit !== current);
    const prevDebts = Array.isArray(previousAudit?.form?.debts) ? previousAudit.form.debts : [];
    const sameDebt = (a, b) => {
      if (a?.cardId && b?.cardId) return a.cardId === b.cardId;
      if (a?.id && b?.id) return a.id === b.id; // legacy fallback
      return (a?.name || "").trim().toLowerCase() === (b?.name || "").trim().toLowerCase();
    };
    for (const cd of currentDebts) {
      const bal = nonNegativeAmount(cd?.balance);
      const prevCard = prevDebts.find(pd => sameDebt(pd, cd));
      if (bal <= 0.01 && prevCard && nonNegativeAmount(prevCard.balance) > 100) {
        check("debt_destroyer");
      }
    }
  }

  // Savings milestones
  const vault = nonNegativeAmount(current?.form?.ally);
  if (vault >= 1000) check("savings_1k");
  if (vault >= 5000) check("savings_5k");

  // Net worth positive
  const netWorth = finiteNumber(current?.parsed?.netWorth, NaN);
  if (Number.isFinite(netWorth) && netWorth > 0) check("net_worth_positive");

  // Persona set
  if (persona) check("persona_set");

  // Profile complete
  if (financialConfig && nonNegativeAmount(financialConfig.paycheckStandard) > 0 && nonNegativeAmount(financialConfig.emergencyFloor) > 0) {
    check("profile_complete");
  }

  // Budget boss — 4 consecutive GREEN statuses
  if (realAudits.length >= 4) {
    const last4 = realAudits.slice(0, 4);
    if (last4.every(a => a.parsed?.status === "GREEN")) check("budget_boss");
  }

  // ── Extended Badges ──────────────────────────────────────

  // Savings $10K
  if (vault >= 10000) check("savings_10k");

  // Investor — first holding in any investment account
  const holdings = financialConfig?.holdings || {};
  const hasAnyHolding = Object.values(holdings).some(arr => Array.isArray(arr) && arr.length > 0);
  if (hasAnyHolding) check("investor");

  // Debt Halved — earliest audit total debt vs latest is ≥50% reduction
  if (realAudits.length >= 4) {
    const earliest = realAudits[realAudits.length - 1];
    const latest = realAudits[0];
    const earlyDebt = debtTotal(earliest);
    const latestDebt = debtTotal(latest);
    if (earlyDebt > 500 && latestDebt <= earlyDebt * 0.5) check("debt_halved");
  }

  // Year One — 52+ total real audits
  if (realAudits.length >= 52) check("year_one");

  // Night Owl — latest audit submitted after 9pm
  if (current?.ts) {
    const auditDate = new Date(current.ts);
    if (Number.isFinite(auditDate.getTime()) && auditDate.getHours() >= 21) check("night_owl");
  }

  // Save updated badges
  if (newlyUnlocked.length > 0) {
    await db.set("unlocked-badges", existing);
    publishBadgeUpdate(existing, newlyUnlocked);
  }

  return { unlocked: existing, newlyUnlocked };
}

// Manual badge unlock (for share, challenge, etc.)
export async function unlockBadge(id) {
  if (!BADGE_DEFINITIONS.some((badge) => badge.id === id)) return false;
  const existing = normalizeUnlockedBadges(await db.get("unlocked-badges"));
  if (!existing[id]) {
    existing[id] = Date.now();
    await db.set("unlocked-badges", existing);
    publishBadgeUpdate(existing, [id]);
    return true;
  }
  return false;
}
