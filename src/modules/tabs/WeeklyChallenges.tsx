// WEEKLY FOCUS — one small, measurable action at a time
import { useEffect, useState } from "react";
import { unlockBadge } from "../badges.js";
import { T } from "../constants.js";
import UiGlyph from "../UiGlyph.js";
import { titleCaseHeading } from "../textCase.js";
import { db } from "../utils.js";
import { Check } from "../icons";
import { log } from "../logger.js";

type ChallengeDifficulty = "easy" | "medium" | "hard";

interface ChallengeTemplate {
  id: string;
  emoji: string;
  title: string;
  desc: string;
  difficulty: ChallengeDifficulty;
  points: number;
}

export interface WeeklyChallenge extends ChallengeTemplate {
  week: string;
  completed: boolean;
  completionSnapshot?: ChallengeStats;
}

export interface ChallengeStats {
  totalCompleted: number;
  streak: number;
  totalPoints: number;
  lastWeek: string;
}

export interface WeeklyChallengesProps {
  demoState?: {
    challenge: WeeklyChallenge;
    stats: ChallengeStats;
  } | null;
}

// Challenge templates — personalized at runtime based on user data
const CHALLENGE_TEMPLATES: ChallengeTemplate[] = [
  {
    id: "no_impulse",
    emoji: "🛑",
    title: "Pause impulse spending",
    desc: "Avoid unplanned purchases over $15 this week.",
    difficulty: "medium",
    points: 50,
  },
  {
    id: "cook_all",
    emoji: "🍳",
    title: "Plan meals at home",
    desc: "Prepare meals at home this week and skip delivery.",
    difficulty: "hard",
    points: 75,
  },
  {
    id: "no_sub",
    emoji: "📵",
    title: "Review one subscription",
    desc: "Cancel or pause a subscription you have not used in 30 days.",
    difficulty: "easy",
    points: 30,
  },
  {
    id: "save_extra",
    emoji: "💰",
    title: "Make an extra savings transfer",
    desc: "Move an additional $50 to your savings vault this week.",
    difficulty: "medium",
    points: 50,
  },
  {
    id: "debt_boost",
    emoji: "💳",
    title: "Make an extra debt payment",
    desc: "Put an additional $25 toward your highest-APR card.",
    difficulty: "medium",
    points: 50,
  },
  {
    id: "cash_only",
    emoji: "💵",
    title: "Use debit for one day",
    desc: "Use cash or debit for one full day instead of credit.",
    difficulty: "easy",
    points: 30,
  },
  {
    id: "price_check",
    emoji: "🔍",
    title: "Compare recurring prices",
    desc: "Check alternatives for your three largest recurring purchases.",
    difficulty: "easy",
    points: 25,
  },
  {
    id: "no_coffee",
    emoji: "☕",
    title: "Pause coffee-shop spending",
    desc: "Make coffee at home this week and keep the difference.",
    difficulty: "medium",
    points: 40,
  },
  {
    id: "ten_pct",
    emoji: "📊",
    title: "Create a 10% budget buffer",
    desc: "Finish the week at least 10% below your spending allowance.",
    difficulty: "hard",
    points: 75,
  },
  {
    id: "round_up",
    emoji: "🔄",
    title: "Make a round-up transfer",
    desc: "Round purchases to the nearest $5 and save the difference.",
    difficulty: "medium",
    points: 50,
  },
  {
    id: "no_amazon",
    emoji: "📦",
    title: "Pause marketplace purchases",
    desc: "Avoid online marketplace purchases for seven days.",
    difficulty: "hard",
    points: 60,
  },
  {
    id: "meal_prep",
    emoji: "🥘",
    title: "Prepare five meals",
    desc: "Prepare five meals in advance to reduce weekday spending.",
    difficulty: "hard",
    points: 70,
  },
];

const MAX_STORED_STAT = 999_999;
const WEEK_KEY_PATTERN = /^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/;

function normalizeStoredStat(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return Math.min(MAX_STORED_STAT, Math.floor(numeric));
}

export function normalizeChallengeStats(value: unknown): ChallengeStats {
  const stored = value && typeof value === "object" ? value as Partial<ChallengeStats> : {};
  return {
    totalCompleted: normalizeStoredStat(stored.totalCompleted),
    streak: normalizeStoredStat(stored.streak),
    totalPoints: normalizeStoredStat(stored.totalPoints),
    lastWeek: typeof stored.lastWeek === "string" && WEEK_KEY_PATTERN.test(stored.lastWeek) ? stored.lastWeek : "",
  };
}

export function getWeekKey(input = new Date()): string {
  const date = new Date(Date.UTC(input.getFullYear(), input.getMonth(), input.getDate()));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const isoYear = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const week = Math.ceil((((date.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${isoYear}-W${String(week).padStart(2, "0")}`;
}

function normalizeStoredChallenge(value: unknown, weekKey: string): WeeklyChallenge | null {
  if (!value || typeof value !== "object") return null;
  const stored = value as Partial<WeeklyChallenge>;
  if (stored.week !== weekKey || typeof stored.id !== "string") return null;
  const template = CHALLENGE_TEMPLATES.find((candidate) => candidate.id === stored.id);
  if (!template) return null;
  const completed = Boolean(stored.completed);
  const completionSnapshot = completed && stored.completionSnapshot && typeof stored.completionSnapshot === "object"
    ? normalizeChallengeStats(stored.completionSnapshot)
    : null;
  return {
    ...template,
    week: weekKey,
    completed,
    ...(completionSnapshot ? { completionSnapshot } : {}),
  };
}

function getPreviousWeekKey(weekKey: string): string {
  const [yearPart, weekPart] = weekKey.split("-W");
  const year = Number(yearPart);
  const week = Number(weekPart);
  if (!Number.isInteger(year) || !Number.isInteger(week) || week < 1 || week > 53) return "";
  if (week > 1) return `${year}-W${String(week - 1).padStart(2, "0")}`;
  return getWeekKey(new Date(year - 1, 11, 28));
}

export function applyChallengeCompletion(stats: ChallengeStats, challenge: WeeklyChallenge): ChallengeStats {
  const current = normalizeChallengeStats(stats);
  if (challenge.completed) return current;
  const previousWeek = getPreviousWeekKey(challenge.week);
  return normalizeChallengeStats({
    totalCompleted: current.totalCompleted + 1,
    streak: current.lastWeek === previousWeek ? current.streak + 1 : 1,
    totalPoints: current.totalPoints + challenge.points,
    lastWeek: challenge.week,
  });
}

export function revertChallengeCompletion(stats: ChallengeStats, challenge: WeeklyChallenge): ChallengeStats {
  const current = normalizeChallengeStats(stats);
  if (!challenge.completed) return current;
  const nextStreak = current.lastWeek === challenge.week ? Math.max(0, current.streak - 1) : current.streak;
  return normalizeChallengeStats({
    totalCompleted: Math.max(0, current.totalCompleted - 1),
    streak: nextStreak,
    totalPoints: Math.max(0, current.totalPoints - challenge.points),
    lastWeek: current.lastWeek === challenge.week
      ? nextStreak > 0 ? getPreviousWeekKey(challenge.week) : ""
      : current.lastWeek,
  });
}

// Deterministic shuffle with seed
function seededShuffle<T>(arr: T[], seed: number): T[] {
  const a = [...arr];
  let s = seed;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    const tmp = a[i] as T;
    a[i] = a[j] as T;
    a[j] = tmp;
  }
  return a;
}

export default function WeeklyChallenges({ demoState = null }: WeeklyChallengesProps) {
  const [challenge, setChallenge] = useState<WeeklyChallenge | null>(null);
  const [completed, setCompleted] = useState(false);
  const [stats, setStats] = useState<ChallengeStats>({ totalCompleted: 0, streak: 0, totalPoints: 0, lastWeek: "" });
  const [loaded, setLoaded] = useState(false);
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    if (demoState) {
      const demoChallenge = normalizeStoredChallenge(demoState.challenge, demoState.challenge.week);
      setChallenge(demoChallenge);
      setCompleted(Boolean(demoChallenge?.completed));
      setStats(normalizeChallengeStats(demoState.stats));
      setLoaded(true);
      return undefined;
    }
    (async () => {
      const weekKey = getWeekKey();
      const savedChallenge = normalizeStoredChallenge(await db.get("weekly-challenge"), weekKey);
      const savedStats = normalizeChallengeStats(await db.get("challenge-stats"));

      if (savedChallenge && savedChallenge.week === weekKey) {
        setChallenge(savedChallenge);
        setCompleted(savedChallenge.completed || false);
      } else {
        // Generate new challenge for this week
        const seed = weekKey.split("-").reduce((s, p) => s + (parseInt(p.replace("W", ""), 10) || 0), 0);
        const shuffled = seededShuffle(CHALLENGE_TEMPLATES, seed);
        const picked = shuffled[0] ?? CHALLENGE_TEMPLATES[0];
        if (!picked) return;
        const newChallenge = { ...picked, week: weekKey, completed: false };
        setChallenge(newChallenge);
        await db.set("weekly-challenge", newChallenge);

        // Check if the user missed last week
        if (savedStats.lastWeek && savedStats.lastWeek !== weekKey) {
          const [lastYear, lastWPart] = savedStats.lastWeek.split("-W");
          const [thisYear, thisWPart] = weekKey.split("-W");
          const lastNum = parseInt(lastWPart || "0");
          const thisNum = parseInt(thisWPart || "0");
          const sameYear = lastYear === thisYear;
          // Consecutive = same year & gap of 1, OR year-end wrap (W52/W53 → W01)
          const isConsecutive = (sameYear && thisNum - lastNum === 1) || (!sameYear && thisNum === 1 && lastNum >= 52);
          if (!isConsecutive) {
            savedStats.streak = 0; // Reset streak on missed week
          }
        }
      }
      setStats(savedStats);
      setLoaded(true);
    })();
  }, [demoState]);

  const handleCompletionToggle = async () => {
    if (!challenge || updating) return;
    const previousChallenge = challenge;
    const previousStats = normalizeChallengeStats(stats);
    const nextCompleted = !completed;
    const challengeWithoutSnapshot = { ...challenge };
    delete challengeWithoutSnapshot.completionSnapshot;
    const updatedChallenge: WeeklyChallenge = nextCompleted
      ? { ...challenge, completed: true, completionSnapshot: previousStats }
      : { ...challengeWithoutSnapshot, completed: false };
    const updatedStats = nextCompleted
      ? applyChallengeCompletion(previousStats, challenge)
      : challenge.completionSnapshot
        ? normalizeChallengeStats(challenge.completionSnapshot)
        : revertChallengeCompletion(previousStats, challenge);

    setUpdating(true);
    setChallenge(updatedChallenge);
    setCompleted(nextCompleted);
    setStats(updatedStats);

    try {
      if (!demoState) {
        await Promise.all([
          db.set("weekly-challenge", updatedChallenge),
          db.set("challenge-stats", updatedStats),
        ]);
      }
    } catch (error) {
      setChallenge(previousChallenge);
      setCompleted(completed);
      setStats(previousStats);
      log.error("weekly-focus", "Unable to update Weekly Focus completion", { error, nextCompleted });
      setUpdating(false);
      return;
    }

    if (nextCompleted && !demoState) {
      try {
        await unlockBadge("challenge_complete");
        if (updatedStats.streak >= 4) await unlockBadge("challenge_streak_4");
      } catch (error) {
        log.warn("weekly-focus", "Weekly Focus saved, but achievement unlock failed", { error });
      }
    }
    setUpdating(false);
  };

  if (!loaded || !challenge) return null;

  return (
    <section data-weekly-focus="true" aria-labelledby="home-weekly-focus-title">
      <div id="home-weekly-focus-title" style={{ fontSize: 13, fontWeight: 800, color: T.text.primary, marginBottom: 8 }}>
        Weekly Focus
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <div
          aria-hidden="true"
          style={{
            width: 32,
            height: 32,
            display: "grid",
            placeItems: "center",
            flexShrink: 0,
            borderRadius: T.radius.sm,
            background: completed ? T.status.greenDim : T.accent.primaryDim,
          }}
        >
          <UiGlyph glyph={challenge.emoji} size={16} color={completed ? T.status.green : T.accent.primary} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: T.text.primary, lineHeight: 1.3 }}>
            {titleCaseHeading(challenge.title)}
          </div>
          <p style={{ margin: "3px 0 0", fontSize: 10.5, color: T.text.secondary, lineHeight: 1.38 }}>{challenge.desc}</p>
          <div style={{ marginTop: 4, fontSize: 9, color: T.text.muted, textTransform: "capitalize" }}>
            {challenge.difficulty} effort
            {stats.totalCompleted > 0 ? ` · ${stats.totalCompleted} completed${stats.streak > 0 ? ` · ${stats.streak}-week streak` : ""}` : ""}
          </div>
        </div>
        <button
          type="button"
          aria-label={completed ? "Mark Weekly Focus Incomplete" : "Mark Weekly Focus Complete"}
          aria-pressed={completed}
          title={completed ? "Mark incomplete" : "Mark complete"}
          disabled={updating}
          onClick={handleCompletionToggle}
          style={{
            width: 40,
            minWidth: 40,
            height: 40,
            minHeight: 40,
            padding: 0,
            borderRadius: 99,
            border: `1px solid ${completed ? `${T.status.green}40` : T.border.default}`,
            background: completed ? T.status.greenDim : "transparent",
            color: completed ? T.status.green : T.text.secondary,
            display: "grid",
            placeItems: "center",
            cursor: updating ? "wait" : "pointer",
            boxShadow: "none",
            flexShrink: 0,
            opacity: updating ? 0.7 : 1,
          }}
        >
          <Check size={16} strokeWidth={completed ? 2.7 : 2.5} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
