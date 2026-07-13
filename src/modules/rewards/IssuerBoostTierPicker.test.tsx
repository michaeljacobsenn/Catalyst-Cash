// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { setFinancialConfigMock, selectionMock, settingsState } = vi.hoisted(() => ({
  setFinancialConfigMock: vi.fn(),
  selectionMock: vi.fn(),
  settingsState: { financialConfig: { issuerBoosts: {} } },
}));

vi.mock("../contexts/SettingsContext.js", () => ({
  useOptionalSettings: () => ({
    financialConfig: settingsState.financialConfig,
    setFinancialConfig: setFinancialConfigMock,
  }),
}));

vi.mock("../haptics.js", () => ({ haptic: { selection: selectionMock } }));

import IssuerBoostTierPicker from "./IssuerBoostTierPicker";

describe("IssuerBoostTierPicker", () => {
  beforeEach(() => {
    settingsState.financialConfig = { issuerBoosts: {} };
    setFinancialConfigMock.mockReset();
    selectionMock.mockReset();
  });

  it("defaults off and saves a tier in one tap", () => {
    render(<IssuerBoostTierPicker issuer="bank_of_america" />);
    const offChoice = screen.getByRole("radio", { name: "Off, Default rate" });
    expect(offChoice.getAttribute("aria-checked")).toBe("true");
    expect(offChoice.style.borderRadius).toBe("0px");

    fireEvent.click(screen.getByRole("radio", { name: "Platinum Honors, +75%" }));
    expect(selectionMock).toHaveBeenCalledOnce();
    const updater = setFinancialConfigMock.mock.calls[0]?.[0];
    expect(updater({ issuerBoosts: {} })).toEqual({
      issuerBoosts: {
        bank_of_america: { program: "bofa_preferred_rewards", tier: "platinum_honors" },
      },
    });
  });

  it("shows current Smartly balance tiers and cap copy", () => {
    render(<IssuerBoostTierPicker issuer="us_bank" compact />);
    expect(screen.getByText("up to $10,000 each billing cycle.", { exact: false })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "$100k+, 4% total" })).toBeTruthy();
  });
});
