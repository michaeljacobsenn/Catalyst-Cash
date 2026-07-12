import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { CustomValuations } from "../../types/index.js";
import AnimatedCollapse from "../components/AnimatedCollapse.js";
import { Button } from "../components/Button.js";
import { T } from "../constants.js";
import { trackLoyaltyBalanceUpdated, trackLoyaltyProgramAdded } from "../loyaltyAnalytics.js";
import { Edit3, Gift, Plus, RefreshCw, Trash2 } from "../icons";
import { getActiveLoyaltyProgramCatalog } from "../loyaltyProgramCatalog.js";
import { SECTION_TONES } from "../sectionFrame.js";
import {
  FREE_LOYALTY_PROGRAM_LIMIT,
  LOYALTY_PROGRAMS_KEY,
  getLoyaltyProgramDaysUntilRisk,
  getLoyaltyProgramEstimatedValue,
  getLoyaltyProgramGateDecision,
  normalizeLoyaltyPrograms,
  summarizeLoyaltyPrograms,
  type LoyaltyExpirationMode,
  type LoyaltyProgram,
  type LoyaltyProgramCatalogEntry,
  type LoyaltyProgramType,
} from "../loyaltyPrograms.js";
import { shouldShowGating } from "../subscription.js";
import { useToast } from "../Toast.js";
import { db } from "../utils.js";
import LoyaltyProgramLogo from "./LoyaltyProgramLogo.js";
import RewardsMetricStrip from "./RewardsMetricStrip.js";
import {
  rewardsEyebrowStyle,
  rewardsFormWellStyle,
  rewardsIconTileStyle,
  rewardsListRowStyle,
  rewardsOpenSectionStyle,
} from "./rewardsSectionFrame.js";

interface LoyaltyProgramsPanelProps {
  customValuations?: CustomValuations;
  proEnabled?: boolean;
  demoPrograms?: unknown[] | null;
  includeInNetWorth?: boolean;
  onIncludeInNetWorthChange?: (enabled: boolean) => void;
  onUpgrade?: () => void;
}

const EMPTY_FORM = {
  catalogId: "",
  name: "",
  type: "other" as LoyaltyProgramType,
  balance: "",
  eliteTier: "",
  expirationMode: "none" as LoyaltyExpirationMode,
  expiresAt: "",
  inactivityMonths: "",
  lastActivityDate: "",
  notes: "",
};

const fieldStyle = {
  width: "100%",
  minHeight: 42,
  padding: "9px 10px",
  borderRadius: T.radius.sm,
  border: `1px solid ${T.border.subtle}`,
  background: T.bg.card,
  color: T.text.primary,
  fontSize: 13,
} as const;

function createId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return `loyalty-${crypto.randomUUID()}`;
  return `loyalty-${Date.now().toString(36)}`;
}

function formatPoints(value: number) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
}

function formatEstimate(value: number) {
  return value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
}

function riskLabel(program: LoyaltyProgram) {
  const days = getLoyaltyProgramDaysUntilRisk(program);
  if (days == null) return "No expiration risk set";
  if (days < 0) return `${Math.abs(days)} days past risk date`;
  if (days === 0) return "Risk date is today";
  return `${days} days until ${program.expirationMode === "inactivity" ? "inactivity window" : "expiration"}`;
}

function titleCaseProgramType(type: LoyaltyProgramType) {
  return type.charAt(0).toUpperCase() + type.slice(1);
}

function inputLabel(label: string, child: React.ReactNode) {
  return (
    <label style={{ display: "grid", gap: 5, color: T.text.secondary, fontSize: 11, fontWeight: 800 }}>
      {label}
      {child}
    </label>
  );
}

export default function LoyaltyProgramsPanel({
  customValuations = {},
  proEnabled = false,
  demoPrograms = null,
  includeInNetWorth = false,
  onIncludeInNetWorthChange,
  onUpgrade,
}: LoyaltyProgramsPanelProps) {
  const toast = useToast();
  const catalog = useMemo(
    () => (getActiveLoyaltyProgramCatalog() as LoyaltyProgramCatalogEntry[])
      .sort((left, right) => left.name.localeCompare(right.name)),
    []
  );
  const [programs, setPrograms] = useState<LoyaltyProgram[]>(() => normalizeLoyaltyPrograms(demoPrograms));
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [quickEditId, setQuickEditId] = useState<string | null>(null);
  const [expandedProgramId, setExpandedProgramId] = useState<string | null>(null);
  const [quickBalance, setQuickBalance] = useState("");
  const [notificationPreview, setNotificationPreview] = useState<{ title: string; body: string; store: string } | null>(null);
  const isDemo = Array.isArray(demoPrograms);
  const gateProEnabled = !shouldShowGating() || proEnabled || isDemo;

  useEffect(() => {
    if (isDemo) {
      setPrograms(normalizeLoyaltyPrograms(demoPrograms));
      return;
    }
    let cancelled = false;
    void db.get(LOYALTY_PROGRAMS_KEY)
      .then((value) => {
        if (!cancelled) setPrograms(normalizeLoyaltyPrograms(value));
      })
      .catch(() => {
        if (!cancelled) setPrograms([]);
      });
    return () => {
      cancelled = true;
    };
  }, [demoPrograms, isDemo]);

  useEffect(() => {
    const preview = (event: Event) => {
      const detail = (event as CustomEvent<{ title?: string; body?: string; store?: string }>).detail;
      if (detail?.title && detail.body) {
        setNotificationPreview({ title: detail.title, body: detail.body, store: detail.store || "Loyalty program" });
      }
    };
    window.addEventListener("simulate-local-notification", preview);
    return () => window.removeEventListener("simulate-local-notification", preview);
  }, []);

  const summary = useMemo(
    () => summarizeLoyaltyPrograms(programs, customValuations),
    [customValuations, programs]
  );

  const persist = (next: LoyaltyProgram[]) => {
    const normalized = normalizeLoyaltyPrograms(next);
    setPrograms(normalized);
    if (!isDemo) void db.set(LOYALTY_PROGRAMS_KEY, normalized);
  };

  const resetForm = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setShowForm(false);
  };

  const showUpgrade = (message: string) => {
    toast.info(message);
    onUpgrade?.();
  };

  const beginAdd = () => {
    const gate = getLoyaltyProgramGateDecision({ currentCount: programs.length, proEnabled: gateProEnabled });
    if (!gate.allowed) {
      showUpgrade(`Free tracks up to ${FREE_LOYALTY_PROGRAM_LIMIT} loyalty programs. Pro removes the limit.`);
      return;
    }
    setEditingId(null);
    setForm(EMPTY_FORM);
    setShowForm(true);
  };

  const beginEdit = (program: LoyaltyProgram) => {
    setEditingId(program.id);
    setForm({
      catalogId: program.catalogId || "",
      name: program.name,
      type: program.type,
      balance: String(program.balance),
      eliteTier: program.eliteTier || "",
      expirationMode: program.expirationMode,
      expiresAt: program.expiresAt || "",
      inactivityMonths: program.inactivityMonths ? String(program.inactivityMonths) : "",
      lastActivityDate: program.lastActivityDate || "",
      notes: program.notes || "",
    });
    setShowForm(true);
  };

  const selectCatalogProgram = (catalogId: string) => {
    const entry = catalog.find((candidate) => candidate.id === catalogId);
    setForm((current) => ({
      ...current,
      catalogId,
      name: entry?.name || "",
      type: entry?.type || "other",
    }));
  };

  const submitProgram = (event: FormEvent) => {
    event.preventDefault();
    const inactivityGate = getLoyaltyProgramGateDecision({
      currentCount: programs.length,
      proEnabled: gateProEnabled,
      wantsInactivityMode: form.expirationMode === "inactivity",
    });
    if (!inactivityGate.allowed) {
      showUpgrade("Inactivity-window reminders are a Pro feature. Fixed expiration reminders remain free.");
      return;
    }
    const catalogEntry = catalog.find((entry) => entry.id === form.catalogId) || null;
    const normalized = normalizeLoyaltyPrograms([{
      id: editingId || createId(),
      catalogId: catalogEntry?.id || null,
      name: form.name,
      type: form.type,
      balance: form.balance,
      rewardCurrency: catalogEntry?.currency || null,
      logoUrl: catalogEntry?.logoUrl || programs.find((program) => program.id === editingId)?.logoUrl || null,
      eliteTier: form.eliteTier,
      expirationMode: form.expirationMode,
      expiresAt: form.expiresAt,
      inactivityMonths: form.inactivityMonths,
      lastActivityDate: form.lastActivityDate,
      notes: form.notes,
      status: "active",
      updatedAt: new Date().toISOString(),
    }])[0];
    if (!normalized) {
      toast.info("Add a program name before saving.");
      return;
    }
    const next = editingId
      ? programs.map((program) => program.id === editingId ? normalized : program)
      : [...programs, normalized];
    persist(next);
    if (!editingId) void trackLoyaltyProgramAdded({ surface: "rewards", source: catalogEntry ? "catalog" : "manual", demo: isDemo });
    toast.success(editingId ? "Loyalty program updated." : "Loyalty program added.");
    resetForm();
  };

  const saveQuickBalance = (program: LoyaltyProgram) => {
    const normalized = normalizeLoyaltyPrograms([{ ...program, balance: quickBalance, updatedAt: new Date().toISOString() }])[0];
    if (!normalized) return;
    persist(programs.map((candidate) => candidate.id === program.id ? normalized : candidate));
    void trackLoyaltyBalanceUpdated({ surface: "rewards", source: "quick_balance", demo: isDemo });
    setQuickEditId(null);
    setQuickBalance("");
    toast.success(`${program.name} balance updated.`);
  };

  const deleteProgram = (program: LoyaltyProgram) => {
    if (!window.confirm(`Delete ${program.name}?`)) return;
    persist(programs.filter((candidate) => candidate.id !== program.id));
    if (quickEditId === program.id) setQuickEditId(null);
    if (expandedProgramId === program.id) setExpandedProgramId(null);
  };

  return (
    <section data-loyalty-programs-panel="true" style={rewardsOpenSectionStyle(SECTION_TONES.primary, { gap: 14, padding: "16px 0 0" })}>
      {notificationPreview && (
        <div
          role="alert"
          aria-live="assertive"
          onClick={() => setNotificationPreview(null)}
          style={{
            position: "fixed",
            top: "calc(env(safe-area-inset-top, 44px) + 8px)",
            left: 12,
            right: 12,
            zIndex: 9999,
            display: "flex",
            gap: 12,
            alignItems: "center",
            padding: "14px 16px",
            borderRadius: 20,
            border: `1px solid ${T.border.subtle}`,
            background: T.bg.card,
            boxShadow: T.shadow.elevated,
            cursor: "pointer",
          }}
        >
          <div style={{ color: T.accent.primary, flexShrink: 0 }}><Gift size={24} /></div>
          <div style={{ minWidth: 0 }}>
            <div style={{ color: T.text.primary, fontWeight: 900 }}>{notificationPreview.title}</div>
            <div style={{ color: T.text.secondary, fontSize: 12, lineHeight: 1.4 }}>{notificationPreview.body}</div>
          </div>
        </div>
      )}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <div style={{ minWidth: 0, display: "flex", alignItems: "flex-start", gap: 10 }}>
          <span data-rewards-section-icon="loyalty-balances" style={rewardsIconTileStyle(SECTION_TONES.primary, 34)}>
            <Gift size={17} />
          </span>
          <div style={{ minWidth: 0, display: "grid", gap: 4 }}>
            <div style={rewardsEyebrowStyle(SECTION_TONES.primary)}>Loyalty balances</div>
            <div style={{ fontSize: 18, fontWeight: 900, color: T.text.primary }}>Points without the password risk</div>
            <div style={{ maxWidth: 560, fontSize: 12.5, lineHeight: 1.5, color: T.text.secondary }}>
              Track balances and expiration risk manually. Cash values are educational estimates, not cash or guaranteed redemption value.
            </div>
          </div>
        </div>
        <Button size="small" variant="tertiary" icon={<Plus size={15} />} onClick={beginAdd}>Add program</Button>
      </div>

      <RewardsMetricStrip
        name="loyalty-programs"
        metrics={[
          { label: "Programs", value: String(summary.total), detail: gateProEnabled ? "Tracked locally" : `${FREE_LOYALTY_PROGRAM_LIMIT} free`, tone: T.accent.primary },
          { label: "Total points", value: formatPoints(summary.totalPoints), detail: "Manual balances", tone: T.text.primary },
          { label: "Est. value", value: formatEstimate(summary.estimatedValue), detail: "Educational estimate", tone: T.text.primary },
        ]}
      />

      {showForm && (
        <form data-loyalty-program-form="true" onSubmit={submitProgram} style={rewardsFormWellStyle()}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <div style={{ fontSize: 14, fontWeight: 900, color: T.text.primary }}>{editingId ? "Edit loyalty program" : "Add loyalty program"}</div>
            <button type="button" onClick={resetForm} style={{ border: 0, background: "transparent", color: T.text.secondary, cursor: "pointer" }}>Cancel</button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
            {inputLabel("Common program", <select aria-label="Common program" value={form.catalogId} onChange={(event) => selectCatalogProgram(event.target.value)} style={fieldStyle}>
              <option value="">Custom program</option>
              {catalog.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select>)}
            {inputLabel("Program name", <input aria-label="Program name" required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} style={fieldStyle} />)}
            {inputLabel("Type", <select aria-label="Program type" value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value as LoyaltyProgramType })} style={fieldStyle}>
              <option value="airline">Airline</option><option value="hotel">Hotel</option><option value="rental">Rental</option><option value="other">Other</option>
            </select>)}
            {inputLabel("Balance", <input aria-label="Point balance" inputMode="decimal" required value={form.balance} onChange={(event) => setForm({ ...form, balance: event.target.value })} style={fieldStyle} />)}
            {inputLabel("Elite tier (optional)", <input aria-label="Elite tier" value={form.eliteTier} onChange={(event) => setForm({ ...form, eliteTier: event.target.value })} style={fieldStyle} />)}
            {inputLabel("Expiration tracking", <select aria-label="Expiration tracking" value={form.expirationMode} onChange={(event) => setForm({ ...form, expirationMode: event.target.value as LoyaltyExpirationMode })} style={fieldStyle}>
              <option value="none">No expiration set</option><option value="fixed">Fixed expiration date</option><option value="inactivity">Inactivity window {gateProEnabled ? "" : "— Pro"}</option>
            </select>)}
            {form.expirationMode === "fixed" && inputLabel("Expiration date", <input aria-label="Expiration date" type="date" required value={form.expiresAt} onChange={(event) => setForm({ ...form, expiresAt: event.target.value })} style={fieldStyle} />)}
            {form.expirationMode === "inactivity" && <>
              {inputLabel("Months after inactivity", <input aria-label="Inactivity months" inputMode="numeric" required value={form.inactivityMonths} onChange={(event) => setForm({ ...form, inactivityMonths: event.target.value })} style={fieldStyle} />)}
              {inputLabel("Last activity date", <input aria-label="Last activity date" type="date" required value={form.lastActivityDate} onChange={(event) => setForm({ ...form, lastActivityDate: event.target.value })} style={fieldStyle} />)}
            </>}
          </div>
          {inputLabel("Notes (optional)", <textarea aria-label="Program notes" rows={2} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} style={{ ...fieldStyle, resize: "vertical" }} />)}
          <Button type="submit" size="small">{editingId ? "Save changes" : "Save program"}</Button>
        </form>
      )}

      {programs.length === 0 ? (
        <div style={{ padding: "14px 0", borderTop: `1px solid ${T.border.subtle}`, color: T.text.secondary, fontSize: 13 }}>
          Add your first airline, hotel, rental, or custom loyalty balance. No login required.
        </div>
      ) : programs.map((program) => {
        const estimate = getLoyaltyProgramEstimatedValue(program, customValuations);
        const isQuickEditing = quickEditId === program.id;
        const isExpanded = expandedProgramId === program.id;
        const days = getLoyaltyProgramDaysUntilRisk(program);
        const riskColor = days != null && days <= 30 ? T.status.amber : T.text.dim;
        const estimateLabel = estimate.hasEstimate ? `Est. ${formatEstimate(estimate.value)}` : "Estimate unavailable";
        return (
          <div key={program.id} data-loyalty-program-row={program.id} style={{ ...rewardsListRowStyle(), gap: 0, padding: 0 }}>
            <button
              type="button"
              data-loyalty-program-summary={program.id}
              aria-label={`Toggle ${program.name} actions`}
              aria-expanded={isExpanded}
              aria-controls={`loyalty-program-actions-${program.id}`}
              onClick={() => setExpandedProgramId(isExpanded ? null : program.id)}
              style={{ width: "100%", minHeight: 0, padding: "7px 0", border: 0, background: "transparent", color: "inherit", textAlign: "left", cursor: "pointer", display: "grid", gap: 3, alignItems: "stretch", justifyItems: "stretch", justifyContent: "stretch" }}
            >
              <span style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                <span style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 9 }}>
                  <LoyaltyProgramLogo logoUrl={program.logoUrl || null} name={program.name} />
                  <span style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ color: T.text.primary, fontSize: 14, fontWeight: 900, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{program.name}</span>
                    {program.eliteTier && (
                      <span style={{ flexShrink: 0, padding: "2px 6px", borderRadius: 999, border: `1px solid ${SECTION_TONES.primary}24`, background: `${SECTION_TONES.primary}10`, color: SECTION_TONES.primary, fontSize: 9, fontWeight: 850 }}>
                        {program.eliteTier}
                      </span>
                    )}
                  </span>
                </span>
                <span style={{ flexShrink: 0, color: T.text.primary, fontSize: 15, fontWeight: 950, fontVariantNumeric: "tabular-nums" }}>{formatPoints(program.balance)} pts</span>
              </span>
              <span style={{ display: "block", width: "100%", boxSizing: "border-box", paddingLeft: 39, color: T.text.dim, fontSize: 11, lineHeight: 1.35, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {titleCaseProgramType(program.type)} · {estimateLabel} · <span style={{ color: riskColor }}>{riskLabel(program)}</span>
              </span>
            </button>
            <AnimatedCollapse collapsed={!isExpanded} style={{ width: "100%" }} innerStyle={{ padding: "0 0 10px" }}>
              <div id={`loyalty-program-actions-${program.id}`} data-loyalty-program-actions={program.id} style={{ width: "100%" }}>
                {isQuickEditing ? (
                  <div data-loyalty-quick-balance="true" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto auto", gap: 8 }}>
                    <input autoFocus aria-label={`New ${program.name} balance`} inputMode="decimal" value={quickBalance} onChange={(event) => setQuickBalance(event.target.value)} style={fieldStyle} />
                    <Button size="small" onClick={() => saveQuickBalance(program)} aria-label={`Save ${program.name} balance`}>Save</Button>
                    <Button size="small" variant="tertiary" onClick={() => setQuickEditId(null)}>Cancel</Button>
                  </div>
                ) : (
                  <div data-loyalty-program-action-grid="true" style={{ width: "100%", display: "grid", gridTemplateColumns: "minmax(0, 1.35fr) repeat(2, minmax(0, 1fr))", gap: 6 }}>
                    <Button style={{ width: "100%", minWidth: 0, padding: "6px 5px", fontSize: 11.5 }} size="small" variant="tertiary" icon={<RefreshCw size={14} />} onClick={() => { setQuickEditId(program.id); setQuickBalance(String(program.balance)); }} aria-label={`Update ${program.name} balance`}>Update balance</Button>
                    <Button style={{ width: "100%", minWidth: 0, padding: "6px 5px", fontSize: 11.5 }} size="small" variant="tertiary" icon={<Edit3 size={14} />} onClick={() => beginEdit(program)}>Details</Button>
                    <Button style={{ width: "100%", minWidth: 0, padding: "6px 5px", fontSize: 11.5 }} size="small" variant="tertiary" icon={<Trash2 size={14} />} onClick={() => deleteProgram(program)}>Delete</Button>
                  </div>
                )}
              </div>
            </AnimatedCollapse>
          </div>
        );
      })}

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 14,
          padding: "12px 0 2px",
          borderTop: `1px solid ${T.border.subtle}`,
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: T.text.primary }}>Include estimated points value in net worth</div>
          <div style={{ marginTop: 3, fontSize: 11, lineHeight: 1.45, color: T.text.secondary }}>
            Off by default. The estimate lands with your next audit snapshot as a separate loyalty-points line; points remain non-cash assets.
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={includeInNetWorth}
          aria-label="Include estimated points value in net worth"
          onClick={() => onIncludeInNetWorthChange?.(!includeInNetWorth)}
          style={{
            width: 48,
            height: 28,
            minHeight: 28,
            borderRadius: 999,
            border: "none",
            background: includeInNetWorth ? T.accent.primary : (T.border.strong || T.bg.surface),
            padding: 3,
            cursor: "pointer",
            boxSizing: "border-box",
            overflow: "hidden",
            flex: "0 0 48px",
            position: "relative",
          }}
        >
          <span
            aria-hidden="true"
            style={{
              display: "block",
              position: "absolute",
              left: 3,
              top: "50%",
              width: 22,
              height: 22,
              borderRadius: "50%",
              background: T.text.inverse || T.text.primary,
              transform: `${includeInNetWorth ? "translateX(20px) " : ""}translateY(-50%)`,
              transition: "transform .16s ease",
            }}
          />
        </button>
      </div>
    </section>
  );
}
