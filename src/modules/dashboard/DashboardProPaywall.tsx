import { Capacitor } from "@capacitor/core";
import { lazy, Suspense } from "react";

import { T } from "../constants.js";
import ErrorBoundary from "../ErrorBoundary.js";

const LazyProPaywall = lazy(() => import("../tabs/ProPaywall.js"));

interface DashboardProPaywallProps {
  onClose: () => void;
  source?: string;
}

function PaywallStatusOverlay({
  mode,
  onClose,
}: DashboardProPaywallProps & { mode: "loading" | "error" }) {
  const isWeb = !Capacitor.isNativePlatform();
  const isError = mode === "error";

  return (
    <div
      role={isError ? "alertdialog" : "status"}
      aria-modal={isError ? "true" : undefined}
      aria-label={isError ? "Pro upgrade unavailable" : "Opening Pro"}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 99999,
        display: "grid",
        placeItems: "end center",
        padding: "20px 16px calc(env(safe-area-inset-bottom, 16px) + 16px)",
        background: "rgba(0, 0, 0, 0.72)",
        backdropFilter: "blur(14px)",
        WebkitBackdropFilter: "blur(14px)",
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 480,
          padding: "20px",
          borderRadius: T.radius.lg,
          border: `1px solid ${isError ? `${T.status.red}40` : T.border.subtle}`,
          background: T.bg.card,
          boxShadow: T.shadow.lg,
        }}
      >
        <div style={{ color: isError ? T.status.red : T.accent.primary, fontSize: 14, fontWeight: 850 }}>
          {isError ? "Couldn’t Open Pro" : "Opening Pro…"}
        </div>
        <div style={{ marginTop: 7, color: T.text.secondary, fontSize: 11.5, lineHeight: 1.5 }}>
          {isError
            ? isWeb
              ? "No purchase was started. Refresh and try again, or open Catalyst Cash on iPhone to review current App Store pricing."
              : "No purchase was started. Close this message and try opening Pro again."
            : "Loading the current Pro options and purchase availability."}
        </div>
        <button
          type="button"
          onClick={onClose}
          style={{
            width: "100%",
            minHeight: 44,
            marginTop: 16,
            borderRadius: T.radius.md,
            border: `1px solid ${T.border.default}`,
            background: "transparent",
            color: T.text.primary,
            fontSize: 12,
            fontWeight: 800,
            cursor: "pointer",
          }}
        >
          Close
        </button>
      </div>
    </div>
  );
}

export default function DashboardProPaywall({ onClose, source = "dashboard" }: DashboardProPaywallProps) {
  return (
    <ErrorBoundary name="Pro Upgrade" fallback={<PaywallStatusOverlay mode="error" onClose={onClose} />}>
      <Suspense fallback={<PaywallStatusOverlay mode="loading" onClose={onClose} />}>
        <LazyProPaywall onClose={onClose} source={source} />
      </Suspense>
    </ErrorBoundary>
  );
}
