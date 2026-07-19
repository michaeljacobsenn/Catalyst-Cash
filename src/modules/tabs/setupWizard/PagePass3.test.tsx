/* @vitest-environment jsdom */

import React, { useState } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  platform: "ios",
  beginBiometricInteraction: vi.fn(),
  endBiometricInteraction: vi.fn(),
  withBiometricPromptTimeout: vi.fn((fn: () => Promise<unknown>) => fn()),
  connectBank: vi.fn(),
  getConnections: vi.fn(),
  autoMatchAccounts: vi.fn(),
  dedupePlaidPortfolioRecords: vi.fn((cards: unknown[], bankAccounts: unknown[]) => ({ cards, bankAccounts })),
  fetchBalancesAndLiabilities: vi.fn(),
  applyBalanceSync: vi.fn(),
  saveConnectionLinks: vi.fn(),
  describePlaidLinkFailure: vi.fn((error: Error) => `Couldn't link this bank. ${error.message}`),
  reviewPlaidDuplicateCandidates: vi.fn(),
  dbGet: vi.fn(),
  dbSet: vi.fn(),
  faceIdIsAvailable: vi.fn(),
  faceIdAuthenticate: vi.fn(),
  sanitizeManualInvestmentHoldings: vi.fn((value: unknown) => value),
  hapticMedium: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    getPlatform: () => mock.platform,
  },
}));

vi.mock("../../biometricSession.js", () => ({
  beginBiometricInteraction: mock.beginBiometricInteraction,
  endBiometricInteraction: mock.endBiometricInteraction,
  withBiometricPromptTimeout: mock.withBiometricPromptTimeout,
}));

vi.mock("../../haptics.js", () => ({
  haptic: { medium: mock.hapticMedium },
}));

vi.mock("../../investmentHoldings.js", () => ({
  sanitizeManualInvestmentHoldings: mock.sanitizeManualInvestmentHoldings,
}));

vi.mock("../../plaidDuplicateResolution.js", () => ({
  reviewPlaidDuplicateCandidates: mock.reviewPlaidDuplicateCandidates,
}));

vi.mock("../../plaid/portfolioFlow.js", () => ({
  applyBalanceSync: mock.applyBalanceSync,
  autoMatchAccounts: mock.autoMatchAccounts,
  connectBank: mock.connectBank,
  dedupePlaidPortfolioRecords: mock.dedupePlaidPortfolioRecords,
  fetchBalancesAndLiabilities: mock.fetchBalancesAndLiabilities,
  getConnections: mock.getConnections,
  saveConnectionLinks: mock.saveConnectionLinks,
  describePlaidLinkFailure: mock.describePlaidLinkFailure,
}));

vi.mock("../../utils.js", () => ({
  db: {
    get: mock.dbGet,
    set: mock.dbSet,
  },
  FaceId: {
    isAvailable: mock.faceIdIsAvailable,
    authenticate: mock.faceIdAuthenticate,
  },
}));

vi.mock("./shared.js", () => ({
  getWindowToast: () => ({
    success: mock.toastSuccess,
    error: mock.toastError,
    info: mock.toastInfo,
  }),
  typedProviders: [
    {
      id: "backend",
      models: [
        { id: "gpt-free", name: "Catalyst AI", tier: "free", note: "Free model" },
        { id: "gpt-cfo", name: "Catalyst AI CFO", tier: "pro", note: "Pro model" },
      ],
    },
  ],
}));

import { PagePass3 } from "./PagePass3";
import type {
  SetupWizardAiState,
  SetupWizardSecurityState,
  SetupWizardSpendingState,
  SetupWizardUpdate,
} from "../SetupWizard";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

const defaultSpending: SetupWizardSpendingState = {
  weeklySpendAllowance: "",
  emergencyFloor: "",
  checkingBuffer: "",
  greenStatusTarget: "",
  emergencyReserveTarget: "",
  defaultAPR: "24.99",
  trackRothContributions: false,
  rothAnnualLimit: "",
  track401k: false,
  k401AnnualLimit: "",
  k401EmployerMatchPct: "",
  k401EmployerMatchLimit: "",
  trackHSA: false,
  trackCrypto: true,
};

const defaultAi: SetupWizardAiState = {
  aiProvider: "backend",
  aiModel: "gpt-free",
  apiKey: "",
};

const defaultSecurity: SetupWizardSecurityState = {
  pinEnabled: false,
  pin: "",
  lockTimeout: 0,
  useFaceId: false,
  autoBackupInterval: "off",
};

function createStateUpdater<T extends object>(
  setState: React.Dispatch<React.SetStateAction<T>>,
  spy?: ReturnType<typeof vi.fn>
): SetupWizardUpdate<T> {
  return (key, value) => {
    spy?.(key, value);
    setState((prev) => ({ ...prev, [key]: value }));
  };
}

function Harness({
  initialSecurity = defaultSecurity,
  initialAi = defaultAi,
  isPro = false,
  onNext = vi.fn(),
  updateSecuritySpy,
  updateAiSpy,
}: {
  initialSecurity?: SetupWizardSecurityState;
  initialAi?: SetupWizardAiState;
  isPro?: boolean;
  onNext?: () => void;
  updateSecuritySpy?: ReturnType<typeof vi.fn>;
  updateAiSpy?: ReturnType<typeof vi.fn>;
}) {
  const [security, setSecurity] = useState<SetupWizardSecurityState>(initialSecurity);
  const [ai, setAi] = useState<SetupWizardAiState>(initialAi);
  const [spending, setSpending] = useState<SetupWizardSpendingState>(defaultSpending);

  return (
    <PagePass3
      ai={ai}
      updateAi={createStateUpdater(setAi, updateAiSpy)}
      security={security}
      updateSecurity={createStateUpdater(setSecurity, updateSecuritySpy)}
      spending={spending}
      updateSpending={createStateUpdater(setSpending)}
      onNext={onNext}
      onBack={vi.fn()}
      onSkip={vi.fn()}
      saving={false}
      isPro={isPro}
      themeMode="system"
      setThemeMode={vi.fn()}
    />
  );
}

function switchFor(label: string): HTMLButtonElement {
  const switches = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="switch"]'));
  const found = switches.find((item) => item.parentElement?.textContent?.includes(label));
  if (!found) throw new Error(`Switch not found: ${label}`);
  return found;
}

beforeEach(() => {
  mock.platform = "ios";
  mock.getConnections.mockResolvedValue([]);
  mock.connectBank.mockReset();
  mock.autoMatchAccounts.mockReset();
  mock.dedupePlaidPortfolioRecords.mockImplementation((cards: unknown[], bankAccounts: unknown[]) => ({ cards, bankAccounts }));
  mock.fetchBalancesAndLiabilities.mockResolvedValue(null);
  mock.applyBalanceSync.mockReset();
  mock.saveConnectionLinks.mockResolvedValue(undefined);
  mock.reviewPlaidDuplicateCandidates.mockImplementation(({ newCards, newBankAccounts, newNonCardDebts, duplicateCandidates }) => ({
    newCards,
    newBankAccounts,
    newNonCardDebts,
    duplicateCandidates,
    ambiguousCount: 0,
  }));
  mock.dbGet.mockImplementation(async (key: string) => {
    if (key === "card-portfolio") return [];
    if (key === "bank-accounts") return [];
    if (key === "financial-config") return {};
    if (key === "card-catalog") return [];
    return null;
  });
  mock.dbSet.mockResolvedValue(undefined);
  mock.faceIdIsAvailable.mockResolvedValue({ isAvailable: true });
  mock.faceIdAuthenticate.mockResolvedValue(undefined);
  mock.withBiometricPromptTimeout.mockImplementation((fn: () => Promise<unknown>) => fn());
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
  vi.clearAllMocks();
});

function renderHarness(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(element);
  });
}

async function waitForExpect(assertion: () => void | Promise<void>) {
  let lastError: unknown;
  for (let i = 0; i < 40; i++) {
    try {
      await assertion();
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  throw lastError;
}

function buttonByText(text: RegExp | string): HTMLButtonElement {
  const matcher = typeof text === "string" ? (value: string) => value.includes(text) : (value: string) => text.test(value);
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((item) =>
    matcher(item.textContent || "")
  );
  if (!button) throw new Error(`Button not found: ${String(text)}`);
  return button;
}

function textExists(text: RegExp | string): boolean {
  const matcher = typeof text === "string" ? (value: string) => value.includes(text) : (value: string) => text.test(value);
  return Array.from(document.body.querySelectorAll("*")).some((node) => matcher(node.textContent || ""));
}

function inputByPlaceholder(placeholder: string): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`);
  if (!input) throw new Error(`Input not found: ${placeholder}`);
  return input;
}

function selectFor(label: string): HTMLSelectElement {
  const found = document.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
  if (!found) throw new Error(`Select not found: ${label}`);
  return found;
}

function click(element: Element) {
  act(() => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function changeInput(input: HTMLInputElement, value: string) {
  act(() => {
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    valueSetter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function changeSelect(select: HTMLSelectElement, value: string) {
  act(() => {
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
    valueSetter?.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("PagePass3 behavior wiring", () => {
  it("offers only supported app-lock timeouts and round-trips every value exactly", () => {
    const updateSecurity = vi.fn();
    renderHarness(<Harness updateSecuritySpy={updateSecurity} />);

    const expectedOptions = [
      ["0", "Immediately"],
      ["60", "1 minute"],
      ["300", "5 minutes"],
      ["900", "15 minutes"],
      ["1800", "30 minutes"],
      ["3600", "1 hour"],
    ];
    expect(Array.from(selectFor("Auto-lock timeout").options).map((option) => [option.value, option.textContent])).toEqual(
      expectedOptions
    );

    expectedOptions.forEach(([value]) => {
      changeSelect(selectFor("Auto-lock timeout"), value);
    });

    expect(updateSecurity.mock.calls.filter(([key]) => key === "lockTimeout")).toEqual(
      expectedOptions.map(([value]) => ["lockTimeout", Number(value)])
    );
  });

  it("enforces PIN validity, mismatch, canProceed gating, and numeric sanitization", async () => {
    const onNext = vi.fn();
    const updateSecurity = vi.fn();
    renderHarness(<Harness onNext={onNext} updateSecuritySpy={updateSecurity} />);

    click(switchFor("Enable PIN lock"));
    expect(updateSecurity).toHaveBeenCalledWith("pinEnabled", true);
    expect(updateSecurity).toHaveBeenCalledWith("autoBackupInterval", "weekly");

    changeInput(inputByPlaceholder("1234"), "12ab3456789");
    await waitForExpect(() => expect(updateSecurity).toHaveBeenCalledWith("pin", "12345678"));
    expect(inputByPlaceholder("1234").value).toBe("12345678");

    changeInput(inputByPlaceholder("Re-enter PIN"), "xx12345678yy");
    expect(inputByPlaceholder("Re-enter PIN").value).toBe("12345678");

    changeInput(inputByPlaceholder("1234"), "123");
    changeInput(inputByPlaceholder("Re-enter PIN"), "123");
    click(buttonByText(/Save & Finish/));
    expect(onNext).not.toHaveBeenCalled();

    changeInput(inputByPlaceholder("1234"), "1234");
    changeInput(inputByPlaceholder("Re-enter PIN"), "9999");
    expect(textExists("PINs don't match")).toBe(true);
    click(buttonByText(/Save & Finish/));
    expect(onNext).not.toHaveBeenCalled();

    changeInput(inputByPlaceholder("Re-enter PIN"), "1234");
    await waitForExpect(() => expect(textExists("PINs don't match")).toBe(false));
    click(buttonByText(/Save & Finish/));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("turns Face ID on and off through the biometric seam", async () => {
    const updateSecurity = vi.fn();
    renderHarness(
      <Harness
        initialSecurity={{ ...defaultSecurity, pinEnabled: true, pin: "1234" }}
        updateSecuritySpy={updateSecurity}
      />
    );

    click(switchFor("Enable Face ID"));

    await waitForExpect(() => expect(mock.faceIdIsAvailable).toHaveBeenCalledTimes(1));
    expect(mock.beginBiometricInteraction).toHaveBeenCalledTimes(1);
    expect(mock.faceIdAuthenticate).toHaveBeenCalledWith({ reason: "Verify to enable Face ID / Touch ID for app lock" });
    expect(updateSecurity).toHaveBeenCalledWith("useFaceId", true);
    expect(mock.endBiometricInteraction).toHaveBeenCalledTimes(1);
    await waitForExpect(() => expect(switchFor("Enable Face ID").getAttribute("aria-checked")).toBe("true"));

    click(switchFor("Enable Face ID"));
    expect(updateSecurity).toHaveBeenCalledWith("useFaceId", false);
  });

  it("handles Face ID failure without enabling the toggle", async () => {
    const updateSecurity = vi.fn();
    mock.faceIdIsAvailable.mockRejectedValueOnce(new Error("native unavailable"));

    renderHarness(
      <Harness
        initialSecurity={{ ...defaultSecurity, pinEnabled: true, pin: "1234" }}
        updateSecuritySpy={updateSecurity}
      />
    );

    click(switchFor("Enable Face ID"));

    await waitForExpect(() => expect(mock.toastError).toHaveBeenCalledWith("Biometrics unavailable."));
    expect(updateSecurity).not.toHaveBeenCalledWith("useFaceId", true);
    expect(switchFor("Enable Face ID").getAttribute("aria-checked")).toBe("false");
    expect(mock.endBiometricInteraction).toHaveBeenCalledTimes(1);
  });

  it("runs Plaid connect through matching, dedupe, save, and refresh without duplicating existing cards", async () => {
    const existingCard = { id: "card-1", name: "Existing Visa" };
    const newCard = { id: "card-2", name: "New Mastercard" };
    const connection = { id: "conn-1", accounts: [] };

    mock.dbGet.mockImplementation(async (key: string) => {
      if (key === "card-portfolio") return [existingCard];
      if (key === "bank-accounts") return [];
      if (key === "financial-config") return { plaidInvestments: [] };
      if (key === "card-catalog") return [];
      return null;
    });
    mock.autoMatchAccounts.mockReturnValue({
      newCards: [{ ...existingCard }, newCard],
      newBankAccounts: [],
      newPlaidInvestments: [],
      newNonCardDebts: [],
      duplicateCandidates: [],
    });
    mock.connectBank.mockImplementation(async (onSuccess: (connection: typeof connection) => Promise<void>) => {
      await onSuccess(connection);
      return connection;
    });
    mock.getConnections.mockResolvedValueOnce([]).mockResolvedValueOnce([connection]);

    renderHarness(<Harness />);

    click(buttonByText(/Link via Plaid/));

    await waitForExpect(() => expect(mock.connectBank).toHaveBeenCalledTimes(1));
    await waitForExpect(() => expect(mock.autoMatchAccounts).toHaveBeenCalledTimes(1));
    expect(mock.hapticMedium).toHaveBeenCalledTimes(1);
    expect(mock.autoMatchAccounts).toHaveBeenCalledWith(connection, [existingCard], [], [], [], { nonCardDebts: [] });
    expect(mock.dedupePlaidPortfolioRecords).toHaveBeenCalledWith([existingCard, newCard], []);
    expect(mock.dbSet).toHaveBeenCalledWith("card-portfolio", [existingCard, newCard]);
    expect(mock.saveConnectionLinks).toHaveBeenCalledWith(connection);
    expect(mock.fetchBalancesAndLiabilities).toHaveBeenCalledWith("conn-1", { maxRetries: 0 });
    await waitForExpect(() => expect(mock.toastSuccess).toHaveBeenCalledWith("Bank connected successfully!"));
  });

  it("does not report success when Plaid invokes its failure callback", async () => {
    mock.connectBank.mockImplementation(async (_onSuccess: unknown, onError: (error: Error) => void) => {
      onError(new Error("Connection failed"));
      return undefined;
    });

    renderHarness(<Harness />);
    click(buttonByText(/Link via Plaid/));

    await waitForExpect(() => expect(mock.toastError).toHaveBeenCalledWith("Couldn't link this bank. Connection failed"));
    expect(mock.toastSuccess).not.toHaveBeenCalled();
  });

  it("does not report success when linked account persistence fails", async () => {
    const connection = { id: "conn-storage-failure", accounts: [] };
    mock.autoMatchAccounts.mockReturnValue({
      newCards: [],
      newBankAccounts: [],
      newPlaidInvestments: [],
      newNonCardDebts: [],
      duplicateCandidates: [],
    });
    mock.dbSet.mockRejectedValueOnce(new Error("Storage failed"));
    mock.connectBank.mockImplementation(async (
      onSuccess: (value: typeof connection) => Promise<void>,
      onError: (error: Error) => void
    ) => {
      try {
        await onSuccess(connection);
        return connection;
      } catch (error) {
        onError(error as Error);
        return undefined;
      }
    });

    renderHarness(<Harness />);
    click(buttonByText(/Link via Plaid/));

    await waitForExpect(() => expect(mock.toastError).toHaveBeenCalledWith("Couldn't link this bank. Storage failed"));
    expect(mock.toastSuccess).not.toHaveBeenCalled();
  });

  it("keeps browser Plaid unavailable without starting a connection", () => {
    mock.platform = "web";
    renderHarness(<Harness />);

    const button = buttonByText(/Available in the iPhone App/);
    expect(button.disabled).toBe(true);
    click(button);

    expect(mock.connectBank).not.toHaveBeenCalled();
    expect(mock.toastSuccess).not.toHaveBeenCalled();
    expect(mock.toastError).not.toHaveBeenCalled();
  });

  it("hides Pro model choices for non-Pro users", () => {
    const updateAi = vi.fn();
    renderHarness(<Harness isPro={false} updateAiSpy={updateAi} />);

    expect(textExists(/Catalyst AI is enabled automatically on Free/)).toBe(true);
    const modelButtons = Array.from(document.querySelectorAll("button")).filter((button) =>
      button.textContent?.includes("Catalyst AI CFO")
    );
    expect(modelButtons).toHaveLength(0);
    expect(updateAi).not.toHaveBeenCalled();
  });
});
