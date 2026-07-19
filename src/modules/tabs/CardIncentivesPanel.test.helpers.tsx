import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { expect } from "vitest";

import CardIncentivesPanel from "./CardIncentivesPanel.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
export let container: HTMLDivElement | null = null;

interface RenderPanelOptions {
  proEnabled?: boolean;
  onUpgrade?: () => void;
}

export async function renderPanel(
  activeCreditCards: React.ComponentProps<typeof CardIncentivesPanel>["activeCreditCards"] = [
    {
      id: "discover",
      institution: "Discover",
      name: "Discover it Cash Back",
      ownedSince: "2026-07-13",
    },
    {
      id: "rise",
      institution: "Chase",
      name: "Chase Freedom Rise",
      ownedSince: "2026-04-13",
    },
  ],
  entryRequest: React.ComponentProps<typeof CardIncentivesPanel>["entryRequest"] = null,
  { proEnabled = true, onUpgrade }: RenderPanelOptions = {}
) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <CardIncentivesPanel
        activeCreditCards={activeCreditCards}
        transactions={[{
          id: "purchase",
          date: "2026-07-13",
          amount: 100,
          category: "shopping",
          description: "Eligible purchase",
          linkedCardId: "discover",
        }]}
        entryRequest={entryRequest}
        proEnabled={proEnabled}
        {...(onUpgrade ? { onUpgrade } : {})}
      />
    );
    await Promise.resolve();
  });
}

export async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

export function buttonByText(text: string, scope: ParentNode = document) {
  const button = Array.from(scope.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text
  );
  expect(button).toBeTruthy();
  return button as HTMLButtonElement;
}

export function byLabel<T extends Element>(label: string) {
  const element = document.querySelector(`[aria-label="${label}"]`) as T | null;
  expect(element).toBeTruthy();
  return element as T;
}

export function click(element: Element) {
  act(() => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

export function change(element: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

export function cleanupPanel() {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
}
