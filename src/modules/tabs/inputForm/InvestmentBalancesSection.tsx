import { useMemo, type CSSProperties, type ReactNode } from "react";
import { Mono as UIMono } from "../../components.js";
import { T } from "../../constants.js";
import { Trash2, TrendingUp } from "../../icons";
import { vaultColorAlpha } from "../../portfolio/vaultHeaderStyles.js";
import { sectionIconTileStyle, sectionListRowStyle, sectionOpenStyle } from "../../sectionFrame.js";
import { fmt } from "../../utils.js";
import { useResponsiveLayout } from "../../hooks/useResponsiveLayout.js";
import { InlineOverrideMoneyInput } from "./InlineOverrideMoneyInput";
import { SectionAddControl } from "./SectionAddControl";
import { getInvestmentAuditSourceDisplayLabel, type InputFormState, type InvestmentAuditSource } from "./model.js";
import { sanitizeDollar, toNumber, type MoneyInput } from "./utils.js";

interface MonoProps {
  children?: ReactNode;
  color?: string;
  size?: number;
  weight?: number;
  style?: CSSProperties;
}

interface InvestmentBalancesSectionProps {
  visibleSources: InvestmentAuditSource[];
  hiddenSources: InvestmentAuditSource[];
  totalBalance: number;
  formValues: Pick<InputFormState, "roth" | "brokerage" | "k401Balance">;
  onChangeField: (key: "roth" | "brokerage" | "k401Balance", value: MoneyInput) => void;
  onRemoveSource: (id: string) => void;
  onRestoreSource: (source: InvestmentAuditSource) => void;
}

const Mono = UIMono as unknown as (props: MonoProps) => ReactNode;
const INVESTMENT_ROW_GRID = "minmax(0, 1fr) minmax(76px, 112px) 34px";
const AUDIT_ACTION_HEIGHT = 24;
const AUDIT_ACTION_WIDTH = 96;

export function InvestmentBalancesSection({
  visibleSources,
  hiddenSources,
  totalBalance,
  formValues,
  onChangeField,
  onRemoveSource,
  onRestoreSource,
}: InvestmentBalancesSectionProps) {
  const { isNarrowPhone, isTablet } = useResponsiveLayout();
  const rowActionSize = isTablet ? 36 : 34;
  const stackHeaderActions = isTablet || isNarrowPhone;
  const investmentRowGrid = isNarrowPhone
    ? `minmax(0, 1fr) minmax(72px, 104px) ${rowActionSize}px`
    : isTablet
      ? "minmax(0, 1fr) minmax(104px, 136px) 36px"
      : INVESTMENT_ROW_GRID;
  const addableFields = useMemo(
    () =>
      hiddenSources.map((source) => ({
        id: source.id,
        label: source.label,
        detail: source.detail,
      })),
    [hiddenSources]
  );

  const handleAddField = (sourceId: string) => {
    const source = hiddenSources.find((entry) => entry.id === sourceId);
    if (!source) return;
    onRestoreSource(source);
  };
  const summaryMonoSize = isNarrowPhone ? 11.5 : 12.5;
  const childRowPadding = isNarrowPhone
    ? `${T.spacing.md}px 0 ${T.spacing.md}px 36px`
    : `${T.spacing.md}px 0 ${T.spacing.md}px 38px`;
  const sectionTitle = isNarrowPhone ? "Investments" : "Investment Balances";
  const sectionAccent = T.accent.portfolioAsset || T.status.green;
  const actionClusterStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 10,
    flexWrap: "wrap",
    flexShrink: 0,
    whiteSpace: "nowrap",
    justifyContent: stackHeaderActions ? "flex-start" : "flex-end",
    gridColumn: stackHeaderActions ? "2 / -1" : undefined,
  };
  const auditBadgeStyle: CSSProperties = {
    height: AUDIT_ACTION_HEIGHT,
    padding: 0,
    borderRadius: 0,
    border: "none",
    background: "transparent",
    color: T._mode === "light" ? T.text.dim : sectionAccent,
    fontSize: 9,
    fontWeight: 850,
    fontFamily: T.font.mono,
    letterSpacing: "0.05em",
    textTransform: "uppercase",
    display: "inline-flex",
    alignItems: "center",
    whiteSpace: "nowrap",
    flexShrink: 0,
  };

  return (
    <div
      style={{
        marginBottom: 0,
        position: "relative",
        overflow: "hidden",
        ...sectionOpenStyle(sectionAccent, { gap: 0, padding: "0" }),
        borderBottom: `1px solid ${T.border.subtle}`,
      }}
    >
      <div
        style={{
          minHeight: 70,
          padding: "12px 12px",
          display: "grid",
          gridTemplateColumns: stackHeaderActions ? "34px minmax(0, 1fr)" : "34px minmax(0, 1fr) auto",
          alignItems: stackHeaderActions ? "start" : "center",
          gap: 8,
          background: `linear-gradient(90deg, ${vaultColorAlpha(sectionAccent, "10")} 0%, ${vaultColorAlpha(sectionAccent, "05")} 42%, transparent 86%)`,
          borderBottom: `1px solid ${T.border.subtle}`,
          boxShadow: `inset 2px 0 0 ${vaultColorAlpha(sectionAccent, "34")}`,
        }}
      >
        <div style={sectionIconTileStyle(sectionAccent)}>
          <TrendingUp size={14} color={sectionAccent} />
        </div>
        <div
          style={{
            display: "grid",
            gap: T.spacing.xs,
            minWidth: 0,
          }}
        >
          <h2
            style={{
              margin: 0,
              fontSize: 16.5,
              fontWeight: 850,
              color: T.text.prominent || T.text.primary,
              letterSpacing: 0,
              lineHeight: 1.12,
              minWidth: 0,
              overflow: "visible",
              textOverflow: "clip",
              whiteSpace: "normal",
            }}
          >
            {sectionTitle}
          </h2>
          <div style={{ fontSize: 11, color: T.text.muted, lineHeight: 1.45 }}>
            Investment balances are included in your capital position.
          </div>
        </div>
        <div style={actionClusterStyle}>
          <span style={auditBadgeStyle}>{visibleSources.length} in audit</span>
          {visibleSources.length > 0 && (
            <div
              style={{
                minHeight: AUDIT_ACTION_HEIGHT,
                padding: 0,
                paddingLeft: 10,
                borderRadius: 0,
                border: "none",
                borderLeft: `1px solid ${vaultColorAlpha(sectionAccent, "34")}`,
                background: "transparent",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
                whiteSpace: "nowrap",
              }}
            >
              <Mono size={summaryMonoSize} weight={800} color={T._mode === "light" ? T.text.primary : sectionAccent}>
                {fmt(totalBalance)}
              </Mono>
            </div>
          )}
          <SectionAddControl
            accent={sectionAccent}
            buttonAriaLabel="Add investment balance to audit"
            options={addableFields}
            pickerLabel="Choose investment source"
            placeholder="Select balance…"
            onSelect={handleAddField}
            iconOnly={false}
            controlHeight={AUDIT_ACTION_HEIGHT}
            controlWidth={AUDIT_ACTION_WIDTH}
          />
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column" }}>
        {visibleSources.length === 0 && (
          <div
            style={{
              padding: "14px 14px 12px",
              borderRadius: 0,
              background: "transparent",
              border: "none",
            }}
          >
            <div style={{ fontSize: 12, fontWeight: 800, color: T.text.primary, marginBottom: 4 }}>
              No investment balances included yet
            </div>
            <div style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.5 }}>
              Add back only the investment balances you want this briefing to consider. Hidden empty categories stay out of the way.
            </div>
          </div>
        )}
        {visibleSources.map((source, index) => {
          const displayLabel = getInvestmentAuditSourceDisplayLabel(source);
          const showManualInput = Boolean(source.editable && source.formKey);
          const resolvedDisplayValue = showManualInput
            ? toNumber(formValues[source.formKey as "roth" | "brokerage" | "k401Balance"])
            : Number(source.amount || 0);
          const inputValue = showManualInput ? formValues[source.formKey as "roth" | "brokerage" | "k401Balance"] || "" : "";

          return (
            <div
              key={source.id}
              className="slide-up"
              style={{
                ...sectionListRowStyle(),
                display: "grid",
                gridTemplateColumns: investmentRowGrid,
                alignItems: "center",
                gap: 10,
              padding: childRowPadding,
                background: "transparent",
                borderRadius: 0,
                borderBottom: index < visibleSources.length - 1 ? `1px solid ${T.border.subtle}` : "none",
                boxShadow: "none",
                transition: "transform 0.2s ease, opacity 0.2s ease, background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease, box-shadow 0.2s ease",
              }}
            >
              <div style={{ minWidth: 0, gridColumn: isNarrowPhone ? "1 / 2" : undefined }}>
                <div style={{ display: "flex", alignItems: "flex-start", gap: 7, minWidth: 0 }}>
                  <div style={{ width: 6, height: 6, borderRadius: 3, background: sectionAccent, flexShrink: 0, marginTop: 4 }} />
                  <div style={{ minWidth: 0 }}>
                    <div
                      title={source.label}
                      style={{ fontSize: 12, fontWeight: 700, color: T.text.primary, lineHeight: 1.3 }}
                    >
                      {displayLabel}
                    </div>
                    <div style={{ fontSize: 10, color: T.text.dim, marginTop: 2 }}>
                      {source.detail}
                    </div>
                  </div>
                </div>
              </div>
              {isNarrowPhone && !showManualInput ? (
                <>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: "fit-content",
                      minHeight: rowActionSize + 2,
                      background: "transparent",
                      border: "none",
                      borderRadius: 0,
                      padding: "0 4px",
                      whiteSpace: "nowrap",
                      transition: "transform 0.2s ease, opacity 0.2s ease, background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease, box-shadow 0.2s ease",
                      justifySelf: "end",
                      alignSelf: "center",
                      flexShrink: 0,
                    }}
                  >
                    <Mono size={12.5} weight={800} color={T.text.secondary}>
                      {fmt(resolvedDisplayValue)}
                    </Mono>
                  </div>
                  <button type="button"
                    aria-label={`Remove ${source.label} from this audit`}
                    onClick={() => onRemoveSource(source.id)}
                    style={{
                      width: rowActionSize,
                      height: rowActionSize,
                    borderRadius: 0,
                    border: "none",
                    background: "transparent",
                      color: sectionAccent,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <Trash2 size={11} />
                  </button>
                </>
              ) : isNarrowPhone ? (
                <>
                  <div style={{ minWidth: 0, width: "100%", maxWidth: 168, justifySelf: "end" }}>
                    <InlineOverrideMoneyInput
                      label={`${source.label} value`}
                      value={inputValue}
                      onChange={(event) => onChangeField(source.formKey as "roth" | "brokerage" | "k401Balance", sanitizeDollar(event.target.value))}
                      placeholder="Enter value"
                      resetVisible={false}
                      accentColor={sectionAccent}
                      autoFocus={inputValue === ""}
                    />
                  </div>
                  <button type="button"
                    aria-label={`Remove ${source.label} from this audit`}
                    onClick={() => onRemoveSource(source.id)}
                    style={{
                      width: rowActionSize,
                      height: rowActionSize,
                    borderRadius: 0,
                    border: "none",
                    background: "transparent",
                      color: sectionAccent,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                      justifySelf: "end",
                      alignSelf: "center",
                    }}
                  >
                    <Trash2 size={11} />
                  </button>
                </>
              ) : (
                <>
                  {showManualInput ? (
                    <div
                      style={{
                        minWidth: 0,
                      }}
                    >
                      <InlineOverrideMoneyInput
                        label={`${source.label} value`}
                        value={inputValue}
                        onChange={(event) => onChangeField(source.formKey as "roth" | "brokerage" | "k401Balance", sanitizeDollar(event.target.value))}
                        placeholder="Enter value"
                        resetVisible={false}
                        accentColor={sectionAccent}
                        autoFocus={inputValue === ""}
                      />
                    </div>
                  ) : (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        width: "100%",
                        minHeight: rowActionSize + 2,
                        background: "transparent",
                        border: "none",
                        borderRadius: 0,
                        padding: "0 4px",
                        transition: "transform 0.2s ease, opacity 0.2s ease, background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease, box-shadow 0.2s ease",
                        flexShrink: 0,
                      }}
                    >
                      <Mono size={12.5} weight={800} color={T.text.secondary}>
                        {fmt(resolvedDisplayValue)}
                      </Mono>
                    </div>
                  )}
                  <button type="button"
                    aria-label={`Remove ${source.label} from this audit`}
                    onClick={() => onRemoveSource(source.id)}
                    style={{
                      width: rowActionSize,
                      height: rowActionSize,
                    borderRadius: 0,
                    border: "none",
                    background: "transparent",
                      color: sectionAccent,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <Trash2 size={11} />
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
