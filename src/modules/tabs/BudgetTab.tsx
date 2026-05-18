import { type FormEvent, Suspense, lazy, useCallback, useMemo, useState } from "react";

import { DynamicFitText } from "../components/DynamicFitText.js";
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
  Zap,
} from "../icons.js";
import { shouldShowGating } from "../subscription.js";
import UiGlyph from "../UiGlyph.js";
import { Badge, Card } from "../ui.js";
import { fmt } from "../utils.js";
import { buildBudgetCoach } from "../budgetCoach.js";
import { BUCKET_CONFIG, getActualSpendForLines } from "../budgetEngine.js";
import { BUDGET_BUCKET_ORDER, DEFAULT_BUDGET_ICONS } from "../budgetBuckets.js";
import ProBanner from "./ProBanner.js";

const LazyProPaywall = lazy(() => import("./ProPaywall.js"));

type Bucket = BudgetLine["bucket"];
const BUCKET_ORDER = BUDGET_BUCKET_ORDER as readonly Bucket[];
const DEFAULT_ICONS = DEFAULT_BUDGET_ICONS as Record<Bucket, string>;
const READY_TO_ASSIGN_EPSILON = 0.5;

function formatBudgetMoney(value: number) {
  return fmt(Number(value) || 0);
}

function formatBudgetCompact(value: number) {
  const amount = Number(value) || 0;
  if (Math.abs(amount) >= 1000) return `$${(amount / 1000).toFixed(1)}k`;
  return `$${amount.toFixed(0)}`;
}

function normalizeBudgetLabelKey(value: string) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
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
}

function BudgetLineRow({ line, actualSpend, onUpdate, onDelete }: BudgetLineRowProps) {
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
        <div style={{ minWidth: 0, display: "flex", gap: 8, alignItems: "center" }}>
          <div
            style={{
              width: 30,
              height: 30,
              borderRadius: 11,
              background: `${BUCKET_CONFIG[line.bucket].color}12`,
              border: `1px solid ${BUCKET_CONFIG[line.bucket].color}20`,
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
              {line.name}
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
                aria-label={`Edit ${line.name} amount`}
                style={{
                  width: "100%",
                  minHeight: 34,
                  padding: "7px 9px 7px 22px",
                  borderRadius: 10,
                  border: `1px solid ${T.accent.primary}`,
                  color: T.accent.primary,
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
                borderRadius: 10,
                border: "none",
                background: T.accent.primary,
                color: "#fff",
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
            onClick={() => {
              setAmountInput(String(line.amount));
              setEditingAmount(true);
              haptic.light();
            }}
            style={{
              minHeight: 34,
              padding: "0 10px",
              borderRadius: 10,
              border: `1px solid ${T.border.default}`,
              background: T.bg.surface,
              color: T.text.primary,
              fontSize: 12,
              fontWeight: 900,
              letterSpacing: "-0.02em",
              cursor: "pointer",
              whiteSpace: "nowrap",
            }}
          >
            {formatBudgetMoney(line.amount)}
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            haptic.light();
            onDelete();
          }}
          style={{
            width: 34,
            height: 34,
            borderRadius: 10,
            border: "none",
            background: T.bg.surface,
            color: T.text.muted,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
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
              aria-label={`Move ${line.name} to a different bucket`}
              value={line.bucket}
              onChange={(event) => {
                haptic.selection();
                onUpdate({ bucket: event.target.value as Bucket, needsReview: false });
              }}
              style={{
                width: "100%",
                minHeight: 32,
                padding: "7px 26px 7px 10px",
                borderRadius: 10,
                border: `1px solid ${line.needsReview ? `${T.status.amber}55` : T.border.subtle}`,
                background: line.needsReview ? `${T.status.amber}12` : T.bg.surface,
                color: line.needsReview ? T.status.amber : T.text.primary,
                fontSize: 10.5,
                fontWeight: 800,
                boxShadow: "none",
              }}
            >
              {BUCKET_ORDER.map((bucket) => (
                <option key={bucket} value={bucket}>
                  {BUCKET_CONFIG[bucket].label}
                </option>
              ))}
            </select>
            <span style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)", color: line.needsReview ? T.status.amber : T.text.muted, pointerEvents: "none", fontSize: 10, fontWeight: 900 }}>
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
              onClick={() => {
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
                cursor: "pointer",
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
}

export default function BudgetTab({ embedded, proEnabled = false, privacyMode: _pm = false }: BudgetTabProps) {
  void _pm;
  const { isNarrowPhone, isTablet, isLargeTablet } = useResponsiveLayout();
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
  const [showPaywall, setShowPaywall] = useState(false);
  const [seedPending, setSeedPending] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [dismissedTrackedBillPromptKey, setDismissedTrackedBillPromptKey] = useState("");

  const auditCategories = (current?.parsed?.categories ?? null) as Record<string, { total?: number }> | null;
  const hasAudit = !!auditCategories;
  const hasNoLines = lines.length === 0;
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
  const showSeedBanner = hasSeedSources && hasNoLines && !dismissed && isBudgetReady;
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

  const linesByBucket = useMemo(() => {
    const map: Record<Bucket, BudgetLine[]> = { bills: [], needs: [], wants: [], savings: [] };
    for (const line of lines) map[line.bucket as Bucket]?.push(line);
    return map;
  }, [lines]);

  const needsReviewCount = useMemo(
    () => lines.reduce((count, line) => count + (line.needsReview ? 1 : 0), 0),
    [lines]
  );

  const actualSpendByLine = useMemo(
    () => auditCategories ? getActualSpendForLines(auditCategories, lines, financialConfig.payFrequency) as Record<string, number> : {},
    [auditCategories, financialConfig.payFrequency, lines]
  );

  const overspentLines = useMemo(() => {
    if (!auditCategories) return [];
    return lines
      .map((line) => {
        const actual = actualSpendByLine[line.id] || 0;
        const overBy = actual - line.amount;
        return { line, actual, overBy };
      })
      .filter((entry) => entry.overBy > 0)
      .sort((left, right) => right.overBy - left.overBy);
  }, [lines, auditCategories, actualSpendByLine]);

  const bucketSummaries = useMemo(() => {
    return BUCKET_ORDER.map((bucket) => {
      const bucketLines = linesByBucket[bucket] ?? [];
      const assigned = bucketLines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0);
      const actual = auditCategories
        ? bucketLines.reduce((sum, line) => sum + (actualSpendByLine[line.id] || 0), 0)
        : 0;
      const remaining = assigned - actual;
      const progress = assigned > 0 ? Math.min(actual / assigned, 1) : 0;
      const share = totalAssigned > 0 ? assigned / totalAssigned : 0;
      return {
        bucket,
        config: BUCKET_CONFIG[bucket],
        lineCount: bucketLines.length,
        assigned,
        actual,
        remaining,
        progress,
        share,
      };
    });
  }, [actualSpendByLine, auditCategories, linesByBucket, totalAssigned]);

  const fundedBuckets = bucketSummaries.filter((bucket) => bucket.assigned > 0).length;
  const assignedPercent = cycleIncome > 0 ? Math.min(totalAssigned / cycleIncome, 1.4) : 0;
  const cycleLabel = financialConfig.payFrequency?.replace("-", " ") ?? "Per paycheck";
  const isComplete = Math.abs(readyToAssign) < READY_TO_ASSIGN_EPSILON && lines.length > 0;
  const isOver = !isComplete && readyToAssign < 0;
  const planningStatusColor = isOver ? T.status.red : isComplete ? T.status.green : T.accent.primary;
  const topOverspend = overspentLines[0] || null;
  const summaryGridColumns = isLargeTablet ? "repeat(4, minmax(0, 1fr))" : isTablet ? "repeat(2, minmax(0, 1fr))" : "repeat(2, minmax(0, 1fr))";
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
  const budgetCoachTone =
    budgetCoach.tone === "red"
      ? T.status.red
      : budgetCoach.tone === "amber"
        ? T.status.amber
        : budgetCoach.tone === "blue"
          ? T.status.blue
          : budgetCoach.tone === "green"
            ? T.status.green
            : T.text.secondary;

  return (
    <div className="page-body" style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%" }}>
      <div style={{ width: "100%", maxWidth: isLargeTablet ? 1024 : 860, display: "flex", flexDirection: "column", gap: 16 }}>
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

        {shouldShowGating() && !proEnabled && (
          <ProBanner onUpgrade={() => setShowPaywall(true)} label="Paycheck CFO Budget" sublabel="Pro unlocks AI-seeded budgets and overspend alerts" />
        )}
        {showPaywall && (
          <Suspense fallback={null}>
            <LazyProPaywall onClose={() => setShowPaywall(false)} source="budget" />
          </Suspense>
        )}

        <div
          style={{
            display: "grid",
            gridTemplateColumns: isNarrowPhone ? "1fr 1fr" : "minmax(0, 1fr) auto auto",
            gap: 10,
            alignItems: "center",
          }}
        >
          <Badge
            variant="outline"
            style={{
              minHeight: 36,
              justifyContent: "center",
              background: T.bg.elevated,
              borderColor: T.border.default,
              color: T.text.secondary,
              fontSize: 12,
              fontWeight: 850,
            }}
          >
            {lines.length} Budget {lines.length === 1 ? "Line" : "Lines"}
          </Badge>
          <button
            type="button"
            onClick={() => {
              setAddingBucket((budgetCoach.bucket as Bucket) || "bills");
              haptic.selection();
            }}
            style={{
              minHeight: 40,
              padding: "0 18px",
              borderRadius: 999,
              border: `1px solid ${T.border.default}`,
              background: T.bg.elevated,
              color: T.text.primary,
              fontSize: 13,
              fontWeight: 900,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
            }}
          >
            <Plus size={15} />
            Add
          </button>
          <button
            type="button"
            onClick={handleSyncCurrentExpenses}
            disabled={!hasSeedSources || seedPending}
            style={{
              minHeight: 40,
              padding: "0 18px",
              borderRadius: 999,
              border: `1px solid ${T.border.default}`,
              background: T.bg.elevated,
              color: hasSeedSources ? T.text.primary : T.text.dim,
              fontSize: 13,
              fontWeight: 900,
              cursor: hasSeedSources && !seedPending ? "pointer" : "not-allowed",
              opacity: hasSeedSources && !seedPending ? 1 : 0.62,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              gridColumn: isNarrowPhone ? "1 / -1" : undefined,
            }}
          >
            <RefreshCw size={15} />
            {seedPending ? "Syncing" : "Sync"}
          </button>
        </div>

        <Card
          variant="glass"
          className="slide-up"
          style={{
            padding: isNarrowPhone ? "18px 16px" : "22px 22px",
            borderRadius: 28,
            border: `1px solid ${planningStatusColor}18`,
            background: `radial-gradient(circle at 92% 12%, ${planningStatusColor}14, transparent 30%), radial-gradient(circle at 8% 96%, ${T.status.green}0C, transparent 34%), linear-gradient(180deg, ${T.bg.card}, ${T.bg.surface})`,
            boxShadow: `${T.shadow.elevated}, inset 0 1px 0 rgba(255,255,255,0.04), 0 0 0 1px ${planningStatusColor}06`,
            display: "grid",
            gap: 16,
          }}
        >
          <div style={{ display: "flex", alignItems: isNarrowPhone ? "flex-start" : "center", justifyContent: "space-between", gap: 14, flexWrap: "wrap" }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 11, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono, marginBottom: 7 }}>
                Paycheck plan
              </div>
              <DynamicFitText
                dataRole="budget-paycheck-plan"
                steps={isNarrowPhone ? [T.type["4xl"], T.type["3xl"], T.type["2xl"]] : [T.type.heroLg, T.type["4xl"], T.type["3xl"], T.type["2xl"]]}
                style={{ fontWeight: 950, color: planningStatusColor, letterSpacing: 0, fontFamily: T.font.display }}
              >
                {isComplete ? "Balanced" : `${isOver ? "-" : ""}${formatBudgetMoney(Math.abs(readyToAssign))}`}
              </DynamicFitText>
              <div style={{ fontSize: 13, color: T.text.secondary, lineHeight: 1.5, marginTop: 8, maxWidth: 520 }}>
                {cycleIncome > 0
                  ? isComplete
                    ? `Every dollar in your ${cycleLabel} cycle has a job across ${fundedBuckets || 0} funded buckets.`
                    : isOver
                      ? `${formatBudgetMoney(Math.abs(readyToAssign))} over-assigned. Trim lower-priority lines before the next paycheck lands.`
                      : `${formatBudgetMoney(readyToAssign)} still available after planned bills, needs, wants, and savings.`
                  : "Set take-home pay in Financial Profile so Catalyst can calculate what is ready to assign."}
              </div>
            </div>

            <div
              style={{
                minWidth: isNarrowPhone ? "100%" : 180,
                padding: "12px 14px",
                borderRadius: 20,
                border: `1px solid ${planningStatusColor}35`,
                background: `${planningStatusColor}12`,
              }}
            >
              <div style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono, marginBottom: 5 }}>
                {cycleLabel} take-home
              </div>
              <DynamicFitText
                dataRole="budget-take-home"
                steps={[{ fontSize: isNarrowPhone ? 24 : 28, lineHeight: 1.02 }, T.type["2xl"], T.type.base]}
                style={{ fontWeight: 950, color: T.text.primary, letterSpacing: 0, fontFamily: T.font.display }}
              >
                {cycleIncome > 0 ? formatBudgetMoney(cycleIncome) : "Not set"}
              </DynamicFitText>
              <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.45, marginTop: 6 }}>
                Assigned {formatBudgetMoney(totalAssigned)} across {lines.length} {lines.length === 1 ? "line" : "lines"}.
              </div>
            </div>
          </div>

          <div style={{ width: "100%", height: 8, borderRadius: 999, background: T.bg.surface, overflow: "hidden" }}>
            <div
              style={{
                width: `${Math.max(0, Math.min(assignedPercent, 1)) * 100}%`,
                height: "100%",
                borderRadius: 999,
                background: isOver ? T.status.red : isComplete ? `linear-gradient(90deg, ${T.status.green}, ${T.accent.primary})` : `linear-gradient(90deg, ${T.accent.primary}, ${T.status.green})`,
                transition: "width 0.35s ease",
              }}
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: summaryGridColumns, gap: 10 }}>
            {[
              {
                label: "Assigned",
                value: formatBudgetMoney(totalAssigned),
                detail: cycleIncome > 0 ? `${Math.round(Math.min((totalAssigned / cycleIncome) * 100, 999))}% of take-home` : "Waiting on take-home",
                icon: Wallet,
                tone: T.text.primary,
              },
              {
                label: "Overspend Watch",
                value: overspentLines.length ? `${overspentLines.length}` : "Clear",
                detail: topOverspend ? `${topOverspend.line.name} is ${formatBudgetMoney(topOverspend.overBy)} over` : "No lines over plan this cycle",
                icon: AlertTriangle,
                tone: overspentLines.length ? T.status.red : T.status.green,
              },
              {
                label: "Needs Review",
                value: needsReviewCount ? `${needsReviewCount}` : "Done",
                detail: needsReviewCount ? "A few suggested lines still need their final bucket" : "All suggested lines are confirmed",
                icon: CheckCircle,
                tone: needsReviewCount ? T.status.amber : T.status.green,
              },
              {
                label: "Goal Funding",
                value: totalSavings > 0 ? formatBudgetMoney(totalSavings) : "Not set",
                detail: totalSavings > 0 ? `${Math.round((totalSavings / Math.max(totalAssigned, 1)) * 100)}% of assigned cash` : "Add savings goals to reserve future cash",
                icon: PiggyBank,
                tone: totalSavings > 0 ? T.accent.primary : T.text.dim,
              },
            ].map((metric) => {
              const Icon = metric.icon;
              return (
                <div
                  key={metric.label}
                  style={{
                    padding: "12px 12px 11px",
                    borderRadius: 18,
                    border: `1px solid ${T.border.subtle}`,
                    background: `linear-gradient(180deg, ${T.bg.surface}, rgba(255,255,255,0.012))`,
                    minWidth: 0,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                    <div style={{ width: 30, height: 30, borderRadius: 10, background: `${metric.tone}12`, display: "flex", alignItems: "center", justifyContent: "center" }}>
                      <Icon size={15} color={metric.tone} />
                    </div>
                    <div style={{ fontSize: 10, fontWeight: 800, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.06em" }}>
                      {metric.label}
                    </div>
                  </div>
                  <div style={{ fontSize: 18, fontWeight: 900, color: metric.tone, letterSpacing: 0, lineHeight: 1.05 }}>
                    {metric.value}
                  </div>
                  <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.45, marginTop: 6 }}>
                    {metric.detail}
                  </div>
                </div>
              );
            })}
          </div>

          <div style={{ display: "grid", gap: 10 }}>
            <div style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono }}>
              Allocation mix
            </div>
            <div style={{ height: 12, borderRadius: 999, background: T.bg.surface, border: `1px solid ${T.border.subtle}`, overflow: "hidden", display: "flex" }}>
              {allocationMix.map((allocation) => (
                <div
                  key={allocation.label}
                  style={{
                    width: `${totalAssigned > 0 ? Math.max(0, (allocation.value / totalAssigned) * 100) : 0}%`,
                    minWidth: allocation.value > 0 ? 8 : 0,
                    background: allocation.tone,
                  }}
                />
              ))}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "repeat(2, minmax(0, 1fr))" : "repeat(4, minmax(0, 1fr))", gap: 8 }}>
              {allocationMix.map((allocation) => (
                <div key={allocation.label} style={{ minWidth: 0, padding: "9px 10px", borderRadius: 14, border: `1px solid ${allocation.tone}22`, background: `${allocation.tone}0E` }}>
                  <div style={{ fontSize: 10, fontWeight: 850, color: allocation.tone, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono }}>
                    {allocation.label}
                  </div>
                  <div style={{ marginTop: 5, display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
                    <span style={{ fontSize: 15, fontWeight: 950, color: T.text.primary, whiteSpace: "nowrap" }}>
                      {allocation.value > 0 ? formatBudgetCompact(allocation.value) : "$0"}
                    </span>
                    <span style={{ fontSize: 11, fontWeight: 850, color: T.text.dim }}>
                      {totalAssigned > 0 ? `${Math.round((allocation.value / totalAssigned) * 100)}%` : "0%"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div
            style={{
              padding: isNarrowPhone ? "14px" : "16px",
              borderRadius: 20,
              border: `1px solid ${budgetCoachTone}28`,
              background: `${budgetCoachTone}10`,
              display: "grid",
              gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 1fr) auto",
              gap: 12,
              alignItems: "center",
            }}
          >
            <div style={{ minWidth: 0, display: "flex", alignItems: "flex-start", gap: 10 }}>
              <div
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 12,
                  background: `${budgetCoachTone}14`,
                  border: `1px solid ${budgetCoachTone}24`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                {budgetCoach.tone === "red" || budgetCoach.tone === "amber" ? <AlertTriangle size={16} color={budgetCoachTone} /> : <CheckCircle size={16} color={budgetCoachTone} />}
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 10, fontWeight: 800, color: budgetCoachTone, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 5 }}>
                  Next best budget move
                </div>
                <div style={{ fontSize: 15, fontWeight: 900, color: T.text.primary, lineHeight: 1.22 }}>
                  {budgetCoach.title}
                </div>
                <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5, marginTop: 5 }}>
                  {budgetCoach.detail}
                </div>
              </div>
            </div>
            {budgetCoach.bucket && BUCKET_CONFIG[budgetCoach.bucket as Bucket] ? (
              <button
                type="button"
                onClick={() => {
                  setAddingBucket(budgetCoach.bucket as Bucket);
                  haptic.selection();
                }}
                style={{
                  minHeight: 40,
                  padding: "0 14px",
                  borderRadius: 999,
                  border: `1px solid ${budgetCoachTone}30`,
                  background: T.bg.surface,
                  color: budgetCoachTone,
                  fontSize: 11,
                  fontWeight: 900,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                Add to {BUCKET_CONFIG[budgetCoach.bucket as Bucket].label}
              </button>
            ) : null}
          </div>

          {(lines.length > 0 || hasSeedSources) && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                flexWrap: "wrap",
                paddingTop: 2,
              }}
            >
              <div style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.45, maxWidth: 560, display: "flex", alignItems: "center", gap: 8 }}>
                <CheckCircle size={14} color={T.status.green} />
                Budget changes are included in your next audit snapshot.
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginLeft: "auto" }}>
                {lines.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearBudget}
                    style={{
                      minHeight: 36,
                      padding: "0 12px",
                      borderRadius: 999,
                      border: `1px solid ${T.border.subtle}`,
                      background: T.bg.surface,
                      color: T.text.secondary,
                      fontSize: 11,
                      fontWeight: 850,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 7,
                    }}
                  >
                    <Trash2 size={13} />
                    Clear plan
                  </button>
                )}
              </div>
            </div>
          )}
        </Card>

        {showSeedBanner && (
          <Card
            variant="glass"
            style={{
              padding: isNarrowPhone ? "16px" : "18px",
              borderRadius: 24,
              display: "grid",
              gap: 14,
            }}
          >
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
              <div style={{ width: 42, height: 42, borderRadius: 14, background: `${T.accent.primary}14`, border: `1px solid ${T.accent.primary}22`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <Zap size={18} color={T.accent.primary} />
              </div>
              <div>
                <div style={{ fontSize: 14, fontWeight: 800, color: T.text.primary, marginBottom: 4 }}>
                  {activeRenewals.length > 0 && hasAudit ? "Build the first plan from bills and spending" : activeRenewals.length > 0 ? "Build the first plan from tracked bills" : "Build the first plan from your audit"}
                </div>
                <div style={{ fontSize: 12.5, color: T.text.secondary, lineHeight: 1.5 }}>
                  {activeRenewals.length > 0 && hasAudit
                    ? "Catalyst can pull in your tracked recurring bills, then fill the rest from recent spending so you can refine instead of starting from zero."
                    : activeRenewals.length > 0
                      ? "Catalyst can pull in your tracked recurring bills as starter lines, then you can layer in the rest of your plan."
                      : "Catalyst can seed the first plan from your recent spending profile, then you refine the buckets that matter."}
                </div>
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 1fr) auto", gap: 10 }}>
              <button
                type="button"
                onClick={handleSeed}
                disabled={seedPending}
                style={{
                  minHeight: 46,
                  borderRadius: 14,
                  border: `1px solid ${T.accent.primary}25`,
                  background: `${T.accent.primary}14`,
                  color: T.accent.primary,
                  fontSize: 13,
                  fontWeight: 800,
                  cursor: "pointer",
                  opacity: seedPending ? 0.7 : 1,
                }}
              >
                {seedPending ? "Building plan…" : activeRenewals.length > 0 && hasAudit ? "Build starter plan" : activeRenewals.length > 0 ? "Build from bills" : "Auto-build budget"}
              </button>
              <button
                type="button"
                onClick={() => setDismissed(true)}
                style={{
                  minHeight: 46,
                  padding: "0 18px",
                  borderRadius: 14,
                  border: `1px solid ${T.border.default}`,
                  background: "transparent",
                  color: T.text.secondary,
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Start manually
              </button>
            </div>
          </Card>
        )}

        {showTrackedBillPrompt && (
          <Card
            variant="glass"
            style={{
              padding: isNarrowPhone ? "16px" : "18px",
              borderRadius: 24,
              display: "grid",
              gap: 14,
              border: `1px solid ${T.status.blue}22`,
            }}
          >
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 14,
                  background: `${T.status.blue}14`,
                  border: `1px solid ${T.status.blue}22`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <TrendingUp size={18} color={T.status.blue} />
              </div>
              <div>
                <div style={{ fontSize: 14, fontWeight: 800, color: T.text.primary, marginBottom: 4 }}>
                  Pull {missingTrackedBills.length} tracked {missingTrackedBills.length === 1 ? "bill" : "bills"} into this plan
                </div>
                <div style={{ fontSize: 12.5, color: T.text.secondary, lineHeight: 1.5 }}>
                  {missingTrackedBills
                    .slice(0, 2)
                    .map((renewal) => renewal.name)
                    .join(", ")}
                  {missingTrackedBills.length > 2 ? ` and ${missingTrackedBills.length - 2} more ` : " "}
                  are already tracked in Bills. Add them here so the budget stays aligned with your recurring obligations.
                </div>
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 1fr) auto", gap: 10 }}>
              <button
                type="button"
                onClick={handleImportTrackedBills}
                disabled={seedPending}
                style={{
                  minHeight: 46,
                  borderRadius: 14,
                  border: `1px solid ${T.status.blue}25`,
                  background: `${T.status.blue}14`,
                  color: T.status.blue,
                  fontSize: 13,
                  fontWeight: 800,
                  cursor: "pointer",
                  opacity: seedPending ? 0.7 : 1,
                }}
              >
                {seedPending ? "Adding tracked bills…" : "Add tracked bills"}
              </button>
              <button
                type="button"
                onClick={() => setDismissedTrackedBillPromptKey(missingTrackedBillPromptKey)}
                style={{
                  minHeight: 46,
                  padding: "0 18px",
                  borderRadius: 14,
                  border: `1px solid ${T.border.default}`,
                  background: "transparent",
                  color: T.text.secondary,
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Not now
              </button>
            </div>
          </Card>
        )}

        {bucketSummaries.some((bucket) => bucket.assigned > 0 || bucket.actual > 0) && (
          <div style={{ display: "grid", gridTemplateColumns: isLargeTablet ? "repeat(4, minmax(0, 1fr))" : "repeat(2, minmax(0, 1fr))", gap: 10 }}>
            {bucketSummaries.map((bucket) => (
              <div
                key={bucket.bucket}
                style={{
                  padding: isNarrowPhone ? "12px" : "13px 12px",
                  borderRadius: 20,
                  border: `1px solid ${bucket.config.color}24`,
                  background: `${bucket.config.color}0E`,
                  display: "grid",
                  gap: 8,
                  minWidth: 0,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                    <UiGlyph glyph={bucket.config.emoji} size={16} color={bucket.config.color} />
                    <div style={{ fontSize: 12, fontWeight: 800, color: T.text.primary, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {bucket.config.label}
                    </div>
                  </div>
                  <span style={{ fontSize: 10, color: bucket.config.color, fontWeight: 800 }}>
                    {bucket.lineCount || 0}
                  </span>
                </div>
                <div style={{ fontSize: 20, fontWeight: 900, color: T.text.primary, letterSpacing: "-0.03em", lineHeight: 1 }}>
                  {bucket.assigned > 0 ? formatBudgetCompact(bucket.assigned) : "$0"}
                </div>
                <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.45 }}>
                  {hasAudit
                    ? `${formatBudgetCompact(bucket.actual)} spent • ${bucket.remaining < 0 ? `${formatBudgetCompact(Math.abs(bucket.remaining))} over` : `${formatBudgetCompact(Math.max(bucket.remaining, 0))} left`}`
                    : bucket.assigned > 0
                      ? `${Math.round(bucket.share * 100)}% of assigned cash`
                      : "No funding in this bucket yet"}
                </div>
                <div style={{ width: "100%", height: 5, borderRadius: 999, background: `${bucket.config.color}18`, overflow: "hidden" }}>
                  <div style={{ width: `${Math.max(0, Math.min(bucket.progress, 1)) * 100}%`, height: "100%", borderRadius: 999, background: bucket.remaining < 0 ? T.status.red : bucket.config.color }} />
                </div>
              </div>
            ))}
          </div>
        )}

        {needsReviewCount > 0 && (
          <Card
            variant="glass"
            style={{
              padding: "16px 18px",
              borderRadius: 22,
              border: `1px solid ${T.status.amber}22`,
              display: "grid",
              gap: 6,
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary }}>
              Review {needsReviewCount} suggested {needsReviewCount === 1 ? "line" : "lines"}
            </div>
            <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>
              A few starter lines still need a final bucket. Move anything discretionary into Wants so the plan reflects how you actually spend.
            </div>
          </Card>
        )}

        {overspentLines.length > 0 && (
          <Card
            variant="glass"
            style={{
              padding: "16px 18px",
              borderRadius: 22,
              border: `1px solid ${T.status.red}22`,
              display: "grid",
              gap: 10,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <AlertTriangle size={15} color={T.status.red} />
              <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary }}>
                Spending pressure this cycle
              </div>
            </div>
            <div style={{ display: "grid", gap: 8 }}>
              {overspentLines.slice(0, 3).map(({ line, overBy, actual }) => (
                <div key={line.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                  <div style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 8 }}>
                    <UiGlyph glyph={line.icon} size={14} color={T.text.secondary} />
                    <span style={{ fontSize: 12, color: T.text.secondary, fontWeight: 700 }}>{line.name}</span>
                  </div>
                  <div style={{ fontSize: 12, color: T.status.red, fontWeight: 800 }}>
                    {formatBudgetMoney(actual)} spent • {formatBudgetMoney(overBy)} over
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}

        {BUCKET_ORDER.map((bucket) => {
          const cfg = BUCKET_CONFIG[bucket];
          const bucketLines = linesByBucket[bucket] ?? [];
          const isAdding = addingBucket === bucket;
          const summary = bucketSummaries.find((entry) => entry.bucket === bucket);

          return (
            <Card
              key={bucket}
              variant="glass"
              style={{
                padding: isNarrowPhone ? "11px 10px" : "14px 14px",
                borderRadius: 20,
                overflow: "hidden",
                display: "grid",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <div style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 8 }}>
                  <div style={{ width: 30, height: 30, borderRadius: 11, background: `${cfg.color}12`, border: `1px solid ${cfg.color}20`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                    <UiGlyph glyph={cfg.emoji} size={14} color={cfg.color} />
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 900, color: T.text.primary, letterSpacing: "-0.02em" }}>{cfg.label}</div>
                    {!isNarrowPhone ? (
                      <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.35, marginTop: 2, maxWidth: 520 }}>{cfg.description}</div>
                    ) : null}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", width: isNarrowPhone ? "100%" : undefined }}>
                  {summary ? (
                    <>
                      <div style={{ padding: "5px 8px", borderRadius: 999, background: `${cfg.color}10`, border: `1px solid ${cfg.color}24`, color: cfg.color, fontSize: 10, fontWeight: 800 }}>
                        {summary.lineCount} {summary.lineCount === 1 ? "line" : "lines"}
                      </div>
                      <div style={{ padding: "5px 8px", borderRadius: 999, background: T.bg.surface, border: `1px solid ${T.border.subtle}`, color: T.text.primary, fontSize: 10, fontWeight: 800 }}>
                        {summary.assigned > 0 ? `${formatBudgetMoney(summary.assigned)} planned` : "No funding"}
                      </div>
                      {hasAudit && summary.actual > 0 ? (
                        <div style={{ padding: "5px 8px", borderRadius: 999, background: T.bg.surface, border: `1px solid ${T.border.subtle}`, color: summary.remaining < 0 ? T.status.red : T.text.secondary, fontSize: 10, fontWeight: 800 }}>
                          {formatBudgetMoney(summary.actual)} spent
                        </div>
                      ) : null}
                    </>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setAddingBucket(isAdding ? null : bucket);
                      haptic.light();
                    }}
                    style={{
                      minHeight: 30,
                      padding: "0 10px",
                      borderRadius: 999,
                      border: `1px solid ${cfg.color}30`,
                      background: `${cfg.color}12`,
                      color: cfg.color,
                      fontSize: 10,
                      fontWeight: 800,
                      cursor: "pointer",
                      marginLeft: isNarrowPhone ? "auto" : 0,
                    }}
                  >
                    <Plus size={12} style={{ marginRight: 6, verticalAlign: "text-bottom" }} />
                    Add line
                  </button>
                </div>
              </div>

              {isAdding && (
                <AddLineForm
                  bucket={bucket}
                  onAdd={async (line) => {
                    await addLine(line);
                    setAddingBucket(null);
                  }}
                  onCancel={() => setAddingBucket(null)}
                />
              )}

              {bucketLines.length === 0 && !isAdding ? (
                <div
                  style={{
                    padding: "12px",
                    borderRadius: 14,
                    border: `1px solid ${T.border.subtle}`,
                    background: T.bg.surface,
                    textAlign: "center",
                    color: T.text.secondary,
                    fontSize: 12,
                    lineHeight: 1.4,
                  }}
                >
                  No {cfg.label.toLowerCase()} lines yet. Add the recurring or planned items you want this bucket to hold.
                </div>
              ) : (
                <div style={{ borderRadius: 15, border: `1px solid ${T.border.subtle}`, overflow: "hidden", background: T.bg.card }}>
                  {bucketLines.map((line, index) => {
                    const actual = auditCategories ? actualSpendByLine[line.id] || 0 : 0;
                    return (
                      <div key={line.id} style={{ borderTop: index === 0 ? "none" : `1px solid ${T.border.subtle}` }}>
                        <BudgetLineRow
                          line={line}
                          actualSpend={actual}
                          onUpdate={(patch) => void updateLine(line.id, patch)}
                          onDelete={() => void deleteLine(line.id)}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          );
        })}

        {!hasAudit && lines.length > 0 && (
          <div style={{ padding: "4px 2px 28px", color: T.text.secondary, fontSize: 13, lineHeight: 1.55, display: "flex", alignItems: "center", gap: 8 }}>
            <TrendingUp size={15} color={T.text.dim} />
            Run an audit to compare each line against real-cycle spending and expose overspend before the next paycheck lands.
          </div>
        )}

        {!lines.length && !showSeedBanner && (
          <Card
            variant="glass"
            style={{
              padding: "22px 20px",
              borderRadius: 24,
              textAlign: "center",
              display: "grid",
              gap: 10,
            }}
          >
            <div style={{ width: 52, height: 52, borderRadius: 18, background: `${T.accent.primary}12`, display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto" }}>
              <Target size={22} color={T.accent.primary} />
            </div>
            <div style={{ fontSize: 16, fontWeight: 900, color: T.text.primary }}>No budget lines yet</div>
            <div style={{ fontSize: 13, color: T.text.secondary, lineHeight: 1.55, maxWidth: 420, margin: "0 auto" }}>
              Start with obligations and essentials first. Once those are set, add wants and savings so every paycheck has a clear destination.
            </div>
            <div style={{ display: "flex", justifyContent: "center", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
              {BUCKET_ORDER.map((bucket) => (
                <button
                  key={bucket}
                  type="button"
                  onClick={() => setAddingBucket(bucket)}
                  style={{
                    minHeight: 38,
                    padding: "0 14px",
                    borderRadius: 999,
                    border: `1px solid ${BUCKET_CONFIG[bucket].color}30`,
                    background: `${BUCKET_CONFIG[bucket].color}12`,
                    color: BUCKET_CONFIG[bucket].color,
                    fontSize: 12,
                    fontWeight: 800,
                    cursor: "pointer",
                  }}
                >
                  {BUCKET_CONFIG[bucket].label}
                </button>
              ))}
            </div>
          </Card>
        )}

        <div style={{ height: 8 }} />
      </div>
    </div>
  );
}
