import { useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { T } from "../../constants.js";
import { haptic } from "../../haptics.js";
import { vaultColorAlpha } from "../../portfolio/vaultHeaderStyles.js";
import { SECTION_TONES, sectionOpenStyle } from "../../sectionFrame.js";
import { Label } from "../../ui.js";

interface InputFormConfigSectionState {
  incomeType?: "salary" | "hourly" | "variable" | "commission";
  payFrequency?: string;
  paycheckStandard?: number;
  paycheckFirstOfMonth?: number;
  differentPaycheckOrdinal?: number;
  hourlyRateNet?: number;
  typicalHours?: number;
  averagePaycheck?: number;
  commissionBasePaycheck?: number;
}

interface ConfigSectionProps<TConfig extends InputFormConfigSectionState> {
  showConfig: boolean;
  setShowConfig: Dispatch<SetStateAction<boolean>>;
  configSummary: string;
  typedFinancialConfig: TConfig;
  setTypedFinancialConfig: (value: TConfig | ((prev: TConfig) => TConfig)) => void;
  notes: string;
  setNotes: (value: string) => void;
  personalRules: string;
  setPersonalRules: (value: string) => void;
  showAuditNotes?: boolean;
  paycheckPlan?: {
    enabled: boolean;
    sourceLabel: string;
    onToggle: () => void;
  } | undefined;
  children?: ReactNode;
}

const DECIMAL_INPUT_PATTERN = "[0-9]*[.,]?[0-9]*";

function sanitizeDecimalInput(raw: string) {
  const normalized = String(raw || "").replace(",", ".");
  return normalized.replace(/[^0-9.]/g, "").replace(/\.(?=.*\.)/g, "");
}

function getOrdinalLabel(value: number) {
  if (value === 1) return "1st";
  if (value === 2) return "2nd";
  if (value === 3) return "3rd";
  return `${value}th`;
}

function getPaycheckOrdinalOptions(payFrequency: string | undefined) {
  const normalized = String(payFrequency || "bi-weekly").trim().toLowerCase();
  const count = normalized === "weekly" ? 4 : normalized === "monthly" ? 1 : 2;
  return Array.from({ length: count }, (_, index) => {
    const value = index + 1;
    return { value: String(value), label: `${getOrdinalLabel(value)} paycheck` };
  });
}

function MoneyConfigInput({
  ariaLabel,
  value,
  onChange,
  placeholder,
}: {
  ariaLabel: string;
  value: string | number;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <div style={{ position: "relative" }}>
      <span
        style={{
          position: "absolute",
          left: 14,
          top: "50%",
          transform: "translateY(-50%)",
          color: T.text.dim,
          fontSize: 14,
          fontWeight: 600,
        }}
      >
        $
      </span>
      <input
        type="text"
        inputMode="decimal"
        pattern={DECIMAL_INPUT_PATTERN}
        enterKeyHint="done"
        aria-label={ariaLabel}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="app-input"
        style={{
          width: "100%",
          padding: "10px 0 10px 24px",
          borderRadius: 0,
          border: "none",
          borderBottom: `1.5px solid ${vaultColorAlpha(T.accent.primary, "35")}`,
          background: "transparent",
          color: T.text.primary,
          fontSize: 14,
          boxSizing: "border-box",
          outline: "none",
        }}
      />
    </div>
  );
}

export function ConfigSection<TConfig extends InputFormConfigSectionState>({
  showConfig,
  setShowConfig,
  configSummary,
  typedFinancialConfig,
  setTypedFinancialConfig,
  notes,
  setNotes,
  personalRules,
  setPersonalRules,
  showAuditNotes = true,
  paycheckPlan,
  children,
}: ConfigSectionProps<TConfig>) {
  const [showBonusPaycheck, setShowBonusPaycheck] = useState(Boolean(typedFinancialConfig?.paycheckFirstOfMonth));
  const paycheckOrdinalOptions = getPaycheckOrdinalOptions(typedFinancialConfig?.payFrequency);

  useEffect(() => {
    if (typedFinancialConfig?.paycheckFirstOfMonth) setShowBonusPaycheck(true);
  }, [typedFinancialConfig?.paycheckFirstOfMonth]);

  const setDirectConfigField = (field: keyof InputFormConfigSectionState, value: string | number | undefined) => {
    setTypedFinancialConfig({
      ...typedFinancialConfig,
      [field]: value,
    } as TConfig);
  };

  const setDecimalConfigField = (field: keyof InputFormConfigSectionState, raw: string) => {
    setTypedFinancialConfig({
      ...typedFinancialConfig,
      [field]: sanitizeDecimalInput(raw),
    } as TConfig);
  };

  return (
    <div
      style={{
        margin: 0,
        ...sectionOpenStyle(SECTION_TONES.primary, { gap: 0, padding: "0" }),
        borderBottom: `1px solid ${T.border.subtle}`,
        background: showConfig ? vaultColorAlpha(T.accent.primary, "04") : "transparent",
        boxShadow: showConfig ? `inset 2px 0 0 ${vaultColorAlpha(T.accent.primary, "34")}` : "none",
      }}
    >
      <button type="button"
        onClick={() => {
          haptic.medium();
          setShowConfig((prev) => !prev);
        }}
        aria-expanded={showConfig}
        style={{
          width: "100%",
          display: "grid",
          gridTemplateColumns: "auto minmax(0, 1fr) auto",
          alignItems: "center",
          gap: 12,
          minHeight: 58,
          padding: "10px 16px",
          borderRadius: 0,
          border: "none",
          borderBottom: showConfig ? `1px solid ${T.border.subtle}` : "none",
          background: "transparent",
          color: showConfig ? T.text.primary : T.text.secondary,
          transition: "border-color 0.24s ease, background 0.24s ease, color 0.24s ease",
        }}
      >
        <div
          style={{
            minWidth: 52,
            height: 24,
            padding: 0,
            paddingRight: 12,
            borderRadius: 0,
            background: "transparent",
            border: "none",
            borderRight: `1px solid ${vaultColorAlpha(T.accent.primary, showConfig ? "38" : "22")}`,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            transition: "background .24s ease, border-color .24s ease",
          }}
        >
          <span style={{ fontSize: 10, fontWeight: 800, color: showConfig ? T.accent.primary : T.text.dim, fontFamily: T.font.mono, letterSpacing: "0.06em" }}>
            PROFILE
          </span>
        </div>
        <div style={{ minWidth: 0, textAlign: "left" }}>
          <div style={{ fontSize: 13.5, fontWeight: 800, letterSpacing: "-0.01em", color: T.text.primary }}>
            Profile & AI rules
          </div>
          <div
            style={{
              marginTop: 2,
              fontSize: 11,
              fontWeight: 500,
              color: showConfig ? T.text.secondary : T.text.dim,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {configSummary}
          </div>
        </div>
        <div
          style={{
            transform: `rotate(${showConfig ? 180 : 0}deg)`,
            transition: "transform var(--motion-state) var(--motion-ease-in-out)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: 28,
            height: 28,
            borderRadius: 0,
            background: "transparent",
            border: "none",
            color: showConfig ? T.accent.primary : T.text.muted,
            flexShrink: 0,
          }}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M6 9l6 6 6-6" />
          </svg>
        </div>
      </button>

      {showConfig && (
        <div style={{ animation: "fadeInUp 0.32s ease-out both", padding: "8px 16px 0 18px" }}>
          <div style={{ marginBottom: 8, ...sectionOpenStyle(SECTION_TONES.cash, { gap: 8, padding: "10px 0 0" }), borderBottom: `1px solid ${T.border.subtle}`, paddingBottom: 8, background: "transparent", borderRadius: 0 }}>
            <Label>Income & Cash Flow</Label>
            <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
              {(["salary", "hourly", "variable", "commission"] as const).map((type) => (
                <button type="button"
                  key={type}
                  onClick={() => {
                    haptic.light();
                    setTypedFinancialConfig({ ...typedFinancialConfig, incomeType: type });
                  }}
                  style={{
                    flex: 1,
                    padding: "8px 0",
                    borderRadius: 0,
                    border: "none",
                    borderBottom: `2px solid ${typedFinancialConfig?.incomeType === type ? T.accent.primary : T.border.subtle}`,
                    background: "transparent",
                    color: typedFinancialConfig?.incomeType === type ? T.accent.primary : T.text.secondary,
                    fontSize: 12,
                    fontWeight: 700,
                    textTransform: "capitalize",
                    transition: "opacity .2s, border-color .2s, color .2s",
                  }}
                >
                  {type}
                </button>
              ))}
            </div>

            {typedFinancialConfig?.incomeType === "salary" && (
              <div style={{ position: "relative" }}>
                <span
                  style={{
                    position: "absolute",
                    left: 14,
                    top: "50%",
                    transform: "translateY(-50%)",
                    color: T.text.dim,
                    fontSize: 14,
                    fontWeight: 600,
                  }}
                >
                  $
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  pattern={DECIMAL_INPUT_PATTERN}
                  enterKeyHint="done"
                  aria-label="Monthly take-home salary"
                  value={typedFinancialConfig?.paycheckStandard || ""}
                  onChange={(event) => setDecimalConfigField("paycheckStandard", event.target.value)}
                  placeholder="Standard Paycheck"
                  className="app-input"
                  style={{
                    width: "100%",
                    padding: "10px 0 10px 24px",
                    borderRadius: 0,
                    border: "none",
                    borderBottom: `1.5px solid ${vaultColorAlpha(T.accent.primary, "35")}`,
                    background: "transparent",
                    color: T.text.primary,
                    fontSize: 14,
                    boxSizing: "border-box",
                    outline: "none",
                  }}
                />
              </div>
            )}

            {typedFinancialConfig?.incomeType === "hourly" && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
                <div style={{ flex: 1, position: "relative" }}>
                  <span
                    style={{
                      position: "absolute",
                      left: 14,
                      top: "50%",
                      transform: "translateY(-50%)",
                      color: T.text.dim,
                      fontSize: 14,
                      fontWeight: 600,
                    }}
                  >
                    $
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    pattern={DECIMAL_INPUT_PATTERN}
                    enterKeyHint="done"
                    aria-label="Hourly rate"
                    value={typedFinancialConfig?.hourlyRateNet || ""}
                    onChange={(event) => setDecimalConfigField("hourlyRateNet", event.target.value)}
                    placeholder="Hourly Rate"
                    className="app-input"
                    style={{
                      width: "100%",
                      padding: "10px 0 10px 24px",
                      borderRadius: 0,
                      border: "none",
                      borderBottom: `1.5px solid ${vaultColorAlpha(T.accent.primary, "35")}`,
                      background: "transparent",
                      color: T.text.primary,
                      fontSize: 14,
                      boxSizing: "border-box",
                      outline: "none",
                    }}
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <input
                    type="text"
                    inputMode="decimal"
                    pattern={DECIMAL_INPUT_PATTERN}
                    enterKeyHint="done"
                    aria-label="Hours per week"
                    value={typedFinancialConfig?.typicalHours || ""}
                    onChange={(event) => setDecimalConfigField("typicalHours", event.target.value)}
                    placeholder="Hrs/Week"
                    className="app-input"
                    style={{
                      width: "100%",
                      padding: "10px 0",
                      borderRadius: 0,
                      border: "none",
                      borderBottom: `1.5px solid ${vaultColorAlpha(T.accent.primary, "35")}`,
                      background: "transparent",
                      color: T.text.primary,
                      fontSize: 14,
                      boxSizing: "border-box",
                      outline: "none",
                    }}
                  />
                </div>
              </div>
            )}

            {(typedFinancialConfig?.incomeType === "variable" || typedFinancialConfig?.incomeType === "commission") && (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: typedFinancialConfig?.incomeType === "commission" ? "repeat(2, minmax(0, 1fr))" : "1fr",
                  gap: 10,
                  alignItems: "end",
                }}
              >
                {typedFinancialConfig?.incomeType === "commission" ? (
                  <MoneyConfigInput
                    ariaLabel="Base paycheck amount"
                    value={typedFinancialConfig?.commissionBasePaycheck || ""}
                    onChange={(value) => setDecimalConfigField("commissionBasePaycheck", value)}
                    placeholder="Base Paycheck"
                  />
                ) : null}
                <MoneyConfigInput
                  ariaLabel={typedFinancialConfig?.incomeType === "commission" ? "Commission floor amount" : "Typical paycheck amount"}
                  value={typedFinancialConfig?.averagePaycheck || ""}
                  onChange={(value) => setDecimalConfigField("averagePaycheck", value)}
                  placeholder={typedFinancialConfig?.incomeType === "commission" ? "Commission Floor" : "Typical Paycheck"}
                />
                {typedFinancialConfig?.incomeType === "commission" ? (
                  <div style={{ gridColumn: "1 / -1", fontSize: 11, lineHeight: 1.45, color: T.text.muted }}>
                    Use a conservative planning floor. Strong sale months can accelerate after the buffer is protected.
                  </div>
                ) : null}
              </div>
            )}

            {(typedFinancialConfig?.incomeType === "salary" ||
              typedFinancialConfig?.incomeType === "hourly" ||
              typedFinancialConfig?.incomeType === "commission") && (
              <div
                style={{
                  marginTop: 12,
                  display: "grid",
                  gap: 7,
                  padding: "8px 0",
                  borderRadius: 0,
                  border: "none",
                  borderTop: `1px solid ${showBonusPaycheck ? vaultColorAlpha(T.accent.primary, "34") : T.border.subtle}`,
                  borderBottom: `1px solid ${showBonusPaycheck ? vaultColorAlpha(T.accent.primary, "34") : T.border.subtle}`,
                  background: "transparent",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 11, fontWeight: 850, color: T.text.primary }}>Bonus paycheck</div>
                    <div style={{ marginTop: 2, fontSize: 10.5, lineHeight: 1.35, color: T.text.muted }}>
                      Optional predictable monthly check.
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-pressed={showBonusPaycheck}
                    onClick={() => {
                      haptic.light();
                      if (showBonusPaycheck) {
                        setShowBonusPaycheck(false);
                        setDecimalConfigField("paycheckFirstOfMonth", "");
                      } else {
                        setShowBonusPaycheck(true);
                        setDirectConfigField("differentPaycheckOrdinal", typedFinancialConfig?.differentPaycheckOrdinal || 1);
                      }
                    }}
                    style={{
                      minWidth: 54,
                      height: 32,
                      minHeight: 32,
                      padding: "0 14px",
                      borderRadius: 0,
                      border: "none",
                      borderLeft: `1px solid ${vaultColorAlpha(T.accent.primary, "34")}`,
                      background: "transparent",
                      color: showBonusPaycheck ? T.accent.primary : T.text.secondary,
                      fontSize: 11,
                      fontWeight: 850,
                    }}
                  >
                    {showBonusPaycheck ? "On" : "Add"}
                  </button>
                </div>
                {showBonusPaycheck ? (
                  <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 0.85fr)", gap: 10 }}>
                    <MoneyConfigInput
                      ariaLabel="Bonus paycheck total"
                      value={typedFinancialConfig?.paycheckFirstOfMonth || ""}
                      onChange={(value) => setDecimalConfigField("paycheckFirstOfMonth", value)}
                      placeholder="Bonus total"
                    />
                    <select
                      data-unstyled="true"
                      aria-label="Bonus paycheck timing"
                      value={String(typedFinancialConfig?.differentPaycheckOrdinal || "1")}
                      onChange={(event) => setDirectConfigField("differentPaycheckOrdinal", Number(event.target.value) || 1)}
                      style={{
                        width: "100%",
                        minHeight: 42,
                        padding: "0 0 0 12px",
                        borderRadius: 0,
                        border: "none",
                        borderBottom: `1.5px solid ${vaultColorAlpha(T.accent.primary, "35")}`,
                        background: "transparent",
                        color: T.accent.primary,
                        fontSize: 12,
                        fontWeight: 800,
                        outline: "none",
                      }}
                    >
                      {paycheckOrdinalOptions.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
              </div>
            )}

            {paycheckPlan && (
              <div
                style={{
                  marginTop: 10,
                  display: "grid",
                  gridTemplateColumns: "minmax(0, 1fr) auto",
                  alignItems: "center",
                  gap: 10,
                  padding: "8px 0",
                  borderRadius: 0,
                  border: "none",
                  borderTop: `1px solid ${paycheckPlan.enabled ? vaultColorAlpha(T.accent.primary, "34") : T.border.subtle}`,
                  borderBottom: `1px solid ${paycheckPlan.enabled ? vaultColorAlpha(T.accent.primary, "34") : T.border.subtle}`,
                  background: "transparent",
                  transition: "background-color .2s ease, border-color .2s ease",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 11, fontWeight: 800, color: T.text.primary }}>
                    Plan-ahead paycheck
                  </div>
                  <div
                    style={{
                      marginTop: 2,
                      fontSize: 10.5,
                      lineHeight: 1.4,
                      color: T.text.muted,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {paycheckPlan.sourceLabel} before it posts.
                  </div>
                </div>
                <button type="button"
                  aria-pressed={paycheckPlan.enabled}
                  aria-label="Include upcoming paycheck in this audit"
                  onClick={() => {
                    haptic.light();
                    paycheckPlan.onToggle();
                  }}
                  style={{
                    width: 42,
                    minWidth: 42,
                    height: 24,
                    minHeight: 24,
                    borderRadius: 999,
                    border: `1px solid ${paycheckPlan.enabled ? `${T.accent.primary}80` : T.border.default}`,
                    background: paycheckPlan.enabled ? T.accent.primaryDim : T.bg.card,
                    position: "relative",
                    flexShrink: 0,
                  }}
                >
                  <span
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: 999,
                      background: paycheckPlan.enabled ? T.accent.primary : T.text.dim,
                      position: "absolute",
                      top: 2,
                      left: 2,
                      transform: paycheckPlan.enabled ? "translateX(18px)" : "translateX(0)",
                      transition: "transform .2s ease, background-color .2s ease, box-shadow .2s ease",
                      boxShadow: paycheckPlan.enabled ? `0 0 8px ${T.accent.primary}50` : "none",
                    }}
                  />
                </button>
              </div>
            )}
          </div>

          {showAuditNotes && (
            <div style={{ marginBottom: 8, ...sectionOpenStyle(SECTION_TONES.primary, { gap: 7, padding: "8px 0 0" }), borderBottom: `1px solid ${T.border.subtle}`, paddingBottom: 9 }}>
              <Label>Notes for this week</Label>
              <p style={{ fontSize: 11, color: T.text.muted, marginBottom: 10, lineHeight: 1.4 }}>
                Use this for week-specific facts the audit must respect, like bills already paid or reimbursements on the way.
              </p>
              <textarea
                aria-label="Notes for this week"
                value={notes || ""}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="e.g. Rent already paid, $200 reimbursement coming, skip gas this paycheck."
                style={{
                  width: "100%",
                  minHeight: 58,
                  padding: "8px 0",
                  borderRadius: 0,
                  border: "none",
                  borderBottom: `1.5px solid ${vaultColorAlpha(T.accent.primary, "35")}`,
                  background: "transparent",
                  color: T.text.primary,
                  fontSize: 13,
                  fontFamily: T.font.sans,
                  resize: "vertical",
                  boxSizing: "border-box",
                  outline: "none",
                  lineHeight: 1.5,
                }}
                className="app-input"
              />
            </div>
          )}

          <div style={{ marginBottom: children ? 8 : 0, ...sectionOpenStyle(SECTION_TONES.action, { gap: 7, padding: "8px 0 0" }), borderBottom: `1px solid ${T.border.subtle}`, paddingBottom: 9 }}>
            <Label>Custom AI Rules & Persona</Label>
            <p style={{ fontSize: 11, color: T.text.muted, marginBottom: 10, lineHeight: 1.4 }}>
              Use this for durable preferences and tone. Keep week-specific facts in Audit Notes above.
            </p>
            <textarea
              aria-label="Custom AI rules and persona"
              value={personalRules || ""}
              onChange={(event) => setPersonalRules(event.target.value)}
              placeholder="e.g. Always remind me to save 20%. Be aggressive about my debt."
              style={{
                width: "100%",
                height: 58,
                padding: "10px 12px",
                borderRadius: 8,
                border: `1px solid ${vaultColorAlpha(T.accent.primary, "26")}`,
                borderBottom: `1.5px solid ${vaultColorAlpha(T.accent.primary, "45")}`,
                background: vaultColorAlpha(T.accent.primary, "05"),
                color: T.text.primary,
                fontSize: 13,
                fontFamily: T.font.sans,
                resize: "none",
                boxSizing: "border-box",
                outline: "none",
                boxShadow: `inset 0 1px 0 ${vaultColorAlpha(T.accent.primary, "10")}`,
              }}
              className="app-input"
            />
          </div>

          {children}
        </div>
      )}
    </div>
  );
}
