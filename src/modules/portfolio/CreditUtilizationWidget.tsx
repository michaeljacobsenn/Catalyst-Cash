import { useEffect, useMemo, useState } from "react";

import { Mono } from "../components.js";
import { T } from "../constants.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { HelpCircle } from "../icons";
import { SECTION_TONES, sectionOpenStyle } from "../sectionFrame.js";
import { InlineTooltip } from "../ui.js";
import { computeCreditUtilizationSummary } from "./creditUtilization.js";
import { usePlaidReconnectConnectionIds } from "./usePlaidReconnectConnectionIds.js";

export function getCreditScoreStatus(score: number | null) {
  if (score == null) return null;
  if (score >= 800) return { label: "Exceptional", color: T.accent.emerald, detail: "top-tier profile" };
  if (score >= 760) return { label: "Very good", color: T.status.green, detail: "strong profile" };
  if (score >= 720) return { label: "Good", color: T.status.green, detail: "healthy profile" };
  if (score >= 680) return { label: "Fair", color: T.status.amber, detail: "improvement room" };
  return { label: "Poor", color: T.status.red, detail: "rebuild focus" };
}

export function getUtilizationStatus(utilization: number, hasLimit: boolean) {
  if (!hasLimit) return { label: "Limits needed", color: T.text.dim };
  if (utilization < 10) return { label: "Excellent", color: T.status.green };
  if (utilization < 30) return { label: "Good", color: T.status.green };
  if (utilization < 50) return { label: "Elevated", color: T.status.amber };
  if (utilization < 75) return { label: "High", color: T.status.red };
  return { label: "Very high", color: T.status.red };
}

export default function CreditUtilizationWidget() {
  const { cards } = usePortfolio();
  const { financialConfig, setFinancialConfig } = useSettings();
  const storedScore = Number(financialConfig?.creditScore);
  const creditScore = Number.isFinite(storedScore) && storedScore > 0 ? Math.round(storedScore) : null;
  const [scoreDraft, setScoreDraft] = useState(creditScore ? String(creditScore) : "");
  const draftScoreNumber = Number(scoreDraft);
  const draftScore =
    Number.isFinite(draftScoreNumber) && draftScoreNumber >= 300 && draftScoreNumber <= 850
      ? Math.round(draftScoreNumber)
      : null;
  const creditScoreStatus = getCreditScoreStatus(draftScore ?? creditScore);

  const creditCards = useMemo(
    () => cards.filter((card) => card.cardType !== "charge" && card.type !== "business" && !card.isCancelled),
    [cards]
  );
  const reconnectConnectionIds = usePlaidReconnectConnectionIds(cards);
  const {
    creditUtilization,
    gaugeUtilization,
    hasKnownLimit,
  } = useMemo(
    () => computeCreditUtilizationSummary(creditCards, reconnectConnectionIds),
    [creditCards, reconnectConnectionIds]
  );
  const displayUtilization = creditUtilization ?? 0;
  const hasLimit = hasKnownLimit;
  const utilizationStatus = getUtilizationStatus(displayUtilization, hasLimit);

  useEffect(() => {
    setScoreDraft(creditScore ? String(creditScore) : "");
  }, [creditScore]);

  const saveCreditScore = () => {
    const normalized = Math.round(Number(scoreDraft));
    if (!Number.isFinite(normalized) || normalized < 300 || normalized > 850) {
      setScoreDraft(creditScore ? String(creditScore) : "");
      return;
    }
    if (normalized === creditScore) return;
    setFinancialConfig((previous) => ({
      ...previous,
      creditScore: normalized,
    }));
  };

  if (creditCards.length === 0) return null;

  return (
    <div style={{ marginTop: 8 }} data-credit-utilization-widget="true">
      <div
        style={{
          ...sectionOpenStyle(SECTION_TONES.primary, { gap: 7, padding: "9px 0 10px" }),
          borderBottom: `1px solid ${T.border.subtle}`,
          boxSizing: "border-box",
          maxWidth: "100%",
        }}
      >
        <div
          data-credit-utilization-summary="true"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "nowrap",
            minWidth: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "nowrap", minWidth: 0 }}>
            <h3
              style={{
                margin: 0,
                fontSize: 12,
                fontWeight: 850,
                color: T.text.primary,
                display: "flex",
                alignItems: "center",
                gap: 5,
                whiteSpace: "nowrap",
              }}
            >
              Credit Utilization
              <InlineTooltip term="Uses current balances divided by reported limits across active personal credit cards. Charge and business cards are excluded. Lower is generally better; 30% is a monitoring threshold, not a score guarantee.">
                <HelpCircle size={13} color={T.text.dim} />
              </InlineTooltip>
            </h3>
            <Mono size={13.5} weight={950} color={hasLimit ? utilizationStatus.color : T.text.dim}>
              {hasLimit ? `${displayUtilization.toFixed(1)}%` : "—"}
            </Mono>
            <span style={{ color: utilizationStatus.color, fontSize: 10, fontWeight: 850, whiteSpace: "nowrap" }}>
              {utilizationStatus.label}
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
            <span style={{ color: T.text.dim, fontSize: 9, fontWeight: 850, textTransform: "uppercase", letterSpacing: "0.05em", whiteSpace: "nowrap" }}>
              Score
            </span>
            <input
              aria-label="Manual credit score"
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              value={scoreDraft}
              onChange={(event) => setScoreDraft(event.target.value.replace(/\D/g, "").slice(0, 3))}
              onBlur={saveCreditScore}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
              placeholder="Add"
              style={{
                width: scoreDraft ? 32 : 38,
                height: 20,
                minHeight: 20,
                padding: 0,
                border: "none",
                borderBottom: `1px solid ${scoreDraft ? T.border.subtle : T.accent.primarySoft}`,
                borderRadius: 0,
                background: "transparent",
                color: scoreDraft ? T.text.primary : T.accent.primary,
                caretColor: T.text.primary,
                fontSize: 11.5,
                fontWeight: 900,
                fontFamily: T.font.mono,
                textAlign: "left",
                outline: "none",
                lineHeight: 1,
                boxSizing: "border-box",
                appearance: "textfield",
                WebkitAppearance: "none",
              }}
            />
            {creditScoreStatus ? (
              <span
                title={creditScoreStatus.detail}
                style={{ color: creditScoreStatus.color, fontSize: 9.5, fontWeight: 850, whiteSpace: "nowrap" }}
              >
                {creditScoreStatus.label}
              </span>
            ) : null}
          </div>
        </div>
        {hasLimit ? (
          <div
            role="meter"
            data-credit-utilization-tone={utilizationStatus.label.toLowerCase().replace(/\s+/g, "-")}
            aria-label={`Credit utilization ${displayUtilization.toFixed(1)} percent`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(displayUtilization * 10) / 10}
            aria-valuetext={`${displayUtilization.toFixed(1)} percent, ${utilizationStatus.label}`}
            style={{
              height: 5,
              borderRadius: 999,
              background: T.bg.surface,
              overflow: "hidden",
              border: `1px solid ${T.border.subtle}`,
            }}
          >
            <div
              style={{
                width: `${gaugeUtilization}%`,
                minWidth: gaugeUtilization > 0 ? 3 : 0,
                height: "100%",
                borderRadius: 999,
                background: utilizationStatus.color,
                transition: "width .45s cubic-bezier(0.16, 1, 0.3, 1)",
              }}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
