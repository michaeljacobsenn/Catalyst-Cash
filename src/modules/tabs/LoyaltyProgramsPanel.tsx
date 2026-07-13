import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { Card, CustomValuations } from "../../types/index.js";
import { Button } from "../components/Button.js";
import { T } from "../constants.js";
import { trackLoyaltyBalanceUpdated, trackLoyaltyProgramAdded } from "../loyaltyAnalytics.js";
import { Gift, Plus } from "../icons";
import { haptic } from "../haptics.js";
import {
  configureLoyaltyCardEstimate,
  getCurrentLoyaltyEstimateCardId,
  getEligibleLoyaltyEstimateCards,
  rebaselineLoyaltyProgramEstimate,
  updateLoyaltyCardEstimate,
} from "../loyaltyEstimation.js";
import { getActiveLoyaltyProgramCatalog } from "../loyaltyProgramCatalog.js";
import {
  FREE_LOYALTY_PROGRAM_LIMIT,
  LOYALTY_PROGRAMS_KEY,
  getLoyaltyProgramGateDecision,
  normalizeLoyaltyPrograms,
  summarizeLoyaltyPrograms,
  type LoyaltyExpirationMode,
  type LoyaltyProgram,
  type LoyaltyProgramCatalogEntry,
  type LoyaltyProgramType,
} from "../loyaltyPrograms.js";
import { shouldShowGating } from "../subscription.js";
import { PRIVATE_CURRENCY_MASK, PRIVATE_NUMBER_MASK, usePrivacyMode } from "../privacyDisplay.js";
import { useToast } from "../Toast.js";
import { db } from "../utils.js";
import RewardsEntrySheet from "./RewardsEntrySheet.js";
import RewardsMetricStrip from "./RewardsMetricStrip.js";
import LoyaltyProgramEditor from "./loyalty/LoyaltyProgramEditor.js";
import LoyaltyNotificationPreview from "./loyalty/LoyaltyNotificationPreview.js";
import LoyaltyProgramRows from "./loyalty/LoyaltyProgramRows.js";
import { RewardsSectionDisclosureToggle, useRewardsSectionDisclosure } from "./RewardsSectionDisclosure.js";
import {
  rewardsSectionActionClusterStyle,
  rewardsSectionActionStyle,
  rewardsSectionBoundaryStyle,
  rewardsSectionHeaderStyle,
  rewardsSectionHelperTextStyle,
  rewardsSectionIconStyle,
  rewardsSectionStatusPillStyle,
  rewardsSectionTitleClusterStyle,
  rewardsSectionTitleContentStyle,
  rewardsSectionTitleStyle,
} from "./rewardsCompactRecords.js";
import {
  rewardsResponsiveHeaderStyle,
  rewardsResponsivePanelStyle,
} from "./rewardsResponsiveStyles.js";

interface LoyaltyProgramsPanelProps {
  customValuations?: CustomValuations;
  proEnabled?: boolean;
  demoPrograms?: unknown[] | null;
  activeCreditCards?: Card[];
  transactions?: unknown[];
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
  trackingEnabled: false,
  trackingCardId: "",
};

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

function formatPrivatePoints(value: number, privacyMode: boolean) {
  return privacyMode ? PRIVATE_NUMBER_MASK : formatPoints(value);
}

function formatPrivateEstimate(value: number, privacyMode: boolean) {
  return privacyMode ? PRIVATE_CURRENCY_MASK : formatEstimate(value);
}

export default function LoyaltyProgramsPanel({
  customValuations = {},
  proEnabled = false,
  demoPrograms = null,
  activeCreditCards = [],
  transactions = [],
  includeInNetWorth = false,
  onIncludeInNetWorthChange,
  onUpgrade,
}: LoyaltyProgramsPanelProps) {
  const toast = useToast();
  const privacyMode = usePrivacyMode();
  const { expanded: sectionExpanded, setExpanded: setSectionExpanded, toggleExpanded: toggleSectionExpanded } = useRewardsSectionDisclosure("loyalty-balances");
  const catalog = useMemo(
    () => (getActiveLoyaltyProgramCatalog() as LoyaltyProgramCatalogEntry[])
      .slice()
      .sort((left, right) => left.name.localeCompare(right.name)),
    []
  );
  const programOptions = useMemo(
    () => [
      ...catalog.map((entry) => ({ value: entry.id, label: entry.name })),
      { value: "", label: "Other" },
    ].sort((left, right) => left.label.localeCompare(right.label)),
    [catalog],
  );
  const [programs, setPrograms] = useState<LoyaltyProgram[]>(() => normalizeLoyaltyPrograms(demoPrograms));
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [trackingTogglePreview, setTrackingTogglePreview] = useState(false);
  const [quickEditId, setQuickEditId] = useState<string | null>(null);
  const [quickBalance, setQuickBalance] = useState("");
  const [includeEstimate, setIncludeEstimate] = useState(includeInNetWorth);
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

  useEffect(() => {
    setIncludeEstimate(includeInNetWorth);
  }, [includeInNetWorth]);

  useEffect(() => {
    if (!trackingTogglePreview) return undefined;
    const timeout = window.setTimeout(() => setTrackingTogglePreview(false), 280);
    return () => window.clearTimeout(timeout);
  }, [trackingTogglePreview]);

  const summary = useMemo(
    () => summarizeLoyaltyPrograms(programs, customValuations),
    [customValuations, programs]
  );
  const selectedCatalogEntry = catalog.find((entry) => entry.id === form.catalogId) || null;
  const trackingToggleActive = form.trackingEnabled || trackingTogglePreview;
  const eligibleEstimateCards = useMemo(
    () => getEligibleLoyaltyEstimateCards(activeCreditCards, selectedCatalogEntry?.currency),
    [activeCreditCards, selectedCatalogEntry?.currency]
  );

  const persist = (next: LoyaltyProgram[]) => {
    const normalized = normalizeLoyaltyPrograms(next);
    setPrograms(normalized);
    if (!isDemo) void db.set(LOYALTY_PROGRAMS_KEY, normalized);
  };

  const resetForm = () => {
    setEditingId(null);
    setTrackingTogglePreview(false);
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
      trackingEnabled: Boolean(program.cardEstimate?.enabled),
      trackingCardId: getCurrentLoyaltyEstimateCardId(program),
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
      trackingEnabled: false,
      trackingCardId: "",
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
    if (form.trackingEnabled && !gateProEnabled) {
      showUpgrade("Card-earned balance estimates are a Pro feature.");
      return;
    }
    const eligibleCard = form.trackingEnabled
      ? getEligibleLoyaltyEstimateCards(activeCreditCards, catalogEntry?.currency).find((card) => card.id === form.trackingCardId)
      : null;
    if (form.trackingEnabled && !eligibleCard) {
      toast.info("Choose a linked card that directly earns this program's points.");
      return;
    }
    const existingProgram = editingId ? programs.find((program) => program.id === editingId) || null : null;
    const normalized = normalizeLoyaltyPrograms([{
      id: editingId || createId(),
      catalogId: catalogEntry?.id || null,
      name: form.name,
      type: form.type,
      balance: existingProgram?.balance ?? form.balance,
      rewardCurrency: catalogEntry?.currency || null,
      eliteTier: form.eliteTier,
      expirationMode: form.expirationMode,
      expiresAt: form.expiresAt,
      inactivityMonths: form.inactivityMonths,
      lastActivityDate: form.lastActivityDate,
      notes: form.notes,
      status: "active",
      updatedAt: new Date().toISOString(),
      cardEstimate: existingProgram?.rewardCurrency === (catalogEntry?.currency || null) ? existingProgram?.cardEstimate || null : null,
    }])[0];
    if (!normalized) {
      toast.info("Add a program name before saving.");
      return;
    }
    const configured = configureLoyaltyCardEstimate(normalized, {
      enabled: form.trackingEnabled,
      cardId: form.trackingCardId,
    });
    const next = editingId
      ? programs.map((program) => program.id === editingId ? configured : program)
      : [...programs, configured];
    persist(next);
    if (!editingId) void trackLoyaltyProgramAdded({ surface: "rewards", source: catalogEntry ? "catalog" : "manual", demo: isDemo });
    toast.success(editingId ? "Loyalty program updated." : "Loyalty program added.");
    resetForm();
  };

  const saveQuickBalance = (program: LoyaltyProgram) => {
    const parsedBalance = Number(quickBalance.replace(/[^0-9.-]/g, ""));
    const rebaselined = rebaselineLoyaltyProgramEstimate(program, parsedBalance);
    const normalized = normalizeLoyaltyPrograms([{ ...rebaselined, updatedAt: new Date().toISOString() }])[0];
    if (!normalized) return;
    persist(programs.map((candidate) => candidate.id === program.id ? normalized : candidate));
    void trackLoyaltyBalanceUpdated({ surface: "rewards", source: "official_balance", demo: isDemo });
    setQuickEditId(null);
    setQuickBalance("");
    toast.success(program.cardEstimate
      ? `${program.name} official balance set. Estimate restarts after today.`
      : `${program.name} balance updated.`);
  };

  const refreshCardEstimate = (program: LoyaltyProgram) => {
    const result = updateLoyaltyCardEstimate(program, activeCreditCards, transactions as never[]);
    const normalized = normalizeLoyaltyPrograms([{
      ...result.program,
      updatedAt: new Date().toISOString(),
    }])[0];
    if (!normalized) return;
    persist(programs.map((candidate) => candidate.id === program.id ? normalized : candidate));
    const excludedCopy = result.excluded > 0 ? ` · ${result.excluded} not counted` : "";
    toast.success(`Estimate updated: ${formatPrivatePoints(result.program.cardEstimate?.estimatedPoints || 0, privacyMode)} points${excludedCopy}.`);
  };

  const deleteProgram = (program: LoyaltyProgram) => {
    if (!window.confirm(`Delete ${program.name}?`)) return;
    persist(programs.filter((candidate) => candidate.id !== program.id));
    if (quickEditId === program.id) setQuickEditId(null);
  };

  const toggleNetWorthEstimate = () => {
    const next = !includeEstimate;
    setIncludeEstimate(next);
    onIncludeInNetWorthChange?.(next);
  };

  return (
    <section
      className="fade-in"
      data-loyalty-programs-panel="true"
      data-rewards-open-section="loyalty-balances"
      data-rewards-panel-card="loyalty-balances"
      style={{ ...rewardsSectionBoundaryStyle(10), ...rewardsResponsivePanelStyle }}
    >
      {notificationPreview && <LoyaltyNotificationPreview title={notificationPreview.title} body={notificationPreview.body} onClose={() => setNotificationPreview(null)} />}
      <div data-rewards-tracker-section-header="loyalty-balances" style={rewardsSectionHeaderStyle}>
        <div style={rewardsResponsiveHeaderStyle}>
          <RewardsSectionDisclosureToggle
            sectionId="loyalty-balances"
            label="Track points"
            expanded={sectionExpanded}
            onToggle={() => {
              toggleSectionExpanded();
              haptic.selection();
            }}
          >
            <div style={rewardsSectionTitleClusterStyle}>
              <span style={rewardsSectionIconStyle(T.accent.primary)}>
                <Gift size={16} />
              </span>
              <div style={rewardsSectionTitleContentStyle}>
                <div style={rewardsSectionTitleStyle}>Track points</div>
                <span style={rewardsSectionStatusPillStyle(T.accent.primary)}>
                  {summary.total} {summary.total === 1 ? "program" : "programs"}
                </span>
              </div>
            </div>
          </RewardsSectionDisclosureToggle>
          <div style={rewardsSectionActionClusterStyle}>
            <Button size="small" variant="tertiary" icon={showForm ? undefined : <Plus size={12} />} onClick={() => { setSectionExpanded(true); if (showForm) resetForm(); else beginAdd(); }} style={rewardsSectionActionStyle(T.accent.primary)}>
              {showForm ? "Close" : "Add"}
            </Button>
          </div>
        </div>
        {sectionExpanded && programs.length === 0 && (
          <div data-rewards-tracker-body="true" style={{ minWidth: 0, display: "grid", gap: 6 }}>
          <div style={rewardsSectionHelperTextStyle}>
            Monitor balances and expiration risk.
          </div>
          </div>
        )}
      </div>

      <div id="loyalty-balances-content" data-rewards-section-content="loyalty-balances" hidden={!sectionExpanded} style={{ display: sectionExpanded ? "contents" : "none" }}>
      {programs.length > 0 && (
        <RewardsMetricStrip
          name="loyalty-programs"
          compact
          metrics={[
            { label: "Programs", value: String(summary.total), detail: gateProEnabled ? "Tracked locally" : `${FREE_LOYALTY_PROGRAM_LIMIT} free`, tone: T.accent.primary },
            { label: "Total points", value: formatPrivatePoints(summary.totalPoints, privacyMode), detail: programs.some((program) => program.cardEstimate) ? "Official + card estimates" : "Manual balances", tone: T.text.primary },
            { label: "Est. value", value: formatPrivateEstimate(summary.estimatedValue, privacyMode), detail: "Educational estimate", tone: T.status.green },
          ]}
        />
      )}

      {showForm && (
        <RewardsEntrySheet
          open
          onClose={resetForm}
          eyebrow="Loyalty workspace"
          title={editingId ? "Edit loyalty balance" : "Add loyalty balance"}
          description="Keep the balance current and add only the expiration details you want Catalyst to monitor."
          accent={T.accent.primary}
        >
          <LoyaltyProgramEditor
            editing={Boolean(editingId)}
            form={form}
            setForm={setForm}
            programOptions={programOptions}
            hasSelectedCatalogEntry={Boolean(selectedCatalogEntry)}
            eligibleEstimateCards={eligibleEstimateCards}
            gateProEnabled={gateProEnabled}
            trackingToggleActive={trackingToggleActive}
            onSelectCatalogProgram={selectCatalogProgram}
            onTrackingPreview={() => setTrackingTogglePreview(true)}
            onUpgrade={showUpgrade}
            onInfo={(message) => toast.info(message)}
            onClose={resetForm}
            onSubmit={submitProgram}
          />
        </RewardsEntrySheet>
      )}

      {programs.length > 0 && (
        <LoyaltyProgramRows
          programs={programs}
          customValuations={customValuations}
          privacyMode={privacyMode}
          quickEditId={quickEditId}
          quickBalance={quickBalance}
          onQuickBalanceChange={setQuickBalance}
          onSaveQuickBalance={saveQuickBalance}
          onCancelQuickBalance={() => setQuickEditId(null)}
          onBeginQuickBalance={(program) => { setQuickEditId(program.id); setQuickBalance(String(program.balance)); }}
          onRefreshEstimate={refreshCardEstimate}
          onEdit={beginEdit}
          onDelete={deleteProgram}
        />
      )}

      {programs.length > 0 && <button
        type="button"
        role="switch"
        aria-checked={includeEstimate}
        aria-label="Include estimated points value in net worth"
        data-loyalty-net-worth-toggle="true"
        onClick={toggleNetWorthEstimate}
        style={{
          width: "100%",
          display: "grid",
          gridTemplateColumns: "36px minmax(0, 1fr) auto",
          alignItems: "center",
          gap: 8,
          padding: "8px 0",
          border: 0,
          borderTop: `1px solid ${T.border.subtle}`,
          borderBottom: `1px solid ${T.border.subtle}`,
          borderRadius: 0,
          background: "transparent",
          color: T.text.secondary,
          textAlign: "left",
          boxShadow: "none",
          cursor: "pointer",
        }}
      >
        <span
          aria-hidden="true"
          style={{
            width: 34,
            height: 20,
            padding: 2,
            display: "flex",
            alignItems: "center",
            justifyContent: includeEstimate ? "flex-end" : "flex-start",
            borderRadius: 999,
            border: `1px solid ${includeEstimate ? T.status.green : T.border.default}`,
            background: includeEstimate ? `${T.status.green}26` : T.bg.surface,
            transition: "background 0.18s ease, border-color 0.18s ease",
          }}
        >
          <span style={{ width: 14, height: 14, borderRadius: "50%", background: includeEstimate ? T.status.green : T.text.dim, boxShadow: T.shadow.sm }} />
        </span>
        <span style={{ minWidth: 0, display: "grid", gap: 1 }}>
          <strong style={{ color: T.text.primary, fontSize: 12, lineHeight: 1.25 }}>Include points estimate in net worth</strong>
          <span style={{ color: T.text.dim, fontSize: 10.5, lineHeight: 1.3 }}>Future audit snapshots</span>
        </span>
        <span style={{ color: includeEstimate ? T.status.green : T.text.dim, fontFamily: T.font.mono, fontSize: 10.5, fontWeight: 900, whiteSpace: "nowrap" }}>
          {includeEstimate ? `+${formatPrivateEstimate(summary.estimatedValue, privacyMode)}` : "Off"}
        </span>
      </button>}
      </div>
    </section>
  );
}
