/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { T } from "../constants.js";
import { SignalCard, type SignalSeverity } from "./SignalCard";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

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
  delete (window as Window & { __privacyMode?: boolean }).__privacyMode;
});

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(element);
  });
}

function hexToRgb(hex: string) {
  const value = hex.replace("#", "");
  const red = Number.parseInt(value.slice(0, 2), 16);
  const green = Number.parseInt(value.slice(2, 4), 16);
  const blue = Number.parseInt(value.slice(4, 6), 16);
  return `rgb(${red}, ${green}, ${blue})`;
}

describe("SignalCard", () => {
  it("renders each severity with the expected token color", () => {
    const expected: Record<SignalSeverity, string> = {
      info: T.status.blue,
      warning: T.status.amber,
      critical: T.status.red,
      success: T.status.green,
    };

    render(
      <div>
        {(Object.keys(expected) as SignalSeverity[]).map((severity) => (
          <SignalCard key={severity} severity={severity} title={`${severity} signal`} description="Signal detail" />
        ))}
      </div>
    );

    for (const severity of Object.keys(expected) as SignalSeverity[]) {
      const node = container?.querySelector(`[data-severity="${severity}"]`) as HTMLElement | null;
      expect(node?.style.border).toContain(hexToRgb(expected[severity]));
    }
  });

  it("fires action and dismiss callbacks, with dismiss stopping propagation", () => {
    const onAction = vi.fn();
    const onDismiss = vi.fn();
    const onParentClick = vi.fn();
    render(
      <div onClick={onParentClick}>
        <SignalCard severity="warning" title="Netflix price increased" description="$15 -> $19 monthly" actionLabel="Review" onAction={onAction} onDismiss={onDismiss} />
      </div>
    );

    const buttons = Array.from(container?.querySelectorAll("button") || []);
    act(() => {
      buttons.find((button) => button.getAttribute("aria-label") === "Dismiss signal")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onParentClick).not.toHaveBeenCalled();

    act(() => {
      buttons.find((button) => button.textContent?.includes("Review"))?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onParentClick).toHaveBeenCalledTimes(1);
  });

  it("renders compact mode for inline row placement", () => {
    render(<SignalCard compact severity="critical" title="Price up 26%" description="Review renewal" />);

    const card = container?.querySelector("[data-compact='true']") as HTMLElement | null;
    expect(card).toBeTruthy();
    expect(card?.style.padding).toBe(`${T.spacing.sm - T.spacing.xs / 2}px ${T.spacing.md}px`);
    expect(card?.textContent).toContain("Price up 26%");
  });

  it("renders dense flat actions without pill chrome", () => {
    render(
      <SignalCard
        compact
        dense
        flatActions
        severity="warning"
        title="Price up 16%"
        footer={<button type="button">Negotiate Bill</button>}
        actionLabel="Review"
        onAction={() => {}}
        onDismiss={() => {}}
      />
    );

    const card = container?.querySelector("[data-severity='warning']") as HTMLElement | null;
    const review = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent === "Review");
    const dismiss = container?.querySelector("button[aria-label='Dismiss signal']") as HTMLButtonElement | null;
    const inlineActions = container?.querySelector("[data-signal-inline-actions='true']") as HTMLElement | null;
    expect(card?.style.padding).toBe("6px 8px");
    expect(review?.style.background).toBe("transparent");
    expect(review?.style.borderRadius).toBe("0px");
    expect(dismiss?.style.background).toBe("transparent");
    expect(dismiss?.style.borderRadius).toBe("0px");
    expect(inlineActions?.textContent).toContain("Negotiate Bill");
    expect(inlineActions?.textContent).toContain("Review");
  });

  it("moves requested actions below the content while keeping dismiss separate", () => {
    render(
      <SignalCard
        compact
        dense
        flatActions
        actionsBelow
        severity="warning"
        title="Netflix Standard price increased"
        description="16.1% higher · $15.49 → $17.99"
        footer={<button type="button">Negotiate Bill</button>}
        actionLabel="Review"
        onAction={() => {}}
        onDismiss={() => {}}
      />
    );

    const actionRow = container?.querySelector("[data-signal-actions-below='true']") as HTMLElement | null;
    const dismiss = container?.querySelector("button[aria-label='Dismiss signal']") as HTMLButtonElement | null;
    expect(container?.querySelector("[data-signal-inline-actions='true']")).toBeNull();
    expect(actionRow?.textContent).toContain("Negotiate Bill");
    expect(actionRow?.textContent).toContain("Review");
    expect(actionRow?.querySelector("button[aria-label='Dismiss signal']")).toBeNull();
    expect(dismiss).toBeTruthy();
  });

  it("keeps currency descriptions masked when a footer action is present", () => {
    (window as Window & { __privacyMode?: boolean }).__privacyMode = true;

    render(
      <SignalCard
        severity="warning"
        title="Comcast price increased"
        description="$79.99 -> $89.99"
        footer={<button type="button">Negotiate Bill</button>}
      />
    );

    expect(container?.textContent).toContain("$•••••• -> $••••••");
    expect(container?.textContent).not.toContain("$79.99");
    expect(container?.textContent).not.toContain("$89.99");
    expect(container?.textContent).toContain("Negotiate Bill");
  });

  it("renders without optional description and action fields", () => {
    render(<SignalCard severity="success" title="No price hikes" />);

    expect(container?.textContent).toContain("No price hikes");
    expect(container?.querySelector("button")).toBeNull();
  });
});
