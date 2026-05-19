  import {
    lazy,
    memo,
    Suspense,
    useState,
    type ChangeEvent,
    type CSSProperties,
    type MouseEvent,
    type ReactNode,
  } from "react";
  import { EmptyState as UIEmptyState,Mono as UIMono } from "../components.js";
  import { T } from "../constants.js";
  import { haptic } from "../haptics.js";
  import { ArrowLeft,Calendar,CheckCircle,Edit3,FileText,Filter,Plus,type LucideIcon } from "../icons";
  import { FREE_HISTORY_LIMIT } from "../planCatalog.js";
  import { vaultColorAlpha, vaultIconTileStyle, vaultSectionFrameStyle } from "../portfolio/vaultHeaderStyles.js";
  import { shouldShowGating } from "../subscription.js";
  import { Badge as UIBadge } from "../ui.js";
  import { fmt,fmtDate } from "../utils.js";
  import AuditExportSheet from "./AuditExportSheet.js";

  import type { AuditFormDebt,AuditFormInvestment,AuditRecord } from "../../types/index.js";
  import { useAudit } from "../contexts/AuditContext.js";
  import { useNavigation } from "../contexts/NavigationContext.js";

const LazyProPaywall = lazy(() => import("./ProPaywall.js"));

type AuditStatusFilter = "GREEN" | "YELLOW" | "RED" | null;

interface ToastApi {
  error: (message: string) => void;
}

interface HistoryTabProps {
  toast: ToastApi;
  proEnabled?: boolean;
  themeTick?: number;
}

interface NavigationApi {
  tab?: string;
  navTo: (tab: string, viewState?: AuditRecord | null) => void;
  setResultsBackTarget?: ((target: string | null) => void) | undefined;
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

const relativeTime = (dateValue: string | null | undefined): string => {
  if (!dateValue) return "";
  const timestamp = new Date(dateValue).getTime();
  if (!Number.isFinite(timestamp)) return "";
  const diff = Math.max(0, Date.now() - timestamp);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  return `${weeks}w ago`;
};

const getMonthKey = (dateValue: string | null | undefined): string => {
  if (!dateValue) return "Unknown";
  const parsed = new Date(dateValue);
  if (Number.isNaN(parsed.getTime())) return "Unknown";
  return parsed.toLocaleDateString("en-US", { month: "long", year: "numeric" });
};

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

export const getTierVisibleAuditHistory = (audits: AuditRecord[] = [], proEnabled = false): AuditRecord[] => (
  proEnabled ? audits : audits.slice(0, FREE_HISTORY_LIMIT)
);

const HistoryOverviewCard = ({ audits }: { audits: AuditRecord[] }) => {
  if (audits.length === 0) return null;

  const scoredAudits = audits.filter(a => a?.parsed?.healthScore?.score != null).slice(0, 8);
  const scores = scoredAudits.map(a => a.parsed?.healthScore?.score as number).reverse();
  const latestScoredAudit = scoredAudits[0] || null;
  const latestScore = latestScoredAudit?.parsed?.healthScore?.score ?? null;
  const previousScore = scoredAudits[1]?.parsed?.healthScore?.score ?? null;
  const latestGrade = latestScore != null ? getGradeLetter(latestScore) : null;
  const avgScore = scores.length > 0 ? Math.round(scores.reduce((sum, value) => sum + value, 0) / scores.length) : null;
  const delta = latestScore != null && previousScore != null ? latestScore - previousScore : null;
  const trendColor = delta == null ? T.accent.primary : delta >= 0 ? T.status.green : T.status.red;

  return (
    <div
      style={{
        marginBottom: 16,
        paddingBottom: 14,
        borderBottom: `1px solid ${T.border.subtle}`,
        display: "grid",
        gap: 8,
      }}
    >
      <div style={{ fontSize: 11, fontWeight: 800, color: T.text.secondary, fontFamily: T.font.mono, letterSpacing: "0.04em" }}>
        HEALTH TREND
      </div>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 14, flexWrap: "wrap" }}>
        <div style={{ fontSize: 18, fontWeight: 900, color: T.text.primary, letterSpacing: "-0.03em" }}>
          {latestScore != null ? `${latestGrade} · ${latestScore}` : "Trend pending"}
        </div>
        <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.45 }}>
          {latestScoredAudit ? `${relativeTime(latestScoredAudit.date || latestScoredAudit.ts)} latest` : "No score yet"}
          {avgScore != null ? ` · ${avgScore} average` : ""}
          {delta != null ? ` · ${delta >= 0 ? "+" : ""}${delta} vs last` : ""}
          {` · ${audits.length} stored`}
        </div>
      </div>
      <div style={{ fontSize: 11, color: trendColor, lineHeight: 1.45 }}>
        {delta == null
          ? "Run one more scored audit to unlock movement."
          : `${delta >= 0 ? "Up" : "Down"} ${Math.abs(delta)} point${Math.abs(delta) === 1 ? "" : "s"} from the prior audit.`}
      </div>
    </div>
  );
};

export default memo(function HistoryTab({ toast, proEnabled = false, themeTick: _themeTick = 0 }: HistoryTabProps) {
  void _themeTick;
  const { history: audits, deleteHistoryItem: onDelete, handleManualImport } = useAudit();
  const { navTo, setResultsBackTarget } = useNavigation() as NavigationApi;
  const archiveAccent = T.accent.settingsRow || T.status.blue;

  const onSelect = (audit: AuditRecord): void => {
    if (setResultsBackTarget) setResultsBackTarget("history");
    navTo("results", audit);
  };

  const [sel, setSel] = useState<Set<string>>(new Set());
  const [selMode, setSelMode] = useState<boolean>(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [showManualPaste, setShowManualPaste] = useState<boolean>(false);
  const [manualPasteText, setManualPasteText] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<AuditStatusFilter>(null);
  const [showPaywall, setShowPaywall] = useState<boolean>(false);
  const [exportAuditRecord, setExportAuditRecord] = useState<AuditRecord | null>(null);

  const visibleAudits = getTierVisibleAuditHistory(audits, proEnabled);
  const filteredAudits = statusFilter ? visibleAudits.filter((audit) => getAuditColor(audit) === statusFilter) : visibleAudits;
  const filteredAuditKeys = filteredAudits.map((audit, index) => getAuditKey(audit, index));
  const allSel = filteredAuditKeys.length > 0 && filteredAuditKeys.every((auditKey) => sel.has(auditKey));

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
  };

  const doExportSel = async (): Promise<void> => {
    try {
      const { exportSelectedAudits } = await import("../auditExports.js");
      await exportSelectedAudits(filteredAudits.filter((audit, index) => sel.has(getAuditKey(audit, index))));
      exitSel();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Export failed");
    }
  };
  const handleExportCsv = async (): Promise<void> => {
    try {
      const { exportAuditCSV } = await import("../auditExports.js");
      await exportAuditCSV(visibleAudits);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Export failed");
    }
  };
  const handleExportJson = async (): Promise<void> => {
    try {
      const { exportAllAudits } = await import("../auditExports.js");
      await exportAllAudits(visibleAudits);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Export failed");
    }
  };
  const pendingDeleteAudit = confirmDelete
    ? filteredAudits.find((audit, index) => getAuditKey(audit, index) === confirmDelete)
      || audits.find((audit, index) => getAuditKey(audit, index) === confirmDelete)
      || null
    : null;
  const auditStatusCounts = {
    green: visibleAudits.filter((audit) => getAuditColor(audit) === "GREEN").length,
    yellow: visibleAudits.filter((audit) => getAuditColor(audit) === "YELLOW").length,
    red: visibleAudits.filter((audit) => getAuditColor(audit) === "RED").length,
  };

  return (
    <div
      className="safe-scroll-body safe-bottom page-body"
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        width: "100%",
        paddingTop: "calc(env(safe-area-inset-top, 0px) + 10px)",
        ["--page-bottom-clearance" as string]: "calc(env(safe-area-inset-bottom, 0px) + 112px)",
      }}
    >
      <div style={{ width: "100%", maxWidth: 768, display: "flex", flexDirection: "column" }}>
        {shouldShowGating() && !proEnabled && (
          <button type="button"
            onClick={() => setShowPaywall(true)}
            style={{
              alignSelf: "flex-start",
              marginBottom: 10,
              padding: 0,
              border: "none",
              background: "transparent",
              color: T.accent.primary,
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Upgrade to Pro for full audit history →
          </button>
        )}
        {showPaywall && (
          <Suspense fallback={null}>
            <TypedLazyProPaywall onClose={() => setShowPaywall(false)} source="history" />
          </Suspense>
        )}
        {exportAuditRecord && (
          <AuditExportSheet audit={exportAuditRecord} onClose={() => setExportAuditRecord(null)} toast={toast} />
        )}
        <div style={{ paddingTop: 6, paddingBottom: 12, display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 12, minWidth: 0 }}>
            <button type="button"
              onClick={() => navTo("audit")}
              aria-label="Back"
              style={{
                width: 44,
                height: 44,
                borderRadius: 16,
                background: T.bg.elevated,
                border: `1px solid ${T.border.subtle}`,
                color: T.text.primary,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              <ArrowLeft size={18} strokeWidth={2.4} />
            </button>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 10, fontWeight: 800, color: T.accent.primary, fontFamily: T.font.mono, letterSpacing: "0.08em", marginBottom: 4 }}>
                AUDIT HISTORY
              </div>
              <h1 style={{ fontSize: 28, fontWeight: 850, margin: 0, letterSpacing: "-0.04em", lineHeight: 1.02 }}>Briefing Archive</h1>
              <p style={{ margin: "8px 0 0", fontSize: 13, color: T.text.secondary, lineHeight: 1.55, maxWidth: 500 }}>
                Review how the system has changed over time, keep the useful briefings, and export or clean the archive when needed.
              </p>
            </div>
          </div>
          <Mono size={11} color={T.text.dim} style={{ display: "block", marginTop: 4, flexShrink: 0 }}>
            {!proEnabled && audits.length > visibleAudits.length
              ? `${visibleAudits.length} shown · ${audits.length} stored`
              : `${audits.length} stored`}
          </Mono>
        </div>

        <HistoryOverviewCard audits={visibleAudits} />

        <div style={{ marginBottom: 16, ...vaultSectionFrameStyle() }}>
          <div
            style={{
              minHeight: 76,
              padding: "14px 12px",
              display: "grid",
              gridTemplateColumns: "34px minmax(0, 1fr) auto",
              alignItems: "center",
              gap: 8,
              borderBottom: `1px solid ${T.border.subtle}`,
            }}
          >
            <div style={vaultIconTileStyle(archiveAccent)}>
              <FileText size={14} color={archiveAccent} />
            </div>
            <div style={{ minWidth: 0, display: "grid", gap: 6 }}>
              <h2 style={{ margin: 0, fontSize: 16.5, fontWeight: 850, color: T.text.prominent || T.text.primary, letterSpacing: 0, lineHeight: 1.12 }}>
                Archive Tools
              </h2>
              <span
                style={{
                  justifySelf: "start",
                  height: 24,
                  padding: "0 9px",
                  borderRadius: 999,
                  border: `1px solid ${T._mode === "light" ? T.border.subtle : vaultColorAlpha(archiveAccent, "30")}`,
                  background: T._mode === "light" ? T.bg.surface : vaultColorAlpha(archiveAccent, "12"),
                  color: T._mode === "light" ? T.text.dim : archiveAccent,
                  display: "inline-flex",
                  alignItems: "center",
                  fontFamily: T.font.mono,
                  fontSize: 10,
                  fontWeight: 800,
                  lineHeight: 1,
                  whiteSpace: "nowrap",
                }}
              >
                Import and export
              </span>
            </div>
            {visibleAudits.length > 0 && (
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", justifyContent: "flex-end" }}>
                {selMode && sel.size > 0 && (
                  <button type="button"
                    onClick={() => void doExportSel()}
                    style={{
                      padding: 0,
                      border: "none",
                      background: "transparent",
                      color: T.accent.primary,
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: "pointer",
                      transition: "transform .2s ease, opacity .2s ease, background-color .2s ease, border-color .2s ease, color .2s ease, box-shadow .2s ease",
                    }}
                  >
                    Export {sel.size}
                  </button>
                )}
                <button type="button"
                  onClick={() => {
                    setSelMode(!selMode);
                    setSel(new Set());
                    setConfirmDelete(null);
                  }}
                  style={{
                    padding: 0,
                    border: "none",
                    background: "transparent",
                    color: selMode ? T.accent.primary : T.text.dim,
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: "pointer",
                    transition: "transform .2s ease, opacity .2s ease, background-color .2s ease, border-color .2s ease, color .2s ease, box-shadow .2s ease",
                  }}
                >
                  {selMode ? "Cancel selection" : "Select"}
                </button>
                <button type="button"
                  onClick={() => void handleExportCsv()}
                  title="Export CSV"
                  style={{
                    padding: 0,
                    border: "none",
                    background: "transparent",
                    color: T.text.dim,
                    cursor: "pointer",
                    fontSize: 11,
                    fontWeight: 700,
                    transition: "transform .2s ease, opacity .2s ease, background-color .2s ease, border-color .2s ease, color .2s ease, box-shadow .2s ease",
                  }}
                >
                  CSV
                </button>
                <button type="button"
                  onClick={() => void handleExportJson()}
                  title="Export All JSON"
                  style={{
                    padding: 0,
                    border: "none",
                    background: "transparent",
                    color: T.text.dim,
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: "pointer",
                    transition: "transform .2s ease, opacity .2s ease, background-color .2s ease, border-color .2s ease, color .2s ease, box-shadow .2s ease",
                  }}
                >
                  JSON
                </button>
              </div>
            )}
          </div>

          <div style={{ padding: "0 12px" }}>
          <div style={{ display: "flex", gap: 10, marginBottom: showManualPaste ? 10 : 0 }}>
            <button type="button"
              onClick={async () => {
                try {
                  const txt = await navigator.clipboard.readText();
                  if (!txt || txt.trim() === "") throw new Error("Empty clipboard");
                  void handleManualImport(txt);
                } catch {
                  toast.error("Could not auto-read clipboard. Please paste manually.");
                  setShowManualPaste(true);
                }
              }}
              style={{
                flex: 1,
                padding: "14px 0",
                borderRadius: 0,
                border: "none",
                borderBottom: `1px solid ${T.border.subtle}`,
                background: "transparent",
                color: archiveAccent,
                fontSize: 13,
                fontWeight: 700,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                transition: "transform .2s ease, opacity .2s ease, background-color .2s ease, border-color .2s ease, color .2s ease, box-shadow .2s ease",
              }}
            >
              <Plus size={16} strokeWidth={2.5} /> Paste & Import AI Result
            </button>
            <button type="button"
              onClick={() => setShowManualPaste(!showManualPaste)}
              style={{
                width: 54,
                borderRadius: 0,
                border: "none",
                borderBottom: `1px solid ${T.border.subtle}`,
                background: "transparent",
                color: showManualPaste ? archiveAccent : T.text.dim,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                transition: "transform .2s ease, opacity .2s ease, background-color .2s ease, border-color .2s ease, color .2s ease, box-shadow .2s ease",
              }}
            >
              <Edit3 size={18} />
            </button>
          </div>

          {showManualPaste && (
            <div style={{ marginTop: 10 }}>
              <textarea
                value={manualPasteText}
                onChange={(event: ChangeEvent<HTMLTextAreaElement>) => setManualPasteText(event.target.value)}
                placeholder="Paste the AI response here (entire response)"
                style={{
                  width: "100%",
                  height: 140,
                  padding: "12px",
                  borderRadius: T.radius.md,
                  border: `1px solid ${T.border.default}`,
                  background: T.bg.card,
                  color: T.text.primary,
                  fontSize: 13,
                  fontFamily: T.font.mono,
                  marginBottom: 8,
                  resize: "none",
                  lineHeight: 1.4,
                }}
              />
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button"
                  onClick={() => {
                    if (manualPasteText.trim()) {
                      void handleManualImport(manualPasteText);
                      setShowManualPaste(false);
                      setManualPasteText("");
                    } else {
                      toast.error("Text is empty");
                    }
                  }}
                  style={{
                    flex: 1,
                    padding: "12px",
                    borderRadius: T.radius.md,
                    background: archiveAccent,
                    color: "white",
                    fontWeight: 700,
                    fontSize: 13,
                    cursor: "pointer",
                    border: "none",
                  }}
                >
                  Import Text
                </button>
                <button type="button"
                  onClick={() => {
                    setShowManualPaste(false);
                    setManualPasteText("");
                  }}
                  className="btn-secondary"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {selMode && visibleAudits.length > 0 && (
            <div
              onClick={toggleAll}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "10px 14px",
                marginTop: 12,
                borderRadius: T.radius.md,
                background: T.bg.card,
                cursor: "pointer",
                border: `1px solid ${T.border.subtle}`,
              }}
            >
              <div
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 5,
                  flexShrink: 0,
                  border: `2px solid ${allSel ? "transparent" : T.text.dim}`,
                  background: allSel ? T.accent.primary : "transparent",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  transition: "transform .2s, opacity .2s, background-color .2s, border-color .2s, color .2s, box-shadow .2s",
                }}
              >
                {allSel && <CheckCircle size={11} color={T.bg.base} strokeWidth={3} />}
              </div>
              <span style={{ fontSize: 11, fontWeight: 600, color: T.text.secondary }}>
                {allSel ? "Deselect All" : "Select All"}
              </span>
              {sel.size > 0 && (
                <Mono size={10} color={T.accent.primary} style={{ marginLeft: "auto" }}>
                  {sel.size} selected
                </Mono>
              )}
            </div>
          )}

          {visibleAudits.length > 0 && (
            <div style={{ display: "flex", gap: 12, marginTop: 12, flexWrap: "wrap" }}>
              {STATUS_FILTERS.map((filterValue) => {
                const active = statusFilter === filterValue;
                const label =
                  filterValue === "YELLOW"
                    ? "Warnings"
                    : filterValue === "RED"
                      ? "Failures"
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
          {visibleAudits.length > 0 && (
            <div style={{ marginTop: 10, fontSize: 10, color: T.text.dim, fontFamily: T.font.mono, lineHeight: 1.5 }}>
              {visibleAudits.length} audits · {visibleAudits.filter((audit) => !audit.isTest).length} live · {visibleAudits.filter((audit) => audit.isTest).length} test · {auditStatusCounts.yellow} warnings · {auditStatusCounts.red} failures
            </div>
          )}
          </div>
        </div>

        {filteredAudits.length === 0 && visibleAudits.length > 0 ? (
          <div style={{ marginBottom: 16, ...vaultSectionFrameStyle() }}>
            <EmptyState accent={false} icon={Filter} title={`No ${statusFilter} Audits`} message="Try a different filter or run a new audit." />
          </div>
        ) : visibleAudits.length === 0 ? (
          <div style={{ marginBottom: 16, ...vaultSectionFrameStyle() }}>
            <EmptyState
              accent={false}
              icon={Calendar}
              title="No Audits Yet"
              message="Import an AI result or run a new audit to start the archive."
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
                            <span
                              style={{
                                width: 16,
                                height: 16,
                                borderRadius: 4,
                                flexShrink: 0,
                                border: `2px solid ${sel.has(auditKey) ? "transparent" : T.text.dim}`,
                                background: sel.has(auditKey) ? T.accent.primary : "transparent",
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              {sel.has(auditKey) && <CheckCircle size={10} color={T.bg.base} strokeWidth={3} />}
                            </span>
                          )}
                          {audit.parsed?.healthScore?.score != null && (() => {
                            const score = audit.parsed.healthScore.score;
                            const grade = getGradeLetter(score);
                            const scoreColor = score >= 80 ? T.status.green : score >= 60 ? T.status.amber : T.status.red;
                            return (
                              <span style={{ fontSize: 14, fontWeight: 900, color: scoreColor, fontFamily: T.font.mono }}>
                                {grade}
                              </span>
                            );
                          })()}
                          <span style={{ fontSize: 16, fontWeight: 800, color: T.text.primary, letterSpacing: "-0.01em" }}>
                            {fmtDate(audit.date || audit.ts)}
                          </span>
                          {audit.isTest && (
                            <Badge variant="amber" style={{ padding: "3px 6px" }}>
                              TEST
                            </Badge>
                          )}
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
                boxShadow: T.shadow.lg,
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
