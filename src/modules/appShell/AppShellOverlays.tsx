import type { ReactNode } from "react";
import { MapPin } from "../icons";
import { T } from "../constants.js";
import UiGlyph from "../UiGlyph.js";
import { GlobalStyles } from "../ui.js";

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
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100,
        background: "rgba(4, 7, 12, 0.78)",
        backdropFilter: "blur(14px) saturate(1.15)",
        WebkitBackdropFilter: "blur(14px) saturate(1.15)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 360,
          background: T.bg.card,
          borderRadius: T.radius.xl,
          border: `1px solid ${T.border.subtle}`,
          padding: 24,
          boxShadow: T.shadow.elevated,
        }}
      >
        <div style={{ fontSize: 18, fontWeight: 850, marginBottom: 8, color: T.text.primary, letterSpacing: "-0.01em" }}>AI Data Consent</div>
        <p style={{ fontSize: 13, color: T.text.secondary, lineHeight: 1.55, margin: "0 0 14px" }}>
          Catalyst needs your permission before any audit, Ask AI, or AI merchant lookup sends financial context to OpenAI.
        </p>
        <div
          style={{
            display: "grid",
            gap: 8,
            marginBottom: 18,
            padding: "12px 12px",
            borderRadius: T.radius.lg,
            border: `1px solid ${T.border.subtle}`,
            background: T.bg.elevated,
          }}
        >
          {[
            "Sent only after consent: your question plus minimized balances, merchants, bills, renewals, goals, preferences, and recent audit context.",
            "Recipient: OpenAI through Catalyst Cash's backend proxy.",
            "Left out or redacted: private account identifiers, access credentials, and sensitive number patterns.",
          ].map((item) => (
            <div key={item} style={{ display: "grid", gridTemplateColumns: "6px 1fr", gap: 9, alignItems: "start" }}>
              <span style={{ width: 6, height: 6, borderRadius: 99, background: T.accent.primary, marginTop: 7 }} />
              <span style={{ fontSize: 12.5, color: T.text.secondary, lineHeight: 1.45 }}>{item}</span>
            </div>
          ))}
        </div>
        <p style={{ fontSize: 12, color: T.text.muted, lineHeight: 1.45, margin: "0 0 20px" }}>
          We do not sell your personal data, and AI providers must protect the data they process for Catalyst.
        </p>
        <div style={{ display: "flex", gap: 10 }}>
          <button type="button"
            onClick={onCancel}
            style={{
              flex: 1,
              padding: 14,
              borderRadius: T.radius.lg,
              border: `1px solid ${T.border.default}`,
              background: "transparent",
              color: T.text.secondary,
              fontWeight: 700,
              cursor: "pointer",
              fontSize: 14,
            }}
          >
            Cancel
          </button>
          <button type="button"
            onClick={() => void onConfirm()}
            style={{
              flex: 1,
              padding: 14,
              borderRadius: T.radius.lg,
              border: `1px solid ${T.accent.primary}24`,
              background: `${T.accent.primary}14`,
              color: T.accent.primary,
              fontWeight: 800,
              cursor: "pointer",
              fontSize: 14,
            }}
          >
            I Agree
          </button>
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

export function LoadingScreen() {
  const prefersLight =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: light)").matches;
  const palette = prefersLight
    ? {
        base: "#f6f8fc",
        card: "#ffffff",
        elevated: "#edf2f8",
        border: "rgba(144, 155, 175, 0.28)",
        text: "#121826",
        secondary: "#68758a",
        shadow: "0 28px 80px rgba(65, 78, 102, 0.16)",
      }
    : {
        base: T.bg.base,
        card: T.bg.card,
        elevated: T.bg.elevated,
        border: T.border.default,
        text: T.text.primary,
        secondary: T.text.secondary,
        shadow: "0 28px 80px rgba(0,0,0,.32)",
      };
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        height: "100dvh",
        background: `radial-gradient(circle at 50% 34%, ${T.accent.primary}12, transparent 32%), ${palette.base}`,
        position: "relative",
        overflow: "hidden",
        padding: "32px",
      }}
    >
      <GlobalStyles />
      <style>{`
@keyframes launchPulse { 0%, 100% { opacity: .72; transform: scale(.985); } 50% { opacity: 1; transform: scale(1); } }
@keyframes launchBar { 0% { transform: translateX(-72%); } 100% { transform: translateX(112%); } }
      `}</style>
      <div
        style={{
          width: "min(310px, 78vw)",
          borderRadius: 30,
          border: `1px solid ${palette.border}`,
          background: `linear-gradient(160deg, ${palette.card}, ${palette.elevated})`,
          boxShadow: palette.shadow,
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
            border: `1px solid ${T.accent.primary}32`,
            background: palette.card,
            color: palette.text,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            animation: "launchPulse 1.7s ease-in-out infinite",
            willChange: "transform, opacity",
            overflow: "hidden",
            boxShadow: prefersLight
              ? "0 14px 34px rgba(65, 78, 102, 0.12)"
              : `0 16px 38px ${T.accent.primary}18`,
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
            Preparing your private workspace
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
