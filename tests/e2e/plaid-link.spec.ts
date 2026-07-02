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

function buildLinkAttemptSeed(overrides: Record<string, unknown> = {}) {
  return {
    linkAttemptId: "attempt-e2e-resume-1",
    linkToken: "link-sandbox-token",
    mode: "new",
    replaceItemId: null,
    institutionId: "ins_mock_bank",
    institutionName: "Mock Bank",
    surface: "plaid_link",
    phase: "oauth_pending",
    createdAt: Date.now() - 2 * 60 * 1000,
    oauthStartedAt: Date.now() - 60 * 1000,
    pendingRedirectUri: "https://catalystcash.app/plaid-oauth?oauth_state_id=e2e-resume",
    ...overrides,
  };
}

async function mockLinkAttemptStatus(page: Page, payload: Record<string, unknown>) {
  await page.route("**/plaid/link-attempt", async route => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(payload),
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
      },
    });
  });
}

test.describe("Plaid persisted OAuth resume", () => {
  // seedStorage only applies its first call per page (session guard), so each
  // test seeds CORE_JOURNEY_SEED and its attempt record in one combined call.
  test.beforeEach(async ({ page }) => {
    await mockBaseApi(page);
    await installMockNativeSecureStorage(page);
  });

  test("resumes an interrupted OAuth handoff after app relaunch with the persisted token", async ({ page }) => {
    await mockPlaidFlow(page, "success", { accounts: [PLAID_CHECKING_ACCOUNT] });
    await mockLinkAttemptStatus(page, { state: "claimable" });
    await seedStorage(page, { ...CORE_JOURNEY_SEED, "plaid-link-attempt": buildLinkAttemptSeed() });

    let linkTokenRequested = false;
    page.on("request", request => {
      if (request.url().includes("/plaid/link-token")) linkTokenRequested = true;
    });
    const dialogMessages: string[] = [];
    page.on("dialog", dialog => {
      dialogMessages.push(dialog.message());
      void dialog.accept();
    });

    await page.goto("/");
    await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();

    await expect.poll(async () => readAppStorage(page, "plaid-connections"), { timeout: 20_000 })
      .toHaveLength(1);
    expect(dialogMessages.some(message => message.includes("Finish connecting Mock Bank"))).toBe(true);
    // The resume reused the persisted link token — no new token was minted.
    expect(linkTokenRequested).toBe(false);
    await expect.poll(async () => readAppStorage(page, "plaid-link-attempt")).toBeNull();
  });

  test("offers a clean retry, not a resume, when the OAuth window has lapsed", async ({ page }) => {
    await mockPlaidFlow(page, "success");
    await mockLinkAttemptStatus(page, { state: "claimable" });
    await seedStorage(page, {
      ...CORE_JOURNEY_SEED,
      "plaid-link-attempt": buildLinkAttemptSeed({
        oauthStartedAt: Date.now() - 26 * 60 * 1000,
        pendingRedirectUri: null,
      }),
    });

    let dialogSeen = false;
    page.on("dialog", dialog => {
      dialogSeen = true;
      void dialog.dismiss();
    });

    await page.goto("/");
    await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();

    await expect(page.getByText(/didn't finish/).first()).toBeVisible({ timeout: 20_000 });
    expect(dialogSeen).toBe(false);
    await expect.poll(async () => readAppStorage(page, "plaid-link-attempt")).toBeNull();
    expect(await readAppStorage(page, "plaid-connections")).toBeNull();
  });

  test("silently discards an expired attempt", async ({ page }) => {
    await mockPlaidFlow(page, "success");
    await mockLinkAttemptStatus(page, { state: "claimable" });
    await seedStorage(page, {
      ...CORE_JOURNEY_SEED,
      "plaid-link-attempt": buildLinkAttemptSeed({
        createdAt: Date.now() - 5 * 60 * 60 * 1000,
        oauthStartedAt: Date.now() - 5 * 60 * 60 * 1000,
      }),
    });

    let dialogSeen = false;
    page.on("dialog", dialog => {
      dialogSeen = true;
      void dialog.dismiss();
    });

    await page.goto("/");
    await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();

    await expect.poll(async () => readAppStorage(page, "plaid-link-attempt")).toBeNull();
    expect(dialogSeen).toBe(false);
    await expect(page.getByText(/didn't finish/)).toHaveCount(0);
    expect(await readAppStorage(page, "plaid-connections")).toBeNull();
  });

  test("reconciles a worker-completed attempt without reopening Plaid Link", async ({ page }) => {
    await mockPlaidFlow(page, "success");
    await mockLinkAttemptStatus(page, { state: "completed", itemId: "item-mock-bank-1" });
    await seedStorage(page, { ...CORE_JOURNEY_SEED, "plaid-link-attempt": buildLinkAttemptSeed() });

    let linkTokenRequested = false;
    let exchangeRequested = false;
    page.on("request", request => {
      if (request.url().includes("/plaid/link-token")) linkTokenRequested = true;
      if (request.url().includes("/plaid/exchange")) exchangeRequested = true;
    });
    let dialogSeen = false;
    page.on("dialog", dialog => {
      dialogSeen = true;
      void dialog.dismiss();
    });

    await page.goto("/");
    await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();

    await expect.poll(async () => readAppStorage(page, "plaid-link-attempt")).toBeNull();
    await expect(page.getByText(/finished connecting/).first()).toBeVisible({ timeout: 20_000 });
    // Worker-proven completion: no Link UI, no token mint, no second exchange.
    expect(dialogSeen).toBe(false);
    expect(linkTokenRequested).toBe(false);
    expect(exchangeRequested).toBe(false);
  });
});
