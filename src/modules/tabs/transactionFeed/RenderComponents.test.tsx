/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Card } from "../../../types/index.js";
import type { TransactionFeedFilterAction } from "./model";
import type { TransactionRecord } from "./types";

const mocks = vi.hoisted(() => ({
  privacyMode: false,
}));

vi.mock("../../components/BrandMark.js", () => ({
  default: ({ fallback, identifier }: { fallback?: string; identifier?: string }) => <span data-brand-mark>{fallback || identifier}</span>,
}));

vi.mock("../../RewardCardVisual.js", () => ({
  default: ({ subtitle }: { subtitle?: string }) => <span data-reward-card>{subtitle}</span>,
}));

vi.mock("../../haptics.js", () => ({
  haptic: {
    light: vi.fn(),
    medium: vi.fn(),
  },
}));

vi.mock("../../privacyDisplay.js", () => ({
  maskCurrencyNode: (node: React.ReactNode, privacyMode: boolean) => {
    if (!privacyMode || typeof node !== "string") return node;
    return node.replace(/\$[\d,.]+/g, "$••••••");
  },
  maskCurrencyText: (value: string) => String(value || "").replace(/\$[\d,.]+/g, "$••••••"),
  usePrivacyMode: () => mocks.privacyMode,
}));

vi.mock("../ProPaywall.js", () => ({
  default: ({ source }: { source: string }) => <div role="dialog">Paywall {source}</div>,
}));

import { CategoryBreakdownSheet } from "./CategoryBreakdownSheet";
import { ExportMenu } from "./ExportMenu";
import { FilterControls } from "./FilterControls";
import { FilterPickerDrawer, type DrawerGestureHandlers } from "./FilterPickerDrawer";
import { MerchantCategoryRulesDrawer } from "./MerchantCategoryRulesDrawer";
import { MissedOpportunityBanner, TransactionStatsHeader } from "./StatsHeader";
import { TransactionResultsList } from "./TransactionResultsList";
import { TransactionReviewDrawer } from "./TransactionReviewDrawer";
import { createTransactionFeedFilterState } from "./model";

const noopGestures: DrawerGestureHandlers = {
  stopTouchPropagation: vi.fn(),
  onTouchStart: vi.fn(),
  onTouchMove: vi.fn(),
  onDragEnd: vi.fn((_, close) => close()),
};

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(element);
  });
}

function clickByText(text: string) {
  const button = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
    .find(candidate => candidate.textContent?.includes(text));
  expect(button).toBeTruthy();
  act(() => button?.click());
}

beforeEach(() => {
  mocks.privacyMode = false;
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("transaction feed render components", () => {
  it("renders export choices and invokes export callbacks", () => {
    const onExportCSV = vi.fn();
    const onExportJSON = vi.fn();
    render(<ExportMenu embedded={false} onExportCSV={onExportCSV} onExportJSON={onExportJSON} />);

    clickByText("Export as CSV");
    clickByText("Export as JSON");

    expect(onExportCSV).toHaveBeenCalledTimes(1);
    expect(onExportJSON).toHaveBeenCalledTimes(1);
  });

  it("masks stats and missed opportunity money in privacy mode", () => {
    mocks.privacyMode = true;
    render(
      <>
        <TransactionStatsHeader stats={{ totalSpent: 1234.56, totalReceived: 250, count: 2 }} />
        <MissedOpportunityBanner summary={{ totalMissedValue: 14.25, optimalTxns: 1, badTxns: 2, totalTxns: 3 }} />
      </>
    );

    expect(container?.textContent).toContain("$••••••");
    expect(container?.textContent).not.toContain("$1,234.56");
    expect(container?.textContent).not.toContain("$14.25");
    expect(container?.textContent).toContain("estimated potential");
    expect(container?.textContent).not.toContain("left on the table");
  });

  it("renders category breakdown rows, masks money, and toggles expansion", () => {
    const onToggle = vi.fn();
    mocks.privacyMode = true;
    render(
      <CategoryBreakdownSheet
        expanded
        onToggle={onToggle}
        breakdown={[{
          category: "groceries",
          amount: 88.12,
          previousAmount: 44.06,
          deltaAmount: 44.06,
          deltaPct: 100,
          trend: "up",
          pct: 42,
          meta: { color: "#123456", bg: "#abcdef" },
        }]}
      />
    );

    expect(container?.textContent).toContain("Groceries");
    expect(container?.textContent).toContain("$••••••");
    expect(container?.textContent).toContain("Up 100% vs prior period");
    expect(container?.textContent).not.toContain("$44.06");
    clickByText("SPENDING BREAKDOWN");
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("dispatches timeframe and picker actions from filter controls", () => {
    const dispatchFilterState = vi.fn<React.Dispatch<TransactionFeedFilterAction>>();
    const onOpenPicker = vi.fn();
    const onOpenRules = vi.fn();
    render(
      <FilterControls
        filterState={createTransactionFeedFilterState({ searchQuery: "target", activeCategory: "groceries", timeframe: "3m" })}
        dispatchFilterState={dispatchFilterState}
        searchRef={React.createRef<HTMLInputElement>()}
        showFilters
        hasFilters
        hasDateFilter
        labels={{ category: "Groceries", account: "All Accounts", timeframe: "Last 3 Months" }}
        counts={{ categories: 2, accounts: 1, rules: 1 }}
        availableHistoryLabel="Available history: 01/01/2026 - 06/01/2026"
        availableTimeframeOptions={[{ key: "all", label: "All Available", months: null }, { key: "3m", label: "Last 3 Months", months: 3 }]}
        availableDateRange={{ min: "2026-01-01", max: "2026-06-01" }}
        formatAccountLabel={value => value.replace(" - ", " · ")}
        clampCustomDate={value => value}
        onToggleFilters={vi.fn()}
        onClearFilters={vi.fn()}
        onOpenPicker={onOpenPicker}
        onOpenRules={onOpenRules}
      />
    );

    clickByText("All Available");
    clickByText("All Accounts");
    clickByText("Rules");

    expect(dispatchFilterState).toHaveBeenCalledWith({ type: "setTimeframe", value: "all" });
    expect(onOpenPicker).toHaveBeenCalledWith("account");
    expect(onOpenRules).toHaveBeenCalledTimes(1);
  });

  it("keeps the ledger search focused and reserves its clear-button slot", () => {
    const dispatchFilterState = vi.fn<React.Dispatch<TransactionFeedFilterAction>>();
    const searchRef = React.createRef<HTMLInputElement>();
    render(
      <FilterControls
        filterState={createTransactionFeedFilterState({ searchQuery: "target" })}
        dispatchFilterState={dispatchFilterState}
        searchRef={searchRef}
        showFilters={false}
        hasFilters={false}
        hasDateFilter={false}
        labels={{ category: "All Categories", account: "All Accounts", timeframe: "All Available" }}
        counts={{ categories: 2, accounts: 1, rules: 0 }}
        availableHistoryLabel="Available history"
        availableTimeframeOptions={[{ key: "all", label: "All Available", months: null }]}
        availableDateRange={{ min: "", max: "" }}
        formatAccountLabel={value => value}
        clampCustomDate={value => value}
        onToggleFilters={vi.fn()}
        onClearFilters={vi.fn()}
        onOpenPicker={vi.fn()}
        onOpenRules={vi.fn()}
      />
    );

    const input = container?.querySelector(".txn-search-input") as HTMLInputElement;
    const clearButton = container?.querySelector('button[aria-label="Clear transaction search"]') as HTMLButtonElement;
    input.focus();
    act(() => clearButton.click());

    expect(document.activeElement).toBe(input);
    expect(dispatchFilterState).toHaveBeenCalledWith({ type: "setSearchQuery", value: "" });
    expect(clearButton.dataset.visible).toBe("true");
  });

  it("dispatches category selection from the filter picker drawer", () => {
    const dispatchFilterState = vi.fn<React.Dispatch<TransactionFeedFilterAction>>();
    const onClose = vi.fn();
    render(
      <FilterPickerDrawer
        drawerRef={React.createRef<HTMLElement>()}
        picker="category"
        search=""
        activeCategory={null}
        activeAccount={null}
        categoryPickerOptions={["groceries"]}
        accountPickerGroups={[]}
        categoryIconMap={{}}
        dispatchFilterState={dispatchFilterState}
        setSearch={vi.fn()}
        onClose={onClose}
        gestureHandlers={noopGestures}
      />
    );

    clickByText("Groceries");

    expect(dispatchFilterState).toHaveBeenCalledWith({ type: "setActiveCategory", value: "groceries" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("sends payment override actions from the review drawer", () => {
    const onOverrideTransactionLink = vi.fn();
    const transaction: TransactionRecord = {
      id: "txn_1",
      date: "2026-06-01",
      amount: 32,
      description: "Coffee Shop",
      accountName: "Checking",
      institution: "Local Bank",
      rewardComparison: { usedDisplayName: "Checking", actualYield: 0, optimalYield: 3, actualRewardValue: 0, optimalRewardValue: 0.96, incrementalRewardValue: 0.96, usedCardMatched: false },
      optimalCard: { name: "Savor" },
    };
    const card: Card = { id: "card_1", institution: "Capital One", name: "Savor", last4: "1184" };
    render(
      <TransactionReviewDrawer
        drawerRef={React.createRef<HTMLElement>()}
        transaction={transaction}
        categoryOptions={["food and drink", "shopping"]}
        cardGroups={[{ label: "Capital One", cards: [card] }]}
        activeCreditCards={[card]}
        paymentCardSearch=""
        setPaymentCardSearch={vi.fn()}
        onClose={vi.fn()}
        onSaveCategoryRule={vi.fn()}
        onOverrideTransactionLink={onOverrideTransactionLink}
        gestureHandlers={noopGestures}
      />
    );

    clickByText("Savor");
    expect(onOverrideTransactionLink).not.toHaveBeenCalled();
    clickByText("Save changes");

    expect(onOverrideTransactionLink).toHaveBeenCalledWith(transaction, { linkedCardId: "card_1", linkedBankAccountId: null });
  });

  it("creates category rules from the review drawer without requiring a reward comparison", () => {
    const onSaveCategoryRule = vi.fn();
    const transaction: TransactionRecord = {
      id: "txn_rule",
      date: "2026-06-01",
      amount: 32,
      description: "Target Optical",
      merchantName: "Target Optical",
      category: "Shopping",
    };
    render(
      <TransactionReviewDrawer
        drawerRef={React.createRef<HTMLElement>()}
        transaction={transaction}
        categoryOptions={["health and wellness", "shopping"]}
        cardGroups={[]}
        activeCreditCards={[]}
        paymentCardSearch=""
        setPaymentCardSearch={vi.fn()}
        onClose={vi.fn()}
        onSaveCategoryRule={onSaveCategoryRule}
        onOverrideTransactionLink={vi.fn()}
        gestureHandlers={noopGestures}
      />
    );

    const categorySelect = document.body.querySelector<HTMLSelectElement>("select");
    expect(categorySelect).toBeTruthy();
    act(() => {
      if (categorySelect) {
        categorySelect.value = "health and wellness";
        categorySelect.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    clickByText("Save changes");

    expect(onSaveCategoryRule).toHaveBeenCalledWith(transaction, "health and wellness", "contains");
    expect(document.body.textContent).not.toContain("Search cards");
  });

  it("deletes category rules from the management drawer", () => {
    const onDeleteRule = vi.fn();
    render(
      <MerchantCategoryRulesDrawer
        drawerRef={React.createRef<HTMLElement>()}
        rules={[{
          id: "rule_1",
          pattern: "target",
          matchMode: "contains",
          category: "shopping",
          label: "Shopping",
          createdAt: "2026-06-01T00:00:00.000Z",
          updatedAt: "2026-06-01T00:00:00.000Z",
          _categoryUserSet: true,
        }]}
        onDeleteRule={onDeleteRule}
        onClose={vi.fn()}
        gestureHandlers={noopGestures}
      />
    );

    expect(container?.textContent).toContain("Target");
    const deleteButton = container?.querySelector<HTMLButtonElement>('button[aria-label="Delete target category rule"]');
    expect(deleteButton).toBeTruthy();
    act(() => deleteButton?.click());
    expect(onDeleteRule).toHaveBeenCalledWith("rule_1");
  });

  it("renders grouped rows, masks row money, and dispatches list actions", () => {
    const onToggleReview = vi.fn();
    const onShowMore = vi.fn();
    const onShowPaywall = vi.fn();
    mocks.privacyMode = true;
    render(
      <TransactionResultsList
        grouped={[{ date: "2026-06-01", total: 45.67, creditTotal: 0, txns: [{ id: "txn_1", date: "2026-06-01", amount: 45.67, description: "Bookstore", category: "shopping", rewardComparison: { usedDisplayName: "Card", actualYield: 1, optimalYield: 3, actualRewardValue: 0.45, optimalRewardValue: 1.37, incrementalRewardValue: 0.92, usedCardMatched: false, usedCardMatchConfidence: "bank", usedCardEvidenceQualified: true, homeEvidenceQualified: true, evidenceMode: "verified" }, optimalCard: { name: "Savor" } }] }]}
        stats={{ totalSpent: 45.67, totalReceived: 0, count: 1 }}
        fetchedAt="2026-06-01T12:00:00.000Z"
        filteredCount={3}
        visibleCount={1}
        visibleTransactionCount={1}
        embedded={false}
        proEnabled
        isDemoLedger={false}
        showPaywall={false}
        categoryIconMap={{}}
        reviewingTransactionId={null}
        onToggleReview={onToggleReview}
        onRemoveTransaction={undefined}
        onShowMore={onShowMore}
        onShowPaywall={onShowPaywall}
        onClosePaywall={vi.fn()}
      />
    );

    expect(container?.textContent).toContain("Bookstore");
    expect(container?.textContent).toContain("$••••••");
    expect(container?.textContent).not.toContain("$45.67");
    expect(container?.textContent).not.toContain("$0.92");
    clickByText("Set card");
    clickByText("Show More");

    expect(onToggleReview).toHaveBeenCalledWith(expect.objectContaining({ id: "txn_1" }));
    expect(onShowMore).toHaveBeenCalledTimes(1);
  });
});
