import React, { memo, useMemo, useState, type ReactNode } from "react";
import { buildAuditMovePlan } from "../auditMovePlan.js";
import { getMoveAssignmentOptions } from "../moveSemantics.js";
import { Md as UIMd, Mono as UIMono, MoveRow as UIMoveRow } from "../components.js";
import { Button } from "../components/Button.js";
import EmptyState from "../components/EmptyState.js";
import { T } from "../constants.js";
import { SECTION_TONES, sectionOpenStyle } from "../sectionFrame.js";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle,
  CheckSquare,
  Clock,
  FileText,
  Share2,
  Target,
  TrendingUp,
  Zap,
  type LucideIcon,
} from "../icons";
import { InlineTooltip as UIInlineTooltip } from "../ui.js";
import { maskCurrencyText, usePrivacyMode } from "../privacyDisplay.js";
import { fmtLongDate, fmtMoney, stripPaycheckParens } from "../utils.js";
import { useValueProof } from "../valueProof/useValueProof.js";
import AuditExportSheet from "./AuditExportSheet.js";
import MoveCompletionSuggestionChip from "./resultsView/MoveCompletionSuggestionChip";
import {
  buildActionPreviewRows,
  buildAuditHandlingNotes,
  buildAllocationLedger,
  buildTimelineRows,
  buildFreedomJourneyMetrics,
  buildResultsOverview,
  buildResultsInvestmentsSummary,
  buildResultsSectionApplicability,
  buildTacticalPlaybookData,
  cleanAllocationLead,
  countCheckedMoveItems,
  describeTacticalPlaybookFallback,
  getMoveChecked,
} from "./resultsView/model";
import { useMoveCompletionSuggestions } from "./resultsView/useMoveCompletionSuggestions";

import type { AuditRecord, MoveCheckState, ParsedMoveItem } from "../../types/index.js";
import { useAudit } from "../contexts/AuditContext.js";
import { useNavigation } from "../contexts/NavigationContext.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { isDemoFinancialConfig } from "../demoReset.js";
import { getIntentDefinitions } from "../onboarding/intents.js";

interface ResultsViewProps {
  audit: AuditRecord | null;
  moveChecks: MoveCheckState;
  onToggleMove: (index: number, item?: ParsedMoveItem, uncheckedOutcome?: MoveOutcome["status"]) => void;
  onUpdateMoveAssignment?: ((index: number, patch: { sourceAccountId?: string | null; targetAccountId?: string | null }) => void) | null;
  onUpdateMoveOutcome?: ((index: number, status: "pending" | "accepted" | "completed" | "deferred" | "rejected", patch?: { reason?: string | null; observedResult?: string | null }) => void) | null;
  streak?: number;
  themeTick?: number;
  onBack?: (() => void) | null;
}

interface NavigationApi {
  navTo: (tab: string, viewState?: AuditRecord | Record<string, unknown> | null) => void;
}

interface MonoProps {
  children?: ReactNode;
  size?: number;
  color?: string;
  weight?: number;
  style?: React.CSSProperties;
}

interface MoveRowProps {
  item: ParsedMoveItem;
  index: number;
  checked: boolean;
  onToggle: () => void;
  detail?: ReactNode;
}

interface MdProps {
  text: string;
}

interface InlineTooltipProps {
  children?: ReactNode;
  term?: string;
}

interface ReportSectionProps {
  title: string;
  icon?: LucideIcon;
  content?: string | null;
  accentColor: string;
  badge?: ReactNode;
  isLast?: boolean;
  privacyMode?: boolean;
}

interface TimelineSectionProps {
  title: string;
  icon?: LucideIcon;
  rows: Array<{ date: string; label: string; amount: string }>;
  accentColor: string;
  badge?: ReactNode;
  isLast?: boolean;
  privacyMode?: boolean;
}

type AlertFindingLevel = "info" | "warn" | "critical";
type FindingSeverity = "info" | "warning" | "critical";

interface NormalizedAlertFinding {
  level: AlertFindingLevel;
  text: string;
}

const Mono = UIMono as unknown as (props: MonoProps) => ReactNode;
const MoveRow = UIMoveRow as unknown as React.ComponentType<MoveRowProps>;
const Md = UIMd as unknown as (props: MdProps) => ReactNode;
const InlineTooltip = UIInlineTooltip as unknown as (props: InlineTooltipProps) => ReactNode;

function getOverviewToneStyles(tone: "green" | "amber" | "red" | "blue" | "neutral") {
  switch (tone) {
    case "green":
      return {
        color: T.status.green,
        background: `${T.status.green}12`,
        border: `1px solid ${T.status.green}24`,
      };
    case "amber":
      return {
        color: T.status.amber,
        background: `${T.status.amber}12`,
        border: `1px solid ${T.status.amber}24`,
      };
    case "red":
      return {
        color: T.status.red,
        background: `${T.status.red}12`,
        border: `1px solid ${T.status.red}24`,
      };
    case "blue":
      return {
        color: T.status.blue,
        background: `${T.status.blue}12`,
        border: `1px solid ${T.status.blue}24`,
      };
    default:
      return {
        color: T.text.secondary,
        background: `${T.bg.card}90`,
        border: `1px solid ${T.border.subtle}`,
      };
  }
}

function formatCurrencyMatches(text: string) {
  return text.replace(/\$-?\d[\d,]*(?:\.\d+)?/g, (token) => {
    const hasCents = /\.\d+/.test(token);
    const numeric = Number(token.replace(/[$,]/g, ""));
    if (!Number.isFinite(numeric)) return token;
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: hasCents ? 2 : 0,
      maximumFractionDigits: hasCents ? 2 : 0,
    }).format(numeric);
  });
}

function formatDateMatches(text: string) {
  return text
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, (token) => fmtLongDate(token))
    .replace(/\b\d{2}-\d{2}-\d{4}\b/g, (token) => {
      const [month, day, year] = token.split("-");
      return fmtLongDate(`${year}-${month}-${day}`);
    });
}

function formatAuditDisplayText(text: string | null | undefined, privacyMode = false) {
  const formatted = formatDateMatches(formatCurrencyMatches(String(text || "")));
  return privacyMode ? maskCurrencyText(formatted) : formatted;
}

function maskMoveItemForPrivacy(item: ParsedMoveItem): ParsedMoveItem {
  const maskedItem: ParsedMoveItem = {
    ...item,
    text: maskCurrencyText(item.text),
  };
  if (item.title) maskedItem.title = maskCurrencyText(item.title);
  if (item.detail) maskedItem.detail = maskCurrencyText(item.detail);
  if (item.amount != null) {
    maskedItem.amount = maskCurrencyText(fmtMoney(item.amount)) as unknown as number;
  }
  return maskedItem;
}

type MoveOutcome = NonNullable<AuditRecord["moveOutcomes"]>[string];

function MoveDecisionMeta({
  item,
  index,
  checked,
  outcome,
  privacyMode,
  disabled,
  onToggle,
  onUpdate,
}: {
  item: ParsedMoveItem;
  index: number;
  checked: boolean;
  outcome?: MoveOutcome | undefined;
  privacyMode: boolean;
  disabled: boolean;
  onToggle: (uncheckedOutcome?: MoveOutcome["status"]) => void;
  onUpdate?: ResultsViewProps["onUpdateMoveOutcome"];
}) {
  const evidence = item.decisionEvidence;
  const status = checked ? "completed" : outcome?.status || "pending";
  const [reasonDraft, setReasonDraft] = useState(outcome?.reason || "");
  const [observedResultDraft, setObservedResultDraft] = useState(outcome?.observedResult || "");
  const needsReason = status === "deferred" || status === "rejected";
  const canRecordResult = status === "completed";
  if (!evidence && (!onUpdate || disabled)) return null;
  return (
    <div
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      style={{ margin: "-6px 12px 4px 42px", display: "grid", gap: 7 }}
    >
      {evidence ? (
        <details style={{ color: T.text.dim, fontSize: 10.5, lineHeight: 1.45 }}>
          <summary style={{ cursor: "pointer", fontWeight: 800 }}>
            Why this move · {evidence.confidence} confidence{evidence.confirmationRequired ? " · confirm first" : ""}
          </summary>
          <div style={{ marginTop: 5, display: "grid", gap: 3 }}>
            {evidence.expectedImpact ? <span><strong>Expected:</strong> {formatAuditDisplayText(evidence.expectedImpact, privacyMode)}</span> : null}
            {evidence.keyAssumption ? <span><strong>Assumes:</strong> {formatAuditDisplayText(evidence.keyAssumption, privacyMode)}</span> : null}
            {evidence.blocker ? <span><strong>Blocked by:</strong> {formatAuditDisplayText(evidence.blocker, privacyMode)}</span> : null}
            {evidence.alternative ? <span><strong>Alternative:</strong> {formatAuditDisplayText(evidence.alternative, privacyMode)}</span> : null}
            {evidence.evidenceRefs.length > 0 ? <span><strong>Evidence:</strong> {evidence.evidenceRefs.join(", ")}</span> : null}
            {evidence.expiresAt ? <span><strong>Valid until:</strong> {formatAuditDisplayText(evidence.expiresAt, privacyMode)}</span> : null}
          </div>
        </details>
      ) : null}
      {onUpdate && !disabled ? (
        <label style={{ display: "flex", alignItems: "center", gap: 7, color: T.text.dim, fontSize: 10.5, fontWeight: 750 }}>
          Outcome
          <select
            aria-label={`Outcome for move ${index + 1}`}
            value={status}
            onChange={(event) => {
              const nextStatus = event.target.value as MoveOutcome["status"];
              if (nextStatus === "completed" && !checked) {
                onToggle();
                return;
              }
              if (nextStatus !== "completed" && checked) {
                onToggle(nextStatus);
                return;
              }
              onUpdate(index, nextStatus);
            }}
            style={{
              padding: "5px 8px",
              borderRadius: 8,
              border: `1px solid ${T.border.subtle}`,
              background: T.bg.card,
              color: T.text.secondary,
              fontSize: 10.5,
              fontWeight: 750,
            }}
          >
            <option value="pending">Pending</option>
            <option value="accepted">Accepted</option>
            <option value="completed">Completed</option>
            <option value="deferred">Deferred</option>
            <option value="rejected">Rejected</option>
          </select>
          {outcome?.reason ? <span>{formatAuditDisplayText(outcome.reason, privacyMode)}</span> : null}
        </label>
      ) : null}
      {onUpdate && !disabled && (needsReason || canRecordResult) ? (
        <div style={{ display: "grid", gap: 6, gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "end" }}>
          <label style={{ display: "grid", gap: 3, color: T.text.dim, fontSize: 10.5, fontWeight: 750 }}>
            {needsReason ? (status === "deferred" ? "Why deferred" : "Why rejected") : "Observed result"}
            <input
              aria-label={needsReason ? `Reason for move ${index + 1}` : `Observed result for move ${index + 1}`}
              value={needsReason ? reasonDraft : observedResultDraft}
              maxLength={400}
              onChange={(event) => {
                if (needsReason) setReasonDraft(event.target.value);
                else setObservedResultDraft(event.target.value);
              }}
              placeholder={needsReason ? "Add the decision reason" : "What actually happened?"}
              style={{
                width: "100%",
                minWidth: 0,
                padding: "7px 8px",
                borderRadius: 8,
                border: `1px solid ${T.border.subtle}`,
                background: T.bg.card,
                color: T.text.secondary,
                fontSize: 10.5,
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => onUpdate(index, status, {
              ...(needsReason ? { reason: reasonDraft.trim() || null } : {}),
              ...(canRecordResult ? { observedResult: observedResultDraft.trim() || null } : {}),
            })}
            style={{
              padding: "7px 9px",
              borderRadius: 8,
              border: `1px solid ${T.border.subtle}`,
              background: T.bg.elevated,
              color: T.text.secondary,
              fontSize: 10.5,
              fontWeight: 800,
              cursor: "pointer",
            }}
          >
            Save
          </button>
        </div>
      ) : null}
    </div>
  );
}

function cleanReportText(text: string | null | undefined, privacyMode = false) {
  const clean = String(text || "")
    .replace(/[#*_`>-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return formatAuditDisplayText(clean, privacyMode);
}

function parseAlertLines(text: string | null | undefined, privacyMode = false) {
  return String(text || "")
    .replace(/\r/g, "")
    .split(/\n+|(?=\b(?:Alert|Critical|Info):)/i)
    .map((line) => line.replace(/^\s*[-*•]?\s*/u, "").replace(/^(?:Alert|Critical|Info):\s*/i, "").trim())
    .filter(Boolean)
    .map((line) => formatAuditDisplayText(line, privacyMode));
}

function normalizeAlertLevel(level: unknown): AlertFindingLevel {
  const normalized = String(level || "").trim().toLowerCase();
  if (normalized === "critical") return "critical";
  if (normalized === "warn" || normalized === "warning") return "warn";
  return "info";
}

function normalizeStructuredAlertFindings(alertsCard: unknown, privacyMode = false): NormalizedAlertFinding[] {
  if (!Array.isArray(alertsCard)) return [];
  return alertsCard
    .map((entry) => {
      if (!entry || typeof entry !== "object") return null;
      const alert = entry as { level?: unknown; title?: unknown; detail?: unknown };
      const title = String(alert.title || "").trim();
      const detail = String(alert.detail || "").trim();
      const text = title && detail && title !== detail ? `${title}. ${detail}` : title || detail;
      if (!text) return null;
      return {
        level: normalizeAlertLevel(alert.level),
        text: formatAuditDisplayText(text, privacyMode),
      };
    })
    .filter((entry): entry is NormalizedAlertFinding => Boolean(entry));
}

function getWorstAlertLevel(findings: NormalizedAlertFinding[]): AlertFindingLevel | null {
  if (findings.some((finding) => finding.level === "critical")) return "critical";
  if (findings.some((finding) => finding.level === "warn")) return "warn";
  if (findings.length > 0) return "info";
  return null;
}

function getAlertFindingPresentation(level: AlertFindingLevel | null): { severity: FindingSeverity; title: string } {
  switch (level) {
    case "critical":
      return { severity: "critical", title: "Critical alerts need review" };
    case "warn":
      return { severity: "warning", title: "Watch items need review" };
    case "info":
      return { severity: "info", title: "Healthy signals to keep" };
    default:
      return { severity: "info", title: "No urgent audit findings." };
  }
}

function formatValueProofCents(cents: number, privacyMode: boolean) {
  const value = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Math.round(cents) % 100 === 0 ? 0 : 2,
    maximumFractionDigits: Math.round(cents) % 100 === 0 ? 0 : 2,
  }).format(Math.max(0, Math.round(cents)) / 100);
  return privacyMode ? maskCurrencyText(value) : value;
}

function formatAuditDateLabel(value: string) {
  return fmtLongDate(value);
}

function parseScoreValue(score: string) {
  const value = Number(String(score || "").match(/-?\d+(?:\.\d+)?/)?.[0]);
  return Number.isFinite(value) ? value : null;
}

function buildMetricSparkline(label: string, history: AuditRecord[]) {
  const normalized = label.toLowerCase();
  const realAudits = history.filter((item) => !item.isTest && item.parsed).slice(0, 6).reverse();
  if (realAudits.length < 2) return undefined;
  if (normalized.includes("score")) {
    const values = realAudits
      .map((item) => Number(item.parsed?.healthScore?.score))
      .filter((value) => Number.isFinite(value));
    return values.length >= 2 ? values : undefined;
  }
  if (normalized.includes("worth")) {
    const values = realAudits
      .map((item) => Number(item.parsed?.netWorth))
      .filter((value) => Number.isFinite(value));
    return values.length >= 2 ? values : undefined;
  }
  return undefined;
}

const ReportSection = ({ title, icon: Icon, content, accentColor, badge, isLast = false, privacyMode = false }: ReportSectionProps) => {
  if (!content || !content.trim()) return null;
  return (
    <section
      aria-label={title}
      data-results-report-section="true"
      style={{ padding: "20px 0", borderBottom: isLast ? "none" : `1px solid ${T.border.subtle}` }}
    >
      <PlainSectionHeading title={title} color={accentColor} meta={badge} icon={Icon} />
      <Md text={formatAuditDisplayText(content, privacyMode)} />
    </section>
  );
};

const TimelineSection = ({ title, icon: Icon, rows, accentColor, badge, isLast = false, privacyMode = false }: TimelineSectionProps) => {
  if (!rows.length) return null;
  return (
    <section
      aria-label={title}
      style={{ padding: "18px 0", borderBottom: isLast ? "none" : `1px solid ${T.border.subtle}` }}
    >
      <PlainSectionHeading title={title} color={accentColor} meta={badge || `${rows.length} item${rows.length === 1 ? "" : "s"}`} icon={Icon} />
      <div style={{ display: "grid", gap: 0 }}>
        {rows.map((row) => (
          <div
            key={`${title}-${row.date}-${row.label}-${row.amount}`}
            style={{
              padding: "12px 0",
              borderBottom: `1px solid ${T.border.subtle}`,
              display: "grid",
              gridTemplateColumns: "minmax(0, 1fr) auto",
              gap: 12,
              alignItems: "center",
            }}
          >
            <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  width: "fit-content",
                  color: accentColor,
                  fontSize: 10,
                  fontWeight: 900,
                  fontFamily: T.font.sans,
                  letterSpacing: 0,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {formatAuditDateLabel(row.date)}
              </div>
              <div style={{ fontSize: 14, fontWeight: 700, color: T.text.primary, lineHeight: 1.45, minWidth: 0 }}>
                {formatAuditDisplayText(row.label, privacyMode)}
              </div>
            </div>
            {row.amount ? (
              <div
                style={{
                  color: T.text.primary,
                  fontSize: 11,
                  fontWeight: 900,
                  fontFamily: T.font.mono,
                  whiteSpace: "nowrap",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {formatAuditDisplayText(row.amount, privacyMode)}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
};

const PlainSectionHeading = ({
  title,
  color,
  meta,
  icon: Icon,
}: {
  title: ReactNode;
  color: string;
  meta?: ReactNode | undefined;
  icon?: LucideIcon | undefined;
}) => (
  <div data-results-section-heading="true" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
      {Icon ? <Icon size={14} color={color} strokeWidth={2.4} style={{ flexShrink: 0, transform: "translateY(1px)" }} /> : null}
      <h2 style={{ margin: 0, color: T.text.primary, fontSize: "clamp(16px, 4.4vw, 19px)", lineHeight: 1.15, fontWeight: 850, letterSpacing: 0 }}>
        {title}
      </h2>
    </div>
    {meta ? (
      <div style={{ color, fontFamily: T.font.mono, fontSize: 10.5, fontWeight: 850, whiteSpace: "nowrap", border: `1px solid ${color}26`, borderRadius: 999, padding: "2px 8px", background: `${color}0F` }}>
        {meta}
      </div>
    ) : null}
  </div>
);

function getMetricToneColor(tone: "green" | "amber" | "red" | "blue" | "neutral") {
  switch (tone) {
    case "green":
      return T.status.green;
    case "amber":
      return T.status.amber;
    case "red":
      return T.status.red;
    case "blue":
      return T.status.blue;
    default:
      return T.text.primary;
  }
}

function ScoreRing({
  score,
  color,
  size = 104,
}: {
  score: number | null;
  color: string;
  size?: number;
}) {
  const normalized = Math.max(0, Math.min(100, score ?? 0));
  const stroke = 8;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (normalized / 100) * circumference;

  return (
    <div
      aria-label={`Score ${score ?? "not available"} out of 100`}
      style={{
        width: size,
        height: size,
        position: "relative",
        flexShrink: 0,
      }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={T.border.subtle}
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div
        style={{
          position: "absolute",
          inset: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          color,
          fontFamily: T.font.display,
          fontWeight: 950,
          letterSpacing: 0,
          lineHeight: 1,
        }}
      >
        <span style={{ fontSize: 30 }}>{score ?? "—"}</span>
        <span style={{ marginTop: 3, color: T.text.secondary, fontFamily: T.font.mono, fontSize: 10, fontWeight: 850 }}>
          /100
        </span>
      </div>
    </div>
  );
}

function AlertFindingsContent({
  lines,
  expanded,
  onToggle,
}: {
  lines: string[];
  expanded: boolean;
  onToggle: () => void;
}) {
  const visibleLines = expanded ? lines : lines.slice(0, 3);
  return (
    <div style={{ display: "grid", gap: T.spacing.sm }}>
      <ul
        style={{
          display: "grid",
          gap: T.spacing.xs,
          margin: 0,
          paddingLeft: 18,
          listStylePosition: "outside",
        }}
      >
      {visibleLines.map((line, index) => (
        <li
          key={`${index}-${line}`}
          style={{
            paddingLeft: 2,
            lineHeight: 1.5,
          }}
        >
          {line}
        </li>
      ))}
      </ul>
      {lines.length > 3 ? (
        <button
          type="button"
          onClick={onToggle}
          style={{
            width: "fit-content",
            padding: "5px 9px",
            borderRadius: 999,
            border: `1px solid ${T.border.subtle}`,
            background: T.bg.card,
            color: T.text.secondary,
            fontSize: 10.5,
            fontWeight: 800,
            fontFamily: T.font.sans,
            cursor: "pointer",
          }}
        >
          {expanded ? "Show less" : `+${lines.length - 3} more`}
        </button>
      ) : null}
    </div>
  );
}

export default memo(function ResultsView({
  audit,
  moveChecks,
  onToggleMove,
  onUpdateMoveAssignment = null,
  onUpdateMoveOutcome = null,
  streak = 0,
  themeTick: _themeTick = 0,
  onBack = null,
}: ResultsViewProps) {
  void streak;
  void _themeTick;
  const { history, current } = useAudit();
  const { cards, bankAccounts } = usePortfolio();
  const { financialConfig } = useSettings();
  const { navTo } = useNavigation() as NavigationApi;
  const privacyMode = usePrivacyMode();
  const valueProof = useValueProof();
  const moveSavingsCents = valueProof.display.components.find((component) => component.component === "move_savings")?.foundCents || 0;

  const [showExportSheet, setShowExportSheet] = useState<boolean>(false);
  const [expandedFindings, setExpandedFindings] = useState<Record<string, boolean>>({});
  const [showMathDetails, setShowMathDetails] = useState<boolean>(false);
  const isSmallPhone = typeof window !== "undefined" ? window.innerWidth <= 390 : false;
  const isNarrowResultsLayout = typeof window !== "undefined" ? window.innerWidth <= 520 : false;
  if (!audit)
    return (
      <div
        role="status"
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          minHeight: "56vh",
          padding: 24,
          textAlign: "center",
        }}
      >
        <div
          style={{
            width: "100%",
            maxWidth: 520,
            padding: isSmallPhone ? 12 : 18,
          }}
        >
          <EmptyState
            variant="firstUse"
            icon={FileText}
            title="Run your first audit"
            description="Your weekly briefing will show the score, findings, key metrics, and next moves once the audit is complete."
            primaryAction={{ label: "Run your first audit", onClick: () => navTo("audit") }}
            teachingHint="Tip: Catalyst turns your latest balances, bills, and goals into a readable financial briefing."
          />
        </div>
      </div>
    );
  const parsed = audit.parsed;
  const goalDefinitions = getIntentDefinitions(financialConfig?.onboardingProfile).filter((definition) => definition.id !== "explore");
  const primaryGoalDefinition = goalDefinitions[0] || null;
  const showGoalFocus = Boolean(primaryGoalDefinition) && !audit.isTest && !audit.isDemoHistory && !audit.demoScenarioId && !isDemoFinancialConfig(financialConfig);
  const handleAdjustGoalFocus = () => {
    navTo("settings", { settingsMenu: "finance", settingsHighlight: "finance-goals", settingsGoalSource: "results_goal_chip" });
  };
  const sections = parsed.sections;
  const headerCard =
    parsed.structured?.headerCard && typeof parsed.structured.headerCard === "object"
      ? parsed.structured.headerCard
      : null;
  const nextActionCard =
    parsed.structured?.nextAction && typeof parsed.structured.nextAction === "object"
      ? parsed.structured.nextAction
      : null;
  const baseNextActionNarrative = useMemo(() => {
    return [nextActionCard?.title, nextActionCard?.detail].filter((value): value is string => Boolean(value && value.trim())).join("\n");
  }, [nextActionCard?.detail, nextActionCard?.title]);
  const tacticalPlaybook = useMemo(
    () =>
      buildTacticalPlaybookData({
        moveItems: parsed.moveItems || [],
        structuredWeeklyMoves: parsed.structured?.weeklyMoves || [],
        weeklyMoves: parsed.weeklyMoves || [],
        sectionMoves: sections?.moves,
      }),
    [parsed.moveItems, parsed.structured?.weeklyMoves, parsed.weeklyMoves, sections?.moves]
  );
  const displayMoveItems = tacticalPlaybook.items;
  const checkedMoveCount = useMemo(
    () => countCheckedMoveItems(moveChecks, displayMoveItems),
    [moveChecks, displayMoveItems]
  );
  const nextActionNarrative = useMemo(() => {
    if (baseNextActionNarrative) return baseNextActionNarrative;
    const firstMove = displayMoveItems[0];
    if (!firstMove) return "";
    return [firstMove.title || firstMove.text, firstMove.detail]
      .filter((value): value is string => Boolean(value && value.trim()))
      .join("\n");
  }, [baseNextActionNarrative, displayMoveItems]);
  const tacticalPlaybookFallback = useMemo(
    () => describeTacticalPlaybookFallback(tacticalPlaybook.fallbackSource),
    [tacticalPlaybook.fallbackSource]
  );
  const nextActionAllocationRows = useMemo(() => buildActionPreviewRows(displayMoveItems), [displayMoveItems]);
  const nextActionLead = useMemo(
    () => cleanAllocationLead(nextActionCard?.detail || nextActionNarrative),
    [nextActionCard?.detail, nextActionNarrative]
  );
  const nextActionTitle = useMemo(() => {
    const candidate = String(nextActionCard?.title || "").trim();
    if (!candidate) return "";
    if (/^next action$/i.test(candidate) || /^immediate next action$/i.test(candidate)) return "";
    return candidate;
  }, [nextActionCard?.title]);
  const nextActionAmount = String(nextActionCard?.amount || "").trim();
  const allocationLedger = useMemo(
    () => buildAllocationLedger(parsed?.consistency),
    [parsed?.consistency]
  );
  const {
    investmentsSummary,
    showInvestmentNetWorthAnchor,
    investmentsApplicable,
    investmentsDataPresent,
    investmentsGuidanceApplicable,
  } = useMemo(
    () => buildResultsInvestmentsSummary(audit, parsed?.investments),
    [audit, parsed?.investments]
  );
  const degradedInfo = parsed.degraded;
  const isDegraded = degradedInfo?.isDegraded;
  const isLiveCurrentAudit = Boolean(current?.ts && current.ts === audit.ts && !audit.isTest);
  const isMoveAutodetectEligible = Boolean(
    isLiveCurrentAudit &&
      !audit.isDemoHistory &&
      !audit.demoScenarioId &&
      !isDemoFinancialConfig(financialConfig)
  );
  const movePlan = useMemo(
    () => (isLiveCurrentAudit ? buildAuditMovePlan({ audit: current, cards, bankAccounts, financialConfig }) : { activeCount: 0, highlights: [], reconciledCount: 0 }),
    [isLiveCurrentAudit, current, cards, bankAccounts, financialConfig]
  );
  const liveMoveAssignments = (isLiveCurrentAudit ? current?.moveAssignments : audit.moveAssignments) || {};
  const moveAssignmentUi = useMemo(
    () =>
      displayMoveItems.map((item, index) =>
        getMoveAssignmentOptions({
          move: item,
          cards,
          bankAccounts,
          financialConfig,
          manualOnly: true,
          assignment: liveMoveAssignments[String(index)] || null,
        })
      ),
    [displayMoveItems, cards, bankAccounts, financialConfig, liveMoveAssignments]
  );
  const moveCompletionSuggestions = useMoveCompletionSuggestions({
    enabled: isMoveAutodetectEligible,
    auditId: isMoveAutodetectEligible ? String(current?.ts || "") : "",
    auditCreatedAt: isMoveAutodetectEligible ? current?.ts || current?.date || null : null,
    moveItems: displayMoveItems,
    moveChecks,
    appliedMoveEffects: current?.appliedMoveEffects || {},
    cards,
    bankAccounts,
    financialConfig,
  });
  const auditHandlingNotes = useMemo(
    () =>
      buildAuditHandlingNotes({
        isDegraded: Boolean(isDegraded),
        sections,
        degradedReason: degradedInfo?.reason,
        auditFlags: parsed.auditFlags,
        consistency: parsed.consistency,
      }),
    [degradedInfo?.reason, isDegraded, parsed.auditFlags, parsed.consistency, sections]
  );
  const resultsOverview = useMemo(
    () =>
      buildResultsOverview({
        status: parsed.status,
        healthScore: parsed.healthScore,
        headerCard,
        dashboardCard: parsed.dashboardCard || [],
        moveCount: displayMoveItems.length,
        isDegraded: Boolean(isDegraded),
        safetyState: degradedInfo?.safetyState || null,
        handlingBadgeLabel: auditHandlingNotes.badgeLabel,
      }),
    [auditHandlingNotes.badgeLabel, degradedInfo?.safetyState, displayMoveItems.length, headerCard, isDegraded, parsed.dashboardCard, parsed.healthScore, parsed.status]
  );
  const scoreToneStyles = getOverviewToneStyles(resultsOverview.scoreTone);
  const freedomJourneyMetrics = useMemo(() => buildFreedomJourneyMetrics(history), [history]);
  const radarRows = useMemo(() => buildTimelineRows(sections.radar), [sections.radar]);
  const longRangeRows = useMemo(() => buildTimelineRows(sections.longRange), [sections.longRange]);
  const forwardRadarRows = useMemo(() => buildTimelineRows(sections.forwardRadar), [sections.forwardRadar]);
  const sectionApplicability = useMemo(
    () =>
      buildResultsSectionApplicability({
        sections,
        radarRows,
        longRangeRows,
        forwardRadarRows,
        investmentsApplicable,
      }),
    [forwardRadarRows, investmentsApplicable, longRangeRows, radarRows, sections]
  );
  const scoreValue = parseScoreValue(resultsOverview.score);
  const structuredAlertFindings = useMemo(() => normalizeStructuredAlertFindings(parsed.structured?.alertsCard, privacyMode), [parsed.structured?.alertsCard, privacyMode]);
  const fallbackAlertLines = useMemo(() => parseAlertLines(sections.alerts, privacyMode), [privacyMode, sections.alerts]);
  const hasFallbackAlerts = structuredAlertFindings.length === 0 && Boolean(sections.alerts && !/^\s*(no\s*alerts|omit|none|\[\])\s*$/i.test(sections.alerts) && sections.alerts.length > 5);
  const alertFindings = useMemo(
    () => structuredAlertFindings.length > 0
      ? structuredAlertFindings
      : hasFallbackAlerts
        ? fallbackAlertLines.map((line) => ({ level: "warn" as const, text: line }))
        : [],
    [fallbackAlertLines, hasFallbackAlerts, structuredAlertFindings]
  );
  const worstAlertLevel = useMemo(() => getWorstAlertLevel(alertFindings), [alertFindings]);
  const alertFindingPresentation = useMemo(() => getAlertFindingPresentation(worstAlertLevel), [worstAlertLevel]);
  const findings = useMemo(() => {
    const cards: Array<{ key: string; severity: FindingSeverity; title: string; description?: ReactNode; actionLabel?: string; onAction?: () => void }> = [];
    if (isDegraded) {
      cards.push({
        key: "degraded",
        severity: "warning",
        title: "Model narrative did not return.",
        description: formatAuditDisplayText(degradedInfo?.reason || "This briefing uses native cash math.", privacyMode),
      });
    }
    if (alertFindings.length > 0) {
      const expanded = Boolean(expandedFindings.alerts);
      cards.push({
        key: "alerts",
        severity: alertFindingPresentation.severity,
        title: alertFindingPresentation.title,
        description: (
          <AlertFindingsContent
            lines={alertFindings.map((finding) => finding.text)}
            expanded={expanded}
            onToggle={() => setExpandedFindings((currentValue) => ({ ...currentValue, alerts: !currentValue.alerts }))}
          />
        ),
      });
    }
    if (auditHandlingNotes.content) {
      cards.push({
        key: "handling",
        severity: isDegraded ? "warning" : "info",
        title: isDegraded ? "Native cash math notes." : "Audit math corrected against native math.",
        description: cleanReportText(auditHandlingNotes.content, privacyMode),
      });
    }
    if (cards.length === 0) {
      cards.push({
        key: "clear",
        severity: alertFindingPresentation.severity,
        title: alertFindingPresentation.title,
        description: "No critical warning surfaced in this audit.",
      });
    }
    return cards;
  }, [alertFindingPresentation.severity, alertFindingPresentation.title, alertFindings, auditHandlingNotes.content, degradedInfo?.reason, expandedFindings.alerts, isDegraded, privacyMode]);
  const keyMetricCards = useMemo(
    () =>
      resultsOverview.metrics.map((metric) => ({
        ...metric,
        sparkline: buildMetricSparkline(metric.label, history),
      })),
    [history, resultsOverview.metrics]
  );
  const heroMetricCards = keyMetricCards.slice(0, isSmallPhone ? 2 : 3);
  const priorityFinding = findings.find((finding) => finding.severity === "critical") || findings.find((finding) => finding.severity === "warning") || findings[0] || null;

  const handleExitResults = (): void => {
    if (onBack) return onBack();
    navTo("dashboard");
  };

  return (
    <main
      className="safe-scroll-body safe-bottom page-body"
      aria-label="Audit results"
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        width: "100%",
        paddingTop: 0,
        ["--page-bottom-clearance" as string]: "calc(env(safe-area-inset-bottom, 0px) + 28px)",
      }}
    >
      <header
        style={{
          position: "sticky",
          top: 0,
          zIndex: 18,
          width: "100%",
          maxWidth: 1120,
          paddingTop: "calc(env(safe-area-inset-top, 0px) + 6px)",
          paddingLeft: 16,
          paddingRight: 16,
          paddingBottom: 10,
          // This sticky header moves inside InteractiveStackPane during edge-swipe.
          // Keep it opaque: WebKit can smear backdrop filters under transformed,
          // paint-contained ancestors, while navGlass is visually unchanged at rest.
          background: T.bg.navGlass,
          borderBottom: `1px solid ${T.border.subtle}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexShrink: 0,
        }}
      >
        <div style={{ width: 44, minWidth: 44, display: "flex", justifyContent: "flex-start" }}>
          <button type="button"
            onClick={handleExitResults}
            aria-label="Back"
            className="hover-btn"
            style={{
              width: 44,
              height: 44,
              borderRadius: 999,
              border: "none",
              background: "transparent",
              color: T.accent.primary,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transition: "color 0.18s ease, opacity 0.18s ease, background-color 0.18s ease, transform 0.18s ease",
            }}
          >
            <ArrowLeft size={16} strokeWidth={2.2} />
          </button>
        </div>
        <div
          style={{
            flex: 1,
            minWidth: 0,
            textAlign: "center",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 2,
            padding: "0 12px",
          }}
        >
          <div
            style={{
              fontSize: 9,
              fontWeight: 800,
              color: T.text.dim,
              letterSpacing: "0.12em",
              textTransform: "uppercase",
              fontFamily: T.font.mono,
              lineHeight: 1.1,
            }}
          >
            AUDIT RESULTS
          </div>
          <h1
            style={{
              fontSize: 17,
              fontWeight: 850,
              color: T.text.primary,
              letterSpacing: 0,
              fontFamily: T.font.display,
              lineHeight: 1.1,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              maxWidth: "100%",
              margin: 0,
            }}
          >
            Weekly Briefing
          </h1>
        </div>
        <button type="button"
          onClick={() => setShowExportSheet(true)}
          title="Export Audit"
          aria-label="Export Audit"
          className="hover-btn"
          style={{
            width: 40,
            minWidth: 40,
            height: 40,
            minHeight: 40,
            borderRadius: 999,
            border: "none",
            background: "transparent",
            color: T.accent.primary,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            boxShadow: "none",
          }}
        >
          <Share2 size={17} strokeWidth={2.4} />
        </button>
      </header>

      <div style={{ width: "100%", maxWidth: 1120, display: "flex", flexDirection: "column", gap: 14, paddingTop: 12, paddingLeft: 16, paddingRight: 16 }}>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          flexWrap: "wrap",
          paddingBottom: 2,
        }}
      >
        <Mono size={11} color={T.text.dim}>
          {fmtLongDate(audit.date)}
        </Mono>
        {showGoalFocus && primaryGoalDefinition ? (
          <button
            type="button"
            onClick={handleAdjustGoalFocus}
            aria-label={`Adjust focus. Focused on ${primaryGoalDefinition.label}`}
            style={{
              padding: "3px 8px",
              borderRadius: 6,
              border: "none",
              background: T.accent.primaryDim,
              color: T.accent.primary,
              fontSize: 9,
              fontWeight: 800,
              letterSpacing: "0.04em",
              fontFamily: T.font.mono,
              cursor: "pointer",
            }}
          >
            Focused on: {primaryGoalDefinition.label}{goalDefinitions.length > 1 ? ` +${goalDefinitions.length - 1} more` : ""}
          </button>
        ) : null}
        {audit.isTest && <Mono size={11} color={T.status.amber}>test · not saved</Mono>}
        {!isDegraded && auditHandlingNotes.badgeLabel && <Mono size={11} color={T.accent.primary}>{auditHandlingNotes.badgeLabel}</Mono>}
      </div>

      {showExportSheet && audit && (
        <AuditExportSheet audit={audit} onClose={() => setShowExportSheet(false)} />
      )}

      <section
        aria-label="Audit summary"
        style={{
          ...sectionOpenStyle(scoreToneStyles.color),
          padding: isSmallPhone ? "12px 0 18px" : "16px 0 22px",
          borderBottom: `1px solid ${T.border.subtle}`,
        }}
      >
        <PlainSectionHeading
          title="Audit Summary"
          color={scoreToneStyles.color}
          icon={FileText}
          meta={`Grade ${resultsOverview.grade}`}
        />
        <div style={{ display: "grid", gridTemplateColumns: isNarrowResultsLayout ? "1fr" : "minmax(260px, 0.78fr) minmax(0, 1fr)", gap: isSmallPhone ? 14 : 28, alignItems: "center" }}>
          <div style={{ display: "grid", gridTemplateColumns: isSmallPhone ? "1fr" : "auto minmax(112px, 1fr)", alignItems: "center", justifyItems: isSmallPhone ? "center" : "stretch", justifySelf: isNarrowResultsLayout ? "center" : "stretch", columnGap: isNarrowResultsLayout ? 18 : 26, rowGap: 10, minWidth: 0, maxWidth: isSmallPhone ? 240 : "none", textAlign: isSmallPhone ? "center" : "left" }}>
            <ScoreRing score={scoreValue} color={scoreToneStyles.color} size={isSmallPhone ? 96 : 108} />
            <div style={{ minWidth: 0, justifySelf: isSmallPhone ? "center" : "stretch" }}>
              <div style={{ color: scoreToneStyles.color, fontFamily: T.font.mono, fontSize: 10.5, fontWeight: 900, letterSpacing: "0.04em", textTransform: "uppercase" }}>
                Freedom Score
              </div>
              <div style={{ marginTop: 4, color: T.text.primary, fontSize: "clamp(22px, 6vw, 30px)", fontFamily: T.font.display, fontWeight: 900, lineHeight: 1.05, letterSpacing: 0 }}>
                {resultsOverview.grade}
              </div>
              <div style={{ marginTop: 6, color: T.text.secondary, fontSize: 12, lineHeight: 1.45 }}>
                {resultsOverview.statusLabel}
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 10px", justifyContent: isSmallPhone ? "center" : "flex-start", marginTop: 10, color: T.text.dim, fontFamily: T.font.mono, fontSize: 10, fontWeight: 800 }}>
                <span>{resultsOverview.modeLabel}</span>
                {resultsOverview.confidenceLabel ? <span>{resultsOverview.confidenceLabel}</span> : null}
              </div>
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: isNarrowResultsLayout ? "repeat(2, minmax(0, 1fr))" : "repeat(auto-fit, minmax(136px, 1fr))", gap: isNarrowResultsLayout ? 10 : 16, minWidth: 0 }}>
            {heroMetricCards.map((metric, index) => {
              const shouldCenterOddLast = isNarrowResultsLayout && heroMetricCards.length % 2 === 1 && index === heroMetricCards.length - 1;
              return (
              <div
                key={`hero-${metric.label}`}
                style={{
                  minWidth: 0,
                  padding: isSmallPhone ? "10px 0" : "10px 0 12px",
                  borderTop: `1px solid ${getMetricToneColor(metric.tone)}32`,
                  gridColumn: shouldCenterOddLast ? "1 / -1" : undefined,
                  textAlign: "center",
                }}
              >
                <div style={{ color: T.text.dim, fontFamily: T.font.mono, fontSize: 10, fontWeight: 850, letterSpacing: "0.05em", textTransform: "uppercase", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {metric.label}
                </div>
                <div style={{ marginTop: 6, color: getMetricToneColor(metric.tone), fontFamily: T.font.mono, fontSize: "clamp(14px, 3.8vw, 18px)", fontWeight: 900, lineHeight: 1.15, overflowWrap: "anywhere" }}>
                  {formatAuditDisplayText(metric.value, privacyMode)}
                </div>
              </div>
              );
            })}
            <p style={{ gridColumn: "1 / -1", margin: heroMetricCards.length ? "6px 0 0" : 0, color: T.text.primary, fontSize: 13, fontWeight: 750, lineHeight: 1.55, textAlign: isNarrowResultsLayout ? "center" : "left" }}>
              {resultsOverview.summary}
            </p>
            {resultsOverview.narrative ? (
              <p style={{ gridColumn: "1 / -1", margin: "6px 0 0", color: T.text.secondary, fontSize: 13, lineHeight: 1.6, textAlign: isNarrowResultsLayout ? "center" : "left" }}>
                {resultsOverview.narrative}
              </p>
            ) : null}
          </div>
        </div>
      </section>

      <section aria-label="Findings" style={{ ...sectionOpenStyle(SECTION_TONES.watch), padding: "18px 0", borderBottom: `1px solid ${T.border.subtle}` }}>
        <PlainSectionHeading title="Findings" color={T.status.amber} icon={AlertTriangle} meta={`${findings.length} signal${findings.length === 1 ? "" : "s"}`} />
        {priorityFinding ? (
          <div style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "0 0 8px", minWidth: 0 }}>
            <span style={{ color: T.status.amber, fontFamily: T.font.mono, fontSize: 10, fontWeight: 900, textTransform: "uppercase", letterSpacing: "0.05em", whiteSpace: "nowrap" }}>
              Top signal
            </span>
            <span style={{ color: T.text.primary, fontSize: 13, fontWeight: 800, lineHeight: 1.35, overflowWrap: "anywhere" }}>
              {priorityFinding.title}
            </span>
          </div>
        ) : null}
        <div style={{ display: "grid", gap: 10, marginTop: priorityFinding ? 4 : 0 }}>
          {findings.map((finding) => (
            <div
              key={finding.key}
              style={{
                display: "grid",
                gridTemplateColumns: isSmallPhone ? "1fr" : "minmax(0, 0.36fr) minmax(0, 0.64fr)",
                gap: isSmallPhone ? 4 : 16,
                padding: "10px 0",
              }}
            >
              <div style={{ color: finding.severity === "critical" ? T.status.red : finding.severity === "warning" ? T.status.amber : T.status.blue, fontSize: 11, fontWeight: 850, fontFamily: T.font.mono }}>
                {finding.title}
              </div>
              <div style={{ color: T.text.secondary, fontSize: 12.5, lineHeight: 1.55 }}>{finding.description}</div>
              {finding.actionLabel && finding.onAction ? (
                <button type="button" onClick={finding.onAction} style={{ justifySelf: "start", border: "none", borderBottom: `1px solid ${T.border.subtle}`, background: "transparent", color: T.accent.primary, fontSize: 11, fontWeight: 800, padding: "3px 0", cursor: "pointer" }}>
                  {finding.actionLabel}
                </button>
              ) : null}
            </div>
          ))}
        </div>
      </section>

      <section aria-label="Key Metrics" style={{ ...sectionOpenStyle(SECTION_TONES.primary), padding: "18px 0", borderBottom: `1px solid ${T.border.subtle}` }}>
        <PlainSectionHeading title="Key Metrics" color={T.accent.primary} icon={TrendingUp} meta={`${keyMetricCards.length + (isDegraded ? 3 : 0)} metrics`} />
        <div style={{ display: "grid", gridTemplateColumns: isSmallPhone ? "1fr" : "repeat(2, minmax(0, 1fr))", gap: 10 }}>
          {keyMetricCards.map((metric) => (
            <div key={metric.label} style={{ display: "grid", gap: 5, padding: "10px 0", borderTop: `1px solid ${getMetricToneColor(metric.tone)}32`, textAlign: isSmallPhone ? "center" : "left" }}>
              <span style={{ color: T.text.secondary, fontSize: 12 }}>{metric.label}</span>
              <span style={{ color: metric.tone === "red" ? T.status.red : metric.tone === "green" ? T.status.green : T.text.primary, fontFamily: T.font.mono, fontSize: 14, fontWeight: 850 }}>{formatAuditDisplayText(metric.value, privacyMode)}</span>
            </div>
          ))}
          {isDegraded ? (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 14, padding: "10px 0", borderBottom: `1px solid ${T.border.subtle}` }}><span style={{ color: T.text.secondary, fontSize: 12 }}>NATIVE SCORE</span><span style={{ color: T.text.primary, fontFamily: T.font.mono, fontSize: 14, fontWeight: 850 }}>{parsed.healthScore?.score ?? "—"}</span></div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 14, padding: "10px 0", borderBottom: `1px solid ${T.border.subtle}` }}><span style={{ color: T.text.secondary, fontSize: 12 }}>SAFETY STATE</span><span style={{ color: T.text.primary, fontFamily: T.font.mono, fontSize: 14, fontWeight: 850 }}>{degradedInfo?.safetyState.level ?? "—"}</span></div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 14, padding: "10px 0", borderBottom: `1px solid ${T.border.subtle}` }}><span style={{ color: T.text.secondary, fontSize: 12 }}>TOP RISK FLAGS</span><span style={{ color: T.text.primary, fontFamily: T.font.mono, fontSize: 12, fontWeight: 850, textAlign: "right" }}>{degradedInfo?.riskFlags.length ? degradedInfo.riskFlags.slice(0, 2).join(", ") : "None"}</span></div>
            </>
          ) : null}
        </div>
      </section>

      {displayMoveItems.length > 0 &&
        (() => {
          const done = checkedMoveCount;
          const total = displayMoveItems.length;
          const pct = Math.round((done / total) * 100);
          const pctColor =
            pct >= 100 ? T.status.green : pct >= 80 ? T.status.green : pct >= 40 ? T.status.amber : T.text.dim;
          const allDone = pct >= 100;
          return (
            <div
              style={{
                display: "grid",
                gap: 8,
                padding: isSmallPhone ? "12px 0" : "14px 0",
                borderBottom: `1px solid ${T.border.subtle}`,
                marginBottom: 6,
                position: "relative",
                overflow: "hidden",
                boxShadow: "none",
              }}
            >
              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
                <div style={{ fontSize: 14, fontWeight: 800, color: T.text.primary }}>
                  {done}/{total} Moves Complete
                </div>
                <div style={{ fontSize: 11, color: pctColor, fontFamily: T.font.mono, fontWeight: 850 }}>{pct}%</div>
              </div>
              <div style={{ height: 5, borderRadius: 999, background: T.border.subtle, overflow: "hidden" }}>
                <div style={{ width: `${pct}%`, height: "100%", borderRadius: 999, background: pctColor }} />
              </div>
              <div
                style={{
                  fontSize: 11,
                  color: allDone ? T.status.green : T.text.dim,
                  fontWeight: allDone ? 700 : 500,
                }}
              >
                {allDone ? "All moves are logged and ready to reconcile against live balances." : `${total - done} still need attention before the week is fully posted.`}
                </div>
            </div>
          );
        })()}

      {isLiveCurrentAudit && movePlan.activeCount > 0 && (
        <section
          aria-label="Live move preview"
          style={{
            padding: isSmallPhone ? "12px 0" : "14px 0",
            marginTop: 8,
            marginBottom: 8,
            borderTop: `1px solid ${T.border.subtle}`,
            borderBottom: `1px solid ${T.border.subtle}`,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 8, flexWrap: "wrap" }}>
            <div style={{ fontSize: 12, fontWeight: 800, color: T.text.primary }}>
              Checked moves are previewing in Portfolio until balances confirm them
            </div>
            {movePlan.reconciledCount > 0 && <span style={{ color: T.accent.emerald, fontFamily: T.font.mono, fontSize: 10.5, fontWeight: 850 }}>{movePlan.reconciledCount} reflected</span>}
          </div>
          <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.5, marginBottom: movePlan.highlights.length ? 10 : 0 }}>
            Actual balances remain the source of truth. The preview layer only fills the gap between your completed moves and the next real sync or manual edit.
          </div>
          {movePlan.highlights.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {movePlan.highlights.map((highlight) => (
                <div
                  key={`${highlight.label}-${highlight.delta}`}
                  style={{
                    color: highlight.delta < 0 ? T.status.red : T.accent.emerald,
                    fontSize: 10,
                    fontWeight: 800,
                    fontFamily: T.font.mono,
                  }}
                >
                  {highlight.label} {highlight.delta < 0 ? "" : "+"}{privacyMode ? maskCurrencyText(fmtMoney(highlight.delta || 0)) : fmtMoney(highlight.delta || 0)}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <section
        className="slide-up"
        aria-label="Briefing"
        style={{
          padding: isSmallPhone ? "12px 0 18px" : "16px 0 22px",
          marginTop: 6,
        }}
      >
        <PlainSectionHeading title="Briefing" icon={FileText} color={T.accent.primary} meta={fmtLongDate(audit.date)} />

        {(nextActionCard || nextActionNarrative) && (
          <section aria-label="Next Moves" style={{ padding: "4px 0 22px", borderBottom: `1px solid ${T.border.subtle}` }}>
            <PlainSectionHeading title="Next Moves" icon={Zap} color={T.accent.primary} meta={nextActionAmount ? formatAuditDisplayText(nextActionAmount, privacyMode) : displayMoveItems.length || undefined} />
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 12,
                boxShadow: "none",
              }}
            >
              {nextActionTitle || nextActionAmount ? (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                  {nextActionTitle ? (
                    <div style={{ fontSize: 16, fontWeight: 800, color: T.text.primary, letterSpacing: "-0.02em" }}>
                      {nextActionTitle}
                    </div>
                  ) : <div />}
                  {nextActionAmount ? (
                    <div style={{ color: T.accent.primary, fontSize: 11, fontWeight: 900, fontFamily: T.font.mono }}>
                      {formatAuditDisplayText(nextActionAmount, privacyMode)}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {nextActionLead ? (
                <p style={{ fontSize: 13, lineHeight: 1.65, color: T.text.secondary, margin: 0 }}>
                  {formatAuditDisplayText(stripPaycheckParens(nextActionLead), privacyMode)}
                </p>
              ) : null}
              {allocationLedger.length > 0 ? (
                <div
                  style={{
                    display: "grid",
                    gap: 0,
                  }}
                >
                  {allocationLedger.map((entry) => (
                    <div
                      key={entry.label}
                      style={{
                        padding: "8px 0",
                        borderBottom: `1px solid ${T.border.subtle}`,
                        minWidth: 0,
                        display: "flex",
                        alignItems: "baseline",
                        justifyContent: "space-between",
                        gap: 12,
                      }}
                    >
                      <div style={{ fontSize: 11, fontWeight: 800, color: T.text.dim, letterSpacing: 0, textTransform: "none" }}>
                        {entry.label}
                      </div>
                      <div style={{ fontSize: 14, fontWeight: 800, color: T.text.primary, fontFamily: T.font.mono }}>
                        {privacyMode ? maskCurrencyText(entry.value) : entry.value}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
              {nextActionAllocationRows.length > 0 ? (
                <div
                  style={{
                    display: "grid",
                    gap: 10,
                    paddingTop: 6,
                  }}
                >
                  <div
                    style={{
                      fontSize: 10,
                      fontWeight: 800,
                      color: T.text.dim,
                      letterSpacing: 0,
                      textTransform: "none",
                    }}
                  >
                    {(nextActionCard?.amount && nextActionCard.amount !== "$0.00") ? "This Week's Allocation" : "Protected Need Queue"}
                  </div>
                  {nextActionAllocationRows.map((row) => (
                    <div
                      key={`${row.label}-${row.date}-${row.amount}`}
                      style={{
                        display: "grid",
                        gridTemplateColumns: isSmallPhone ? "1fr auto" : "minmax(0, 1fr) auto",
                        gap: 10,
                        alignItems: "start",
                        padding: "10px 0",
                        borderBottom: `1px solid ${T.border.subtle}`,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: 12.5,
                            fontWeight: 700,
                            color: T.text.primary,
                            lineHeight: 1.4,
                          }}
                        >
                          {row.label}
                        </div>
                        <div style={{ marginTop: 4, display: "flex", flexDirection: "column", gap: 3 }}>
                          {row.route ? (
                            <div style={{ fontSize: 10.5, color: T.accent.primary, fontFamily: T.font.mono, fontWeight: 800 }}>
                              {row.route}
                            </div>
                          ) : null}
                          <div style={{ fontSize: 10.5, color: T.text.dim, lineHeight: 1.45 }}>
                            {row.date ? `Due ${formatAuditDateLabel(row.date)}` : formatAuditDisplayText(row.detail, privacyMode)}
                          </div>
                        </div>
                      </div>
                      <div
                        style={{
                          color: T.accent.primary,
                          fontSize: 10.5,
                          fontWeight: 900,
                          fontFamily: T.font.mono,
                          whiteSpace: "nowrap",
                        }}
                      >
                        {formatAuditDisplayText(row.amount, privacyMode)}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: 13, lineHeight: 1.65, color: T.text.secondary }}>
                  {nextActionCard?.detail ? formatAuditDisplayText(stripPaycheckParens(nextActionCard.detail), privacyMode) : <Md text={formatAuditDisplayText(stripPaycheckParens(nextActionNarrative), privacyMode)} />}
                </div>
              )}
              {displayMoveItems[0] && !getMoveChecked(moveChecks, 0, displayMoveItems[0]) ? (
                <div style={{ display: "flex", justifyContent: "flex-start", paddingTop: T.spacing.xs }}>
                  <Button variant="primary" icon={<CheckSquare size={16} />} onClick={() => onToggleMove(0, displayMoveItems[0])}>
                    Mark top move done
                  </Button>
                </div>
              ) : null}
            </div>
          </section>
        )}

        <ReportSection
          title="Executive Summary"
          icon={FileText}
          content={sections.dashboard}
          accentColor={T.accent.primary}
          badge="where you stand"
          privacyMode={privacyMode}
        />
        {displayMoveItems.length > 0 && (
          <section aria-label="Tactical Playbook" style={{ ...sectionOpenStyle(SECTION_TONES.action), padding: "22px 0", borderBottom: `1px solid ${T.border.subtle}` }}>
            <PlainSectionHeading title="Recommended Steps" icon={CheckSquare} color={T.accent.primary} meta={`${checkedMoveCount}/${displayMoveItems.length} complete`} />
            {tacticalPlaybook.fallbackSource && (
              <div
                style={{
                  marginBottom: 12,
                  padding: "0 0 10px",
                  fontSize: 11.5,
                  color: T.text.secondary,
                  lineHeight: 1.55,
                }}
              >
                {tacticalPlaybookFallback.message}
              </div>
            )}
            {moveSavingsCents > 0 ? (
              <div style={{ marginBottom: 12, padding: "10px 0", borderTop: `1px solid ${T.accent.emerald}33`, borderBottom: `1px solid ${T.border.subtle}` }}>
                <div style={{ fontSize: 11, fontWeight: 850, color: T.accent.emerald, fontFamily: T.font.mono, letterSpacing: "0.07em", textTransform: "uppercase", marginBottom: 4 }}>
                  Confirmed move savings
                </div>
                <div style={{ fontSize: 13, color: T.text.secondary, lineHeight: 1.5 }}>
                  {formatValueProofCents(moveSavingsCents, privacyMode)} from completed moves with explicit savings outcomes.
                </div>
              </div>
            ) : null}
            <div style={{ display: "grid", gap: 12 }}>
              {displayMoveItems.map((moveItem: ParsedMoveItem, index: number) => {
                const displayMoveItem = privacyMode ? maskMoveItemForPrivacy(moveItem) : moveItem;
                const moveChecked = getMoveChecked(moveChecks, index, moveItem);
                return (
                  <div key={index}>
                  <MoveRow
                    item={displayMoveItem}
                    index={index}
                    checked={moveChecked}
                    onToggle={() => onToggleMove(index, moveItem)}
                    detail={
                      (() => {
                      const assignmentUi = moveAssignmentUi[index] || { classification: null, targetOptions: [], sourceOptions: [] };
                      const moveKey = String(index);
                      const assignment = liveMoveAssignments[moveKey] || {};
                      const alreadyApplied = Boolean(isLiveCurrentAudit && current?.appliedMoveEffects?.[moveKey]);
                      const completionSuggestion = moveCompletionSuggestions.byMoveIndex[moveKey] || null;
                      const completionChip = completionSuggestion ? (
                        <MoveCompletionSuggestionChip
                          suggestion={completionSuggestion}
                          privacyMode={privacyMode}
                          onMarkComplete={async () => {
                            try {
                              await moveCompletionSuggestions.recordEvidence(completionSuggestion);
                              onToggleMove(index, moveItem);
                            } catch {
                              window.toast?.error?.("Could not save the detected transaction evidence. Try again.");
                            }
                          }}
                          onDismiss={async () => {
                            try {
                              await moveCompletionSuggestions.dismissSuggestion(completionSuggestion);
                            } catch {
                              window.toast?.error?.("Could not dismiss this suggestion. Try again.");
                            }
                          }}
                        />
                      ) : null;
                      const hasTargetChoice = assignmentUi.targetOptions.length > 1;
                      const hasSourceChoice = assignmentUi.sourceOptions.length > 1;
                      if (!isLiveCurrentAudit || !onUpdateMoveAssignment || (!hasTargetChoice && !hasSourceChoice && !alreadyApplied)) {
                        if (!completionChip) return alreadyApplied ? (
                          <div style={{ fontSize: 10, color: T.text.dim, fontFamily: T.font.mono }}>
                            Manual balances already applied using the saved account routing.
                          </div>
                        ) : null;
                        return completionChip;
                      }
                      const selectStyle: React.CSSProperties = {
                        minWidth: 0,
                        flex: 1,
                        padding: "8px 10px",
                        borderRadius: 10,
                        border: `1px solid ${T.border.default}`,
                        background: T.bg.card,
                        color: T.text.primary,
                        fontSize: 11,
                        fontWeight: 700,
                      };
                      return (
                        <div
                          onClick={(event) => event.stopPropagation()}
                          onKeyDown={(event) => event.stopPropagation()}
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: 8,
                          }}
                        >
                          {completionChip}
                          {hasSourceChoice ? (
                            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                              <span style={{ fontSize: 10, color: T.text.dim, fontWeight: 800, letterSpacing: 0, textTransform: "none" }}>
                                Funds from
                              </span>
                              <select
                                disabled={alreadyApplied}
                                value={assignment.sourceAccountId || ""}
                                onChange={(event) => onUpdateMoveAssignment(index, { sourceAccountId: event.target.value || null })}
                                style={selectStyle}
                              >
                                <option value="">Choose account</option>
                                {assignmentUi.sourceOptions.map((option) => (
                                  <option key={option.id} value={option.id}>{option.label}</option>
                                ))}
                              </select>
                            </div>
                          ) : null}
                          {hasTargetChoice ? (
                            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                              <span style={{ fontSize: 10, color: T.text.dim, fontWeight: 800, letterSpacing: 0, textTransform: "none" }}>
                                Apply to
                              </span>
                              <select
                                disabled={alreadyApplied}
                                value={assignment.targetAccountId || ""}
                                onChange={(event) => onUpdateMoveAssignment(index, { targetAccountId: event.target.value || null })}
                                style={selectStyle}
                              >
                                <option value="">Choose account</option>
                                {assignmentUi.targetOptions.map((option) => (
                                  <option key={option.id} value={option.id}>{option.label}</option>
                                ))}
                              </select>
                            </div>
                          ) : null}
                          {alreadyApplied ? (
                            <div style={{ fontSize: 10, color: T.text.dim, fontFamily: T.font.mono }}>
                              Already posted to manual balances.
                            </div>
                          ) : null}
                        </div>
                      );
                      })()
                    }
                  />
                  <MoveDecisionMeta
                    item={moveItem}
                    index={index}
                    checked={moveChecked}
                    outcome={audit.moveOutcomes?.[String(index)]}
                    privacyMode={privacyMode}
                    disabled={audit.isTest}
                    onToggle={(uncheckedOutcome) => onToggleMove(index, moveItem, uncheckedOutcome)}
                    onUpdate={onUpdateMoveOutcome}
                  />
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {sectionApplicability.radarApplicable ? (
          radarRows.length > 0 ? (
            <TimelineSection title="RADAR: 90 DAYS" icon={Target} rows={radarRows} accentColor={T.status.amber} privacyMode={privacyMode} />
          ) : (
            <ReportSection title="RADAR: 90 DAYS" icon={Target} content={sections.radar} accentColor={T.status.amber} privacyMode={privacyMode} />
          )
        ) : null}
        {sectionApplicability.longRangeRadarApplicable ? (
          longRangeRows.length > 0 ? (
            <TimelineSection title="LONG-RANGE RADAR" icon={Clock} rows={longRangeRows} accentColor={T.text.secondary} privacyMode={privacyMode} />
          ) : (
            <ReportSection title="LONG-RANGE RADAR" icon={Clock} content={sections.longRange} accentColor={T.text.secondary} privacyMode={privacyMode} />
          )
        ) : null}
        {sectionApplicability.forwardRadarApplicable ? (
          forwardRadarRows.length > 0 ? (
            <TimelineSection title="FORWARD RADAR" icon={TrendingUp} rows={forwardRadarRows} accentColor={T.status.blue} privacyMode={privacyMode} />
          ) : (
            <ReportSection title="FORWARD RADAR" icon={TrendingUp} content={sections.forwardRadar} accentColor={T.status.blue} privacyMode={privacyMode} />
          )
        ) : null}
        {sectionApplicability.investmentsApplicable && investmentsSummary && investmentsDataPresent ? (
          <section aria-label="Investments & Roth" style={{ padding: "22px 0 0" }}>
            <PlainSectionHeading title="Investments & Roth" icon={TrendingUp} color={T.accent.primary} meta={investmentsSummary.gateStatus || undefined} />
            <div
              style={{
                display: "grid",
                gap: 14,
              }}
            >
              <div style={{ display: "grid", gap: 6 }}>
                <div style={{ fontSize: 11, fontWeight: 800, color: T.text.dim, letterSpacing: 0, textTransform: "none" }}>
                  Balance
                </div>
                <div style={{ fontSize: "clamp(24px, 7vw, 30px)", fontWeight: 900, letterSpacing: "-0.03em", color: T.text.primary }}>
                  {formatAuditDisplayText(investmentsSummary.balance || "N/A", privacyMode)}
                </div>
                {showInvestmentNetWorthAnchor ? (
                  <div style={{ fontSize: 11, color: T.text.secondary }}>
                    Net worth anchor {formatAuditDisplayText(investmentsSummary.netWorth, privacyMode)}
                  </div>
                ) : null}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr)", gap: 10 }}>
                <div style={{ paddingTop: 2 }}>
                  <div style={{ fontSize: 11, fontWeight: 800, color: T.text.dim, letterSpacing: 0, textTransform: "none", marginBottom: 6 }}>
                    As of
                  </div>
                  <div style={{ fontSize: 14, fontWeight: 800, color: T.text.primary }}>
                    {formatAuditDateLabel(investmentsSummary.asOf || "") || "N/A"}
                  </div>
                </div>
              </div>

              {/guard|hold|closed/i.test(investmentsSummary.gateStatus || "") ? (
                <div style={{ fontSize: 12, lineHeight: 1.6, color: T.text.secondary }}>
                  Investing stays on hold until debt and near-term cash obligations are protected.
                </div>
              ) : /open/i.test(investmentsSummary.gateStatus || "") ? (
                <div style={{ fontSize: 12, lineHeight: 1.6, color: T.text.secondary }}>
                  Contributions can resume once cash coverage and debt gates stay clear.
                </div>
              ) : null}
            </div>
          </section>
        ) : sectionApplicability.investmentsApplicable && investmentsSummary && investmentsGuidanceApplicable ? (
          <section aria-label="Investments & Roth" style={{ padding: "22px 0 0" }}>
            <PlainSectionHeading title="Investments & Roth" icon={TrendingUp} color={T.accent.primary} meta={investmentsSummary.gateStatus || undefined} />
            <div style={{ fontSize: 12, lineHeight: 1.6, color: T.text.secondary }}>
              Investing stays on hold until debt and near-term cash obligations are protected.
            </div>
          </section>
        ) : sectionApplicability.investmentsApplicable ? (
          <ReportSection
            title="INVESTMENTS & ROTH"
            icon={TrendingUp}
            content={sections.investments}
            accentColor={T.accent.primary}
            isLast={true}
            privacyMode={privacyMode}
          />
        ) : (
          null
        )}
      </section>

      <section
        className="slide-up"
        style={{
          animationDelay: "0.35s",
          padding: isSmallPhone ? "16px 0 12px" : "18px 0 14px",
          borderBottom: `1px solid ${T.border.subtle}`,
        }}
      >
        <PlainSectionHeading title="Freedom Journey" icon={Target} color={T.status.green} />

        {freedomJourneyMetrics.length === 0 ? (
          history.filter((item: AuditRecord) => !item.isTest && item.form).length < 2 ? (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10, padding: "12px 0" }}>
              <p style={{ fontSize: 12, color: T.text.dim, textAlign: "center", lineHeight: 1.5 }}>
                Complete <strong style={{ color: T.text.secondary }}>2+ weekly audits</strong> to unlock your Freedom Journey: tracking momentum, projected debt-free dates, and net worth trajectory.
              </p>
            </div>
          ) : (
            <p style={{ fontSize: 11, color: T.text.dim }}>Not enough varied data to compute momentum yet.</p>
          )
        ) : (
          freedomJourneyMetrics.map((metric) => (
            <div key={metric.key} style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
              <span style={{ color: T.text.secondary, fontSize: 11 }}>{metric.label}:</span>
              <span
                style={{
                  color:
                    metric.tone === "positive"
                      ? T.status.green
                      : metric.tone === "negative"
                        ? T.status.red
                        : T.text.primary,
                  fontSize: 11,
                  fontWeight: 700,
                }}
              >
                {metric.value}
              </span>
            </div>
          ))
        )}
      </section>

      <section className="slide-up" style={{ animationDelay: "0.38s", padding: "16px 0", borderBottom: `1px solid ${T.border.subtle}` }}>
        <button
          type="button"
          onClick={() => setShowMathDetails((value) => !value)}
          aria-expanded={showMathDetails}
          style={{
            border: "none",
            background: "transparent",
            color: T.status.blue,
            fontSize: 11,
            fontWeight: 850,
            fontFamily: T.font.mono,
            padding: 0,
            cursor: "pointer",
          }}
        >
          {showMathDetails ? "Hide calculation notes" : "Show calculation notes"}
        </button>
        {showMathDetails ? (
          <div
            style={{
              paddingTop: 12,
              fontSize: 11,
              color: T.text.secondary,
              lineHeight: 1.55,
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            <p>
              <strong>
                1. <InlineTooltip>Floor</InlineTooltip> Protection:
              </strong>{" "}
              We subtract your protected liquid cash floor and buffers from accessible cash to find your <em><InlineTooltip term="Available">Available Capital</InlineTooltip></em>.
            </p>
            <p>
              <strong>2. Time-Critical Bills:</strong> We scan radar for bills due before your next payday and reserve those funds immediately.
            </p>
            <p>
              <strong>3. Minimums & Transfers:</strong> Minimum debt payments and active savings goals (vaults/<InlineTooltip term="Sinking fund">sinking funds</InlineTooltip>) are funded next.
            </p>
            <p>
              <strong>4. Debt Target Selection:</strong> If you have <em>Surplus Capital</em> left over, we analyze ALL your card APRs and balances to find the mathematically perfect target (highest APR avalanche, or lowest balance snowball if configured).
            </p>
            <p>
              <strong>5. Surplus Allocation:</strong> We apply the surplus to the selected target debt to accelerate payoff, dynamically calculating the updated timeline. If configured, we can optimize for a <em><InlineTooltip>Promo sprint</InlineTooltip></em>.
            </p>
          </div>
        ) : null}
      </section>

      {auditHandlingNotes.content && (
        <section style={{ marginTop: 14 }}>
          <ReportSection
            title={isDegraded ? "Audit Notes" : "Audit Handling"}
            icon={CheckCircle}
            content={auditHandlingNotes.content}
            accentColor={isDegraded ? T.status.amber : T.accent.primary}
            isLast={true}
            badge={auditHandlingNotes.badgeLabel}
            privacyMode={privacyMode}
          />
        </section>
      )}

      <section
        className="slide-up"
        style={{
          animationDelay: "0.4s",
          padding: isSmallPhone ? "14px 0" : "16px 0",
          borderBottom: `1px solid ${T.border.subtle}`,
        }}
      >
        <PlainSectionHeading title="Audit Metadata" icon={CheckCircle} color={T.text.dim} meta={parsed.mode} />
        <div style={{ display: "grid", gap: 0 }}>
          {[
            ["Audit date", fmtLongDate(audit.date)],
            ["Generated", audit.ts ? fmtLongDate(audit.ts) : "—"],
            ["Data mode", audit.isTest ? "Test, not saved" : parsed.mode],
          ].map(([label, value]) => (
            <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "9px 0", borderBottom: `1px solid ${T.border.subtle}` }}>
              <span style={{ color: T.text.secondary, fontSize: 12 }}>{label}</span>
              <span style={{ color: T.text.primary, fontFamily: T.font.mono, fontSize: 11, fontWeight: 800, textAlign: "right" }}>{value}</span>
            </div>
          ))}
        </div>
      </section>

      <div
        style={{
          marginTop: 10,
          padding: isSmallPhone ? "12px 14px" : "14px 16px",
          display: "flex",
          alignItems: "flex-start",
          gap: 10,
        }}
      >
        <p style={{ fontSize: 10, color: T.text.muted, lineHeight: 1.6, margin: 0 }}>
          <strong style={{ color: T.text.dim }}>AI Disclaimer:</strong> This analysis is educational and informational. It is <strong>not</strong> financial, tax, legal, or investment advice. Use it to frame decisions, then confirm major moves with a licensed professional.
        </p>
      </div>
      </div>
    </main>
  );
});
