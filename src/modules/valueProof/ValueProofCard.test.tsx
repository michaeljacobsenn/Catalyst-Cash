/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import ValueProofCard, { renderDashboardHeadline } from "./ValueProofCard";
import type { ValueProofLineItem, ValueProofResult, ValueProofTransactionDetail } from "./model";

vi.mock("../funnelAnalytics.js", () => ({
  trackValueProofBreakdownOpened: vi.fn(),
}));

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

function buttonContaining(text: string) {
  const button = [...document.querySelectorAll("button")].find((item) => item.textContent?.includes(text));
  expect(button).toBeTruthy();
  return button as HTMLButtonElement;
}

function detail(index: number, overrides: Partial<ValueProofTransactionDetail> = {}): ValueProofTransactionDetail {
  return {
    id: `detail-${index}`,
    date: `2026-06-${String(index).padStart(2, "0")}T12:00:00`,
    amountCents: 1000 + index,
    cardUsed: "SavorOne",
    bestCardName: "Freedom Flex",
    actualRewardCents: 34,
    optimalRewardCents: 59,
    missedCents: 25,
    earningMath: "3% effective rewards on food and drink with SavorOne → $0.34 est.",
    deltaMath: "earned $0.34 on SavorOne; Freedom Flex would have earned $0.59 → missed $0.25 est.",
    ...overrides,
  };
}

function valueProofWithLines(lines: ValueProofLineItem[]): ValueProofResult {
  const foundLines = lines.filter((line) => line.kind === "found");
  const missedLines = lines.filter((line) => line.kind === "missed");
  return {
    period: "ytd",
    totalFoundCents: foundLines.reduce((sum, line) => sum + line.cents, 0),
    totalMissedCents: missedLines.reduce((sum, line) => sum + line.cents, 0),
    components: [
      {
        component: "realized_rewards",
        foundCents: foundLines.reduce((sum, line) => sum + line.cents, 0),
        missedCents: 0,
        lines: foundLines,
      },
      {
        component: "missed_rewards",
        foundCents: 0,
        missedCents: missedLines.reduce((sum, line) => sum + line.cents, 0),
        lines: missedLines,
      },
    ],
    foundLines,
    missedLines,
    excludedDemo: false,
  };
}

function renderCard(display: ValueProofResult, overrides: Partial<React.ComponentProps<typeof ValueProofCard>["valueProof"]> = {}) {
  render(
    <ValueProofCard
      valueProof={{
        display,
        ytd: display,
        allTime: display,
        shouldDisplay: true,
        loading: false,
        ...overrides,
      }}
    />
  );
  act(() => {
    buttonContaining("Tracked value identified").click();
  });
}

function uncountedLine(id: string, label: string, cents: number, detail: string): ValueProofLineItem {
  return {
    id,
    component: "renewal_savings",
    kind: "found",
    cents,
    label,
    detail,
    source: "Cancelled renewals",
    estimated: true,
  };
}

function textPosition(value: string) {
  const index = document.body.textContent?.indexOf(value) ?? -1;
  expect(index).toBeGreaterThanOrEqual(0);
  return index;
}

describe("ValueProofCard breakdown", () => {
  it("keeps a zero-dollar user-attested payout visible without claiming verified value", () => {
    const display = valueProofWithLines([]);
    display.totalProjectedCents = 0;
    display.totalAttestedCents = 0;
    display.components[0].uncountedLines = [{
      id: "signup:unvalued-payout",
      component: "signup_bonus",
      kind: "found",
      cents: 0,
      label: "Received · Travel Card",
      detail: "10,000 points posted; no current USD valuation.",
      source: "User confirmed",
      valueStatus: "user_attested",
    }];

    render(
      <ValueProofCard
        valueProof={{ display, ytd: display, allTime: display, shouldDisplay: true, loading: false }}
      />
    );

    expect(document.body.textContent).toContain("Payout Awaiting Verification");
    expect(document.body.textContent).toContain("Projected or user-confirmed value stays outside verified totals");
    expect(document.body.textContent).not.toContain("Tracked value identified");
  });

  it("removes production worker punctuation immediately after the rendered amount", () => {
    const line: ValueProofLineItem = {
      id: "renewal:copy",
      component: "renewal_savings",
      kind: "found",
      cents: 2000,
      label: "Hulu",
      detail: "Billing stopped",
      source: "Savings outcome provider",
    };

    render(
      <ValueProofCard
        valueProof={{
          display: valueProofWithLines([line]),
          ytd: valueProofWithLines([line]),
          allTime: valueProofWithLines([line]),
          shouldDisplay: true,
          loading: false,
          config: { copyTemplates: { dashboard: "Tracked value identified: {amount}." } },
        }}
      />
    );

    expect(document.body.textContent).toContain("Tracked value identified: $20");
    expect(document.body.textContent).not.toContain("Tracked value identified: $20.");
  });

  it("preserves legitimate sentence punctuation when the template ends in a word", () => {
    expect(renderDashboardHeadline(
      "Tracked value identified: {amount}. Details remain private.",
      "$287.20"
    )).toBe("Tracked value identified: $287.20. Details remain private.");
  });

  it("expands aggregated merchant rows and paginates large detail lists", () => {
    const appleLine: ValueProofLineItem = {
      id: "found:merchant:apple",
      component: "realized_rewards",
      kind: "found",
      cents: 139,
      label: "Apple",
      detail: "12 purchases · $1.39 est.",
      source: "Stored ledger",
      estimated: true,
      transactionCount: 12,
      transactionDetails: Array.from({ length: 12 }, (_, index) => detail(index + 1, {
        id: `apple-${index + 1}`,
        cardUsed: "Apple Card",
      })),
    };

    renderCard(valueProofWithLines([appleLine]));

    expect(document.body.textContent).toContain("Apple (12)");
    expect(document.body.textContent).not.toContain("Jun 1, 2026");

    act(() => {
      buttonContaining("Apple (12)").click();
    });

    expect(document.body.textContent).toContain("Jun 1, 2026");
    expect(document.body.textContent).toContain("Jun 10, 2026");
    expect(document.body.textContent).not.toContain("Jun 11, 2026");
    expect(document.body.textContent).toContain("Show 2 more");

    act(() => {
      buttonContaining("Show 2 more").click();
    });

    expect(document.body.textContent).toContain("Jun 12, 2026");
  });

  it("renders missed delta math and persists merchant exclusion from expanded rows", async () => {
    const excludeMerchantFromPotential = vi.fn(async () => true);
    const missedLine: ValueProofLineItem = {
      id: "missed:merchant:stone-house",
      component: "missed_rewards",
      kind: "missed",
      cents: 25,
      label: "The Stone House",
      detail: "1 purchase · $0.25 est.",
      source: "Stored ledger",
      estimated: true,
      transactionCount: 1,
      merchantExclusionPattern: "the stone house",
      transactionDetails: [detail(8)],
    };

    renderCard(valueProofWithLines([missedLine]), { excludeMerchantFromPotential });

    act(() => {
      buttonContaining("The Stone House").click();
    });

    expect(document.body.textContent).toContain("earned $0.34 on SavorOne; Freedom Flex would have earned $0.59 → missed $0.25 est.");

    await act(async () => {
      buttonContaining("Don't count this merchant").click();
    });

    expect(excludeMerchantFromPotential).toHaveBeenCalledWith({
      merchantName: "The Stone House",
      pattern: "the stone house",
      label: "The Stone House",
    });
  });

  it("left-aligns reward rows on stable columns and labels every estimate honestly", () => {
    const foundLine: ValueProofLineItem = {
      id: "found:merchant:buy-pods-now",
      component: "realized_rewards",
      kind: "found",
      cents: 1667,
      label: "Buy Pods Now",
      detail: "3 purchases · $16.67 est.",
      source: "Stored ledger",
      estimated: true,
      transactionCount: 3,
      transactionDetails: [detail(1), detail(2), detail(3)],
    };
    const missedLine: ValueProofLineItem = {
      id: "missed:merchant:doordash",
      component: "missed_rewards",
      kind: "missed",
      cents: 238,
      label: "DoorDash",
      detail: "1 purchase · $2.38 est.",
      source: "Stored ledger",
      estimated: true,
      transactionCount: 1,
      transactionDetails: [detail(4)],
    };

    renderCard(valueProofWithLines([foundLine, missedLine]));

    expect(document.body.textContent).toContain("Estimated Card Rewards");
    expect(document.body.textContent).toContain("Potential Rewards Missed");
    expect(document.body.textContent).toContain("Estimated from stored purchases and matched-card reward rates. Not counted until issuer evidence is recorded.");
    expect(document.body.textContent).toContain("Estimated incremental upside versus the card used. Potential only; not counted.");
    expect(document.body.textContent).toContain("3 purchases · matched-card estimate");
    expect(document.body.textContent).toContain("1 purchase · incremental estimate");
    expect(document.body.textContent).not.toContain("3 purchases · $16.67 est.");

    const label = [...document.querySelectorAll("div")].find((node) => node.textContent === "Buy Pods Now (3)" && node.childElementCount === 0);
    const row = label?.closest("div[style*='grid-template-columns']");
    const labelButton = label?.closest("button");
    const amount = row?.children.item(1) as HTMLElement | null;
    const detailsButton = row?.querySelector('button[aria-label="Expand Buy Pods Now"]') as HTMLButtonElement | null;

    expect(row?.getAttribute("style")).toContain("grid-template-columns: minmax(0, 1fr) minmax(62px, auto) 76px");
    expect(row?.getAttribute("style")).toContain("align-items: center");
    expect(labelButton?.getAttribute("style")).toContain("justify-content: start");
    expect(labelButton?.getAttribute("style")).toContain("align-content: center");
    expect(amount?.textContent).toBe("$16.67");
    expect(amount?.getAttribute("style")).toContain("align-self: center");
    expect(amount?.getAttribute("style")).toContain("font-variant-numeric: tabular-nums");
    expect(detailsButton?.getAttribute("style")).toContain("width: 76px");
    expect(detailsButton?.getAttribute("style")).toContain("height: 44px");
    expect(detailsButton?.style.background).toBe("transparent");
    expect(detailsButton?.style.borderStyle).toBe("none");
    expect(detailsButton?.style.borderRadius).toBe("0px");
  });

  it("keeps the amount and Details affordance separated in renewal savings rows at narrow width", () => {
    const originalInnerWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 320 });
    try {
      const renewalLine: ValueProofLineItem = {
        id: "renewal:hulu:2000",
        component: "renewal_savings",
        kind: "found",
        cents: 2000,
        label: "Hulu",
        detail: "Billing stopped — one estimated $20 charge avoided",
        source: "Cancelled renewals",
        estimated: true,
      };
      const removedLine: ValueProofLineItem = {
        id: "renewal:removed:acura",
        component: "renewal_savings",
        kind: "found",
        cents: 68200,
        label: "Acura",
        detail: "Still tracked as an active renewal — nothing avoided yet",
        source: "Cancelled renewals",
        estimated: true,
      };
      const display: ValueProofResult = {
        period: "all_time",
        totalFoundCents: 2000,
        totalMissedCents: 0,
        components: [
          { component: "renewal_savings", foundCents: 2000, missedCents: 0, lines: [renewalLine], uncountedLines: [removedLine] },
        ],
        foundLines: [renewalLine],
        missedLines: [],
        excludedDemo: false,
      };

      renderCard(display);

      const amountCell = [...document.querySelectorAll("div")].find((node) => node.textContent === "$20" && node.childElementCount === 0);
      expect(amountCell).toBeTruthy();
      expect(amountCell?.textContent).toBe("$20");
      const countedChip = [...document.querySelectorAll("div")].find((node) => node.textContent === "Counted" && node.childElementCount === 0);
      expect(countedChip).toBeFalsy();
      expect(document.body.textContent).toContain("1 item not counted · Why?");
      expect(document.body.textContent).not.toContain("Removed items · not counted");
      expect(document.body.textContent).not.toContain("Still tracked as an active renewal — nothing avoided yet");

      act(() => {
        buttonContaining("1 item not counted").click();
      });

      expect(document.body.textContent).toContain("Still tracked as an active renewal — nothing avoided yet");
      const removedAmountCell = [...document.querySelectorAll("div")].find((node) => node.textContent === "$682" && node.childElementCount === 0);
      expect(removedAmountCell?.outerHTML).not.toContain("line-through");
      expect(removedAmountCell?.getAttribute("style")).toContain("align-self: center");
      const acuraLabel = [...document.querySelectorAll("div")].find((node) => node.textContent === "Acura" && node.childElementCount === 0);
      const row = acuraLabel?.closest("div[style*='grid-template-columns']");
      expect(row?.getAttribute("style")).toContain("width: 100%");
      expect(row?.getAttribute("style")).toContain("justify-self: stretch");
      expect(row?.getAttribute("style")).toContain("align-items: center");
      expect(acuraLabel?.closest("button")?.getAttribute("style")).toContain("justify-content: start");
      expect(acuraLabel?.closest("button")?.getAttribute("style")).toContain("justify-items: start");
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: originalInnerWidth });
    }
  });

  it("groups uncounted renewal rows by reason with actionable items first", () => {
    const renewalLine = uncountedLine(
      "renewal:spotify:599",
      "Spotify Student",
      599,
      "Billing stopped — one estimated $5.99 charge avoided"
    );
    const display: ValueProofResult = {
      period: "all_time",
      totalFoundCents: 599,
      totalMissedCents: 0,
      components: [
        {
          component: "renewal_savings",
          foundCents: 599,
          missedCents: 0,
          lines: [renewalLine],
          uncountedLines: [
            uncountedLine("renewal:removed:acura", "Acura", 68200, "Still tracked as an active renewal — nothing avoided yet"),
            uncountedLine("renewal:removed:applecare", "AppleCare+", 1088, "Charges are still going through — nothing avoided yet"),
            uncountedLine("renewal:removed:cap-one", "Capital One Payment", 350000, "Loan, card, or transfer-style payment — not a countable service"),
            uncountedLine("renewal:removed:pens", "Uni Ball Pens", 1400, "No repeat charges found for this item"),
            uncountedLine("renewal:removed:ink", "Printer Ink", 4225, "No repeat charges found for this item"),
            uncountedLine("renewal:removed:dorm", "Dorm Deposit", 50000, "No repeat charges found for this item"),
          ],
        },
      ],
      foundLines: [renewalLine],
      missedLines: [],
      excludedDemo: false,
    };

    renderCard(display);

    act(() => {
      buttonContaining("6 items not counted").click();
    });

    expect(textPosition("Acura")).toBeLessThan(textPosition("AppleCare+"));
    expect(textPosition("AppleCare+")).toBeLessThan(textPosition("1 loan or card payment — payments aren't savings"));
    expect(textPosition("1 loan or card payment — payments aren't savings")).toBeLessThan(textPosition("3 one-time purchases"));
    expect(document.body.textContent).not.toContain("Uni Ball Pens");
    expect(document.body.textContent).not.toContain("No repeat charges found for this item");
    expect(buttonContaining("3 one-time purchases").textContent).not.toContain("$");
    expect(buttonContaining("1 loan or card payment").textContent).not.toContain("$3,500");

    act(() => {
      buttonContaining("3 one-time purchases").click();
    });

    expect(textPosition("Dorm Deposit")).toBeLessThan(textPosition("Printer Ink"));
    expect(textPosition("Printer Ink")).toBeLessThan(textPosition("Uni Ball Pens"));
    expect(document.body.textContent).toContain("$500");
    expect(document.body.textContent).toContain("$14");
    expect(document.body.textContent).not.toContain("No repeat charges found for this item");
  });

  it("labels the all-time fallback explicitly in the breakdown header", () => {
    const allTime = valueProofWithLines([
      {
        id: "found:merchant:apple",
        component: "realized_rewards",
        kind: "found",
        cents: 700,
        label: "Apple",
        detail: "1 purchase · $7 est.",
        source: "Stored ledger",
        estimated: true,
        transactionCount: 1,
      },
    ]);
    allTime.period = "all_time";
    const emptyYtd = valueProofWithLines([]);

    renderCard(allTime, { ytd: emptyYtd, allTime, minDisplayCents: 500 });

    expect(document.body.textContent).toContain("All-time");
    expect(document.body.textContent).toContain("Nothing counted yet this year");
    expect(document.body.textContent).not.toContain("YTD is under $5");
    expect(document.body.textContent).not.toContain("below the display threshold; this card is showing all-time");
  });
});
