const fs = require("node:fs");
const path = require("node:path");

const BASE_URL =
  process.argv.find((arg) => arg.startsWith("--base-url="))?.split("=")[1] ||
  process.env.APP_SCREENSHOT_BASE_URL ||
  "http://127.0.0.1:4173/";
const OUTPUT_DIR = path.join(__dirname, "..", "app-store-screenshots");

const DEVICES = [{ name: "6.9-inch", width: 1320, height: 2868 }];

const FRAMES = [
  "01-dashboard-money-snapshot.png",
  "02-budget-forecast.png",
  "03-ledger-search-insights.png",
  "04-vault-rebuilt.png",
  "05-weekly-audit.png",
  "06-best-card.png",
  "07-bills-renewals.png",
  "08-ask-ai.png",
  "09-financial-profile.png",
  "10-private-backups.png",
];

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function cleanDir(dir) {
  ensureDir(dir);
  for (const entry of fs.readdirSync(dir)) {
    if (/\.(png|jpg|jpeg)$/i.test(entry)) fs.unlinkSync(path.join(dir, entry));
  }
}

async function loadChromium() {
  try {
    return require("@playwright/test").chromium;
  } catch {
    try {
      return require("playwright").chromium;
    } catch {
      throw new Error("Playwright is not installed. Run `npm install` and `npx playwright install chromium` first.");
    }
  }
}

async function safeClick(locator, label) {
  try {
    await locator.waitFor({ state: "visible", timeout: 6000 });
    await locator.click({ force: true });
    return true;
  } catch (error) {
    console.warn(`Skipped ${label}: ${error.message}`);
    return false;
  }
}

async function waitForSettledUi(page) {
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForTimeout(700);
}

async function clickMainTab(page, label) {
  await safeClick(page.getByRole("tab", { name: label, exact: true }), `main tab ${label}`);
  await waitForSettledUi(page);
}

async function clickSubTab(page, label) {
  await safeClick(page.getByRole("button", { name: label, exact: true }), `sub tab ${label}`);
  await waitForSettledUi(page);
}

async function openSettingsSection(page, menuLabel, headingLabel) {
  await safeClick(page.getByRole("button", { name: "Open Settings" }), "settings menu");
  await page.getByRole("heading", { name: "Settings" }).waitFor({ state: "visible", timeout: 12000 });
  await safeClick(page.getByRole("button", { name: menuLabel }), `settings section ${String(menuLabel)}`);
  await page.getByRole("heading", { name: headingLabel }).waitFor({ state: "visible", timeout: 12000 });
  await waitForSettledUi(page);
}

async function scrollActiveSurface(page, progress = 0) {
  await page.evaluate((nextProgress) => {
    const activePage = document.querySelector('.snap-page[aria-hidden="false"]');
    const candidates = Array.from(activePage?.querySelectorAll(".page-body, .safe-scroll-body, main, section, div") || []);
    const scroller = candidates
      .map((element) => ({ element, range: Math.max(0, element.scrollHeight - element.clientHeight) }))
      .filter((entry) => entry.range > 60)
      .sort((left, right) => right.range - left.range)[0]?.element || document.scrollingElement || document.documentElement;
    scroller.scrollTo({ top: Math.round(Math.max(0, scroller.scrollHeight - scroller.clientHeight) * nextProgress), behavior: "instant" });
  }, progress);
  await page.waitForTimeout(450);
}

async function capture(page, dir, fileName, options = {}) {
  if (typeof options.scroll === "number") await scrollActiveSurface(page, options.scroll);
  await waitForSettledUi(page);
  const target = path.join(dir, fileName);
  await page.screenshot({ path: target, animations: "disabled" });
  console.log(`Captured ${fileName}`);
}

async function loadDemoData(page) {
  await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    localStorage.setItem("CapacitorStorage.onboarding-complete", "true");
    localStorage.setItem("onboarding-complete", "true");
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForSettledUi(page);

  const demoButtons = [
    page.getByRole("button", { name: "Load Demo Data" }).last(),
    page.getByRole("button", { name: /Try Demo Audit/i }).first(),
  ];
  for (const button of demoButtons) {
    if (await safeClick(button, "demo data trigger")) break;
  }

  await page.getByRole("tab", { name: "Home" }).waitFor({ state: "visible", timeout: 20000 });
  await page.getByText(/Money Snapshot|Capital Position|Phase 1: Baseline setup/i).first().waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
  await waitForSettledUi(page);
}

async function captureDevice(browser, device) {
  const deviceDir = path.join(OUTPUT_DIR, device.name);
  cleanDir(deviceDir);
  const context = await browser.newContext({
    viewport: { width: device.width, height: device.height },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark",
  });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(error?.message || String(error)));

  try {
    await loadDemoData(page);

    await clickMainTab(page, "Home");
    await page.locator('[data-dashboard-forecast-indicator="true"]').waitFor({ state: "visible", timeout: 15000 }).catch(() => {});
    await page.getByText(/Capital Position|Money Snapshot/i).first().waitFor({ state: "visible", timeout: 15000 });
    await capture(page, deviceDir, FRAMES[0]);

    await clickMainTab(page, "Cashflow");
    await clickSubTab(page, "Budget");
    await page.getByText(/Forecast|take-home|Budget/i).first().waitFor({ state: "visible", timeout: 15000 });
    await capture(page, deviceDir, FRAMES[1]);

    await clickMainTab(page, "Portfolio");
    await clickSubTab(page, "Ledger");
    await page.getByPlaceholder("Search merchant, category, account").fill("Sweetgreen").catch(() => {});
    await page.waitForTimeout(500);
    await page.getByText(/Sample transactions|Category trends|Sweetgreen|Ledger/i).first().waitFor({ state: "visible", timeout: 15000 });
    await capture(page, deviceDir, FRAMES[2]);

    await clickMainTab(page, "Portfolio");
    await clickSubTab(page, "Vault");
    await page.getByText(/Vault|Net Worth|Account/i).first().waitFor({ state: "visible", timeout: 15000 });
    await capture(page, deviceDir, FRAMES[3], { scroll: 0.45 });

    await clickMainTab(page, "Audit");
    await page.getByText(/Weekly Audit|Run New Audit|Prepare Next Audit|Audit Summary/i).first().waitFor({ state: "visible", timeout: 15000 });
    await capture(page, deviceDir, FRAMES[4]);

    await clickMainTab(page, "Portfolio");
    await clickSubTab(page, "Best Card");
    await page.getByPlaceholder("Amazon, Uber, Starbucks").fill("Amazon").catch(() => {});
    await page.keyboard.press("Enter").catch(() => {});
    await page.getByText(/Best match|Choose the right card|Best Card/i).first().waitFor({ state: "visible", timeout: 15000 });
    await capture(page, deviceDir, FRAMES[5]);

    await clickMainTab(page, "Cashflow");
    await clickSubTab(page, "Bills");
    await page.getByText(/Recurring commitments|Monthly Burn Rate|Recurring Spend|Bills/i).first().waitFor({ state: "visible", timeout: 15000 });
    await capture(page, deviceDir, FRAMES[6]);

    await clickMainTab(page, "Ask AI");
    await page.getByText(/Ask Anything|Ask sharper|Catalyst AI/i).first().waitFor({ state: "visible", timeout: 15000 });
    await capture(page, deviceDir, FRAMES[7]);

    await openSettingsSection(page, /Financial Profile/i, "Financial Profile");
    await capture(page, deviceDir, FRAMES[8]);

    await openSettingsSection(page, /Backup & Sync/i, "Backup & Data");
    await capture(page, deviceDir, FRAMES[9]);

    if (consoleErrors.length) {
      console.warn(`Console errors for ${device.name}:`);
      for (const error of Array.from(new Set(consoleErrors)).slice(0, 8)) console.warn(`- ${error}`);
    }
  } finally {
    await context.close();
  }
}

async function main() {
  ensureDir(OUTPUT_DIR);
  const chromium = await loadChromium();
  const browser = await chromium.launch({ headless: true });
  try {
    for (const device of DEVICES) {
      console.log(`Generating App Store screenshots for ${device.name} (${device.width}x${device.height})`);
      await captureDevice(browser, device);
    }
  } finally {
    await browser.close();
  }
  console.log(`All raw screenshots generated in ${OUTPUT_DIR}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
