/* @vitest-environment jsdom */

import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  RewardsSectionDisclosureToggle,
  getRewardsSectionDisclosureStorageKey,
  useRewardsSectionDisclosure,
} from "./RewardsSectionDisclosure.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function Harness() {
  const disclosure = useRewardsSectionDisclosure("welcome-bonuses");
  const [, forceRender] = useState(0);
  return (
    <div>
      <RewardsSectionDisclosureToggle
        sectionId="welcome-bonuses"
        label="Welcome bonuses"
        expanded={disclosure.expanded}
        onToggle={disclosure.toggleExpanded}
      >
        <span>Welcome bonuses</span>
      </RewardsSectionDisclosureToggle>
      <div id="welcome-bonuses-content">{disclosure.expanded ? "Expanded" : "Collapsed"}</div>
      <button type="button" onClick={() => { disclosure.setExpanded(true); forceRender((value) => value + 1); }}>
        Expand directly
      </button>
    </div>
  );
}

async function renderHarness() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(<Harness />);
  });
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
});

beforeEach(() => {
  window.localStorage.clear();
});

describe("RewardsSectionDisclosure", () => {
  it("defaults open, toggles accessibly, and restores the saved choice", async () => {
    await renderHarness();

    let toggle = host?.querySelector<HTMLButtonElement>('[data-rewards-section-disclosure="welcome-bonuses"]');
    const indicator = host?.querySelector<HTMLElement>('[data-rewards-section-disclosure-indicator="true"]');
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(toggle?.getAttribute("aria-controls")).toBe("welcome-bonuses-content");
    expect(indicator?.style.position).toBe("absolute");
    expect(indicator?.style.right).toBe("0px");

    act(() => toggle?.click());
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(host?.textContent).toContain("Collapsed");
    expect(window.localStorage.getItem(getRewardsSectionDisclosureStorageKey("welcome-bonuses"))).toBe("false");

    act(() => root?.unmount());
    root = null;
    host?.remove();
    host = null;
    await renderHarness();

    toggle = host?.querySelector<HTMLButtonElement>('[data-rewards-section-disclosure="welcome-bonuses"]');
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");

    const directExpand = Array.from(host?.querySelectorAll("button") || []).find((button) => button.textContent === "Expand directly");
    act(() => directExpand?.click());
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(window.localStorage.getItem(getRewardsSectionDisclosureStorageKey("welcome-bonuses"))).toBe("true");
  });
});
