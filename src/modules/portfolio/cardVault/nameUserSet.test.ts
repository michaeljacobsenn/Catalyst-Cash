import { describe, expect, it } from "vitest";

import { mergePlaidBankDuplicate, mergePlaidCardDuplicate } from "./model.js";

describe("card vault user-set name merge policy", () => {
  it("keeps a user-set Plaid card name when the manual keep card was not user named", () => {
    const merged = mergePlaidCardDuplicate(
      { id: "manual", institution: "Issuer", name: "Generic", balance: 0, _nameUserSet: false },
      { id: "plaid", institution: "Issuer", name: "My Travel Card", balance: 0, _nameUserSet: true, _plaidAccountId: "acc", _plaidConnectionId: "conn" },
    );

    expect(merged).toMatchObject({
      id: "manual",
      name: "My Travel Card",
      _nameUserSet: true,
      _plaidAccountId: "acc",
      _plaidConnectionId: "conn",
    });
  });

  it("keeps a user-set bank name when the manual keep account was not user named", () => {
    const merged = mergePlaidBankDuplicate(
      { id: "manual", bank: "Bank", accountType: "checking", name: "Checking", _nameUserSet: false },
      { id: "plaid", bank: "Bank", accountType: "checking", name: "House Buffer", _nameUserSet: true, _plaidAccountId: "acc", _plaidConnectionId: "conn" },
    );

    expect(merged).toMatchObject({
      id: "manual",
      name: "House Buffer",
      _nameUserSet: true,
      _plaidAccountId: "acc",
      _plaidConnectionId: "conn",
    });
  });
});
