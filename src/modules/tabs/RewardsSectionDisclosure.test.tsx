/* @vitest-environment jsdom */

import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  RewardsSectionDisclosureToggle,
  getRewardsSectionDisclosureStorageKey,
  useRewardsSectionDisclosure,
} from "./RewardsSectionDisclosure.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

interface HarnessProps {
  disabled?: boolean;
  onToggle?: () => void;
}

function Harness({ disabled = false, onToggle }: HarnessProps) {
  const disclosure = useRewardsSectionDisclosure("welcome-bonuses");
  const [, forceRender] = useState(0);
  return (
    <div>
      <RewardsSectionDisclosureToggle
        sectionId="welcome-bonuses"
        label="Welcome bonuses"
        expanded={disclosure.expanded}
        disabled={disabled}
        onToggle={() => {
          onToggle?.();
          disclosure.toggleExpanded();
        }}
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

async function renderHarness(props: HarnessProps = {}) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(<Harness {...props} />);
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

  it("makes a blank section disclosure inert and removes expansion affordances", async () => {
    const onToggle = vi.fn();
    await renderHarness({ disabled: true, onToggle });

    const toggle = host?.querySelector<HTMLButtonElement>('[data-rewards-section-disclosure="welcome-bonuses"]');
    expect(toggle?.disabled).toBe(true);
    expect(toggle?.getAttribute("aria-disabled")).toBe("true");
    expect(toggle?.getAttribute("aria-expanded")).toBeNull();
    expect(toggle?.getAttribute("aria-controls")).toBeNull();
    expect(toggle?.getAttribute("aria-label")).toBe("Welcome bonuses");
    expect(host?.querySelector('[data-rewards-section-disclosure-indicator="true"]')).toBeNull();

    act(() => toggle?.click());

    expect(onToggle).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(getRewardsSectionDisclosureStorageKey("welcome-bonuses"))).toBeNull();
  });
});
