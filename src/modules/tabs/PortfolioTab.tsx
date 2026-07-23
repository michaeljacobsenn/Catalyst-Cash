  import React,{ Suspense,lazy,useEffect,useState,type Dispatch,type SetStateAction } from "react";
  import { T } from "../constants.js";
import { useNavigation } from "../contexts/NavigationContext.js";
import { BadgePercent, FileText, Gift, Vault } from "../icons";
import { ViewToggle } from "../ui.js";
import TransactionFeed from "./TransactionFeed.js";
const loadCardPortfolioTab = () => import("./CardPortfolioTab.js");
const loadCardWizardTab = () => import("./CardWizardTab.js");

const CardPortfolioTab = lazy(loadCardPortfolioTab);
const CardWizardTab = lazy(loadCardWizardTab);

type PortfolioView = "vault" | "bestCard" | "rewards" | "ledger";
const LEGACY_PORTFOLIO_VIEW_STORAGE_KEY = "portfolio-active-view";

function isPortfolioView(value: unknown): value is PortfolioView {
  return value === "vault" || value === "bestCard" || value === "rewards" || value === "ledger";
}

function preloadPortfolioView(view: PortfolioView) {
  if (view === "vault") return loadCardPortfolioTab();
  if (view === "ledger") return Promise.resolve();
  return loadCardWizardTab();
}

interface PortfolioTabProps {
  onViewTransactions?: (() => void) | undefined;
  onConnectPlaid?: (() => Promise<void>) | undefined;
  onDemoAudit?: (() => void) | undefined;
  proEnabled?: boolean;
  privacyMode?: boolean;
  themeTick?: number;
}

interface SwitchPortfolioViewEvent extends Event {
  detail: PortfolioView;
}

interface ViewToggleProps {
  options: Array<{ id: PortfolioView; label: string; icon?: React.ComponentType<{ size?: number; strokeWidth?: number }> }>;
  active: PortfolioView;
  onChange: Dispatch<SetStateAction<PortfolioView>> | ((value: PortfolioView) => void);
  variant?: "pill" | "underline";
}

interface CardPortfolioTabProps {
  proEnabled?: boolean;
  embedded?: boolean;
  privacyMode?: boolean;
  themeTick?: number;
  onDemoAudit?: (() => void) | undefined;
}

interface CardWizardTabProps {
  proEnabled?: boolean;
  embedded?: boolean;
  privacyMode?: boolean;
  mode?: "best-card" | "rewards";
  onDemoAudit?: (() => void) | undefined;
}

interface PortfolioNavigationRequest {
  portfolioView?: PortfolioView;
  setupHighlight?: unknown;
  savingsAccountIds?: unknown;
  welcomeBonusFocus?: { bonusId: string; nonce: string | number } | null;
}

const TypedViewToggle = ViewToggle as unknown as (props: ViewToggleProps) => React.ReactNode;
const TypedCardPortfolioTab = CardPortfolioTab as unknown as (props: CardPortfolioTabProps) => React.ReactNode;
const TypedCardWizardTab = CardWizardTab as unknown as (props: CardWizardTabProps) => React.ReactNode;

const PortfolioViewFallback = () => (
  <div style={{ width: "100%", padding: "20px 16px" }}>
    <div
      style={{
        height: 88,
        borderRadius: 20,
        background: "#ffffff0a",
        border: `1px solid ${T.border.subtle}`,
      }}
    />
  </div>
);

export default function PortfolioTab({ onConnectPlaid, onDemoAudit, proEnabled = false, privacyMode = false, themeTick = 0 }: PortfolioTabProps) {
  const [activeView, setActiveView] = useState<PortfolioView>("vault");
  const [mountedViews, setMountedViews] = useState<Set<PortfolioView>>(() => new Set(["vault"]));
  const { navState, clearNavState } = useNavigation();

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(LEGACY_PORTFOLIO_VIEW_STORAGE_KEY);
  }, []);

  // Catch the custom event to switch views programmatically
  useEffect(() => {
    const handleSwitch = (event: Event): void => {
      if (isPortfolioView((event as SwitchPortfolioViewEvent).detail)) {
        setActiveView((event as SwitchPortfolioViewEvent).detail);
      }
    };
    window.addEventListener("switch-portfolio-view", handleSwitch);
    return () => window.removeEventListener("switch-portfolio-view", handleSwitch);
  }, []);

  useEffect(() => {
    const requestedView = (navState as PortfolioNavigationRequest | null | undefined)?.portfolioView;
    if (!isPortfolioView(requestedView)) return;
    void preloadPortfolioView(requestedView);
    setActiveView(requestedView);
    if (requestedView !== "ledger" && !(navState as PortfolioNavigationRequest | null | undefined)?.setupHighlight) {
      clearNavState();
    }
  }, [clearNavState, navState]);

  const handleViewChange = (nextView: PortfolioView) => {
    void preloadPortfolioView(nextView);
    setActiveView(nextView);
  };

  useEffect(() => {
    setMountedViews((prev) => {
      if (prev.has(activeView)) return prev;
      const next = new Set(prev);
      next.add(activeView);
      return next;
    });
  }, [activeView]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const warmup = () => {
      void Promise.allSettled([loadCardPortfolioTab(), loadCardWizardTab()]);
    };
    const idleId =
      typeof window.requestIdleCallback === "function"
        ? window.requestIdleCallback(warmup, { timeout: 1200 })
        : window.setTimeout(warmup, 180);

    return () => {
      if (typeof idleId !== "number" && typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idleId);
        return;
      }
      window.clearTimeout(idleId as number);
    };
  }, []);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", position: "relative" }}>
      <div
        style={{
          padding: "4px 16px 0 16px",
          background: "transparent",
          display: "flex",
          justifyContent: "flex-start",
          flexShrink: 0,
        }}
      >
        <TypedViewToggle
          options={[
            { id: "vault", label: "Vault", icon: Vault },
            { id: "bestCard", label: "Best Card", icon: BadgePercent },
            { id: "rewards", label: "Rewards", icon: Gift },
            { id: "ledger", label: "Ledger", icon: FileText },
          ]}
          active={activeView}
          onChange={handleViewChange}
          variant="underline"
        />
      </div>

      <div style={{ flex: 1, position: "relative", display: "flex", flexDirection: "column", minHeight: 0 }}>
        <div style={{ display: activeView === "vault" ? "flex" : "none", flex: 1, minHeight: 0 }}>
          <Suspense fallback={<PortfolioViewFallback />}>
            {(activeView === "vault" || mountedViews.has("vault")) && (
              <TypedCardPortfolioTab proEnabled={proEnabled} embedded privacyMode={privacyMode} themeTick={themeTick} onDemoAudit={onDemoAudit} />
            )}
          </Suspense>
        </div>
        <div style={{ display: activeView === "bestCard" ? "flex" : "none", flex: 1, minHeight: 0, width: "100%" }}>
          <Suspense fallback={<PortfolioViewFallback />}>
            {(activeView === "bestCard" || mountedViews.has("bestCard")) && (
              <TypedCardWizardTab proEnabled={proEnabled} embedded privacyMode={privacyMode} mode="best-card" onDemoAudit={onDemoAudit} />
            )}
          </Suspense>
        </div>
        <div style={{ display: activeView === "rewards" ? "flex" : "none", flex: 1, minHeight: 0, width: "100%" }}>
          <Suspense fallback={<PortfolioViewFallback />}>
            {(activeView === "rewards" || mountedViews.has("rewards")) && (
              <TypedCardWizardTab
                proEnabled={proEnabled}
                embedded
                privacyMode={privacyMode}
                mode="rewards"
                onDemoAudit={onDemoAudit}
              />
            )}
          </Suspense>
        </div>
        <div style={{ display: activeView === "ledger" ? "flex" : "none", flex: 1, minHeight: 0, width: "100%" }}>
          <Suspense fallback={<PortfolioViewFallback />}>
            {(activeView === "ledger" || mountedViews.has("ledger")) && (
              <TransactionFeed
                proEnabled={proEnabled}
                embedded
                {...(onConnectPlaid ? { onConnectPlaid } : {})}
                onDemoAudit={onDemoAudit}
                active={activeView === "ledger"}
                onClose={() => handleViewChange("vault")}
              />
            )}
          </Suspense>
        </div>
      </div>
    </div>
  );
}
