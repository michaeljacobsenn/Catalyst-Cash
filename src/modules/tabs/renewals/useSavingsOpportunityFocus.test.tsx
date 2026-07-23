/* @vitest-environment jsdom */

import React, { useCallback, useState } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  useSavingsOpportunityFocus,
  type SavingsOpportunityFocusRequest,
} from "./useSavingsOpportunityFocus";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function Harness({
  onExpand,
  onConsumed,
}: {
  onExpand: (expanded: boolean) => void;
  onConsumed: () => void;
}) {
  useSavingsOpportunityFocus({
    request: {
      opportunityId: "renewal-1",
      origin: "dashboard_potential_opportunities",
      observedAt: "2026-07-20",
      nonce: 1,
    },
    opportunities: [{
      id: "price-hike-1",
      kind: "price_hike",
      renewalId: "renewal-1",
      name: "Streaming Plan",
      cadence: "monthly",
      annualDeltaCents: 6_000,
      detectedAt: "2026-07-20",
      confidence: "high",
    }],
    onExpand,
    onConsumed,
  });
  return null;
}

function ConsumingHarness({ onConsumed }: { onConsumed: () => void }) {
  const [request, setRequest] = useState<SavingsOpportunityFocusRequest | null>({
    opportunityId: "renewal-1",
    origin: "dashboard_potential_opportunities" as const,
    observedAt: "2026-07-20",
    nonce: 1,
  });
  const consume = useCallback(() => {
    onConsumed();
    setRequest(null);
  }, [onConsumed]);
  const highlightedOpportunityId = useSavingsOpportunityFocus({
    request,
    opportunities: [{
      id: "price-hike-1",
      kind: "price_hike",
      renewalId: "renewal-1",
      name: "Streaming Plan",
      cadence: "monthly",
      annualDeltaCents: 6000,
      detectedAt: "2026-07-20",
      confidence: "high",
    }],
    onExpand: vi.fn(),
    onConsumed: consume,
  });
  return (
    <div
      data-savings-opportunity-target="renewal-1"
      data-highlighted={highlightedOpportunityId === "renewal-1" ? "true" : undefined}
      tabIndex={-1}
    />
  );
}

function RevisedEvidenceHarness({ onConsumed }: { onConsumed: () => void }) {
  const highlightedOpportunityId = useSavingsOpportunityFocus({
    request: {
      opportunityId: "renewal-1",
      origin: "dashboard_potential_opportunities",
      observedAt: "2026-07-20",
      nonce: 2,
    },
    opportunities: [{
      id: "price-hike-1",
      kind: "price_hike",
      renewalId: "renewal-1",
      name: "Streaming Plan",
      cadence: "monthly",
      annualDeltaCents: 7_200,
      detectedAt: "2026-07-22",
      confidence: "high",
    }],
    onExpand: vi.fn(),
    onConsumed,
  });
  return (
    <section data-subscription-savings="true" tabIndex={-1}>
      <div
        data-savings-opportunity-target="renewal-1"
        data-highlighted={highlightedOpportunityId === "renewal-1" ? "true" : undefined}
        tabIndex={-1}
      />
    </section>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", vi.fn(() => ({
    matches: true,
    media: "(prefers-reduced-motion: reduce)",
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })));
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  const target = document.createElement("div");
  target.dataset.savingsOpportunityTarget = "renewal-1";
  target.tabIndex = -1;
  document.body.appendChild(target);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete window.toast;
});

describe("useSavingsOpportunityFocus", () => {
  it("focuses the exact row without smooth scrolling when reduced motion is requested", () => {
    const onExpand = vi.fn();
    const onConsumed = vi.fn();
    act(() => {
      root?.render(<Harness onExpand={onExpand} onConsumed={onConsumed} />);
    });
    expect(onExpand).toHaveBeenCalledWith(true);

    act(() => {
      vi.advanceTimersByTime(70);
    });

    const target = document.querySelector<HTMLElement>("[data-savings-opportunity-target='renewal-1']");
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalledWith({
      behavior: "auto",
      block: "center",
    });
    expect(document.activeElement).toBe(target);
    expect(onConsumed).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(2_200);
    });
    expect(onConsumed).toHaveBeenCalledTimes(1);
  });

  it("keeps the exact-row highlight bounded after the parent consumes the request", () => {
    document.querySelector("[data-savings-opportunity-target='renewal-1']")?.remove();
    const onConsumed = vi.fn();
    act(() => {
      root?.render(<ConsumingHarness onConsumed={onConsumed} />);
    });
    const target = container?.querySelector<HTMLElement>("[data-savings-opportunity-target='renewal-1']");
    expect(target?.dataset.highlighted).toBe("true");

    act(() => {
      vi.advanceTimersByTime(60);
    });
    expect(onConsumed).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(target);
    expect(target?.dataset.highlighted).toBe("true");

    act(() => {
      vi.advanceTimersByTime(2_139);
    });
    expect(target?.dataset.highlighted).toBe("true");

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(document.activeElement).toBe(target);
    expect(target?.dataset.highlighted).toBeUndefined();
  });

  it("falls back to the semantic section when the same renewal has newer evidence", () => {
    document.querySelector("[data-savings-opportunity-target='renewal-1']")?.remove();
    const onConsumed = vi.fn();
    const toastInfo = vi.fn();
    window.toast = { info: toastInfo } as typeof window.toast;
    act(() => {
      root?.render(<RevisedEvidenceHarness onConsumed={onConsumed} />);
    });

    act(() => {
      vi.advanceTimersByTime(80);
    });

    const section = container?.querySelector<HTMLElement>("[data-subscription-savings='true']");
    const staleRow = container?.querySelector<HTMLElement>("[data-savings-opportunity-target='renewal-1']");
    expect(document.activeElement).toBe(section);
    expect(document.activeElement).not.toBe(staleRow);
    expect(staleRow?.dataset.highlighted).toBeUndefined();
    expect(toastInfo).toHaveBeenCalledWith(
      "This bill opportunity changed or expired. Showing current Bills savings signals instead."
    );
    expect(onConsumed).toHaveBeenCalledTimes(1);
  });
});
