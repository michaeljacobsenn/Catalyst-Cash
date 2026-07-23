  import React,{ useState,type Dispatch,type SetStateAction } from "react";
  import type { BankAccount,Card,CatalystCashConfig,Renewal } from "../../types/index.js";
  import { T } from "../constants.js";
  import { useAudit } from "../contexts/AuditContext.js";
  import { useNavigation } from "../contexts/NavigationContext.js";
  import { usePortfolio } from "../contexts/PortfolioContext.js";
  import { useSettings } from "../contexts/SettingsContext.js";
  import { Calendar, ReceiptText, Wallet } from "../icons";
  import { ViewToggle } from "../ui.js";
import BudgetTab from "./BudgetTab.js";
import CashFlowCalendar from "./CashFlowCalendar.js";
import RenewalsTab from "./RenewalsTab.js";
import type { RenewalDraftState } from "./renewals/model";
import type { SavingsOpportunityFocusRequest } from "./renewals/useSavingsOpportunityFocus";
import type { DetectedRenewalSuggestion } from "../renewalLedgerLinks/types.js";

type CashflowView = "renewals" | "budget" | "calendar";

interface ToastApi {
  success?: (message: string) => void;
  error?: (message: string) => void;
  info?: (message: string) => void;
  warn?: (message: string) => void;
}

interface CashflowTabProps {
  onRunAudit?: (() => void) | undefined;
  onDemoAudit?: (() => void) | undefined;
  toast?: ToastApi | undefined;
  proEnabled?: boolean;
  privacyMode?: boolean;
  themeTick?: number;
}

interface SwitchCashflowViewEvent extends Event {
  detail: CashflowView;
}

interface ViewToggleProps {
  options: Array<{ id: CashflowView; label: string; icon?: React.ComponentType<{ size?: number; strokeWidth?: number }> }>;
  active: CashflowView;
  onChange: Dispatch<SetStateAction<CashflowView>> | ((value: CashflowView) => void);
  variant?: "pill" | "underline";
}

interface BudgetTabProps {
  onRunAudit?: (() => void) | undefined;
  onDemoAudit?: (() => void) | undefined;
  toast?: ToastApi | undefined;
  embedded?: boolean;
  proEnabled?: boolean;
  privacyMode?: boolean;
}

interface RenewalsTabProps {
  proEnabled?: boolean;
  embedded?: boolean;
  privacyMode?: boolean;
  themeTick?: number;
  onDemoAudit?: (() => void) | undefined;
  toolbarSlot?: HTMLElement | null;
  prefillRenewalDraft?: RenewalPrefillRequest | null;
  onPrefillRenewalDraftConsumed?: (() => void) | undefined;
  focusSavingsOpportunity?: SavingsOpportunityFocusRequest | null;
  onFocusSavingsOpportunityConsumed?: (() => void) | undefined;
}

interface RenewalPrefillRequest {
  draft: RenewalDraftState;
  evidence?: DetectedRenewalSuggestion | null;
  suggestionId?: string | null;
  nonce?: string | number | null;
}

const TypedViewToggle = ViewToggle as unknown as (props: ViewToggleProps) => React.ReactNode;
const TypedBudgetTab = BudgetTab as unknown as (props: BudgetTabProps) => React.ReactNode;
const TypedRenewalsTab = RenewalsTab as unknown as (props: RenewalsTabProps) => React.ReactNode;

export default function CashflowTab({ onRunAudit, onDemoAudit, toast, proEnabled = false, privacyMode = false, themeTick = 0 }: CashflowTabProps) {
  const [activeView, setActiveView] = useState<CashflowView>("renewals");
  const [highlightedView, setHighlightedView] = useState<string | null>(null);
  const [pendingRenewalDraft, setPendingRenewalDraft] = useState<RenewalPrefillRequest | null>(null);
  const [pendingRenewalSavingsFocus, setPendingRenewalSavingsFocus] = useState<SavingsOpportunityFocusRequest | null>(null);
  const consumeRenewalSavingsFocus = React.useCallback(() => {
    setPendingRenewalSavingsFocus(null);
  }, []);
  // Right-aligned slot in the tab row that the active view fills with its own
  // contextual actions (Bills view portals its Add / Card Options cluster here).
  const [toolbarSlot, setToolbarSlot] = useState<HTMLElement | null>(null);
  const { navState, clearNavState } = useNavigation();
  const { current } = useAudit();
  const { cards, renewals } = usePortfolio();
  const { financialConfig } = useSettings();
  const _cashflowTypesAnchor: {
    cards?: Card[];
    bankAccounts?: BankAccount[];
    renewals?: Renewal[];
    financialConfig?: CatalystCashConfig;
  } = {};
  void _cashflowTypesAnchor;

  // Catch the custom event to switch views programmatically
  React.useEffect(() => {
    const handleSwitch = (event: Event): void => {
      const customEvent = event as SwitchCashflowViewEvent;
      if (customEvent.detail === "budget" || customEvent.detail === "renewals" || customEvent.detail === "calendar") {
        setActiveView(customEvent.detail);
      }
    };
    window.addEventListener("switch-cashflow-view", handleSwitch);
    return () => window.removeEventListener("switch-cashflow-view", handleSwitch);
  }, []);

  React.useEffect(() => {
    const requested = navState as {
      cashflowView?: CashflowView;
      setupHighlight?: string | null;
      renewalDraft?: RenewalDraftState | null;
      renewalEvidence?: DetectedRenewalSuggestion | null;
      suggestedExpenseId?: string | null;
      renewalSavingsFocus?: SavingsOpportunityFocusRequest | null;
      ts?: string | number | null;
    } | null;
    if (requested?.cashflowView === "budget" || requested?.cashflowView === "renewals" || requested?.cashflowView === "calendar") {
      setActiveView(requested.cashflowView);
      setHighlightedView(requested.setupHighlight || null);
      if (requested.cashflowView === "renewals" && requested.renewalDraft) {
        setPendingRenewalDraft({
          draft: requested.renewalDraft,
          evidence: requested.renewalEvidence || null,
          suggestionId: requested.suggestedExpenseId || null,
          nonce: requested.ts || Date.now(),
        });
      }
      if (requested.cashflowView === "renewals" && requested.renewalSavingsFocus) {
        setPendingRenewalSavingsFocus(requested.renewalSavingsFocus);
      }
      clearNavState();
    }
  }, [clearNavState, navState]);

  React.useEffect(() => {
    if (!highlightedView) return undefined;
    const timer = window.setTimeout(() => {
      setHighlightedView(null);
    }, 2200);
    return () => window.clearTimeout(timer);
  }, [highlightedView]);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0, position: "relative" }}>
      <style>{`
@keyframes setupSurfaceGlow {
  0%, 100% { box-shadow: none; }
  18%, 72% {
    box-shadow:
      inset 0 1px 0 ${T.accent.emerald}32,
      inset 0 -1px 0 ${T.accent.emerald}22,
      inset 0 0 34px ${T.accent.emerald}0F;
  }
}
@media (max-width: 560px) {
  .cashflow-view-toolbar {
    display: grid !important;
    grid-template-columns: minmax(0, 1fr);
    gap: 2px !important;
    padding-bottom: 2px !important;
  }
  .cashflow-view-toolbar > [data-cashflow-toolbar-slot="true"] {
    width: 100%;
    min-height: 28px;
    justify-content: flex-end;
    overflow: visible;
  }
  .cashflow-view-toolbar [data-cashflow-toolbar-actions="true"] {
    width: 100%;
    max-width: 100%;
    justify-content: flex-end !important;
  }
}
      `}</style>
      <div
        className="cashflow-view-toolbar"
        style={{
          padding: "4px 16px 0 16px",
          background: "transparent",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          flexShrink: 0,
        }}
      >
        <TypedViewToggle
          options={[
            { id: "renewals", label: "Bills", icon: ReceiptText },
            { id: "budget", label: "Budget", icon: Wallet },
            { id: "calendar", label: "Calendar", icon: Calendar },
          ]}
          active={activeView}
          onChange={setActiveView}
          variant="underline"
        />
        <div
          ref={setToolbarSlot}
          data-cashflow-toolbar-slot="true"
          style={{ display: "inline-flex", alignItems: "center", justifyContent: "flex-end", minWidth: 0, flexShrink: 0 }}
        />
      </div>

      <div style={{ flex: 1, minHeight: 0, position: "relative" }}>
        <div style={{ display: activeView === "budget" ? "block" : "none", height: "100%", minHeight: 0 }}>
          <TypedBudgetTab onRunAudit={onRunAudit} onDemoAudit={onDemoAudit} toast={toast} embedded proEnabled={proEnabled} privacyMode={privacyMode} />
        </div>
        <div style={{ display: activeView === "renewals" ? "block" : "none", height: "100%", minHeight: 0, animation: highlightedView === "cashflow-renewals" ? "setupSurfaceGlow 2.1s ease-out 1" : undefined }}>
          <TypedRenewalsTab
            proEnabled={proEnabled}
            embedded
            privacyMode={privacyMode}
            themeTick={themeTick}
            onDemoAudit={onDemoAudit}
            toolbarSlot={activeView === "renewals" ? toolbarSlot : null}
            prefillRenewalDraft={activeView === "renewals" ? pendingRenewalDraft : null}
            onPrefillRenewalDraftConsumed={() => setPendingRenewalDraft(null)}
            focusSavingsOpportunity={activeView === "renewals" ? pendingRenewalSavingsFocus : null}
            onFocusSavingsOpportunityConsumed={consumeRenewalSavingsFocus}
          />
        </div>
        <div style={{ display: activeView === "calendar" ? "block" : "none", height: "100%", minHeight: 0, overflowY: "auto" }}>
          <div className="page-body" style={{ width: "100%", maxWidth: 768, margin: "0 auto" }}>
            <CashFlowCalendar
              config={financialConfig}
              cards={cards}
              renewals={renewals}
              checkingBalance={Number(current?.form?.checking || financialConfig?.checkingBalance || 0)}
              {...(current?.form?.date || current?.date ? { snapshotDate: current?.form?.date || current?.date } : {})}
              proEnabled={proEnabled || Boolean(current?.isTest || current?.isDemoHistory)}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
