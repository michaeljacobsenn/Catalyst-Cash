import { describe, expect, it } from "vitest";

import {
  buildCardIncentiveGeofenceRecommendation,
} from "./cardIncentiveGeofenceRecommendation.js";

describe("card incentive geofence recommendation", () => {
  it("withholds card and rate guidance without receipt-backed category evidence", async () => {
    const recommendation = await buildCardIncentiveGeofenceRecommendation({
      store: "Attacker-controlled Starbucks label",
      cards: [{
        id: "card-1",
        name: "Synthetic 20% Card",
        institution: "Example",
      }],
      valuations: { CASH: 100 },
    });

    expect(recommendation).toBe(
      "Open Catalyst Cash to review cards after merchant category evidence is verified.",
    );
    expect(recommendation).not.toContain("Synthetic 20% Card");
    expect(recommendation).not.toMatch(/\d+(?:\.\d+)?%/);
  });
});
