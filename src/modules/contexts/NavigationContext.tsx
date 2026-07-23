import type { Dispatch,ReactNode,SetStateAction } from "react";
import React,{ createContext,useCallback,useContext,useEffect,useMemo,useRef,useState } from "react";
import type { AuditRecord } from "../../types/index.js";
import { log } from "../logger.js";
import { SETUP_SAMPLE_PREVIEW_KEY } from "../onboarding/samplePreview.js";
import { db } from "../utils.js";
import {
  createNavigationHistoryEntry,
  resolveNavigationHistoryEntry,
} from "./navigationHistoryState.js";
import { hydrateStorageWithRetry } from "./storageHydration.js";

export type AppTab =
  | "dashboard"
  | "cashflow"
  | "audit"
  | "portfolio"
  | "chat"
  | "settings"
  | "results"
  | "history"
  | "guide"
  | "input";

interface NavViewStateRecord {
  ts?: string | number | null;
  [key: string]: unknown;
}

export type NavViewState = AuditRecord | NavViewStateRecord;

interface NavigationContextValue {
  tab: AppTab;
  setTab: Dispatch<SetStateAction<AppTab>>;
  navTo: (newTab: AppTab, viewState?: NavViewState | null) => void;
  navState: NavViewStateRecord | null;
  clearNavState: () => void;
  syncTab: (newTab: AppTab) => void;
  swipeToTab: (direction: "left" | "right") => void;
  swipeAnimClass: string;
  setSwipeAnimClass: Dispatch<SetStateAction<string>>;
  resultsBackTarget: AppTab | null;
  setResultsBackTarget: Dispatch<SetStateAction<AppTab | null>>;
  setupReturnTab: AppTab | null;
  setSetupReturnTab: Dispatch<SetStateAction<AppTab | null>>;
  onboardingComplete: boolean;
  setOnboardingComplete: Dispatch<SetStateAction<boolean>>;
  rehydrateNavigation: () => Promise<void>;
  resetNavigationState: (nextTab?: AppTab) => void;
  showGuide: boolean;
  setShowGuide: Dispatch<SetStateAction<boolean>>;
  inputMounted: boolean;
  setInputMounted: Dispatch<SetStateAction<boolean>>;
  lastCenterTab: React.MutableRefObject<AppTab>;
  inputBackTarget: React.MutableRefObject<AppTab>;
  overlaySourceTab: AppTab | null;
  overlayBaseTab: AppTab | null;
  registerChatStreamAbort: (handler: (() => void) | null) => void;
  abortActiveChatStream: () => void;
  SWIPE_TAB_ORDER: readonly AppTab[];
}

interface NavigationProviderProps {
  children?: ReactNode;
}

const NavigationContext = createContext<NavigationContextValue | null>(null);
const OVERLAY_TABS: readonly AppTab[] = ["settings", "results", "history", "input"];

// ── Primary tab order ──
// Audit remains the focused run/history surface; Home occupies the center as the post-audit hub.
export const PRIMARY_TAB_ORDER = ["audit", "cashflow", "dashboard", "portfolio", "chat"] as const satisfies readonly AppTab[];
const SWIPE_TAB_ORDER: readonly AppTab[] = PRIMARY_TAB_ORDER;

export function NavigationProvider({ children }: NavigationProviderProps) {
  const [tab, setTab] = useState<AppTab>("dashboard");
  const [navState, setNavState] = useState<NavViewStateRecord | null>(null);
  const [resultsBackTarget, setResultsBackTarget] = useState<AppTab | null>(null);
  const [setupReturnTab, setSetupReturnTab] = useState<AppTab | null>(null);
  const [onboardingComplete, setOnboardingComplete] = useState(true); // true until proven otherwise
  const [showGuide, setShowGuide] = useState(false);
  const [inputMounted, setInputMounted] = useState(false);
  const [overlaySourceTab, setOverlaySourceTab] = useState<AppTab | null>(null);
  const [overlayBaseTab, setOverlayBaseTab] = useState<AppTab | null>(null);

  // We keep swipeAnimClass around for overlays that still use vertical/modal JS slides
  const [swipeAnimClass, setSwipeAnimClass] = useState("tab-transition");

  const lastCenterTab = useRef<AppTab>("dashboard");
  const inputBackTarget = useRef<AppTab>("audit");
  const chatStreamAbortRef = useRef<(() => void) | null>(null);
  const resultsBackTargetRef = useRef<AppTab | null>(null);
  const overlayBaseTabRef = useRef<AppTab | null>(null);
  const tabRef = useRef<AppTab>("dashboard");

  const rehydrateNavigation = useCallback(async () => {
    const [samplePreviewActive, obComplete, history] = await Promise.all([
      db.get(SETUP_SAMPLE_PREVIEW_KEY),
      db.get("onboarding-complete"),
      db.get("audit-history"),
    ]);

    if (samplePreviewActive) {
      await Promise.all([db.del(SETUP_SAMPLE_PREVIEW_KEY), db.del("onboarding-complete")]);
      setOnboardingComplete(false);
      return;
    }

    const hasHistory = Array.isArray(history) && history.length > 0 && !history[0]?.isDemoHistory;

    if (obComplete || hasHistory) {
      setOnboardingComplete(true);
      if (!obComplete) db.set("onboarding-complete", true);
    } else {
      setOnboardingComplete(false);
    }
  }, []);

  const resetNavigationState = useCallback((nextTab: AppTab = "dashboard") => {
    setTab(nextTab);
    setNavState(null);
    setResultsBackTarget(null);
    setSetupReturnTab(null);
    setShowGuide(false);
    setInputMounted(false);
    setOverlaySourceTab(null);
    setOverlayBaseTab(null);
    lastCenterTab.current = SWIPE_TAB_ORDER.includes(nextTab) ? nextTab : "dashboard";
    inputBackTarget.current = "dashboard";
    window.history.replaceState(createNavigationHistoryEntry(nextTab, null), "", "");
  }, []);

  // Onboarding initialization
  useEffect(() => {
    void hydrateStorageWithRetry(rehydrateNavigation).catch((error) => {
      void log.error("navigation", "Navigation state remained unavailable after hydration retries", error);
    });
  }, [rehydrateNavigation]);

  useEffect(() => {
    tabRef.current = tab;
  }, [tab]);

  useEffect(() => {
    resultsBackTargetRef.current = resultsBackTarget;
  }, [resultsBackTarget]);

  useEffect(() => {
    overlayBaseTabRef.current = overlayBaseTab;
  }, [overlayBaseTab]);

  const registerChatStreamAbort = useCallback((handler: (() => void) | null) => {
    chatStreamAbortRef.current = handler;
  }, []);

  const abortActiveChatStream = useCallback(() => {
    chatStreamAbortRef.current?.();
  }, []);

  const clearNavState = useCallback(() => {
    setNavState(null);
  }, []);

  const navTo = useCallback((newTab: AppTab, viewState: NavViewState | null = null) => {
    const prevTab = tabRef.current;
    let nextOverlaySourceTab: AppTab | null = null;
    let nextOverlayBaseTab: AppTab | null = null;
    // 1) Set state internally so UI bottom bar highlights instantly
    setTab(newTab);

    // 2) If it's a primary swipeable tab, instruct the DOM to physically scroll there
    if (SWIPE_TAB_ORDER.includes(newTab)) {
      const doScroll = () =>
        window.dispatchEvent(new CustomEvent("app-scroll-to-tab", { detail: newTab }));

      // When leaving an overlay the snap-container transitions from display:none → flex.
      // We must wait for React to re-render so container.clientWidth > 0 before scrolling.
      if (OVERLAY_TABS.includes(prevTab)) {
        requestAnimationFrame(() => requestAnimationFrame(doScroll));
      } else {
        doScroll();
      }
    }

    if (viewState !== undefined && viewState !== null) {
        window.dispatchEvent(new CustomEvent<NavViewState>("app-nav-viewing", { detail: viewState }));
    }

    const isAuxiliaryNavState =
      !!viewState &&
      typeof viewState === "object" &&
      !("parsed" in viewState) &&
      !("form" in viewState);
    setNavState(isAuxiliaryNavState ? (viewState as NavViewStateRecord) : null);

    if (OVERLAY_TABS.includes(newTab)) {
      const sourceCandidate =
        newTab === "results" && resultsBackTargetRef.current
          ? resultsBackTargetRef.current
          : prevTab;
      const resolvedBase = SWIPE_TAB_ORDER.includes(sourceCandidate)
        ? sourceCandidate
        : overlayBaseTabRef.current ?? lastCenterTab.current;
      const resolvedSource = sourceCandidate === newTab ? resolvedBase : sourceCandidate;
      nextOverlaySourceTab = resolvedSource;
      nextOverlayBaseTab = resolvedBase;
      setOverlaySourceTab(resolvedSource);
      setOverlayBaseTab(resolvedBase);
      overlayBaseTabRef.current = resolvedBase;
    } else {
      setOverlaySourceTab(null);
      setOverlayBaseTab(null);
      overlayBaseTabRef.current = null;
    }

    if (newTab !== "results") setResultsBackTarget(null);
    if (newTab === "input") setInputMounted(true);
    if (SWIPE_TAB_ORDER.includes(newTab)) lastCenterTab.current = newTab;
    if (newTab === "input") inputBackTarget.current = "dashboard";

    window.history.pushState(createNavigationHistoryEntry(newTab, viewState, {
      overlaySourceTab: nextOverlaySourceTab,
      overlayBaseTab: nextOverlayBaseTab,
    }), "", "");
  }, []);

  // SyncTab is purely for the IntersectionObserver to tell the state:
  // "Hey, the user physically scrolled here, light up this icon"
  const syncTab = useCallback((newTab: AppTab) => {
    setTab(prev => {
      if (prev === newTab) return prev;
      if (newTab === "input") setInputMounted(true);
      if (SWIPE_TAB_ORDER.includes(newTab)) lastCenterTab.current = newTab;
      setOverlaySourceTab(null);
      setOverlayBaseTab(null);
      setNavState(null);
      window.history.pushState(createNavigationHistoryEntry(newTab, null), "", "");
      return newTab;
    });
  }, []);

  // Backwards compatibility for components that might still call swipeToTab (replace with standard navTo later)
  const swipeToTab = useCallback((direction: "left" | "right") => {
    setTab(prev => {
      const effectiveTab = prev === "settings" ? lastCenterTab.current : prev;
      const idx = SWIPE_TAB_ORDER.indexOf(effectiveTab);
      if (idx === -1) return prev;
      let nextIdx = direction === "left" ? idx + 1 : idx - 1;
      if (nextIdx < 0 || nextIdx >= SWIPE_TAB_ORDER.length) return prev;
      const nextTab = SWIPE_TAB_ORDER[nextIdx] as AppTab;

      window.dispatchEvent(new CustomEvent("app-scroll-to-tab", { detail: nextTab }));
      if (nextTab === "input") setInputMounted(true);
      if (SWIPE_TAB_ORDER.includes(nextTab)) lastCenterTab.current = nextTab;
      window.history.pushState(createNavigationHistoryEntry(nextTab, null), "", "");
      return nextTab;
    });
  }, []);

  useEffect(() => {
    if (swipeAnimClass !== "tab-transition") {
      const timer = setTimeout(() => setSwipeAnimClass("tab-transition"), 350);
      return () => clearTimeout(timer);
    }
  }, [swipeAnimClass]);

  useEffect(() => {
    if ('scrollRestoration' in window.history) {
      window.history.scrollRestoration = 'manual';
    }
    const applyHistoryState = (historyState: unknown) => {
      const entry = resolveNavigationHistoryEntry(historyState);
      const current = window.history.state as Record<string, unknown> | null;
      if (
        !entry
        || current?.tab !== entry.tab
        || String(current?.viewStateKey || "") !== String(entry.viewStateKey || "")
      ) return;
      const nextTab = entry.tab;
      setTab(nextTab);
      tabRef.current = nextTab;
      setNavState(entry.viewState);
      if (entry.viewState) {
        window.dispatchEvent(new CustomEvent<NavViewState>("app-nav-viewing", { detail: entry.viewState }));
      }
      if (SWIPE_TAB_ORDER.includes(nextTab)) {
        lastCenterTab.current = nextTab;
        requestAnimationFrame(() => {
          window.dispatchEvent(new CustomEvent("app-scroll-to-tab", { detail: nextTab }));
        });
      }
      if (OVERLAY_TABS.includes(nextTab)) {
        const restoredBase = entry.overlayBaseTab && SWIPE_TAB_ORDER.includes(entry.overlayBaseTab)
          ? entry.overlayBaseTab
          : lastCenterTab.current;
        const restoredSource = entry.overlaySourceTab && entry.overlaySourceTab !== nextTab
          ? entry.overlaySourceTab
          : restoredBase;
        setOverlaySourceTab(restoredSource);
        setOverlayBaseTab(restoredBase);
        overlayBaseTabRef.current = restoredBase;
      } else {
        setOverlaySourceTab(null);
        setOverlayBaseTab(null);
        overlayBaseTabRef.current = null;
      }
      const restoredResultsBackTarget = nextTab === "results" &&
        (entry.overlaySourceTab === "dashboard" || entry.overlaySourceTab === "history")
        ? entry.overlaySourceTab
        : null;
      setResultsBackTarget(restoredResultsBackTarget);
      resultsBackTargetRef.current = restoredResultsBackTarget;
    };
    const initialHistoryState = window.history.state as Record<string, unknown> | null;
    const initialEntry = resolveNavigationHistoryEntry(initialHistoryState);
    if (initialEntry && SWIPE_TAB_ORDER.includes(initialEntry.tab)) {
      applyHistoryState(initialHistoryState);
    } else {
      // Non-primary screens depend on an in-memory source screen, payload, or
      // companion visibility flag. A document reload must close them instead
      // of restoring a stale sheet, result, guide, or input flow.
      window.history.replaceState(createNavigationHistoryEntry("dashboard", null), "", "");
    }

    const onPopState = (e: PopStateEvent) => {
      setNavState(null);
      applyHistoryState(e.state);
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
    };
  }, []);

  const value = useMemo<NavigationContextValue>(() => ({
    tab,
    setTab,
    navTo,
    navState,
    clearNavState,
    syncTab,
    swipeToTab,
    swipeAnimClass,
    setSwipeAnimClass,
    resultsBackTarget,
    setResultsBackTarget,
    setupReturnTab,
    setSetupReturnTab,
    onboardingComplete,
    setOnboardingComplete,
    rehydrateNavigation,
    resetNavigationState,
    showGuide,
    setShowGuide,
    inputMounted,
    setInputMounted,
    lastCenterTab,
    inputBackTarget,
    overlaySourceTab,
    overlayBaseTab,
    registerChatStreamAbort,
    abortActiveChatStream,
    SWIPE_TAB_ORDER,
  }), [
    tab,
    navTo,
    navState,
    clearNavState,
    syncTab,
    swipeToTab,
    swipeAnimClass,
    resultsBackTarget,
    setupReturnTab,
    onboardingComplete,
    rehydrateNavigation,
    resetNavigationState,
    showGuide,
    inputMounted,
    overlaySourceTab,
    overlayBaseTab,
    registerChatStreamAbort,
    abortActiveChatStream,
  ]);

  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>;
}

export const useNavigation = () => {
  const context = useContext(NavigationContext);
  if (!context) throw new Error("useNavigation must be used within a NavigationProvider");
  return context;
};
