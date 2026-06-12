import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function readPortfolioSource(fileName: string) {
  return readFileSync(new URL(fileName, import.meta.url), "utf8");
}

describe("portfolio user-set name flags", () => {
  it("locks credit card names when the edit path receives a user-provided name", () => {
    const source = readPortfolioSource("CreditCardsSection.tsx");

    expect(source).toContain('name: (editForm.name || "").trim() || c.name');
    expect(source).toContain('...((editForm.name || "").trim() ? { _nameUserSet: true } : {})');
  });

  it("locks bank account names when the edit path receives a user-provided name", () => {
    const source = readPortfolioSource("BankAccountsSection.tsx");

    expect(source).toContain('name: (editBankForm.name || "").trim() || a.name');
    expect(source).toContain('...((editBankForm.name || "").trim() ? { _nameUserSet: true } : {})');
  });
});
