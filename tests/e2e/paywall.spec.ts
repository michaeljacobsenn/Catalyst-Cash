import { expect, test, type Page } from "@playwright/test";
import {
  CORE_JOURNEY_SEED,
  installMockRevenueCat,
  mockBaseApi,
  readAppStorage,
  seedStorage,
} from "./helpers/appHarness";

async function openSettingsPaywall(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();
  await page.getByRole("button", { name: "Open Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  const upgradeBanner = page.getByRole("banner", { name: /Upgrade to Catalyst Cash Pro|Upgrade to Pro/ }).first();
  await upgradeBanner.scrollIntoViewIfNeeded();
  await expect(upgradeBanner).toBeVisible();
  await upgradeBanner.click({ force: true });
  await expect(page.getByText("Pro unlocks capacity, depth, and continuity")).toBeVisible();
}

async function expectPaywallTrustAndLegal(page: Page) {
  const controls = [
    page.locator('[data-trust-summary-entry="paywall"]'),
    page.getByRole("button", { name: "Restore Purchases" }),
    page.getByRole("link", { name: "Terms of Service" }),
    page.getByRole("link", { name: "Privacy Policy" }),
  ];

  for (const control of controls) {
    await control.scrollIntoViewIfNeeded();
    await expect(control).toBeVisible();
  }
}

test.describe("Paywall purchase journey", () => {
  test.beforeEach(async ({ page }) => {
    await mockBaseApi(page, "live");
    await seedStorage(page, CORE_JOURNEY_SEED);
  });

  test("unlocks Pro through the mocked RevenueCat purchase boundary", async ({ page }) => {
    await installMockRevenueCat(page, "success");
    await openSettingsPaywall(page);
    await expectPaywallTrustAndLegal(page);

    await page.getByRole("button", { name: /Start .*Free Trial|Subscribe for|Unlock Lifetime/ }).click();

    await expect(page.getByText("Pro unlocks capacity, depth, and continuity")).toHaveCount(0);
    await expect(page.getByRole("banner", { name: /Upgrade to Catalyst Cash Pro|Upgrade to Pro/ })).toHaveCount(0);
    await expect.poll(() => readAppStorage(page, "subscription-state"), { timeout: 5000 }).toMatchObject({
      tier: "pro",
    });
  });

  test("leaves the user on Free when the mocked purchase is cancelled", async ({ page }) => {
    await installMockRevenueCat(page, "cancel");
    await openSettingsPaywall(page);
    await expectPaywallTrustAndLegal(page);

    await page.getByRole("button", { name: /Start .*Free Trial|Subscribe for|Unlock Lifetime/ }).click();

    await expect(page.getByText("Pro unlocks capacity, depth, and continuity")).toBeVisible();
    const subscriptionState = await readAppStorage(page, "subscription-state");
    expect(subscriptionState?.tier || "free").toBe("free");
  });

  test("restores Pro through the mocked RevenueCat restore boundary", async ({ page }) => {
    await installMockRevenueCat(page, "restore-success");
    await openSettingsPaywall(page);
    await expectPaywallTrustAndLegal(page);

    await page.getByRole("button", { name: "Restore Purchases" }).click();

    await expect(page.getByText("Pro unlocks capacity, depth, and continuity")).toHaveCount(0);
    await expect.poll(() => readAppStorage(page, "subscription-state"), { timeout: 5000 }).toMatchObject({
      tier: "pro",
    });
  });
});
