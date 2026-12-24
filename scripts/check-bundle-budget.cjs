#!/usr/bin/env node

const fs = require("fs");
const path = require("path");

const distAssetsDir = path.join(process.cwd(), "dist", "assets");

const budgets = {
  mainEntry: 228000,
  appChunk: 160000,
  portfolioShell: 6900, // +ledger future-matching engine reached the feed's link actions, confirmed at 6531 B (2026-07-23)
  cardPortfolio: 94392, // explicit Option B authority preload edge measured at 94328 B (2026-09-13)
  cardWizard: 100800, // +issuer-boost attribution atop redesigned result, confirmed at 100404 B merged (2026-07-10)
  inputForm: 134773, // explicit Option B authority preload edge measured at 134709 B (2026-09-13)
  settingsTab: 68300, // +utilization helper import edge + postcss 8.5.23 security patch shifted shared chunks, confirmed at 68045 B (2026-07-24)
  setupWizard: 44979, // v19.1 output shrank 21 B versus origin/main; preserve the prior headroom (2026-07-28)
  welcomePrimitives: 5200, // eager welcome controls, confirmed at 4646 B (2026-07-17)
  wizardPrimitives: 23500, // form-heavy controls deferred past Welcome, confirmed at 22856 B (2026-07-17)
  onboardingFirstRender: 46725, // explicit Option B authority preload edge measured at 46661 B (2026-09-13)
  marketData: 45232, // explicit Option B authority preload edge measured at 45168 B (2026-09-13)
  spreadsheet: 7000,
  workbookWorker: 75000,
  auditExports: 15000,
  auditHtmlFallback: 7200, // +polished audit fallback export template (2026-06-01)
  shellBootJs: 523022, // service notices and per-row section authorization at boot, measured at 522958 B (2026-12-24)
  negotiation: 44593, // v19.1 output shrank 407 B versus origin/main; preserve the prior headroom (2026-07-28)
  decisionRules: 30000,
  recordCurrentness: 16000, // shared fail-closed release/currentness validator, independently capped (2026-07-28)
  merchantIdentity: 4800, // Data extracted to OTA snapshot; engine confirmed at 4563 B (2026-07-13)
  merchantIdentityData: 21500, // Bundled offline fallback confirmed at 20714 B (2026-07-13)
  rewardsCatalog: 127317, // restricted-reward valuation/variant/reasoning rules measured at 127253 B (2026-09-24)
  rewardsEvidenceRuntime: 11985, // S2e receipt runtime (8850 B) + per-row and point-value evidence for the daily catalog, measured at 11921 B (2026-12-24)
  rewardsEvidenceReceipt: 17725, // v19.1 extraction preserves the prior 2232 B headroom (2026-07-28)
  rewardsCatalogWithEvidence: 153738, // aggregate after the daily catalog's per-row and point-value evidence, measured at 153674 B (2026-12-24)
  rewardsRecordContract: 20363, // M2 compiler-attested intake binding + S2e per-identity native provenance type, measured at 20299 B (2026-09-25)
  rewardsRecordRuntime: 8865, // isolated admission, capability and module-owned baseline loader, measured at 8801 B (2026-09-13)
  rewardOffers: 18000,
  merchantDatabase: 41812, // v19.1 output shrank 188 B versus origin/main; preserve the prior headroom (2026-07-28)
  tickerCatalog: 25000,
  fireCalc: 10000,
  bankCatalog: 13000, // +issuer/domain registry coverage expansion (2026-05-29)
  vendorMotion: 140000,
  vendorIcons: 57000, // +UiGlyph Lucide migration coverage (2026-05-29)
};

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(2)} kB`;
}

function getAssets() {
  if (!fs.existsSync(distAssetsDir)) {
    throw new Error("dist/assets not found. Run `npm run build` first.");
  }

  return fs.readdirSync(distAssetsDir).map(name => ({
    name,
    bytes: fs.statSync(path.join(distAssetsDir, name)).size,
  }));
}

function findByPrefix(assets, prefix, excludedPrefixes = []) {
  const matches = assets
    .filter(
      asset =>
        asset.name.startsWith(prefix) &&
        asset.name.endsWith(".js") &&
        excludedPrefixes.every(excluded => !asset.name.startsWith(excluded))
    )
    .sort((a, b) => b.bytes - a.bytes);
  const match = matches[0];
  if (!match) {
    throw new Error(`Missing expected chunk with prefix: ${prefix}`);
  }
  return match;
}

function main() {
  const shouldCheck = process.argv.includes("--check");
  const assets = getAssets();

  const selected = {
    mainEntry: findByPrefix(assets, "index-"),
    appChunk: findByPrefix(assets, "App-"),
    vendorReact: findByPrefix(assets, "vendor-react-"),
    vendorCapacitor: findByPrefix(assets, "vendor-capacitor-"),
    portfolioShell: findByPrefix(assets, "PortfolioTab-"),
    cardPortfolio: findByPrefix(assets, "CardPortfolioTab-"),
    cardWizard: findByPrefix(assets, "CardWizardTab-"),
    inputForm: findByPrefix(assets, "InputForm-"),
    settingsTab: findByPrefix(assets, "SettingsTab-"),
    setupWizard: findByPrefix(assets, "SetupWizard-"),
    welcomePrimitives: findByPrefix(assets, "welcome-primitives-"),
    wizardPrimitives: findByPrefix(assets, "wizard-primitives-"),
    marketData: findByPrefix(assets, "market-data-"),
    spreadsheet: findByPrefix(assets, "spreadsheet-"),
    workbookWorker: findByPrefix(assets, "excelWorkbook.worker-"),
    auditExports: findByPrefix(assets, "audit-exports-"),
    auditHtmlFallback: findByPrefix(assets, "auditHtmlDocument-"),
    negotiation: findByPrefix(assets, "negotiation-"),
    decisionRules: findByPrefix(assets, "decision-rules-"),
    recordCurrentness: findByPrefix(assets, "record-currentness-"),
    merchantIdentity: findByPrefix(assets, "merchant-identity-", ["mi-data-"]),
    merchantIdentityData: findByPrefix(assets, "mi-data-"),
    rewardsCatalog: findByPrefix(assets, "rewards-catalog-"),
    rewardsEvidenceRuntime: findByPrefix(assets, "rewards-evidence-runtime-"),
    rewardsEvidenceReceipt: findByPrefix(assets, "rewards-evidence-receipt-"),
    rewardsRecordContract: findByPrefix(assets, "rewards-record-contract-"),
    rewardsRecordRuntime: findByPrefix(assets, "rewards-record-runtime-"),
    rewardOffers: findByPrefix(assets, "reward-offers-"),
    merchantDatabase: findByPrefix(assets, "merchant-database-"),
    tickerCatalog: findByPrefix(assets, "ticker-catalog-"),
    fireCalc: findByPrefix(assets, "fire-calc-"),
    bankCatalog: findByPrefix(assets, "bank-catalog-"),
    vendorMotion: findByPrefix(assets, "vendor-motion-"),
    vendorIcons: findByPrefix(assets, "vendor-icons-"),
  };

  const shellBootJs = selected.mainEntry.bytes + selected.appChunk.bytes + selected.vendorReact.bytes + selected.vendorCapacitor.bytes;
  const onboardingFirstRender = selected.setupWizard.bytes + selected.welcomePrimitives.bytes;
  const rewardsCatalogWithEvidence = selected.rewardsCatalog.bytes + selected.rewardsEvidenceRuntime.bytes + selected.rewardsEvidenceReceipt.bytes;

  const rows = [
    { metric: "mainEntry", file: selected.mainEntry.name, size: formatKb(selected.mainEntry.bytes), budget: formatKb(budgets.mainEntry) },
    { metric: "appChunk", file: selected.appChunk.name, size: formatKb(selected.appChunk.bytes), budget: formatKb(budgets.appChunk) },
    { metric: "portfolioShell", file: selected.portfolioShell.name, size: formatKb(selected.portfolioShell.bytes), budget: formatKb(budgets.portfolioShell) },
    { metric: "cardPortfolio", file: selected.cardPortfolio.name, size: formatKb(selected.cardPortfolio.bytes), budget: formatKb(budgets.cardPortfolio) },
    { metric: "cardWizard", file: selected.cardWizard.name, size: formatKb(selected.cardWizard.bytes), budget: formatKb(budgets.cardWizard) },
    { metric: "inputForm", file: selected.inputForm.name, size: formatKb(selected.inputForm.bytes), budget: formatKb(budgets.inputForm) },
    { metric: "settingsTab", file: selected.settingsTab.name, size: formatKb(selected.settingsTab.bytes), budget: formatKb(budgets.settingsTab) },
    { metric: "setupWizard", file: selected.setupWizard.name, size: formatKb(selected.setupWizard.bytes), budget: formatKb(budgets.setupWizard) },
    { metric: "welcomePrimitives", file: selected.welcomePrimitives.name, size: formatKb(selected.welcomePrimitives.bytes), budget: formatKb(budgets.welcomePrimitives) },
    { metric: "wizardPrimitives", file: selected.wizardPrimitives.name, size: formatKb(selected.wizardPrimitives.bytes), budget: formatKb(budgets.wizardPrimitives) },
    { metric: "onboardingFirstRender", file: "SetupWizard + welcomePrimitives", size: formatKb(onboardingFirstRender), budget: formatKb(budgets.onboardingFirstRender) },
    { metric: "marketData", file: selected.marketData.name, size: formatKb(selected.marketData.bytes), budget: formatKb(budgets.marketData) },
    { metric: "spreadsheet", file: selected.spreadsheet.name, size: formatKb(selected.spreadsheet.bytes), budget: formatKb(budgets.spreadsheet) },
    { metric: "workbookWorker", file: selected.workbookWorker.name, size: formatKb(selected.workbookWorker.bytes), budget: formatKb(budgets.workbookWorker) },
    { metric: "auditExports", file: selected.auditExports.name, size: formatKb(selected.auditExports.bytes), budget: formatKb(budgets.auditExports) },
    { metric: "auditHtmlFallback", file: selected.auditHtmlFallback.name, size: formatKb(selected.auditHtmlFallback.bytes), budget: formatKb(budgets.auditHtmlFallback) },
    { metric: "negotiation", file: selected.negotiation.name, size: formatKb(selected.negotiation.bytes), budget: formatKb(budgets.negotiation) },
    { metric: "decisionRules", file: selected.decisionRules.name, size: formatKb(selected.decisionRules.bytes), budget: formatKb(budgets.decisionRules) },
    { metric: "recordCurrentness", file: selected.recordCurrentness.name, size: formatKb(selected.recordCurrentness.bytes), budget: formatKb(budgets.recordCurrentness) },
    { metric: "merchantIdentity", file: selected.merchantIdentity.name, size: formatKb(selected.merchantIdentity.bytes), budget: formatKb(budgets.merchantIdentity) },
    { metric: "merchantIdentityData", file: selected.merchantIdentityData.name, size: formatKb(selected.merchantIdentityData.bytes), budget: formatKb(budgets.merchantIdentityData) },
    { metric: "rewardsCatalog", file: selected.rewardsCatalog.name, size: formatKb(selected.rewardsCatalog.bytes), budget: formatKb(budgets.rewardsCatalog) },
    { metric: "rewardsEvidenceRuntime", file: selected.rewardsEvidenceRuntime.name, size: formatKb(selected.rewardsEvidenceRuntime.bytes), budget: formatKb(budgets.rewardsEvidenceRuntime) },
    { metric: "rewardsEvidenceReceipt", file: selected.rewardsEvidenceReceipt.name, size: formatKb(selected.rewardsEvidenceReceipt.bytes), budget: formatKb(budgets.rewardsEvidenceReceipt) },
    { metric: "rewardsCatalogWithEvidence", file: "rewardsCatalog + rewardsEvidenceRuntime + rewardsEvidenceReceipt", size: formatKb(rewardsCatalogWithEvidence), budget: formatKb(budgets.rewardsCatalogWithEvidence) },
    { metric: "rewardsRecordContract", file: selected.rewardsRecordContract.name, size: formatKb(selected.rewardsRecordContract.bytes), budget: formatKb(budgets.rewardsRecordContract) },
    { metric: "rewardsRecordRuntime", file: selected.rewardsRecordRuntime.name, size: formatKb(selected.rewardsRecordRuntime.bytes), budget: formatKb(budgets.rewardsRecordRuntime) },
    { metric: "rewardOffers", file: selected.rewardOffers.name, size: formatKb(selected.rewardOffers.bytes), budget: formatKb(budgets.rewardOffers) },
    { metric: "merchantDatabase", file: selected.merchantDatabase.name, size: formatKb(selected.merchantDatabase.bytes), budget: formatKb(budgets.merchantDatabase) },
    { metric: "tickerCatalog", file: selected.tickerCatalog.name, size: formatKb(selected.tickerCatalog.bytes), budget: formatKb(budgets.tickerCatalog) },
    { metric: "fireCalc", file: selected.fireCalc.name, size: formatKb(selected.fireCalc.bytes), budget: formatKb(budgets.fireCalc) },
    { metric: "bankCatalog", file: selected.bankCatalog.name, size: formatKb(selected.bankCatalog.bytes), budget: formatKb(budgets.bankCatalog) },
    { metric: "vendorMotion", file: selected.vendorMotion.name, size: formatKb(selected.vendorMotion.bytes), budget: formatKb(budgets.vendorMotion) },
    { metric: "vendorIcons", file: selected.vendorIcons.name, size: formatKb(selected.vendorIcons.bytes), budget: formatKb(budgets.vendorIcons) },
    { metric: "shellBootJs", file: "mainEntry + appChunk + vendorReact + vendorCapacitor", size: formatKb(shellBootJs), budget: formatKb(budgets.shellBootJs) },
  ];

  console.table(rows);

  if (!shouldCheck) return;

  const failures = [];
  const metricSizes = {
    mainEntry: selected.mainEntry.bytes,
    appChunk: selected.appChunk.bytes,
    portfolioShell: selected.portfolioShell.bytes,
    cardPortfolio: selected.cardPortfolio.bytes,
    cardWizard: selected.cardWizard.bytes,
    inputForm: selected.inputForm.bytes,
    settingsTab: selected.settingsTab.bytes,
    setupWizard: selected.setupWizard.bytes,
    welcomePrimitives: selected.welcomePrimitives.bytes,
    wizardPrimitives: selected.wizardPrimitives.bytes,
    onboardingFirstRender,
    marketData: selected.marketData.bytes,
    spreadsheet: selected.spreadsheet.bytes,
    workbookWorker: selected.workbookWorker.bytes,
    auditExports: selected.auditExports.bytes,
    auditHtmlFallback: selected.auditHtmlFallback.bytes,
    negotiation: selected.negotiation.bytes,
    decisionRules: selected.decisionRules.bytes,
    recordCurrentness: selected.recordCurrentness.bytes,
    merchantIdentity: selected.merchantIdentity.bytes,
    merchantIdentityData: selected.merchantIdentityData.bytes,
    rewardsCatalog: selected.rewardsCatalog.bytes,
    rewardsEvidenceRuntime: selected.rewardsEvidenceRuntime.bytes,
    rewardsEvidenceReceipt: selected.rewardsEvidenceReceipt.bytes,
    rewardsCatalogWithEvidence,
    rewardsRecordContract: selected.rewardsRecordContract.bytes,
    rewardsRecordRuntime: selected.rewardsRecordRuntime.bytes,
    rewardOffers: selected.rewardOffers.bytes,
    merchantDatabase: selected.merchantDatabase.bytes,
    tickerCatalog: selected.tickerCatalog.bytes,
    fireCalc: selected.fireCalc.bytes,
    bankCatalog: selected.bankCatalog.bytes,
    vendorMotion: selected.vendorMotion.bytes,
    vendorIcons: selected.vendorIcons.bytes,
    shellBootJs,
  };

  for (const [metric, size] of Object.entries(metricSizes)) {
    if (size > budgets[metric]) {
      failures.push(`${metric} ${formatKb(size)} exceeded budget ${formatKb(budgets[metric])}`);
    }
  }

  if (failures.length > 0) {
    console.error("\nBundle budget regression detected:");
    for (const failure of failures) {
      console.error(`- ${failure}`);
    }
    process.exit(1);
  }

  console.log("\nBundle budgets passed.");
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
