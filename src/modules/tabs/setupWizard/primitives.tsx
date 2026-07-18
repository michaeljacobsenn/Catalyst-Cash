import { createContext, useContext, useEffect, useId, useRef, useState, type CSSProperties, type ChangeEvent, type ReactNode } from "react";
import { T } from "../../constants.js";
import { CURRENCIES } from "../../currency.js";
import { ChevronDown, ChevronRight, X } from "../../icons.js";
import SearchableSelect from "../../SearchableSelect.js";
import { WIZ_SPACE, WizardActions } from "./basicPrimitives.js";
import { draftMatchesCommittedValue } from "./wizInputDraft.js";
import "./primitives.css";

export { WIZ_SPACE, WizBtn, WizardActions, WizardActionRow, WizardCallout, WizardPageLead } from "./basicPrimitives.js";
export type { WizBtnProps } from "./basicPrimitives.js";

export function currencySymbol(code: string | null | undefined): string {
  return CURRENCIES.find((currency) => currency.code === (code || "USD"))?.symbol || "$";
}

export { displayNumberValue } from "./wizInputDraft.js";

export interface SelectOption {
  value: string | number;
  label: string;
}

export interface WizFieldProps {
  label: ReactNode;
  hint?: ReactNode;
  children?: ReactNode;
}

interface WizFieldA11yContextValue {
  labelId: string;
  hintId?: string;
}

const WizFieldA11yContext = createContext<WizFieldA11yContextValue | null>(null);

function mergeAriaIds(...values: Array<string | undefined>): string | undefined {
  const ids = Array.from(new Set(values.flatMap((value) => String(value || "").split(/\s+/)).filter(Boolean)));
  return ids.length > 0 ? ids.join(" ") : undefined;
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

/**
 * A field row with a trailing 48px remove button. End alignment keeps the
 * button flush with the input line (inputs are 48px tall and these rows have
 * no hints) instead of floating on its own full-width row.
 */
export const WizRemovableRow = ({
  children,
  onRemove,
  removeLabel,
  style = {},
}: {
  children: ReactNode;
  onRemove: () => void;
  removeLabel: string;
  style?: CSSProperties;
}) => (
  <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 48px", gap: 10, alignItems: "end", ...style }}>
    <div style={{ minWidth: 0 }}>{children}</div>
    <button
      type="button"
      className="wiz-tap"
      aria-label={removeLabel}
      onClick={onRemove}
      style={{
        width: 48,
        height: 48,
        borderRadius: 12,
        border: `1px solid ${T.border.subtle}`,
        background: T.bg.card,
        color: T.text.secondary,
        display: "grid",
        placeItems: "center",
        cursor: "pointer",
        padding: 0,
      }}
    >
      <X aria-hidden="true" size={15} />
    </button>
  </div>
);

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

export const WizField = ({ label, hint, children }: WizFieldProps) => {
  const generatedId = useId().replace(/:/g, "");
  const labelId = `wiz-field-${generatedId}-label`;
  const hintId = hint ? `wiz-field-${generatedId}-hint` : undefined;

  return (
    <WizFieldA11yContext.Provider value={{ labelId, ...(hintId ? { hintId } : {}) }}>
      <div style={{ margin: 0, display: "flex", flexDirection: "column" }}>
        <div
          id={labelId}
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
        {hint ? (
          <div id={hintId} style={{ fontSize: 11.5, color: T.text.secondary, marginTop: WIZ_SPACE.hintGap, lineHeight: 1.45 }}>
            {hint}
          </div>
        ) : null}
      </div>
    </WizFieldA11yContext.Provider>
  );
};

export const WizInput = ({
  value,
  onChange,
  placeholder,
  type = "text",
  style = {},
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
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
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  pattern?: string;
  autoComplete?: string;
  autoCapitalize?: string;
  autoCorrect?: string;
  prefix?: ReactNode;
  suffix?: ReactNode;
}) => {
  const fieldA11y = useContext(WizFieldA11yContext);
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
  const resolvedAriaLabelledBy = ariaLabelledBy || (!ariaLabel ? fieldA11y?.labelId : undefined);
  const resolvedAriaDescribedBy = mergeAriaIds(fieldA11y?.hintId, ariaDescribedBy);

  const affixStyle: CSSProperties = { position: "absolute", top: "50%", transform: "translateY(-50%)", color: T.text.dim, fontSize: 13, fontFamily: T.font.mono, pointerEvents: "none", lineHeight: 1 };

  return (
    <div style={{ position: "relative", width: "100%" }}>
      {prefix ? <span style={{ ...affixStyle, left: 14 }}>{prefix}</span> : null}
      <input
        className="wiz-input wizard-native-control"
        type={type === "number" ? "text" : type}
        inputMode={resolvedInputMode}
        pattern={resolvedPattern}
        value={draft !== null && draftMatchesCommittedValue(draft, value) ? draft : value}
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
        aria-label={ariaLabel}
        aria-labelledby={resolvedAriaLabelledBy}
        aria-describedby={resolvedAriaDescribedBy}
        aria-invalid={ariaInvalid || undefined}
        autoComplete={autoComplete || (resolvedInputMode ? "off" : undefined)}
        autoCapitalize={autoCapitalize}
        autoCorrect={autoCorrect}
        enterKeyHint={resolvedInputMode ? "done" : undefined}
        style={{
          padding: `0 ${suffix ? 48 : 14}px 0 ${prefix ? 34 : 14}px`,
          background: T.bg.card,
          borderColor: savedPulse ? T.accent.emerald : T.border.default,
          color: T.text.primary,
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
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
}: {
  value: string | number;
  onChange: (value: string) => void;
  options: Array<SelectOption | string | number>;
  disabled?: boolean;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}) => {
  const fieldA11y = useContext(WizFieldA11yContext);
  const { savedPulse, pulse } = useSavedPulse();
  const normalizedOptions = options.map((option) => {
    const normalized = typeof option === "string" || typeof option === "number" ? { value: option, label: String(option) } : option;
    return { value: String(normalized.value), label: normalized.label };
  });
  const resolvedAriaLabelledBy = ariaLabelledBy || (!ariaLabel ? fieldA11y?.labelId : undefined);
  const resolvedAriaDescribedBy = mergeAriaIds(fieldA11y?.hintId, ariaDescribedBy);

  // Preserve incoming sort order; do not re-sort here (callers may have meaningful order, e.g. accounts grouped by institution then card)

  if (normalizedOptions.length <= NATIVE_SELECT_THRESHOLD) {
    return (
      <div style={{ position: "relative", width: "100%", opacity: disabled ? 0.55 : 1 }}>
        <select
          className="wiz-input wizard-native-control wizard-native-control--select"
          aria-label={ariaLabel}
          aria-labelledby={resolvedAriaLabelledBy}
          aria-describedby={resolvedAriaDescribedBy}
          disabled={disabled}
          value={String(value)}
          onChange={(e) => {
            pulse();
            onChange(e.target.value);
          }}
          style={{
            background: T.bg.card,
            borderColor: savedPulse ? T.accent.emerald : T.border.default,
            color: T.text.primary,
            boxShadow: savedPulse ? `0 0 0 2px ${T.accent.emerald}18` : "none",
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
      {...(ariaLabel ? { "aria-label": ariaLabel } : {})}
      {...(resolvedAriaLabelledBy ? { "aria-labelledby": resolvedAriaLabelledBy } : {})}
      {...(resolvedAriaDescribedBy ? { "aria-describedby": resolvedAriaDescribedBy } : {})}
      triggerClassName="wiz-input"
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
}) => {
  const generatedId = useId().replace(/:/g, "");
  const labelId = `wiz-switch-${generatedId}-label`;
  const descriptionId = sub ? `wiz-switch-${generatedId}-description` : undefined;

  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 0", gap: 12 }}>
      <div>
        <div id={labelId} style={{ fontSize: 14, fontWeight: 700, color: T.text.primary }}>{label}</div>
        {sub ? <div id={descriptionId} style={{ fontSize: 11, color: T.text.dim, marginTop: 2 }}>{sub}</div> : null}
      </div>
      <button
        type="button"
        className="wiz-switch"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        aria-describedby={descriptionId}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        style={{
          width: 46,
          height: 44,
          minWidth: 46,
          minHeight: 44,
          borderRadius: 14,
          cursor: disabled ? "not-allowed" : "pointer",
          background: "transparent",
          border: "none",
          position: "relative",
          flexShrink: 0,
          padding: 0,
          opacity: disabled ? 0.55 : 1,
        }}
      >
        <span
          aria-hidden="true"
          style={{
            position: "absolute",
            top: 8,
            left: 0,
            width: 46,
            height: 28,
            borderRadius: 14,
            background: checked ? T.accent.primary : T.text.dim,
            transition: "background .2s",
            boxShadow: checked ? `0 0 0 1px ${T.accent.primary}, inset 0 1px 2px rgba(0,0,0,0.18)` : "inset 0 1px 2px rgba(0,0,0,0.28)",
          }}
        >
          <span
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
        </span>
      </button>
    </div>
  );
};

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
      className={`wizard-section${nested ? " wizard-section--nested" : ""}${hasHeader ? " wizard-section--header" : ""}`}
      style={{
        borderTopColor: nested ? undefined : `${T.accent.primary}26`,
        borderBottomColor: nested ? undefined : T.border.subtle,
        marginBottom: WIZ_SPACE.sectionGap,
        ...style,
      }}
    >
      {hasHeader && (
        <div className={`wizard-section__header${children ? " wizard-section__header--with-content" : ""}`}>
          {icon ? (
            <div
              className="wizard-section__icon"
              style={{
                background: T.bg.surface,
                borderColor: T.border.subtle,
                color: T.accent.primary,
              }}
            >
              {icon}
            </div>
          ) : null}
          <div>
            {title ? <h2 className="wizard-section__title" style={{ color: T.text.primary }}>{title}</h2> : null}
            {description ? <p className={title ? "wizard-section__description wizard-section__description--with-title" : "wizard-section__description"} style={{ color: T.text.secondary }}>{description}</p> : null}
          </div>
        </div>
      )}
      {children}
    </section>
  );
};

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
    className={`wiz-tap wizard-choice-tile wizard-choice-tile--${isAction ? "action" : "selection"}`}
    onClick={disabled ? undefined : onClick}
    disabled={disabled}
    style={{
      borderColor: active ? T.accent.primary : isAction ? T.border.default : T.border.subtle,
      background: isAction ? T.bg.card : active ? T.accent.primaryDim : "transparent",
      color: T.text.primary,
      ...style,
    }}
  >
    {children}
  </button>
};

export const WizardActionContent = ({
  icon,
  title,
  description,
  endLabel,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  endLabel?: ReactNode;
}) => (
  <>
    {icon ? (
      <span
        aria-hidden="true"
        className="wizard-action-content__icon"
        style={{
          color: T.accent.primary,
          background: T.accent.primaryDim,
        }}
      >
        {icon}
      </span>
    ) : null}
    <span className="wizard-action-content__copy">
      <span className="wizard-action-content__title" style={{ color: T.text.primary }}>
        {title}
      </span>
      {description ? (
        <span className="wizard-action-content__description" style={{ color: T.text.secondary }}>
          {description}
        </span>
      ) : null}
    </span>
    <span className="wizard-action-content__end" style={{ color: T.text.dim }}>
      {endLabel ? <span className="wizard-action-content__end-label">{endLabel}</span> : null}
      <ChevronRight aria-hidden="true" size={17} strokeWidth={2.2} />
    </span>
  </>
);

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
