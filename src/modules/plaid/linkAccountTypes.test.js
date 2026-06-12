import { describe, expect, it } from "vitest";

import { getPlaidAccountType } from "./linkAccountTypes.js";

describe("getPlaidAccountType", () => {
  it("recognizes investment subtypes even when Plaid reports other", () => {
    expect(getPlaidAccountType({ type: "other", subtype: "brokerage" })).toBe("investment");
    expect(getPlaidAccountType({ type: "", subtype: "hsa" })).toBe("investment");
  });

  it("classifies Merrill cash-management accounts as investments", () => {
    expect(getPlaidAccountType({ type: "depository", name: "Cash Management Account" }, "Merrill Lynch")).toBe("investment");
  });

  it("preserves ordinary account types", () => {
    expect(getPlaidAccountType({ type: "depository", subtype: "checking" }, "Capital One")).toBe("depository");
  });
});
