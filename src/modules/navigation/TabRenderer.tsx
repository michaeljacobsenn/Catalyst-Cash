  import { Suspense,lazy,useEffect,useState } from "react";
  import { useReducedMotion } from "framer-motion";
  import { T } from "../constants.js";
  import type { AppTab,NavViewState } from "../contexts/NavigationContext.js";
  import type { ToastApi } from "../Toast.js";
  import { ErrorBoundary } from "../ui.js";
const loadDashboardTab = () => import("../tabs/DashboardTab.js");
const loadAIChatTab = () => import("../tabs/AIChatTab.js");
const loadCashflowTab = () => import("../tabs/CashflowTab.js");
const loadPortfolioTab = () => import("../tabs/PortfolioTab.js");
const loadAuditTab = () => import("../tabs/AuditTab.js");
const loadPortfolioVaultTab = () => Promise.all([
  loadPortfolioTab(),
  import("../tabs/CardPortfolioTab.js"),
]);

const DashboardTab = lazy(loadDashboardTab);
const AIChatTab = lazy(loadAIChatTab);
const CashflowTab = lazy(loadCashflowTab);
const PortfolioTab = lazy(loadPortfolioTab);
const AuditTab = lazy(loadAuditTab);

export function preloadTab(tab: AppTab) {
  switch (tab) {
    case "dashboard":
      return loadDashboardTab();
    case "chat":
      return loadAIChatTab();
    case "cashflow":
      return loadCashflowTab();
    case "portfolio":
      return loadPortfolioVaultTab();
    case "audit":
      return loadAuditTab();
    default:
      return Promise.resolve();
  }
}

const TabFallback = () => (
  <div className="skeleton-loader" style={{ padding: "20px 16px" }}>
    <div className="skeleton-block" style={{ height: 48, borderRadius: 14 }} />
    <div className="skeleton-block" style={{ height: 120, borderRadius: 16 }} />
    <div style={{ display: "flex", gap: 10 }}>
      <div className="skeleton-block" style={{ height: 80, flex: 1, borderRadius: 14 }} />
      <div className="skeleton-block" style={{ height: 80, flex: 1, borderRadius: 14 }} />
    </div>
    <div className="skeleton-block" style={{ height: 64, borderRadius: 14 }} />
  </div>
);

interface TabRendererProps {
  SWIPE_TAB_ORDER: readonly AppTab[];
  activeTab: AppTab;
  themeTick?: number;
  proEnabled: boolean;
  privacyMode: boolean;
  toast: ToastApi;
  navTo: (newTab: AppTab, viewState?: NavViewState | null) => void;
  handleRefreshDashboard: () => Promise<void>;
  handleDemoAudit: () => Promise<void>;
  handleConnectAccount: () => Promise<void>;
  setTransactionFeedTab: (tab: AppTab | null) => void;
  chatInitialPrompt: string | null;
  setChatInitialPrompt: (prompt: string | null) => void;
  onPageScroll: (event: React.UIEvent<HTMLDivElement>, tab: AppTab) => void;
}

export default function TabRenderer({
  SWIPE_TAB_ORDER,
  activeTab,
  themeTick = 0,
  proEnabled,
  privacyMode,
  toast,
  navTo,
  handleRefreshDashboard,
  handleDemoAudit,
  handleConnectAccount,
  setTransactionFeedTab,
  chatInitialPrompt,
  setChatInitialPrompt,
  onPageScroll,
}: TabRendererProps) {
  const prefersReducedMotion = useReducedMotion();
  const [mountedTabs, setMountedTabs] = useState<Set<AppTab>>(() => new Set(["dashboard", activeTab]));

  useEffect(() => {
    setMountedTabs((prev) => {
      if (prev.has(activeTab)) return prev;
      const next = new Set(prev);
      next.add(activeTab);
      return next;
    });
  }, [activeTab]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;

    const warmup = () => {
      void Promise.allSettled([
        loadCashflowTab(),
        loadPortfolioVaultTab(),
        loadAIChatTab(),
        loadAuditTab(),
      ]);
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
    <>
      {SWIPE_TAB_ORDER.map((t) => {
        const isActive = activeTab === t;
        const shouldMount = isActive || mountedTabs.has(t);
        return (
        <div
          key={t}
          className="snap-page"
          data-tabid={t}
          aria-hidden={!isActive}
          style={{
            display: isActive ? "flex" : "none",
            overflowY: t === "chat" ? "hidden" : "auto",
            background: t === "chat" ? T.bg.base : undefined,
            contain: "layout paint style",
            pointerEvents: isActive ? "auto" : "none",
          }}
          onScroll={(event) => onPageScroll(event, t)}
        >
          <div
            style={{
              minHeight: "100%",
              opacity: isActive ? 1 : 0,
              transform: "translateY(0)",
              transition: prefersReducedMotion ? "none" : "opacity 120ms ease-out, transform 120ms ease-out",
              willChange: prefersReducedMotion ? undefined : "opacity, transform",
            }}
          >
            <ErrorBoundary name="Dashboard">
              <Suspense fallback={<TabFallback />}>
                {t === "dashboard" && shouldMount && (
                  <DashboardTab
                    themeTick={themeTick}
                    proEnabled={proEnabled}
                    onRefreshDashboard={handleRefreshDashboard}
                    onDemoAudit={handleDemoAudit}
                    onViewTransactions={() => setTransactionFeedTab(t)}
                    onDiscussWithCFO={(prompt: string) => {
                      window.sessionStorage?.setItem("catalyst:pending-ai-prompt", prompt);
                      setChatInitialPrompt(prompt);
                      navTo("chat", { initialPrompt: prompt } as NavViewState);
                      window.setTimeout(() => {
                        window.dispatchEvent(new CustomEvent("catalyst:ask-ai-prompt", { detail: prompt }));
                      }, 0);
                    }}
                  />
                )}
              </Suspense>
            </ErrorBoundary>

            <ErrorBoundary name="AI Chat">
              <Suspense fallback={<TabFallback />}>
                {t === "chat" && shouldMount && (
                  <AIChatTab
                    themeTick={themeTick}
                    proEnabled={proEnabled}
                    privacyMode={privacyMode}
                    initialPrompt={chatInitialPrompt}
                    clearInitialPrompt={() => setChatInitialPrompt(null)}
                    onBack={() => {
                      navTo("dashboard");
                    }}
                    embedded
                  />
                )}
              </Suspense>
            </ErrorBoundary>

            <ErrorBoundary name="Cashflow">
              <Suspense fallback={<TabFallback />}>
                {t === "cashflow" && shouldMount && (
                  <CashflowTab themeTick={themeTick} onRunAudit={handleDemoAudit} onDemoAudit={handleDemoAudit} toast={toast} proEnabled={proEnabled} privacyMode={privacyMode} />
                )}
              </Suspense>
            </ErrorBoundary>

            <ErrorBoundary name="Portfolio">
              <Suspense fallback={<TabFallback />}>
                {t === "portfolio" && shouldMount && (
                  <PortfolioTab themeTick={themeTick} onViewTransactions={() => setTransactionFeedTab(t)} onConnectPlaid={handleConnectAccount} onDemoAudit={handleDemoAudit} proEnabled={proEnabled} privacyMode={privacyMode} />
                )}
              </Suspense>
            </ErrorBoundary>

            <ErrorBoundary name="Audit">
              <Suspense fallback={<TabFallback />}>
                {t === "audit" && shouldMount && (
                  <AuditTab themeTick={themeTick} proEnabled={proEnabled} privacyMode={privacyMode} toast={toast} onDemoAudit={handleDemoAudit} />
                )}
              </Suspense>
            </ErrorBoundary>
          </div>
        </div>
      )})}
    </>
  );
}
