// DEBT PAYOFF SIMULATOR — Interactive debt payoff planner
import { useMemo, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { CatalystCashConfig, Card as PortfolioCard, Renewal } from "../../types/index.js";
import { Mono } from "../components.js";
import { T } from "../constants.js";
import type { DebtPayoffInput, PayoffStrategy } from "../debtPayoff.js";
import { simulateDebtPayoff } from "../debtPayoff.js";
import { buildDebtPayoffInputs } from "../debtPayoffInputs.js";
import ScenarioSandbox from "../dashboard/ScenarioSandbox.js";
import { haptic } from "../haptics.js";
import { Sparkles } from "../icons";
import UiGlyph from "../UiGlyph.js";
import {
  AdviceCallout,
  FLAT_CARD_STYLE,
  formatCurrency,
  formatDuration,
  formatMonthDifference,
  formatPayoffMonth,
  MetricCell,
  PAYOFF_STRATEGIES,
  PayoffPath,
  DebtSimulatorSheet,
} from "./DebtSimulatorParts.js";
import { Card } from "../ui.js";
import "./DebtSimulator.css";

interface DebtSimulatorProps {
  cards?: PortfolioCard[];
  financialConfig?: CatalystCashConfig;
  renewals?: Renewal[];
  portfolioMarketValue?: number;
  showDebtFreeState?: boolean;
}

function triggerHaptic(type: "selection" | "light") {
  void haptic[type]();
}

export default function DebtSimulator({
  cards = [],
  financialConfig,
  renewals = [],
  portfolioMarketValue = 0,
  showDebtFreeState = false,
}: DebtSimulatorProps) {
  const [extraPayment, setExtraPayment] = useState(100);
  const [showSim, setShowSim] = useState(false);
  const [activeStrategy, setActiveStrategy] = useState<PayoffStrategy>("avalanche");
  const [showSandbox, setShowSandbox] = useState(false);
  const projectionStartDate = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const debts = useMemo<DebtPayoffInput[]>(
    () => buildDebtPayoffInputs(cards, financialConfig),
    [cards, financialConfig]
  );

  const defaultApr = Number(financialConfig?.defaultAPR) || 0;
  const avalanche = useMemo(
    () =>
      simulateDebtPayoff(debts, {
        strategy: "avalanche",
        extraMonthlyPayment: extraPayment,
        startDate: projectionStartDate,
        defaultApr,
      }),
    [debts, defaultApr, extraPayment, projectionStartDate]
  );
  const snowball = useMemo(
    () =>
      simulateDebtPayoff(debts, {
        strategy: "snowball",
        extraMonthlyPayment: extraPayment,
        startDate: projectionStartDate,
        defaultApr,
      }),
    [debts, defaultApr, extraPayment, projectionStartDate]
  );
  const baselineProjection = useMemo(
    () =>
      simulateDebtPayoff(debts, {
        strategy: activeStrategy,
        extraMonthlyPayment: 0,
        startDate: projectionStartDate,
        defaultApr,
      }),
    [activeStrategy, debts, defaultApr, projectionStartDate]
  );

  const totalDebt = avalanche.startingBalance;
  if (totalDebt < 50) {
    if (!showDebtFreeState) return null;
    return (
      <Card animate delay={400} style={FLAT_CARD_STYLE}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <UiGlyph glyph="✅" size={20} color={T.status.green} />
          <div>
            <div style={{ fontSize: 13, fontWeight: 800, color: T.text.primary }}>Debt Payoff Simulator</div>
            <div style={{ fontSize: 11, color: T.status.green, marginTop: 2 }}>All tracked debts are paid off in this snapshot.</div>
          </div>
        </div>
      </Card>
    );
  }

  const activeProjection = activeStrategy === "avalanche" ? avalanche : snowball;
  const otherProjection = activeStrategy === "avalanche" ? snowball : avalanche;
  const interestDifference = Math.abs(avalanche.totalInterest - snowball.totalInterest);
  const activeCostsMore = activeProjection.totalInterest > otherProjection.totalInterest + 0.5;
  const strategyMonthDifference =
    activeProjection.months !== null && otherProjection.months !== null
      ? Math.abs(activeProjection.months - otherProjection.months)
      : 0;
  const savedInterest = Math.max(0, baselineProjection.totalInterest - activeProjection.totalInterest);
  const savedMonths =
    baselineProjection.months !== null && activeProjection.months !== null
      ? Math.max(0, baselineProjection.months - activeProjection.months)
      : 0;
  const sliderMax = Math.min(5000, Math.max(1000, Math.ceil(totalDebt / 10000) * 500));
  const sliderFill = Math.min(100, (extraPayment / sliderMax) * 100);
  const rangeStyle = {
    "--debt-range-fill": sliderFill + "%",
    "--debt-range-active": T.accent.emerald,
    "--debt-range-track": T.border.default,
    "--debt-range-thumb": T.text.primary,
    "--debt-range-thumb-ring": T.accent.emerald,
    "--debt-range-thumb-shadow": T.bg.base,
    "--debt-range-focus": T.accent.emeraldDim,
  } as CSSProperties;

  let advice: ReactNode;
  if (!activeProjection.isPayoffPossible) {
    const minimumExtra = Math.ceil(activeProjection.minimumExtraToProgress);
    advice = (
      <AdviceCallout
        icon="⚠️"
        title="Payment plan needs adjustment"
        tone={T.status.amber}
        body={
          minimumExtra > 0
            ? "This budget does not cover the highest modeled monthly interest state. Add at least " +
              formatCurrency(minimumExtra) +
              "/mo to begin reducing principal, then recalculate."
            : "These inputs do not clear every balance within 50 years. Increase the payment or verify the APR and minimum-payment details."
        }
      />
    );
  } else if (interestDifference < 1) {
    advice = (
      <AdviceCallout
        icon="↔️"
        title="Strategies are effectively tied"
        tone={T.status.blue}
        body="The projected interest difference is under $1. Choose the order you are most likely to follow consistently."
      />
    );
  } else if (activeCostsMore) {
    advice = (
      <AdviceCallout
        icon="💡"
        title="Know the tradeoff"
        tone={T.status.blue}
        body={
          (activeStrategy === "snowball" ? "Snowball" : "Avalanche") +
          " is projected to cost " +
          formatCurrency(interestDifference) +
          " more in interest under the same monthly budget." +
          (strategyMonthDifference > 0
            ? " The lower-cost path also finishes " + formatMonthDifference(strategyMonthDifference) + " sooner."
            : "") +
          " A motivation-first order can still be deliberate if it helps you stay consistent."
        }
      />
    );
  } else {
    advice = (
      <AdviceCallout
        icon="✅"
        title="Lower-interest path"
        tone={T.status.green}
        body={
          (activeStrategy === "avalanche" ? "Avalanche" : "Snowball") +
          " is projected to save " +
          formatCurrency(interestDifference) +
          " in interest under the same " +
          formatCurrency(activeProjection.paymentBudget) +
          " monthly budget." +
          (strategyMonthDifference > 0
            ? " It also finishes " + formatMonthDifference(strategyMonthDifference) + " sooner."
            : "")
        }
      />
    );
  }

  if (!showSim) {
    return (
      <Card
        animate
        delay={400}
        style={{ ...FLAT_CARD_STYLE, cursor: "pointer", padding: "12px 16px" }}
        onClick={() => setShowSim(true)}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <UiGlyph glyph="⚡" size={18} color={T.accent.primary} />
            <div>
              <div style={{ fontSize: 13, fontWeight: 700 }}>Debt Payoff Simulator</div>
              <div style={{ fontSize: 11, color: T.text.dim }}>Compare payoff methods and monthly payments</div>
            </div>
          </div>
          <div aria-hidden="true" style={{ fontSize: 20, color: T.text.dim }}>›</div>
        </div>
      </Card>
    );
  }

  return (
    <DebtSimulatorSheet
      ariaLabel="Debt payoff simulator"
      onClose={() => setShowSim(false)}
    >
      <div
        style={{
          ...FLAT_CARD_STYLE,
          position: "relative",
          padding: "12px 16px 14px",
        }}
      >
      {showSandbox && (
        <ScenarioSandbox
          financialConfig={financialConfig}
          cards={cards}
          renewals={renewals}
          portfolioMarketValue={portfolioMarketValue}
          onClose={() => setShowSandbox(false)}
        />
      )}

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <UiGlyph glyph="⚡" size={17} color={T.accent.primary} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 800, color: T.text.primary }}>Debt Payoff Simulator</div>
            <div style={{ fontSize: 9.5, color: T.text.dim, marginTop: 1 }}>Monthly projection · rolls payments forward</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowSim(false)}
          className="hover-btn"
          aria-label="Close debt payoff simulator"
          autoFocus
          style={{
            minWidth: 44,
            padding: "0 4px",
            background: "none",
            border: "none",
            color: T.text.dim,
            fontSize: 9.5,
            fontWeight: 800,
            fontFamily: T.font.mono,
            letterSpacing: "0.05em",
          }}
        >
          CLOSE
        </button>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) auto",
          alignItems: "center",
          gap: 12,
          padding: "7px 0 10px",
          borderRadius: 0,
          background: "transparent",
          border: "none",
          marginBottom: 0,
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ color: T.text.dim, fontSize: 9, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 2 }}>
            Total debt
          </div>
          <Mono size={25} weight={800} color={T.status.red} style={{ display: "block", lineHeight: 1 }}>
            {formatCurrency(totalDebt)}
          </Mono>
          <div style={{ color: T.text.muted, fontSize: 9.5, marginTop: 5 }}>
            {activeProjection.perDebt.length} balance{activeProjection.perDebt.length === 1 ? "" : "s"} · {formatCurrency(activeProjection.minimumPaymentTotal)}/mo expected minimums
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            triggerHaptic("selection");
            setShowSandbox(true);
          }}
          className="hover-btn"
          aria-label="Launch what-if sandbox"
          style={{
            gap: 5,
            minHeight: 40,
            minWidth: 88,
            padding: "0 11px",
            borderRadius: T.radius.sm,
            background: "transparent",
            border: "1px solid " + T.accent.emeraldSoft,
            color: T.accent.emerald,
            fontSize: 10.5,
            fontWeight: 800,
          }}
        >
          <Sparkles size={13} />
          What-if
        </button>
      </div>

      <div
        role="group"
        aria-label="Payoff strategy"
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 0,
          padding: 0,
          borderRadius: 0,
          background: "transparent",
          border: "none",
          borderBottom: "1px solid " + T.border.subtle,
          marginBottom: 0,
        }}
      >
        {PAYOFF_STRATEGIES.map(strategy => {
          const active = activeStrategy === strategy.id;
          return (
            <button
              type="button"
              key={strategy.id}
              aria-pressed={active}
              aria-label={strategy.label + ": " + strategy.sub}
              onClick={() => {
                triggerHaptic("selection");
                setActiveStrategy(strategy.id);
              }}
              style={{
                minHeight: 44,
                padding: "5px 8px",
                border: "none",
                borderBottom: "2px solid " + (active ? T.accent.primary : "transparent"),
                borderRadius: 0,
                background: "transparent",
                boxShadow: "none",
                color: active ? T.text.primary : T.text.dim,
                transition: "background-color 180ms ease, border-color 180ms ease, color 180ms ease",
              }}
            >
              <span style={{ display: "block", minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 11.5, fontWeight: 800, lineHeight: 1.1 }}>{strategy.label}</span>
                <span style={{ display: "block", color: active ? T.text.secondary : T.text.muted, fontSize: 8.5, marginTop: 3, lineHeight: 1.1 }}>
                  {strategy.sub}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <div aria-live="polite">
        <PayoffPath projection={activeProjection} strategy={activeStrategy} />

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 16,
            padding: "10px 0 9px",
            borderBottom: "1px solid " + T.border.subtle,
            marginBottom: 0,
          }}
        >
          <MetricCell
            label="Debt-free"
            value={formatDuration(activeProjection.months)}
            detail={formatPayoffMonth(activeProjection.debtFreeDate)}
          />
          <MetricCell
            label="Total interest"
            value={formatCurrency(activeProjection.totalInterest)}
            detail="Projected over payoff"
            color={T.status.red}
          />
        </div>
      </div>

      <div
        style={{
          padding: "10px 0 9px",
          borderRadius: 0,
          border: "none",
          borderBottom: "1px solid " + T.border.subtle,
          background: "transparent",
          marginBottom: 0,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div>
            <div style={{ color: T.text.secondary, fontSize: 10, fontWeight: 800, letterSpacing: "0.06em", textTransform: "uppercase" }}>
              Extra monthly payment
            </div>
            <div style={{ color: T.text.muted, fontSize: 9.5, marginTop: 2 }}>
              Expected minimums · {formatCurrency(activeProjection.minimumPaymentTotal)}/mo · total budget {formatCurrency(activeProjection.paymentBudget)}/mo
            </div>
          </div>
          <Mono size={14} weight={800} color={T.accent.emerald}>
            +{formatCurrency(extraPayment)}/mo
          </Mono>
        </div>
        <input
          type="range"
          className="debt-payoff-range"
          data-unstyled="true"
          min={0}
          max={sliderMax}
          step={25}
          value={extraPayment}
          aria-label="Extra monthly debt payment"
          aria-valuetext={formatCurrency(extraPayment) + " per month beyond minimum payments"}
          onChange={event => setExtraPayment(Number.parseInt(event.target.value, 10) || 0)}
          onPointerUp={() => triggerHaptic("light")}
          style={rangeStyle}
        />
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: -6 }}>
          <span style={{ fontSize: 9, color: T.text.muted, fontFamily: T.font.mono }}>$0</span>
          <span style={{ fontSize: 9, color: T.text.muted, fontFamily: T.font.mono }}>{formatCurrency(sliderMax)}</span>
        </div>
        {extraPayment > 0 && activeProjection.isPayoffPossible && (
          <div style={{ color: T.text.secondary, fontSize: 9.5, lineHeight: 1.4, marginTop: 7 }}>
            {savedMonths > 0 || savedInterest >= 1
              ? "At this level, the projection saves " +
                (savedMonths > 0 ? formatMonthDifference(savedMonths) : "time") +
                (savedInterest >= 1 ? " and " + formatCurrency(savedInterest) + " in interest" : "") +
                " versus minimums only."
              : "This payment is included in the monthly payoff budget."}
          </div>
        )}
      </div>

      <div style={{ paddingTop: 7, marginBottom: 6 }}>{advice}</div>

      {activeProjection.estimatedMinimumCount > 0 && (
        <div style={{ color: T.status.amber, fontSize: 10, lineHeight: 1.4, marginBottom: 6 }}>
          {activeProjection.estimatedMinimumCount} missing minimum payment
          {activeProjection.estimatedMinimumCount === 1 ? " uses" : "s use"} a planning estimate: the greatest of $40, 2% of balance, or 1% plus monthly interest. Replace {activeProjection.estimatedMinimumCount === 1 ? "it" : "them"} with the statement amount for the most accurate definition of “extra.”
        </div>
      )}
      {activeProjection.aprFallbackCount > 0 && (
        <div style={{ color: T.status.amber, fontSize: 10, lineHeight: 1.4, marginBottom: 6 }}>
          {activeProjection.aprFallbackCount} missing APR
          {activeProjection.aprFallbackCount === 1 ? " uses" : "s use"} the {defaultApr.toFixed(2)}% planning fallback. Enter each statement APR to remove that assumption.
        </div>
      )}
      {activeProjection.promoDebtCount > 0 && (
        <div style={{ color: T.status.amber, fontSize: 10, lineHeight: 1.4, marginBottom: 6 }}>
          Promo APRs switch to the entered standard APR on the entered expiration date. Deferred-interest back charges are not included; verify promotional terms before relying on this estimate.
        </div>
      )}
      {activeProjection.incompletePromoCount > 0 && (
        <div style={{ color: T.status.amber, fontSize: 10, lineHeight: 1.4, marginBottom: 6 }}>
          {activeProjection.incompletePromoCount} promo {activeProjection.incompletePromoCount === 1 ? "entry is" : "entries are"} missing a valid rate or expiration date, so the standard APR is used instead of assuming 0%.
        </div>
      )}
      <div style={{ color: T.text.muted, fontSize: 9.5, lineHeight: 1.45 }}>
        Estimate only. Uses monthly APR/12 interest, no new charges or fees, on-time payments, and a fixed total budget that rolls freed payments forward. Statements may use daily balances and multiple APR buckets. Protect essential bills and your emergency buffer before adding extra.
      </div>
      </div>
    </DebtSimulatorSheet>
  );
}
