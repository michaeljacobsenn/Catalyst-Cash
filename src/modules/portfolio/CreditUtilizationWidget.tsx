import { useEffect, useMemo, useState } from "react";
import { Mono } from "../components.js";
import { T } from "../constants.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { HelpCircle } from "../icons";
import { usePrivacyMode } from "../privacyDisplay.js";
import { InlineTooltip } from "../ui.js";
import { computeCreditUtilizationSummary } from "./creditUtilization.js";
import { formatPortfolioMoney } from "./display.js";
import { SECTION_TONES, sectionOpenStyle } from "../sectionFrame.js";

function getCreditScoreStatus(score: number | null) {
    if (score == null) return null;
    if (score >= 800) return { label: "Exceptional", color: T.accent.emerald, detail: "top-tier profile" };
    if (score >= 740) return { label: "Very good", color: T.status.green, detail: "strong approval range" };
    if (score >= 670) return { label: "Good", color: T.status.green, detail: "solid profile" };
    if (score >= 580) return { label: "Fair", color: T.status.amber, detail: "improvement room" };
    return { label: "Poor", color: T.status.red, detail: "rebuild focus" };
}

export default function CreditUtilizationWidget() {
    const { cards } = usePortfolio();
    const { financialConfig, setFinancialConfig } = useSettings();
  const privacyMode = usePrivacyMode();
  const storedScore = Number(financialConfig?.creditScore);
  const creditScore = Number.isFinite(storedScore) && storedScore > 0 ? Math.round(storedScore) : null;
  const [scoreDraft, setScoreDraft] = useState(creditScore ? String(creditScore) : "");
  const draftScoreNumber = Number(scoreDraft);
  const draftScore =
    Number.isFinite(draftScoreNumber) && draftScoreNumber >= 300 && draftScoreNumber <= 850
      ? Math.round(draftScoreNumber)
      : null;
  const creditScoreStatus = getCreditScoreStatus(draftScore ?? creditScore);

    const creditCards = useMemo(() => cards.filter(c => c.cardType !== "charge" && !c.isCancelled), [cards]);

    const { totalCreditBalance, totalCreditLimit, creditUtilization, gaugeUtilization } = useMemo(
        () => computeCreditUtilizationSummary(creditCards),
        [creditCards]
    );

    let utilColor = T.accent.emerald;
    let utilLabel = "Excellent";
    if (creditUtilization >= 30) {
        utilColor = T.status.green;
        utilLabel = "Good";
    }
    if (creditUtilization >= 50) {
        utilColor = T.status.amber;
        utilLabel = "Fair";
    }
    if (creditUtilization >= 75) {
        utilColor = T.status.red;
        utilLabel = "High";
    }
    if (totalCreditLimit === 0) utilLabel = "N/A";

    const gaugeSize = 48;
    const gaugeCenter = gaugeSize / 2;
    const gaugeStrokeInset = 3;
    const stroke = 6;
    const normalizedRadius = gaugeCenter - gaugeStrokeInset - stroke * 0.5;
    const circumference = normalizedRadius * 2 * Math.PI;
    const strokeDashoffset = circumference - (gaugeUtilization / 100) * circumference;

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
  setFinancialConfig((prev) => ({
    ...prev,
    creditScore: normalized,
  }));
};

    if (creditCards.length === 0) return null;

    return (
        <div style={{ marginTop: 16 }}>
            <div style={{
                ...sectionOpenStyle(SECTION_TONES.primary, { gap: 12, padding: "16px 0 0" }),
                borderBottom: `1px solid ${T.border.subtle}`,
                paddingBottom: 16,
                boxSizing: "border-box",
                maxWidth: "100%",
                overflow: "hidden",
            }}>
                <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 48px", alignItems: "flex-start", gap: 12 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <h3
                            style={{
                                margin: 0,
                                fontSize: 13,
                                fontWeight: 800,
                                color: T.text.primary,
                                display: "flex",
                                alignItems: "center",
                                gap: 6,
                            }}
                        >
                            Credit Utilization
                            <InlineTooltip term="Shows your total statement balances against total credit limits. Excludes charge cards.">
                                <HelpCircle size={14} color={T.text.dim} />
                            </InlineTooltip>
                        </h3>
                        <p style={{ fontSize: 12, color: T.text.dim, margin: "4px 0 0", fontWeight: 500 }}>
                            {totalCreditLimit === 0 ? (
                                "No credit limits set"
                            ) : (
                                <>
                                    <span style={{ color: utilColor, fontWeight: 700 }}>{utilLabel}</span>: using{" "}
                                    {creditUtilization.toFixed(1)}% of limit
                                </>
                            )}
                        </p>
                        {totalCreditLimit > 0 && (
                            <div
                                style={{
                                    marginTop: 10,
                                    height: 7,
                                    borderRadius: 999,
                                    background: T.bg.surface,
                                    overflow: "hidden",
                                    border: `1px solid ${T.border.subtle}`,
                                    maxWidth: 220,
                                }}
                            >
                                <div
                                    style={{
                                        width: `${Math.max(4, gaugeUtilization)}%`,
                                        height: "100%",
                                        background: `linear-gradient(90deg, ${utilColor}, ${T.accent.primary})`,
                                        borderRadius: 999,
                                        transition: "width .45s cubic-bezier(0.16, 1, 0.3, 1)",
                                    }}
                                />
                            </div>
                        )}
                        <div
                            style={{
                                marginTop: 12,
                                display: "flex",
                                alignItems: "center",
                                gap: 7,
                                maxWidth: "100%",
                                flexWrap: "wrap",
                            }}
                        >
                            <span
                                style={{
                                    flexShrink: 0,
                                    fontSize: 10,
                                    color: T.text.dim,
                                    fontWeight: 800,
                                    textTransform: "uppercase",
                                    letterSpacing: "0.05em",
                                }}
                            >
                                Credit score
                            </span>
                            <div style={{ display: "inline-flex", alignItems: "center", gap: 7, flexWrap: "wrap", minWidth: 0 }}>
                                <input
                                    aria-label="Manual credit score"
                                    type="text"
                                    inputMode="numeric"
                                    pattern="[0-9]*"
                                    value={scoreDraft}
                                    onChange={(event) => setScoreDraft(event.target.value.replace(/\D/g, "").slice(0, 3))}
                                    onBlur={saveCreditScore}
                                    onKeyDown={(event) => {
                                        if (event.key === "Enter") {
                                            event.currentTarget.blur();
                                        }
                                    }}
                                    placeholder="Add"
                  style={{
                    width: 44,
                    height: 24,
                    minHeight: 26,
                    padding: 0,
                                        border: "none",
                                        borderRadius: 0,
                                        background: "transparent",
                                        color: scoreDraft ? T.text.primary : T.text.dim,
                                        caretColor: T.text.primary,
                                        fontSize: 12,
                                        fontWeight: 900,
                                        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                                        textAlign: "center",
                                        textAlignLast: "center",
                                        outline: "none",
                                        lineHeight: 1,
                                        boxSizing: "border-box",
                                        display: "block",
                                        margin: 0,
                                        appearance: "textfield",
                                        WebkitAppearance: "none",
                                    }}
                                />
                                {creditScoreStatus && (
                                    <span
                  style={{
                    display: "inline",
                    padding: 0,
                                            border: "none",
                                            borderRadius: 0,
                                            background: "transparent",
                                            color: creditScoreStatus.color,
                                            fontSize: 11,
                                            fontWeight: 850,
                                            whiteSpace: "nowrap",
                                        }}
                                        title={creditScoreStatus.detail}
                                    >
                                        {creditScoreStatus.label}
                                    </span>
                                )}
                            </div>
                        </div>
                    </div>
                    <div
                        style={{
                            position: "relative",
                            width: gaugeSize,
                            height: gaugeSize,
                            justifySelf: "end",
                            flexShrink: 0,
                            marginTop: totalCreditLimit > 0 ? 30 : 14,
                        }}
                    >
                        <svg
                            width={gaugeSize}
                            height={gaugeSize}
                            viewBox={`0 0 ${gaugeSize} ${gaugeSize}`}
                            style={{ display: "block", overflow: "visible" }}
                        >
                            <circle
                                stroke={T.border.default}
                                fill="transparent"
                                strokeWidth={stroke}
                                r={normalizedRadius}
                                cx={gaugeCenter}
                                cy={gaugeCenter}
                            />
                            <circle
                                stroke={utilColor}
                                fill="transparent"
                                strokeWidth={stroke}
                                strokeDasharray={circumference + " " + circumference}
                                style={{ strokeDashoffset, transition: "stroke-dashoffset 0.5s ease-in-out" }}
                                strokeLinecap="round"
                                r={normalizedRadius}
                                cx={gaugeCenter}
                                cy={gaugeCenter}
                                transform={`rotate(-90 ${gaugeCenter} ${gaugeCenter})`}
                            />
                        </svg>
                        <div
                            style={{
                                position: "absolute",
                                top: 0,
                                left: 0,
                                right: 0,
                                bottom: 0,
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                fontSize: 11,
                                fontWeight: 800,
                                color: T.text.primary,
                            }}
                        >
                            {Math.round(creditUtilization)}%
                        </div>
                    </div>
                </div>
                {totalCreditLimit > 0 && (
                    <div style={{ display: "flex", justifyContent: "space-between", marginTop: 14, paddingTop: 12, borderTop: `1px solid ${T.border.subtle}`, gap: 16, minWidth: 0, flexWrap: "wrap" }}>
                        <div style={{ display: "flex", alignItems: "baseline", gap: 7 }}>
                            <p style={{ margin: 0, fontSize: 10, color: T.text.dim, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                                Total Balances
                            </p>
                            <Mono size={15} weight={800} color={T.text.primary}>
                                {totalCreditBalance > 0 ? formatPortfolioMoney(totalCreditBalance, privacyMode) : formatPortfolioMoney("$0", privacyMode)}
                            </Mono>
                        </div>
                        <div style={{ display: "flex", alignItems: "baseline", gap: 7 }}>
                            <p style={{ margin: 0, fontSize: 10, color: T.text.dim, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                                Total Credit
                            </p>
                            <Mono size={15} weight={800} color={T.text.primary}>
                                {formatPortfolioMoney(totalCreditLimit, privacyMode)}
                            </Mono>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
