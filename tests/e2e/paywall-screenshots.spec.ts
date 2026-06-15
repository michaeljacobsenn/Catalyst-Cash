import fs from "node:fs/promises";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";
import {
  CORE_JOURNEY_SEED,
  installMockRevenueCat,
  mockBaseApi,
  seedStorage,
} from "./helpers/appHarness";

type PaywallVariant = "feature_led" | "proof_led";

const screenshotDir = path.resolve(process.env.PAYWALL_SCREENSHOT_DIR || "test-results/app-review-paywall");

function buildAppConfig(variant: PaywallVariant) {
  return {
    schemaVersion: 2,
    configVersion: `remote-config-2026-06-14.${variant === "feature_led" ? 1 : 2}`,
    generatedAt: "2026-06-14T00:00:00.000Z",
    applyMode: "next_app_restart",
    flags: {
      valueProof: { enabled: true, killSwitch: false },
      paywallProofLed: { enabled: variant === "proof_led", killSwitch: false },
      notificationRules: { enabled: false, killSwitch: false },
    },
    experiments: {
      paywallProofLed: { enabled: false, rolloutPct: 0, salt: "app-review" },
    },
    paywall: {
      applyMode: "next_app_restart",
      layoutVariant: variant,
      headline: "Unlock your full Catalyst plan",
      subheadline: "Keep the features that help you act faster across audits, rewards, and cash flow.",
      featureOrder: ["audit", "rewards", "privacy"],
      proofThresholds: {
        minRewardsCents: 500,
        minSavingsCents: 500,
      },
    },
    valueProof: {
      applyMode: "hot",
      enabled: true,
      minDisplayCents: 100,
      copyTemplates: {
        dashboard: "Catalyst found {amount} in potential value.",
        paywall: "Catalyst found {amount} before checkout.",
        results: "Potential value found: {amount}.",
      },
    },
  };
}

function buildStorageSeed(variant: PaywallVariant) {
  return {
    ...CORE_JOURNEY_SEED,
    "ota_app_config_v1": buildAppConfig(variant),
    "cw-signup-bonus-archive": [
      {
        status: "completed",
        rewardValue: 250,
        cardName: "Savor Cash Rewards",
        completedAt: "2026-06-01T12:00:00.000Z",
      },
    ],
  };
}

async function openSettingsPaywall(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();
  await page.getByRole("button", { name: "Open Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  const upgradeBanner = page.getByRole("banner", { name: /Upgrade to Catalyst Cash Pro|Upgrade to Pro/ }).first();
  await upgradeBanner.scrollIntoViewIfNeeded();
  await expect(upgradeBanner).toBeVisible();
  await upgradeBanner.click({ force: true });
}

async function preparePaywall(page: Page, variant: PaywallVariant) {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockBaseApi(page, "live");
  await installMockRevenueCat(page, "success");
  await seedStorage(page, buildStorageSeed(variant));
  await openSettingsPaywall(page);
  await expect(page.getByRole("button", { name: "Restore Purchases" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Terms of Service" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Privacy Policy" })).toBeVisible();
}

test.describe("App Review paywall screenshots", () => {
  test.beforeAll(async () => {
    await fs.mkdir(screenshotDir, { recursive: true });
  });

  test("captures feature-led paywall", async ({ page }) => {
    await preparePaywall(page, "feature_led");
    await expect(page.getByText("Pro unlocks capacity, depth, and continuity")).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, "paywall-feature-led.png"), fullPage: false });
  });

  test("captures proof-led paywall", async ({ page }) => {
    await preparePaywall(page, "proof_led");
    await expect(page.locator('[data-paywall-proof-header="true"]')).toBeVisible();
    await expect(page.getByText("Catalyst found $250 before checkout.")).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, "paywall-proof-led.png"), fullPage: false });
  });
});
