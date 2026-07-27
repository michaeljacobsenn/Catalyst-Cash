// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getVerifiedCardMultiplierMock } = vi.hoisted(() => ({
  getVerifiedCardMultiplierMock: vi.fn(),
}));

vi.mock("../rewardsCatalog.js", () => ({
  getVerifiedCardMultiplier: getVerifiedCardMultiplierMock,
}));

vi.mock("../haptics.js", () => ({ haptic: { success: vi.fn() } }));
vi.mock("../utils.js", () => ({ db: { get: vi.fn(), set: vi.fn() } }));

import RewardRateOverrideEditor from "./RewardRateOverrideEditor";

describe("RewardRateOverrideEditor evidence labels", () => {
  afterEach(cleanup);

  beforeEach(() => {
    getVerifiedCardMultiplierMock.mockReset();
  });

  it("shows no catalog baseline when current reward evidence is unavailable", async () => {
    getVerifiedCardMultiplierMock.mockReturnValue(null);
    render(
      <RewardRateOverrideEditor
        cardName="Unverified Card"
        value={{ dining: 4 }}
        onChange={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getAllByText("Catalog evidence unavailable").length).toBeGreaterThan(0);
    });
    expect(screen.getByRole("textbox", { name: "Dining earn-rate override" }).getAttribute("placeholder")).toBe("Manual");
    expect(screen.queryByRole("button", { name: "Review" })).toBeNull();
  });

  it("labels and compares only a receipt-backed catalog baseline", async () => {
    getVerifiedCardMultiplierMock.mockImplementation((_cardName, category) =>
      category === "dining" ? { multiplier: 3, evidenceQualified: true } : null
    );
    render(
      <RewardRateOverrideEditor
        cardName="Verified Card"
        value={{ dining: 4 }}
        onChange={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Verified catalog 3x")).toBeTruthy();
    });
    expect(screen.getByRole("textbox", { name: "Dining earn-rate override" }).getAttribute("placeholder")).toBe("3");
    expect(screen.getByRole("button", { name: "Review" })).toBeTruthy();
  });
});
