import { describe, expect, it } from "vitest";

import { getControversialWarning, getIssuerCategoryOverride } from "./merchantNotes.js";

describe("card wizard merchant notes", () => {
  it("finds exact and partial controversial merchant warnings", () => {
    expect(getControversialWarning("7-eleven")?.tip).toContain("7-Eleven");
    expect(getControversialWarning("Downtown Wawa Store")?.issuers).toContain("Gas");
    expect(getControversialWarning("Unknown Merchant")).toBeNull();
  });

  it("resolves issuer category overrides by institution", () => {
    expect(getIssuerCategoryOverride("7-Eleven", "Capital One Venture")).toBe("catch-all");
    expect(getIssuerCategoryOverride("7-Eleven", "Chase Freedom")).toBe("gas");
    expect(getIssuerCategoryOverride("Walmart", "Chase Freedom")).toBeNull();
  });
});
