/* @vitest-environment jsdom */

import { act, useCallback, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  useWelcomeBonusOpportunityTargetFocus,
  type WelcomeBonusTargetFocusRequest,
} from "./useWelcomeBonusOpportunityTargetFocus";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function Harness({ onConsumed, onTargetFocused }: { onConsumed: () => void; onTargetFocused: (request: WelcomeBonusTargetFocusRequest) => void }) {
  const [request, setRequest] = useState<WelcomeBonusTargetFocusRequest | null>({
    bonusId: "bonus-1",
    nonce: 1,
  });
  const [expanded, setExpanded] = useState(false);
  const sectionRef = useRef<HTMLElement | null>(null);
  const consumeRequest = useCallback(() => {
    onConsumed();
    setRequest(null);
  }, [onConsumed]);
  const highlightedBonusId = useWelcomeBonusOpportunityTargetFocus({
    request,
    bonusesReady: true,
    targetExists: Boolean(request),
    hasSectionContent: true,
    sectionRef,
    onExpand: setExpanded,
    onTargetFocused,
    onConsumed: consumeRequest,
  });

  return (
    <section ref={sectionRef} tabIndex={-1} data-expanded={expanded ? "true" : "false"}>
      <div
        data-welcome-bonus-id="bonus-1"
        data-highlighted={highlightedBonusId === "bonus-1" ? "true" : undefined}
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
});

describe("useWelcomeBonusOpportunityTargetFocus", () => {
  it("keeps the exact-row highlight bounded after the parent consumes the request", () => {
    const onConsumed = vi.fn();
    const onTargetFocused = vi.fn();
    act(() => root?.render(<Harness onConsumed={onConsumed} onTargetFocused={onTargetFocused} />));

    const target = container?.querySelector<HTMLElement>("[data-welcome-bonus-id='bonus-1']");
    expect(container?.querySelector("section")?.dataset.expanded).toBe("true");
    expect(target?.dataset.highlighted).toBe("true");

    act(() => vi.advanceTimersByTime(80));

    expect(onConsumed).toHaveBeenCalledTimes(1);
    expect(onTargetFocused).toHaveBeenCalledWith({ bonusId: "bonus-1", nonce: 1 });
    expect(document.activeElement).toBe(target);
    expect(target?.dataset.highlighted).toBe("true");

    act(() => vi.advanceTimersByTime(2_119));
    expect(target?.dataset.highlighted).toBe("true");

    act(() => vi.advanceTimersByTime(1));
    expect(document.activeElement).toBe(target);
    expect(target?.dataset.highlighted).toBeUndefined();
  });
});
