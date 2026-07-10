import { lazy, Suspense, type ReactNode } from "react";
import type { LucideIcon } from "../icons";
import { Bot, EyeOff, Lock, MapPin, ShieldCheck, X } from "../icons";
import { T } from "../constants.js";
import UiGlyph from "../UiGlyph.js";
import { GlobalStyles } from "../ui.js";

const LazyTrustSummarySheet = lazy(() => import("../trust/TrustSummarySheet.js"));

interface SimulatedNotification {
  title: string;
  body: string;
  store: string;
}

interface ConsentModalProps {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void> | void;
}

export function TabFallback() {
  return (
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
}

export function OfflineBanner() {
  return (
    <div
      style={{
        background: T.status.amberDim,
        borderBottom: `1px solid ${T.status.amber}30`,
        padding: "8px 16px",
        textAlign: "center",
        color: T.status.amber,
        flexShrink: 0,
      }}
    >
      <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "center", gap: 2, maxWidth: 720 }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 700, fontFamily: T.font.mono }}>
          <UiGlyph glyph="⚡" size={12} color={T.status.amber} />
          Offline mode
        </span>
        <span style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.45 }}>
          Your local records still open. Audits, Ask AI, live sync, and cloud restore resume when you reconnect.
        </span>
      </div>
    </div>
  );
}

export function AiConsentModal({ open, onCancel, onConfirm }: ConsentModalProps) {
  if (!open) return null;
  const consentRows: Array<{ icon: LucideIcon; title: string; body: string; tone: string }> = [
    {
      icon: Bot,
      title: "Sent only after consent",
      body: "Your question plus minimized balances, merchants, bills, renewals, goals, preferences, and recent audit context.",
      tone: T.accent.emerald,
    },
    {
      icon: ShieldCheck,
      title: "Handled through Catalyst",
      body: "OpenAI receives requests through Catalyst Cash's backend proxy with the smallest useful context.",
      tone: T.status.blue,
    },
    {
      icon: EyeOff,
      title: "Left out or redacted",
      body: "Private account identifiers, access credentials, and sensitive number patterns stay out of the prompt.",
      tone: T.status.amber,
    },
  ];

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100,
        background: "rgba(4, 7, 12, 0.72)",
        backdropFilter: "blur(10px) saturate(1.08)",
        WebkitBackdropFilter: "blur(10px) saturate(1.08)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "18px max(16px, env(safe-area-inset-left)) max(18px, env(safe-area-inset-bottom))",
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 390,
          background: "rgba(9, 14, 24, 0.96)",
          borderRadius: 22,
          border: `1px solid ${T.border.subtle}`,
          padding: 0,
          boxShadow: "0 18px 54px rgba(0,0,0,0.34)",
          overflow: "hidden",
        }}
      >
        <div style={{ padding: "20px 20px 16px", borderBottom: `1px solid ${T.border.subtle}` }}>
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 14 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
              <div
                aria-hidden="true"
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 14,
                  display: "grid",
                  placeItems: "center",
                  color: T.accent.emerald,
                  background: T.accent.emeraldDim,
                  border: `1px solid ${T.accent.emeraldSoft}`,
                  flexShrink: 0,
                }}
              >
                <Lock size={18} strokeWidth={2} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 19, fontWeight: 850, color: T.text.primary, letterSpacing: "-0.01em" }}>AI Data Consent</div>
                <div style={{ fontSize: 12, color: T.text.dim, fontFamily: T.font.mono, marginTop: 3 }}>Permission before AI analysis</div>
              </div>
            </div>
            <button
              type="button"
              onClick={onCancel}
              aria-label="Close AI Data Consent"
              style={{
                width: 34,
                minWidth: 34,
                height: 34,
                minHeight: 34,
                borderRadius: 12,
                border: `1px solid ${T.border.subtle}`,
                background: "rgba(255,255,255,0.02)",
                color: T.text.secondary,
                display: "grid",
                placeItems: "center",
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              <X size={16} />
            </button>
          </div>
          <p style={{ fontSize: 13, color: T.text.secondary, lineHeight: 1.55, margin: "16px 0 0" }}>
            Catalyst asks first before an audit, Ask AI, or AI merchant lookup sends financial context to OpenAI.
          </p>
        </div>

        <div style={{ padding: "16px 20px 18px" }}>
          <div style={{ display: "grid", gap: 12, marginBottom: 16 }}>
            {consentRows.map(({ icon: Icon, title, body, tone }) => (
              <div key={title} style={{ display: "grid", gridTemplateColumns: "30px 1fr", gap: 12, alignItems: "start" }}>
                <div
                  aria-hidden="true"
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: 11,
                    display: "grid",
                    placeItems: "center",
                    color: tone,
                    background: `${tone}12`,
                    border: `1px solid ${tone}22`,
                  }}
                >
                  <Icon size={15} strokeWidth={2} />
                </div>
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 800, color: T.text.primary, marginBottom: 3 }}>{title}</div>
                  <div style={{ fontSize: 12.5, color: T.text.secondary, lineHeight: 1.45 }}>{body}</div>
                </div>
              </div>
            ))}
          </div>

          <div style={{ marginBottom: 16 }}>
            <Suspense fallback={null}>
              <LazyTrustSummarySheet surface="ai-consent" compact />
            </Suspense>
          </div>

          <div
            style={{
              borderTop: `1px solid ${T.border.subtle}`,
              paddingTop: 14,
              marginBottom: 18,
              fontSize: 12,
              color: T.text.dim,
              lineHeight: 1.45,
            }}
          >
            We do not sell your personal data. AI providers must protect the data they process for Catalyst.
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.1fr)", gap: 10 }}>
            <button type="button"
              onClick={onCancel}
              style={{
                minHeight: 46,
                borderRadius: 15,
                border: `1px solid ${T.border.default}`,
                background: "rgba(255,255,255,0.02)",
                color: T.text.secondary,
                fontWeight: 800,
                cursor: "pointer",
                fontSize: 13,
              }}
            >
              Keep Local
            </button>
            <button type="button"
              onClick={() => void onConfirm()}
              style={{
                minHeight: 46,
                borderRadius: 15,
                border: `1px solid ${T.accent.emeraldSoft}`,
                background: T.accent.emeraldDim,
                color: T.accent.emerald,
                fontWeight: 850,
                cursor: "pointer",
                fontSize: 13,
              }}
            >
              I Agree
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function FactoryResetMask({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        background: T.bg.base,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        animation: "fadeIn 0.3s ease-out forwards",
      }}
    >
      <div
        className="spin"
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          border: `3px solid ${T.border.default}`,
          borderTopColor: T.accent.primary,
        }}
      />
      <p
        style={{
          marginTop: 24,
          fontSize: 13,
          color: T.text.secondary,
          fontWeight: 600,
          fontFamily: T.font.mono,
          letterSpacing: "0.05em",
        }}
      >
        SECURELY ERASING...
      </p>
    </div>
  );
}

export function SimulatedNotificationBanner({
  notification,
  onDismiss,
}: {
  notification: SimulatedNotification | null;
  onDismiss: () => void;
}) {
  if (!notification) return null;
  const isCardRec = notification.body.includes("% back");
  return (
    <>
      <style>{`
        @keyframes slideDownNotif {
          from { opacity: 0; transform: translateY(-16px) scale(0.97); }
          to   { opacity: 1; transform: translateY(0) scale(1); }
        }
      `}</style>
      <div
        style={{
          position: "fixed",
          top: "calc(env(safe-area-inset-top, 44px) + 8px)",
          left: 12,
          right: 12,
          zIndex: 9999,
          background: T.bg.card,
          borderRadius: 20,
          padding: "14px 16px",
          display: "flex",
          alignItems: "center",
          gap: 12,
          boxShadow: T.shadow.elevated,
          border: `1px solid ${T.border.subtle}`,
          backdropFilter: "blur(16px)",
          WebkitBackdropFilter: "blur(16px)",
          animation: "slideDownNotif 0.38s cubic-bezier(0.16,1,0.3,1) both",
          cursor: "pointer",
        }}
        onClick={onDismiss}
        role="alert"
        aria-live="assertive"
      >
        {/* App icon pill */}
        <div
          style={{
            width: 44,
            height: 44,
            borderRadius: 13,
            background: T.bg.elevated,
            border: `1px solid ${T.border.default}`,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <MapPin size={22} color={T.accent.primary} strokeWidth={2.3} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 3 }}>
            <span style={{ fontSize: 13, fontWeight: 800, color: T.text.primary, letterSpacing: "-0.01em" }}>
              {notification.title}
            </span>
            <span style={{ fontSize: 10, color: T.text.dim, fontFamily: T.font.mono, flexShrink: 0, marginLeft: 8 }}>NOW</span>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: isCardRec ? T.accent.primary : T.text.secondary, lineHeight: 1.4, fontWeight: isCardRec ? 700 : 400 }}>
            {notification.body}
          </p>
        </div>
      </div>
    </>
  );
}

type LoadingScreenThemeMode = "system" | "light" | "dark";

interface LoadingScreenProps {
  themeMode?: LoadingScreenThemeMode;
}

export function LoadingScreen({ themeMode = "system" }: LoadingScreenProps = {}) {
  const systemPrefersLight =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: light)").matches;
  const prefersLight = themeMode === "light" || (themeMode === "system" && systemPrefersLight);
  const palette = prefersLight
    ? {
        base: "#f6f8fc",
        card: "#ffffff",
        elevated: "#edf2f8",
        border: "rgba(144, 155, 175, 0.22)",
        separatorTop: "rgba(41, 149, 106, 0.30)",
        separatorBottom: "rgba(123, 105, 216, 0.30)",
        text: "#121826",
        secondary: "#68758a",
        shadow: "none",
      }
    : {
        base: T.bg.base,
        card: T.bg.card,
        elevated: T.bg.elevated,
        border: T.border.default,
        separatorTop: "rgba(67, 241, 154, 0.34)",
        separatorBottom: "rgba(155, 108, 255, 0.34)",
        text: T.text.primary,
        secondary: T.text.secondary,
        shadow: "none",
      };
  return (
    <div
      role="status"
      aria-label="Opening Catalyst Cash"
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        height: "100dvh",
        background: palette.base,
        position: "relative",
        overflow: "hidden",
        padding: "32px",
        width: "100%",
        maxHeight: "100dvh",
        boxSizing: "border-box",
      }}
    >
      <GlobalStyles />
      <style>{`
@keyframes launchBar { 0% { transform: translateX(-62%); } 100% { transform: translateX(116%); } }
      `}</style>
      <div
        style={{
          width: "min(320px, 78vw)",
          borderRadius: 0,
          border: "none",
          borderTop: `1px solid ${palette.separatorTop}`,
          borderBottom: `1px solid ${palette.separatorBottom}`,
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
            border: `1px solid ${palette.border}`,
            background: palette.card,
            color: palette.text,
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
              color: palette.text,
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
              color: palette.secondary,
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
            background: prefersLight ? "rgba(130, 144, 168, 0.16)" : "rgba(255,255,255,0.08)",
            overflow: "hidden",
            marginTop: 2,
          }}
        >
          <div
            style={{
              width: "56%",
              height: "100%",
              borderRadius: 999,
              background: `linear-gradient(90deg, ${T.accent.primary}, ${T.accent.emerald})`,
              animation: "launchBar 1.45s ease-in-out infinite",
              willChange: "transform",
            }}
          />
        </div>
      </div>
    </div>
  );
}

export function AppFrame({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        width: "100%",
        height: "100dvh",
      maxWidth: 800,
      margin: "0 auto",
      background: T.bg.base,
      position: "relative",
      display: "flex",
      flexDirection: "column",
      fontFamily: T.font.sans,
        overflow: "hidden",
      }}
    >
      <GlobalStyles />
      {children}
    </div>
  );
}
