import { describe, expect, it } from "vitest";

import { buildDebtEditPatch } from "./model.js";

describe("debt edit parsing", () => {
  it("normalizes numeric edit fields and collection metadata", () => {
    expect(buildDebtEditPatch({
      name: "Collection",
      type: "collection",
      balance: "1250.50",
      apr: "7.25",
      minPayment: "45",
      linkedAssetId: "",
      originalCreditor: "  Store Card ",
      collectionAgency: "  Agency ",
      collectionStatus: "disputed",
    }, true)).toMatchObject({
      balance: 1250.5,
      apr: 7.25,
      minPayment: 45,
      linkedAssetId: null,
      originalCreditor: "Store Card",
      collectionAgency: "Agency",
      collectionStatus: "disputed",
    });
  });

  it("clears collection-only fields for regular loans", () => {
    expect(buildDebtEditPatch({
      name: "Loan",
      type: "personal",
      balance: "bad",
      apr: "",
      minPayment: "",
      linkedAssetId: "asset-1",
      originalCreditor: "Store",
      collectionAgency: "Agency",
      collectionStatus: "active",
    }, false)).toMatchObject({
      balance: 0,
      apr: 0,
      minPayment: 0,
      linkedAssetId: "asset-1",
      originalCreditor: "",
      collectionAgency: "",
      collectionStatus: "",
    });
  });
});
