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
const BOOT_BG = "#0C121B";

const BootFallback = () => (
  <div
    style={{
      minHeight: "100vh",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      background: `radial-gradient(circle at 50% 34%, rgba(109,142,217,.12), transparent 34%), ${BOOT_BG}`,
      color: "#f8fafc",
      fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      padding: 32,
    }}
  >
    <style>{`
      @keyframes bootPulse { 0%, 100% { opacity: .72; transform: scale(.985); } 50% { opacity: 1; transform: scale(1); } }
      @keyframes bootBar { 0% { transform: translateX(-72%); } 100% { transform: translateX(112%); } }
    `}</style>
    <div
      style={{
        width: "min(310px, 78vw)",
        borderRadius: 30,
        border: "1px solid rgba(116, 129, 154, 0.22)",
        background: "linear-gradient(160deg, #121a27, #151f30)",
        boxShadow: "0 28px 80px rgba(0,0,0,.32)",
        padding: "26px 24px 22px",
        display: "grid",
        justifyItems: "center",
        gap: 14,
        transform: "translateZ(0)",
      }}
    >
      <div
        style={{
          width: 66,
          height: 66,
          borderRadius: 22,
          border: "1px solid rgba(109,142,217,.32)",
          background: "#121a27",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          animation: "bootPulse 1.7s ease-in-out infinite",
          willChange: "transform, opacity",
          overflow: "hidden",
          boxShadow: "0 16px 38px rgba(109,142,217,.16)",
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
        <div style={{ fontSize: 18, fontWeight: 900, letterSpacing: "-0.02em", lineHeight: 1.1 }}>Catalyst Cash</div>
        <div style={{ marginTop: 6, fontSize: 12, fontWeight: 700, color: "#aab5c7", lineHeight: 1.35 }}>
          Preparing your private workspace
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
            background: "linear-gradient(90deg, #6D8ED9, #48EEA5)",
            animation: "bootBar 1.45s ease-in-out infinite",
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
