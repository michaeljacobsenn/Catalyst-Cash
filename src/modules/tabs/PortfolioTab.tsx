  import React,{ Suspense,lazy,useEffect,useState,type Dispatch,type SetStateAction } from "react";
  import type { BankAccount,Card } from "../../types/index.js";
  import { T } from "../constants.js";
  import { ViewToggle } from "../ui.js";
const loadCardPortfolioTab = () => import("./CardPortfolioTab.js");
const loadCardWizardTab = () => import("./CardWizardTab.js");

const CardPortfolioTab = lazy(loadCardPortfolioTab);
const CardWizardTab = lazy(loadCardWizardTab);

type PortfolioView = "vault" | "bestCard" | "rewards";
const PORTFOLIO_VIEW_STORAGE_KEY = "portfolio-active-view";

interface PortfolioTabProps {
  onViewTransactions?: (() => void) | undefined;
  proEnabled?: boolean;
  privacyMode?: boolean;
  themeTick?: number;
}

interface SwitchPortfolioViewEvent extends Event {
  detail: PortfolioView;
}

interface ViewToggleProps {
  options: Array<{ id: PortfolioView; label: string }>;
  active: PortfolioView;
  onChange: Dispatch<SetStateAction<PortfolioView>> | ((value: PortfolioView) => void);
  variant?: "pill" | "underline";
}

interface CardPortfolioTabProps {
  onViewTransactions?: (() => void) | undefined;
  proEnabled?: boolean;
  embedded?: boolean;
  privacyMode?: boolean;
  themeTick?: number;
}

interface CardWizardTabProps {
  proEnabled?: boolean;
  embedded?: boolean;
  privacyMode?: boolean;
  mode?: "best-card" | "rewards";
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
        background: "rgba(255,255,255,0.04)",
        border: `1px solid ${T.border.subtle}`,
      }}
    />
  </div>
);

export default function PortfolioTab({ onViewTransactions, proEnabled = false, privacyMode = false, themeTick = 0 }: PortfolioTabProps) {
  const [activeView, setActiveView] = useState<PortfolioView>(() => {
    if (typeof window === "undefined") return "vault";
    const saved = window.localStorage.getItem(PORTFOLIO_VIEW_STORAGE_KEY);
    if (saved === "bestCard" || saved === "rewards" || saved === "vault") return saved;
    return "vault";
  });
  const _portfolioTypesAnchor: { cards?: Card[]; bankAccounts?: BankAccount[] } = {};
  void _portfolioTypesAnchor;

  // Catch the custom event to switch views programmatically
  React.useEffect(() => {
    const handleSwitch = (event: Event): void => {
      const customEvent = event as SwitchPortfolioViewEvent;
      if (customEvent.detail === "vault" || customEvent.detail === "bestCard" || customEvent.detail === "rewards") {
        setActiveView(customEvent.detail);
        window.localStorage.setItem(PORTFOLIO_VIEW_STORAGE_KEY, customEvent.detail);
      }
    };
    window.addEventListener("switch-portfolio-view", handleSwitch);
    return () => window.removeEventListener("switch-portfolio-view", handleSwitch);
  }, []);

  const handleViewChange = (nextView: PortfolioView) => {
    setActiveView(nextView);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(PORTFOLIO_VIEW_STORAGE_KEY, nextView);
    }
  };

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
            { id: "vault", label: "Vault" },
            { id: "bestCard", label: "Best Card" },
            { id: "rewards", label: "Rewards" },
          ]}
          active={activeView}
          onChange={handleViewChange}
          variant="underline"
        />
      </div>

      <div style={{ flex: 1, position: "relative", display: "flex", flexDirection: "column", minHeight: 0 }}>
        <div style={{ display: activeView === "vault" ? "flex" : "none", flex: 1, minHeight: 0 }}>
          <Suspense fallback={<PortfolioViewFallback />}>
            <TypedCardPortfolioTab onViewTransactions={onViewTransactions} proEnabled={proEnabled} embedded privacyMode={privacyMode} themeTick={themeTick} />
          </Suspense>
        </div>
        <div style={{ display: activeView === "bestCard" ? "flex" : "none", flex: 1, minHeight: 0, width: "100%" }}>
          <Suspense fallback={<PortfolioViewFallback />}>
            <TypedCardWizardTab proEnabled={proEnabled} embedded privacyMode={privacyMode} mode="best-card" />
          </Suspense>
        </div>
        <div style={{ display: activeView === "rewards" ? "flex" : "none", flex: 1, minHeight: 0, width: "100%" }}>
          <Suspense fallback={<PortfolioViewFallback />}>
            <TypedCardWizardTab proEnabled={proEnabled} embedded privacyMode={privacyMode} mode="rewards" />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
