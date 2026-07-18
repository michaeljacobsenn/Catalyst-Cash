/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DetectedRenewalSuggestion } from "../../renewalLedgerLinks/types.js";

vi.mock("../../components/BrandMark.js", () => ({
  default: ({ identifier, allowBrandGlyphs, size, style }: { identifier: string; allowBrandGlyphs?: boolean; size: string; style?: React.CSSProperties }) => (
    <span data-brand-mark={identifier} data-brand-glyphs={String(allowBrandGlyphs)} data-size={size} style={style} />
  ),
}));
vi.mock("../../haptics.js", () => ({ haptic: { light: vi.fn(), selection: vi.fn() } }));
vi.mock("../../privacyDisplay.js", () => ({
  usePrivacyMode: () => false,
  maskCurrencyText: () => "$••.••",
}));

import DetectedSubscriptionsCard from "./DetectedSubscriptionsCard";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function suggestion(id: string, overrides: Partial<DetectedRenewalSuggestion> = {}): DetectedRenewalSuggestion {
  return {
    id,
    dismissalKey: id,
    name: id === "spotify" ? "Spotify" : id,
    merchantKey: id,
    transactionIds: [`${id}-may`, `${id}-jun`, `${id}-jul`],
    occurrenceCount: 3,
    evidenceLevel: "confirmed_recurring",
    amountStability: "stable",
    cycleAmountCents: 1299,
    monthlyAmountCents: 1299,
    annualAmountCents: 15588,
    interval: 1,
    intervalUnit: "months",
    cadence: "monthly",
    nextDue: "2026-08-15",
    lastSeenAt: "2026-07-15",
    paymentSource: { id: "card-1", type: "card", label: "Freedom Unlimited" },
    seriesId: id,
    laneId: `${id}-lane`,
    matchTier: "strong",
    category: "music",
    source: "detected",
    amount: 12.99,
    chargedTo: "Freedom Unlimited",
    chargedToId: "card-1",
    chargedToType: "card",
    txDate: "2026-07-15",
    frequency: "monthly",
    ...overrides,
  };
}

function renderCard(detected: DetectedRenewalSuggestion[], onReview = vi.fn(), onNotRecurring = vi.fn()) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(
    <DetectedSubscriptionsCard detected={detected} onReviewSuggestion={onReview} onNotRecurring={onNotRecurring} />
  ));
  return { onReview, onNotRecurring };
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.clearAllMocks();
});

describe("DetectedSubscriptionsCard", () => {
  it("uses a canonical local-safe brand mark and compact human evidence", () => {
    renderCard([suggestion("spotify")]);

    const section = document.body.querySelector("section.detected-renewals-card");
    const row = document.body.querySelector("article.detected-renewals-card__row");
    const actions = document.body.querySelector('[role="group"][aria-label="Actions for Spotify"]');
    const brandMark = document.body.querySelector<HTMLElement>('[data-brand-mark="spotify"]');
    expect(section?.getAttribute("aria-labelledby")).toBe("detected-renewals-title");
    expect(row).toBeTruthy();
    expect(actions).toBeTruthy();
    expect(actions?.textContent).toContain("Strong match");
    expect(document.body.querySelector(".detected-renewals-card__name-row")?.textContent).not.toContain("Strong match");
    expect(brandMark?.getAttribute("data-brand-glyphs")).toBe("false");
    expect(brandMark?.style.width).toBe("34px");
    expect(document.body.textContent).toContain("$12.99");
    expect(document.body.textContent).toContain("3 posted · Jul 15");
    expect(document.body.querySelector(".detected-renewals-card__evidence")?.getAttribute("aria-label")).toBe(
      "3 posted charges · last Jul 15 · Payment source: Freedom Unlimited"
    );
    expect(document.body.textContent).toContain("Strong match");
    expect(document.body.textContent).not.toContain("07-15-2026");
  });

  it("keeps actions explicit and sends the reviewed suggestion", () => {
    const { onReview, onNotRecurring } = renderCard([suggestion("spotify")]);
    const review = document.body.querySelector<HTMLButtonElement>('button[aria-label="Review suggested recurring expense Spotify"]');
    const reject = document.body.querySelector<HTMLButtonElement>('button[aria-label="Mark Spotify as not recurring"]');

    act(() => review?.click());
    act(() => reject?.click());

    expect(review?.dataset.size).toBe("medium");
    expect(reject?.dataset.size).toBe("medium");
    expect(review?.dataset.variant).toBe("tertiary");
    expect(reject?.dataset.variant).toBe("tertiary");
    expect(review?.style.minHeight).toBe("44px");
    expect(reject?.style.minHeight).toBe("44px");
    expect(reject?.textContent).toBe("Not Recurring");
    expect(onReview).toHaveBeenCalledWith(expect.objectContaining({ id: "spotify" }));
    expect(onNotRecurring).toHaveBeenCalledWith(expect.objectContaining({ id: "spotify" }));
  });

  it("keeps possible matches out of the list and collapses beyond two suggestions", () => {
    renderCard([
      suggestion("spotify"),
      suggestion("electric", { matchTier: "likely", amountStability: "variable" }),
      suggestion("insurance"),
      suggestion("possible", { matchTier: "possible" }),
    ]);

    expect(document.body.textContent).toContain("Show 1 more suggestion");
    expect(document.body.textContent).not.toContain("insurance");
    expect(document.body.textContent).not.toContain("possible");

    const showMore = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes("Show 1 more"));
    act(() => showMore?.click());
    expect(document.body.textContent).toContain("insurance");
  });
});
