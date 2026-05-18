import { describe, expect, it } from "vitest";
import { getRewardCardSurfaceTheme } from "./RewardCardVisual.js";

describe("getRewardCardSurfaceTheme", () => {
  it("differentiates Chase product families", () => {
    const sapphire = getRewardCardSurfaceTheme({ institution: "Chase", name: "Chase Sapphire Reserve" });
    const freedom = getRewardCardSurfaceTheme({ institution: "Chase", name: "Chase Freedom Unlimited" });
    const amazon = getRewardCardSurfaceTheme({ institution: "Chase", name: "Amazon Visa" });

    expect(sapphire.gradient).toContain("#07111F");
    expect(freedom.gradient).toContain("#1F6FCA");
    expect(amazon.gradient).toContain("#EEF7FF");
    expect(new Set([sapphire.gradient, freedom.gradient, amazon.gradient]).size).toBe(3);
  });

  it("differentiates American Express product families", () => {
    const gold = getRewardCardSurfaceTheme({ institution: "American Express", name: "American Express Gold Credit Card" });
    const blueCash = getRewardCardSurfaceTheme({ institution: "American Express", name: "Blue Cash Everyday Card" });
    const delta = getRewardCardSurfaceTheme({ institution: "American Express", name: "Delta SkyMiles Gold American Express Card" });
    const bonvoy = getRewardCardSurfaceTheme({ institution: "American Express", name: "Marriott Bonvoy Brilliant American Express Card" });

    expect(gold.gradient).toContain("#B17A22");
    expect(blueCash.gradient).toContain("#7EC7F3");
    expect(delta.gradient).toContain("#B31B34");
    expect(bonvoy.gradient).toContain("#75513D");
    expect(new Set([gold.gradient, blueCash.gradient, delta.gradient, bonvoy.gradient]).size).toBe(4);
  });

  it("keeps Capital One Quicksilver distinct from Venture and Savor", () => {
    const quicksilver = getRewardCardSurfaceTheme({ institution: "Capital One", name: "Quicksilver Cash Rewards" });
    const venture = getRewardCardSurfaceTheme({ institution: "Capital One", name: "Venture Rewards" });
    const savor = getRewardCardSurfaceTheme({ institution: "Capital One", name: "Savor Cash Rewards" });

    expect(quicksilver.gradient).toContain("#EEF3F8");
    expect(venture.gradient).toContain("#8C2334");
    expect(savor.gradient).toBe(venture.gradient);
    expect(quicksilver.gradient).not.toBe(venture.gradient);
  });
});
