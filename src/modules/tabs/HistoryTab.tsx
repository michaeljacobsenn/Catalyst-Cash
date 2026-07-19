  import {
    lazy,
    memo,
    Suspense,
    useEffect,
    useRef,
    useState,
    type CSSProperties,
    type MouseEvent,
    type ReactNode,
  } from "react";
  import { getPaywallConfig } from "../appConfig.js";
  import { EmptyStateActionButton,EmptyStateActionRail,EmptyState as UIEmptyState,Mono as UIMono } from "../components.js";
  import { T } from "../constants.js";
  import { getPriorRealAuditCountBucket, trackHistoryGateHit } from "../funnelAnalytics.js";
  import { getFreedomScorePresentation } from "../dashboard/financialPresentation.js";
  import { haptic } from "../haptics.js";
  import { ArrowLeft,Calendar,FileText,Filter,Plus,type LucideIcon } from "../icons";
  import { deferInputNavigation } from "../navigation/deferredNavigation.js";
  import { useOnlineStatus } from "../onlineStatus.js";
  import { FREE_HISTORY_LIMIT } from "../planCatalog.js";
  import { SECTION_TONES, sectionIconTileStyle, sectionOpenStyle } from "../sectionFrame.js";
  import { shouldShowGating } from "../subscription.js";
  import { Badge as UIBadge } from "../ui.js";
  import { fmt,fmtDate } from "../utils.js";
  import { qualifiesFoundMoneyProof } from "../valueProof/qualification.js";
  import { useValueProof } from "../valueProof/useValueProof.js";
  import AuditExportSheet from "./AuditExportSheet.js";

  import type { AuditFormDebt,AuditFormInvestment,AuditRecord } from "../../types/index.js";
  import { useAudit } from "../contexts/AuditContext.js";
  import { useNavigation,type AppTab,type NavViewState } from "../contexts/NavigationContext.js";
  import { getMonthKey, relativeTime } from "./history/dateLabels.js";
  import ProBanner from "./ProBanner.js";

const LazyProPaywall = lazy(() => import("./ProPaywall.js"));

type AuditStatusFilter = "GREEN" | "YELLOW" | "RED" | null;

interface ToastApi {
  error: (message: string) => void;
}

interface HistoryTabProps {
  toast: ToastApi;
  proEnabled?: boolean;
  themeTick?: number;
  onBack?: () => void;
  isAuditHome?: boolean;
}

interface NavigationApi {
  tab?: AppTab;
  navTo: (tab: AppTab, viewState?: NavViewState | null) => void;
  setResultsBackTarget?: ((target: AppTab | null) => void) | undefined;
}

interface BadgeProps {
  children?: ReactNode;
  variant?: string;
  style?: CSSProperties;
}

interface MonoProps {
  children?: ReactNode;
  size?: number;
  color?: string;
  weight?: number;
  style?: CSSProperties;
}

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  message: string;
  accent?: boolean;
}

interface ProPaywallProps {
  onClose: () => void;
  source?: string;
}

const Badge = UIBadge as unknown as (props: BadgeProps) => ReactNode;
const Mono = UIMono as unknown as (props: MonoProps) => ReactNode;
const EmptyState = UIEmptyState as unknown as (props: EmptyStateProps) => ReactNode;
const TypedLazyProPaywall = LazyProPaywall as unknown as (props: ProPaywallProps) => ReactNode;

const getAuditKey = (audit: AuditRecord | null | undefined, index = 0): string => {
  const ts = String(audit?.ts || "").trim();
  if (ts) return ts;
  const date = String(audit?.date || "").trim();
  if (date) return `${date}-${index}`;
  return `audit-${index}`;
};

const getAuditColor = (audit: AuditRecord): Exclude<AuditStatusFilter, null> | "UNKNOWN" => {
  const rawStatus = audit.parsed?.status || "UNKNOWN";
  const match = rawStatus.match(/^(GREEN|YELLOW|RED)/i);
  const matchedStatus = match?.[1];
  return match
    ? (matchedStatus?.toUpperCase() as Exclude<AuditStatusFilter, null>)
    : rawStatus.toUpperCase().includes("GREEN")
      ? "GREEN"
      : rawStatus.toUpperCase().includes("YELLOW")
        ? "YELLOW"
        : rawStatus.toUpperCase().includes("RED")
          ? "RED"
          : "UNKNOWN";
};

import { getGradeLetter } from "../mathHelpers.js";

const getDebtAmount = (debt: AuditFormDebt): number => {
  const rawAmount = debt.amount ?? debt.balance;
  return parseFloat(String(rawAmount)) || 0;
};

const getInvestmentAmount = (investment: AuditFormInvestment): number => parseFloat(String(investment.amount)) || 0;

const STATUS_FILTERS: AuditStatusFilter[] = [null, "GREEN", "YELLOW", "RED"];

const getAuditSortTime = (audit: AuditRecord | null | undefined): number => {
  const timestamp = new Date(audit?.date || audit?.ts || "").getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
};

const sortAuditsNewestFirst = (audits: AuditRecord[] = []): AuditRecord[] => (
  [...audits].sort((left, right) => getAuditSortTime(right) - getAuditSortTime(left))
);

export const getTierVisibleAuditHistory = (audits: AuditRecord[] = [], proEnabled = false, demoActive = false): AuditRecord[] => (
  proEnabled || demoActive ? sortAuditsNewestFirst(audits) : sortAuditsNewestFirst(audits).slice(0, FREE_HISTORY_LIMIT)
);

export default memo(function HistoryTab({ toast, proEnabled = false, themeTick: _themeTick = 0, onBack, isAuditHome = false }: HistoryTabProps) {
  void _themeTick;
  const online = useOnlineStatus();
  const { current, history: audits, deleteHistoryItem: onDelete, quota } = useAudit();
  const { navTo, setResultsBackTarget } = useNavigation() as NavigationApi;
  const archiveAccent = T.accent.settingsRow || T.status.blue;

  const onSelect = (audit: AuditRecord): void => {
    if (setResultsBackTarget) setResultsBackTarget(isAuditHome ? "audit" : "history");
    navTo("results", audit);
  };

  const onRunAudit = (): void => {
    haptic.medium();
    deferInputNavigation(navTo);
  };

  const [sel, setSel] = useState<Set<string>>(new Set());
  const [selMode, setSelMode] = useState<boolean>(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<AuditStatusFilter>(null);
  const [showPaywall, setShowPaywall] = useState<boolean>(false);
  const [exportAuditRecord, setExportAuditRecord] = useState<AuditRecord | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState<boolean>(false);

  const demoOrTestActivity = Boolean(current?.isTest || current?.isDemoHistory || current?.demoScenarioId);
  const visibleAudits = getTierVisibleAuditHistory(audits, proEnabled, demoOrTestActivity);
  const realAuditCount = audits.filter((audit) => !audit.isTest && !audit.isDemoHistory && !audit.demoScenarioId).length;
  const historyGateActive = !proEnabled && audits.length > visibleAudits.length;
  const showProUpsell = shouldShowGating() && !proEnabled;
  const realHistoryGateActive = !proEnabled && !demoOrTestActivity && realAuditCount > FREE_HISTORY_LIMIT;
  const valueProof = useValueProof();
  const qualifyingValueProof = qualifiesFoundMoneyProof(valueProof, getPaywallConfig().proofThresholds);
  const historyGateTracked = useRef(false);

  useEffect(() => {
    if (!realHistoryGateActive || valueProof.loading || historyGateTracked.current) return;
    historyGateTracked.current = true;
    void trackHistoryGateHit({
      tier: "free",
      priorRealAuditCountBucket: getPriorRealAuditCountBucket(realAuditCount),
      qualifyingValueProof,
      surface: "history",
    });
  }, [qualifyingValueProof, realAuditCount, realHistoryGateActive, valueProof.loading]);
  const filteredAudits = statusFilter ? visibleAudits.filter((audit) => getAuditColor(audit) === statusFilter) : visibleAudits;
  const filteredAuditKeys = filteredAudits.map((audit, index) => getAuditKey(audit, index));
  const allSel = filteredAuditKeys.length > 0 && filteredAuditKeys.every((auditKey) => sel.has(auditKey));
  const quotaState = (quota ?? {}) as { remaining?: number | null; limit?: number | null };
  const remaining = quotaState.remaining ?? null;
  const limit = quotaState.limit ?? null;

  const toggle = (auditKey: string): void => {
    const next = new Set(sel);
    if (next.has(auditKey)) next.delete(auditKey);
    else next.add(auditKey);
    setSel(next);
  };

  const toggleAll = (): void => {
    setSel(allSel ? new Set() : new Set(filteredAuditKeys));
  };

  const exitSel = (): void => {
    setSelMode(false);
    setSel(new Set());
    setConfirmDelete(null);
    setExportMenuOpen(false);
  };

  const doBulkExport = async (format: "csv" | "json"): Promise<void> => {
    try {
      const scopedAudits = selMode
        ? filteredAudits.filter((audit, index) => sel.has(getAuditKey(audit, index)))
        : visibleAudits;
      if (format === "csv") {
        const { exportAuditCSV } = await import("../auditExports.js");
        await exportAuditCSV(scopedAudits);
      } else if (selMode) {
        const { exportSelectedAudits } = await import("../auditExports.js");
        await exportSelectedAudits(scopedAudits);
      } else {
        const { exportAllAudits } = await import("../auditExports.js");
        await exportAllAudits(scopedAudits);
      }
      if (selMode) exitSel();
      else setExportMenuOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Export failed");
    }
  };
  const pendingDeleteAudit = confirmDelete
    ? filteredAudits.find((audit, index) => getAuditKey(audit, index) === confirmDelete)
      || audits.find((audit, index) => getAuditKey(audit, index) === confirmDelete)
      || null
    : null;
  return (
    <div
      className="safe-scroll-body safe-bottom page-body"
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        width: "100%",
        paddingTop: isAuditHome ? undefined : "calc(env(safe-area-inset-top, 0px) + 10px)",
        ["--page-bottom-clearance" as string]: "calc(env(safe-area-inset-bottom, 0px) + 112px)",
      }}
    >
      <div
        style={{
          width: "min(900px, 100%)",
          maxWidth: 900,
          boxSizing: "border-box",
          paddingInline: isAuditHome ? 0 : "clamp(14px, 3vw, 24px)",
          display: "flex",
          flexDirection: "column",
        }}
      >
        {showPaywall && (
          <Suspense fallback={null}>
            <TypedLazyProPaywall onClose={() => setShowPaywall(false)} source="history" />
          </Suspense>
        )}
        {exportAuditRecord && (
          <AuditExportSheet audit={exportAuditRecord} onClose={() => setExportAuditRecord(null)} toast={toast} />
        )}
        <div style={{ paddingTop: 6, paddingBottom: 12, display: "flex", flexDirection: "column", gap: 8 }}>
          {!isAuditHome && (
            <button type="button"
              onClick={onBack ?? (() => navTo("audit"))}
              aria-label="Back"
              style={{
                width: 24,
                height: 32,
                background: "transparent",
                border: "none",
                color: T.text.primary,
                display: "flex",
                alignItems: "center",
                justifyContent: "flex-start",
                cursor: "pointer",
                flexShrink: 0,
                padding: 0,
              }}
            >
              <ArrowLeft size={18} strokeWidth={2.4} />
            </button>
          )}
          <div data-history-header-meta="true" style={{ minWidth: 0, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <div style={{ fontSize: 9, fontWeight: 800, color: T.accent.primary, fontFamily: T.font.mono, letterSpacing: "0.08em" }}>
              Audit History
            </div>
            <Mono size={10} color={T.text.dim} style={{ display: "block", flexShrink: 0, whiteSpace: "nowrap", textAlign: "right" }}>
              {!proEnabled && audits.length > visibleAudits.length
                ? `${visibleAudits.length} shown · ${audits.length} stored`
                : `${audits.length} stored`}
            </Mono>
          </div>
          <div style={{ minWidth: 0 }}>
            <h1 style={{ fontSize: "clamp(22px, 5vw, 28px)", fontWeight: 850, margin: 0, letterSpacing: "-0.04em", lineHeight: 1.02 }}>Briefing Archive</h1>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: T.text.secondary, lineHeight: 1.5, maxWidth: 660 }}>
            Review changes over time, keep useful briefings, and export or clean the archive.
          </p>
        </div>

        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, marginBottom: 16 }}>
          <EmptyStateActionRail style={{ width: "min(100%, 420px)" }}>
            <EmptyStateActionButton onClick={onRunAudit} icon={<Plus size={15} strokeWidth={2.5} />}>
              {online ? "Run New Audit" : "Prepare Next Audit"}
            </EmptyStateActionButton>
          </EmptyStateActionRail>
          {(remaining != null && limit != null) || !online ? (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 10, flexWrap: "wrap", textAlign: "center" }}>
              {remaining != null && limit != null && (
                <Mono size={10} color={T.text.dim}>
                  {remaining} of {limit} audits remaining
                </Mono>
              )}
              {!online && (
                <span style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.5 }}>
                  Review history now; running the audit resumes when internet returns.
                </span>
              )}
            </div>
          ) : null}
        </div>

        {showProUpsell ? (
          <div data-audit-history-pro-banner="compact" style={{ marginBottom: 16 }}>
            <ProBanner
              compact
              paywallSource="history"
              onUpgrade={() => setShowPaywall(true)}
              label="Weekly Briefing Pro"
              sublabel={historyGateActive
                ? `Free shows your latest ${visibleAudits.length}; Pro unlocks all ${audits.length} stored briefings and deeper audit coverage.`
                : "30 audits/month, broader coverage, and a deeper retained archive"}
            />
          </div>
        ) : null}

        <div style={{ marginBottom: 16, ...sectionOpenStyle(SECTION_TONES.primary, { gap: 0, padding: "0" }), borderBottom: `1px solid ${T.border.subtle}` }}>
          <div
            style={{
              minHeight: 80,
              padding: "16px 0",
              display: "grid",
              gridTemplateColumns: "34px max-content minmax(0, 1fr)",
              alignItems: "center",
              gap: 8,
              borderBottom: `1px solid ${T.border.subtle}`,
            }}
          >
            <div style={sectionIconTileStyle(archiveAccent, 34)}>
              <FileText size={14} color={archiveAccent} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h2 style={{ margin: 0, fontSize: 16.5, fontWeight: 850, color: T.text.prominent || T.text.primary, letterSpacing: 0, lineHeight: 1.12, whiteSpace: "nowrap" }}>
                Archive Tools
              </h2>
            </div>
            {visibleAudits.length > 0 && (
              <div style={{ minWidth: 0, display: "grid", gridAutoFlow: "column", gridAutoColumns: "max-content", gap: "clamp(7px, 1.6vw, 12px)", justifyContent: "end", alignItems: "center" }}>
                <button type="button"
                  onClick={() => {
                    setSelMode(!selMode);
                    setSel(new Set());
                    setConfirmDelete(null);
                    setExportMenuOpen(false);
                  }}
                  style={{
                    padding: 0,
                    border: "none",
                    background: "transparent",
                    color: selMode ? T.accent.primary : T.text.dim,
                    fontSize: 10.5,
                    fontWeight: 700,
                    cursor: "pointer",
                    transition: "transform .2s ease, opacity .2s ease, background-color .2s ease, border-color .2s ease, color .2s ease, box-shadow .2s ease",
                  }}
                >
                  {selMode ? "Cancel selection" : "Select"}
                </button>
                <div style={{ position: "relative" }}>
                  <button
                    type="button"
                    disabled={selMode && sel.size === 0}
                    aria-label={selMode ? `Export ${sel.size} selected audits` : "Export audit archive"}
                    aria-expanded={exportMenuOpen}
                    onClick={() => setExportMenuOpen((open) => !open)}
                    style={{
                      padding: 0,
                      border: "none",
                      background: "transparent",
                      color: selMode && sel.size === 0 ? T.text.muted : T.accent.primary,
                      cursor: selMode && sel.size === 0 ? "default" : "pointer",
                      fontSize: 10.5,
                      fontWeight: 700,
                      opacity: selMode && sel.size === 0 ? 0.55 : 1,
                    }}
                  >
                    {selMode ? `Export ${sel.size}` : "Export"}
                  </button>
                  {exportMenuOpen && (
                    <div
                      role="menu"
                      aria-label={selMode ? `Export ${sel.size} selected audits` : "Export audit archive"}
                      style={{
                        position: "absolute",
                        top: "calc(100% + 8px)",
                        right: 0,
                        zIndex: 4,
                        minWidth: 116,
                        padding: 6,
                        borderRadius: 10,
                        border: `1px solid ${T.border.default}`,
                        background: T.bg.elevated,
                        boxShadow: T.shadow.card,
                        display: "grid",
                        gap: 2,
                      }}
                    >
                      {(["csv", "json"] as const).map((format) => (
                        <button
                          key={format}
                          type="button"
                          role="menuitem"
                          aria-label={`${selMode ? "Export selected" : "Export all"} as ${format.toUpperCase()}`}
                          onClick={() => void doBulkExport(format)}
                          style={{
                            width: "100%",
                            padding: "8px 10px",
                            border: "none",
                            borderRadius: 7,
                            background: "transparent",
                            color: T.text.primary,
                            cursor: "pointer",
                            fontSize: 10.5,
                            fontWeight: 750,
                            textAlign: "left",
                          }}
                        >
                          {format.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <div>

          {selMode && visibleAudits.length > 0 && (
            <label
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                gap: 8,
                minHeight: 42,
                padding: "7px 10px",
                marginTop: 8,
                borderRadius: 10,
                background: T.bg.card,
                cursor: "pointer",
                border: `1px solid ${T.border.subtle}`,
                color: T.text.secondary,
                textAlign: "left",
              }}
            >
              <input
                type="checkbox"
                aria-label={allSel ? "Deselect All" : "Select All"}
                checked={allSel}
                onChange={toggleAll}
                style={{
                  width: 18,
                  height: 18,
                  minWidth: 18,
                  minHeight: 18,
                  flexShrink: 0,
                  margin: 0,
                  padding: 0,
                  appearance: "none",
                  WebkitAppearance: "none",
                  borderRadius: "50%",
                  border: `2px solid ${allSel ? T.accent.primary : T.text.dim}`,
                  background: allSel
                    ? `radial-gradient(circle, ${T.accent.primary} 0 4px, transparent 5px)`
                    : "transparent",
                  boxShadow: "none",
                  outline: "none",
                  cursor: "pointer",
                }}
              />
              <span style={{ fontSize: 11, fontWeight: 600, color: T.text.secondary }}>
                {allSel ? "Deselect All" : "Select All"}
              </span>
              {sel.size > 0 && (
                <Mono size={10} color={T.accent.primary} style={{ marginLeft: "auto" }}>
                  {sel.size} selected
                </Mono>
              )}
            </label>
          )}

          {visibleAudits.length > 0 && (
            <div style={{ display: "flex", gap: 12, marginTop: 12, flexWrap: "wrap" }}>
              {STATUS_FILTERS.map((filterValue) => {
                const active = statusFilter === filterValue;
                const label =
                  filterValue === "YELLOW"
                    ? "Yellow"
                    : filterValue === "RED"
                      ? "Red"
                      : filterValue === "GREEN"
                        ? "Green"
                        : "All";
                const color =
                  filterValue === "GREEN"
                    ? T.status.green
                    : filterValue === "YELLOW"
                      ? T.status.amber
                      : filterValue === "RED"
                        ? T.status.red
                        : T.text.secondary;
                const count = filterValue ? visibleAudits.filter((audit) => getAuditColor(audit) === filterValue).length : visibleAudits.length;
                return (
                  <button type="button"
                    key={label}
                    onClick={() => {
                      setStatusFilter(filterValue);
                      setSel(new Set());
                      setConfirmDelete(null);
                    }}
                    style={{
                      padding: 0,
                      fontSize: 10.5,
                      fontWeight: 700,
                      border: "none",
                      background: "transparent",
                      color: active ? color : T.text.dim,
                      cursor: "pointer",
                      fontFamily: T.font.mono,
                      letterSpacing: "0.03em",
                      textDecoration: active ? "underline" : "none",
                      textUnderlineOffset: 3,
                      transition: "transform .2s ease, opacity .2s ease, background-color .2s ease, border-color .2s ease, color .2s ease, box-shadow .2s ease",
                    }}
                  >
                    {label} {count}
                  </button>
                );
              })}
            </div>
          )}
          </div>
        </div>

        {filteredAudits.length === 0 && visibleAudits.length > 0 ? (
          <div style={{ marginBottom: 16, ...sectionOpenStyle(SECTION_TONES.neutral, { gap: 0 }), borderBottom: `1px solid ${T.border.subtle}` }}>
            <EmptyState accent={false} icon={Filter} title={`No ${statusFilter} Audits`} message="Try a different filter or run a new audit." />
          </div>
        ) : visibleAudits.length === 0 ? (
          <div style={{ marginBottom: 16, ...sectionOpenStyle(SECTION_TONES.primary, { gap: 0 }), borderBottom: `1px solid ${T.border.subtle}` }}>
            <EmptyState
              accent={false}
              icon={Calendar}
              title="No Audits Yet"
              message="Run a new audit to start the archive."
            />
          </div>
        ) : (
          (() => {
            let lastMonth: string | null = null;
            return filteredAudits.map((audit, index) => {
              const monthKey = getMonthKey(audit.date || audit.ts);
              const showMonthHeader = monthKey !== lastMonth;
              lastMonth = monthKey;
              const auditKey = getAuditKey(audit, index);
              const rawStatus = audit.parsed?.status || "UNKNOWN";
              let statusColor: "GREEN" | "YELLOW" | "RED" | "UNKNOWN" = "UNKNOWN";
              let statusText = rawStatus;
              const match = rawStatus.match(/^(GREEN|YELLOW|RED)[\s:;-]*(.*)$/i);
              const matchedStatus = match?.[1];
              if (match) {
                statusColor = matchedStatus?.toUpperCase() as "GREEN" | "YELLOW" | "RED";
                statusText = match[2] ? match[2].trim() : "";
              } else if (rawStatus.toUpperCase().includes("GREEN")) {
                statusColor = "GREEN";
                statusText = rawStatus.replace(/GREEN/i, "").trim();
              } else if (rawStatus.toUpperCase().includes("YELLOW")) {
                statusColor = "YELLOW";
                statusText = rawStatus.replace(/YELLOW/i, "").trim();
              } else if (rawStatus.toUpperCase().includes("RED")) {
                statusColor = "RED";
                statusText = rawStatus.replace(/RED/i, "").trim();
              }
              if (statusText.startsWith(":") || statusText.startsWith("-")) statusText = statusText.slice(1).trim();

              const accentColor =
                statusColor === "GREEN"
                  ? T.status.green
                  : statusColor === "YELLOW"
                    ? T.status.amber
                    : statusColor === "RED"
                      ? T.status.red
                      : T.text.muted;

              return (
                <div key={auditKey}>
                  {showMonthHeader && (
                    <div
                      style={{
                        padding: "6px 0 8px",
                        marginBottom: 4,
                        marginTop: index > 0 ? 10 : 0,
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 800,
                          color: T.text.secondary,
                          fontFamily: T.font.mono,
                          letterSpacing: "0.04em",
                          textTransform: "uppercase",
                        }}
                      >
                        {monthKey}
                      </span>
                      <div style={{ flex: 1, height: 1, background: T.border.subtle }} />
                    </div>
                  )}
                  <div
                    onClick={selMode ? () => toggle(auditKey) : () => onSelect(audit)}
                    style={{
                      padding: "14px 0",
                      borderBottom: `1px solid ${T.border.subtle}`,
                      cursor: "pointer",
                      background: sel.has(auditKey) ? `${T.accent.primary}08` : "transparent",
                    }}
                  >
                    <div style={{ display: "grid", gap: 6 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
                        <div style={{ display: "flex", alignItems: "baseline", gap: 10, minWidth: 0, flexWrap: "wrap" }}>
                          {selMode && (
                            <input
                              type="checkbox"
                              aria-label={`${sel.has(auditKey) ? "Deselect" : "Select"} audit ${fmtDate(audit.date || audit.ts)}`}
                              checked={sel.has(auditKey)}
                              onChange={(event) => {
                                event.stopPropagation();
                                toggle(auditKey);
                              }}
                              onClick={(event) => event.stopPropagation()}
                              style={{
                                width: 18,
                                height: 18,
                                minWidth: 18,
                                minHeight: 18,
                                padding: 0,
                                margin: 0,
                                flexShrink: 0,
                                appearance: "none",
                                WebkitAppearance: "none",
                                borderRadius: "50%",
                                border: `2px solid ${sel.has(auditKey) ? T.accent.primary : T.text.dim}`,
                                background: sel.has(auditKey)
                                  ? `radial-gradient(circle, ${T.accent.primary} 0 4px, transparent 5px)`
                                  : "transparent",
                                boxShadow: sel.has(auditKey) ? `0 0 0 2px ${T.accent.primary}18` : "none",
                                outline: "none",
                                cursor: "pointer",
                              }}
                            />
                          )}
                          {audit.parsed?.healthScore?.score != null && (() => {
                            const score = audit.parsed.healthScore.score;
                            const grade = getGradeLetter(score);
                            const scoreColor = getFreedomScorePresentation(score).color;
                            return (
                              <span style={{ fontSize: 14, fontWeight: 900, color: scoreColor, fontFamily: T.font.mono }}>
                                {grade}
                              </span>
                            );
                          })()}
                          <span style={{ fontSize: 16, fontWeight: 800, color: T.text.primary, letterSpacing: "-0.01em" }}>
                            {fmtDate(audit.date || audit.ts)}
                          </span>
                          {(audit.isDemoHistory || audit.demoScenarioId) ? (
                            <Badge variant="amber" style={{ padding: "3px 6px" }}>
                              DEMO
                            </Badge>
                          ) : audit.isTest ? (
                            <Badge variant="amber" style={{ padding: "3px 6px" }}>TEST</Badge>
                          ) : null}
                        </div>
                        {!selMode && (
                          <div style={{ display: "flex", gap: 12, flexShrink: 0 }}>
                            <button type="button"
                              onClick={(event: MouseEvent<HTMLButtonElement>) => {
                                event.stopPropagation();
                                setExportAuditRecord(audit);
                              }}
                              style={{
                                padding: 0,
                                border: "none",
                                background: "transparent",
                                color: T.accent.primary,
                                cursor: "pointer",
                                fontSize: 11,
                                fontWeight: 700,
                              }}
                            >
                              Export
                            </button>
                            <button type="button"
                              onClick={(event: MouseEvent<HTMLButtonElement>) => {
                                event.stopPropagation();
                                setConfirmDelete(auditKey);
                                haptic.warning();
                              }}
                              style={{
                                padding: 0,
                                border: "none",
                                background: "transparent",
                                color: T.status.red,
                                cursor: "pointer",
                                fontSize: 11,
                                fontWeight: 700,
                              }}
                            >
                              Delete
                            </button>
                          </div>
                        )}
                      </div>

                      <div style={{ fontSize: 10.5, color: T.text.dim, fontFamily: T.font.mono, lineHeight: 1.5 }}>
                        {relativeTime(audit.date || audit.ts)}
                        {audit.parsed?.healthScore?.score != null ? ` · ${audit.parsed.healthScore.score} pts` : ""}
                        {audit.model ? ` · ${audit.model}` : ""}
                        {audit.parsed?.netWorth != null ? ` · NW ${fmt(audit.parsed.netWorth)}` : ""}
                        {audit.form?.checking != null ? ` · CHK ${fmt(parseFloat(String(audit.form.checking)) || 0)}` : ""}
                        {audit.form?.debts && audit.form.debts.length > 0 ? ` · OWED ${fmt(audit.form.debts.reduce((sum, debt) => sum + getDebtAmount(debt), 0))}` : ""}
                        {audit.form?.investments && audit.form.investments.length > 0 ? ` · INV ${fmt(audit.form.investments.reduce((sum, investment) => sum + getInvestmentAmount(investment), 0))}` : ""}
                      </div>

                      {(statusText || audit.parsed?.healthScore?.summary) && (
                        <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.45 }}>
                          <span style={{ color: accentColor, fontWeight: 800 }}>{statusColor}</span>
                          {` · ${statusText || audit.parsed?.healthScore?.summary}`}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            });
          })()
        )}
        <p style={{ fontSize: 9, color: T.text.muted, textAlign: "center", marginTop: 20, lineHeight: 1.5, opacity: 0.6 }}>
          AI-generated educational content only · Not professional financial advice
        </p>

        {pendingDeleteAudit && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-audit-title"
            onClick={() => setConfirmDelete(null)}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 80,
              background: "rgba(0,0,0,0.42)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 20,
            }}
          >
            <div
              onClick={(event) => event.stopPropagation()}
              style={{
                width: "min(420px, 100%)",
                borderRadius: T.radius.lg,
                border: `1px solid ${T.border.default}`,
                background: T.bg.elevated,
                padding: 18,
                boxShadow: "none",
              }}
            >
              <div id="delete-audit-title" style={{ fontSize: 17, fontWeight: 850, color: T.text.primary, letterSpacing: "-0.02em" }}>
                Delete audit?
              </div>
              <p style={{ margin: "8px 0 16px", fontSize: 13, color: T.text.secondary, lineHeight: 1.55 }}>
                Delete the {fmtDate(pendingDeleteAudit.date || pendingDeleteAudit.ts)} audit from history? This cannot be undone.
              </p>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
                <button type="button"
                  onClick={() => setConfirmDelete(null)}
                  className="btn-secondary"
                  style={{ minWidth: 96 }}
                >
                  Cancel
                </button>
                <button type="button"
                  onClick={() => {
                    onDelete(pendingDeleteAudit);
                    setConfirmDelete(null);
                  }}
                  style={{
                    minWidth: 96,
                    padding: "10px 14px",
                    borderRadius: T.radius.md,
                    border: "none",
                    background: T.status.red,
                    color: "white",
                    fontSize: 12,
                    fontWeight: 800,
                    cursor: "pointer",
                  }}
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
