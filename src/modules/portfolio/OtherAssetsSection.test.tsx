/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BankAccount, CatalystCashConfig } from "../../types/index.js";

const mockState = vi.hoisted(() => ({
  portfolio: {
    bankAccounts: [] as BankAccount[],
  },
  settings: {
    financialConfig: {} as CatalystCashConfig,
    setFinancialConfig: vi.fn(),
  },
}));

vi.mock("../components/AnimatedCollapse.js", () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("../contexts/PortfolioContext.js", () => ({
  usePortfolio: () => mockState.portfolio,
}));

vi.mock("../contexts/SettingsContext.js", () => ({
  useSettings: () => mockState.settings,
}));

vi.mock("../privacyDisplay.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../privacyDisplay.js")>()),
  usePrivacyMode: () => false,
}));

import OtherAssetsSection from "./OtherAssetsSection.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  mockState.portfolio.bankAccounts = [];
  mockState.settings.financialConfig = {
    savingsGoals: [
      {
        id: "goal-1",
        name: "Home Down Payment With A Long Planning Name",
        targetAmount: 12000,
        currentAmount: 450,
        targetDate: "2027-03-17",
      },
    ],
    otherAssets: [
      {
        id: "asset-1",
        name: "2018 Honda Civic With Extended Trim Name",
        value: 8500,
        liquid: false,
        linkedDebtId: "debt-1",
      },
    ],
    excludedOtherAssetIds: ["other-asset:asset-1"],
    nonCardDebts: [
      {
        id: "debt-1",
        name: "Old Utility Collection With A Long Creditor Name",
        type: "collections",
        balance: 760,
        apr: 0,
        minPayment: 0,
        collectionStatus: "active",
        collectionAgency: "Northstar Recovery",
        originalCreditor: "Metro Utilities",
        linkedAssetId: "asset-1",
      },
    ],
    excludedNonCardDebtIds: ["non-card-debt:debt-1"],
  } as CatalystCashConfig;
  mockState.settings.setFinancialConfig = vi.fn();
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
  vi.clearAllMocks();
});

function renderSection(visibleSections?: ReadonlyArray<"goals" | "assets" | "debts">) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <OtherAssetsSection
        collapsedSections={{ savingsGoals: false, otherAssets: false, debts: false }}
        setCollapsedSections={vi.fn()}
        openSheet={vi.fn()}
        visibleSections={visibleSections}
      />
    );
  });
}

describe("OtherAssetsSection row layout", () => {
  it("uses the rebranded headings and renders only requested Vault sections", () => {
    renderSection(["goals", "assets"]);

    const headings = Array.from(container?.querySelectorAll("h2") || []).map((heading) => heading.textContent);
    expect(headings).toEqual(["Goals", "Assets"]);
    expect(container?.textContent).not.toContain("Debts & Loans");
  });

  it("keeps asset and debt names on the title line while chips and metadata use full-width rows", () => {
    renderSection();

    const assetTitleLine = container?.querySelector('[data-variant="vault-other-asset"] [data-vault-row-title-line="true"]');
    const assetChipLine = container?.querySelector('[data-variant="vault-other-asset"] [data-vault-row-chip-line="true"]');
    const assetValueAction = container?.querySelector('[data-variant="vault-other-asset"] [data-vault-row-value-action="true"]');
    const assetEdit = container?.querySelector<HTMLButtonElement>('[data-variant="vault-other-asset"] button[aria-label^="Edit"]');
    expect(assetTitleLine?.textContent).toContain("2018 Honda Civic With Extended Trim Name");
    expect(assetTitleLine?.textContent).toContain("$8,500.00");
    expect(assetTitleLine?.textContent).not.toContain("ILLIQUID");
    expect(assetValueAction?.textContent).toContain("$8,500.00");
    // Explicit min sizing beats the global 44px button floor, which otherwise
    // inflates the title line into a phantom blank row.
    expect(assetEdit?.style.width).toBe("28px");
    expect(assetEdit?.style.minHeight).toBe("28px");
    expect(assetEdit?.style.maxHeight).toBe("28px");
    expect(assetChipLine?.textContent).toContain("ILLIQUID");
    expect(assetChipLine?.textContent).toContain("Excluded");
    expect(assetChipLine?.textContent).toContain("Include");
    // The Include/Exclude pill mirrors investmentActionButtonStyle: pinned to
    // the 20px chip line with a uniform 56px floor instead of the global 44px.
    const assetInclusion = assetChipLine?.querySelector<HTMLButtonElement>("button");
    expect(assetInclusion?.style.minHeight).toBe("20px");
    expect(assetInclusion?.style.maxHeight).toBe("20px");
    expect(assetInclusion?.style.minWidth).toBe("56px");
    expect((assetChipLine as HTMLElement | null)?.style.marginTop).toBe("0px");
    expect((assetTitleLine?.parentElement as HTMLElement | null)?.style.gap).toBe("0px");

    const debtTitleLine = container?.querySelector('[data-variant="vault-debt"] [data-vault-row-title-line="true"]');
    const debtChipLine = container?.querySelector('[data-variant="vault-debt"] [data-vault-row-chip-line="true"]');
    const debtMetaLine = container?.querySelector('[data-variant="vault-debt"] [data-vault-row-meta="true"]');
    const debtValueAction = container?.querySelector('[data-variant="vault-debt"] [data-vault-row-value-action="true"]');
    const debtEdit = container?.querySelector<HTMLButtonElement>('[data-variant="vault-debt"] button[aria-label^="Edit"]');
    expect(debtTitleLine?.textContent).toContain("Old Utility Collection With A Long Creditor Name");
    expect(debtTitleLine?.textContent).toContain("$760.00");
    expect(debtTitleLine?.textContent).not.toContain("COLLECTIONS");
    expect(debtValueAction?.textContent).toContain("$760.00");
    expect(debtEdit?.style.width).toBe("28px");
    expect(debtEdit?.style.minHeight).toBe("28px");
    expect(debtEdit?.style.maxHeight).toBe("28px");
    expect(debtChipLine?.textContent).toContain("COLLECTIONS");
    expect(debtChipLine?.textContent).toContain("ACTIVE");
    expect(debtChipLine?.textContent).toContain("Excluded");
    expect(debtChipLine?.textContent).toContain("Include");
    expect((debtChipLine as HTMLElement | null)?.style.marginTop).toBe("0px");
    expect(debtMetaLine?.textContent).toBe("Collector: Northstar Recovery · Original: Metro Utilities");
    expect(debtTitleLine?.compareDocumentPosition(debtChipLine as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(debtChipLine?.compareDocumentPosition(debtMetaLine as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("places savings goal target metadata between the name and progress row", () => {
    renderSection();

    const goalRow = container?.querySelector('[data-vault-row="savings-goal"]');
    const goalTitle = goalRow?.querySelector('[data-vault-row-title="true"]');
    const goalMeta = goalRow?.querySelector('[data-vault-row-meta="true"]');
    const goalProgress = goalRow?.querySelector('[data-vault-row-progress="true"]');
    const goalEdit = goalRow?.querySelector<HTMLButtonElement>('button[aria-label^="Edit"]');
    expect(goalTitle?.textContent).toContain("Home Down Payment With A Long Planning Name");
    expect((goalRow as HTMLElement | null)?.style.gap).toBe("0px");
    expect(goalEdit?.style.width).toBe("28px");
    expect(goalEdit?.style.minHeight).toBe("28px");
    expect(goalEdit?.style.maxHeight).toBe("28px");
    expect(goalMeta?.textContent).toContain("Target: 2027-03-17");
    expect(goalProgress?.textContent).toContain("$450 / $12,000");
    expect(goalProgress?.textContent).toContain("4%");
    expect(goalTitle?.compareDocumentPosition(goalMeta as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(goalMeta?.compareDocumentPosition(goalProgress as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
