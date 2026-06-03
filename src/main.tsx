  import { Suspense,lazy } from "react";
  import { createRoot } from "react-dom/client";
  import ErrorBoundary from "./modules/ErrorBoundary.js";
  import { AuditProvider } from "./modules/contexts/AuditContext.js";
  import { BudgetDemoBridge } from "./modules/contexts/BudgetDemoBridge.js";
  import { BudgetProvider } from "./modules/contexts/BudgetContext.js";
  import { NavigationProvider } from "./modules/contexts/NavigationContext.js";
  import { PortfolioProvider } from "./modules/contexts/PortfolioContext.js";
  import { SecurityProvider } from "./modules/contexts/SecurityContext.js";
  import { SettingsProvider } from "./modules/contexts/SettingsContext.js";
  import { ToastProvider } from "./modules/Toast.js";

// Warm cached Over-The-Air configurations without making the boot entry carry
// catalog validation and payload-injection code.
void import("./modules/ota.js")
  .then(({ injectCachedOTA }) => injectCachedOTA())
  .catch(() => {});

// Capacitor core — boots native plugins when running on iOS.
// On web (vite dev server) this is a no-op.

const App = lazy(() => import("./App.js"));
const BOOT_BG = "#050812";
const BOOT_CARD = "#0B111C";
const BOOT_BORDER = "rgba(166, 184, 216, 0.17)";
const BOOT_SEPARATOR_TOP = "rgba(67, 241, 154, 0.34)";
const BOOT_SEPARATOR_BOTTOM = "rgba(155, 108, 255, 0.34)";
const BOOT_TEXT = "#F1F7FF";
const BOOT_SECONDARY = "#AEBBD1";
const BOOT_BAR = "linear-gradient(90deg, #9B6CFF, #43F19A)";

const BootFallback = () => (
  <div
    role="status"
    aria-label="Opening Catalyst Cash"
    style={{
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      height: "100dvh",
      background: BOOT_BG,
      position: "relative",
      overflow: "hidden",
      padding: 32,
      fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      width: "100%",
      maxHeight: "100dvh",
      boxSizing: "border-box",
    }}
  >
    <style>{`
@keyframes launchBar { 0% { transform: translateX(-62%); } 100% { transform: translateX(116%); } }
    `}</style>
    <div
      style={{
        width: "min(320px, 78vw)",
        borderRadius: 0,
        border: "none",
        borderTop: `1px solid ${BOOT_SEPARATOR_TOP}`,
        borderBottom: `1px solid ${BOOT_SEPARATOR_BOTTOM}`,
        background: "transparent",
        boxShadow: "none",
        padding: "26px 4px 24px",
        display: "grid",
        justifyItems: "center",
        gap: 16,
        transform: "translateZ(0)",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          width: 66,
          height: 66,
          borderRadius: 18,
          border: `1px solid ${BOOT_BORDER}`,
          background: BOOT_CARD,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
          boxShadow: "none",
          boxSizing: "border-box",
        }}
      >
        <img
          src="/icon-512.png"
          alt=""
          aria-hidden="true"
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            display: "block",
          }}
        />
      </div>
      <div style={{ textAlign: "center" }}>
        <div
          style={{
            fontSize: 18,
            fontWeight: 900,
            letterSpacing: 0,
            color: BOOT_TEXT,
            lineHeight: 1.1,
          }}
        >
          Catalyst Cash
        </div>
        <div
          style={{
            marginTop: 6,
            fontSize: 12,
            fontWeight: 700,
            color: BOOT_SECONDARY,
            lineHeight: 1.35,
          }}
        >
          Opening your private workspace
        </div>
      </div>
      <div
        aria-hidden="true"
        style={{
          width: "100%",
          height: 5,
          borderRadius: 999,
          background: "rgba(255,255,255,0.08)",
          overflow: "hidden",
          marginTop: 2,
        }}
      >
        <div
          style={{
            width: "56%",
            height: "100%",
            borderRadius: 999,
            background: BOOT_BAR,
            animation: "launchBar 1.45s ease-in-out infinite",
            willChange: "transform",
          }}
        />
      </div>
    </div>
  </div>
);

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element #root was not found");
}

document.documentElement.style.background = BOOT_BG;
document.documentElement.style.colorScheme = "dark";
document.documentElement.style.setProperty("--cc-bg-base", BOOT_BG);
if (document.body) {
  document.body.style.background = BOOT_BG;
  document.body.style.margin = "0";
}
rootElement.style.background = BOOT_BG;

const root = createRoot(rootElement);
root.render(
  <ErrorBoundary name="App">
    <ToastProvider>
      <SettingsProvider>
        <SecurityProvider>
          <PortfolioProvider>
            <BudgetProvider>
              <NavigationProvider>
                <AuditProvider>
                  <BudgetDemoBridge>
                    <Suspense fallback={<BootFallback />}>
                      <App />
                    </Suspense>
                  </BudgetDemoBridge>
                </AuditProvider>
              </NavigationProvider>
            </BudgetProvider>
          </PortfolioProvider>
        </SecurityProvider>
      </SettingsProvider>
    </ToastProvider>
  </ErrorBoundary>
);

// Splash is now dismissed from App.jsx after React has painted the loading screen.
