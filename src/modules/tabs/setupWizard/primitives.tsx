import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ChangeEvent, type ReactNode, type RefObject } from "react";
import { T } from "../../constants.js";
import { CURRENCIES } from "../../currency.js";
import { ArrowLeft, ArrowRight, ChevronDown } from "../../icons.js";
import SearchableSelect from "../../SearchableSelect.js";

export const WIZ_SPACE = { fieldGap: 14, labelGap: 6, hintGap: 6, sectionGap: 24, groupGap: 10 } as const;

export function currencySymbol(code: string | null | undefined): string {
  return CURRENCIES.find((currency) => currency.code === (code || "USD"))?.symbol || "$";
}

export function displayNumberValue(value: string | number | null | undefined): string | number {
  if (value == null || String(value).trim() === "0") return "";
  return value;
}

export interface SelectOption {
  value: string | number;
  label: string;
}

export interface WizBtnProps {
  children?: ReactNode;
  onClick?: ButtonHTMLAttributes<HTMLButtonElement>["onClick"];
  type?: ButtonHTMLAttributes<HTMLButtonElement>["type"];
  variant?: "primary" | "ghost" | "skip";
  disabled?: boolean;
  style?: CSSProperties;
  iconStart?: ReactNode;
  iconEnd?: ReactNode;
}

export interface WizFieldProps {
  label: ReactNode;
  hint?: ReactNode;
  children?: ReactNode;
}

export const WizFieldStack = ({ children, style = {} }: { children: ReactNode; style?: CSSProperties }) => (
  <div style={{ display: "grid", gap: WIZ_SPACE.fieldGap, ...style }}>{children}</div>
);

export const WizFieldRow = ({ children, columns = 2, style = {} }: { children: ReactNode; columns?: 2 | 3; style?: CSSProperties }) => (
  <div
    className={`wiz-field-row wiz-field-row-${columns}`}
    style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: WIZ_SPACE.fieldGap, alignItems: "start", ...style }}
  >
    {children}
  </div>
);

export interface WizardPageMetaView {
  eyebrow?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  stepLabel?: ReactNode;
  badge?: ReactNode;
  badgeTone?: "required" | "optional" | "complete" | "quick";
  currentStep: number;
  totalSteps: number;
}

const DECIMAL_INPUT_PATTERN = "[0-9]*[.,]?[0-9]*";
const INTEGER_INPUT_PATTERN = "[0-9]*";

function useSavedPulse() {
  const [savedPulse, setSavedPulse] = useState(false);
  const timeoutRef = useRef<number | null>(null);
  const settledTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timeoutRef.current != null) window.clearTimeout(timeoutRef.current);
      if (settledTimeoutRef.current != null) window.clearTimeout(settledTimeoutRef.current);
    };
  }, []);

  const pulse = () => {
    setSavedPulse(true);
    if (timeoutRef.current != null) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = window.setTimeout(() => setSavedPulse(false), 650);
  };

  const schedulePulse = (delay = 700) => {
    if (settledTimeoutRef.current != null) window.clearTimeout(settledTimeoutRef.current);
    settledTimeoutRef.current = window.setTimeout(() => {
      settledTimeoutRef.current = null;
      pulse();
    }, delay);
  };

  const flushPulse = () => {
    if (settledTimeoutRef.current != null) {
      window.clearTimeout(settledTimeoutRef.current);
      settledTimeoutRef.current = null;
    }
    pulse();
  };

  return { savedPulse, pulse, schedulePulse, flushPulse };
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
    opacity: disabled ? 0.5 : 1,
    fontFamily: T.font.sans,
    whiteSpace: "nowrap",
    WebkitTapHighlightColor: "transparent",
    ...style,
  };
  const variants = {
    primary: {
      background: `linear-gradient(180deg, ${T.accent.primaryDeepTop} 0%, ${T.accent.primaryDeep} 100%)`,
      color: T.accent.onPrimary,
      border: "none",
      boxShadow: "inset 0 1px 0 rgba(255,255,255,0.16), 0 1px 2px rgba(5,8,18,0.3)",
    },
    ghost: { background: "transparent", color: T.accent.primary, border: "none" },
    skip: { background: "transparent", color: T.text.dim, border: "none", fontSize: 12, padding: "8px 10px", minHeight: 40 },
  };
  return (
    <button
      className="wiz-btn"
      type={type}
      onClick={disabled ? undefined : onClick}
      style={{ ...base, ...variants[variant] }}
    >
      {resolvedIconStart ? <span style={{ display: "inline-flex", lineHeight: 0 }}>{resolvedIconStart}</span> : null}
      {label}
      {resolvedIconEnd ? <span style={{ display: "inline-flex", lineHeight: 0 }}>{resolvedIconEnd}</span> : null}
    </button>
  );
};

export const WizField = ({ label, hint, children }: WizFieldProps) => (
  <div style={{ margin: 0, display: "flex", flexDirection: "column" }}>
    <div
      style={{
        fontSize: 11,
        fontWeight: 800,
        color: T.text.secondary,
        marginBottom: WIZ_SPACE.labelGap,
        textTransform: "uppercase",
        letterSpacing: "0.06em",
        fontFamily: T.font.mono,
      }}
    >
      {label}
    </div>
    <div style={{ width: "100%" }}>{children}</div>
    {hint ? <div style={{ fontSize: 11, color: T.text.dim, marginTop: WIZ_SPACE.hintGap, lineHeight: 1.4 }}>{hint}</div> : null}
  </div>
);

export const WizInput = ({
  value,
  onChange,
  placeholder,
  type = "text",
  style = {},
  "aria-label": ariaLabel,
  inputMode,
  pattern,
  autoComplete,
  autoCapitalize,
  autoCorrect,
  prefix,
  suffix,
}: {
  value: string | number;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  style?: CSSProperties;
  "aria-label"?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  pattern?: string;
  autoComplete?: string;
  autoCapitalize?: string;
  autoCorrect?: string;
  prefix?: ReactNode;
  suffix?: ReactNode;
}) => {
  const { savedPulse, schedulePulse, flushPulse } = useSavedPulse();
  // Callers blank zero-ish values via displayNumberValue; while the user is
  // typing, keep their literal keystrokes (e.g. a leading "0") whenever the
  // controlled value only differs by that blanking. Any other transform the
  // caller applies (digit filtering, length caps) still wins immediately.
  const [draft, setDraft] = useState<string | null>(null);
  const resolvedInputMode = inputMode || (type === "number" ? "decimal" : undefined);
  const resolvedPattern =
    resolvedInputMode === "decimal"
      ? DECIMAL_INPUT_PATTERN
      : pattern || (resolvedInputMode === "numeric" ? INTEGER_INPUT_PATTERN : undefined);

  const affixStyle: CSSProperties = { position: "absolute", top: "50%", transform: "translateY(-50%)", color: T.text.dim, fontSize: 13, fontFamily: T.font.mono, pointerEvents: "none", lineHeight: 1 };

  return (
    <div style={{ position: "relative", width: "100%" }}>
      {prefix ? <span style={{ ...affixStyle, left: 14 }}>{prefix}</span> : null}
      <input
        className="wiz-input"
        type={type === "number" ? "text" : type}
        inputMode={resolvedInputMode}
        pattern={resolvedPattern}
        value={draft !== null && displayNumberValue(draft) === String(value ?? "") ? draft : value}
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          setDraft(e.target.value);
          onChange(e.target.value);
          schedulePulse();
        }}
        onBlur={() => {
          setDraft(null);
          flushPulse();
        }}
        placeholder={placeholder}
        aria-label={ariaLabel || placeholder}
        autoComplete={autoComplete || (resolvedInputMode ? "off" : undefined)}
        autoCapitalize={autoCapitalize}
        autoCorrect={autoCorrect}
        enterKeyHint={resolvedInputMode ? "done" : undefined}
        style={{
          width: "100%",
          height: 48,
          padding: `0 ${suffix ? 48 : 14}px 0 ${prefix ? 34 : 14}px`,
          borderRadius: 12,
          background: T.bg.card,
          border: `1px solid ${savedPulse ? T.accent.emerald : T.border.default}`,
          color: T.text.primary,
          fontSize: 14,
          outline: "none",
          fontFamily: T.font.sans,
          boxSizing: "border-box",
          transition: "transform 0.2s, opacity 0.2s, background-color 0.2s, border-color 0.2s, color 0.2s, box-shadow 0.2s",
          boxShadow: savedPulse ? `0 0 0 2px ${T.accent.emerald}18` : "none",
          ...style,
        }}
      />
      {suffix ? <span style={{ ...affixStyle, right: 14 }}>{suffix}</span> : null}
    </div>
  );
};

const NATIVE_SELECT_THRESHOLD = 8;

export const WizSelect = ({
  value,
  onChange,
  options,
  disabled = false,
  "aria-label": ariaLabel,
}: {
  value: string | number;
  onChange: (value: string) => void;
  options: Array<SelectOption | string | number>;
  disabled?: boolean;
  "aria-label"?: string;
}) => {
  const { savedPulse, pulse } = useSavedPulse();
  const normalizedOptions = options.map((option) => {
    const normalized = typeof option === "string" || typeof option === "number" ? { value: option, label: String(option) } : option;
    return { value: String(normalized.value), label: normalized.label };
  });

  // Preserve incoming sort order; do not re-sort here (callers may have meaningful order, e.g. accounts grouped by institution then card)

  if (normalizedOptions.length <= NATIVE_SELECT_THRESHOLD) {
    return (
      <div style={{ position: "relative", width: "100%", opacity: disabled ? 0.55 : 1 }}>
        <select
          aria-label={ariaLabel}
          disabled={disabled}
          value={String(value)}
          onChange={(e) => {
            pulse();
            onChange(e.target.value);
          }}
          style={{
            width: "100%",
            height: 48,
            padding: "0 38px 0 14px",
            borderRadius: 12,
            background: T.bg.card,
            border: `1px solid ${savedPulse ? T.accent.emerald : T.border.default}`,
            color: T.text.primary,
            fontSize: 14,
            outline: "none",
            fontFamily: T.font.sans,
            boxSizing: "border-box",
            appearance: "none",
            WebkitAppearance: "none",
            MozAppearance: "none",
            cursor: disabled ? "not-allowed" : "pointer",
            boxShadow: savedPulse ? `0 0 0 2px ${T.accent.emerald}18` : "none",
            transition: "transform 0.2s, opacity 0.2s, background-color 0.2s, border-color 0.2s, color 0.2s, box-shadow 0.2s",
          }}
        >
          {normalizedOptions.map((option) => (
            <option key={option.value || option.label} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <ChevronDown size={16} color={T.text.secondary} style={{ position: "absolute", right: 14, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }} />
      </div>
    );
  }

  return (
    <SearchableSelect
      options={normalizedOptions}
      value={String(value)}
      onChange={(next) => {
        pulse();
        onChange(next);
      }}
      placeholder={ariaLabel || "Choose option"}
      searchPlaceholder="Search options"
      disabled={disabled}
      style={{
        opacity: disabled ? 0.55 : 1,
        borderRadius: 12,
        boxShadow: savedPulse ? `0 0 0 2px ${T.accent.emerald}18` : "none",
      }}
    />
  );
};

export const WizToggle = ({
  label,
  sub,
  checked,
  onChange,
  disabled = false,
}: {
  label: ReactNode;
  sub?: ReactNode;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) => (
  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 0", gap: 12 }}>
    <div>
      <div style={{ fontSize: 14, fontWeight: 700, color: T.text.primary }}>{label}</div>
      {sub && <div style={{ fontSize: 11, color: T.text.dim, marginTop: 2 }}>{sub}</div>}
    </div>
    <button
      type="button"
      className="wiz-switch"
      role="switch"
      aria-checked={checked}
      aria-disabled={disabled}
      onClick={() => {
        if (disabled) return;
        onChange(!checked);
      }}
      style={{
        width: 46,
        height: 28,
        // The global HIG button rule forces 44px minimums; the switch draws
        // its own compact chrome, so opt out explicitly.
        minWidth: 46,
        minHeight: 28,
        borderRadius: 14,
        cursor: disabled ? "not-allowed" : "pointer",
        background: checked ? T.accent.primary : T.border.default,
        border: "none",
        position: "relative",
        transition: "background .2s",
        flexShrink: 0,
        padding: 0,
        opacity: disabled ? 0.55 : 1,
        boxShadow: checked ? `0 0 0 1px ${T.accent.primary}, inset 0 1px 2px rgba(0,0,0,0.18)` : "inset 0 1px 2px rgba(0,0,0,0.28)",
      }}
    >
      <div
        style={{
          position: "absolute",
          top: 3,
          left: checked ? 21 : 3,
          width: 22,
          height: 22,
          borderRadius: "50%",
          background: "#fff",
          boxShadow: "0 1px 2px rgba(0,0,0,0.35), 0 1px 3px rgba(0,0,0,0.2)",
          transition: "left .2s cubic-bezier(0.16, 1, 0.3, 1)",
        }}
      />
    </button>
  </div>
);

export const WizardShell = ({ children }: { children: ReactNode }) => (
  <div
    style={{
      position: "fixed",
      inset: 0,
      zIndex: 200,
      background: T.bg.base,
      display: "flex",
      flexDirection: "column",
      fontFamily: T.font.sans,
      overflow: "hidden",
      color: T.text.primary,
      transition: "opacity 0.3s ease-in-out",
      opacity: 1,
    }}
  >
    {children}
    <div style={{ height: "env(safe-area-inset-bottom, 16px)", flexShrink: 0 }} />
  </div>
);

export const WizardProgress = ({ currentStep, totalSteps }: { currentStep: number; totalSteps: number }) => (
  <div
    aria-label={`Step ${currentStep + 1} of ${totalSteps}`}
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
  currentStep,
  totalSteps,
}: WizardPageMetaView) => {
  const badgeColor =
    badgeTone === "optional" ? T.text.secondary : badgeTone === "complete" ? T.status.green : badgeTone === "quick" ? T.accent.emerald : T.accent.primary;
  const badgeBg =
    badgeTone === "optional" ? T.bg.surface : badgeTone === "complete" ? T.status.greenDim : badgeTone === "quick" ? T.accent.emeraldDim : T.accent.primaryDim;
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 18 }}>
        <div style={{ minWidth: 0 }}>
          <div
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
            style={{
              margin: 0,
              fontSize: 28,
              fontWeight: 900,
              color: T.text.primary,
              lineHeight: 1.08,
              letterSpacing: 0,
            }}
          >
            {title}
          </h1>
          {subtitle ? <p style={{ margin: "7px 0 0", maxWidth: 620, fontSize: 13, color: T.text.secondary, lineHeight: 1.5 }}>{subtitle}</p> : null}
        </div>
        <div style={{ flexShrink: 0, display: "grid", justifyItems: "end", gap: 7 }}>
          {stepLabel ? (
            <div style={{ fontSize: 11, color: T.text.dim, fontFamily: T.font.mono, letterSpacing: "0.06em", textTransform: "uppercase" }}>
              {stepLabel}
            </div>
          ) : null}
          {badge ? (
            <div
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
    </div>
  );
};

export const WizardTopBar = ({ children }: { children: ReactNode }) => (
  <header
    style={{
      flexShrink: 0,
      width: "100%",
      padding: "calc(env(safe-area-inset-top, 0px) + 16px) 20px 15px",
      background: "transparent",
      borderBottom: `1px solid ${T.border.subtle}`,
      boxSizing: "border-box",
    }}
  >
    <div style={{ maxWidth: 860, margin: "0 auto" }}>{children}</div>
  </header>
);

export const WizardContent = ({
  children,
  scrollRef,
}: {
  children: ReactNode;
  scrollRef?: RefObject<HTMLDivElement | null>;
}) => (
  <main ref={scrollRef} style={{ flex: 1, overflowY: "auto", padding: "20px 20px 48px", boxSizing: "border-box" }}>
    <div style={{ maxWidth: 860, margin: "0 auto" }}>{children}</div>
  </main>
);

export const WizardActions = ({
  onBack,
  onNext,
  onSkip,
  nextLabel = "Next",
  nextDisabled = false,
  showBack = true,
}: {
  onBack?: () => void;
  onNext: () => void;
  onSkip?: () => void;
  nextLabel?: string;
  nextDisabled?: boolean;
  showBack?: boolean;
}) => (
  <div
    style={{
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      marginTop: 24,
      paddingTop: 16,
      paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 14px)",
      borderTop: `1px solid ${T.border.subtle}`,
    }}
  >
    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
      {showBack ? (
        <WizBtn variant="ghost" onClick={onBack} iconStart={<ArrowLeft aria-hidden="true" size={16} />} style={{ flex: "0 0 auto", minWidth: 84 }}>
          Back
        </WizBtn>
      ) : null}
      {onSkip && showBack ? (
        <WizBtn variant="skip" onClick={onSkip}>
          Skip
        </WizBtn>
      ) : null}
    </div>
    <WizBtn onClick={onNext} disabled={nextDisabled} iconEnd={<ArrowRight aria-hidden="true" size={16} />} style={{ flex: "0 1 auto", minWidth: 132 }}>
      {nextLabel}
    </WizBtn>
  </div>
);

export const WizardSection = ({
  children,
  title,
  description,
  icon,
  nested = false,
  style = {},
}: {
  children?: ReactNode;
  title?: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  nested?: boolean;
  style?: CSSProperties;
}) => {
  const hasHeader = Boolean(title || description || icon);
  return (
    <section
      style={{
        border: nested ? "none" : "none",
        borderTop: nested ? "none" : `1px solid ${T.accent.primary}26`,
        borderBottom: nested ? "none" : `1px solid ${T.border.subtle}`,
        background: "transparent",
        borderRadius: 0,
        padding: nested ? 0 : hasHeader ? "16px 0 18px" : "16px 0",
        marginBottom: WIZ_SPACE.sectionGap,
        boxSizing: "border-box",
        ...style,
      }}
    >
      {hasHeader && (
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: children ? WIZ_SPACE.groupGap : 0 }}>
          {icon ? (
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 10,
                display: "grid",
                placeItems: "center",
                background: T.bg.surface,
                border: `1px solid ${T.border.subtle}`,
                color: T.accent.primary,
                flexShrink: 0,
              }}
            >
              {icon}
            </div>
          ) : null}
          <div>
            {title ? <h2 style={{ margin: 0, fontSize: 15, fontWeight: 850, color: T.text.primary }}>{title}</h2> : null}
            {description ? <p style={{ margin: title ? "4px 0 0" : 0, fontSize: 12, lineHeight: 1.45, color: T.text.secondary }}>{description}</p> : null}
          </div>
        </div>
      )}
      {children}
    </section>
  );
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

export const WizardChoiceTile = ({
  children,
  active = false,
  disabled = false,
  onClick,
  variant = "selection",
  style = {},
}: {
  children: ReactNode;
  active?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  variant?: "selection" | "action";
  style?: CSSProperties;
}) => {
  const isAction = variant === "action";
  return <button
    type="button"
    onClick={disabled ? undefined : onClick}
    disabled={disabled}
    style={{
      width: "100%",
      display: "flex",
      alignItems: "center",
      // Without an explicit value the global button rule centers the row,
      // so tiles with different content widths get ragged left edges.
      justifyContent: "flex-start",
      gap: 12,
      textAlign: "left",
      padding: isAction ? "12px 14px" : "14px 16px",
      borderRadius: T.radius.md,
      border: `1px ${isAction ? "dashed" : "solid"} ${active ? T.accent.primary : T.border.subtle}`,
      background: isAction ? "transparent" : active ? T.accent.primaryDim : "transparent",
      color: T.text.primary,
      fontSize: isAction ? 13 : undefined,
      cursor: disabled ? "not-allowed" : "pointer",
      opacity: disabled ? 0.55 : 1,
      fontFamily: T.font.sans,
      ...style,
    }}
  >
    {children}
  </button>
};

export const NavRow = ({
  onBack,
  onNext,
  onSkip,
  nextLabel = "Next →",
  nextDisabled = false,
  showBack = true,
}: {
  onBack?: () => void;
  onNext: () => void;
  onSkip?: () => void;
  nextLabel?: string;
  nextDisabled?: boolean;
  showBack?: boolean;
}) => (
  <WizardActions
    {...(onBack ? { onBack } : {})}
    onNext={onNext}
    {...(onSkip ? { onSkip } : {})}
    nextLabel={nextLabel}
    nextDisabled={nextDisabled}
    showBack={showBack}
  />
);
