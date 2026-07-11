import fs from "node:fs/promises";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";
import {
  CORE_JOURNEY_SEED,
  enterFullSetup,
  installMockRevenueCat,
  mockBaseApi,
  seedStorage,
} from "./helpers/appHarness";

const screenshotDir = path.resolve("output/propaywall-redesign");

const activeTrialCustomerInfo = {
  entitlements: {
    active: {
      "Catalyst Cash Pro": {
        store: "PROMOTIONAL",
        productIdentifier: "rc_promo_Catalyst_Cash_Pro_custom",
        expirationDate: "2026-07-18T00:00:00.000Z",
      },
    },
    all: {
      "Catalyst Cash Pro": {
        store: "PROMOTIONAL",
        productIdentifier: "rc_promo_Catalyst_Cash_Pro_custom",
        expirationDate: "2026-07-18T00:00:00.000Z",
      },
    },
  },
};

async function installTrialEndpoint(page: Page, activateOnStart = false) {
  await page.route("**/api/trial/start", async (route) => {
    const body = route.request().postDataJSON() as { action?: string } | null;
    if (body?.action === "status") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, eligible: true }),
      });
      return;
    }
    if (activateOnStart) {
      await page.evaluate((customerInfo) => {
        const state = (window as Window & {
          __E2E_REVENUECAT_STATE__?: { customerInfo?: unknown };
        }).__E2E_REVENUECAT_STATE__;
        if (state) state.customerInfo = customerInfo;
      }, activeTrialCustomerInfo);
    }
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        started: true,
        trialEndsAt: "2026-07-18T00:00:00.000Z",
      }),
    });
  });
}

async function reachPlanPreview(page: Page) {
  await page.goto("/");
  await enterFullSetup(page);
  await page.getByRole("button", { name: /Skip for Now/i }).click();
  await expect(page.getByRole("heading", { name: "Essentials" })).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();

  for (const heading of ["Debt Snapshot", "Recurring Costs", "Cards", "Safety Targets", "Wealth Targets"]) {
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    if (heading === "Debt Snapshot") {
      await page.getByPlaceholder("4200").fill("8400");
      await page.getByPlaceholder("8.5").fill("18.9");
      await page.getByPlaceholder("125").fill("220");
      await page.getByRole("button", { name: "Next" }).click();
    } else {
      await page.getByRole("button", { name: "Skip" }).click();
    }
  }

  await expect(page.getByRole("heading", { name: "Your plan is ready" })).toBeVisible();
}

async function reachTrialOffer(page: Page) {
  await reachPlanPreview(page);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Connections & Security" })).toBeVisible();
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page.getByRole("heading", { name: "Your first week is on us" })).toBeVisible();
}

async function focusPaywallPlanSection(page: Page) {
  const sheet = page.locator(".scroll-area");
  await sheet.evaluate((element) => {
    const grid = element.querySelector('[data-plan-option-grid="true"]') as HTMLElement | null;
    if (grid) element.scrollTop = Math.max(0, grid.offsetTop - 20);
  });
}

test.describe("Trial claim redesign screenshots", () => {
  test.beforeAll(async () => {
    await fs.mkdir(screenshotDir, { recursive: true });
  });

  test.beforeEach(async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockBaseApi(page, "live");
    if (!testInfo.title.includes("expiry popup")) {
      await installMockRevenueCat(page, "success");
      await seedStorage(page, {});
    }
  });

  test("captures plan preview, onboarding offer, and the claimed dashboard confirmation", async ({ page }) => {
    await installTrialEndpoint(page, true);
    await reachPlanPreview(page);
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(screenshotDir, "plan-preview-after.png"), fullPage: false });

    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Skip" }).click();
    await expect(page.getByRole("heading", { name: "Your first week is on us" })).toBeVisible();
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(screenshotDir, "trial-offer-onboarding.png"), fullPage: false });

    // The confirmation consumes the same one-time claim marker, draws its
    // checkmark over the mounted dashboard, and auto-dismisses after 1.8s.
    await page.getByRole("button", { name: "Claim my free 7 days" }).click();
    const claimConfirmation = page.getByRole("status").filter({ hasText: "Trial activated" });
    await expect(claimConfirmation).toBeVisible();
    await expect(claimConfirmation).toContainText("7 days of full Pro — nothing renews");
    await expect(claimConfirmation.locator('[data-trial-checkmark="true"]')).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(screenshotDir, "dashboard-claim-moment.png"), fullPage: false });
  });

  test("captures skipped done state, dashboard re-entry, and the ProPaywall plan section", async ({ page }) => {
    await installTrialEndpoint(page);
    await reachTrialOffer(page);
    await page.getByRole("button", { name: "Continue on Free" }).click();

    await expect(page.getByRole("heading", { name: "Your first money audit is ready." })).toBeVisible();
    await expect(page.getByText("Claim it anytime from the Pro screen.")).toBeVisible();
    await page.locator("main").evaluate((element) => element.scrollTo(0, 0));
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(screenshotDir, "done-skipped.png"), fullPage: false });

    await page.getByRole("button", { name: "Go to Dashboard" }).click();
    const callout = page.getByRole("region", { name: "Deferred Pro trial" });
    await expect(callout).toBeVisible();
    await callout.scrollIntoViewIfNeeded();
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(screenshotDir, "dashboard-deferred-callout.png"), fullPage: false });

    await page.getByRole("button", { name: "Open Pro" }).click();
    const trialCard = page.getByRole("region", { name: "7-day Pro trial" });
    await expect(trialCard).toBeVisible();
    await trialCard.scrollIntoViewIfNeeded();
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(screenshotDir, "propaywall-trial-card.png"), fullPage: false });

    const planGrid = page.locator('[data-plan-option-grid="true"]');
    await expect(planGrid).toBeVisible();
    await focusPaywallPlanSection(page);
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(screenshotDir, "propaywall-plan-section.png"), fullPage: false });

    await page.getByRole("button", { name: /Lifetime plan/ }).click();
    await expect(page.getByRole("button", { name: "Lifetime plan, selected" })).toBeVisible();
    await focusPaywallPlanSection(page);
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(screenshotDir, "propaywall-plan-lifetime.png"), fullPage: false });
  });

  test("captures the one-time expiry popup", async ({ page }) => {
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
    await expect(page.getByRole("dialog", { name: "Your Pro week ended without a charge." })).toBeVisible();
    await expect(page.getByRole("button", { name: "Close trial expiry offer" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Monthly plan/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Annual plan/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Lifetime plan/ })).toBeVisible();
    await expect(page.locator('[data-trial-expiry-plan-list="flat"]')).toBeVisible();
    await expect(page.getByText("Selecting a plan opens the Pro screen — nothing is purchased here.")).toBeVisible();
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(screenshotDir, "trial-expiry-popup.png"), fullPage: false });
  });
});
