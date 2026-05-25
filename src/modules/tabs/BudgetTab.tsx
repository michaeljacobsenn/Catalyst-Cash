import { type FormEvent, type ReactNode, Suspense, lazy, useCallback, useMemo, useState } from "react";

import { DynamicFitText } from "../components/DynamicFitText.js";
import EmptyState from "../components/EmptyState.js";
import EmptyStateTopAnchor, { EMPTY_STATE_ACTION_MIN_WIDTH, EMPTY_STATE_FLUSH_TOP_PADDING, EMPTY_STATE_STAGE_MAX_WIDTH, EmptyStateDemoAction, EmptyStateProBannerFrame } from "../components/EmptyStateTopAnchor.js";
import { HeroMetric } from "../components/HeroMetric.js";
import { T } from "../constants.js";
import { useAudit } from "../contexts/AuditContext.js";
import type { BudgetLine } from "../contexts/BudgetContext.js";
import { useBudget } from "../contexts/BudgetContext.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useResponsiveLayout } from "../hooks/useResponsiveLayout.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { haptic } from "../haptics.js";
import {
  AlertTriangle,
  CheckCircle,
  PiggyBank,
  Plus,
  RefreshCw,
  Target,
  Trash2,
  TrendingUp,
  Wallet,
} from "../icons.js";
import { shouldShowGating } from "../subscription.js";
import UiGlyph from "../UiGlyph.js";
import { Badge, Card } from "../ui.js";
import { fmt } from "../utils.js";
import { buildBudgetCoach } from "../budgetCoach.js";
import { SECTION_TONES, sectionOpenStyle } from "../sectionFrame.js";
import { BUCKET_CONFIG, getActualSpendForLines } from "../budgetEngine.js";
import { BUDGET_BUCKET_ORDER, DEFAULT_BUDGET_ICONS } from "../budgetBuckets.js";
import ProBanner from "./ProBanner.js";

const LazyProPaywall = lazy(() => import("./ProPaywall.js"));

type Bucket = BudgetLine["bucket"];
const BUCKET_ORDER = BUDGET_BUCKET_ORDER as readonly Bucket[];
const DEFAULT_ICONS = DEFAULT_BUDGET_ICONS as Record<Bucket, string>;
type BudgetCommandCenterView = "all" | "top";
type BudgetDetailView = "drivers" | "categories";

function formatBudgetMoney(value: number) {
  return fmt(Number(value) || 0);
}

function formatBudgetCompact(value: number) {
  const amount = Number(value) || 0;
  if (Math.abs(amount) >= 1000) return `$${(amount / 1000).toFixed(1)}k`;
  return `$${amount.toFixed(0)}`;
}

function formatBudgetLineTitle(value: string) {
  const smallWords = new Set(["and", "or", "of", "the", "to", "in", "for", "with"]);
  return String(value || "")
    .trim()
    .split(/\s+/)
    .map((word, index) => {
      if (/^[A-Z0-9&.-]{2,}$/.test(word)) return word;
      const lower = word.toLowerCase();
      if (index > 0 && smallWords.has(lower)) return lower;
      return lower
        .split(/([-'])/)
        .map((part) => (/[-']/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
        .join("");
    })
    .join(" ");
}

function FlatBudgetMetricCell({
  label,
  value,
  descriptor,
  icon,
  tone,
  isNarrowPhone,
}: {
  label: string;
  value: string;
  descriptor: string;
  icon: ReactNode;
  tone: string;
  isNarrowPhone: boolean;
}) {
  return (
    <div
      data-budget-flat-metric-cell={label}
      style={{
        minWidth: 0,
        padding: isNarrowPhone ? "12px 0" : "14px 0",
        borderTop: `1px solid ${tone}32`,
        borderBottom: `1px solid ${T.border.subtle}`,
        display: "grid",
        gap: 7,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 7, color: T.text.dim, fontSize: 10, fontWeight: 900, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono }}>
        <span style={{ color: tone, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>{icon}</span>
        <span>{label}</span>
      </div>
      <div style={{ color: tone, fontSize: 15, fontWeight: 950, fontFamily: T.font.mono, fontVariantNumeric: "tabular-nums", fontFeatureSettings: '"tnum" 1' }}>
        {value}
      </div>
      <div style={{ color: T.text.secondary, fontSize: 12, lineHeight: 1.45 }}>
        {descriptor}
      </div>
    </div>
  );
}

function normalizeBudgetLabelKey(value: string) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

type BudgetPerformanceStatus = "over" | "watch" | "on-track" | "planned";

interface BudgetPerformanceEntry {
  line: BudgetLine;
  actual: number;
  remaining: number;
  progress: number;
  status: BudgetPerformanceStatus;
  varianceMagnitude: number;
}

interface BudgetPresentationInput {
  lines: BudgetLine[];
  actualSpendByLine: Record<string, number>;
  hasAudit: boolean;
  totalAssigned: number;
  readyToAssign: number;
  cycleIncome: number;
  cycleLabel?: string;
  now?: Date;
}

export function getBudgetPerformanceStatus(line: Pick<BudgetLine, "amount" | "needsReview">, actualSpend: number, hasAudit: boolean): BudgetPerformanceStatus {
  if (!hasAudit) return "planned";
  const planned = Math.max(0, Number(line.amount) || 0);
  const actual = Math.max(0, Number(actualSpend) || 0);
  if (planned > 0 && actual > planned) return "over";
  if (line.needsReview || (planned > 0 && actual / planned >= 0.8)) return "watch";
  return "on-track";
}

export function buildBudgetPresentationModel(input: BudgetPresentationInput) {
  const now = input.now ?? new Date();
  const cycleLabel = input.cycleLabel ?? "cycle";
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const monthProgressPct = Math.max(0, Math.min(100, Math.round((now.getDate() / Math.max(daysInMonth, 1)) * 100)));
  const entries: BudgetPerformanceEntry[] = input.lines
    .map((line) => {
      const actual = Math.max(0, Number(input.actualSpendByLine[line.id] || 0));
      const planned = Math.max(0, Number(line.amount) || 0);
      const remaining = planned - actual;
      const progress = planned > 0 ? Math.min(actual / planned, 1) : 0;
      const status = getBudgetPerformanceStatus(line, actual, input.hasAudit);
      return {
        line,
        actual,
        remaining,
        progress,
        status,
        varianceMagnitude: Math.abs(remaining),
      };
    })
    .sort((left, right) => right.varianceMagnitude - left.varianceMagnitude);

  const groups = {
    over: entries.filter((entry) => entry.status === "over"),
    watch: entries.filter((entry) => entry.status === "watch"),
    "on-track": entries.filter((entry) => entry.status === "on-track"),
    planned: entries.filter((entry) => entry.status === "planned"),
  };
  const totalSpent = entries.reduce((sum, entry) => sum + entry.actual, 0);
  const remainingVsActual = input.totalAssigned - totalSpent;
  const topDriver = entries
    .filter((entry) => entry.actual > 0)
    .sort((left, right) => {
      const leftUrgency = left.status === "over" ? 3 : left.status === "watch" ? 2 : 1;
      const rightUrgency = right.status === "over" ? 3 : right.status === "watch" ? 2 : 1;
      if (leftUrgency !== rightUrgency) return rightUrgency - leftUrgency;
      const leftScore = left.status === "over" || left.status === "watch" ? Math.abs(left.remaining) : left.actual;
      const rightScore = right.status === "over" || right.status === "watch" ? Math.abs(right.remaining) : right.actual;
      return rightScore - leftScore;
    })[0] || null;
  const status =
    input.lines.length === 0
      ? "needs-setup"
      : groups.over.length > 0
        ? "over"
        : groups.watch.length > 0
          ? "watch"
          : input.hasAudit
            ? "on-track"
            : input.readyToAssign < 0
              ? "over-assigned"
              : "planned";
  const statusTone =
    status === "over" || status === "over-assigned"
      ? T.status.red
      : status === "watch"
        ? T.status.amber
        : status === "needs-setup"
          ? T.text.secondary
          : T.status.green;
  const statusTitle =
    status === "needs-setup"
      ? "Budget needs setup"
      : status === "over"
        ? "Over budget"
        : status === "watch"
          ? "Watchlist active"
          : status === "over-assigned"
            ? "Over-assigned"
            : status === "planned"
              ? "Plan ready"
              : "On track";
  const statusDetail =
    status === "needs-setup"
      ? "Add a few planned lines or build from bills to start seeing budget guidance."
      : status === "over"
        ? `${groups.over.length} ${groups.over.length === 1 ? "category is" : "categories are"} above plan. Start with ${groups.over[0]?.line.name || "the largest miss"}.`
        : status === "watch"
          ? `${groups.watch.length} ${groups.watch.length === 1 ? "category is" : "categories are"} close to plan. Check them before the next purchase.`
          : status === "over-assigned"
            ? `${formatBudgetMoney(Math.abs(input.readyToAssign))} more is assigned than this ${cycleLabel} cycle can cover.`
            : input.hasAudit
              ? "Current audit actuals are inside the plan. Keep watching the categories with the highest burn."
              : "Run an audit to compare this plan with actual category spending.";

  return {
    entries,
    groups,
    totalSpent,
    remainingVsActual,
    monthProgressPct,
    topDriver,
    status,
    statusTone,
    statusTitle,
    statusDetail,
    isEmpty: input.lines.length === 0,
    fundedPct: input.cycleIncome > 0 ? Math.min(140, Math.round((input.totalAssigned / input.cycleIncome) * 100)) : 0,
  };
}

interface AddLineFormProps {
  bucket: Bucket;
  onAdd: (line: Omit<BudgetLine, "id">) => void;
  onCancel: () => void;
}

function AddLineForm({ bucket, onAdd, onCancel }: AddLineFormProps) {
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
  onUpdate: (patch: Partial<BudgetLine>) => void;
  onDelete: () => void;
  readOnly?: boolean;
}

function BudgetLineRow({ line, actualSpend, onUpdate, onDelete, readOnly = false }: BudgetLineRowProps) {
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
                height: 34,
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
            height: 34,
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

interface BudgetTabProps {
  embedded?: boolean;
  proEnabled?: boolean;
  privacyMode?: boolean;
  onDemoAudit?: () => void;
}

export default function BudgetTab({ embedded, proEnabled = false, privacyMode: _pm = false, onDemoAudit }: BudgetTabProps) {
  void _pm;
  const { isNarrowPhone, isLargeTablet } = useResponsiveLayout();
  const {
    lines,
    cycleIncome,
    addLine,
    updateLine,
    deleteLine,
    suggestFromAudit,
    syncFromCurrentExpenses,
    clearBudget,
    totalBills,
    totalNeeds,
    totalWants,
    totalSavings,
    totalAssigned,
    readyToAssign,
    isBudgetReady,
  } = useBudget();
  const { financialConfig } = useSettings();
  const { renewals } = usePortfolio();
  const { current } = useAudit();

  const [addingBucket, setAddingBucket] = useState<Bucket | null>(null);
  const [manualRevealed, setManualRevealed] = useState(false);
  const [adjustPlanRevealed, setAdjustPlanRevealed] = useState(false);
  const [showPaywall, setShowPaywall] = useState(false);
  const [seedPending, setSeedPending] = useState(false);
  const [, setDismissed] = useState(false);
  const [dismissedTrackedBillPromptKey, setDismissedTrackedBillPromptKey] = useState("");
  const [commandCenterView, setCommandCenterView] = useState<BudgetCommandCenterView>("all");
  const [budgetDetailView, setBudgetDetailView] = useState<BudgetDetailView>("drivers");

  const auditCategories = (current?.parsed?.categories ?? null) as Record<string, { total?: number }> | null;
  const hasAudit = !!auditCategories;
  const isEmptyBudget = lines.length === 0;
  const activeRenewals = useMemo(
    () =>
      (Array.isArray(renewals) ? renewals : []).filter((renewal) => {
        if (!renewal || renewal.isCancelled || renewal.archivedAt || renewal.isWaived) return false;
        if (renewal.isAnnualFee || renewal.isCardAF) return false;
        return (Number(renewal.amount) || 0) > 0;
      }),
    [renewals]
  );
  const hasSeedSources = hasAudit || activeRenewals.length > 0;
  const budgetLineNameKeys = useMemo(
    () => new Set(lines.map((line) => normalizeBudgetLabelKey(line.name)).filter(Boolean)),
    [lines]
  );
  const missingTrackedBills = useMemo(
    () =>
      activeRenewals.filter((renewal) => {
        const renewalKey = normalizeBudgetLabelKey(String(renewal?.name || ""));
        return renewalKey && !budgetLineNameKeys.has(renewalKey);
      }),
    [activeRenewals, budgetLineNameKeys]
  );
  const missingTrackedBillPromptKey = useMemo(
    () => missingTrackedBills.map((renewal) => normalizeBudgetLabelKey(String(renewal?.name || ""))).join("|"),
    [missingTrackedBills]
  );
  const showTrackedBillPrompt =
    isBudgetReady &&
    lines.length > 0 &&
    missingTrackedBills.length > 0 &&
    dismissedTrackedBillPromptKey !== missingTrackedBillPromptKey;

  const handleSeed = useCallback(async () => {
    if (!hasSeedSources) return;
    setSeedPending(true);
    await suggestFromAudit(auditCategories, { renewals: activeRenewals });
    setSeedPending(false);
    haptic.success();
  }, [activeRenewals, auditCategories, hasSeedSources, suggestFromAudit]);

  const handleImportTrackedBills = useCallback(async () => {
    if (!missingTrackedBills.length) return;
    setSeedPending(true);
    await suggestFromAudit(null, { renewals: missingTrackedBills });
    setSeedPending(false);
    setDismissedTrackedBillPromptKey(missingTrackedBillPromptKey);
    haptic.success();
  }, [missingTrackedBillPromptKey, missingTrackedBills, suggestFromAudit]);

  const handleSyncCurrentExpenses = useCallback(async () => {
    if (!hasSeedSources) return;
    setSeedPending(true);
    await syncFromCurrentExpenses(auditCategories, { renewals: activeRenewals });
    setSeedPending(false);
    setDismissed(false);
    setDismissedTrackedBillPromptKey("");
    haptic.success();
  }, [activeRenewals, auditCategories, hasSeedSources, syncFromCurrentExpenses]);

  const handleClearBudget = useCallback(async () => {
    if (!lines.length) return;
    const shouldClear = typeof window === "undefined" || window.confirm("Clear this budget plan? You can rebuild it from current expenses afterward.");
    if (!shouldClear) return;
    await clearBudget();
    setDismissed(false);
    setDismissedTrackedBillPromptKey("");
    haptic.success();
  }, [clearBudget, lines.length]);

  const actualSpendByLine = useMemo(
    () => auditCategories ? getActualSpendForLines(auditCategories, lines, financialConfig.payFrequency) as Record<string, number> : {},
    [auditCategories, financialConfig.payFrequency, lines]
  );
  const cycleLabel = financialConfig.payFrequency?.replace("-", " ") ?? "Per paycheck";
  const commandCenter = useMemo(
    () =>
      buildBudgetPresentationModel({
        lines,
        actualSpendByLine,
        hasAudit,
        totalAssigned,
        readyToAssign,
        cycleIncome,
        cycleLabel,
      }),
    [actualSpendByLine, cycleIncome, cycleLabel, hasAudit, lines, readyToAssign, totalAssigned]
  );

  const bucketSummaries = useMemo(() => {
    return BUCKET_ORDER.map((bucket) => {
      const bucketEntries = commandCenter.entries.filter((entry) => entry.line.bucket === bucket);
      const assigned = bucketEntries.reduce((sum, entry) => sum + (Number(entry.line.amount) || 0), 0);
      const actual = hasAudit
        ? bucketEntries.reduce((sum, entry) => sum + entry.actual, 0)
        : 0;
      const remaining = assigned - actual;
      const progress = assigned > 0 ? Math.min(actual / assigned, 1) : 0;
      const share = totalAssigned > 0 ? assigned / totalAssigned : 0;
      return {
        bucket,
        config: BUCKET_CONFIG[bucket],
        lineCount: bucketEntries.length,
        assigned,
        actual,
        remaining,
        progress,
        share,
      };
    });
  }, [commandCenter.entries, hasAudit, totalAssigned]);

  const fundedBuckets = bucketSummaries.filter((bucket) => bucket.assigned > 0).length;
  const allocationMix = [
    { label: "Bills", value: totalBills, tone: BUCKET_CONFIG.bills.color },
    { label: "Needs", value: totalNeeds, tone: BUCKET_CONFIG.needs.color },
    { label: "Wants", value: totalWants, tone: BUCKET_CONFIG.wants.color },
    { label: "Savings", value: totalSavings, tone: BUCKET_CONFIG.savings.color },
  ];
  const budgetCoach = useMemo(
    () => buildBudgetCoach({ totalBills, totalNeeds, totalWants, totalSavings, totalAssigned, readyToAssign }, lines),
    [lines, readyToAssign, totalAssigned, totalBills, totalNeeds, totalWants, totalSavings]
  );
  const isDemoBudget = Boolean(current?.isTest);
  const cycleVariance = hasAudit ? commandCenter.remainingVsActual : readyToAssign;
  const cycleVarianceIsOver = hasAudit && cycleVariance < 0;
  const heroMetricLabel = !hasAudit
    ? "Ready to assign"
    : cycleVarianceIsOver
      ? "Over budget"
      : "Remaining";
  const heroMetricSupport = !hasAudit
    ? "available to assign"
    : cycleVarianceIsOver
      ? "over budget this cycle"
      : "remaining this cycle";
  const takeHomeDescriptor = cycleIncome > 0
    ? `of ${formatBudgetMoney(cycleIncome)} ${cycleLabel} take-home${isDemoBudget ? " · Demo plan" : ""}`
    : `take-home not set${isDemoBudget ? " · Demo plan" : ""}`;
  const nextMoveTitle =
    commandCenter.groups.over[0]
      ? `Reduce ${commandCenter.groups.over[0].line.name} or raise its plan`
      : commandCenter.groups.watch[0]
        ? `Watch ${commandCenter.groups.watch[0].line.name}`
        : budgetCoach.title;
  const nextMoveDetail =
    commandCenter.groups.over[0]
      ? `${commandCenter.groups.over[0].line.name} is ${formatBudgetMoney(Math.abs(commandCenter.groups.over[0].remaining))} over its ${formatBudgetMoney(commandCenter.groups.over[0].line.amount)} plan.`
      : commandCenter.groups.watch[0]
        ? `${commandCenter.groups.watch[0].line.name} has used ${Math.round(commandCenter.groups.watch[0].progress * 100)}% of its planned amount.`
        : budgetCoach.detail;
  const performanceGroupConfigs: Array<{ id: BudgetPerformanceStatus; title: string; detail: string; tone: string }> = [
    { id: "over", title: "Over budget", detail: "Fix these first; they are already past plan.", tone: T.status.red },
    { id: "watch", title: "Watchlist", detail: "Close to plan or still needs a bucket decision.", tone: T.status.amber },
    { id: "on-track", title: "On track", detail: "Current actuals are comfortably inside plan.", tone: T.status.green },
    { id: "planned", title: "Planned, awaiting audit", detail: "Run an audit to compare these lines with actual spending.", tone: T.accent.primary },
  ];
  const budgetDrivers = commandCenter.entries
    .filter((entry) => entry.actual > 0)
    .slice(0, 4);
  const topMoverEntries = commandCenter.entries.slice(0, 5);
  const topMoverMaxVariance = Math.max(1, ...topMoverEntries.map((entry) => entry.varianceMagnitude));
  const liftBudgetToolbarIntoHeader = embedded && !isNarrowPhone;
  const handleAddLineToolbarToggle = () => {
    const nextOpen = !adjustPlanRevealed;
    if (nextOpen) {
      setAddingBucket((budgetCoach.bucket as Bucket) || "bills");
    }
    setAdjustPlanRevealed(nextOpen);
    haptic.selection();
  };
  const addLineRevealPanel = (
    <section
      data-budget-adjust-reveal={adjustPlanRevealed ? "expanded" : "collapsed"}
      aria-hidden={!adjustPlanRevealed}
      style={{
        ...sectionOpenStyle(SECTION_TONES.primary, { gap: 12, padding: isNarrowPhone ? "12px 2px" : "14px 2px" }),
        padding: isNarrowPhone ? "12px 2px" : "14px 2px",
        display: adjustPlanRevealed ? "grid" : "none",
        gap: 12,
      }}
    >
      <div data-budget-adjust-reveal-panel="true" style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {BUCKET_ORDER.map((bucket) => {
            const selected = addingBucket === bucket;
            return (
              <button
                key={bucket}
                type="button"
                data-budget-adjust-bucket-chip={bucket}
                onClick={() => {
                  setAddingBucket(selected ? null : bucket);
                  haptic.light();
                }}
                aria-pressed={selected}
                style={{
                  minHeight: 38,
                  padding: "0 13px",
                  borderRadius: 999,
                  border: `1px solid ${BUCKET_CONFIG[bucket].color}30`,
                  background: selected ? `${BUCKET_CONFIG[bucket].color}18` : T.bg.surface,
                  color: selected ? BUCKET_CONFIG[bucket].color : T.text.secondary,
                  fontSize: 12,
                  fontWeight: 850,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
                }}
              >
                <UiGlyph glyph={BUCKET_CONFIG[bucket].emoji} size={13} color={selected ? BUCKET_CONFIG[bucket].color : T.text.dim} />
                {BUCKET_CONFIG[bucket].label}
              </button>
            );
          })}
        </div>
        {addingBucket ? (
          <AddLineForm
            bucket={addingBucket}
            onAdd={async (line) => {
              await addLine(line);
              setAddingBucket(null);
              setAdjustPlanRevealed(false);
            }}
            onCancel={() => setAddingBucket(null)}
          />
        ) : null}
      </div>
    </section>
  );
  return (
    <div className="page-body" style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%", flex: 1, minHeight: 0 }}>
      <div style={{ width: "100%", maxWidth: isEmptyBudget ? EMPTY_STATE_STAGE_MAX_WIDTH : isLargeTablet ? 1024 : 860, display: "flex", flexDirection: "column", gap: 16, flex: 1, minHeight: 0 }}>
        {!embedded && (
          <div style={{ paddingTop: 20, paddingBottom: 2 }}>
            <div style={{ fontSize: 11, fontWeight: 800, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 6 }}>
              Paycheck Budget
            </div>
            <h1 style={{ fontSize: 28, fontWeight: 900, color: T.text.primary, marginBottom: 6, letterSpacing: "-0.04em", lineHeight: 1.02 }}>
              Budget workspace
            </h1>
            <p style={{ fontSize: 13, color: T.text.secondary, margin: 0, lineHeight: 1.55, maxWidth: 560 }}>
              Allocate each paycheck across obligations, essentials, lifestyle spending, and goals. The moment an audit lands, this view turns into an operating board instead of a static list.
            </p>
          </div>
        )}

        {showPaywall && (
          <Suspense fallback={null}>
            <LazyProPaywall onClose={() => setShowPaywall(false)} source="budget" />
          </Suspense>
        )}

        {isEmptyBudget ? (
          <div style={{ width: "100%" }}>
            {shouldShowGating() && !proEnabled ? (
              <EmptyStateProBannerFrame data-budget-empty-pro-banner="compact">
                <ProBanner compact onUpgrade={() => setShowPaywall(true)} label="Paycheck CFO Budget" sublabel="Pro unlocks AI-seeded budgets and overspend alerts" />
              </EmptyStateProBannerFrame>
            ) : null}

            <section data-budget-empty-state-branch="true" data-budget-empty-start-card="true" style={{ display: "block", width: "100%" }}>
              <EmptyStateTopAnchor>
                  <EmptyState
                    icon={Target}
                    variant="firstUse"
                    glowTone="purple"
                    iconFrame={false}
                    topPadding={EMPTY_STATE_FLUSH_TOP_PADDING}
                    title="Build Your First Budget"
                    description={hasSeedSources
                      ? "Use your tracked bills and recent audit to seed a starter plan. Every line is editable."
                      : "Start with a single line in any bucket. Add more as you go."}
                    action={
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: isNarrowPhone || !hasSeedSources ? "1fr" : "minmax(0, 1fr) auto",
                          gap: 10,
                          width: hasSeedSources ? (isNarrowPhone ? "min(100%, calc(100vw - 48px))" : "min(620px, calc(100vw - 96px))") : "min(100%, 360px)",
                          alignItems: "center",
                          justifyItems: "center",
                          justifyContent: "center",
                        }}
                      >
                      <button
                        type="button"
                        data-budget-empty-primary="true"
                        onClick={() => {
                          if (hasSeedSources) {
                            void handleSeed();
                            return;
                          }
                          setManualRevealed(true);
                          haptic.selection();
                        }}
                        disabled={hasSeedSources && seedPending}
                        style={{
                          minHeight: hasSeedSources ? 48 : 44,
                          height: hasSeedSources ? undefined : 44,
                          minWidth: EMPTY_STATE_ACTION_MIN_WIDTH,
                          padding: "0 18px",
                          borderRadius: 20,
                          border: `1px solid ${T.accent.primary}28`,
                          background: T.accent.gradient,
                          color: "#fff",
                          fontSize: 13,
                          fontWeight: 900,
                          cursor: hasSeedSources && seedPending ? "not-allowed" : "pointer",
                          opacity: hasSeedSources && seedPending ? 0.72 : 1,
                        }}
                      >
                        {hasSeedSources ? (seedPending ? "Building Starter Budget..." : "Build Starter Budget") : "Add First Budget Line"}
                      </button>
                      {hasSeedSources ? (
                        <button
                          type="button"
                          data-budget-empty-manual="true"
                          onClick={() => {
                            setManualRevealed(true);
                            haptic.light();
                          }}
                          style={{
                            minHeight: 48,
                            padding: "0 18px",
                            borderRadius: 15,
                            border: `1px solid ${T.border.default}`,
                            background: "transparent",
                            color: T.text.secondary,
                            fontSize: 13,
                            fontWeight: 800,
                            cursor: "pointer",
                          }}
                        >
                          Add Manually
                        </button>
                      ) : null}
                      <div style={{ gridColumn: "1 / -1", display: "flex", justifyContent: "center" }}>
                        <EmptyStateDemoAction onDemoAudit={onDemoAudit} demoActive={isDemoBudget} />
                      </div>
                    </div>
                    }
                  />
              </EmptyStateTopAnchor>
              {manualRevealed ? (
                <Card
                  variant="glass"
                  data-budget-empty-manual-reveal="true"
                  style={{
                    marginTop: 12,
                    padding: isNarrowPhone ? "16px 14px" : "18px 18px",
                    borderRadius: 20,
                    display: "grid",
                    gap: 12,
                    border: `1px solid ${T.border.subtle}`,
                    background: T.bg.card,
                  }}
                >
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      {BUCKET_ORDER.map((bucket) => {
                        const selected = addingBucket === bucket;
                        return (
                          <button
                            key={bucket}
                            type="button"
                            data-budget-empty-bucket-chip={bucket}
                            onClick={() => {
                              setAddingBucket(selected ? null : bucket);
                              haptic.light();
                            }}
                            aria-pressed={selected}
                            style={{
                              minHeight: 38,
                              padding: "0 13px",
                              borderRadius: 999,
                              border: `1px solid ${BUCKET_CONFIG[bucket].color}30`,
                              background: selected ? `${BUCKET_CONFIG[bucket].color}18` : T.bg.surface,
                              color: selected ? BUCKET_CONFIG[bucket].color : T.text.secondary,
                              fontSize: 12,
                              fontWeight: 850,
                              cursor: "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 7,
                            }}
                          >
                            <UiGlyph glyph={BUCKET_CONFIG[bucket].emoji} size={13} color={selected ? BUCKET_CONFIG[bucket].color : T.text.dim} />
                            {BUCKET_CONFIG[bucket].label}
                          </button>
                        );
                      })}
                    </div>
                    {addingBucket ? (
                      <AddLineForm
                        bucket={addingBucket}
                        onAdd={async (line) => {
                          await addLine(line);
                          setAddingBucket(null);
                          setManualRevealed(false);
                        }}
                        onCancel={() => setAddingBucket(null)}
                      />
                    ) : null}
                </Card>
              ) : null}
            </section>
          </div>
        ) : (
          <>
            <div
              data-budget-populated-state-branch="true"
              data-budget-populated-toolbar="compact"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                flexWrap: "wrap",
                alignSelf: liftBudgetToolbarIntoHeader ? "flex-end" : "stretch",
                width: liftBudgetToolbarIntoHeader ? "auto" : "100%",
                marginTop: liftBudgetToolbarIntoHeader ? -54 : 0,
                marginBottom: liftBudgetToolbarIntoHeader ? 8 : 0,
                padding: liftBudgetToolbarIntoHeader ? "0 2px 0" : "0 2px",
                position: liftBudgetToolbarIntoHeader ? "relative" : undefined,
                zIndex: liftBudgetToolbarIntoHeader ? 2 : undefined,
              }}
            >
              <span
                style={{
                  minHeight: 32,
                  height: 32,
                  display: "inline-flex",
                  alignItems: "center",
                  alignSelf: "center",
                  padding: 0,
                  background: "transparent",
                  color: T.text.secondary,
                  fontSize: 10.5,
                  fontWeight: 900,
                  lineHeight: "32px",
                  fontFamily: T.font.mono,
                  letterSpacing: "0.07em",
                  textTransform: "uppercase",
                  whiteSpace: "nowrap",
                  transform: "translateY(1px)",
                }}
              >
                {lines.length} Budget {lines.length === 1 ? "Line" : "Lines"}
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", marginLeft: "auto" }}>
                <button
                  type="button"
                  onClick={handleSyncCurrentExpenses}
                  disabled={!hasSeedSources || seedPending}
                  className="hover-btn"
                  style={{
                    minHeight: 32,
                    height: 32,
                    padding: 0,
                    borderRadius: 999,
                    border: "none",
                    background: "transparent",
                    color: hasSeedSources ? T.accent.primary : T.text.dim,
                    fontSize: 11.5,
                    fontWeight: 900,
                    cursor: hasSeedSources && !seedPending ? "pointer" : "not-allowed",
                    opacity: hasSeedSources && !seedPending ? 1 : 0.62,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 6,
                    transition: "color 0.18s ease, opacity 0.18s ease, background-color 0.18s ease, transform 0.18s ease",
                  }}
                >
                  <RefreshCw size={14} />
                  {seedPending ? "Syncing" : "Sync"}
                </button>
                <button
                  type="button"
                  aria-expanded={adjustPlanRevealed}
                  data-budget-add-line-trigger={adjustPlanRevealed ? "open" : "closed"}
                  onClick={handleAddLineToolbarToggle}
                  className="hover-btn"
                  style={{
                    minHeight: 32,
                    height: 32,
                    padding: 0,
                    borderRadius: 999,
                    border: "none",
                    background: "transparent",
                    color: T.accent.primary,
                    fontSize: 11.5,
                    fontWeight: 900,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 6,
                    transition: "color 0.18s ease, opacity 0.18s ease, background-color 0.18s ease, transform 0.18s ease",
                  }}
                >
                  <Plus size={14} />
                  Add line
                </button>
              </div>
            </div>

            <section
              className="slide-up"
              data-budget-command-center="true"
              style={{
                ...sectionOpenStyle(commandCenter.statusTone, { gap: 16, padding: isNarrowPhone ? "16px 2px 18px" : "18px 2px 20px" }),
                padding: isNarrowPhone ? "16px 2px 18px" : "18px 2px 20px",
                background: "transparent",
                borderBottom: `1px solid ${T.border.subtle}`,
                display: "grid",
                gap: 16,
              }}
            >
              <div style={{ minWidth: 0, display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 1fr) auto", gap: isNarrowPhone ? 12 : 16, alignItems: "start" }}>
                <div style={{ minWidth: 0, display: "grid", gap: 9 }}>
                  <div style={{ fontSize: 11, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono }}>
                    Monthly budget status
                  </div>
                  <DynamicFitText
                    dataRole="budget-monthly-status"
                    steps={isNarrowPhone ? [T.type["4xl"], T.type["3xl"], T.type["2xl"]] : [T.type.heroLg, T.type["4xl"], T.type["3xl"], T.type["2xl"]]}
                    style={{ fontWeight: 950, color: commandCenter.statusTone, letterSpacing: 0, fontFamily: T.font.display }}
                  >
                    {commandCenter.statusTitle === "Budget needs setup" ? "Plan ready" : commandCenter.statusTitle}
                  </DynamicFitText>
                  <div style={{ fontSize: 13, color: T.text.secondary, lineHeight: 1.5, maxWidth: 620 }}>
                    {commandCenter.statusDetail}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleClearBudget}
                  aria-label="Clear budget plan"
                  title="Clear plan"
                  disabled={!lines.length || isDemoBudget}
                  style={{
                    minHeight: 34,
                    width: 34,
                    minWidth: 34,
                    padding: 0,
                    borderRadius: 999,
                    border: "none",
                    background: "transparent",
                    color: lines.length && !isDemoBudget ? T.status.red : T.text.muted,
                    fontSize: 10.5,
                    fontWeight: 850,
                    cursor: lines.length && !isDemoBudget ? "pointer" : "default",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 6,
                    justifySelf: isNarrowPhone ? "end" : "auto",
                    opacity: lines.length && !isDemoBudget ? 1 : 0.5,
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </div>

              <div data-budget-hero-metric="remaining-cycle" style={{ minWidth: 0, display: "grid", gap: 6 }}>
                <HeroMetric
                  label={heroMetricLabel}
                  value={formatBudgetMoney(Math.abs(cycleVariance))}
                  support={heroMetricSupport}
                  size={isNarrowPhone ? "md" : "lg"}
                  emphasis={cycleVarianceIsOver ? "high" : "normal"}
                  gradient={!cycleVarianceIsOver}
                  pill={hasAudit ? `${commandCenter.monthProgressPct}% month` : "No audit"}
                  pillVariant={cycleVarianceIsOver ? "red" : hasAudit ? "green" : "outline"}
                />
                <div data-budget-take-home-descriptor="true" style={{ color: T.text.dim, fontSize: 12, lineHeight: 1.45 }}>
                  {takeHomeDescriptor}
                </div>
              </div>

              <div data-budget-funded-progress="true" style={{ width: "100%", height: 7, borderRadius: 999, background: T.bg.surface, overflow: "hidden", border: `1px solid ${T.border.subtle}` }}>
                <div
                  style={{
                    width: `${Math.max(0, Math.min(commandCenter.fundedPct / 100, 1)) * 100}%`,
                    height: "100%",
                    borderRadius: 999,
                    background: commandCenter.status === "over" || commandCenter.status === "over-assigned" ? T.status.red : commandCenter.status === "watch" ? `linear-gradient(90deg, ${T.status.amber}, ${T.accent.primary})` : `linear-gradient(90deg, ${T.accent.primary}, ${T.status.green})`,
                    transition: "width 0.35s ease",
                  }}
                />
              </div>

              <div data-budget-summary="flat-metric-row" data-budget-stat-layout="horizontal" style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "repeat(3, minmax(0, 1fr))", gap: isNarrowPhone ? 0 : 18 }}>
                <FlatBudgetMetricCell
                  label="Planned"
                  value={formatBudgetMoney(totalAssigned)}
                  descriptor={cycleIncome > 0 ? `${Math.round(Math.min((totalAssigned / cycleIncome) * 100, 999))}% of take-home` : "Waiting on take-home"}
                  icon={<Wallet size={15} />}
                  tone={T.text.primary}
                  isNarrowPhone={isNarrowPhone}
                />
                <FlatBudgetMetricCell
                  label="Spent"
                  value={hasAudit ? formatBudgetMoney(commandCenter.totalSpent) : "No audit"}
                  descriptor={hasAudit ? `${commandCenter.monthProgressPct}% through the month` : "Run an audit for actuals"}
                  icon={<TrendingUp size={15} />}
                  tone={hasAudit ? T.accent.primary : T.text.primary}
                  isNarrowPhone={isNarrowPhone}
                />
                <FlatBudgetMetricCell
                  label="Month Progress"
                  value={`${commandCenter.monthProgressPct}%`}
                  descriptor={`${fundedBuckets || 0} funded ${fundedBuckets === 1 ? "bucket" : "buckets"}`}
                  icon={<PiggyBank size={15} />}
                  tone={T.status.green}
                  isNarrowPhone={isNarrowPhone}
                />
              </div>

              <div
                data-budget-command-view-toggle="true"
                role="tablist"
                aria-label="Budget command center view"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifySelf: "start",
                  maxWidth: "100%",
                  padding: 3,
                  borderRadius: 999,
                  border: `1px solid ${T.border.subtle}`,
                  background: "transparent",
                  gap: 3,
                }}
              >
                {([
                  { id: "all", label: "All categories" },
                  { id: "top", label: "Top movers" },
                ] as Array<{ id: BudgetCommandCenterView; label: string }>).map((view) => {
                  const selected = commandCenterView === view.id;
                  return (
                    <button
                      key={view.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => {
                        setCommandCenterView(view.id);
                        haptic.selection();
                      }}
                      style={{
                        minHeight: 28,
                        padding: "0 11px",
                        borderRadius: 999,
                        border: "none",
                        background: selected ? `${commandCenter.statusTone}18` : "transparent",
                        color: selected ? commandCenter.statusTone : T.text.secondary,
                        fontSize: 10.5,
                        fontWeight: 900,
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {view.label}
                    </button>
                  );
                })}
              </div>

              {commandCenterView === "top" ? (
                <div data-budget-top-movers="true" style={{ display: "grid", gap: 0, borderTop: `1px solid ${T.border.subtle}`, borderBottom: `1px solid ${T.border.subtle}` }}>
                  {topMoverEntries.map((entry, index) => {
                    const tone = entry.status === "over" ? T.status.red : entry.status === "watch" ? T.status.amber : entry.status === "planned" ? T.accent.primary : T.status.green;
                    const spendBase = hasAudit ? commandCenter.totalSpent : totalAssigned;
                    const spendValue = hasAudit ? entry.actual : Number(entry.line.amount) || 0;
                    const spendPct = spendBase > 0 ? Math.round((spendValue / spendBase) * 100) : 0;
                    const varianceLabel = hasAudit
                      ? entry.remaining < 0
                        ? `${formatBudgetMoney(Math.abs(entry.remaining))} over`
                        : `${formatBudgetMoney(Math.abs(entry.remaining))} left`
                      : `${formatBudgetMoney(Number(entry.line.amount) || 0)} planned`;
                    return (
                      <div
                        key={entry.line.id}
                        data-budget-top-mover-row={entry.line.id}
                        style={{
                          minWidth: 0,
                          display: "grid",
                          gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 1fr) auto",
                          gap: isNarrowPhone ? 8 : 14,
                          alignItems: "center",
                          padding: isNarrowPhone ? "11px 0" : "12px 0",
                          borderTop: index === 0 ? "none" : `1px solid ${T.border.subtle}`,
                        }}
                      >
                        <div style={{ minWidth: 0, display: "grid", gap: 7 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                            <UiGlyph glyph={entry.line.icon} size={14} color={tone} />
                            <div style={{ minWidth: 0, color: T.text.primary, fontSize: 13, fontWeight: 900, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {entry.line.name}
                            </div>
                          </div>
                          <div style={{ width: "100%", height: 6, borderRadius: 999, background: T.bg.surface, border: `1px solid ${T.border.subtle}`, overflow: "hidden" }}>
                            <div
                              style={{
                                width: `${Math.max(8, Math.min(100, (entry.varianceMagnitude / topMoverMaxVariance) * 100))}%`,
                                height: "100%",
                                borderRadius: 999,
                                background: `linear-gradient(90deg, ${tone}, ${T.accent.primary})`,
                              }}
                            />
                          </div>
                        </div>
                        <div style={{ display: "flex", alignItems: "baseline", gap: 10, justifyContent: isNarrowPhone ? "space-between" : "flex-end", flexWrap: "wrap" }}>
                          <div style={{ color: tone, fontSize: 13, fontWeight: 950, fontFamily: T.font.mono, fontVariantNumeric: "tabular-nums" }}>
                            {varianceLabel}
                          </div>
                          <div style={{ color: T.text.secondary, fontSize: 11, fontWeight: 800, whiteSpace: "nowrap" }}>
                            {spendPct}% {hasAudit ? "of spend" : "of plan"}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              <div data-budget-allocation-row="flat" style={{ display: "grid", gap: 8 }}>
                <div style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono }}>
                  Allocation mix
                </div>
                <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "repeat(2, minmax(0, 1fr))" : "repeat(4, minmax(0, 1fr))", gap: isNarrowPhone ? 8 : 12 }}>
                  {allocationMix.map((allocation) => (
                    <div
                      key={allocation.label}
                      style={{
                        minWidth: 0,
                        display: "grid",
                        gap: 5,
                        padding: "9px 0 0",
                        borderTop: `1px solid ${allocation.tone}55`,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                        <span style={{ width: 6, height: 6, borderRadius: 999, background: allocation.tone, flexShrink: 0 }} />
                        <span style={{ minWidth: 0, color: allocation.tone, fontSize: 10.5, fontWeight: 900, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{allocation.label}</span>
                      </div>
                      <div style={{ color: T.text.primary, fontSize: 13, fontWeight: 950, fontFamily: T.font.mono, fontVariantNumeric: "tabular-nums" }}>
                        {allocation.value > 0 ? formatBudgetCompact(allocation.value) : "$0"}
                      </div>
                      <div style={{ color: T.text.dim, fontSize: 10.5, fontWeight: 800 }}>
                        {totalAssigned > 0 ? `${Math.round((allocation.value / totalAssigned) * 100)}% of plan` : "0% of plan"}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div
                data-budget-priority-insight="inline-flat"
                style={{
                  display: "flex",
                  flexDirection: isNarrowPhone ? "column" : "row",
                  gap: 12,
                  alignItems: isNarrowPhone ? "stretch" : "center",
                  justifyContent: "space-between",
                }}
              >
                <div style={{ minWidth: 0, display: "flex", alignItems: "flex-start", gap: 10 }}>
                  <div
                    style={{
                      width: 18,
                      height: 18,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                      marginTop: 1,
                    }}
                  >
                    {commandCenter.status === "over" || commandCenter.status === "watch" || commandCenter.status === "over-assigned" ? <AlertTriangle size={16} color={commandCenter.statusTone} /> : <CheckCircle size={16} color={commandCenter.statusTone} />}
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 10, fontWeight: 800, color: commandCenter.statusTone, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 5 }}>
                      Next best budget move
                    </div>
                    <div style={{ fontSize: 15, fontWeight: 900, color: T.text.primary, lineHeight: 1.22 }}>
                      {nextMoveTitle}
                    </div>
                    <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5, marginTop: 5 }}>
                      {nextMoveDetail}
                    </div>
                  </div>
                </div>
              </div>

              <div
                data-budget-command-footer="true"
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "flex-start",
                  gap: 10,
                  paddingTop: 9,
                  borderTop: `1px solid ${T.border.subtle}`,
                }}
              >
                <div style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.45, maxWidth: 640, display: "flex", alignItems: "center", gap: 8 }}>
                  <CheckCircle size={14} color={T.status.green} />
                  Budget changes are included in your next audit snapshot.
                </div>
              </div>
            </section>

            {addLineRevealPanel}

            {!hasAudit && lines.length > 0 && (
              <div data-budget-no-audit-advisory="true" style={{ padding: "2px 2px 8px", color: T.text.secondary, fontSize: 13, lineHeight: 1.55, display: "flex", alignItems: "center", gap: 8 }}>
                <TrendingUp size={15} color={T.text.dim} />
                Run an audit to compare each line against real-cycle spending and expose overspend before the next paycheck lands.
              </div>
            )}

            {shouldShowGating() && !proEnabled ? (
              <section data-budget-populated-pro-banner="compact">
                <ProBanner compact onUpgrade={() => setShowPaywall(true)} label="Paycheck CFO Budget" sublabel="Pro unlocks AI-seeded budgets and overspend alerts" />
              </section>
            ) : null}

            {commandCenterView === "all" && lines.length > 0 && (
              <section
                data-budget-insights-panel={budgetDetailView}
                style={{
                  display: "grid",
                  gap: 12,
                  padding: "4px 2px 0",
                  borderTop: `1px solid ${T.border.subtle}`,
                }}
              >
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                  <div style={{ minWidth: 0 }}>
                    <h2 style={{ margin: 0, fontSize: 17, fontWeight: 950, color: T.text.primary, letterSpacing: 0 }}>
                      Budget insights
                    </h2>
                    <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5, marginTop: 5, maxWidth: 620 }}>
                      {budgetDetailView === "drivers"
                        ? "High-impact categories from the latest audit."
                        : "Edit categories by what needs attention first."}
                    </div>
                  </div>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
                    {isDemoBudget ? (
                      <Badge variant="outline" style={{ color: T.accent.primary, borderColor: `${T.accent.primary}30`, background: "transparent" }}>
                        Demo data
                      </Badge>
                    ) : null}
                    <div
                      role="tablist"
                      aria-label="Budget insights view"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 12,
                      }}
                    >
                      {([
                        { id: "drivers", label: "Drivers" },
                        { id: "categories", label: "Categories" },
                      ] as Array<{ id: BudgetDetailView; label: string }>).map((view) => {
                        const selected = budgetDetailView === view.id;
                        return (
                          <button
                            key={view.id}
                            type="button"
                            role="tab"
                            aria-selected={selected}
                            onClick={() => {
                              setBudgetDetailView(view.id);
                              haptic.selection();
                            }}
                            style={{
                              minHeight: 30,
                              padding: 0,
                              border: "none",
                              borderBottom: `1px solid ${selected ? T.accent.primary : "transparent"}`,
                              background: "transparent",
                              color: selected ? T.accent.primary : T.text.secondary,
                              fontSize: 11,
                              fontWeight: 900,
                              cursor: "pointer",
                              letterSpacing: 0,
                            }}
                          >
                            {view.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {budgetDetailView === "drivers" ? (
                  <div data-budget-drivers="open" style={{ display: "grid", gap: 0, borderTop: `1px solid ${T.border.subtle}`, borderBottom: `1px solid ${T.border.subtle}` }}>
                    {budgetDrivers.length ? budgetDrivers.map((entry, index) => {
                      const tone = entry.status === "over" ? T.status.red : entry.status === "watch" ? T.status.amber : T.status.green;
                      return (
                        <div
                          key={entry.line.id}
                          style={{
                            minWidth: 0,
                            padding: "12px 0",
                            borderTop: index === 0 ? "none" : `1px solid ${T.border.subtle}`,
                            display: "grid",
                            gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 1fr) auto",
                            gap: isNarrowPhone ? 8 : 14,
                            alignItems: "center",
                          }}
                        >
                          <div style={{ minWidth: 0, display: "grid", gap: 6 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                              <UiGlyph glyph={entry.line.icon} size={14} color={tone} />
                              <div style={{ minWidth: 0, fontSize: 13, fontWeight: 900, color: T.text.primary, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                {entry.line.name}
                              </div>
                            </div>
                            <div style={{ width: "100%", height: 5, borderRadius: 999, background: T.bg.surface, border: `1px solid ${T.border.subtle}`, overflow: "hidden" }}>
                              <div
                                style={{
                                  width: `${Math.max(8, Math.min(100, (entry.varianceMagnitude / topMoverMaxVariance) * 100))}%`,
                                  height: "100%",
                                  borderRadius: 999,
                                  background: tone,
                                }}
                              />
                            </div>
                          </div>
                          <div style={{ display: "flex", alignItems: "baseline", gap: 10, justifyContent: isNarrowPhone ? "space-between" : "flex-end", flexWrap: "wrap" }}>
                            <div style={{ fontSize: 14, fontWeight: 950, color: tone, letterSpacing: 0, fontFamily: T.font.mono }}>
                              {formatBudgetMoney(entry.actual)}
                            </div>
                            <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.4, whiteSpace: "nowrap" }}>
                              {entry.remaining < 0 ? `${formatBudgetMoney(Math.abs(entry.remaining))} over` : `${formatBudgetMoney(Math.max(entry.remaining, 0))} left`}
                            </div>
                          </div>
                        </div>
                      );
                    }) : (
                      <div style={{ padding: "14px 0", color: T.text.secondary, fontSize: 12.5, lineHeight: 1.5 }}>
                        Run an audit to identify the categories moving furthest from plan.
                      </div>
                    )}
                  </div>
                ) : (
                  <div data-budget-category-performance="true" style={{ display: "grid", gap: 14 }}>
                    {performanceGroupConfigs.map((group) => {
                      const groupEntries = commandCenter.groups[group.id];
                      if (!groupEntries.length) return null;
                      return (
                        <div
                          key={group.id}
                          data-budget-performance-group={group.id}
                          style={{
                            padding: 0,
                            overflow: "hidden",
                            borderTop: `1px solid ${group.tone}32`,
                            borderBottom: `1px solid ${T.border.subtle}`,
                          }}
                        >
                          <div style={{ padding: "12px 0", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                                <h3 style={{ margin: 0, fontSize: 14, fontWeight: 950, color: T.text.primary }}>
                                  {group.title}
                                </h3>
                                <Badge variant="outline" style={{ color: group.tone, borderColor: `${group.tone}34`, background: "transparent" }}>
                                  {groupEntries.length}
                                </Badge>
                              </div>
                              <div style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.45, marginTop: 4 }}>
                                {group.detail}
                              </div>
                            </div>
                          </div>
                          <div style={{ borderTop: `1px solid ${T.border.subtle}` }}>
                            {groupEntries.map((entry, index) => (
                              <div key={entry.line.id} style={{ borderTop: index === 0 ? "none" : `1px solid ${T.border.subtle}` }}>
                                <BudgetLineRow
                                  line={entry.line}
                                  actualSpend={hasAudit ? entry.actual : 0}
                                  onUpdate={(patch) => void updateLine(entry.line.id, patch)}
                                  onDelete={() => void deleteLine(entry.line.id)}
                                  readOnly={isDemoBudget}
                                />
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                    {!performanceGroupConfigs.some((group) => commandCenter.groups[group.id].length > 0) ? (
                      <div style={{ padding: "14px 0", color: T.text.secondary, fontSize: 12.5, lineHeight: 1.5 }}>
                        No category lines need review yet.
                      </div>
                    ) : null}
                  </div>
                )}
              </section>
            )}

            {showTrackedBillPrompt && (
              <Card
                variant="glass"
                data-budget-tracked-bills-prompt="true"
                style={{
                  padding: isNarrowPhone ? "14px" : "16px",
                  borderRadius: 22,
                  display: "grid",
                  gap: 12,
                  border: `1px solid ${T.accent.primary}20`,
                }}
              >
                <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 1fr) auto", gap: 12, alignItems: "center" }}>
                  <div style={{ display: "flex", alignItems: "flex-start", gap: 12, minWidth: 0 }}>
                    <div
                      style={{
                        width: 38,
                        height: 38,
                        borderRadius: 13,
                        background: `${T.accent.primary}12`,
                        border: `1px solid ${T.accent.primary}22`,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <TrendingUp size={17} color={T.accent.primary} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 850, color: T.text.primary, marginBottom: 4 }}>
                        Pull {missingTrackedBills.length} tracked {missingTrackedBills.length === 1 ? "bill" : "bills"} into this plan
                      </div>
                      <div style={{ fontSize: 12.5, color: T.text.secondary, lineHeight: 1.5 }}>
                        {missingTrackedBills
                          .slice(0, 2)
                          .map((renewal) => renewal.name)
                          .join(", ")}
                        {missingTrackedBills.length > 2 ? ` and ${missingTrackedBills.length - 2} more ` : " "}
                        are already tracked in Bills.
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: isNarrowPhone ? "stretch" : "flex-end" }}>
                    <button
                      type="button"
                      onClick={handleImportTrackedBills}
                      disabled={seedPending}
                      style={{
                        minHeight: 38,
                        padding: "0 13px",
                        borderRadius: 999,
                        border: `1px solid ${T.accent.primary}25`,
                        background: `${T.accent.primary}12`,
                        color: T.accent.primary,
                        fontSize: 12,
                        fontWeight: 850,
                        cursor: "pointer",
                        opacity: seedPending ? 0.7 : 1,
                        flex: isNarrowPhone ? 1 : undefined,
                      }}
                    >
                      {seedPending ? "Adding…" : "Add tracked bills"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDismissedTrackedBillPromptKey(missingTrackedBillPromptKey)}
                      style={{
                        minHeight: 38,
                        padding: "0 13px",
                        borderRadius: 999,
                        border: `1px solid ${T.border.default}`,
                        background: "transparent",
                        color: T.text.secondary,
                        fontSize: 12,
                        fontWeight: 800,
                        cursor: "pointer",
                      }}
                    >
                      Not now
                    </button>
                  </div>
                </div>
              </Card>
            )}

          </>
        )}

        <div style={{ height: 8 }} />
      </div>
    </div>
  );
}
