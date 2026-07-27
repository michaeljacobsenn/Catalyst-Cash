import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from "react";
import { createPortal } from "react-dom";
import { T } from "../../constants.js";
import { ArrowLeft, ArrowRight } from "../../icons.js";

export const WIZ_SPACE = { fieldGap: 14, labelGap: 6, hintGap: 6, sectionGap: 24, groupGap: 10 } as const;

export interface WizBtnProps {
  children?: ReactNode;
  onClick?: ButtonHTMLAttributes<HTMLButtonElement>["onClick"];
  type?: ButtonHTMLAttributes<HTMLButtonElement>["type"];
  variant?: "primary" | "secondary" | "ghost" | "skip";
  disabled?: boolean;
  style?: CSSProperties;
  iconStart?: ReactNode;
  iconEnd?: ReactNode;
}

function flattenButtonLabel(children: ReactNode): { label: ReactNode; leadingArrow: boolean; trailingArrow: boolean } {
  if (typeof children !== "string") return { label: children, leadingArrow: false, trailingArrow: false };
  const leadingArrow = /^[\s←]/.test(children);
  const trailingArrow = /[→]\s*$/.test(children);
  const label = children.replace(/[←→]/g, "").trim();
  return { label, leadingArrow, trailingArrow };
}

export const WizBtn = ({
  children,
  onClick,
  type = "button",
  variant = "primary",
  disabled = false,
  style = {},
  iconStart,
  iconEnd,
}: WizBtnProps) => {
  const { label, leadingArrow, trailingArrow } = flattenButtonLabel(children);
  const resolvedIconStart = iconStart || (leadingArrow ? <ArrowLeft aria-hidden="true" size={16} /> : null);
  const resolvedIconEnd = iconEnd || (trailingArrow ? <ArrowRight aria-hidden="true" size={16} /> : null);
  const base = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 48,
    padding: "12px 18px",
    borderRadius: 12,
    fontWeight: 800,
    fontSize: 13,
    lineHeight: 1.2,
    cursor: disabled ? "not-allowed" : "pointer",
    border: "none",
    transition: "background .18s ease, border-color .18s ease, color .18s ease, opacity .18s ease, transform .18s ease",
    opacity: 1,
    fontFamily: T.font.sans,
    whiteSpace: "nowrap",
    WebkitTapHighlightColor: "transparent",
  };
  const variants = {
    primary: {
      background: T.accent.primaryDeep,
      color: T.accent.onPrimary,
      border: `1px solid ${T.accent.primarySoft}`,
      boxShadow: T.shadow.sm,
    },
    secondary: {
      background: T.bg.card,
      color: T.text.primary,
      border: `1px solid ${T.border.default}`,
      boxShadow: "none",
    },
    ghost: { background: "transparent", color: T.accent.primary, border: "none" },
    skip: { background: "transparent", color: T.text.secondary, border: "none", fontSize: 12, padding: "8px 10px", minHeight: 44 },
  };
  const disabledStyle = disabled
    ? {
        background: T.bg.elevated,
        color: T.text.secondary,
        border: `1px solid ${T.border.subtle}`,
        boxShadow: "none",
      }
    : {};
  return (
    <button
      className="wiz-btn"
      type={type}
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      style={{ ...base, ...variants[variant], ...style, ...disabledStyle }}
    >
      {resolvedIconStart ? <span style={{ display: "inline-flex", lineHeight: 0 }}>{resolvedIconStart}</span> : null}
      {label}
      {resolvedIconEnd ? <span style={{ display: "inline-flex", lineHeight: 0 }}>{resolvedIconEnd}</span> : null}
    </button>
  );
};

export const WizardActions = ({
  onBack,
  onNext,
  onSkip,
  onSecondary,
  nextLabel = "Next",
  secondaryLabel = "Continue",
  nextDisabled = false,
  secondaryDisabled = false,
  backDisabled = false,
  showBack = true,
  showNextArrow = true,
}: {
  onBack?: () => void;
  onNext: () => void;
  onSkip?: () => void;
  onSecondary?: () => void;
  nextLabel?: string;
  secondaryLabel?: string;
  nextDisabled?: boolean;
  secondaryDisabled?: boolean;
  backDisabled?: boolean;
  showBack?: boolean;
  showNextArrow?: boolean;
}) => {
  const dock = <nav
    className="wizard-action-dock"
    aria-label="Setup navigation"
    style={{
      position: "fixed",
      right: 0,
      bottom: "var(--cc-keyboard-overlap, 0px)",
      left: 0,
      zIndex: 220,
      padding: "10px max(20px, env(safe-area-inset-right, 0px)) max(10px, env(safe-area-inset-bottom, 0px)) max(20px, env(safe-area-inset-left, 0px))",
      background: T.bg.navGlass,
      borderTop: `1px solid ${T.border.default}`,
      backdropFilter: "blur(18px)",
      WebkitBackdropFilter: "blur(18px)",
      boxSizing: "border-box",
    }}
  >
    <div
      className="wizard-action-dock-inner"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        width: "100%",
        maxWidth: 860,
        minHeight: 48,
        margin: "0 auto",
      }}
    >
      <div className="wizard-action-leading" style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
        {showBack ? (
          <WizBtn variant="ghost" onClick={onBack} disabled={backDisabled} iconStart={<ArrowLeft aria-hidden="true" size={16} />} style={{ flex: "0 0 auto", minWidth: 84 }}>
            Back
          </WizBtn>
        ) : null}
        {onSkip && showBack ? (
          <WizBtn variant="skip" onClick={onSkip}>
            Skip
          </WizBtn>
        ) : null}
      </div>
      <div className="wizard-action-trailing" style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8, minWidth: 0, flex: "1 1 auto" }}>
        {onSecondary ? (
          <WizBtn
            variant="secondary"
            onClick={onSecondary}
            disabled={secondaryDisabled}
            style={{ flex: "0 1 auto", minWidth: 104 }}
          >
            {secondaryLabel}
          </WizBtn>
        ) : null}
        <WizBtn onClick={onNext} disabled={nextDisabled} iconEnd={showNextArrow ? <ArrowRight aria-hidden="true" size={16} /> : null} style={{ flex: "0 1 auto", minWidth: 132 }}>
          {nextLabel}
        </WizBtn>
      </div>
    </div>
  </nav>;

  return typeof document === "undefined" ? dock : createPortal(dock, document.body);
};

export const WizardPageLead = ({ eyebrow, title, children }: { eyebrow?: ReactNode; title: ReactNode; children?: ReactNode }) => (
  <div style={{ marginBottom: WIZ_SPACE.sectionGap, padding: "2px 0 0" }}>
    {eyebrow ? (
      <div style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, letterSpacing: "0.1em", textTransform: "uppercase", fontFamily: T.font.mono, marginBottom: 6 }}>
        {eyebrow}
      </div>
    ) : null}
    <h2 style={{ margin: 0, fontSize: 28, lineHeight: 1.1, fontWeight: 900, color: T.text.primary, letterSpacing: 0 }}>{title}</h2>
    {children ? <div style={{ marginTop: 8, fontSize: 13, lineHeight: 1.5, color: T.text.secondary }}>{children}</div> : null}
  </div>
);

export const WizardCallout = ({
  children,
  tone = "info",
  style = {},
}: {
  children: ReactNode;
  tone?: "info" | "success" | "warning" | "danger";
  style?: CSSProperties;
}) => {
  const color = tone === "success" ? T.status.green : tone === "warning" ? T.status.amber : tone === "danger" ? T.status.red : T.accent.primary;
  return (
    <div
      style={{
        marginBottom: WIZ_SPACE.sectionGap,
        padding: "13px 0 14px",
        borderRadius: 0,
        background: "transparent",
        border: "none",
        borderTop: `1px solid ${color}32`,
        borderBottom: `1px solid ${T.border.subtle}`,
        color: T.text.secondary,
        lineHeight: 1.45,
        boxSizing: "border-box",
        ...style,
      }}
    >
      {children}
    </div>
  );
};

export const WizardActionRow = ({ children, style = {} }: { children: ReactNode; style?: CSSProperties }) => (
  <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", ...style }}>{children}</div>
);
