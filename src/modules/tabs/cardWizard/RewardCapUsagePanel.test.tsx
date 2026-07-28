import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { RewardCapUsagePanel } from "./RewardCapUsagePanel.js";

describe("RewardCapUsagePanel", () => {
  it("names the calendar-year window and displays automatically tracked usage", () => {
    const html = renderToStaticMarkup(
      <RewardCapUsagePanel
        cap={500_000}
        capPeriod="year"
        cardName="Platinum"
        isCappedOut={false}
        manualValue=""
        onChange={vi.fn()}
        trackedUsed={499_900}
      />
    );

    expect(html).toContain("per calendar year");
    expect(html).toContain("value=\"499900\"");
    expect(html).toContain("Tracked cap usage for Platinum");
    expect(html).toContain("500,000");
  });

  it("hides the usage editor after the cap is exhausted", () => {
    expect(renderToStaticMarkup(
      <RewardCapUsagePanel
        cap={500_000}
        capPeriod="year"
        cardName="Platinum"
        isCappedOut
        manualValue=""
        onChange={vi.fn()}
        trackedUsed={500_000}
      />
    )).toBe("");
  });
});
