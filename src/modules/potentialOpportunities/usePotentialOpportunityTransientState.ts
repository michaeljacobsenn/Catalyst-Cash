import { useCallback, useEffect, useState } from "react";

import type { PotentialOpportunityItem } from "./model.js";

const UNDO_WINDOW_MS = 8_000;
const RESTORED_PIN_MAX_MS = 30_000;

export function usePotentialOpportunityTransientState(preferenceError: string | null) {
  const [recentlySnoozedItem, setRecentlySnoozedItem] = useState<PotentialOpportunityItem | null>(null);
  const [recentlyNotRelevantItem, setRecentlyNotRelevantItem] = useState<PotentialOpportunityItem | null>(null);
  const [pinnedSourceKey, setPinnedSourceKey] = useState<string | null>(null);

  useEffect(() => {
    if (!recentlySnoozedItem || preferenceError || typeof window === "undefined") return undefined;
    const timer = window.setTimeout(() => setRecentlySnoozedItem(null), UNDO_WINDOW_MS);
    return () => window.clearTimeout(timer);
  }, [preferenceError, recentlySnoozedItem]);

  useEffect(() => {
    if (!recentlyNotRelevantItem || preferenceError || typeof window === "undefined") return undefined;
    const timer = window.setTimeout(() => setRecentlyNotRelevantItem(null), UNDO_WINDOW_MS);
    return () => window.clearTimeout(timer);
  }, [preferenceError, recentlyNotRelevantItem]);

  useEffect(() => {
    if (!pinnedSourceKey || typeof window === "undefined") return undefined;
    const pinnedKey = pinnedSourceKey;
    const clearPinnedKey = () => {
      setPinnedSourceKey((currentKey) => currentKey === pinnedKey ? null : currentKey);
    };
    const timer = window.setTimeout(clearPinnedKey, RESTORED_PIN_MAX_MS);
    const onTabChange = (event: Event) => {
      const nextTab = (event as CustomEvent<unknown>).detail;
      if (nextTab !== "dashboard" && nextTab !== "home") clearPinnedKey();
    };
    const onVisibilityChange = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") clearPinnedKey();
    };
    window.addEventListener("app-scroll-to-tab", onTabChange);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("app-scroll-to-tab", onTabChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [pinnedSourceKey]);

  const consumeRestoredOpportunityPin = useCallback((sourceKey: string) => {
    setPinnedSourceKey((currentKey) => currentKey === sourceKey ? null : currentKey);
  }, []);

  return {
    recentlySnoozedItem,
    recentlyNotRelevantItem,
    pinnedSourceKey,
    setRecentlySnoozedItem,
    setRecentlyNotRelevantItem,
    setPinnedSourceKey,
    consumeRestoredOpportunityPin,
  };
}
