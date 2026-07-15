// WEEKLY FOCUS — one small, measurable action at a time
import { useEffect, useState } from "react";
import { unlockBadge } from "../badges.js";
import { T } from "../constants.js";
import UiGlyph from "../UiGlyph.js";
import { titleCaseHeading } from "../textCase.js";
import { db } from "../utils.js";
import { Check } from "../icons";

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
  return template ? { ...template, week: weekKey, completed: Boolean(stored.completed) } : null;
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

  const handleComplete = async () => {
    if (!challenge || completed) return;
    const updatedChallenge = { ...challenge, completed: true };
    setChallenge(updatedChallenge);
    setCompleted(true);
    if (demoState) {
      setStats(normalizeChallengeStats({
        totalCompleted: stats.totalCompleted + 1,
        streak: stats.streak + 1,
        totalPoints: stats.totalPoints + challenge.points,
        lastWeek: challenge.week,
      }));
      return;
    }
    await db.set("weekly-challenge", updatedChallenge);

    const newStats = normalizeChallengeStats({
      totalCompleted: stats.totalCompleted + 1,
      streak: stats.streak + 1,
      totalPoints: stats.totalPoints + challenge.points,
      lastWeek: challenge.week,
    });
    setStats(newStats);
    await db.set("challenge-stats", newStats);

    // Unlock badges
    await unlockBadge("challenge_complete");
    if (newStats.streak >= 4) await unlockBadge("challenge_streak_4");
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
        {!completed ? (
          <button
            type="button"
            aria-label="Mark Weekly Focus Complete"
            title="Mark complete"
            onClick={handleComplete}
            style={{
              width: 40,
              minWidth: 40,
              height: 40,
              minHeight: 40,
              padding: 0,
              borderRadius: 99,
              border: `1px solid ${T.border.default}`,
              background: "transparent",
              color: T.text.secondary,
              display: "grid",
              placeItems: "center",
              cursor: "pointer",
              boxShadow: "none",
              flexShrink: 0,
            }}
          >
            <Check size={16} strokeWidth={2.5} aria-hidden="true" />
          </button>
        ) : (
          <span
            aria-label="Weekly Focus Complete"
            style={{
              width: 40,
              minWidth: 40,
              height: 40,
              borderRadius: 99,
              background: T.status.greenDim,
              color: T.status.green,
              display: "grid",
              placeItems: "center",
              flexShrink: 0,
            }}
          >
            <Check size={16} strokeWidth={2.7} aria-hidden="true" />
          </span>
        )}
      </div>
    </section>
  );
}
