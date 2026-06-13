import { expect, type Page, test } from "@playwright/test";
import {
  CORE_JOURNEY_SEED,
  installMockNativeSecureStorage,
  mockBaseApi,
  mockPlaidFlow,
  readAppStorage,
  seedStorage,
} from "./helpers/appHarness";

const PLAID_CARD_ACCOUNT = {
  id: "acct-credit-1",
  name: "Plaid Rewards",
  official_name: "Plaid Rewards Signature",
  type: "credit",
  subtype: "credit card",
  mask: "5678",
};

const PLAID_CHECKING_ACCOUNT = {
  id: "acct-checking-1",
  name: "Plaid Checking",
  official_name: "Plaid Checking",
  type: "depository",
  subtype: "checking",
  mask: "1234",
};

async function clickPlaidLinkButton(page: Page) {
  const plaidButton = page.getByRole("button", { name: /Link with Plaid Auto-sync/i });
  await plaidButton.scrollIntoViewIfNeeded();
  await plaidButton.click({ force: true });
}

test.describe("Plaid link journey", () => {
  test.beforeEach(async ({ page }) => {
    await mockBaseApi(page);
    await installMockNativeSecureStorage(page);
    await seedStorage(page, CORE_JOURNEY_SEED);
  });

  test("imports mocked bank and credit-card accounts without marking auto names user-set", async ({ page }) => {
    await mockPlaidFlow(page, "success", {
      accounts: [PLAID_CHECKING_ACCOUNT, PLAID_CARD_ACCOUNT],
      balanceAccounts: [
        {
          account_id: "acct-checking-1",
          balances: {
            available: 1200,
            current: 1260,
            limit: null,
            iso_currency_code: "USD",
          },
        },
        {
          account_id: "acct-credit-1",
          balances: {
            available: 7654.33,
            current: 345.67,
            limit: 8000,
            iso_currency_code: "USD",
          },
        },
      ],
      creditLiabilities: [
        {
          account_id: "acct-credit-1",
          aprs: [{ apr_percentage: 24.99, apr_type: "purchase_apr" }],
          minimum_payment_amount: 25,
          last_payment_amount: 100,
          next_payment_due_date: "2026-04-01",
        },
      ],
    });
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();

    await page.getByRole("tab", { name: "Portfolio" }).click();
    await page.getByRole("button", { name: /Add (an )?account/i }).click();
    await expect(page.getByText("Add to Portfolio")).toBeVisible();
    await clickPlaidLinkButton(page);

    await expect(page.getByText("Plaid Checking").first()).toBeVisible();
    await expect(page.getByText("Plaid Rewards").first()).toBeVisible();

    const bankAccounts = await readAppStorage(page, "bank-accounts");
    const cards = await readAppStorage(page, "card-portfolio");
    const connections = await readAppStorage(page, "plaid-connections");

    expect(bankAccounts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        bank: "Mock Bank",
        name: "Plaid Checking",
        _plaidAccountId: "acct-checking-1",
      }),
    ]));
    expect(cards).toEqual(expect.arrayContaining([
      expect.objectContaining({
        institution: "Mock Bank",
        _plaidAccountId: "acct-credit-1",
      }),
    ]));
    const importedCard = cards.find((card: { _plaidAccountId?: string }) => card._plaidAccountId === "acct-credit-1");
    expect(importedCard?.name).toMatch(/^Plaid Rewards/);
    expect(importedCard?._nameUserSet).not.toBe(true);
    expect(connections).toHaveLength(1);
    expect(connections[0]).not.toHaveProperty("accessToken");
  });

  test("keeps Portfolio unchanged when Plaid Link is cancelled", async ({ page }) => {
    await mockPlaidFlow(page, "exit");
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();

    await page.getByRole("tab", { name: "Portfolio" }).click();
    await page.getByRole("button", { name: /Add (an )?account/i }).click();
    await expect(page.getByText("Add to Portfolio")).toBeVisible();
    await clickPlaidLinkButton(page);

    await expect(page.getByText("Plaid Checking")).toHaveCount(0);
    expect(await readAppStorage(page, "bank-accounts")).toEqual([]);
    expect(await readAppStorage(page, "card-portfolio")).toEqual([]);
    expect(await readAppStorage(page, "plaid-connections")).toBeNull();
  });
});
