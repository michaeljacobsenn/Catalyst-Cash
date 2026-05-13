import type { ChangeEvent, ComponentType } from "react";
import { useRef } from "react";
import { T } from "../constants.js";
import { useNavigation } from "../contexts/NavigationContext.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { formatIsoDateMmDdYyyy } from "../dateDisplay.js";
import { deriveEmptyDashboardSetupState } from "./emptyDashboardModel.js";
import { haptic } from "../haptics.js";
import { Activity, Building2, CalendarClock, Settings, Shield, Zap } from "../icons";
import UiGlyph from "../UiGlyph.js";
import { Card, Label } from "../ui.js";

interface EmptyDashboardProps {
  investmentSnapshot?: unknown;
  onRestore?: (file?: File) => void;
  onDemoAudit: () => void;
  privacyMode?: boolean;
}

interface ChecklistStep {
  id: string;
  title: string;
  desc: string;
  done: boolean;
  action: () => void;
  Icon: ComponentType<{ size?: number; color?: string }>;
}

export default function EmptyDashboard({ onRestore, onDemoAudit, privacyMode = false }: EmptyDashboardProps) {
  const { financialConfig } = useSettings();
  const { cards, bankAccounts, renewals } = usePortfolio();
  const { navTo, setSetupReturnTab } = useNavigation();
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const onRunAudit = () => navTo("input");
  const onGoSettings = () => {
    setSetupReturnTab("dashboard");
    navTo("settings");
  };
  const onGoCards = () => {
    setSetupReturnTab("dashboard");
    navTo("portfolio");
  };
  const onGoRenewals = () => {
    setSetupReturnTab("dashboard");
    navTo("cashflow");
  };

  const {
    hasIncome,
    hasWeeklySpendingLimit,
    hasEmergencyFloor,
    hasTrackedCards,
    hasConnectedAccounts,
    hasRenewals,
    connectedAccountCount,
    connectedInputCount,
    completedSteps,
    progressPct,
  } = deriveEmptyDashboardSetupState({
    cards,
    bankAccounts,
    renewals,
    plaidInvestments: financialConfig?.plaidInvestments,
    financialConfig,
  });

  // Onboarding Checklist
  const steps: ChecklistStep[] = [
    {
      id: "income",
      title: "Connect Income",
      desc: "Add paycheck or income basics.",
      done: hasIncome,
      action: onGoSettings,
      Icon: Building2,
    },
    {
      id: "spending",
      title: "Set Spending Limit",
      desc: "Tell Catalyst your weekly spending target.",
      done: hasWeeklySpendingLimit,
      action: onGoSettings,
      Icon: Settings,
    },
    {
      id: "floor",
      title: "Set Cash Floor",
      desc: "Protect the minimum balance you want to keep.",
      done: hasEmergencyFloor,
      action: onGoSettings,
      Icon: Shield,
    },
    {
      id: "cards",
      title: "Track Credit Cards",
      desc: "Add cards for balances, limits, and rewards.",
      done: hasTrackedCards,
      action: onGoCards,
      Icon: Building2,
    },
    {
      id: "renewals",
      title: "Add Recurring Bills",
      desc: "Track subscriptions, rent, loans, and renewals.",
      done: hasRenewals,
      action: onGoRenewals,
      Icon: CalendarClock,
    }
  ];

  const isSmallPhone = typeof window !== "undefined" ? window.innerWidth <= 390 : false;
  const nextRecommendedStep = steps.find((step) => !step.done) || null;
  const setupComplete = completedSteps === steps.length;
  const showFinancesAtAGlance = !privacyMode && (hasConnectedAccounts || hasRenewals);
  const heroLabel = setupComplete ? "Ready to refresh your audit" : "Ready for your first audit";
  const heroTitle = setupComplete
    ? "Your dashboard has context. Refresh the audit."
    : "Run one audit and unlock the dashboard.";
  const heroBody = setupComplete
    ? "You already connected the inputs that matter. Refresh your audit to generate a health score, next action, and cash guidance from your real setup."
    : "Start with one audit. You can add bank sync, subscriptions, and extra detail afterward without losing momentum.";
  const primaryCtaLabel = setupComplete ? "Refresh Audit" : "Start First Audit";

  return (
    <main aria-label="Empty dashboard" style={{ width: "100%" }}>
      <Card
        animate
        delay={200}
        onClick={() => {
          haptic.medium();
          onRunAudit();
        }}
        className="hover-card"
        style={{
          padding: isSmallPhone ? 18 : 22,
          marginBottom: 14,
          cursor: "pointer",
          border: `1px solid ${T.border.subtle}`,
          background: T.bg.card,
          boxShadow: T.shadow.card,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 14,
            marginBottom: 16,
          }}
        >
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "7px 12px",
                  borderRadius: 999,
                  background: T.bg.elevated,
                  border: `1px solid ${T.border.subtle}`,
                  color: T.accent.emerald,
                  fontSize: 11,
                  fontWeight: 800,
                  letterSpacing: "0.06em",
                  textTransform: "uppercase",
                }}
              >
                {heroLabel}
              </div>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  haptic.light();
                  onDemoAudit();
                }}
                className="hover-btn"
                style={{
                  padding: "9px 14px",
                  borderRadius: 999,
                  border: `1px solid ${T.border.default}`,
                  background: `${T.bg.base}90`,
                  color: T.text.secondary,
                  fontSize: 12,
                  fontWeight: 750,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
                  boxShadow: "none",
                }}
              >
                <Zap size={13} strokeWidth={2.2} />
                Load demo data
              </button>
            </div>
            <h1 style={{ fontSize: "clamp(22px, 6.6vw, 26px)", fontWeight: 900, marginBottom: 8, fontFamily: T.font.sans, color: T.text.primary, letterSpacing: "-0.03em", lineHeight: 1.02 }}>
              {heroTitle}
            </h1>
            <p style={{ fontSize: 13, color: T.text.secondary, margin: 0, lineHeight: 1.55, maxWidth: 420 }}>
              {heroBody}
            </p>
          </div>
          <div style={{
            width: 52, height: 52, borderRadius: 18,
            background: T.bg.elevated,
            border: `1px solid ${T.border.default}`,
            display: "flex", alignItems: "center", justifyContent: "center",
            flexShrink: 0,
            marginTop: 4,
          }}>
            <Zap size={22} color={T.accent.emerald} strokeWidth={2.4} />
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: setupComplete ? "repeat(3, minmax(0, 1fr))" : "repeat(2, minmax(0, 1fr))", gap: 8, marginBottom: 16 }}>
          <div style={{ padding: "12px 12px", borderRadius: T.radius.md, background: `${T.bg.base}70`, border: `1px solid ${T.border.subtle}` }}>
            <div style={{ fontSize: 10, color: T.text.dim, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 4 }}>Time</div>
            <div style={{ fontSize: 15, fontWeight: 800, color: T.text.primary }}>~2 min</div>
          </div>
          <div style={{ padding: "12px 12px", borderRadius: T.radius.md, background: `${T.bg.base}70`, border: `1px solid ${T.border.subtle}` }}>
            <div style={{ fontSize: 10, color: T.text.dim, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 4 }}>Setup</div>
            <div style={{ fontSize: 15, fontWeight: 800, color: T.text.primary }}>{completedSteps}/{steps.length}</div>
          </div>
          {setupComplete && (
            <div style={{ padding: "12px 12px", borderRadius: T.radius.md, background: `${T.bg.base}70`, border: `1px solid ${T.border.subtle}` }}>
              <div style={{ fontSize: 10, color: T.text.dim, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 4 }}>Inputs</div>
              <div style={{ fontSize: 15, fontWeight: 800, color: T.text.primary }}>{connectedInputCount}</div>
            </div>
          )}
        </div>

        {nextRecommendedStep && !setupComplete && (
          <div
            style={{
              marginBottom: 14,
              padding: "10px 12px",
              borderRadius: T.radius.md,
              background: `${T.bg.base}70`,
              border: `1px solid ${T.border.subtle}`,
              textAlign: "left",
            }}
          >
            <div style={{ fontSize: 10, color: T.text.dim, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 4 }}>
              Recommended next setup
            </div>
            <div style={{ fontSize: 13, fontWeight: 700, color: T.text.primary }}>{nextRecommendedStep.title}</div>
            <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.45, marginTop: 3 }}>{nextRecommendedStep.desc}</div>
          </div>
        )}

        <button type="button"
          aria-label={primaryCtaLabel}
          style={{
            width: "100%",
            minHeight: 48,
            padding: "14px",
            borderRadius: T.radius.lg,
            border: `1px solid ${T.accent.emerald}30`,
            background: `${T.accent.emerald}12`,
            color: T.accent.emerald,
            fontSize: 14,
            fontWeight: 800,
            cursor: "pointer",
            display: "flex", alignItems: "center", justifyContent: "center", gap: 8
          }}
        >
          {primaryCtaLabel} <Activity size={16} />
        </button>
      </Card>

      {showFinancesAtAGlance && (() => {
        // Compute live summaries from existing data
        const totalCash = bankAccounts.reduce((sum: number, a: { balance?: number | string | null }) => {
          const b = typeof a.balance === "string" ? parseFloat(a.balance) : (a.balance ?? 0);
          return sum + (isNaN(b) ? 0 : b);
        }, 0);
        const totalDebt = cards.reduce((sum: number, c: { balance?: number | string | null }) => {
          const b = typeof c.balance === "string" ? parseFloat(c.balance) : (c.balance ?? 0);
          return sum + (isNaN(b) ? 0 : Math.abs(b));
        }, 0);
        const activeRenewals = (renewals || []).filter((r: { isCancelled?: boolean }) => !r.isCancelled);
        const monthlyCost = activeRenewals.reduce((sum: number, r: { amount: number; interval?: number; intervalUnit?: string }) => {
          const amt = r.amount || 0;
          const unit = (r.intervalUnit || "month").toLowerCase();
          const interval = r.interval || 1;
          if (unit.startsWith("year")) return sum + amt / (12 * interval);
          if (unit.startsWith("week")) return sum + (amt * 4.33) / interval;
          return sum + amt / interval;
        }, 0);
        const now = new Date();
        const nextBill = activeRenewals
          .filter((r: { nextDue?: string }) => {
            if (!r.nextDue) return false;
            return new Date(r.nextDue) >= now;
          })
          .sort((a: { nextDue?: string }, b: { nextDue?: string }) => {
            const aTime = a.nextDue ? new Date(a.nextDue).getTime() : Number.POSITIVE_INFINITY;
            const bTime = b.nextDue ? new Date(b.nextDue).getTime() : Number.POSITIVE_INFINITY;
            return aTime - bTime;
          })[0] as
          | { name: string; amount: number; nextDue: string }
          | undefined;
        const fmt = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 0 });
        const fmtDate = (d: string) => {
          const date = new Date(d);
          const diff = Math.ceil((date.getTime() - now.getTime()) / 86400000);
          if (diff <= 0) return "Today";
          if (diff === 1) return "Tomorrow";
          if (diff <= 7) return `in ${diff} days`;
          return formatIsoDateMmDdYyyy(d, d);
        };

        // Build metric cells so we can count them and adapt the grid
        const cells: { label: string; value: string; color: string; bg: string }[] = [];
        if (totalCash > 0) cells.push({ label: "TOTAL CASH", value: fmt(totalCash), color: T.status.green, bg: `${T.status.green}08` });
        if (totalDebt > 0) cells.push({ label: "CARD BALANCES", value: fmt(totalDebt), color: T.status.red, bg: `${T.status.red}08` });
        if (monthlyCost > 0) cells.push({ label: "MONTHLY BILLS", value: fmt(monthlyCost), color: T.status.amber, bg: `${T.status.amber}08` });

        // Fallbacks when no dollar values are available
        if (!totalCash && !totalDebt && hasConnectedAccounts) {
          cells.push({ label: "ACCOUNTS", value: `${connectedAccountCount}`, color: T.text.dim, bg: T.bg.elevated });
        }
        if (!monthlyCost && hasRenewals) {
          cells.push({ label: "SUBSCRIPTIONS", value: `${(renewals || []).length}`, color: T.text.dim, bg: T.bg.elevated });
        }

        // Net position pill when we have both cash and debt
        const netPosition = totalCash > 0 && totalDebt > 0 ? totalCash - totalDebt : null;

        // Adaptive columns: 1 item = full width, 2 = 2 cols, 3+ = 2 cols with last spanning if odd
        const colCount = cells.length === 1 ? 1 : 2;

        return (
          <Card animate delay={250} style={{ marginBottom: 14, padding: "14px 16px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <Label style={{ margin: 0, textTransform: "none", fontSize: 14 }}>Your Finances at a Glance</Label>
              <div style={{ fontSize: 10, color: T.text.dim, fontFamily: T.font.mono }}>
                {hasConnectedAccounts && <>{connectedAccountCount} account{connectedAccountCount !== 1 ? "s" : ""}</>}
                {hasConnectedAccounts && hasRenewals && " · "}
                {hasRenewals && <>{(renewals || []).length} bill{(renewals || []).length !== 1 ? "s" : ""}</>}
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: `repeat(${colCount}, minmax(0, 1fr))`, gap: 8, marginBottom: nextBill || netPosition != null ? 8 : 0 }}>
              {cells.map((cell, i) => (
                <div
                  key={cell.label}
                  style={{
                    padding: "12px",
                    background: cell.bg,
                    borderRadius: T.radius.md,
                    border: `1px solid ${cell.color}18`,
                    // Last item spans full width when odd count in 2-col grid
                    ...(colCount === 2 && i === cells.length - 1 && cells.length % 2 !== 0 ? { gridColumn: "1 / -1" } : {}),
                  }}
                >
                  <div style={{ fontSize: 10, color: cell.color, fontWeight: 700, marginBottom: 4 }}>{cell.label}</div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: T.text.primary, fontFamily: T.font.mono }}>{cell.value}</div>
                </div>
              ))}
            </div>

            {netPosition != null && (
              <div style={{
                padding: "8px 12px",
                borderRadius: T.radius.md,
                background: netPosition >= 0 ? `${T.status.green}08` : `${T.status.red}08`,
                border: `1px solid ${netPosition >= 0 ? T.status.green : T.status.red}18`,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: nextBill ? 8 : 0,
              }}>
                <div style={{ fontSize: 10, color: netPosition >= 0 ? T.status.green : T.status.red, fontWeight: 700 }}>NET POSITION</div>
                <div style={{ fontSize: 14, fontWeight: 800, color: netPosition >= 0 ? T.status.green : T.status.red, fontFamily: T.font.mono }}>
                  {netPosition >= 0 ? "+" : ""}{fmt(netPosition)}
                </div>
              </div>
            )}

            {nextBill && (
              <div style={{
                padding: "10px 12px",
                background: T.bg.elevated,
                borderRadius: T.radius.md,
                border: `1px solid ${T.border.subtle}`,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}>
                <div>
                  <div style={{ fontSize: 10, color: T.text.dim, fontWeight: 700, marginBottom: 2 }}>NEXT BILL DUE</div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: T.text.primary }}>{nextBill.name}</div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 14, fontWeight: 800, color: T.text.primary, fontFamily: T.font.mono }}>{fmt(nextBill.amount)}</div>
                  <div style={{ fontSize: 10, color: T.text.dim }}>{fmtDate(nextBill.nextDue)}</div>
                </div>
              </div>
            )}

            <div style={{ marginTop: 10, fontSize: 11, color: T.text.dim, textAlign: "center", lineHeight: 1.4 }}>
              Run your first audit to unlock the full dashboard with health score, safe-to-spend, and personalized action items.
            </div>
          </Card>
        );
      })()}

      {/* Setup checklist — hidden once all steps are complete */}
      {!setupComplete && (
        <Card animate delay={350} style={{ marginBottom: 14, padding: isSmallPhone ? "14px" : "16px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
            <div>
              <Label style={{ margin: 0, textTransform: "none", fontSize: 14 }}>
                Setup Progress
              </Label>
              <div style={{ fontSize: 11, color: T.text.dim, marginTop: 2 }}>
                Complete the essentials first, then refine later.
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <div style={{ fontSize: 11, color: T.text.dim, fontFamily: T.font.mono }}>
                {completedSteps}/{steps.length}
              </div>
              <div style={{ width: 72, height: 6, background: T.border.default, borderRadius: 3, overflow: "hidden" }}>
                <div
                  style={{
                    height: "100%",
                    width: `${progressPct}%`,
                    background: T.accent.emerald,
                    transition: "width 0.4s cubic-bezier(.16,1,.3,1)",
                  }}
                />
              </div>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {steps.map(step => (
              <button type="button"
                key={step.id}
                onClick={() => {
                  haptic.light();
                  step.action();
                }}
                className="wiz-tap"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  minHeight: 60,
                  padding: "12px 14px",
                  borderRadius: T.radius.md,
                  background: step.done ? `${T.accent.emerald}0A` : T.bg.elevated,
                  border: `1px solid ${step.done ? `${T.accent.emerald}20` : T.border.subtle}`,
                  cursor: "pointer",
                  transition: "transform 0.2s, opacity 0.2s, background-color 0.2s, border-color 0.2s, color 0.2s, box-shadow 0.2s",
                  textAlign: "left",
                }}
                aria-label={`${step.title}. ${step.done ? "Completed" : "Open setup"}. ${step.desc}`}
              >
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 16,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    background: step.done ? T.accent.emerald : `${T.text.muted}15`,
                    color: step.done ? "#fff" : T.text.muted,
                    flexShrink: 0,
                  }}
                >
                  {step.done ? <UiGlyph glyph="✓" size={14} color="#fff" /> : <step.Icon size={16} color={T.text.muted} />}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 700,
                      color: step.done ? T.accent.emerald : T.text.primary,
                    }}
                  >
                    {step.title}
                  </div>
                  <div style={{ fontSize: 11, color: T.text.dim, lineHeight: 1.4 }}>{step.desc}</div>
                </div>
                  {!step.done && <div style={{ fontSize: 14, color: T.accent.primary, minWidth: 12, textAlign: "right" }}>›</div>}
              </button>
            ))}
          </div>
        </Card>
      )}

      <div style={{ paddingTop: 10, textAlign: "center" }}>
        <input
          ref={restoreInputRef}
          type="file"
          accept="*/*"
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            onRestore?.(f);
          }}
          style={{ position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none" }}
        />
        {onRestore && (
          <button type="button"
            onClick={() => {
              haptic.light();
              restoreInputRef.current?.click();
            }}
            className="wiz-tap"
            style={{
              background: "none",
              border: "none",
              color: T.text.dim,
              fontSize: 12,
              fontWeight: 600,
              cursor: "pointer",
              minHeight: 44,
              padding: "10px 16px",
              textDecoration: "underline",
            }}
          >
            Restore from a local backup
          </button>
        )}
      </div>
    </main>
  );
}
