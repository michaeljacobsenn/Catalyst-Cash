import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

import {
  CORE_JOURNEY_SEED,
  installMockRevenueCat,
  mockBaseApi,
  seedStorage,
} from "./helpers/appHarness";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[contenteditable='true']",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

async function expectNoSeriousOrCriticalViolations(page: Page, surface: string) {
  const results = await new AxeBuilder({ page }).analyze();
  const blocking = results.violations.filter(({ impact }) => impact === "critical" || impact === "serious");

  expect(blocking, `${surface} has serious or critical accessibility violations`).toEqual([]);
}

async function expectDialogFocusTrap(page: Page, dialog: Locator) {
  const focusable = dialog.locator(FOCUSABLE_SELECTOR);
  expect(await focusable.count()).toBeGreaterThan(1);
  const first = focusable.first();
  const last = focusable.last();

  await first.focus();
  await page.keyboard.press("Shift+Tab");
  await expect.poll(() => last.evaluate((element) => document.activeElement === element)).toBe(true);

  await last.focus();
  await page.keyboard.press("Tab");
  await expect.poll(() => first.evaluate((element) => document.activeElement === element)).toBe(true);
  await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))).toBe(true);
}

test.describe("Accessibility smoke", () => {
  test("keeps Welcome usable at 320px with larger text, reduced motion, and keyboard focus", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
      document.documentElement.style.setProperty("font-size", "20px", "important");
    });
    await mockBaseApi(page);

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Find Your Next Money Move" })).toBeVisible();
    const debtControl = page.getByRole("button", { name: "Pay Off Debt", exact: true });
    await expect(debtControl).toBeVisible();
    const bounds = await debtControl.boundingBox();
    expect(bounds).not.toBeNull();
    if (!bounds) throw new Error("Expected the compact Welcome control to have bounds");
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
    expect(bounds.width).toBeGreaterThanOrEqual(44);
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    const horizontalOverflow = await page.evaluate(() => (
      document.documentElement.scrollWidth - document.documentElement.clientWidth
    ));
    expect(horizontalOverflow).toBeLessThanOrEqual(1);
    await page.keyboard.press("Tab");
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
    await expectNoSeriousOrCriticalViolations(page, "Welcome");
  });

  test("keeps Home and Cashflow free of serious or critical violations", async ({ page }) => {
    await mockBaseApi(page, "live");
    await seedStorage(page, CORE_JOURNEY_SEED);

    await page.goto("/");
    await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();
    await expectNoSeriousOrCriticalViolations(page, "Home");

    await page.getByRole("tab", { name: "Cashflow" }).click();
    await expect(page.getByRole("heading", { name: "Track Every Dollar", exact: true })).toBeVisible();
    await expectNoSeriousOrCriticalViolations(page, "Cashflow");
  });

  test("keeps the Pro sheet accessible and traps keyboard focus", async ({ page }) => {
    await mockBaseApi(page, "live");
    await seedStorage(page, CORE_JOURNEY_SEED);
    await installMockRevenueCat(page, "success");

    await page.goto("/");
    await page.getByRole("button", { name: "Open Settings" }).click();
    const upgradeBanner = page.getByRole("banner", { name: /Upgrade to Catalyst Cash Pro|Upgrade to Pro/ }).first();
    await upgradeBanner.scrollIntoViewIfNeeded();
    await upgradeBanner.click({ force: true });

    const dialog = page.getByRole("dialog", { name: "Catalyst Cash Pro" });
    await expect(dialog).toBeVisible();
    await expectDialogFocusTrap(page, dialog);
    await expectNoSeriousOrCriticalViolations(page, "Pro paywall");
  });
});
