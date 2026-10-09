/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { haptic } from "../../haptics.js";
import { buildHomeRewardOpportunityEvidence } from "../../rewardsDecisionContext.js";
import { analyzeTransactionRewards } from "./derived";
import { normalizeLedgerReviewFilter } from "./model";
import type { TransactionRecord } from "./types";
import { filterLedgerRewardReviewTransactions, useLedgerRewardReviewMode } from "./useLedgerRewardReviewMode";

vi.mock("../../haptics.js", () => ({
  haptic: {
    light: vi.fn(),
  },
}));

vi.mock("./derived", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./derived")>();
  return {
    ...actual,
    analyzeTransactionRewards: vi.fn(actual.analyzeTransactionRewards),
  };
});

type HookProps = Parameters<typeof useLedgerRewardReviewMode>[0];
type HookResult = ReturnType<typeof useLedgerRewardReviewMode>;

function reviewTransaction(
  id: string,
  merchantName: string,
  match: Pick<NonNullable<TransactionRecord["rewardComparison"]>, "usedCardMatched" | "usedCardMatchConfidence"> & { homeEvidenceQualified?: boolean }
): TransactionRecord {
  return {
    id,
    date: "2026-07-20",
    amount: 40,
    merchantName,
    optimalCard: { name: "Better Card" },
    rewardComparison: {
      usedDisplayName: "Used payment method",
      actualYield: 1,
      optimalYield: 3,
      actualRewardValue: 0.4,
      optimalRewardValue: 1.2,
      incrementalRewardValue: 0.8,
      ...match,
    },
  };
}

const baseProps: HookProps = {
  ledgerFilter: "reward-misses",
  categorizedTransactions: [],
  cards: [],
  customValuations: undefined,
  activeOffers: [],
  proEnabled: true,
  isDemoLedger: false,
};

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let latestResult: HookResult | null = null;

function Harness(props: HookProps) {
  latestResult = useLedgerRewardReviewMode(props);
  return null;
}

function renderHookHarness(props: HookProps) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(<Harness {...props} />));
  expect(latestResult).toBeTruthy();
  return () => latestResult as HookResult;
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  latestResult = null;
  vi.clearAllMocks();
});

describe("useLedgerRewardReviewMode", () => {
  it("applies the sanitized merchant scope and confirmed payment-source requirement", () => {
    const filter = normalizeLedgerReviewFilter({
      type: "reward-misses",
      merchantKeys: [" Uber Eats "],
      confirmedOnly: true,
    });
    expect(filterLedgerRewardReviewTransactions([
      reviewTransaction("confirmed-card", "UBER EATS", { usedCardMatched: true, usedCardMatchConfidence: "high" }),
      reviewTransaction("confirmed-bank", "Uber Eats", { usedCardMatched: false, usedCardMatchConfidence: "bank" }),
      reviewTransaction("low-confidence-card", "Uber Eats", { usedCardMatched: true, usedCardMatchConfidence: "low" }),
      reviewTransaction("unknown-confidence-card", "Uber Eats", { usedCardMatched: true, usedCardMatchConfidence: "none" }),
      reviewTransaction("inferred-card", "Uber Eats", { usedCardMatched: false, usedCardMatchConfidence: "high" }),
      reviewTransaction("other-merchant", "DoorDash", { usedCardMatched: true, usedCardMatchConfidence: "high" }),
    ], filter).map((transaction) => transaction.id)).toEqual(["confirmed-card", "confirmed-bank"]);
  });

  it("keeps NYS DTF Home merchant scopes aligned with Ledger variants", () => {
    const homeEvidence = buildHomeRewardOpportunityEvidence({
      sourceStale: false,
      sourceFetchedAt: "2026-07-21T12:00:00.000Z",
      referenceTime: "2026-07-21T12:00:00.000Z",
      missedTransactions: [
        {
          id: "nys-tax",
          merchantName: "NYS DTF PIT Tax Paymnt",
          delta: 12,
          date: "2026-07-20",
          usedCardMatched: true,
          usedCardMatchConfidence: "high",
          sourceScopeComplete: true,
          ruleEvidenceVerified: true,
        },
      ],
    });
    const filter = normalizeLedgerReviewFilter({
      type: "reward-misses",
      merchantKeys: homeEvidence.topReviewMerchants.map((merchant) => merchant.merchantKey),
      transactionIds: homeEvidence.topReviewMerchants.flatMap((merchant) => merchant.transactionIds),
      confirmedOnly: true,
      homeEvidenceOnly: true,
    });

    expect(homeEvidence.topReviewMerchants).toEqual([
      expect.objectContaining({ merchantKey: "nys dtf" }),
    ]);
    expect(filterLedgerRewardReviewTransactions([
      reviewTransaction("nys-tax", "Nys Dtf Pit Rtn Paymen", {
        usedCardMatched: true,
        usedCardMatchConfidence: "high",
        homeEvidenceQualified: true,
      }),
    ], filter).map((transaction) => transaction.id)).toEqual(["nys-tax"]);
  });

  it("keeps a Home CTA on the exact source-backed rows even for the same merchant", () => {
    const filter = normalizeLedgerReviewFilter({
      type: "reward-misses",
      merchantKeys: ["Uber Eats"],
      transactionIds: ["verified", "unverified"],
      confirmedOnly: true,
      homeEvidenceOnly: true,
    });
    const transactions = [
      reviewTransaction("verified", "Uber Eats", {
        usedCardMatched: true,
        usedCardMatchConfidence: "high",
        homeEvidenceQualified: true,
      }),
      reviewTransaction("unverified", "Uber Eats", {
        usedCardMatched: true,
        usedCardMatchConfidence: "high",
        homeEvidenceQualified: false,
      }),
      reviewTransaction("not-in-home-evidence", "Uber Eats", {
        usedCardMatched: true,
        usedCardMatchConfidence: "high",
        homeEvidenceQualified: true,
      }),
    ];

    expect(filterLedgerRewardReviewTransactions(transactions, filter).map((transaction) => transaction.id))
      .toEqual(["verified"]);
  });

  it("fails a structured empty merchant scope closed while legacy strings still match all", () => {
    const transactions = [
      reviewTransaction("confirmed", "Uber Eats", { usedCardMatched: true, usedCardMatchConfidence: "high" }),
      reviewTransaction("inferred", "DoorDash", { usedCardMatched: false, usedCardMatchConfidence: "medium" }),
    ];
    const structuredFilter = normalizeLedgerReviewFilter({
      type: "reward-misses",
      merchantKeys: ["POS PURCHASE"],
      confirmedOnly: true,
    });
    const legacyFilter = normalizeLedgerReviewFilter("reward-misses");

    expect(structuredFilter?.merchantScope).toBe("selected");
    expect(filterLedgerRewardReviewTransactions(transactions, structuredFilter)).toEqual([]);
    expect(legacyFilter?.merchantScope).toBe("all");
    expect(filterLedgerRewardReviewTransactions(transactions, legacyFilter).map((transaction) => transaction.id))
      .toEqual(["confirmed", "inferred"]);
  });

  it("activates from the ledger filter and exits back to the full ledger", () => {
    const onExit = vi.fn();
    const getResult = renderHookHarness({ ...baseProps, onExit });

    expect(getResult().reviewModeActive).toBe(true);
    expect(getResult().ledgerReviewMode.title).toBe("Rewards Decisions to Review · 0");

    act(() => getResult().exitReviewMode());

    expect(haptic.light).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(getResult().reviewModeActive).toBe(false);
  });

  it("lets a concrete non-reward destination replace a sticky review mode", () => {
    const getResult = renderHookHarness(baseProps);
    expect(getResult().reviewModeActive).toBe(true);

    act(() => {
      root?.render(
        <Harness
          {...baseProps}
          ledgerFilter={{ type: "expense", renewalId: "renewal-1" }}
        />
      );
    });
    expect(getResult().reviewModeActive).toBe(false);

    act(() => {
      root?.render(<Harness {...baseProps} ledgerFilter={null} />);
    });
    expect(getResult().reviewModeActive).toBe(false);

    act(() => {
      root?.render(<Harness {...baseProps} ledgerFilter="reward-misses" />);
    });
    expect(getResult().reviewModeActive).toBe(true);

    act(() => {
      root?.render(<Harness {...baseProps} ledgerFilter={undefined} />);
    });
    expect(getResult().reviewModeActive).toBe(true);
  });

  it("clears the review scope when the Ledger view becomes inactive", () => {
    const getResult = renderHookHarness(baseProps);
    expect(getResult().reviewModeActive).toBe(true);

    act(() => {
      root?.render(<Harness {...baseProps} scopeActive={false} />);
    });
    expect(getResult().reviewModeActive).toBe(false);

    act(() => {
      root?.render(<Harness {...baseProps} ledgerFilter={null} scopeActive />);
    });
    expect(getResult().reviewModeActive).toBe(false);
  });

  it("keeps the review filter gated for free non-demo ledgers", () => {
    const getResult = renderHookHarness({ ...baseProps, proEnabled: false });

    expect(getResult().reviewModeActive).toBe(true);
    expect(getResult().reviewModeGated).toBe(true);
  });

  it("skips the full reward rescan outside an active, ungated review mode", () => {
    renderHookHarness({
      ...baseProps,
      ledgerFilter: null,
      categorizedTransactions: [
        reviewTransaction("confirmed", "Uber Eats", {
          usedCardMatched: true,
          usedCardMatchConfidence: "high",
        }),
      ],
    });
    expect(analyzeTransactionRewards).not.toHaveBeenCalled();

    act(() => {
      root?.render(
        <Harness
          {...baseProps}
          categorizedTransactions={[]}
          proEnabled={false}
        />
      );
    });
    expect(analyzeTransactionRewards).not.toHaveBeenCalled();

    act(() => {
      root?.render(<Harness {...baseProps} categorizedTransactions={[]} />);
    });
    expect(analyzeTransactionRewards).toHaveBeenCalledTimes(1);
  });
});
