/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Card } from "../../types/index.js";

const { hapticSelection } = vi.hoisted(() => ({
  hapticSelection: vi.fn(),
}));

vi.mock("../haptics.js", () => ({
  haptic: {
    selection: hapticSelection,
  },
}));

import RewardsActionPanel, { type RewardsEntrySelection, type RewardsEntryTarget } from "./RewardsActionPanel.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

const sampleCard: Card = {
  id: "card-1",
  institution: "Chase",
  name: "Freedom Unlimited",
};

async function renderPanel({
  cards,
  onSelect,
  onAddCard,
  launcherVariant = "compact",
}: {
  cards: Card[];
  onSelect: (selection: RewardsEntrySelection) => void;
  onAddCard: () => void;
  launcherVariant?: "compact" | "empty";
}) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <RewardsActionPanel
        cards={cards}
        launcherVariant={launcherVariant}
        onSelect={onSelect}
        onAddCard={onAddCard}
      />,
    );
    await Promise.resolve();
  });
}

function click(element: Element | null | undefined) {
  expect(element).toBeTruthy();
  act(() => element?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

function launcher() {
  const button = host?.querySelector<HTMLButtonElement>('[data-rewards-action-launcher="true"]');
  expect(button).toBeTruthy();
  return button as HTMLButtonElement;
}

function choice(target: RewardsEntryTarget) {
  const button = document.body.querySelector<HTMLButtonElement>(
    `[data-rewards-category-choice="${target}"]`,
  );
  expect(button).toBeTruthy();
  return button as HTMLButtonElement;
}

function openLauncher() {
  click(launcher());
  const dialog = document.body.querySelector<HTMLElement>('[data-rewards-entry-sheet="true"]');
  expect(dialog?.getAttribute("aria-label")).toBe("Add or browse rewards");
  return dialog as HTMLElement;
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  document.body.style.cssText = "";
  document.documentElement.style.cssText = "";
});

beforeEach(() => {
  hapticSelection.mockClear();
});

describe("RewardsActionPanel", () => {
  it("uses one Title Cased four-category chooser", async () => {
    const onSelect = vi.fn<(selection: RewardsEntrySelection) => void>();
    const onAddCard = vi.fn();
    await renderPanel({ cards: [sampleCard], onSelect, onAddCard });

    expect(launcher().getAttribute("aria-expanded")).toBe("false");
    let dialog = openLauncher();
    expect(launcher().getAttribute("aria-expanded")).toBe("true");
    expect(dialog.textContent).toContain("What Do You Want to Track?");

    const categoryChoices = Array.from(
      dialog.querySelectorAll<HTMLButtonElement>("[data-rewards-category-choice]"),
      (button) => button.querySelector("strong")?.textContent?.trim(),
    );
    expect(categoryChoices).toEqual([
      "Add Bonuses",
      "Add Offers",
      "Add Incentives",
      "Add Points",
    ]);
    expect(dialog.textContent).not.toContain("Browse bonuses");
    expect(Array.from(dialog.querySelectorAll<HTMLButtonElement>("[data-rewards-category-choice]")).every((button) => !button.disabled)).toBe(true);

    click(choice("offer"));
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ target: "offer" }));
    expect(document.body.querySelector('[data-rewards-entry-sheet="true"]')).toBeNull();

    const offerSelection = onSelect.mock.calls.at(-1)?.[0];
    act(() => offerSelection?.onBack?.());
    dialog = document.body.querySelector<HTMLElement>('[data-rewards-entry-sheet="true"]') as HTMLElement;
    expect(dialog?.getAttribute("aria-label")).toBe("Add or browse rewards");
    click(dialog.querySelector('button[aria-label="Close rewards editor"]'));

    dialog = openLauncher();
    expect(dialog.textContent).toContain("Browse verified matches with Pro");
    click(choice("points"));
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ target: "points" }));
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(onAddCard).not.toHaveBeenCalled();
  });

  it("uses the shared empty-state action rail and direct card recovery", async () => {
    const onSelect = vi.fn<(selection: RewardsEntrySelection) => void>();
    const onAddCard = vi.fn();
    await renderPanel({ cards: [], onSelect, onAddCard, launcherVariant: "empty" });

    expect(host?.querySelector('[data-empty-state-action-rail="true"]')).toBeTruthy();
    expect(launcher().textContent?.trim()).toBe("Add or Browse");

    const addCardButton = Array.from(host?.querySelectorAll("button") || []).find(
      (button) => button.textContent?.trim() === "Add a Card",
    );
    click(addCardButton);
    expect(onAddCard).toHaveBeenCalledTimes(1);

    openLauncher();
    expect(document.body.querySelector('[data-rewards-entry-sheet="true"]')).toBeTruthy();
  });

  it("keeps Offers and Points available with zero cards and provides card recovery", async () => {
    const onSelect = vi.fn<(selection: RewardsEntrySelection) => void>();
    const onAddCard = vi.fn();
    await renderPanel({ cards: [], onSelect, onAddCard });

    let dialog = openLauncher();
    expect(dialog.querySelector('[data-rewards-action-card-required="true"]')?.textContent).toContain(
      "Offers and points are available now.",
    );

    expect(choice("bonus").disabled).toBe(true);
    expect(choice("incentive").disabled).toBe(true);
    expect(choice("offer").disabled).toBe(false);
    expect(choice("points").disabled).toBe(false);

    click(choice("bonus"));
    expect(onSelect).not.toHaveBeenCalled();

    click(choice("offer"));
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ target: "offer" }));

    dialog = openLauncher();
    click(choice("points"));
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ target: "points" }));
    expect(onSelect).toHaveBeenCalledTimes(2);

    dialog = openLauncher();
    const addCardButton = Array.from(dialog.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Add Card",
    );
    click(addCardButton);

    expect(onAddCard).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('[data-rewards-entry-sheet="true"]')).toBeNull();
  });
});
