/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../haptics.js", () => ({
  haptic: { selection: vi.fn() },
}));

import RewardsCardFilter from "./RewardsCardFilter.js";

const cards = [
  { id: "zeta-travel", institution: "Zeta Bank", name: "Travel Card" },
  { id: "alpha-zulu", institution: "Alpha Credit Union", name: "Zulu Rewards Card" },
  { id: "beacon-everyday", institution: "Beacon Bank", name: "Everyday Card" },
  { id: "alpha-apple", institution: "Alpha Credit Union", name: "Apple Cash Card" },
  { id: "alpha-apple", institution: "Alpha Credit Union", name: "Duplicate Card" },
];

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
  vi.clearAllMocks();
});

function renderFilter(onChange = vi.fn(), selectedCardId = "all") {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <RewardsCardFilter
        cards={cards}
        selectedCardId={selectedCardId}
        onChange={onChange}
        accent="#8b5cf6"
        ariaLabel="Filter rewards by card"
      />
    );
  });
  return onChange;
}

describe("RewardsCardFilter", () => {
  it("uses a native select grouped by institution with cards alphabetized by display name", () => {
    renderFilter();

    const select = container?.querySelector<HTMLSelectElement>(
      'select[aria-label="Filter rewards by card"]'
    );
    expect(select?.tagName).toBe("SELECT");
    expect(select?.style.appearance).toBe("auto");
    expect(select?.style.webkitAppearance).toBe("menulist");
    expect(select?.value).toBe("all");
    expect(Array.from(select?.options || []).map((option) => option.textContent?.trim())).toEqual([
      "All cards",
      "Apple Cash",
      "Zulu Rewards",
      "Everyday",
      "Travel",
    ]);
    expect(Array.from(select?.querySelectorAll("optgroup") || []).map((group) => group.label)).toEqual([
      "Alpha Credit Union",
      "Beacon Bank",
      "Zeta Bank",
    ]);
  });

  it("selects a card through the native change event", () => {
    const onChange = renderFilter();
    const select = container?.querySelector<HTMLSelectElement>(
      'select[aria-label="Filter rewards by card"]'
    );

    act(() => {
      if (!select) return;
      select.value = "alpha-zulu";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(onChange).toHaveBeenCalledWith("alpha-zulu");
  });
});
