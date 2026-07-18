/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  shouldThrow: false,
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => false },
}));

vi.mock("../tabs/ProPaywall.js", () => ({
  default: ({ source }: { source: string }) => {
    if (mocks.shouldThrow) throw new Error("paywall chunk failed");
    return <div role="dialog">Paywall {source}</div>;
  },
}));

vi.mock("../logger.js", () => ({
  log: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock("../errorReporter.js", () => ({
  reportError: vi.fn(),
}));

import DashboardProPaywall from "./DashboardProPaywall.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function renderPaywall(onClose = vi.fn(), source?: string) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<DashboardProPaywall onClose={onClose} source={source} />);
    await Promise.resolve();
  });
  return onClose;
}

beforeEach(() => {
  mocks.shouldThrow = false;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  vi.restoreAllMocks();
});

describe("DashboardProPaywall", () => {
  it("opens the dashboard paywall without replacing the dashboard", async () => {
    await renderPaywall();

    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Paywall dashboard");
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("preserves the requesting surface for paywall copy and telemetry", async () => {
    await renderPaywall(vi.fn(), "budget");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Paywall budget");
  });

  it("contains a paywall render failure and explains the browser fallback", async () => {
    mocks.shouldThrow = true;
    const onClose = await renderPaywall();

    const fallback = document.querySelector('[role="alertdialog"]');
    expect(fallback?.textContent).toContain("Couldn’t Open Pro");
    expect(fallback?.textContent).toContain("No purchase was started");
    expect(fallback?.textContent).toContain("on iPhone");

    const closeButton = Array.from(fallback?.querySelectorAll("button") || [])
      .find((button) => button.textContent === "Close");
    act(() => closeButton?.click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
