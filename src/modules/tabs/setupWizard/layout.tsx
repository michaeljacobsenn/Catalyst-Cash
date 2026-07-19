import { useEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from "react";
import { T } from "../../constants.js";
import "./layout.css";

export const WIZARD_ACTION_DOCK_HEIGHT = 68;
export const WIZARD_ACTION_DOCK_CLEARANCE = 24;

export interface WizardPageMetaView {
  eyebrow?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  stepLabel?: ReactNode;
  badge?: ReactNode;
  badgeTone?: "required" | "optional" | "complete" | "quick";
  pathLabel?: ReactNode;
  saveState?: "idle" | "saving" | "saved" | "error";
  currentStep: number;
  totalSteps: number;
}

export const WizardShell = ({ children }: { children: ReactNode }) => (
  <div
    className="wizard-shell"
    style={{
      "--wizard-focus-color": T.accent.primary,
      "--wizard-action-dock-clearance": `${WIZARD_ACTION_DOCK_CLEARANCE}px`,
      position: "fixed",
      inset: 0,
      zIndex: 200,
      background: T.bg.base,
      display: "flex",
      flexDirection: "column",
      width: "100%",
      maxWidth: "100vw",
      minWidth: 0,
      fontFamily: T.font.sans,
      overflow: "hidden",
      color: T.text.primary,
      transition: "opacity 0.3s ease-in-out",
      opacity: 1,
    } as CSSProperties}
  >
    {children}
    <div style={{ height: "env(safe-area-inset-bottom, 16px)", flexShrink: 0 }} />
  </div>
);

export const WizardProgress = ({ currentStep, totalSteps }: { currentStep: number; totalSteps: number }) => (
  <div
    aria-label={`Stage ${currentStep + 1} of ${totalSteps}`}
    role="progressbar"
    aria-valuemin={1}
    aria-valuemax={totalSteps}
    aria-valuenow={currentStep + 1}
    style={{ display: "grid", gridTemplateColumns: `repeat(${totalSteps}, minmax(0, 1fr))`, gap: 5 }}
  >
    {Array.from({ length: totalSteps }, (_, index) => {
      const active = index <= currentStep;
      return (
        <span
          key={index}
          aria-hidden="true"
          style={{
            height: 4,
            borderRadius: 99,
            background: active ? T.accent.primary : T.bg.surface,
            border: `1px solid ${active ? T.accent.primary : T.border.subtle}`,
          }}
        />
      );
    })}
  </div>
);

export const WizardPageHeader = ({
  eyebrow = "Catalyst Cash Setup",
  title,
  subtitle,
  stepLabel,
  badge,
  badgeTone = "required",
  pathLabel,
  saveState,
  currentStep,
  totalSteps,
}: WizardPageMetaView) => {
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, [title]);
  const badgeColor =
    badgeTone === "optional" ? T.text.secondary : badgeTone === "complete" ? T.status.green : badgeTone === "quick" ? T.accent.emerald : T.accent.primary;
  const badgeBg =
    badgeTone === "optional" ? T.bg.surface : badgeTone === "complete" ? T.status.greenDim : badgeTone === "quick" ? T.accent.emeraldDim : T.accent.primaryDim;
  const saveLabel = saveState === "saving"
    ? "Saving…"
    : saveState === "saved"
      ? "Saved on This Device"
      : saveState === "error"
        ? "Changes Not Saved"
        : saveState === "idle"
          ? "Autosaves on This Device"
          : null;
  const saveColor = saveState === "error" ? T.status.red : saveState === "saved" ? T.status.green : T.text.dim;
  return (
    <div className="wizard-page-header" style={{ display: "grid", width: "100%", minWidth: 0, gap: 12 }}>
      <div className="wizard-page-header-row" style={{ display: "flex", width: "100%", minWidth: 0, alignItems: "flex-start", justifyContent: "space-between", gap: 18 }}>
        <div style={{ flex: "1 1 0", width: "auto", maxWidth: "100%", minWidth: 0, overflow: "hidden" }}>
          <div
            className="wizard-header-eyebrow"
            style={{
              fontSize: 10,
              fontWeight: 850,
              color: T.text.dim,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              fontFamily: T.font.mono,
              marginBottom: 5,
            }}
          >
            {eyebrow}
          </div>
          <h1
            ref={titleRef}
            tabIndex={-1}
            className="wizard-header-title"
            style={{
              margin: 0,
              fontSize: 28,
              fontWeight: 900,
              color: T.text.primary,
              lineHeight: 1.08,
              letterSpacing: 0,
              outline: "none",
            }}
          >
            {title}
          </h1>
          {subtitle ? <p className="wizard-header-subtitle" style={{ margin: "7px 0 0", maxWidth: 620, fontSize: 13, color: T.text.secondary, lineHeight: 1.5 }}>{subtitle}</p> : null}
        </div>
        <div className="wizard-header-meta" style={{ flex: "0 1 auto", maxWidth: "42%", minWidth: 0, display: "grid", justifyItems: "end", gap: 7 }}>
          {stepLabel ? (
            <div className="wizard-header-step" style={{ fontSize: 11, color: T.text.dim, fontFamily: T.font.mono, letterSpacing: "0.06em", textTransform: "uppercase" }}>
              {stepLabel}
            </div>
          ) : null}
          {badge ? (
            <div
              className="wizard-header-badge"
              style={{
                padding: "6px 10px",
                borderRadius: 999,
                background: badgeBg,
                border: `1px solid ${T.border.subtle}`,
                color: badgeColor,
                fontSize: 10,
                fontWeight: 850,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                fontFamily: T.font.mono,
              }}
            >
              {badge}
            </div>
          ) : null}
        </div>
      </div>
      <WizardProgress currentStep={currentStep} totalSteps={totalSteps} />
      {pathLabel || saveLabel ? (
        <div className="wizard-header-status-row" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, minHeight: 16 }}>
          {saveLabel ? (
            <span
              aria-live="polite"
              role={saveState === "error" ? "alert" : "status"}
              style={{ color: saveColor, fontSize: 10.5, fontWeight: 700, lineHeight: 1.3 }}
            >
              {saveLabel}
            </span>
          ) : <span />}
          {pathLabel ? (
            <span style={{ color: T.text.dim, fontSize: 10.5, fontFamily: T.font.mono, letterSpacing: "0.04em", textTransform: "uppercase", textAlign: "right" }}>
              {pathLabel}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

export const WizardTopBar = ({ children }: { children: ReactNode }) => (
  <header
    className="wizard-top-bar"
    style={{
      flexShrink: 0,
      width: "100%",
      padding: "calc(env(safe-area-inset-top, 0px) + 16px) 20px 15px",
      background: "transparent",
      borderBottom: `1px solid ${T.border.subtle}`,
      boxSizing: "border-box",
    }}
  >
    <div style={{ width: "100%", maxWidth: 860, minWidth: 0, margin: "0 auto" }}>{children}</div>
  </header>
);

export const WizardContent = ({
  children,
  scrollRef,
}: {
  children: ReactNode;
  scrollRef?: RefObject<HTMLDivElement | null>;
}) => (
  <main
    ref={scrollRef}
    className="wizard-content"
    style={{
      flex: 1,
      minHeight: 0,
      minWidth: 0,
      width: "100%",
      overflowY: "auto",
      overscrollBehaviorY: "contain",
      WebkitOverflowScrolling: "touch",
      marginBottom: `calc(${WIZARD_ACTION_DOCK_HEIGHT}px + var(--cc-keyboard-overlap, 0px))`,
      padding: `20px 20px calc(${WIZARD_ACTION_DOCK_CLEARANCE}px + env(safe-area-inset-bottom, 0px))`,
      scrollPaddingTop: 14,
      scrollPaddingBottom: `calc(${WIZARD_ACTION_DOCK_CLEARANCE}px + env(safe-area-inset-bottom, 0px))`,
      boxSizing: "border-box",
    }}
  >
    <div className="wizard-content-inner" style={{ width: "100%", maxWidth: 860, minWidth: 0, margin: "0 auto" }}>{children}</div>
  </main>
);
