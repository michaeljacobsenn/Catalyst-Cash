// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  afterEach(cleanup);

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

  it("shows Preferred Rewards for a Merrill-linked Bank of America card", () => {
    render(
      <IssuerBoostTierPicker
        cardName="Customized Cash Rewards Visa Signature"
        institution="Merrill"
        compact
      />
    );
    expect(screen.getByText("Bank of America Preferred Rewards")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Platinum Honors, +75%" })).toBeTruthy();
  });

  it("shows current Smartly balance tiers and cap copy", () => {
    render(<IssuerBoostTierPicker issuer="us_bank" compact />);
    expect(screen.getByText("up to $10,000 each billing cycle.", { exact: false })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "$100k+, 4% total" })).toBeTruthy();
  });
});
