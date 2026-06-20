/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  platform: "ios",
  hapticSuccess: vi.fn(),
  hasMeaningfulLocalData: vi.fn(),
  inspectICloudBackup: vi.fn(),
  isICloudAvailable: vi.fn(),
  onRestoreComplete: vi.fn(),
  restoreFirstRunICloudBackup: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    getPlatform: () => mocks.platform,
  },
}));

vi.mock("../cloudSync.js", () => ({
  inspectICloudBackup: mocks.inspectICloudBackup,
  isICloudAvailable: mocks.isICloudAvailable,
}));

vi.mock("../firstRunRestore.js", () => ({
  hasMeaningfulLocalData: mocks.hasMeaningfulLocalData,
  restoreFirstRunICloudBackup: mocks.restoreFirstRunICloudBackup,
}));

vi.mock("../haptics.js", () => ({
  haptic: { success: mocks.hapticSuccess },
}));

import FirstRunRestoreGate from "./FirstRunRestoreGate";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function flushEffects() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderGate({ flush = true } = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <FirstRunRestoreGate onRestoreComplete={mocks.onRestoreComplete}>
        <div>Setup wizard</div>
      </FirstRunRestoreGate>
    );
  });
  if (flush) await flushEffects();
}

function buttonByText(label: string) {
  return Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === label) || null;
}

describe("FirstRunRestoreGate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.platform = "ios";
    sessionStorage.clear();
  });

  afterEach(() => {
    if (root) {
      act(() => root?.unmount());
    }
    root = null;
    container?.remove();
    container = null;
    document.body.innerHTML = "";
    sessionStorage.clear();
  });

  it("shows a first-run restore prompt when a fresh native install has an iCloud backup", async () => {
    mocks.hasMeaningfulLocalData.mockResolvedValue(false);
    mocks.isICloudAvailable.mockResolvedValue({ available: true });
    mocks.inspectICloudBackup.mockResolvedValue({
      available: true,
      encrypted: false,
      backup: {
        exportedAt: "2026-06-16T12:00:00Z",
        data: { "plaid-connections-sanitized": [{ id: "bank-1" }] },
      },
      reason: null,
    });

    await renderGate();

    expect(container?.textContent).toContain("iCloud backup found");
    expect(container?.textContent).toContain("Backup date:");
    expect(container?.textContent).toContain("Bank connection snapshots: 1");
    expect(buttonByText("Restore my data")).toBeTruthy();
    expect(buttonByText("Start fresh")).toBeTruthy();
    expect(container?.textContent).not.toContain("Setup wizard");
  });

  it("does not offer restore when meaningful local data already exists", async () => {
    mocks.hasMeaningfulLocalData.mockResolvedValue(true);

    await renderGate();

    expect(container?.textContent).toContain("Setup wizard");
    expect(container?.textContent).not.toContain("iCloud backup found");
    expect(mocks.isICloudAvailable).not.toHaveBeenCalled();
    expect(mocks.inspectICloudBackup).not.toHaveBeenCalled();
  });

  it("falls through to setup on web without checking iCloud", async () => {
    mocks.platform = "web";

    await renderGate();

    expect(container?.textContent).toContain("Setup wizard");
    expect(mocks.hasMeaningfulLocalData).not.toHaveBeenCalled();
    expect(mocks.isICloudAvailable).not.toHaveBeenCalled();
    expect(mocks.inspectICloudBackup).not.toHaveBeenCalled();
  });

  it("checks iCloud availability before inspecting backup metadata", async () => {
    mocks.hasMeaningfulLocalData.mockResolvedValue(false);
    mocks.isICloudAvailable.mockResolvedValue({ available: false, reason: "disabled" });

    await renderGate();

    expect(container?.textContent).toContain("Setup wizard");
    expect(mocks.isICloudAvailable).toHaveBeenCalledTimes(1);
    expect(mocks.inspectICloudBackup).not.toHaveBeenCalled();
  });

  it("falls through to setup when the native first-run iCloud probe hangs", async () => {
    vi.useFakeTimers();
    mocks.hasMeaningfulLocalData.mockResolvedValue(false);
    mocks.isICloudAvailable.mockImplementation(() => new Promise(() => {}));

    await renderGate({ flush: false });

    expect(container?.textContent).toContain("Checking iCloud for an existing backup");

    await act(async () => {
      vi.advanceTimersByTime(2600);
      await Promise.resolve();
    });

    expect(container?.textContent).toContain("Setup wizard");
    expect(mocks.inspectICloudBackup).not.toHaveBeenCalled();

    vi.useRealTimers();
  });
});
