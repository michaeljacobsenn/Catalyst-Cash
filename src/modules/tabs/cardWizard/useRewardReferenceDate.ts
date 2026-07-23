import { useCallback, useEffect, useMemo, useState } from "react";

function nextLocalMidnightDelay(now = new Date()) {
  const next = new Date(now);
  next.setHours(24, 0, 1, 0);
  return Math.max(1_000, next.getTime() - now.getTime());
}

export function useRewardReferenceDate(demoDate?: string | null) {
  const [liveReferenceTime, setLiveReferenceTime] = useState(() => new Date());
  const refreshLiveDate = useCallback(() => {
    setLiveReferenceTime(new Date());
  }, []);

  useEffect(() => {
    if (demoDate || typeof window === "undefined") return undefined;
    let timer: number | undefined;
    const scheduleMidnight = () => {
      timer = window.setTimeout(() => {
        refreshLiveDate();
        scheduleMidnight();
      }, nextLocalMidnightDelay());
    };
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") refreshLiveDate();
    };
    scheduleMidnight();
    window.addEventListener("focus", refreshLiveDate);
    window.addEventListener("pageshow", refreshLiveDate);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener("focus", refreshLiveDate);
      window.removeEventListener("pageshow", refreshLiveDate);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [demoDate, refreshLiveDate]);

  return useMemo(() => {
    return demoDate ? new Date(`${demoDate}T12:00:00`) : liveReferenceTime;
  }, [demoDate, liveReferenceTime]);
}
