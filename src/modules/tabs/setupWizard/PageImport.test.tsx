/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  inspectICloudBackup: vi.fn(),
  restoreBackupPayload: vi.fn(),
  restoreSanitizedPlaidConnections: vi.fn(),
  fetchRecoveryVaultBackup: vi.fn(),
  getRecoveryVaultContinuityState: vi.fn(),
  getLinkedRecoveryVaultId: vi.fn(),
  parseRecoveryVaultKit: vi.fn(),
  recordRecoveryVaultFailure: vi.fn(),
  rememberRecoveryVaultRestore: vi.fn(),
  restoreRecoveryVaultFromContinuity: vi.fn(),
  restoreRecoveryVaultFromTrustedContinuity: vi.fn(),
  dbGet: vi.fn(),
  dbSet: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    getPlatform: () => "web",
  },
}));

vi.mock("../../backup.js", () => ({
  restoreBackupPayload: mock.restoreBackupPayload,
  restoreSanitizedPlaidConnections: mock.restoreSanitizedPlaidConnections,
}));

vi.mock("../../cloudSync.js", () => ({
  inspectICloudBackup: mock.inspectICloudBackup,
}));

vi.mock("../../crypto.js", () => ({
  decrypt: vi.fn(),
  isEncrypted: vi.fn(() => false),
}));

vi.mock("../../recoveryVault.js", () => ({
  fetchRecoveryVaultBackup: mock.fetchRecoveryVaultBackup,
  getRecoveryVaultContinuityState: mock.getRecoveryVaultContinuityState,
  getLinkedRecoveryVaultId: mock.getLinkedRecoveryVaultId,
  parseRecoveryVaultKit: mock.parseRecoveryVaultKit,
  recordRecoveryVaultFailure: mock.recordRecoveryVaultFailure,
  rememberRecoveryVaultRestore: mock.rememberRecoveryVaultRestore,
  restoreRecoveryVaultFromContinuity: mock.restoreRecoveryVaultFromContinuity,
  restoreRecoveryVaultFromTrustedContinuity: mock.restoreRecoveryVaultFromTrustedContinuity,
}));

vi.mock("../../utils.js", () => ({
  db: {
    get: mock.dbGet,
    set: mock.dbSet,
  },
}));

vi.mock("../../investmentHoldings.js", () => ({
  sanitizeManualInvestmentHoldings: vi.fn((value: unknown) => value),
}));

vi.mock("../../logger.js", () => ({
  log: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
  },
}));

import PageImport from "./PageImport";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const FAKE_RECOVERY_ID = "CC-FAKE0-VAULT";
const FAKE_RECOVERY_KEY = "FAKE-KEY0-ONLY-TEST";
const FAKE_RECOVERY_KIT = `Catalyst Cash Recovery Kit
Recovery Vault ID: ${FAKE_RECOVERY_ID}
Recovery Key: ${FAKE_RECOVERY_KEY}`;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function renderPageImport() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <PageImport
        onNext={vi.fn()}
        onImported={vi.fn()}
        toast={{
          success: mock.toastSuccess,
          error: mock.toastError,
          info: mock.toastInfo,
        }}
      />
    );
  });
}

function byLabel<T extends HTMLElement>(label: string): T {
  const element = document.querySelector<T>(`[aria-label="${label}"]`);
  if (!element) throw new Error(`Missing element with aria-label="${label}"`);
  return element;
}

function buttonByName(name: string): HTMLButtonElement {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("button"));
  const button = buttons.find((candidate) => candidate.textContent?.includes(name) || candidate.getAttribute("aria-label") === name);
  if (!button) throw new Error(`Missing button "${name}"`);
  return button;
}

function changeField(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const valueSetter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  act(() => {
    valueSetter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function clickButton(button: HTMLButtonElement) {
  act(() => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function openRecoveryVaultControls() {
  clickButton(buttonByName("Returning User? Restore or Import Data"));
  clickButton(buttonByName("Restore With a Recovery Kit"));
}

async function clickButtonAsync(button: HTMLButtonElement) {
  await act(async () => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mock.dbGet.mockResolvedValue(null);
  mock.dbSet.mockResolvedValue(undefined);
  mock.getLinkedRecoveryVaultId.mockResolvedValue(null);
  mock.getRecoveryVaultContinuityState.mockResolvedValue({ recoveryId: null, hasEscrow: false, hasTrustedEscrow: false });
  mock.parseRecoveryVaultKit.mockImplementation((value: string) =>
    value.includes("Recovery Key")
      ? {
          recoveryId: FAKE_RECOVERY_ID,
          recoveryKey: FAKE_RECOVERY_KEY,
        }
      : null
  );
  mock.fetchRecoveryVaultBackup.mockResolvedValue({
    app: "Catalyst Cash",
    data: { "financial-config": { restoredFromVault: true } },
  });
  mock.restoreBackupPayload.mockResolvedValue({ count: 1, plaidReconnectCount: 0 });
  mock.recordRecoveryVaultFailure.mockResolvedValue({ userMessage: "Recovery failed." });
});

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
  vi.restoreAllMocks();
});

describe("PageImport Recovery Vault masking", () => {
  it("keeps recovery credentials collapsed for a new user", () => {
    renderPageImport();

    expect(document.querySelector('[aria-label="Recovery Vault ID"]')).toBeNull();
    expect(document.querySelector('[aria-label="Recovery Key"]')).toBeNull();
    expect(document.body.textContent).not.toContain("Restore from Backup");
    expect(document.body.textContent).not.toContain("Download a blank template");
    expect(buttonByName("Returning User? Restore or Import Data")).toBeTruthy();
  });

  it("masks the Recovery Kit textarea and Recovery Key input by default", () => {
    renderPageImport();
    openRecoveryVaultControls();

    const kit = byLabel<HTMLTextAreaElement>("Recovery Kit");
    changeField(kit, FAKE_RECOVERY_KIT);

    const key = byLabel<HTMLInputElement>("Recovery Key");
    expect(kit.dataset.secretMasked).toBe("true");
    expect(kit.value).toBe(FAKE_RECOVERY_KIT);
    expect(key.type).toBe("password");
    expect(key.value).toBe(FAKE_RECOVERY_KEY);
  });

  it("reveals and re-masks each recovery secret independently", () => {
    renderPageImport();
    openRecoveryVaultControls();

    const kit = byLabel<HTMLTextAreaElement>("Recovery Kit");
    changeField(kit, FAKE_RECOVERY_KIT);
    const key = byLabel<HTMLInputElement>("Recovery Key");

    clickButton(buttonByName("Reveal Recovery Kit"));
    expect(kit.dataset.secretMasked).toBe("false");
    expect(key.type).toBe("password");

    clickButton(buttonByName("Reveal Recovery Key"));
    expect(key.type).toBe("text");
    expect(kit.dataset.secretMasked).toBe("false");

    clickButton(buttonByName("Hide Recovery Kit"));
    clickButton(buttonByName("Hide Recovery Key"));
    expect(kit.dataset.secretMasked).toBe("true");
    expect(key.type).toBe("password");
  });

  it("keeps the masked Recovery Kit plaintext value available for copy and parsing", () => {
    renderPageImport();
    openRecoveryVaultControls();

    const kit = byLabel<HTMLTextAreaElement>("Recovery Kit");
    changeField(kit, FAKE_RECOVERY_KIT);

    expect(kit.dataset.secretMasked).toBe("true");
    expect(kit.value).toContain(FAKE_RECOVERY_KEY);
    expect(mock.parseRecoveryVaultKit).toHaveBeenCalledWith(FAKE_RECOVERY_KIT);
    expect(byLabel<HTMLInputElement>("Recovery Vault ID").value).toBe(FAKE_RECOVERY_ID);
    expect(byLabel<HTMLInputElement>("Recovery Key").value).toBe(FAKE_RECOVERY_KEY);
  });

  it("restores from the vault while the Recovery Key input remains masked", async () => {
    renderPageImport();
    openRecoveryVaultControls();

    changeField(byLabel<HTMLInputElement>("Recovery Vault ID"), FAKE_RECOVERY_ID);
    changeField(byLabel<HTMLInputElement>("Recovery Key"), FAKE_RECOVERY_KEY);
    expect(byLabel<HTMLInputElement>("Recovery Key").type).toBe("password");

    await clickButtonAsync(buttonByName("Restore from Vault"));

    await vi.waitFor(() => {
      expect(mock.fetchRecoveryVaultBackup).toHaveBeenCalledWith(FAKE_RECOVERY_ID, FAKE_RECOVERY_KEY);
    });
    expect(mock.restoreBackupPayload).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      expect(mock.rememberRecoveryVaultRestore).toHaveBeenCalledWith(FAKE_RECOVERY_ID);
    });
  });

  it("restores from the vault while the Recovery Key input is revealed", async () => {
    renderPageImport();
    openRecoveryVaultControls();

    changeField(byLabel<HTMLInputElement>("Recovery Vault ID"), FAKE_RECOVERY_ID);
    changeField(byLabel<HTMLInputElement>("Recovery Key"), FAKE_RECOVERY_KEY);
    clickButton(buttonByName("Reveal Recovery Key"));
    expect(byLabel<HTMLInputElement>("Recovery Key").type).toBe("text");

    await clickButtonAsync(buttonByName("Restore from Vault"));

    await vi.waitFor(() => {
      expect(mock.fetchRecoveryVaultBackup).toHaveBeenCalledWith(FAKE_RECOVERY_ID, FAKE_RECOVERY_KEY);
    });
    expect(mock.restoreBackupPayload).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      expect(mock.rememberRecoveryVaultRestore).toHaveBeenCalledWith(FAKE_RECOVERY_ID);
    });
  });
});
