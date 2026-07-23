/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import CardPortfolioTab from "./CardPortfolioTab.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  current: { parsed: { status: "GREEN" }, isTest: false },
  fixtureCards: [
    {
      id: "card_1",
      institution: "Chase",
      name: "Sapphire Preferred",
      nickname: "Travel Card",
      balance: 1234.56,
      limit: 5000,
      last4: "4242",
    },
  ],
  financialConfig: {},
  navState: {},
  bankAccountSectionProps: null as { focusAccountIds?: string[] } | null,
  clearNavState: vi.fn(),
  onDemoAudit: vi.fn(),
  privacyMode: false,
  setCards: vi.fn(),
}));

vi.mock("../components/EmptyState.js", () => ({
  EmptyStateActionButton: ({
    children,
    icon,
    tone,
    variant,
    withDivider,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon?: React.ReactNode; tone?: string; variant?: string; withDivider?: boolean }) => (
    <button type="button" {...props}>
      {icon}
      {children}
    </button>
  ),
  EmptyStateActionRail: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  default: ({ title, description, action, teachingHint }: { title: string; description: string; action?: React.ReactNode; teachingHint?: React.ReactNode }) => (
    <section>
      <h2>{title}</h2>
      <p>{description}</p>
      {action}
      {teachingHint}
    </section>
  ),
}));

vi.mock("../components/EmptyStateTopAnchor.js", () => ({
  EMPTY_STATE_ACTION_MIN_WIDTH: 150,
  EMPTY_STATE_FLUSH_TOP_PADDING: 0,
  EMPTY_STATE_STAGE_MAX_WIDTH: 680,
  EmptyStateDemoAction: ({ onDemoAudit, demoActive }: { onDemoAudit?: () => void; demoActive: boolean }) => (
    <button type="button" onClick={onDemoAudit}>
      {demoActive ? "Demo data active" : "Load demo data"}
    </button>
  ),
  EmptyStateProBannerFrame: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("../contexts/AuditContext.js", () => ({
  useAudit: () => ({ current: mocks.current }),
}));

vi.mock("../contexts/NavigationContext.js", () => ({
  useNavigation: () => ({
    navState: mocks.navState,
    clearNavState: mocks.clearNavState,
  }),
}));

vi.mock("../contexts/PortfolioContext.js", async () => {
  const ReactModule = await import("react");
  const value = () => ({
    cards: mocks.fixtureCards,
    setCards: mocks.setCards,
    bankAccounts: [],
    setBankAccounts: vi.fn(),
    renewals: [],
    setRenewals: vi.fn(),
    isPortfolioReady: true,
    cardCatalog: [],
  });
  const PortfolioContext = ReactModule.createContext(value());
  return {
    PortfolioContext,
    usePortfolio: () => ReactModule.useContext(PortfolioContext) || value(),
  };
});

vi.mock("../contexts/SettingsContext.js", () => ({
  useSettings: () => ({ financialConfig: mocks.financialConfig, setFinancialConfig: vi.fn() }),
}));

vi.mock("../dashboard/useDashboardData.js", () => ({
  default: () => ({
    portfolioMetrics: {
      netWorth: 101000,
      liquidCash: 2500,
      totalDebtBalance: 0,
      ccDebt: 1234.56,
      totalInvestmentsDisplay: 0,
      totalInvestments: 0,
    },
    movePlan: {
      activeCount: 0,
      reconciledCount: 0,
      highlights: [],
      cardTargets: {},
      bankTargets: {},
    },
  }),
}));

vi.mock("../haptics.js", () => ({
  haptic: {
    light: vi.fn(),
    medium: vi.fn(),
    selection: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock("../hooks/useResponsiveLayout.js", () => ({
  useResponsiveLayout: () => ({ isNarrowPhone: false, isTablet: false }),
}));

vi.mock("../investmentHoldings.js", () => ({
  clearDeletedManualHolding: (value: unknown) => value,
}));

vi.mock("../identitySession.js", () => ({ refreshIdentitySessionWithAppleIdentityToken: vi.fn(async () => undefined) }));

vi.mock("../logger.js", () => ({
  log: {
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

vi.mock("../plaid/portfolioFlow.js", () => ({
  applyBalanceSync: vi.fn(),
  autoMatchAccounts: vi.fn(),
  connectBank: vi.fn(async () => null),
  fetchBalancesAndLiabilities: vi.fn(async () => ({ cards: [], bankAccounts: [] })),
  fetchInvestmentHoldings: vi.fn(async () => []),
  getConnections: vi.fn(async () => []),
  mergeInvestmentHoldingsIntoPlaidInvestments: vi.fn(),
  purgeBrokenConnections: vi.fn(async () => undefined),
  reassignStoredPlaidLink: vi.fn(async () => undefined),
  saveConnectionLinks: vi.fn(async () => undefined),
}));

vi.mock("../plaidDuplicateResolution.js", () => ({
  buildPortfolioDuplicateReviewGroups: () => [],
  findLikelyBankDuplicates: () => [],
  findLikelyCardDuplicates: () => [],
  reviewPlaidDuplicateCandidates: () => ({ cards: [], bankAccounts: [] }),
  setDuplicateGroupAcknowledged: vi.fn(),
}));

vi.mock("../portfolio/BankAccountsSection.js", () => ({
  default: (props: { focusAccountIds?: string[] }) => {
    mocks.bankAccountSectionProps = props;
    return <section>Bank accounts section</section>;
  },
}));

vi.mock("../portfolio/GoalSnapshotStrip.js", async () => {
  const { default: GoalSnapshotStripContent } = await import("../portfolio/GoalSnapshotStripContent.js");
  return { default: GoalSnapshotStripContent };
});

vi.mock("../portfolio/CreditUtilizationWidget.js", () => ({
  default: () => <section>Credit utilization widget</section>,
}));

vi.mock("../portfolio/CreditCardsSection.js", async () => {
  const { usePortfolio } = await import("../contexts/PortfolioContext.js");
  const money = (value: number) => {
    if (mocks.privacyMode) return "$••••••";
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
  };
  return {
    default: () => {
      const { cards } = usePortfolio();
      const total = cards.reduce((sum: number, card: { balance?: number }) => sum + Number(card.balance || 0), 0);
      return (
        <section>
          <h2>Credit Cards</h2>
          <div>{cards.length} {cards.length === 1 ? "card" : "cards"} {money(total)}</div>
          {cards.map((card: { id: string; institution?: string; name?: string; nickname?: string; balance?: number; limit?: number }) => {
            const limit = Number(card.limit || 0);
            const balance = Number(card.balance || 0);
            const utilization = limit > 0 ? Math.round((balance / limit) * 100) : null;
            return (
              <div key={card.id}>
                <div>{card.institution}</div>
                <div>{card.nickname || card.name}</div>
                <div>{money(balance)}</div>
                {limit > 0 ? <div>{money(limit)}</div> : null}
                {utilization != null ? <div>{utilization}%</div> : null}
              </div>
            );
          })}
        </section>
      );
    },
  };
});

vi.mock("../portfolio/InvestmentsSection.js", () => ({ default: () => <section>Investments section</section> }));

vi.mock("../portfolio/OtherAssetsSection.js", () => ({
  default: ({ visibleSections = ["goals", "assets", "debts"] }: { visibleSections?: readonly string[] }) => (
    <>
      {visibleSections.includes("goals") ? <section>Goals section</section> : null}
      {visibleSections.includes("assets") ? <section>Assets section</section> : null}
      {visibleSections.includes("debts") ? <section>Debts &amp; Loans</section> : null}
    </>
  ),
}));

vi.mock("../portfolio/TransactionsSection.js", () => ({ default: () => <section>Transactions section</section> }));

vi.mock("../portfolio/addTrackedEntity.js", () => ({
  appendOtherAssetToConfig: (config: unknown) => config,
  appendSavingsGoalToConfig: (config: unknown) => config,
}));

vi.mock("../portfolio/cardVault/model.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../portfolio/cardVault/model.js")>()),
  mergePlaidBankDuplicate: vi.fn(),
  mergePlaidCardDuplicate: vi.fn(),
}));

vi.mock("../portfolio/plaidStatus.js", () => ({
  formatPlaidSyncDateTimeLabel: () => null,
  getLatestPlaidSyncDate: () => null,
  getStalePlaidInstitutions: () => [],
  groupPlaidSyncIssues: () => [],
  splitPlaidInstitutionsByReconnect: () => ({ connectedButCached: [], reconnectRequired: [] }),
  summarizeReconnectRequired: () => "",
  trackPlaidStaleSnapshotSeen: vi.fn(async () => undefined),
}));

vi.mock("../privacyDisplay.js", () => ({
  PRIVATE_CURRENCY_MASK: "$••••••",
  maskCurrencyNode: (node: React.ReactNode, privacyMode: boolean) => {
    if (!privacyMode || typeof node !== "string") return node;
    return node.replace(/\$[\d,.]+/g, "$••••••");
  },
  maskCurrencyText: (value: string) => String(value || "").replace(/\$[\d,.]+/g, "$••••••"),
  usePrivacyMode: () => mocks.privacyMode,
}));

vi.mock("../subscription.js", () => ({
  IAP_PRODUCTS: { monthly: "monthly", yearly: "yearly", lifetime: "lifetime" },
  getOrCreateDeviceId: vi.fn(async () => "test-device"),
  shouldShowGating: () => true,
}));

vi.mock("../usePlaidSync.js", () => ({
  PLAID_STALE_SYNC_THRESHOLD_MS: 86400000,
  formatPlaidSyncDateShort: () => null,
  usePlaidSync: () => ({
    syncState: { phase: "idle", issues: [] },
    refreshPlaid: vi.fn(async () => undefined),
  }),
}));

vi.mock("./AddAccountSheet.js", () => ({
  default: ({ show, step }: { show: boolean; step: string | null }) => (
    show ? <div role="dialog">Add account sheet {step || "root"}</div> : null
  ),
}));

vi.mock("./ProBanner.js", () => ({ default: ({ label }: { label: string }) => <section>{label}</section> }));

vi.mock("./ProPaywall.js", () => ({ default: ({ source }: { source: string }) => <div role="dialog">Paywall {source}</div> }));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function renderPortfolio(props: Partial<React.ComponentProps<typeof CardPortfolioTab>> = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(<CardPortfolioTab onDemoAudit={mocks.onDemoAudit} {...props} />);
  });
}

function buttonByAria(label: string) {
  return Array.from(container?.querySelectorAll<HTMLButtonElement>("button") || [])
    .find((button) => button.getAttribute("aria-label") === label);
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function flushLazy() {
  await flush();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  mocks.current = { parsed: { status: "GREEN" }, isTest: false };
  mocks.financialConfig = {};
  mocks.navState = {};
  mocks.bankAccountSectionProps = null;
  mocks.clearNavState.mockClear();
  mocks.onDemoAudit.mockClear();
  mocks.privacyMode = false;
  mocks.setCards.mockClear();
  window.confirm = vi.fn(() => false);
});

afterEach(() => {
  if (root) {
    act(() => {
      root?.unmount();
    });
  }
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

describe("CardPortfolioTab component wiring", () => {
  it("renders the card portfolio fixture and card totals", async () => {
    renderPortfolio({ proEnabled: true });
    await flush();

    expect(container?.textContent).toContain("Credit Cards");
    expect(container?.textContent).toContain("Chase");
    expect(container?.textContent).toContain("$1,234.56");
    expect(container?.textContent).toContain("$5,000.00");
    expect(container?.textContent).toContain("25%");
  });

  it("shows the manual-balance hint only while the Vault has fewer than two tracked items", async () => {
    renderPortfolio({ proEnabled: true });
    await flush();
    expect(container?.textContent).toContain("Manual balances are saved on this iPhone");

    act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;
    mocks.financialConfig = {
      savingsGoals: [{ name: "Emergency fund", targetAmount: 5000, currentAmount: 500 }],
    };

    renderPortfolio({ proEnabled: true });
    await flush();
    expect(container?.textContent).not.toContain("Manual balances are saved on this iPhone");
  });

  it("aligns goal progress with the investments value column", async () => {
    mocks.financialConfig = {
      savingsGoals: [{ name: "Emergency fund", targetAmount: 5000, currentAmount: 500 }],
    };
    renderPortfolio({ proEnabled: true });
    await flushLazy();

    const investmentsLabel = Array.from(container?.querySelectorAll<HTMLElement>("span") || [])
      .find((node) => node.textContent === "INVESTMENTS");
    const investmentsRow = investmentsLabel?.parentElement;
    const goalsRow = container?.querySelector<HTMLElement>("[data-portfolio-goal-snapshot='true']");
    const goalsValue = goalsRow?.querySelector<HTMLElement>("[data-fit-text='portfolio-goal-value']");

    expect(investmentsRow).toBeTruthy();
    expect(goalsRow).toBeTruthy();
    expect(investmentsRow?.style.display).toBe("grid");
    expect(investmentsRow?.style.gridTemplateColumns).toBe(goalsRow?.style.gridTemplateColumns);
    expect(goalsValue?.style.textAlign).toBe("left");
  });

  it("masks balances and limits when privacy mode is enabled", async () => {
    mocks.privacyMode = true;
    renderPortfolio({ proEnabled: true });
    await flush();

    expect(container?.textContent).toContain("$••••••");
    expect(container?.textContent).not.toContain("$1,234.56");
    expect(container?.textContent).not.toContain("$5,000.00");
  });

  it("opens the add-account sheet from the header action", async () => {
    renderPortfolio({ proEnabled: true });

    await act(async () => {
      buttonByAria("Add account")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });
    await flush();

    expect(container?.textContent).toContain("Add account sheet root");
  });

  it("uses demo portfolio cards from the active test audit", async () => {
    mocks.current = {
      parsed: { status: "GREEN" },
      isTest: true,
      demoPortfolio: {
        cards: [
          {
            id: "demo_card",
            institution: "Demo Bank",
            name: "Demo Rewards",
            balance: 88,
            limit: 800,
          },
        ],
        bankAccounts: [],
        renewals: [],
      },
    };
    renderPortfolio({ proEnabled: true });
    await flush();

    expect(container?.textContent).toContain("Demo Bank");
    expect(container?.textContent).toContain("$88.00");
    expect(container?.textContent).not.toContain("Chase");
  });

  it("forwards normalized idle-cash account targets into the Vault account section", async () => {
    mocks.navState = { setupHighlight: "portfolio-vault", savingsAccountIds: [" pw-savings ", "", "pw-savings"] };
    renderPortfolio({ proEnabled: true });
    await flush();
    expect(mocks.bankAccountSectionProps?.focusAccountIds).toEqual(["pw-savings"]);
    expect(mocks.clearNavState).toHaveBeenCalledTimes(1);
  });

  it("orders Vault liabilities before cash, goals, assets, and recent transactions", async () => {
    renderPortfolio({ proEnabled: true });
    await flushLazy();

    const orderedGroup = container?.querySelector<HTMLElement>("[data-vault-content-group='ordered-sections']");
    const orderedText = orderedGroup?.textContent || "";
    const labels = [
      "Credit Cards",
      "Debts & Loans",
      "Bank accounts section",
      "Investments section",
      "Goals section",
      "Assets section",
      "Transactions section",
    ];
    const positions = labels.map((label) => orderedText.indexOf(label));

    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((left, right) => left - right)).toEqual(positions);
    expect(orderedGroup?.querySelector<HTMLElement>("[data-vault-order='cash']")?.style.marginTop).toBe("8px");
  });

  it("renders the empty vault entry points and demo action", async () => {
    mocks.current = { parsed: null, isTest: true, demoPortfolio: { cards: [], bankAccounts: [], renewals: [] } };
    renderPortfolio({ proEnabled: false });
    await flush();

    expect(container?.textContent).toContain("Build Your Vault");
    expect(container?.textContent).toContain("Add an account");
    expect(container?.textContent).toContain("Link with Plaid");
    expect(container?.textContent).toContain("Demo data active");

    await act(async () => {
      Array.from(container?.querySelectorAll<HTMLButtonElement>("button") || [])
        .find((button) => button.textContent?.trim() === "Demo data active")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });
    expect(mocks.onDemoAudit).toHaveBeenCalledTimes(1);
  });
});
