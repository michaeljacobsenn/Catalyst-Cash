  import { lazy,memo,Suspense,useState } from "react";
  import type { AuditRecord } from "../../types/index.js";
  import { EmptyState,Mono } from "../components.js";
  import { T } from "../constants.js";
  import { useAudit } from "../contexts/AuditContext.js";
  import { useNavigation } from "../contexts/NavigationContext.js";
  import { haptic } from "../haptics.js";
  import {
    Activity,
    CheckCircle,
    Filter,
    Plus,
    Zap
  } from "../icons";
  import { useOnlineStatus } from "../onlineStatus.js";
  import { FREE_HISTORY_LIMIT } from "../planCatalog.js";
  import { shouldShowGating } from "../subscription.js";
  import { Badge,Card } from "../ui.js";
  import { fmt,fmtLongDate } from "../utils.js";
  import { usePrivacyMode } from "../privacyDisplay.js";
  import "./DashboardTab.css";
  import AuditExportSheet from "./AuditExportSheet.js";

const LazyProPaywall = lazy(() => import("./ProPaywall.js"));

interface ToastApi {
  success?: (message: string) => void;
  error?: (message: string) => void;
  info?: (message: string) => void;
}

interface AuditTabProps {
  proEnabled?: boolean;
  privacyMode?: boolean;
  themeTick?: number;
  toast?: ToastApi;
  onDemoAudit?: () => void;
}

// ── Helpers ──
const relativeTime = d => {
  if (!d) return "";
  const timestamp = new Date(d).getTime();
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
  return `${Math.floor(days / 7)}w ago`;
};

const getMonthKey = d => {
  if (!d) return "Unknown";
  const parsed = new Date(d);
  if (Number.isNaN(parsed.getTime())) return "Unknown";
  return parsed.toLocaleDateString("en-US", { month: "long", year: "numeric" });
};

const getAuditKey = (audit: AuditRecord | null | undefined, index = 0) => {
  const ts = String(audit?.ts || "").trim();
  if (ts) return ts;
  const date = String(audit?.date || "").trim();
  if (date) return `${date}-${index}`;
  return `audit-${index}`;
};

const getAuditColor = a => {
  const raw = a.parsed?.status || "UNKNOWN";
  const m = raw.match(/^(GREEN|YELLOW|RED)/i);
  return m
    ? m[1].toUpperCase()
    : raw.toUpperCase().includes("GREEN") ? "GREEN"
    : raw.toUpperCase().includes("YELLOW") ? "YELLOW"
    : raw.toUpperCase().includes("RED") ? "RED"
    : "UNKNOWN";
};

import { getGradeLetter } from "../mathHelpers.js";

const colorFor = c =>
  c === "GREEN" ? T.status.green
  : c === "YELLOW" ? T.status.amber
  : c === "RED" ? T.status.red
  : T.text.muted;

const getTierVisibleAuditHistory = (audits: AuditRecord[] = [], proEnabled = false): AuditRecord[] => (
  proEnabled ? audits : audits.slice(0, FREE_HISTORY_LIMIT)
);

// ═══════════════════════════════════════════════════════════════
// AuditTab
// ═══════════════════════════════════════════════════════════════
export default memo(function AuditTab({ proEnabled = false, privacyMode: _privacyModeTick = false, themeTick: _themeTick = 0, toast, onDemoAudit }: AuditTabProps) {
  const privacyMode = usePrivacyMode();
  void _privacyModeTick;
  void _themeTick;
  void privacyMode;
  const online = useOnlineStatus();
  const { current, history: audits, deleteHistoryItem: onDelete, quota } = useAudit();
  const { navTo, setResultsBackTarget } = useNavigation();
  const [showPaywall, setShowPaywall] = useState(false);

  // History management state
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [selMode, setSelMode] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<string | null>(null);
  const [exportAuditRecord, setExportAuditRecord] = useState<AuditRecord | null>(null);
  const demoCtaLabel = current?.isTest ? "Load next demo" : "Load demo data";

  const visibleAudits = getTierVisibleAuditHistory(audits, proEnabled);
  const filteredAudits = statusFilter ? visibleAudits.filter(a => getAuditColor(a) === statusFilter) : visibleAudits;
  const filteredAuditKeys = filteredAudits.map((audit, index) => getAuditKey(audit, index));
  const allSel = filteredAuditKeys.length > 0 && filteredAuditKeys.every((key) => sel.has(key));
  const toggle = (auditKey: string) => {
    const next = new Set(sel);
    next.has(auditKey) ? next.delete(auditKey) : next.add(auditKey);
    setSel(next);
  };
  const toggleAll = () => setSel(allSel ? new Set() : new Set(filteredAuditKeys));
  const exitSel = () => { setSelMode(false); setSel(new Set()); setConfirmDelete(null); };
  const doExportSel = async () => {
    try {
      const { exportSelectedAudits } = await import("../auditExports.js");
      await exportSelectedAudits(filteredAudits.filter((audit, index) => sel.has(getAuditKey(audit, index))));
      exitSel();
    } catch (error) {
      toast?.error?.(error instanceof Error ? error.message : "Export failed");
    }
  };
  const handleExportCsv = async () => {
    try {
      const { exportAuditCSV } = await import("../auditExports.js");
      await exportAuditCSV(visibleAudits);
    } catch (error) {
      toast?.error?.(error instanceof Error ? error.message : "Export failed");
    }
  };
  const handleExportJson = async () => {
    try {
      const { exportAllAudits } = await import("../auditExports.js");
      await exportAllAudits(visibleAudits);
    } catch (error) {
      toast?.error?.(error instanceof Error ? error.message : "Export failed");
    }
  };

  const onRunAudit = () => { haptic.medium(); navTo("input"); };
  const onOpenHistory = () => {
    haptic.light();
    navTo("history");
  };
  const onViewResult = (a: AuditRecord | null | undefined) => {
    if (setResultsBackTarget) setResultsBackTarget("audit");
    navTo("results", a || current);
  };

  const p = current?.parsed;
  const score = p?.healthScore?.score;
  const grade = getGradeLetter(score);
  const statusColor = getAuditColor(current || {});
  const cHex = colorFor(statusColor);
  const movesDone = current?.moveChecks ? Object.values(current.moveChecks).filter(Boolean).length : 0;
  const movesTotal = p?.topMoves?.length || 0;

  // ── Remaining quota ──
  const quotaState = (quota ?? {}) as { remaining?: number | null; limit?: number | null };
  const remaining = quotaState.remaining ?? null;
  const limit = quotaState.limit ?? null;
  const auditStatusCounts = {
    green: visibleAudits.filter((audit) => getAuditColor(audit) === "GREEN").length,
    yellow: visibleAudits.filter((audit) => getAuditColor(audit) === "YELLOW").length,
    red: visibleAudits.filter((audit) => getAuditColor(audit) === "RED").length,
  };
  const pendingDeleteAudit = confirmDelete
    ? filteredAudits.find((audit, index) => getAuditKey(audit, index) === confirmDelete)
      || audits.find((audit, index) => getAuditKey(audit, index) === confirmDelete)
      || null
    : null;

  return (
    <div className="page-body" style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%" }}>
      <div style={{ width: "100%", maxWidth: 768, display: "flex", flexDirection: "column" }}>

        {showPaywall && (
          <Suspense fallback={null}>
            <LazyProPaywall onClose={() => setShowPaywall(false)} source="audit" />
          </Suspense>
        )}
        {exportAuditRecord && (
          <AuditExportSheet audit={exportAuditRecord} onClose={() => setExportAuditRecord(null)} toast={toast} />
        )}

        {/* ═══ 1. PRIMARY CTA ═══ */}
        <button type="button"
          onClick={onRunAudit}
          className="hover-btn"
          style={{
            width: "100%",
            padding: "16px",
            borderRadius: T.radius.lg,
            border: `1px solid ${T.accent.primary}40`,
            background: T.accent.primary,
            color: "#fff",
            fontSize: 15,
            fontWeight: 800,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
            boxShadow: `0 6px 24px ${T.accent.primary}40`,
            transition: "transform .2s cubic-bezier(.16,1,.3,1), opacity .2s cubic-bezier(.16,1,.3,1), background-color .2s cubic-bezier(.16,1,.3,1), border-color .2s cubic-bezier(.16,1,.3,1), color .2s cubic-bezier(.16,1,.3,1), box-shadow .2s cubic-bezier(.16,1,.3,1)",
            animation: "audit-btn-glow 3s ease-in-out infinite",
          }}
        >
          <Plus size={18} strokeWidth={2.5} />
          {online ? "Run New Audit" : "Prepare Next Audit"}
        </button>

        {!online && (
          <div style={{ marginTop: 8, textAlign: "center", fontSize: 11, color: T.text.secondary, lineHeight: 1.5 }}>
            You can still review history and stage your next audit offline. Running the audit and Ask AI resume when internet returns.
          </div>
        )}

        {/* quota + demo — contextual, directly below CTA */}
        {(remaining != null && limit != null) || typeof onDemoAudit === "function" ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 16, marginTop: 8, marginBottom: 8, flexWrap: "wrap" }}>
            {remaining != null && limit != null && (
              <span style={{ fontSize: 10, fontWeight: 600, color: T.text.dim, fontFamily: T.font.mono }}>
                {remaining} of {limit} audits remaining
              </span>
            )}
            {shouldShowGating() && !proEnabled && (
              <button type="button"
                onClick={() => { haptic.light(); setShowPaywall(true); }}
                style={{
                  padding: 0,
                  border: "none",
                  background: "transparent",
                  color: T.accent.primary,
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Upgrade to Pro for 20 audits/month →
              </button>
            )}
            {typeof onDemoAudit === "function" && (
              <button type="button"
                onClick={() => { haptic.light(); onDemoAudit(); }}
                style={{
                  padding: "6px 12px",
                  borderRadius: 999,
                  border: `1px solid ${T.border.default}`,
                  background: "transparent",
                  color: T.text.secondary,
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <Zap size={12} strokeWidth={2.2} />
                {demoCtaLabel}
              </button>
            )}
          </div>
        ) : null}

        {/* ═══ 3. LATEST AUDIT CARD ═══ */}
        {p ? (
          <section
            onClick={() => onViewResult(current)}
            style={{
              position: "relative",
              cursor: "pointer",
              padding: "18px 0",
              marginTop: 14,
              borderTop: `1px solid ${T.border.subtle}`,
              borderBottom: `1px solid ${T.border.subtle}`,
              background: "transparent",
              boxShadow: "none",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Zap size={13} color={cHex} strokeWidth={2.5} />
                <span style={{ fontSize: 11, fontWeight: 800, color: T.text.secondary, fontFamily: T.font.mono, letterSpacing: "0.04em" }}>
                  LATEST AUDIT
                </span>
              </div>
              <span style={{ fontSize: 10, color: T.text.dim, fontFamily: T.font.mono }}>
                {relativeTime(current?.date || current?.ts)} →
              </span>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              {score != null && (
                <div style={{
                  display: "flex", alignItems: "center", gap: 5,
                  padding: "4px 10px", borderRadius: 99,
                  background: `${cHex}12`, border: `1px solid ${cHex}30`,
                  flexShrink: 0,
                }}>
                  <div style={{ width: 6, height: 6, borderRadius: "50%", background: cHex }} />
                  <span style={{ fontSize: 13, fontWeight: 800, color: cHex, fontFamily: T.font.mono }}>
                    {grade} · {score}
                  </span>
                </div>
              )}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                  <span style={{
                    fontSize: 10, fontWeight: 700, color: cHex,
                    background: `${cHex}10`, border: `1px solid ${cHex}25`,
                    padding: "2px 8px", borderRadius: 99, fontFamily: T.font.mono,
                    letterSpacing: "0.04em",
                  }}>
                    {statusColor}
                  </span>
                  <span style={{ fontSize: 10, color: T.text.dim }}>{fmtLongDate(current?.date)}</span>
                </div>
                {p?.netWorth != null && (
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 2 }}>
                    <Mono size={14} weight={700} color={T.text.primary}>{fmt(p.netWorth)}</Mono>
                    <span style={{ fontSize: 9, fontWeight: 700, color: T.text.dim, letterSpacing: "0.05em" }}>NET WORTH</span>
                  </div>
                )}
                {movesTotal > 0 && (
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4 }}>
                    <div style={{ flex: 1, height: 3, background: T.bg.elevated, borderRadius: 99, overflow: "hidden" }}>
                      <div style={{
                        width: `${(movesDone / movesTotal) * 100}%`,
                        height: "100%",
                        background: cHex,
                        borderRadius: 99,
                        transition: "width 0.4s ease",
                      }} />
                    </div>
                    <span style={{ fontSize: 9, fontWeight: 700, color: T.text.dim, fontFamily: T.font.mono, whiteSpace: "nowrap" }}>
                      {movesDone}/{movesTotal} moves
                    </span>
                  </div>
                )}
              </div>
            </div>
          </section>
        ) : (
          <Card style={{ padding: "32px 20px", textAlign: "center", marginTop: 10 }}>
            <div style={{
              width: 48, height: 48, borderRadius: 16,
              background: `${T.accent.primary}15`, border: `1px solid ${T.accent.primary}25`,
              display: "flex", alignItems: "center", justifyContent: "center",
              margin: "0 auto 14px",
            }}>
              <Zap size={22} color={T.accent.primary} strokeWidth={2} />
            </div>
            <div style={{ fontSize: 15, fontWeight: 800, color: T.text.primary, marginBottom: 6 }}>No Audits Yet</div>
            <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5, maxWidth: 260, margin: "0 auto" }}>
              Run your first weekly audit to get a personalized financial health score and action plan.
            </div>
          </Card>
        )}

        <button type="button"
          onClick={onOpenHistory}
          style={{
            width: "100%",
            marginTop: 10,
            padding: "12px 14px",
            borderRadius: T.radius.md,
            border: `1px solid ${T.border.default}`,
            background: T.bg.card,
            color: T.text.primary,
            fontSize: 13,
            fontWeight: 700,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
          }}
        >
          <Activity size={15} strokeWidth={2.2} />
          Audit History
        </button>

        {/* ═══ 5. HISTORY ARCHIVE ═══ */}
        {visibleAudits.length > 0 && (
        <div style={{ marginTop: 26, display: "grid", gap: 12, paddingTop: 12, borderTop: `1px solid ${T.border.subtle}` }}>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 800, color: T.text.primary, letterSpacing: "-0.01em" }}>
                    Audit Archive
                  </div>
                  <div style={{ fontSize: 10, color: T.text.dim, fontFamily: T.font.mono, marginTop: 3, lineHeight: 1.5 }}>
                    {visibleAudits.length} audits · {visibleAudits.filter(a => !a.isTest).length} live · {visibleAudits.filter(a => a.isTest).length} test · {auditStatusCounts.yellow} warnings · {auditStatusCounts.red} failures
                  </div>
                </div>

              <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0, flexWrap: "wrap", justifyContent: "flex-end" }}>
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
                    }}
                  >
                    Export {sel.size}
                  </button>
                )}
                <button type="button"
                  onClick={() => { setSelMode(!selMode); setSel(new Set()); setConfirmDelete(null); }}
                  title="Select audits"
                  style={{
                    padding: 0,
                    border: "none",
                    background: "transparent",
                    color: selMode ? T.accent.primary : T.text.dim,
                    cursor: "pointer",
                    fontSize: 11,
                    fontWeight: 700,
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
                  }}
                >
                  CSV
                </button>
                <button type="button"
                  onClick={() => void handleExportJson()}
                  title="Export JSON"
                  style={{
                    padding: 0,
                    border: "none",
                    background: "transparent",
                    color: T.text.dim,
                    cursor: "pointer",
                    fontSize: 11,
                    fontWeight: 700,
                  }}
                >
                  JSON
                </button>
              </div>
            </div>

            {/* Select All bar */}
            {selMode && visibleAudits.length > 0 && (
              <div
                onClick={toggleAll}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "8px 10px",
                  marginBottom: 12,
                  borderRadius: 10,
                  background: `${T.bg.elevated}D0`,
                  cursor: "pointer",
                  border: `1px solid ${T.border.subtle}`,
                }}
              >
                <div
                  style={{
                    width: 16,
                    height: 16,
                    borderRadius: 4,
                    flexShrink: 0,
                    border: `2px solid ${allSel ? "transparent" : T.text.dim}`,
                    background: allSel ? T.accent.primary : "transparent",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {allSel && <CheckCircle size={10} color={T.bg.base} strokeWidth={3} />}
                </div>
                <span style={{ fontSize: 10, fontWeight: 700, color: T.text.secondary }}>
                  {allSel ? "Deselect all" : "Select all"}
                </span>
                {sel.size > 0 && (
                  <Mono size={9} color={T.accent.primary} style={{ marginLeft: "auto" }}>
                    {sel.size} selected
                  </Mono>
                )}
              </div>
            )}

            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              {[null, "GREEN", "YELLOW", "RED"].map((f) => {
                const active = statusFilter === f;
                const label = f === "YELLOW" ? "Warnings" : f === "RED" ? "Failures" : f === "GREEN" ? "Green" : "All";
                const c = colorFor(f);
                const count = f ? visibleAudits.filter((a) => getAuditColor(a) === f).length : visibleAudits.length;
                return (
                  <button type="button"
                    key={label}
                    onClick={() => {
                      setStatusFilter(f);
                      setSel(new Set());
                      setConfirmDelete(null);
                    }}
                    style={{
                      padding: 0,
                      fontSize: 10,
                      fontWeight: 800,
                      border: "none",
                      background: "transparent",
                      color: active ? c : T.text.dim,
                      cursor: "pointer",
                      fontFamily: T.font.mono,
                      letterSpacing: "0.02em",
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
          </div>

          {filteredAudits.length === 0 && visibleAudits.length > 0 ? (
            <EmptyState icon={Filter} title={`No ${statusFilter} Audits`} message="Try a different filter or run a new audit." />
          ) : visibleAudits.length === 0 ? null : (
            <div style={{ display: "grid", gap: 8 }}>
              {(() => {
                let lastMonth: string | null = null;
                return filteredAudits.map((a, i) => {
                  const monthKey = getMonthKey(a.date || a.ts);
                  const showMonthHeader = monthKey !== lastMonth;
                  lastMonth = monthKey;
                  const auditKey = getAuditKey(a, i);
                  const auditColor = getAuditColor(a);
                  const cardHex = colorFor(auditColor);
                  const scoreValue = a.parsed?.healthScore?.score;
                  const gradeLabel = scoreValue != null ? getGradeLetter(scoreValue) : null;
                  const debtTotal = (a.form?.debts ?? []).reduce((sum, debt) => sum + (Number(debt.balance) || 0), 0);
                  const checkingVal = a.form?.checking != null ? Number(a.form.checking) || 0 : null;

                  return (
                    <div key={auditKey}>
                      {showMonthHeader && (
                        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: i > 0 ? 8 : 0, marginBottom: 6 }}>
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 800,
                              color: T.text.dim,
                              fontFamily: T.font.mono,
                              letterSpacing: "0.05em",
                              textTransform: "uppercase",
                            }}
                          >
                            {monthKey}
                          </span>
                          <div style={{ flex: 1, height: 1, background: T.border.subtle }} />
                        </div>
                      )}
                      <div
                        onClick={selMode ? () => toggle(auditKey) : () => onViewResult(a)}
                        style={{
                          padding: "12px 0",
                          cursor: "pointer",
                          borderBottom: `1px solid ${T.border.subtle}`,
                          background: sel.has(auditKey) ? `${T.accent.primary}08` : "transparent",
                          transition: "transform 0.2s ease, opacity 0.2s ease, background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease, box-shadow 0.2s ease",
                        }}
                      >
                          <div style={{ display: "grid", gap: 6 }}>
                            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}>
                              <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                                {selMode && (
                                  <div
                                    style={{
                                      width: 18,
                                      height: 18,
                                      borderRadius: 5,
                                      border: `2px solid ${sel.has(auditKey) ? "transparent" : T.text.dim}`,
                                      background: sel.has(auditKey) ? T.accent.primary : "transparent",
                                      display: "flex",
                                      alignItems: "center",
                                      justifyContent: "center",
                                      flexShrink: 0,
                                    }}
                                  >
                                    {sel.has(auditKey) && <CheckCircle size={11} color={T.bg.base} strokeWidth={3} />}
                                  </div>
                                )}
                                <span style={{ color: cardHex, fontSize: 13, fontWeight: 900, fontFamily: T.font.mono, flexShrink: 0 }}>
                                  {scoreValue != null ? `${gradeLabel}` : auditColor.slice(0, 3)}
                                </span>
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ display: "flex", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
                                    <span style={{ fontSize: 15, fontWeight: 800, color: T.text.primary, letterSpacing: "-0.01em" }}>
                                      {fmtLongDate(a.date)}
                                    </span>
                                    {a.isTest && <Badge variant="amber">TEST</Badge>}
                                  </div>
                                  <div style={{ fontSize: 10, color: T.text.dim, fontFamily: T.font.mono, marginTop: 1 }}>
                                    {relativeTime(a.date || a.ts)}
                                    {scoreValue != null && ` · ${scoreValue} pts`}
                                  </div>
                                </div>
                              </div>

                              {!selMode && (
                                <div style={{ display: "flex", alignItems: "center", gap: 12, flexShrink: 0 }}>
                                  <button type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setExportAuditRecord(a);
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
                                    onClick={(e) => {
                                      e.stopPropagation();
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

                            {/* Row 2: Inline metrics */}
                            {(checkingVal != null || debtTotal > 0 || a.parsed?.netWorth != null) && (
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 12,
                                  fontSize: 11,
                                  fontFamily: T.font.mono,
                                  fontWeight: 700,
                                }}
                              >
                                {a.parsed?.netWorth != null && (
                                  <span style={{ color: T.text.secondary }}>
                                    <span style={{ color: T.text.dim, fontSize: 9, letterSpacing: "0.04em" }}>NW </span>
                                    {fmt(a.parsed.netWorth)}
                                  </span>
                                )}
                                {checkingVal != null && (
                                  <span style={{ color: T.text.secondary }}>
                                    <span style={{ color: T.accent.emerald, fontSize: 9, letterSpacing: "0.04em" }}>CHK </span>
                                    {fmt(checkingVal)}
                                  </span>
                                )}
                                {debtTotal > 0 && (
                                  <span style={{ color: T.status.red }}>
                                    <span style={{ fontSize: 9, letterSpacing: "0.04em" }}>DEBT </span>
                                    {fmt(debtTotal)}
                                  </span>
                                )}
                              </div>
                            )}

                            {/* subtitle omitted — noisy at list density */}
                          </div>
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          )}
        </div>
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
                Delete the {fmtLongDate(pendingDeleteAudit.date)} audit from history? This cannot be undone.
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

        {/* AI Disclaimer */}
        <p style={{ fontSize: 9, color: T.text.muted, textAlign: "center", marginTop: 20, lineHeight: 1.5, opacity: 0.6 }}>
          AI-generated educational content only · Not professional financial advice
        </p>
      </div>
    </div>
  );
});
