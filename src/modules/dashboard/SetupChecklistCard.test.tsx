/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const preferenceMock = vi.hoisted(() => ({
  get: vi.fn(async () => "visible" as const),
  remind: vi.fn(async () => undefined),
  never: vi.fn(async () => undefined),
}));

vi.mock("./auditAccuracyPreferences.js", () => ({
  getAuditAccuracyVisibility: preferenceMock.get,
  remindAboutAuditAccuracyLater: preferenceMock.remind,
  neverShowAuditAccuracyAgain: preferenceMock.never,
}));
vi.mock("../haptics.js", () => ({
  haptic: { selection: vi.fn() },
}));

import SetupChecklistCard, { type DashboardSetupStep } from "./SetupChecklistCard.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function TestIcon() {
  return <svg aria-hidden="true" />;
}

function buildSteps(overrides: Partial<Record<string, boolean>> = {}): DashboardSetupStep[] {
  return [
    { id: "income", title: "Connect Income", desc: "Add income basics.", done: overrides.income ?? true, action: vi.fn(), Icon: TestIcon },
    { id: "spending", title: "Set Spending Limit", desc: "Add a weekly target.", done: overrides.spending ?? false, action: vi.fn(), Icon: TestIcon },
    { id: "debts", title: "Add Your Debts", desc: "Improve payoff guidance.", done: overrides.debts ?? false, action: vi.fn(), Icon: TestIcon, goalSpecific: true },
  ];
}

async function renderCard(steps = buildSteps()) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<SetupChecklistCard steps={steps} isSmallPhone />);
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  preferenceMock.get.mockReset();
  preferenceMock.get.mockResolvedValue("visible");
  preferenceMock.remind.mockReset();
  preferenceMock.remind.mockResolvedValue(undefined);
  preferenceMock.never.mockReset();
  preferenceMock.never.mockResolvedValue(undefined);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

describe("SetupChecklistCard", () => {
  it("shows only incomplete requirements and labels debt as goal-specific enrichment", async () => {
    await renderCard();

    expect(container?.textContent).not.toContain("Connect Income");
    expect(container?.textContent).toContain("Set Spending Limit");
    expect(container?.textContent).toContain("Add Your Debts");
    expect(container?.textContent).toContain("Your Goal");
    expect(container?.querySelector('[data-goal-specific="true"]')).toBeTruthy();
  });

  it("disappears when universal accuracy requirements are complete even if debt is not", async () => {
    await renderCard(buildSteps({ spending: true, debts: false }));

    expect(container?.querySelector('[data-audit-accuracy-card="true"]')).toBeNull();
    expect(preferenceMock.get).not.toHaveBeenCalled();
  });

  it("offers native-style temporary and permanent dismissal choices", async () => {
    await renderCard();

    const manage = container?.querySelector<HTMLButtonElement>('[aria-label="Hide Audit Accuracy Suggestions"]');
    expect(manage?.style.background).toBe("transparent");
    expect(manage?.style.borderStyle).toBe("none");
    await act(async () => {
      manage?.click();
      await Promise.resolve();
    });
    expect(document.body.textContent).toContain("Remind Me Later");
    expect(document.body.textContent).toContain("Never Show Again");
    expect(document.body.querySelector<HTMLElement>('[data-audit-accuracy-dismiss-overlay="true"]')?.style.alignItems).toBe("center");

    const remind = Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Remind Me Later"));
    await act(async () => {
      remind?.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(preferenceMock.remind).toHaveBeenCalledTimes(1);
    expect(container?.querySelector('[data-audit-accuracy-card="true"]')).toBeNull();
  });
});
