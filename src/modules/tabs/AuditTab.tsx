  import { lazy,memo,Suspense,useState } from "react";
  import type { AuditRecord } from "../../types/index.js";
  import { EmptyState } from "../components.js";
  import EmptyStateTopAnchor, { EMPTY_STATE_ACTION_MIN_WIDTH, EMPTY_STATE_FLUSH_TOP_PADDING, EMPTY_STATE_STAGE_MAX_WIDTH, EmptyStateProBannerFrame } from "../components/EmptyStateTopAnchor.js";
  import { T } from "../constants.js";
  import { useAudit } from "../contexts/AuditContext.js";
  import { useNavigation } from "../contexts/NavigationContext.js";
  import { haptic } from "../haptics.js";
  import {
    Activity,
    ArrowRight,
    Plus,
    Trash2,
    Zap
  } from "../icons";
  import { useOnlineStatus } from "../onlineStatus.js";
  import { FREE_HISTORY_LIMIT } from "../planCatalog.js";
  import { SECTION_TONES, sectionOpenStyle } from "../sectionFrame.js";
  import { shouldShowGating } from "../subscription.js";
  import { Badge } from "../ui.js";
  import { fmt,fmtLongDate } from "../utils.js";
  import { usePrivacyMode } from "../privacyDisplay.js";
  import "./DashboardTab.css";
  import ProBanner from "./ProBanner.js";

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

const getAuditSortTime = (audit: AuditRecord | null | undefined): number => {
  const timestamp = new Date(audit?.date || audit?.ts || "").getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
};

const sortAuditsNewestFirst = (audits: AuditRecord[] = []): AuditRecord[] => (
  [...audits].sort((left, right) => getAuditSortTime(right) - getAuditSortTime(left))
);

const getTierVisibleAuditHistory = (audits: AuditRecord[] = [], proEnabled = false): AuditRecord[] => (
  proEnabled ? sortAuditsNewestFirst(audits) : sortAuditsNewestFirst(audits).slice(0, FREE_HISTORY_LIMIT)
);

// ═══════════════════════════════════════════════════════════════
// AuditTab
// ═══════════════════════════════════════════════════════════════
export default memo(function AuditTab({ proEnabled = false, privacyMode: _privacyModeTick = false, themeTick: _themeTick = 0, toast, onDemoAudit }: AuditTabProps) {
  const privacyMode = usePrivacyMode();
  void _privacyModeTick;
  void _themeTick;
  void privacyMode;
  void toast;
  const online = useOnlineStatus();
  const { current, history: audits, deleteHistoryItem: onDelete, quota } = useAudit();
  const { navTo, setResultsBackTarget } = useNavigation();
  const [showPaywall, setShowPaywall] = useState(false);
  const [pendingDeleteAudit, setPendingDeleteAudit] = useState<AuditRecord | null>(null);
  const demoCtaLabel = current?.isTest ? "Load next demo" : "Load demo data";

  const visibleAudits = getTierVisibleAuditHistory(audits, proEnabled);
  const previewAudits = visibleAudits.slice(0, 3);
  const hasAudits = visibleAudits.length > 0;
  const showFirstRun = !hasAudits;
  const showProUpsell = shouldShowGating() && !proEnabled;

  const onRunAudit = () => { haptic.medium(); navTo("input"); };
  const onOpenHistory = () => {
    haptic.light();
    navTo("history");
  };
  const onViewResult = (a: AuditRecord | null | undefined) => {
    if (setResultsBackTarget) setResultsBackTarget("audit");
    navTo("results", a || current);
  };

  // ── Remaining quota ──
  const quotaState = (quota ?? {}) as { remaining?: number | null; limit?: number | null };
  const remaining = quotaState.remaining ?? null;
  const limit = quotaState.limit ?? null;
  const liveAuditCount = visibleAudits.filter((audit) => !audit.isTest).length;
  const testAuditCount = visibleAudits.length - liveAuditCount;

  return (
    <div className="page-body" style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%", flex: 1, minHeight: 0 }}>
      <div style={{ width: "100%", maxWidth: showFirstRun ? EMPTY_STATE_STAGE_MAX_WIDTH : 768, display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>

        {showPaywall && (
          <Suspense fallback={null}>
            <LazyProPaywall onClose={() => setShowPaywall(false)} source="audit" />
          </Suspense>
        )}
        {showFirstRun ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 0, flex: 1, minHeight: 0 }}>
            {showProUpsell && (
              <EmptyStateProBannerFrame>
                <ProBanner
                  compact
                  onUpgrade={() => setShowPaywall(true)}
                  label="Weekly Briefing Pro"
                  sublabel="20 audits/month, broader coverage, and a deeper retained archive"
                />
              </EmptyStateProBannerFrame>
            )}

            <EmptyStateTopAnchor>
                <EmptyState
                  icon={Zap}
                  variant="firstUse"
                  glowTone="purple"
                  iconFrame={false}
                  topPadding={EMPTY_STATE_FLUSH_TOP_PADDING}
                  title="No Audits Yet"
                  description="Your first briefing becomes the baseline for future trend reads."
                  action={(
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 9 }}>
                      <button type="button"
                        onClick={onRunAudit}
                        className="hover-btn"
                        style={{
                          minHeight: 44,
                          height: 44,
                          minWidth: EMPTY_STATE_ACTION_MIN_WIDTH,
                          padding: "0 18px",
                          borderRadius: 20,
                          border: `1px solid ${SECTION_TONES.primary}46`,
                          background: T.accent.gradient,
                          color: "#fff",
                          fontSize: 13,
                          fontWeight: 900,
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 10,
                          width: "auto",
                          maxWidth: "100%",
                          boxShadow: `0 12px 28px ${T.accent.primary}24`,
                          transition: "transform .2s cubic-bezier(.16,1,.3,1), opacity .2s cubic-bezier(.16,1,.3,1), background-color .2s cubic-bezier(.16,1,.3,1), border-color .2s cubic-bezier(.16,1,.3,1), color .2s cubic-bezier(.16,1,.3,1), box-shadow .2s cubic-bezier(.16,1,.3,1)",
                        }}
                      >
                        <Plus size={17} strokeWidth={2.5} />
                        {online ? "Run New Audit" : "Prepare Next Audit"}
                      </button>

                      {typeof onDemoAudit === "function" && (
                        <button
                          type="button"
                          onClick={() => { haptic.light(); onDemoAudit(); }}
                          className="hover-btn"
                          style={{
                            padding: 0,
                            borderRadius: 0,
                            border: "none",
                            borderBottom: `1px solid ${T.accent.primary}66`,
                            background: "transparent",
                            color: T.accent.primary,
                            fontSize: 10.5,
                            fontWeight: 800,
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: 5,
                            whiteSpace: "nowrap",
                          }}
                        >
                          <Zap size={12} strokeWidth={2.2} />
                          {demoCtaLabel}
                        </button>
                      )}

                      {(remaining != null && limit != null) || !online ? (
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 10, flexWrap: "wrap", textAlign: "center" }}>
                          {remaining != null && limit != null && (
                            <span style={{ fontSize: 10, fontWeight: 700, color: T.text.dim, fontFamily: T.font.mono }}>
                              {remaining} of {limit} audits remaining
                            </span>
                          )}
                          {!online && (
                            <span style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.5 }}>
                              Offline: review history now; running the audit resumes when internet returns.
                            </span>
                          )}
                        </div>
                      ) : null}
                    </div>
                  )}
                />
            </EmptyStateTopAnchor>
          </div>
        ) : (
          <>
            {/* ═══ 1. PRIMARY CTA ═══ */}
            <button type="button"
              onClick={onRunAudit}
              className="hover-btn"
              style={{
                width: "100%",
                padding: "14px 16px",
                borderRadius: T.radius.lg,
                border: `1px solid ${SECTION_TONES.primary}42`,
                background: T.accent.gradient,
                color: "#fff",
                fontSize: 14,
                fontWeight: 900,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                boxShadow: `0 12px 28px ${T.accent.primary}24`,
                transition: "transform .2s cubic-bezier(.16,1,.3,1), opacity .2s cubic-bezier(.16,1,.3,1), background-color .2s cubic-bezier(.16,1,.3,1), border-color .2s cubic-bezier(.16,1,.3,1), color .2s cubic-bezier(.16,1,.3,1), box-shadow .2s cubic-bezier(.16,1,.3,1)",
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

            {(remaining != null && limit != null) || typeof onDemoAudit === "function" ? (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 16, marginTop: 8, marginBottom: 8, flexWrap: "wrap" }}>
                {remaining != null && limit != null && (
                  <span style={{ fontSize: 10, fontWeight: 600, color: T.text.dim, fontFamily: T.font.mono }}>
                    {remaining} of {limit} audits remaining
                  </span>
                )}
                {typeof onDemoAudit === "function" && (
                  <button type="button"
                    onClick={() => { haptic.light(); onDemoAudit(); }}
                    style={{
                      padding: "6px 12px",
                      borderRadius: 999,
                      border: `1px solid ${T.accent.primary}28`,
                      background: "transparent",
                      color: T.accent.primary,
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

            <button type="button"
              onClick={onOpenHistory}
              style={{
                width: "100%",
                marginTop: 10,
                padding: "12px 14px",
                borderRadius: T.radius.md,
                border: `1px solid ${T.border.default}`,
                background: T.bg.surface,
                color: T.text.primary,
                fontSize: 13,
                fontWeight: 700,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                boxShadow: "none",
              }}
            >
              <Activity size={15} strokeWidth={2.2} />
              Audit History
            </button>

            {/* ═══ 5. HISTORY ARCHIVE ═══ */}
            <div style={{ marginTop: 26, ...sectionOpenStyle(SECTION_TONES.neutral, { gap: 12, padding: "14px 0 0" }) }}>
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 850, color: T.text.primary, letterSpacing: "-0.01em" }}>
                    Recent Audits
                  </div>
                  <div style={{ fontSize: 10, color: T.text.dim, fontFamily: T.font.mono, marginTop: 3, lineHeight: 1.5 }}>
                    Latest {previewAudits.length} of {visibleAudits.length} visible · {liveAuditCount} live · {testAuditCount} test
                  </div>
                </div>
                <button type="button"
                  onClick={onOpenHistory}
                  style={{
                    padding: 0,
                    border: "none",
                    background: "transparent",
                    color: SECTION_TONES.primary,
                    fontSize: 12,
                    fontWeight: 850,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                  }}
                >
                  View all
                  <ArrowRight size={13} strokeWidth={2.4} />
                </button>
              </div>

              <div style={{ display: "grid", gap: 0, borderTop: `1px solid ${T.border.subtle}` }}>
                {previewAudits.map((a, i) => {
                  const auditKey = getAuditKey(a, i);
                  const auditColor = getAuditColor(a);
                  const cardHex = colorFor(auditColor);
                  const scoreValue = a.parsed?.healthScore?.score;
                  const gradeLabel = scoreValue != null ? getGradeLetter(scoreValue) : null;
                  const debtTotal = (a.form?.debts ?? []).reduce((sum, debt) => sum + (Number(debt.balance) || 0), 0);
                  const checkingVal = a.form?.checking != null ? Number(a.form.checking) || 0 : null;

                  return (
                    <div
                      key={auditKey}
                      onClick={() => onViewResult(a)}
                      style={{
                        padding: "13px 0",
                        cursor: "pointer",
                        border: "none",
                        borderBottom: `1px solid ${T.border.subtle}`,
                        background: "transparent",
                        textAlign: "left",
                        display: "grid",
                        gap: 7,
                        color: T.text.primary,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                          <span style={{ color: cardHex, fontSize: 13, fontWeight: 900, fontFamily: T.font.mono, flexShrink: 0 }}>
                            {scoreValue != null ? `${gradeLabel}` : auditColor.slice(0, 3)}
                          </span>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ display: "flex", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
                              <span style={{ fontSize: 15, fontWeight: 850, color: T.text.primary, letterSpacing: "-0.01em" }}>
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

                        <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
                          <span style={{ color: cardHex, fontSize: 10, fontWeight: 850, fontFamily: T.font.mono, letterSpacing: "0.04em", textTransform: "uppercase" }}>
                            {auditColor}
                          </span>
                          <button type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPendingDeleteAudit(a);
                              haptic.warning();
                            }}
                            style={{
                              color: T.status.red,
                              border: "none",
                              background: "transparent",
                              padding: 0,
                              cursor: "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 4,
                              fontSize: 10,
                              fontWeight: 850,
                              fontFamily: T.font.mono,
                            }}
                          >
                            <Trash2 size={12} strokeWidth={2.2} />
                            Delete
                          </button>
                        </div>
                      </div>

                      {(checkingVal != null || debtTotal > 0 || a.parsed?.netWorth != null) && (
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 12,
                            fontSize: 11,
                            fontFamily: T.font.mono,
                            fontWeight: 700,
                            flexWrap: "wrap",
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
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {pendingDeleteAudit && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-audit-title"
            onClick={() => setPendingDeleteAudit(null)}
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
                Delete the {fmtLongDate(pendingDeleteAudit.date)} audit from history? This cannot be undone.
              </p>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
                <button type="button"
                  onClick={() => setPendingDeleteAudit(null)}
                  className="btn-secondary"
                  style={{ minWidth: 96 }}
                >
                  Cancel
                </button>
                <button type="button"
                  onClick={() => {
                    onDelete(pendingDeleteAudit);
                    setPendingDeleteAudit(null);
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
