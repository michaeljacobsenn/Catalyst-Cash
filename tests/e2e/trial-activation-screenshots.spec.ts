import fs from "node:fs/promises";
import path from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  CORE_JOURNEY_SEED,
  enterFullSetup,
  getWizardFieldInput,
  installMockNativeSecureStorage,
  installMockRevenueCat,
  mockBaseApi,
  readAppStorage,
  seedStorage,
} from "./helpers/appHarness";

const screenshotDir = path.resolve(process.env.ONBOARDING_SCREENSHOT_DIR || "output/propaywall-redesign");
const trialEndsAt = new Date(Date.now() + (7 * 24 * 60 * 60 * 1000)).toISOString();

const activeTrialCustomerInfo = {
  entitlements: {
    active: {
      "Catalyst Cash Pro": {
        store: "PROMOTIONAL",
        productIdentifier: "rc_promo_Catalyst_Cash_Pro_custom",
        expirationDate: trialEndsAt,
      },
    },
    all: {
      "Catalyst Cash Pro": {
        store: "PROMOTIONAL",
        productIdentifier: "rc_promo_Catalyst_Cash_Pro_custom",
        expirationDate: trialEndsAt,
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
        trialEndsAt,
      }),
    });
  });
}

async function reachPlanPreview(page: Page) {
  await page.goto("/");
  await enterFullSetup(page);
  await page.getByRole("button", { name: "Next" }).click();

  for (const heading of ["Debt Snapshot", "Recurring Costs", "Cards", "Cash Safety"]) {
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    if (heading === "Debt Snapshot") {
      await page.getByRole("button", { name: "Add Debt" }).click();
      await page.getByPlaceholder("4200").fill("8400");
      await page.getByRole("button", { name: "Improve Payoff Estimate" }).click();
      await page.getByPlaceholder("8.5").fill("18.9");
      await page.getByPlaceholder("125").fill("220");
      await page.getByRole("button", { name: "Next" }).click();
    } else if (heading === "Recurring Costs") {
      await page.getByRole("button", { name: /Cell Phone/i }).click();
      await page.getByRole("button", { name: "Next" }).click();
    } else {
      await page.getByRole("button", { name: "Skip" }).click();
    }
  }

  await expect(page.getByRole("heading", { name: "Your Starting Point" })).toBeVisible();
  await expect(page.locator('[data-personal-value-ready="true"]')).toBeVisible();
}

async function reachTrialOffer(page: Page) {
  await reachPlanPreview(page);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect.poll(() => readAppStorage(page, "plan-baseline"), { timeout: 5000 }).not.toBeNull();
  await expect(page.getByRole("heading", { name: "Connections & Security" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Your First Week Is on Us" })).toBeVisible();
}

async function focusPaywallPlanSection(page: Page) {
  const sheet = page.locator(".scroll-area");
  await sheet.evaluate((element) => {
    const grid = element.querySelector('[data-plan-option-grid="true"]') as HTMLElement | null;
    if (grid) element.scrollTop = Math.max(0, grid.offsetTop - 20);
  });
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

async function positionAboveSetupDock(page: Page, target: Locator, clearance = 12) {
  const dock = page.getByRole("navigation", { name: "Setup navigation" });
  const content = page.locator(".wizard-content");
  await expect(target).toBeVisible();
  await expect(dock).toBeVisible();
  await target.scrollIntoViewIfNeeded();

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const [targetBounds, dockBounds] = await Promise.all([target.boundingBox(), dock.boundingBox()]);
    expect(targetBounds).not.toBeNull();
    expect(dockBounds).not.toBeNull();
    const overlap = ((targetBounds?.y ?? 0) + (targetBounds?.height ?? 0) + clearance) - (dockBounds?.y ?? 0);
    if (overlap <= 0.5) break;
    await content.evaluate((element, pixels) => {
      element.scrollTop += Math.ceil(pixels) + 1;
    }, overlap);
    await page.waitForTimeout(50);
  }

  await expect.poll(async () => {
    const [targetBounds, dockBounds] = await Promise.all([target.boundingBox(), dock.boundingBox()]);
    if (!targetBounds || !dockBounds) return -1;
    return dockBounds.y - (targetBounds.y + targetBounds.height);
  }).toBeGreaterThanOrEqual(clearance);
}

async function nudgeContentDownWhileClear(page: Page, target: Locator, maxPixels = 80, clearance = 12) {
  const dock = page.getByRole("navigation", { name: "Setup navigation" });
  const [targetBounds, dockBounds] = await Promise.all([target.boundingBox(), dock.boundingBox()]);
  const available = (dockBounds?.y ?? 0) - ((targetBounds?.y ?? 0) + (targetBounds?.height ?? 0)) - clearance;
  if (available > 0) {
    await page.locator(".wizard-content").evaluate((element, pixels) => {
      element.scrollTop = Math.max(0, element.scrollTop - Math.min(pixels.available, pixels.maximum));
    }, { available, maximum: maxPixels });
  }
  await expect.poll(async () => {
    const [nextTargetBounds, nextDockBounds] = await Promise.all([target.boundingBox(), dock.boundingBox()]);
    if (!nextTargetBounds || !nextDockBounds) return -1;
    return nextDockBounds.y - (nextTargetBounds.y + nextTargetBounds.height);
  }).toBeGreaterThanOrEqual(clearance);
}

test.describe("Trial claim redesign screenshots", () => {
  test.beforeAll(async () => {
    await fs.mkdir(screenshotDir, { recursive: true });
  });

  test.beforeEach(async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockBaseApi(page, "live");
    if (!testInfo.title.includes("expiry popup")) {
      await installMockNativeSecureStorage(page);
      await installMockRevenueCat(page, "success");
      await seedStorage(page, {});
    }
  });

  test("captures the welcome choice, selected focus, and essentials path", async ({ page }) => {
    await installTrialEndpoint(page);
    await page.goto("/");
    await page.waitForTimeout(600);
    const welcomeHeading = page.getByRole("heading", { name: "Find Your Next Money Move" });
    await expect(welcomeHeading).toBeVisible();
    const [welcomeBrandBounds, welcomeStageBounds, welcomeProgressBounds, welcomeLeadBounds] = await Promise.all([
      page.locator(".wizard-header-eyebrow").boundingBox(),
      page.locator(".wizard-header-step").boundingBox(),
      page.getByRole("progressbar", { name: "Stage 1 of 5" }).boundingBox(),
      welcomeHeading.boundingBox(),
    ]);
    expect((welcomeBrandBounds?.x ?? 0) + (welcomeBrandBounds?.width ?? 0) + 8).toBeLessThanOrEqual(welcomeStageBounds?.x ?? 0);
    expect((welcomeLeadBounds?.y ?? 0) - ((welcomeProgressBounds?.y ?? 0) + (welcomeProgressBounds?.height ?? 0))).toBeGreaterThanOrEqual(12);
    await page.screenshot({ path: path.join(screenshotDir, "00-welcome-interactive-cash.png"), fullPage: false, animations: "disabled" });

    await page.getByRole("button", { name: "Pay Off Debt", exact: true }).click();
    await expect(page.getByText("Protect Cash Before Paying Extra", { exact: true })).toBeVisible();
    await page.locator(".wizard-content").evaluate((element) => element.scrollTo(0, 0));
    await page.screenshot({ path: path.join(screenshotDir, "00b-welcome-interactive-debt.png"), fullPage: false, animations: "disabled" });

    const privacyDisclosure = page.getByRole("button", { name: /Private by Default/i });
    await privacyDisclosure.click();
    const legalAgreement = page.getByRole("checkbox", { name: "Accept Terms of Service and Privacy Policy" });
    await legalAgreement.scrollIntoViewIfNeeded();
    await expect(page.getByRole("link", { name: "Terms of Service" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Privacy Policy" })).toBeVisible();
    await legalAgreement.check();
    await page.screenshot({ path: path.join(screenshotDir, "00c-welcome-privacy-and-terms.png"), fullPage: false, animations: "disabled" });
    await expect(page.getByRole("button", { name: /Full Setup · 2 min/i })).toBeEnabled();
    await expect(page.getByRole("button", { name: /Quick · 1 min/i })).toBeEnabled();

    await page.getByRole("button", { name: /Full Setup · 2 min/i }).click();
    await page.getByRole("checkbox", { name: /^Get Out of Debt/ }).click();
    await page.getByRole("button", { name: /^Include All Setup Sections/ }).click();
    const shapeSetupButton = page.getByRole("button", { name: "Shape My Setup" });
    await expect(shapeSetupButton).toBeEnabled();
    await page.locator(".wizard-content").evaluate((element) => element.scrollTo(0, 0));
    await expect(page.getByRole("heading", { name: "Your Focus", exact: true })).toBeVisible();
    await expect(page.getByRole("checkbox", { name: /^Get Out of Debt/ })).toBeVisible();
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(screenshotDir, "01-focus-selected.png"), fullPage: false });

    await shapeSetupButton.click();
    await expect(page.getByRole("heading", { name: "Essentials" })).toBeVisible();
    const typicalPaycheck = getWizardFieldInput(page, /Typical Paycheck/i);
    await typicalPaycheck.fill("3200");
    await getWizardFieldInput(page, /Weekly Spend Allowance/i).fill("425");
    const advancedIncomeAction = page.getByRole("button", { name: /Customize Income Details/i });
    await expect(advancedIncomeAction).toBeVisible();
    await expect(advancedIncomeAction.locator("svg")).toHaveCount(2);
    const advancedIncomeBounds = await advancedIncomeAction.boundingBox();
    expect(advancedIncomeBounds?.height ?? 0).toBeGreaterThanOrEqual(64);
    await typicalPaycheck.scrollIntoViewIfNeeded();
    const weeklySpendHint = page.getByText("Exclude rent, debt minimums, and subscriptions.");
    await positionAboveSetupDock(page, weeklySpendHint);
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(screenshotDir, "02-essentials-mobile.png"), fullPage: false });

    const householdAction = page.getByRole("button", { name: /Household and Tax Details/i });
    await positionAboveSetupDock(page, householdAction);
    await expect(advancedIncomeAction).toBeVisible();
    await expect(householdAction.locator("svg")).toHaveCount(2);
    await page.screenshot({ path: path.join(screenshotDir, "02b-essentials-optional-actions.png"), fullPage: false, animations: "disabled" });
  });

  test("captures polished debt, recurring cost, card, and safety setup", async ({ page }) => {
    await installTrialEndpoint(page);
    await page.goto("/");
    await enterFullSetup(page);
    await page.getByRole("button", { name: "Next" }).click();

    await expect(page.getByRole("heading", { name: "Debt Snapshot", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Add Debt" }).click();
    await getWizardFieldInput(page, /^Name$/).fill("Student Loan");
    await getWizardFieldInput(page, /^Balance$/).fill("8400");
    await page.getByRole("button", { name: "Improve Payoff Estimate" }).click();
    await getWizardFieldInput(page, /^APR$/).fill("6.5");
    await getWizardFieldInput(page, /^Minimum Payment$/).fill("220");
    await page.getByRole("button", { name: "Save Debt" }).click();
    await page.getByRole("button", { name: "Add Another Debt" }).click();
    await getWizardFieldInput(page, /^Name$/).fill("Auto Loan");
    await getWizardFieldInput(page, /^Balance$/).fill("12000");
    await page.getByRole("button", { name: "Save Debt" }).click();
    await expect(page.getByText("Student Loan", { exact: true })).toBeVisible();
    await expect(page.getByText("Auto Loan", { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, "03-debts-multiple-collapsed.png"), fullPage: false, animations: "disabled" });

    await expect(page.getByRole("button", { name: /Add Credit Context/i })).toHaveCount(0);
    const creditScore = getWizardFieldInput(page, /Credit Score/i);
    await creditScore.fill("720");
    await creditScore.scrollIntoViewIfNeeded();
    await expect(page.getByText(/calculates utilization from card balances and limits/i)).toBeVisible();
    await expect(page.getByRole("textbox", { name: /^Utilization$/i })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, "04-debts-credit-score-auto-utilization.png"), fullPage: false, animations: "disabled" });
    await page.getByRole("button", { name: "Next" }).click();

    await expect(page.getByRole("heading", { name: "Recurring Costs", exact: true })).toBeVisible();
    await page.getByRole("button", { name: /Cell Phone/i }).click();
    await page.getByRole("button", { name: /Insurance/i }).click();
    await page.getByRole("button", { name: /Max/i }).click();
    const lastSelectedCost = page.getByRole("list", { name: "Selected Costs" }).getByRole("listitem").last();
    await positionAboveSetupDock(page, lastSelectedCost);
    await expect(page.getByRole("heading", { name: "Selected Costs" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, "05-recurring-costs-flat-list.png"), fullPage: false, animations: "disabled" });
    await page.getByRole("button", { name: "Next" }).click();

    await expect(page.getByRole("heading", { name: "Cards", exact: true })).toBeVisible();
    const linkWithPlaid = page.getByRole("button", { name: /Link With Plaid/i });
    const addManually = page.getByRole("button", { name: /Add Manually/i });
    await expect(linkWithPlaid).toBeVisible();
    await expect(addManually).toBeVisible();
    await positionAboveSetupDock(page, addManually);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, "06-cards-entry-actions.png"), fullPage: false, animations: "disabled" });
    await addManually.click();
    await page.getByLabel("Select Issuer").click();
    await page.getByRole("option", { name: "Chase" }).click();
    await expect(page.locator("[data-searchable-sheet]")).toHaveCount(0);
    await page.getByLabel("Select Card").click();
    await page.getByRole("option", { name: "Chase Sapphire Preferred" }).click();
    await expect(page.locator("[data-searchable-sheet]")).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "Add a card manually" })).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, "07-cards-manual-dialog.png"), fullPage: false, animations: "disabled" });
    await page.getByRole("button", { name: "Add Card" }).click();

    await page.getByRole("button", { name: /Edit Chase Chase Sapphire Preferred balance and limit/i }).click();
    await page.getByLabel("Current balance").fill("1250");
    await page.getByLabel("Credit limit").fill("5000");
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, "08-cards-balance-limit-dialog.png"), fullPage: false, animations: "disabled" });
    await page.getByRole("button", { name: "Save Details" }).click();
    await page.getByRole("heading", { name: "Tracked Cards" }).scrollIntoViewIfNeeded();
    await expect(page.getByText("Balance: $1,250 | Limit: $5,000")).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, "09-cards-genuine-art-row.png"), fullPage: false, animations: "disabled" });
    await page.getByRole("button", { name: "Next" }).click();

    await expect(page.getByRole("heading", { name: "Cash Safety", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Checking Floor" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, "10-cash-safety.png"), fullPage: false, animations: "disabled" });
  });

  test("proves the light, narrow, and software-keyboard-safe onboarding layout", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await seedStorage(page, { "theme-mode": "light" });
    await installTrialEndpoint(page);
    await page.goto("/");
    await page.waitForTimeout(300);

    await expect(page.getByRole("heading", { name: "Find Your Next Money Move" })).toBeVisible();
    const disclaimerCheckbox = page.getByRole("checkbox", { name: "Accept Terms of Service and Privacy Policy" });
    await disclaimerCheckbox.check();
    const disclaimerLabel = disclaimerCheckbox.locator("xpath=ancestor::label");
    await positionAboveSetupDock(page, disclaimerLabel);
    await nudgeContentDownWhileClear(page, disclaimerLabel, 24);
    const horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(horizontalOverflow).toBeLessThanOrEqual(1);
    const narrowViewportWidth = page.viewportSize()?.width ?? 320;
    const [brandBounds, stageBounds, badgeBounds, titleBounds] = await Promise.all([
      page.locator(".wizard-header-eyebrow").boundingBox(),
      page.locator(".wizard-header-step").boundingBox(),
      page.locator(".wizard-header-badge").boundingBox(),
      page.locator(".wizard-header-title").boundingBox(),
    ]);
    for (const bounds of [brandBounds, stageBounds, badgeBounds, titleBounds]) {
      expect(bounds).not.toBeNull();
      expect(bounds?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect((bounds?.x ?? narrowViewportWidth) + (bounds?.width ?? 1)).toBeLessThanOrEqual(narrowViewportWidth);
    }
    expect((brandBounds?.x ?? 0) + (brandBounds?.width ?? 0) + 6).toBeLessThanOrEqual(stageBounds?.x ?? 0);
    expect((titleBounds?.x ?? 0) + (titleBounds?.width ?? 0) + 6).toBeLessThanOrEqual(badgeBounds?.x ?? 0);
    await page.screenshot({ path: path.join(screenshotDir, "accessibility-light-320-welcome.png"), fullPage: false, animations: "disabled" });

    await page.getByRole("button", { name: /Full Setup · 2 min/i }).click();
    await page.getByRole("checkbox", { name: /^Get Out of Debt/ }).click();
    await page.getByRole("button", { name: /^Include All Setup Sections/ }).click();
    await page.getByRole("button", { name: "Shape My Setup" }).click();
    await expect(page.getByRole("heading", { name: "Essentials" })).toBeVisible();

    await page.evaluate(() => document.documentElement.style.setProperty("--cc-keyboard-overlap", "260px"));
    const weeklySpend = getWizardFieldInput(page, /Weekly Spend Allowance/i);
    await weeklySpend.focus();
    await page.waitForTimeout(300);
    const keyboardDock = page.getByRole("navigation", { name: "Setup navigation" });
    const focusedFieldClearance = 12;
    await positionAboveSetupDock(page, weeklySpend, focusedFieldClearance);
    await nudgeContentDownWhileClear(page, weeklySpend, 110, focusedFieldClearance);
    const [weeklySpendBounds, keyboardDockBounds] = await Promise.all([
      weeklySpend.boundingBox(),
      keyboardDock.boundingBox(),
    ]);
    expect(720 - ((keyboardDockBounds?.y ?? 0) + (keyboardDockBounds?.height ?? 0))).toBeGreaterThanOrEqual(259);
    expect((keyboardDockBounds?.y ?? 0) - ((weeklySpendBounds?.y ?? 0) + (weeklySpendBounds?.height ?? 0))).toBeGreaterThanOrEqual(focusedFieldClearance);
    await page.screenshot({ path: path.join(screenshotDir, "accessibility-keyboard-320-essentials.png"), fullPage: false });

    await page.evaluate(() => document.documentElement.style.setProperty("--cc-keyboard-overlap", "0px"));
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByRole("heading", { name: "Debt Snapshot", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Add Debt" }).click();
    await getWizardFieldInput(page, /^Name$/).fill("Student Loan With a Longer Name");
    await getWizardFieldInput(page, /^Balance$/).fill("8400");
    await page.getByRole("button", { name: "Save Debt" }).click();
    const narrowDebtRow = page.locator('[data-saved-debt-row="true"]');
    const narrowDebtRemove = page.getByRole("button", { name: "Remove Student Loan With a Longer Name" });
    await expect(narrowDebtRow).toBeVisible();
    await expect(page.locator(".setup-debt-edit-affordance")).toBeHidden();
    await expectNoHorizontalOverflow(page);
    const [narrowDebtBounds, narrowDebtRemoveBounds] = await Promise.all([
      narrowDebtRow.boundingBox(),
      narrowDebtRemove.boundingBox(),
    ]);
    expect((narrowDebtRemoveBounds?.x ?? 0) + (narrowDebtRemoveBounds?.width ?? 0)).toBeLessThanOrEqual(
      (narrowDebtBounds?.x ?? 0) + (narrowDebtBounds?.width ?? 0)
    );
    await page.screenshot({ path: path.join(screenshotDir, "accessibility-debt-row-320.png"), fullPage: false, animations: "disabled" });
  });

  test("captures plan preview, onboarding offer, and the claimed dashboard confirmation", async ({ page }) => {
    await installTrialEndpoint(page, true);
    await reachPlanPreview(page);
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(screenshotDir, "plan-preview-after.png"), fullPage: false, animations: "disabled" });

    await page.getByRole("button", { name: "Continue" }).click();
    await expect.poll(() => readAppStorage(page, "plan-baseline"), { timeout: 5000 }).not.toBeNull();
    await expect(page.getByRole("heading", { name: "Your First Week Is on Us" })).toBeVisible();
    const trialReassurance = page.locator('[data-trial-reassurance="true"]');
    const trialDock = page.getByRole("navigation", { name: "Setup navigation" });
    await expect(trialReassurance).toBeVisible();
    const [trialReassuranceBounds, trialDockBounds] = await Promise.all([
      trialReassurance.boundingBox(),
      trialDock.boundingBox(),
    ]);
    expect((trialDockBounds?.y ?? 0) - ((trialReassuranceBounds?.y ?? 0) + (trialReassuranceBounds?.height ?? 0))).toBeGreaterThanOrEqual(12);
    expect(await trialReassurance.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(12);
    const trialViewportWidth = page.viewportSize()?.width ?? 0;
    const trialActionBounds = await Promise.all([
      page.getByRole("button", { name: "Back" }).boundingBox(),
      page.getByRole("button", { name: "Continue Free" }).boundingBox(),
      page.getByRole("button", { name: "Start Free Trial" }).boundingBox(),
    ]);
    for (const bounds of trialActionBounds) {
      expect(bounds?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect((bounds?.x ?? trialViewportWidth) + (bounds?.width ?? 1)).toBeLessThanOrEqual(trialViewportWidth);
    }
    expect(await page.getByRole("button", { name: "Back" }).evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))).toBe(0);
    const trialHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(trialHorizontalOverflow).toBeLessThanOrEqual(1);
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(screenshotDir, "trial-offer-onboarding.png"), fullPage: false });

    await page.setViewportSize({ width: 320, height: 720 });
    const narrowTrialActions = await Promise.all([
      page.getByRole("button", { name: "Back" }).boundingBox(),
      page.getByRole("button", { name: "Continue Free" }).boundingBox(),
      page.getByRole("button", { name: "Start Free Trial" }).boundingBox(),
    ]);
    for (const bounds of narrowTrialActions) {
      expect(bounds?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect((bounds?.x ?? 320) + (bounds?.width ?? 1)).toBeLessThanOrEqual(320);
    }
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: path.join(screenshotDir, "trial-offer-320.png"), fullPage: false, animations: "disabled" });
    await page.setViewportSize({ width: 390, height: 844 });

    // The confirmation consumes the same one-time claim marker, draws its
    // checkmark over the mounted dashboard, and auto-dismisses after 1.8s.
    const startFreeTrial = page.getByRole("button", { name: "Start Free Trial", exact: true });
    await expect(startFreeTrial.locator("svg")).toHaveCount(0);
    await startFreeTrial.click();
    const claimConfirmation = page.getByRole("status").filter({ hasText: "Trial Activated" });
    await expect(claimConfirmation).toBeVisible();
    await expect(claimConfirmation).toContainText("7 days of full Pro. Nothing renews.");
    await expect(claimConfirmation.locator('[data-trial-checkmark="true"]')).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(screenshotDir, "dashboard-claim-moment.png"), fullPage: false });
  });

  test("captures skipped done state, dashboard re-entry, and the ProPaywall plan section", async ({ page }) => {
    await installTrialEndpoint(page);
    await reachTrialOffer(page);
    await page.getByRole("button", { name: "Continue Free", exact: true }).click();

    await expect(page.getByRole("dialog", { name: "Setup Complete" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Run First Audit", exact: true })).toBeVisible();
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(screenshotDir, "done-skipped.png"), fullPage: false });

    await page.getByRole("button", { name: "Dashboard", exact: true }).click();
    await page.waitForTimeout(450);

    const financesAtAGlance = page.locator('[data-empty-dashboard-finance-glance="true"]');
    await expect(financesAtAGlance).toBeVisible();
    await expect(financesAtAGlance).toContainText("Monthly bills");
    await expect(financesAtAGlance).toContainText("$75");
    await expect(page.getByText("Set Checking Floor", { exact: true })).toHaveCount(1);
    await expect(page.getByText("Protect a minimum checking balance before extra debt payments or investing.", { exact: true })).toHaveCount(1);
    await expect(page.getByText("Set Liquid Cash Floor", { exact: true })).toHaveCount(0);
    await financesAtAGlance.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: path.join(screenshotDir, "dashboard-finances-at-a-glance.png"), fullPage: false, animations: "disabled" });

    const accuracyMenu = page.getByRole("button", { name: "Hide Audit Accuracy Suggestions" });
    await expect(accuracyMenu).toBeVisible();
    await accuracyMenu.scrollIntoViewIfNeeded();
    await accuracyMenu.click();
    const accuracyOptions = page.getByRole("dialog", { name: "Audit Accuracy Display Options" });
    await expect(accuracyOptions).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDir, "dashboard-audit-accuracy-options.png"), fullPage: false, animations: "disabled" });
    await accuracyOptions.getByRole("button", { name: /Remind Me Later/i }).click();
    await expect(accuracyOptions).toHaveCount(0);
    await expect(page.getByText("Improve Audit Accuracy")).toHaveCount(0);
    await page.screenshot({ path: path.join(screenshotDir, "dashboard-after-accuracy-snooze.png"), fullPage: false, animations: "disabled" });

    const yourPlan = page.getByRole("heading", { name: "Your Plan" });
    await expect(yourPlan).toBeVisible();
    await yourPlan.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: path.join(screenshotDir, "dashboard-plan-handoff.png"), fullPage: false, animations: "disabled" });

    const callout = page.getByRole("region", { name: "Deferred Pro trial" });
    await expect(callout).toBeVisible();
    await callout.scrollIntoViewIfNeeded();
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(screenshotDir, "dashboard-deferred-callout.png"), fullPage: false });

    await callout.getByRole("banner", { name: "Claim complimentary Pro trial" }).click();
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
    await expect(page.getByRole("dialog", { name: "Your Pro Week Ended Without a Charge" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Close trial expiry offer" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Monthly plan/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Annual plan/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Lifetime plan/ })).toBeVisible();
    await expect(page.locator('[data-trial-expiry-plan-list="flat"]')).toBeVisible();
    await expect(page.getByText("Selecting a plan opens the Pro screen. Nothing is purchased here.")).toBeVisible();
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(screenshotDir, "trial-expiry-popup.png"), fullPage: false });
  });
});
