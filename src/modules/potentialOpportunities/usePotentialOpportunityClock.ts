import { useEffect } from "react";

import type {
  PotentialOpportunityDisposition,
  PotentialOpportunitySnooze,
} from "./dismissals.js";

const MAX_PREFERENCE_TIMER_DELAY_MS = 24 * 60 * 60 * 1000;

export function usePotentialOpportunityClock({
  snoozes,
  dispositions,
  referenceTime,
  refreshReferenceClock,
  refreshSources,
}: {
  snoozes: PotentialOpportunitySnooze[];
  dispositions: PotentialOpportunityDisposition[];
  referenceTime: string;
  refreshReferenceClock: () => void;
  refreshSources: () => void;
}) {
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    let timer: number | undefined;
    const scheduleNextLocalMidnight = () => {
      const now = new Date();
      const nextDay = new Date(now);
      nextDay.setHours(24, 0, 1, 0);
      timer = window.setTimeout(() => {
        refreshReferenceClock();
        refreshSources();
        scheduleNextLocalMidnight();
      }, Math.max(1_000, nextDay.getTime() - now.getTime()));
    };
    scheduleNextLocalMidnight();
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [refreshReferenceClock, refreshSources]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const now = Date.now();
    const futurePreferenceTimes = [
      ...snoozes.map((record) => record.resumeAt),
      ...dispositions.map((record) => record.expiresAt),
    ]
      .map((value) => new Date(value).getTime())
      .filter((value) => Number.isFinite(value) && value > now);
    if (futurePreferenceTimes.length === 0) return undefined;
    const nextPreferenceTime = Math.min(...futurePreferenceTimes);
    const delay = Math.min(
      MAX_PREFERENCE_TIMER_DELAY_MS,
      Math.max(1_000, nextPreferenceTime - now + 50)
    );
    const timer = window.setTimeout(refreshReferenceClock, delay);
    return () => window.clearTimeout(timer);
  }, [dispositions, referenceTime, refreshReferenceClock, snoozes]);
}
