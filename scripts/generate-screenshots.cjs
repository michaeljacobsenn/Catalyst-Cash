const fs = require("node:fs");
const path = require("node:path");

const BASE_URL =
  process.argv.find((arg) => arg.startsWith("--base-url="))?.split("=")[1] ||
  process.env.APP_SCREENSHOT_BASE_URL ||
  "http://127.0.0.1:4173/";
const OUTPUT_DIR = path.join(__dirname, "..", "app-store-screenshots");
const COMPOSITOR_SOURCE_DIR = path.join(
  __dirname,
  "..",
  "output",
  "playwright",
  "visual-pass-core-surfaces",
  "iphone-max",
);

const DEVICES = [
  {
    name: "6.9-inch",
    width: 440,
    height: 956,
    deviceScaleFactor: 3,
    outputDir: path.join(OUTPUT_DIR, "6.9-inch"),
  },
  {
    name: "compositor-source",
    width: 430,
    height: 932,
    deviceScaleFactor: 1,
    outputDir: COMPOSITOR_SOURCE_DIR,
    useCompositorNames: true,
  },
];

const LEGACY_FRAME_NAMES = ["03-ledger-search-insights.png"];

const FRAMES = [
  {
    rawName: "01-dashboard-money-snapshot.png",
    compositorName: "dashboard-top.png",
    scenarioId: "everyday_momentum",
    phaseLabel: "Phase 1",
  },
  {
    rawName: "02-budget-forecast.png",
    compositorName: "budget-top.png",
    scenarioId: "debt_reset",
    phaseLabel: "Phase 2",
  },
  {
    rawName: "03-rewards-tracker.png",
    compositorName: "rewards-top.png",
    scenarioId: "wealth_builder",
    phaseLabel: "Phase 4",
  },
  {
    rawName: "04-vault-rebuilt.png",
    compositorName: "vault-middle.png",
    scenarioId: "wealth_builder",
    phaseLabel: "Phase 4",
  },
  {
    rawName: "05-weekly-audit.png",
    compositorName: "audit-result-top.png",
    scenarioId: "wealth_builder",
    phaseLabel: "Phase 4",
  },
  {
    rawName: "06-best-card.png",
    compositorName: "best-card-result-top.png",
    scenarioId: "steady_builder",
    phaseLabel: "Phase 3",
  },
  {
    rawName: "07-bills-renewals.png",
    compositorName: "bills-top.png",
    scenarioId: "wealth_builder",
    phaseLabel: "Phase 4",
  },
  {
    rawName: "08-ask-ai.png",
    compositorName: "chat-history-top.png",
    scenarioId: "debt_reset",
    phaseLabel: "Phase 2",
  },
  {
    rawName: "09-financial-profile.png",
    compositorName: "financial-profile-top.png",
    scenarioId: "everyday_momentum",
    phaseLabel: "Phase 1",
  },
  {
    rawName: "10-private-backups.png",
    compositorName: "backup-top.png",
    scenarioId: "wealth_builder",
    phaseLabel: "Phase 4",
  },
];

const WEBSITE_FRAMES = [
  {
    compositorName: "dashboard-site-top.png",
    scenarioId: "wealth_builder",
    phaseLabel: "Phase 4",
  },
  {
    compositorName: "audit-home-top.png",
    scenarioId: "wealth_builder",
    phaseLabel: "Phase 4",
  },
  {
    compositorName: "ledger-top.png",
    scenarioId: "wealth_builder",
    phaseLabel: "Phase 4",
  },
];

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function cleanFrames(dir, fileNames) {
  ensureDir(dir);
  for (const fileName of fileNames) {
    const target = path.join(dir, fileName);
    if (fs.existsSync(target)) fs.unlinkSync(target);
  }
}

function getFrameName(frame, device) {
  return device.useCompositorNames ? frame.compositorName : frame.rawName;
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

async function selectDemoPhase(page, frame) {
  const picker = page.getByRole("combobox", { name: /Select demo phase/i });
  await picker.waitFor({ state: "visible", timeout: 12000 });
  if ((await picker.inputValue()) !== frame.scenarioId) {
    await picker.selectOption(frame.scenarioId);
  }
  await page.waitForFunction(
    (scenarioId) => document.querySelector("[data-demo-phase-select]")?.value === scenarioId,
    frame.scenarioId,
  );
  await page.getByText(new RegExp(`${frame.phaseLabel}:`, "i")).first().waitFor({ state: "visible", timeout: 15000 });
  await page.waitForTimeout(1000);
  console.log(`Loaded ${frame.phaseLabel} (${frame.scenarioId})`);
}

async function openSettingsSection(page, menuLabel, headingLabel) {
  const settingsButton = page.getByRole("button", { name: "Open Settings" });
  await settingsButton.waitFor({ state: "visible", timeout: 12000 });
  await settingsButton.click();
  const sectionButton = page.getByRole("button", { name: menuLabel }).last();
  await sectionButton.waitFor({ state: "visible", timeout: 12000 });
  await sectionButton.click();
  await page.getByRole("heading", { name: headingLabel, exact: true }).last().waitFor({ state: "visible", timeout: 12000 });
  await waitForSettledUi(page);
}

async function closeSettings(page) {
  const backButton = page.getByRole("button", { name: "Back to Settings" });
  if (await backButton.isVisible().catch(() => false)) await backButton.click();
  const closeButton = page.getByRole("button", { name: "Close Settings" });
  if (await closeButton.isVisible().catch(() => false)) await closeButton.click();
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
  await scrollActiveSurface(page, typeof options.scroll === "number" ? options.scroll : 0);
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

async function captureWebsiteFrames(page, deviceDir) {
  const [dashboardFrame, auditFrame, ledgerFrame] = WEBSITE_FRAMES;

  await closeSettings(page);
  await selectDemoPhase(page, dashboardFrame);
  await clickMainTab(page, "Home");
  await page.locator('[data-dashboard-forecast-indicator="true"]').waitFor({ state: "visible", timeout: 15000 }).catch(() => {});
  await page.getByText(/Capital Position|Money Snapshot/i).first().waitFor({ state: "visible", timeout: 15000 });
  await capture(page, deviceDir, dashboardFrame.compositorName);

  await selectDemoPhase(page, auditFrame);
  await clickMainTab(page, "Audit");
  await page.getByText(/Briefing Archive|Run New Audit/i).first().waitFor({ state: "visible", timeout: 15000 });
  await capture(page, deviceDir, auditFrame.compositorName);

  await selectDemoPhase(page, ledgerFrame);
  await clickMainTab(page, "Portfolio");
  await clickSubTab(page, "Ledger");
  await page.getByPlaceholder("Search merchant, category, account").waitFor({ state: "visible", timeout: 15000 });
  await capture(page, deviceDir, ledgerFrame.compositorName);
}

async function captureDevice(browser, device) {
  const deviceDir = device.outputDir;
  cleanFrames(deviceDir, [
    ...FRAMES.map((frame) => getFrameName(frame, device)),
    ...(device.useCompositorNames ? WEBSITE_FRAMES.map((frame) => frame.compositorName) : []),
    ...LEGACY_FRAME_NAMES,
  ]);
  const context = await browser.newContext({
    viewport: { width: device.width, height: device.height },
    deviceScaleFactor: device.deviceScaleFactor,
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

    await selectDemoPhase(page, FRAMES[0]);
    await clickMainTab(page, "Home");
    await page.locator('[data-dashboard-forecast-indicator="true"]').waitFor({ state: "visible", timeout: 15000 }).catch(() => {});
    await page.getByText(/Capital Position|Money Snapshot/i).first().waitFor({ state: "visible", timeout: 15000 });
    await capture(page, deviceDir, getFrameName(FRAMES[0], device));

    await selectDemoPhase(page, FRAMES[1]);
    await clickMainTab(page, "Cashflow");
    await clickSubTab(page, "Budget");
    await page.getByText(/Forecast|take-home|Budget/i).first().waitFor({ state: "visible", timeout: 15000 });
    await capture(page, deviceDir, getFrameName(FRAMES[1], device));

    await selectDemoPhase(page, FRAMES[2]);
    await clickMainTab(page, "Portfolio");
    await clickSubTab(page, "Rewards");
    await page.getByRole("heading", { name: "Bonuses & Offers", exact: true }).waitFor({ state: "visible", timeout: 15000 });
    await page.getByText(/112,000|Active bonuses|Track Points/i).first().waitFor({ state: "visible", timeout: 15000 });
    await capture(page, deviceDir, getFrameName(FRAMES[2], device));

    await selectDemoPhase(page, FRAMES[3]);
    await clickMainTab(page, "Portfolio");
    await clickSubTab(page, "Vault");
    await page.getByText(/Vault|Net Worth|Account/i).first().waitFor({ state: "visible", timeout: 15000 });
    await capture(page, deviceDir, getFrameName(FRAMES[3], device), { scroll: 0.45 });

    await selectDemoPhase(page, FRAMES[4]);
    await clickMainTab(page, "Audit");
    const openedLatestAudit = await safeClick(
      page.getByText(/^\d{2}-\d{2}-\d{4}$/).first(),
      "latest weekly briefing",
    );
    if (!openedLatestAudit) throw new Error("Could not open the latest weekly briefing.");
    await page.getByRole("heading", { name: "Audit Summary", exact: true }).waitFor({ state: "visible", timeout: 15000 });
    await capture(page, deviceDir, getFrameName(FRAMES[4], device));
    const returnedFromBriefing = await safeClick(
      page.getByRole("button", { name: "Back", exact: true }),
      "return from weekly briefing",
    );
    if (!returnedFromBriefing) throw new Error("Could not return from the weekly briefing.");
    await page.getByRole("tab", { name: "Audit", exact: true }).waitFor({ state: "visible", timeout: 15000 });

    await selectDemoPhase(page, FRAMES[5]);
    await clickMainTab(page, "Portfolio");
    await clickSubTab(page, "Best Card");
    await page.getByPlaceholder("Amazon, Uber, Starbucks").fill("Amazon").catch(() => {});
    await page.keyboard.press("Enter").catch(() => {});
    await page.getByText(/Best match|Choose the right card|Best Card/i).first().waitFor({ state: "visible", timeout: 15000 });
    await capture(page, deviceDir, getFrameName(FRAMES[5], device));

    await selectDemoPhase(page, FRAMES[6]);
    await clickMainTab(page, "Cashflow");
    await clickSubTab(page, "Bills");
    await page.getByText(/Recurring commitments|Monthly Burn Rate|Recurring Spend|Bills/i).first().waitFor({ state: "visible", timeout: 15000 });
    await capture(page, deviceDir, getFrameName(FRAMES[6], device));

    await selectDemoPhase(page, FRAMES[7]);
    await clickMainTab(page, "Ask AI");
    await page.getByText(/Ask Anything|Ask sharper|Catalyst AI/i).first().waitFor({ state: "visible", timeout: 15000 });
    await capture(page, deviceDir, getFrameName(FRAMES[7], device));

    await selectDemoPhase(page, FRAMES[8]);
    await openSettingsSection(page, /Financial Profile/i, "Financial Profile");
    await capture(page, deviceDir, getFrameName(FRAMES[8], device));

    await closeSettings(page);
    await selectDemoPhase(page, FRAMES[9]);
    await openSettingsSection(page, /Backup & Sync/i, "Backup & Data");
    await capture(page, deviceDir, getFrameName(FRAMES[9], device));

    if (device.useCompositorNames) {
      await captureWebsiteFrames(page, deviceDir);
    }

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
      const outputWidth = device.width * device.deviceScaleFactor;
      const outputHeight = device.height * device.deviceScaleFactor;
      console.log(`Generating App Store screenshots for ${device.name} (${outputWidth}x${outputHeight})`);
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
