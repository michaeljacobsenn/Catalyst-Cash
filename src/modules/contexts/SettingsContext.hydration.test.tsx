/* @vitest-environment jsdom */
import React, { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { dbGet, dbSet } = vi.hoisted(() => ({
  dbGet: vi.fn(),
  dbSet: vi.fn(async () => true),
}));

vi.mock("@capacitor/app", () => ({
  App: { addListener: vi.fn(async () => ({ remove: vi.fn(async () => {}) })) },
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: vi.fn(() => true) },
}));

vi.mock("../currency.js", () => ({ setActiveCurrencyCode: vi.fn() }));
vi.mock("../demoReset.js", () => ({ isDemoFinancialConfig: vi.fn(() => false) }));
vi.mock("../issuerBoosts.js", () => ({
  sanitizeIssuerBoosts: vi.fn(value => value || {}),
  setActiveIssuerBoosts: vi.fn(),
}));
vi.mock("../investmentHoldings.js", () => ({ sanitizeManualInvestmentHoldings: vi.fn(value => value) }));
vi.mock("../logger.js", () => ({ log: { error: vi.fn(), warn: vi.fn() } }));
vi.mock("../notifications.js", () => ({
  cancelPaydayReminder: vi.fn(async () => {}),
  getNotificationPermission: vi.fn(async () => "denied"),
  requestNotificationPermission: vi.fn(async () => false),
  schedulePaydayReminder: vi.fn(async () => {}),
}));
vi.mock("../plaidDuplicateResolution.js", () => ({ normalizeAcknowledgedDuplicateKeys: vi.fn(value => value || []) }));
vi.mock("../providers.js", () => ({
  DEFAULT_MODEL_ID: "model-default",
  DEFAULT_PROVIDER_ID: "provider-default",
  getProvider: vi.fn(id => ({ id })),
}));
vi.mock("../secureStore.js", () => ({
  getSecretStorageStatus: vi.fn(async () => ({ canPersistSecrets: true })),
  migrateToSecureItem: vi.fn(async () => null),
}));
vi.mock("../subscription.js", () => ({
  getCurrentTier: vi.fn(async () => ({ id: "free" })),
  getPreferredModelForTier: vi.fn(() => "model-default"),
  normalizeModelForTier: vi.fn((_tier, model) => model),
}));
vi.mock("../utils.js", () => ({
  db: {
    get: dbGet,
    set: dbSet,
    del: vi.fn(async () => undefined),
  },
}));
vi.mock("./storageHydration.js", () => ({
  hydrateStorageWithRetry: (task: () => Promise<unknown>) => task(),
}));

import { SettingsProvider, useSettings } from "./SettingsContext.js";

const mountedRoots: Array<{ root: Root; container: HTMLDivElement }> = [];

function Probe({ onReady }: { onReady: (ready: boolean) => void }) {
  const { isSettingsReady } = useSettings();
  useEffect(() => {
    onReady(isSettingsReady);
  }, [isSettingsReady, onReady]);
  return null;
}

describe("SettingsProvider hydration integrity", () => {
  beforeEach(() => {
    dbGet.mockReset();
    dbSet.mockClear();
  });

  afterEach(() => {
    while (mountedRoots.length > 0) {
      const mounted = mountedRoots.pop();
      if (!mounted) continue;
      act(() => mounted.root.unmount());
      mounted.container.remove();
    }
  });

  it("keeps persistence gated when native settings hydration fails", async () => {
    dbGet.mockRejectedValue(new Error("native storage unavailable"));
    const readiness: boolean[] = [];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    mountedRoots.push({ root, container });

    await act(async () => {
      root.render(
        <SettingsProvider>
          <Probe onReady={ready => readiness.push(ready)} />
        </SettingsProvider>
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(readiness.at(-1)).toBe(false);
    expect(dbSet).not.toHaveBeenCalled();
  });
});
