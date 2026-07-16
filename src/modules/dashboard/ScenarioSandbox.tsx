import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import type { Card, CatalystCashConfig, Renewal } from "../../types/index.js";
import { Mono } from "../components.js";
import { T } from "../constants.js";
import { computeFireProjection } from "../fire.js";
import { haptic } from "../haptics.js";
import { X } from "../icons";
import UiGlyph from "../UiGlyph.js";
import "./ScenarioSandbox.css";

interface ScenarioSandboxProps {
  financialConfig?: Partial<CatalystCashConfig> | undefined;
  renewals?: Renewal[];
  cards?: Card[];
  portfolioMarketValue?: number;
  onClose: () => void;
}

interface ScenarioControlProps {
  id: string;
  label: string;
  description: string;
  value: number;
  favorable: boolean;
  presets: number[];
  onChange: (value: number) => void;
  onSelect: (value: number) => void;
}

const MIN_OFFSET = -5000;
const MAX_OFFSET = 5000;
const OFFSET_RANGE = MAX_OFFSET - MIN_OFFSET;
const ZERO_POSITION = ((0 - MIN_OFFSET) / OFFSET_RANGE) * 100;

function clampOffset(value: number) {
  return Math.min(MAX_OFFSET, Math.max(MIN_OFFSET, value));
}

function formatSignedCurrency(value: number) {
  if (value === 0) return "$0";
  const amount = Math.abs(value).toLocaleString("en-US", { maximumFractionDigits: 0 });
  return `${value > 0 ? "+" : "−"}$${amount}`;
}

function formatCompactCurrency(value: number) {
  const amount = Math.max(0, Number(value) || 0);
  if (amount >= 1000000) {
    return `$${(amount / 1000000).toLocaleString("en-US", { maximumFractionDigits: 2 })}M`;
  }
  if (amount >= 1000) {
    return `$${(amount / 1000).toLocaleString("en-US", { maximumFractionDigits: 0 })}k`;
  }
  return amount.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
}

function formatYears(years: number | null) {
  if (years === null) return "Not on track";
  if (years === 0) return "Ready";
  const display = years < 10 ? years.toFixed(1) : Math.ceil(years).toString();
  return `${display}y`;
}

function ScenarioControl({
  id,
  label,
  description,
  value,
  favorable,
  presets,
  onChange,
  onSelect,
}: ScenarioControlProps) {
  const position = ((value - MIN_OFFSET) / OFFSET_RANGE) * 100;
  const rangeStart = Math.min(position, ZERO_POSITION);
  const rangeEnd = Math.max(position, ZERO_POSITION);
  const tone = value === 0 ? T.text.secondary : favorable ? T.status.green : T.status.red;
  const rangeStyle = {
    "--scenario-range-start": `${rangeStart}%`,
    "--scenario-range-end": `${rangeEnd}%`,
    "--scenario-range-active": tone,
    "--scenario-range-track": T.border.default,
    "--scenario-range-zero": T.text.dim,
    "--scenario-range-thumb": T.text.primary,
    "--scenario-range-ring": tone,
    "--scenario-range-shadow": T.bg.base,
    "--scenario-range-focus": value === 0 ? T.border.focus : tone,
  } as CSSProperties;

  return (
    <section className="scenario-sandbox-control" aria-labelledby={`${id}-label`}>
      <div className="scenario-sandbox-control-header">
        <div>
          <label id={`${id}-label`} htmlFor={id} className="scenario-sandbox-control-label">
            {label}
          </label>
          <div className="scenario-sandbox-control-description">{description}</div>
        </div>
        <Mono
          size={14}
          weight={800}
          color={tone}
          style={{ whiteSpace: "nowrap" }}
        >
          {formatSignedCurrency(value)}
          <span className="scenario-sandbox-value-unit">/mo</span>
        </Mono>
      </div>

      <input
        id={id}
        className="scenario-sandbox-range"
        type="range"
        min={MIN_OFFSET}
        max={MAX_OFFSET}
        step={100}
        value={value}
        aria-valuetext={`${formatSignedCurrency(value)} per month`}
        onChange={event => onChange(Number(event.target.value))}
        onPointerUp={() => void haptic.selection()}
        style={rangeStyle}
      />

      <div className="scenario-sandbox-scale" aria-hidden="true">
        <span>−$5k</span>
        <span>No change</span>
        <span>+$5k</span>
      </div>

      <div className="scenario-sandbox-preset-label">Try a preset</div>
      <div className="scenario-sandbox-adjustments" aria-label={`Quick ${label.toLowerCase()} adjustments`}>
        {presets.map(preset => {
          return (
            <button
              type="button"
              key={preset}
              onClick={() => onSelect(preset)}
              aria-label={`Set ${label.toLowerCase()} to ${formatSignedCurrency(preset)}`}
              aria-pressed={value === preset}
            >
              {formatSignedCurrency(preset)}
            </button>
          );
        })}
      </div>
    </section>
  );
}

export default function ScenarioSandbox({
  financialConfig = {},
  renewals = [],
  cards = [],
  portfolioMarketValue = 0,
  onClose,
}: ScenarioSandboxProps) {
  const [incomeOffset, setIncomeOffset] = useState(0);
  const [expenseOffset, setExpenseOffset] = useState(0);
  const backdropPointerId = useRef<number | null>(null);

  const baselineResult = useMemo(
    () => computeFireProjection({ financialConfig, renewals, cards, portfolioMarketValue }),
    [cards, financialConfig, portfolioMarketValue, renewals]
  );
  const scenarioResult = useMemo(
    () => computeFireProjection({
      financialConfig,
      renewals,
      cards,
      portfolioMarketValue,
      monthlyIncomeChange: incomeOffset,
      monthlyExpenseChange: expenseOffset,
    }),
    [cards, expenseOffset, financialConfig, incomeOffset, portfolioMarketValue, renewals]
  );

  const yearsSaved =
    baselineResult.projectedYearsToFire !== null && scenarioResult.projectedYearsToFire !== null
      ? baselineResult.projectedYearsToFire - scenarioResult.projectedYearsToFire
      : null;
  const createsProjectedPath =
    baselineResult.projectedYearsToFire === null && scenarioResult.projectedYearsToFire !== null;
  const losesProjectedPath =
    baselineResult.projectedYearsToFire !== null && scenarioResult.projectedYearsToFire === null;
  const hasChanges = incomeOffset !== 0 || expenseOffset !== 0;
  const scenarioTone =
    createsProjectedPath
      ? T.status.green
      : losesProjectedPath
        ? T.status.red
        : yearsSaved === null
      ? T.status.amber
      : yearsSaved > 0
        ? T.status.green
        : yearsSaved < 0
          ? T.status.red
          : T.text.secondary;
  const absoluteYearsSaved = yearsSaved === null ? null : Math.abs(yearsSaved);
  const impactYears = absoluteYearsSaved === null
    ? null
    : absoluteYearsSaved < 1
      ? `${Math.max(1, Math.round(absoluteYearsSaved * 12))} mo`
      : `${absoluteYearsSaved.toFixed(1)}y`;
  const impactTitle =
    createsProjectedPath
      ? "Creates a projected path"
      : losesProjectedPath
        ? "No longer reaches the target"
        : yearsSaved === null
      ? "Projection needs adjustment"
      : yearsSaved > 0
        ? `${impactYears} sooner`
        : yearsSaved < 0
          ? `${impactYears} later`
          : "Same projected timeline";
  const impactDetail =
    createsProjectedPath
      ? `The scenario reaches the target in ${formatYears(scenarioResult.projectedYearsToFire)}.`
      : losesProjectedPath
        ? "The scenario does not reach the target within the projection limit."
        : yearsSaved === null
      ? "Cash flow and investable assets do not reach the target within the projection limit."
      : hasChanges
        ? `Scenario target: ${formatCompactCurrency(scenarioResult.targetPortfolio)}`
        : "Adjust monthly income or spending to compare outcomes.";
  const baselineMonthlyIncome = baselineResult.baselineAnnualIncome / 12;
  const baselineMonthlyExpenses = baselineResult.baselineAnnualExpenses / 12;

  const closeSandbox = () => {
    void haptic.light();
    onClose();
  };

  const resetScenario = () => {
    setIncomeOffset(0);
    setExpenseOffset(0);
    void haptic.light();
  };

  const handleBackdropPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    backdropPointerId.current = event.target === event.currentTarget ? event.pointerId : null;
  };

  const handleBackdropPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const shouldClose =
      backdropPointerId.current === event.pointerId && event.target === event.currentTarget;
    backdropPointerId.current = null;
    if (shouldClose) closeSandbox();
  };

  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeSandbox();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  });

  if (typeof document === "undefined") return null;

  const sheetStyle = {
    "--scenario-bg": T.bg.card,
    "--scenario-border": T.border.default,
    "--scenario-border-subtle": T.border.subtle,
    "--scenario-text-primary": T.text.primary,
    "--scenario-text-secondary": T.text.secondary,
    "--scenario-text-dim": T.text.dim,
    "--scenario-text-muted": T.text.muted,
    "--scenario-emerald": T.accent.emerald,
    "--scenario-hover": T.bg.hover,
    "--scenario-focus": T.border.focus,
  } as CSSProperties;

  return createPortal(
    <div
      className="scenario-sandbox-overlay"
      data-swipe-nav-blocker="true"
      onPointerDown={handleBackdropPointerDown}
      onPointerUp={handleBackdropPointerUp}
      onPointerCancel={() => {
        backdropPointerId.current = null;
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="scenario-sandbox-title"
        aria-describedby="scenario-sandbox-description"
        className="scenario-sandbox-sheet"
        style={sheetStyle}
      >
        <div className="scenario-sandbox-content">
          <header className="scenario-sandbox-header">
            <div className="scenario-sandbox-heading">
              <UiGlyph glyph="🧭" size={18} color={T.accent.emerald} />
              <div>
                <h2 id="scenario-sandbox-title">What-if sandbox</h2>
                <p id="scenario-sandbox-description">See how monthly changes could shift your financial-independence timeline</p>
              </div>
            </div>
            <div className="scenario-sandbox-actions">
              <button type="button" onClick={resetScenario} disabled={!hasChanges}>
                Reset
              </button>
              <button type="button" onClick={closeSandbox} aria-label="Close what-if sandbox" autoFocus>
                <X size={17} />
              </button>
            </div>
          </header>

          <section className="scenario-sandbox-comparison" aria-label="Projection comparison">
            <div className="scenario-sandbox-metric">
              <div className="scenario-sandbox-kicker">Current path</div>
              <Mono size={25} weight={800} color={T.text.primary}>
                {formatYears(baselineResult.projectedYearsToFire)}
              </Mono>
              <div className="scenario-sandbox-target">{formatCompactCurrency(baselineResult.targetPortfolio)} FI target</div>
            </div>
            <div className="scenario-sandbox-metric scenario-sandbox-metric--projected">
              <div className="scenario-sandbox-kicker" style={{ color: scenarioTone }}>
                Test scenario
              </div>
              <Mono size={25} weight={800} color={scenarioTone} aria-live="polite">
                {formatYears(scenarioResult.projectedYearsToFire)}
              </Mono>
              <div className="scenario-sandbox-target">{formatCompactCurrency(scenarioResult.targetPortfolio)} FI target</div>
            </div>
          </section>

          <div className="scenario-sandbox-impact" aria-live="polite">
            <span className="scenario-sandbox-impact-mark" style={{ background: scenarioTone }} />
            <strong style={{ color: scenarioTone }}>{impactTitle}</strong>
            <span>{impactDetail}</span>
          </div>

          <div className="scenario-sandbox-controls">
            <ScenarioControl
              id="scenario-income"
              label="Monthly income change"
              description="Assumes the full change flows to savings"
              value={incomeOffset}
              favorable={incomeOffset >= 0}
              presets={[-1000, 500, 1000, 2500]}
              onChange={value => setIncomeOffset(clampOffset(value))}
              onSelect={preset => {
                setIncomeOffset(preset);
                void haptic.light();
              }}
            />

            <ScenarioControl
              id="scenario-expenses"
              label="Monthly spending change"
              description="Changes both savings and your FI target"
              value={expenseOffset}
              favorable={expenseOffset <= 0}
              presets={[-500, -250, 500, 1500]}
              onChange={value => setExpenseOffset(clampOffset(value))}
              onSelect={preset => {
                setExpenseOffset(preset);
                void haptic.light();
              }}
            />
          </div>

          <footer className="scenario-sandbox-footer">
            Baseline: {formatCompactCurrency(baselineMonthlyIncome)}/mo take-home · {formatCompactCurrency(baselineMonthlyExpenses)}/mo planned outflow · {formatCompactCurrency(baselineResult.currentPortfolio)} invested<br />
            Planning estimate · {baselineResult.expectedReturnPct}% return · {baselineResult.inflationPct}% inflation · {baselineResult.safeWithdrawalPct}% withdrawal · monthly compounding
          </footer>
        </div>
      </section>
    </div>,
    document.body
  );
}
