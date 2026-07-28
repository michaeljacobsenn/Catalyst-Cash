  import { createContext,useContext,useMemo,type Dispatch,type MutableRefObject,type ReactNode,type SetStateAction } from "react";
  import type {
    AuditRecord,
    BankAccount,
    Card as CardType,
    CatalystCashConfig,
    MoveCheckState,
    Renewal,
  } from "../../types/index.js";
  import type { AppTab } from "./NavigationContext.js";

interface OverlayContextValue {
  tab: AppTab;
  showGuide: boolean;
  setShowGuide: Dispatch<SetStateAction<boolean>>;
  transactionFeedTab: AppTab | null;
  setTransactionFeedTab: (tab: AppTab | null) => void;
  proEnabled: boolean;
  loading: boolean;
  streamText: string;
  elapsed: number;
  auditLoadingPhase: "bundling" | "connecting" | "analysis" | "moves" | "finalize" | "complete";
  isTest: boolean;
  aiProvider: string;
  aiModel: string;
  activeAuditDraftView: { raw: string } | null;
  resultsBackTarget: AppTab | null;
  setResultsBackTarget: Dispatch<SetStateAction<AppTab | null>>;
  display: AuditRecord | null;
  displayMoveChecks: MoveCheckState;
  trendContextLength: number;
  setupReturnTab: AppTab | null;
  setSetupReturnTab: Dispatch<SetStateAction<AppTab | null>>;
  lastCenterTab: MutableRefObject<AppTab>;
  overlaySourceTab: AppTab | null;
  overlayBaseTab: AppTab | null;
  cards: CardType[];
  bankAccounts: BankAccount[];
  renewals: Renewal[];
  cardAnnualFees: Renewal[];
  current: AuditRecord | null;
  viewing: AuditRecord | null;
  setViewing: Dispatch<SetStateAction<AuditRecord | null>>;
  setCurrent: Dispatch<SetStateAction<AuditRecord | null>>;
  history: AuditRecord[];
  setHistory: Dispatch<SetStateAction<AuditRecord[]>>;
  financialConfig: CatalystCashConfig;
  personalRules: string;
  setPersonalRules: (value: string) => void;
  persona: "coach" | "nerd" | null;
  instructionHash: string | null;
  setInstructionHash: (value: string | null) => void;
}

interface OverlayProviderProps extends OverlayContextValue {
  children: ReactNode;
}

const OverlayContext = createContext<OverlayContextValue | null>(null);

export function OverlayProvider({ children, ...value }: OverlayProviderProps) {
  // The rest-props object is rebuilt on every parent render; memoize on the
  // individual prop values so overlay consumers only re-render when one of
  // them actually changes. The prop shape is fixed, so the spread dep list
  // has a stable length and order.
  const memoizedValue = useMemo(() => value, Object.values(value));
  return <OverlayContext.Provider value={memoizedValue}>{children}</OverlayContext.Provider>;
}

export function useOverlay() {
  const context = useContext(OverlayContext);
  if (!context) throw new Error("useOverlay must be used within an OverlayProvider");
  return context;
}
