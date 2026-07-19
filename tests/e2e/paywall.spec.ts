import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import {
  CORE_JOURNEY_SEED,
  installMockNativeSecureStorage,
  installMockRevenueCat,
  mockBaseApi,
  readAppStorage,
  seedStorage,
} from "./helpers/appHarness";

async function openSettingsPaywall(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Open Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  const upgradeBanner = page.getByRole("banner", { name: /Upgrade to Catalyst Cash Pro|Upgrade to Pro/ }).first();
  await upgradeBanner.scrollIntoViewIfNeeded();
  await expect(upgradeBanner).toBeVisible();
  await upgradeBanner.click({ force: true });
  await expect(page.getByText("Pro unlocks capacity, depth, and continuity")).toBeVisible();
}

async function expectPaywallTrustAndLegal(page: Page) {
  const planGrid = page.locator('[data-plan-option-layout="flat"]');
  await planGrid.scrollIntoViewIfNeeded();
  await expect(planGrid).toBeVisible();
  const annualPlan = page.getByRole("button", { name: "Annual plan" });
  await expect(annualPlan).toHaveAttribute("aria-pressed", "false");
  await annualPlan.click();
  await expect(page.getByRole("button", { name: "Annual plan, selected" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/Best value/i)).toHaveCount(0);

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

  test("keeps the promotional trial visible when the status endpoint is down", async ({ page }) => {
    await installMockNativeSecureStorage(page);
    await page.route("**/api/trial/start", async (route) => {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "trial service unavailable" }),
      });
    });
    await installMockRevenueCat(page, "success");
    await openSettingsPaywall(page);

    await expect(page.getByRole("button", { name: "Start 7-Day Free Trial" })).toBeVisible();
    await expect(page.getByRole("region", { name: "7-day Pro trial" })).toBeVisible();
  });

  test("shows the trial-expiry prompt only once with all three plan choices", async ({ page }) => {
    const expiredCustomerInfo = {
      entitlements: {
        active: {},
        all: {
          "Catalyst Cash Pro": {
            store: "PROMOTIONAL",
            productIdentifier: "rc_promo_Catalyst_Cash_Pro_custom",
            expirationDate: "2026-07-10T00:00:00.000Z",
          },
        },
      },
    };
    await installMockRevenueCat(page, "success", expiredCustomerInfo);
    await seedStorage(page, {
      ...CORE_JOURNEY_SEED,
      "trial-lifecycle-local-v1": {
        startedAt: "2026-07-03T00:00:00.000Z",
        expiresAt: "2026-07-10T00:00:00.000Z",
        startProof: { totalFoundCents: 0, missedRewardsCents: 0, renewalSavingsCents: 0, auditCount: 0 },
      },
    });

    await page.goto("/");

    const dialog = page.getByRole("dialog", { name: "Your Pro Week Ended Without a Charge" });
    await expect(dialog).toBeVisible();
    await expect(page.getByRole("button", { name: "Close trial expiry offer" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Monthly plan/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Annual plan/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Lifetime plan/ })).toBeVisible();
    await expect(dialog.locator('[data-trial-expiry-plan-list="flat"]')).toBeVisible();
    await expect(dialog.getByText("Selecting a plan opens the Pro screen. Nothing is purchased here.")).toBeVisible();
    await expect(dialog.getByText("Trial complete")).toHaveCount(0);

    await page.getByRole("button", { name: "Close trial expiry offer" }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => readAppStorage(page, "trial-lifecycle-local-v1")).toMatchObject({
      expiryPromptShownAt: expect.any(String),
    });

    await page.reload();
    await expect(page.getByRole("dialog", { name: "Your Pro Week Ended Without a Charge" })).toHaveCount(0);
  });

  test("shows the no-card promotional trial without rendering a StoreKit intro offer", async ({ page }) => {
    await installMockNativeSecureStorage(page);
    await page.route("**/api/trial/start", async (route) => {
      const body = route.request().postDataJSON() as { action?: string } | null;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(body?.action === "status" ? { ok: true, eligible: true } : { ok: true, started: true }),
      });
    });
    await installMockRevenueCat(page, "success");
    await openSettingsPaywall(page);

    await expect(page.getByRole("button", { name: "Start 7-Day Free Trial" })).toBeVisible();
    await expect(page.getByText("Full Pro caps apply for 7 days. No card and no auto-renewal. On day 7, Pro ends automatically; your free plan and locally saved setup stay available.")).toBeVisible();
    await expect(page.getByText(/includes 1 week free|Start 1 week Free Trial/)).toHaveCount(0);

    const outputDir = path.resolve("output/playwright/wave-6-trial-and-conversion");
    fs.mkdirSync(outputDir, { recursive: true });
    await page.screenshot({ path: path.join(outputDir, "trial-offer-settings.png"), fullPage: true });
    const trialCard = page.getByRole("region", { name: "7-day Pro trial" });
    await trialCard.scrollIntoViewIfNeeded();
    await trialCard.screenshot({ path: path.join(outputDir, "trial-offer-card.png") });
  });
});
