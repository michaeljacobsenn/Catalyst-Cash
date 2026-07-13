import { type FormEvent, useState } from "react";

import type { BudgetLine } from "../../contexts/BudgetContext.js";
import type { ForecastLineProjection } from "../../forecast/spendingForecast.js";

import { BUCKET_CONFIG } from "../../budgetEngine.js";
import { T } from "../../constants.js";
import { useResponsiveLayout } from "../../hooks/useResponsiveLayout.js";
import { haptic } from "../../haptics.js";
import { CheckCircle, Trash2 } from "../../icons.js";
import UiGlyph from "../../UiGlyph.js";
import { Badge } from "../../ui.js";
import {
  BUCKET_ORDER,
  DEFAULT_ICONS,
  formatBudgetCompact,
  formatBudgetLineTitle,
  formatBudgetMoney,
  type Bucket,
} from "./model";

export {
  BUCKET_ORDER,
  buildBudgetPresentationModel,
  formatBudgetCompact,
  formatBudgetMoney,
  getBudgetPerformanceStatus,
  normalizeBudgetLabelKey,
  type BudgetCommandCenterView,
  type BudgetDetailView,
  type BudgetPerformanceStatus,
  type Bucket,
} from "./model";

export { FlatBudgetAllocationCell, FlatBudgetMetricCell } from "./MetricCell";

interface AddLineFormProps {
  bucket: Bucket;
  onAdd: (line: Omit<BudgetLine, "id">) => void;
  onCancel: () => void;
}

export function AddLineForm({ bucket, onAdd, onCancel }: AddLineFormProps) {
  const { isNarrowPhone } = useResponsiveLayout();
  const shouldAutoFocus = typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer:fine)").matches);
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [icon, setIcon] = useState(DEFAULT_ICONS[bucket]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const val = parseFloat(amount.replace(/[^0-9.]/g, ""));
    if (!name.trim() || Number.isNaN(val) || val <= 0) return;
    onAdd({ name: name.trim(), amount: val, bucket, icon, isAuto: false });
    haptic.success();
  };

  return (
    <form
      onSubmit={handleSubmit}
      style={{
        padding: isNarrowPhone ? "14px" : "16px",
        borderRadius: 20,
        background: `linear-gradient(180deg, ${T.bg.surface}, ${T.bg.elevated})`,
        border: `1px solid ${T.border.subtle}`,
        display: "grid",
        gap: 12,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 11, fontWeight: 800, color: T.text.dim, letterSpacing: "0.08em", textTransform: "uppercase" }}>
            Add Budget Line
          </div>
          <div style={{ fontSize: 13, color: T.text.secondary, lineHeight: 1.45, marginTop: 4 }}>
            Add a per-paycheck target for this bucket.
          </div>
        </div>
        <Badge variant="outline" style={{ color: BUCKET_CONFIG[bucket].color, borderColor: `${BUCKET_CONFIG[bucket].color}35`, background: `${BUCKET_CONFIG[bucket].color}10` }}>
          {BUCKET_CONFIG[bucket].label}
        </Badge>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "56px minmax(0, 1fr)" : "60px minmax(0, 1fr)", gap: 10 }}>
        <input
          value={icon}
          onChange={(event) => setIcon(event.target.value)}
          maxLength={2}
          aria-label="Budget line icon"
          style={{
            textAlign: "center",
            fontSize: 22,
            fontWeight: 700,
            padding: "12px 6px",
            borderRadius: 14,
          }}
        />
        <input
          autoFocus={shouldAutoFocus}
          placeholder="Category name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-label="Budget line name"
          style={{ fontSize: 15, fontWeight: 700, borderRadius: 14 }}
        />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 1fr) auto auto", gap: 10 }}>
        <div style={{ position: "relative" }}>
          <span style={{ position: "absolute", left: 14, top: "50%", transform: "translateY(-50%)", color: T.text.muted, fontSize: 14, fontWeight: 700 }}>$</span>
          <input
            type="text"
            inputMode="decimal"
            pattern="[0-9]*[.,]?[0-9]*"
            enterKeyHint="done"
            placeholder="Amount per paycheck"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            aria-label="Budget line amount"
            style={{ paddingLeft: 30, fontSize: 15, fontWeight: 700, borderRadius: 14 }}
          />
        </div>
        <button
          type="submit"
          style={{
            minHeight: 46,
            padding: "0 18px",
            borderRadius: 14,
            border: "none",
            background: T.accent.primary,
            color: "#fff",
            fontSize: 13,
            fontWeight: 800,
            cursor: "pointer",
          }}
        >
          Add Line
        </button>
        <button
          type="button"
          onClick={onCancel}
          style={{
            minHeight: 46,
            padding: "0 16px",
            borderRadius: 14,
            border: `1px solid ${T.border.default}`,
            background: "transparent",
            color: T.text.secondary,
            fontSize: 13,
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

interface BudgetLineRowProps {
  line: BudgetLine;
  actualSpend: number;
  forecast?: ForecastLineProjection | undefined;
  onUpdate: (patch: Partial<BudgetLine>) => void;
  onDelete: () => void;
  readOnly?: boolean;
}

export function BudgetLineRow({ line, actualSpend, forecast, onUpdate, onDelete, readOnly = false }: BudgetLineRowProps) {
  const { isNarrowPhone } = useResponsiveLayout();
  const shouldAutoFocus = typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer:fine)").matches);
  const [editingAmount, setEditingAmount] = useState(false);
  const [amountInput, setAmountInput] = useState("");

  const normalizedActualSpend = Math.max(0, Number(actualSpend) || 0);
  const progress = line.amount > 0 ? Math.min(normalizedActualSpend / line.amount, 1) : 0;
  const remaining = line.amount - normalizedActualSpend;
  const isOver = remaining < 0;
  const isWarning = !isOver && progress > 0.85;
  const barColor = isOver ? T.status.red : isWarning ? T.status.amber : BUCKET_CONFIG[line.bucket].color;
  const hasActuals = normalizedActualSpend > 0;
  const bucketLabel = BUCKET_CONFIG[line.bucket].label;
  const displayName = formatBudgetLineTitle(line.name);
  const compactStatus = hasActuals
    ? isOver
      ? `${formatBudgetCompact(Math.abs(remaining))} over`
      : `${formatBudgetCompact(Math.max(remaining, 0))} left`
    : "Waiting";
  const hasForecast = Boolean(forecast && (forecast.projected > 0 || forecast.upcomingRecurring > 0 || forecast.historicalAverage > 0 || forecast.currentSpend > 0));
  const forecastTone = forecast?.status === "over" ? T.status.red : forecast?.status === "under" ? T.status.green : T.text.secondary;
  const forecastLabel = forecast
    ? forecast.status === "over"
      ? `${formatBudgetCompact(Math.abs(forecast.variance))} forecast over`
      : forecast.status === "under"
        ? `${formatBudgetCompact(Math.abs(forecast.variance))} forecast under`
        : "On plan forecast"
    : "";

  return (
    <div
      style={{
        padding: isNarrowPhone ? "9px 10px" : "10px 12px",
        borderTop: `1px solid ${T.border.subtle}`,
        display: "grid",
        gap: 8,
      }}
    >
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) auto auto",
          gap: 8,
          alignItems: "center",
        }}
      >
        <div style={{ minWidth: 0, display: "flex", gap: 9, alignItems: "center" }}>
          <div
            style={{
              width: 26,
              height: 26,
              borderRadius: 9,
              background: "transparent",
              border: "none",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <UiGlyph glyph={line.icon} size={14} color={BUCKET_CONFIG[line.bucket].color} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 850, color: T.text.primary, lineHeight: 1.15, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {displayName}
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 3, alignItems: "center" }}>
              <span
                style={{
                  fontSize: 8.5,
                  fontWeight: 800,
                  letterSpacing: "0.035em",
                  textTransform: "uppercase",
                  color: line.needsReview ? T.status.amber : T.text.dim,
                }}
              >
                {line.needsReview ? "Review bucket" : bucketLabel}
              </span>
              {line.isAuto ? (
                <span style={{ fontSize: 8.5, fontWeight: 800, letterSpacing: "0.035em", textTransform: "uppercase", color: T.accent.primary }}>
                  Audit
                </span>
              ) : null}
              <span style={{ fontSize: 10, color: hasActuals ? (isOver ? T.status.red : T.text.secondary) : T.text.dim, fontWeight: 800 }}>
                {hasActuals ? `${formatBudgetCompact(normalizedActualSpend)} spent` : "No audit"}
              </span>
              <span style={{ fontSize: 10, color: isOver ? T.status.red : isWarning ? T.status.amber : T.status.green, fontWeight: 850 }}>
                {compactStatus}
              </span>
              {hasForecast ? (
                <span data-budget-line-forecast={forecast?.status} style={{ fontSize: 10, color: forecastTone, fontWeight: 850 }}>
                  {forecastLabel}
                </span>
              ) : null}
              {forecast && forecast.upcomingRecurring > 0 ? (
                <span style={{ fontSize: 10, color: T.text.dim, fontWeight: 800 }}>
                  +{formatBudgetCompact(forecast.upcomingRecurring)} scheduled
                </span>
              ) : null}
            </div>
          </div>
        </div>

        {editingAmount ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const value = parseFloat(amountInput.replace(/[^0-9.]/g, ""));
              if (!Number.isNaN(value) && value >= 0) {
                onUpdate({ amount: value });
                haptic.success();
              }
              setEditingAmount(false);
            }}
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(88px, 1fr) 34px",
              gap: 6,
              alignItems: "center",
              gridColumn: isNarrowPhone ? "2 / span 2" : undefined,
            }}
          >
            <div style={{ position: "relative" }}>
              <span style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: T.text.muted, fontSize: 13, fontWeight: 700 }}>$</span>
              <input
                autoFocus={shouldAutoFocus}
                type="text"
                inputMode="decimal"
                pattern="[0-9]*[.,]?[0-9]*"
                enterKeyHint="done"
                value={amountInput}
                onChange={(event) => setAmountInput(event.target.value)}
                aria-label={`Edit ${displayName} amount`}
                style={{
                  width: "100%",
                  minHeight: 34,
                  padding: "7px 9px 7px 22px",
                  borderRadius: 0,
                  border: "none",
                  borderTop: `1px solid ${T.accent.primary}70`,
                  borderBottom: `1px solid ${T.accent.primary}70`,
                  background: "transparent",
                  color: T.text.primary,
                  fontSize: 12,
                  fontWeight: 800,
                  boxShadow: "none",
                }}
              />
            </div>
            <button
              type="submit"
              aria-label="Save budget amount"
              style={{
                width: 34,
                minWidth: 34,
                height: 34,
                minHeight: 34,
                borderRadius: 999,
                border: "none",
                background: "transparent",
                color: T.accent.primary,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <CheckCircle size={15} />
            </button>
          </form>
        ) : (
          <button
            type="button"
            disabled={readOnly}
            onClick={() => {
              if (readOnly) return;
              setAmountInput(String(line.amount));
              setEditingAmount(true);
              haptic.light();
            }}
            style={{
              minHeight: 34,
              padding: "0 10px",
              borderRadius: 0,
              border: "none",
              borderTop: `1px solid ${T.border.subtle}`,
              borderBottom: `1px solid ${T.border.subtle}`,
              background: "transparent",
              color: T.text.primary,
              fontSize: 12,
              fontWeight: 900,
              letterSpacing: "-0.02em",
              cursor: readOnly ? "default" : "pointer",
              whiteSpace: "nowrap",
              opacity: readOnly ? 0.72 : 1,
            }}
          >
            {formatBudgetMoney(line.amount)}
          </button>
        )}

        <button
          type="button"
          disabled={readOnly}
          onClick={() => {
            if (readOnly) return;
            haptic.light();
            onDelete();
          }}
          aria-label={`Delete ${displayName}`}
          style={{
            width: 34,
            minWidth: 34,
            height: 34,
            minHeight: 34,
            borderRadius: 999,
            border: "none",
            background: "transparent",
            color: readOnly ? T.text.muted : T.status.red,
            cursor: readOnly ? "default" : "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            opacity: readOnly ? 0.58 : 1,
          }}
        >
          <Trash2 size={14} strokeWidth={2} />
        </button>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: isNarrowPhone ? "minmax(0, 1fr)" : "minmax(160px, 0.35fr) minmax(0, 1fr)",
          gap: 7,
          alignItems: "center",
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ position: "relative" }}>
            <select
              data-unstyled="true"
              aria-label={`Move ${displayName} to a different bucket`}
              value={line.bucket}
              disabled={readOnly}
              onChange={(event) => {
                if (readOnly) return;
                haptic.selection();
                onUpdate({ bucket: event.target.value as Bucket, needsReview: false });
              }}
              style={{
                width: "100%",
                minHeight: 32,
                padding: "7px 22px 7px 0",
                borderRadius: 0,
                border: "none",
                borderBottom: `1px solid ${line.needsReview ? `${T.status.amber}55` : T.border.subtle}`,
                background: "transparent",
                color: line.needsReview ? T.status.amber : T.text.primary,
                fontSize: 10.5,
                fontWeight: 800,
                boxShadow: "none",
                appearance: "none",
                opacity: readOnly ? 0.72 : 1,
                cursor: readOnly ? "default" : "pointer",
              }}
            >
              {BUCKET_ORDER.map((bucket) => (
                <option key={bucket} value={bucket}>
                  {BUCKET_CONFIG[bucket].label}
                </option>
              ))}
            </select>
            <span style={{ position: "absolute", right: 2, top: "50%", transform: "translateY(-50%)", color: line.needsReview ? T.status.amber : T.text.muted, pointerEvents: "none", fontSize: 9, fontWeight: 900 }}>
              ▾
            </span>
          </div>
        </div>
      </div>

      <div style={{ display: "grid", gap: 8 }}>
        <div style={{ width: "100%", height: 5, borderRadius: 999, background: T.bg.surface, overflow: "hidden" }}>
          <div
            style={{
              height: "100%",
              width: `${Math.max(0, Math.min(progress, 1)) * 100}%`,
              borderRadius: 999,
              background: barColor,
              transition: "width 0.35s ease",
            }}
          />
        </div>
        <div style={{ display: line.needsReview ? "flex" : "none", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 11, color: hasActuals ? (isOver ? T.status.red : T.text.secondary) : T.text.dim, fontWeight: 700 }}>
            {hasActuals ? (isOver ? `${formatBudgetMoney(Math.abs(remaining))} over plan` : `${formatBudgetMoney(Math.max(remaining, 0))} still available`) : "Run an audit to compare planned vs actual."}
          </span>
          {line.needsReview ? (
            <button
              type="button"
              disabled={readOnly}
              onClick={() => {
                if (readOnly) return;
                haptic.success();
                onUpdate({ needsReview: false });
              }}
              style={{
                padding: "6px 10px",
                borderRadius: 999,
                border: `1px solid ${T.status.amber}35`,
                background: `${T.status.amber}12`,
                color: T.status.amber,
                fontSize: 11,
                fontWeight: 800,
                cursor: readOnly ? "default" : "pointer",
                opacity: readOnly ? 0.6 : 1,
              }}
            >
              Keep current bucket
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
