/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import SettingsTab from "./SettingsTab.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  clearNavState: vi.fn(),
  financeProps: null as null | { highlightedTarget?: string | null; goalUpdateSource?: string | null },
  getTelemetryAnalyticsEnabled: vi.fn(async () => true),
  navState: {},
  navTo: vi.fn(),
  onFactoryReset: vi.fn(),
  setTelemetryAnalyticsEnabled: vi.fn(async () => undefined),
  setThemeMode: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    getPlatform: () => "web",
    isNativePlatform: () => false,
  },
}));

vi.mock("../backup.js", () => ({
  exportBackup: vi.fn(async () => ({})),
  importBackup: vi.fn(async () => ({})),
  inspectBackupReadinessPayload: vi.fn(() => ({ ok: true })),
  isSupportedBackupFile: vi.fn(() => true),
  performCloudBackup: vi.fn(async () => ({ success: true })),
}));

vi.mock("../backupMetadata.js", () => ({
  clearCloudBackupMetadata: vi.fn(async () => undefined),
  clearPortableBackupMetadata: vi.fn(async () => undefined),
  readBackupMetadata: vi.fn(async () => null),
}));

vi.mock("../biometricSession.js", () => ({
  beginBiometricInteraction: vi.fn(),
  endBiometricInteraction: vi.fn(),
  withBiometricPromptTimeout: vi.fn(async (_label: string, callback: () => Promise<unknown>) => callback()),
}));

vi.mock("../cloudSync.js", () => ({
  inspectICloudBackup: vi.fn(async () => ({ ok: true })),
  uploadToICloud: vi.fn(async () => undefined),
}));

vi.mock("../contexts/NavigationContext.js", () => ({
  useNavigation: () => ({
    navTo: mocks.navTo,
    overlaySourceTab: null,
    lastCenterTab: "settings",
    navState: mocks.navState,
    clearNavState: mocks.clearNavState,
  }),
}));

vi.mock("../contexts/PortfolioContext.js", () => ({
  usePortfolio: () => ({
    cards: [],
    setCards: vi.fn(),
    bankAccounts: [],
    setBankAccounts: vi.fn(),
    cardCatalog: [],
    renewals: [],
    setRenewals: vi.fn(),
    refreshLiabilities: vi.fn(async () => undefined),
  }),
}));

vi.mock("../contexts/SecurityContext.js", () => ({
  useSecurity: () => ({
    requireAuth: false,
    setRequireAuth: vi.fn(),
    appPasscode: "",
    setAppPasscode: vi.fn(),
    useFaceId: false,
    setUseFaceId: vi.fn(),
    lockTimeout: 5,
    setLockTimeout: vi.fn(),
    appleLinkedId: null,
    setAppleLinkedId: vi.fn(),
    secretStorageStatus: { canPersistSecrets: true, mode: "web-limited", message: "Test secure storage" },
  }),
}));

vi.mock("../contexts/SettingsContext.js", () => ({
  useSettings: () => ({
    apiKey: "",
    setApiKey: vi.fn(),
    aiProvider: "openai",
    setAiProvider: vi.fn(),
    aiModel: "gpt-5.4-mini",
    setAiModel: vi.fn(),
    financialConfig: {},
    setFinancialConfig: vi.fn(),
    personalRules: "",
    setPersonalRules: vi.fn(),
    autoBackupInterval: "manual",
    setAutoBackupInterval: vi.fn(),
    themeMode: "system",
    setThemeMode: mocks.setThemeMode,
  }),
}));

vi.mock("../funnelAnalytics.js", () => ({
  getTelemetryAnalyticsEnabled: mocks.getTelemetryAnalyticsEnabled,
  setTelemetryAnalyticsEnabled: mocks.setTelemetryAnalyticsEnabled,
  trackFunnel: vi.fn(async () => undefined),
  trackSupportEvent: vi.fn(async () => undefined),
}));

vi.mock("../identitySession.js", () => ({
  refreshIdentitySessionWithAppleIdentityToken: vi.fn(async () => undefined),
}));

vi.mock("../haptics.js", () => ({
  haptic: {
    light: vi.fn(),
    medium: vi.fn(),
    selection: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock("../hooks/useSwipeGesture.js", () => ({
  useSwipeBack: () => ({}),
}));

vi.mock("../householdSecrets.js", () => ({
  clearHouseholdCredentials: vi.fn(async () => undefined),
  migrateHouseholdCredentials: vi.fn(async () => null),
  setHouseholdCredentials: vi.fn(async () => undefined),
}));

vi.mock("../navigation/InteractiveStackPane.js", () => ({
  default: ({ children, underlay }: { children: React.ReactNode; underlay?: React.ReactNode }) => (
    <div>
      {underlay}
      {children}
    </div>
  ),
}));

vi.mock("../providers.js", () => ({
  AI_PROVIDERS: [
    {
      id: "openai",
      label: "OpenAI",
      keyStorageKey: "openai-key",
      models: [{ id: "gpt-5.4-mini", label: "CFO" }],
    },
  ],
  getProvider: () => ({
    id: "openai",
    label: "OpenAI",
    keyStorageKey: "openai-key",
    models: [{ id: "gpt-5.4-mini", label: "CFO" }],
  }),
}));

vi.mock("../qaSeed.js", () => ({
  applyFullProfileQaSeed: vi.fn(async () => undefined),
  FULL_PROFILE_QA_BANKS: [],
  FULL_PROFILE_QA_CARDS: [],
  FULL_PROFILE_QA_CONFIG: {},
  FULL_PROFILE_QA_LABEL: "Full profile",
  FULL_PROFILE_QA_RENEWALS: [],
}));

vi.mock("../secureStore.js", () => ({
  deleteSecureItem: vi.fn(async () => true),
  setSecureItem: vi.fn(async () => true),
}));

vi.mock("../revenuecat.js", () => ({
  presentCustomerCenter: vi.fn(async () => undefined),
}));

vi.mock("../subscription.js", () => ({
  IAP_PRODUCTS: { monthly: "monthly", yearly: "yearly", lifetime: "lifetime" },
  activatePro: vi.fn(async () => undefined),
  deactivatePro: vi.fn(async () => undefined),
  getOrCreateDeviceId: vi.fn(async () => "test-device"),
  getRawTier: vi.fn(async () => ({ id: "free" })),
  shouldShowGating: () => true,
}));

vi.mock("../utils.js", () => ({
  db: {
    del: vi.fn(async () => undefined),
    get: vi.fn(async () => null),
    set: vi.fn(async () => undefined),
  },
  FaceId: {
    isAvailable: vi.fn(async () => false),
    verify: vi.fn(async () => false),
  },
}));

vi.mock("../valueMoments.js", () => ({
  recordFirstExportValue: vi.fn(async () => undefined),
}));

vi.mock("../settings/SettingsHomeSections.js", () => ({
  RootSettingsSection: ({ onSelectMenu, proEnabled, shouldShowGating }: { onSelectMenu: (menu: string) => void; proEnabled: boolean; shouldShowGating: boolean }) => (
    <div>
      {["finance", "profile", "ai", "backup", "trust", "security", "plaid"].map((menu) => (
        <button key={menu} type="button" onClick={() => onSelectMenu(menu)}>
          {menu === "plaid" ? "Bank Connections" : menu}
        </button>
      ))}
      <div>{shouldShowGating && !proEnabled ? "Pro-gated rows visible" : "Pro features unlocked"}</div>
    </div>
  ),
  DeveloperToolsSection: ({ visible }: { visible: boolean }) => (visible ? <section>QA Tools section</section> : null),
}));

vi.mock("../settings/AISection.js", () => ({
  default: () => <section>AI section</section>,
}));

vi.mock("../settings/AppearanceSection.js", () => ({
  AppearanceSection: ({ setThemeMode }: { setThemeMode: (mode: string) => void }) => (
    <section>
      Appearance section
      <button type="button" onClick={() => setThemeMode("dark")}>Dark</button>
    </section>
  ),
}));

vi.mock("../settings/BackupSection.js", () => ({
  default: ({ confirmFactoryReset, setConfirmFactoryReset, onFactoryReset }: { confirmFactoryReset: boolean; setConfirmFactoryReset: (value: boolean) => void; onFactoryReset: () => void }) => (
    <section>
      Backup section
      {confirmFactoryReset ? (
        <>
          <div>Wipe EVERYTHING and reset to defaults?</div>
          <button type="button" onClick={onFactoryReset}>Wipe Data</button>
          <button type="button" onClick={() => setConfirmFactoryReset(false)}>Cancel</button>
        </>
      ) : (
        <button type="button" onClick={() => setConfirmFactoryReset(true)}>Factory Reset</button>
      )}
    </section>
  ),
}));

vi.mock("../settings/FinanceProfileSection.js", () => ({
  FinanceProfileSection: (props: { highlightedTarget?: string | null; goalUpdateSource?: string | null }) => {
    mocks.financeProps = props;
    return <section>Finance section</section>;
  },
}));

vi.mock("../settings/PlaidSection.js", () => ({
  default: () => <section>Plaid section</section>,
}));

vi.mock("../settings/SecuritySection.js", () => ({
  default: () => <section>Security section</section>,
}));

vi.mock("../settings/TrustCenterSection.js", async () => {
  const ReactModule = await import("react");
  return {
    TrustCenterSection: () => {
      const [enabled, setEnabled] = ReactModule.useState(true);
      ReactModule.useEffect(() => {
        mocks.getTelemetryAnalyticsEnabled().then(setEnabled);
      }, []);
      return (
        <section>
          Trust Center section
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="Share pseudonymous usage analytics"
            onClick={() => {
              const next = !enabled;
              setEnabled(next);
              void mocks.setTelemetryAnalyticsEnabled(next);
            }}
          >
            Analytics
          </button>
        </section>
      );
    },
  };
});

vi.mock("./ProPaywall.js", () => ({
  default: ({ source }: { source: string }) => <div role="dialog">Paywall {source}</div>,
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function renderSettings(props: Partial<React.ComponentProps<typeof SettingsTab>> = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(<SettingsTab onFactoryReset={mocks.onFactoryReset} {...props} />);
  });
}

function buttonNamed(label: string) {
  return Array.from(container?.querySelectorAll<HTMLButtonElement>("button") || [])
    .find((button) => button.textContent?.trim() === label);
}

function buttonByAria(label: string) {
  return Array.from(container?.querySelectorAll<HTMLButtonElement>("button") || [])
    .find((button) => button.getAttribute("aria-label") === label);
}

async function click(label: string) {
  await act(async () => {
    buttonNamed(label)?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await Promise.resolve();
  });
}

async function clickAria(label: string) {
  await act(async () => {
    buttonByAria(label)?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await Promise.resolve();
  });
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  mocks.clearNavState.mockClear();
  mocks.getTelemetryAnalyticsEnabled.mockClear();
  mocks.getTelemetryAnalyticsEnabled.mockResolvedValue(true);
  mocks.financeProps = null;
  mocks.navState = {};
  mocks.navTo.mockClear();
  mocks.onFactoryReset.mockClear();
  mocks.setTelemetryAnalyticsEnabled.mockClear();
  mocks.setThemeMode.mockClear();
  localStorage.clear();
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
});

describe("SettingsTab component routing", () => {
  it("renders each root menu section through SettingsTab navigation", async () => {
    renderSettings();

    await click("finance");
    expect(container?.textContent).toContain("Finance section");
    await clickAria("Back to Settings");
    await click("profile");
    expect(container?.textContent).toContain("Appearance section");
    await clickAria("Back to Settings");
    await click("ai");
    expect(container?.textContent).toContain("AI section");
    await clickAria("Back to Settings");
    await click("backup");
    expect(container?.textContent).toContain("Backup section");
    await clickAria("Back to Settings");
    await click("security");
    expect(container?.textContent).toContain("Security section");
  });

  it("wires the Trust Center analytics toggle", async () => {
    renderSettings();
    await click("trust");
    await flush();

    const toggle = container?.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Share pseudonymous usage analytics"]');
    expect(toggle?.getAttribute("aria-checked")).toBe("true");

    await act(async () => {
      toggle?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(mocks.setTelemetryAnalyticsEnabled).toHaveBeenCalledWith(false);
  });

  it("requires confirmation before factory reset calls the reset handler", async () => {
    renderSettings();
    await click("backup");

    expect(mocks.onFactoryReset).not.toHaveBeenCalled();
    await click("Factory Reset");
    expect(container?.textContent).toContain("Wipe EVERYTHING");
    expect(mocks.onFactoryReset).not.toHaveBeenCalled();

    await click("Wipe Data");
    expect(mocks.onFactoryReset).toHaveBeenCalledTimes(1);
  });

  it("reflects Pro-gated rows from the root settings section", () => {
    renderSettings({ proEnabled: false });
    expect(container?.textContent).toContain("Pro-gated rows visible");

    act(() => {
      root?.render(<SettingsTab onFactoryReset={mocks.onFactoryReset} proEnabled />);
    });
    expect(container?.textContent).toContain("Pro features unlocked");
  });

  it("enters the Plaid section from the Bank Connections row", async () => {
    renderSettings();

    await click("Bank Connections");

    expect(container?.textContent).toContain("Plaid section");
    expect(container?.textContent).toContain("Bank Connections");
  });

  it("resolves settings deep links to the finance goals section with goal-update source", async () => {
    mocks.navState = {
      settingsMenu: "finance",
      settingsHighlight: "finance-goals",
      settingsGoalSource: "dashboard_plan_card",
    };

    renderSettings();
    await flush();

    expect(container?.textContent).toContain("Finance section");
    expect(mocks.financeProps).toMatchObject({
      highlightedTarget: "finance-goals",
      goalUpdateSource: "dashboard_plan_card",
    });
  });
});
