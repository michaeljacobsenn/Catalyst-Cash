import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

async function readText(path: string) {
  return readFile(path, "utf8");
}

function sliceBetween(source: string, startNeedle: string, endNeedle: string) {
  const start = source.indexOf(startNeedle);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = source.indexOf(endNeedle, start + startNeedle.length);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

describe("Dashboard visual treatment", () => {
  it("places the complimentary trial banner before Home chrome in empty and populated states", async () => {
    const dashboardSource = await readText("src/modules/tabs/DashboardTab.tsx");
    const trialIndices = Array.from(dashboardSource.matchAll(/<DeferredTrialCallout/g), (match) => match.index ?? -1);
    const chromeIndices = Array.from(dashboardSource.matchAll(/<DashboardTopChrome/g), (match) => match.index ?? -1);

    expect(trialIndices).toHaveLength(2);
    expect(chromeIndices).toHaveLength(2);
    expect(trialIndices[0]).toBeLessThan(chromeIndices[0]);
    expect(trialIndices[1]).toBeLessThan(chromeIndices[1]);
  });

  it("capital sign leads capital color while safety color leads next-action reads", async () => {
    const dashboardSource = await readText("src/modules/tabs/DashboardTab.tsx");
    const capitalSource = sliceBetween(dashboardSource, 'aria-labelledby="money-snapshot-capital-position"', "</section>");
    const nextActionSource = sliceBetween(dashboardSource, 'aria-label="Money Snapshot next action"', "</section>");

    expect(dashboardSource).toContain("function getCapitalPositionColor");
    expect(dashboardSource).toContain("return getBalanceColor(value, T.text.primary)");
    expect(capitalSource).toContain("color: privacyMode ? T.text.dim : capitalPositionColor");
    expect(capitalSource).not.toContain("color: privacyMode ? T.text.dim : T.text.primary");
    expect(nextActionSource).toContain("color: safetyColor");
    expect(nextActionSource).not.toContain("color: T.accent.primary");
  });

  it("surfaces the spending forecast as one compact Money Snapshot indicator", async () => {
    const dashboardSource = await readText("src/modules/tabs/DashboardTab.tsx");
    const capitalSource = sliceBetween(dashboardSource, 'aria-labelledby="money-snapshot-capital-position"', "</section>");

    expect(dashboardSource).toContain("useSpendingForecast({");
    expect(dashboardSource).toContain("renewals: activeRenewals");
    expect(dashboardSource).toContain("payFrequency");
    expect(dashboardSource).toContain("const ForecastTrendIcon = forecastVarianceIsOver ? TrendingUp : TrendingDown");
    expect(dashboardSource).toContain("No history");
    expect(dashboardSource).toContain("Waiting on ledger or tracked bills");
    expect(capitalSource).toContain('data-dashboard-forecast-indicator="true"');
    expect(capitalSource).toContain("ForecastTrendIcon");
    expect(capitalSource).toContain("displayDashboardForecastValue");
  });

  it("uses calm primary-risk language when the safety model is stable", async () => {
    const dashboardSource = await readText("src/modules/tabs/DashboardTab.tsx");

    expect(dashboardSource).toContain("function getPrimaryRiskLabel");
    expect(dashboardSource).toContain("Pending charges are already counted");
    expect(dashboardSource).toContain("Pending charges are driving the pressure");
    expect(dashboardSource).toContain('const isStable = safetyLevel !== "urgent" && safetyLevel !== "caution"');
  });

  it("keeps the account summary semantic and action-led", async () => {
    const overviewSource = await readText("src/modules/dashboard/DashboardOverview.tsx");
    expect(overviewSource).toContain("getBalanceColor(checking, T.text.secondary)");
    expect(overviewSource).toContain("cardDebt > 0 ? T.status.red : T.status.green");
    expect(overviewSource).toContain('isDemo ? "Preview Demo Ledger" : proEnabled ? "Review Ledger" : "Preview Ledger"');
    expect(overviewSource).toContain('"5 cached transactions · Pro unlocks full review"');
    expect(overviewSource).toContain('isDemo ? "Sample" : proEnabled ? "Open" : "Preview"');
  });

  it("hides redundant visible section labels while preserving semantic section names", async () => {
    const dashboardSource = await readText("src/modules/tabs/DashboardTab.tsx");

    for (const id of ["alerts", "dailyBrief", "weeklyFocus", "overview", "yourPlan", "freedomScore", "achievements"]) {
      expect(dashboardSource).toContain(`  "${id}",`);
    }
    expect(dashboardSource).toContain("const showVisibleLabel = !HIDDEN_DASHBOARD_SECTION_LABELS.has(id)");
    expect(dashboardSource).toContain("<section data-dashboard-section={id} aria-label={label}");
  });

  it("medium data-viz color surfaces are encoded with status-led tokens", async () => {
    const dailySource = await readText("src/modules/dashboard/DailyBriefCard.tsx");
    const overviewSource = await readText("src/modules/dashboard/DashboardOverview.tsx");
    const freedomSource = await readText("src/modules/dashboard/FreedomScoreCard.tsx");
    const setupSource = await readText("src/modules/dashboard/SetupChecklistCard.tsx");
    const safetySource = await readText("src/modules/dashboard/SafetySnapshotCard.tsx");

    expect(dailySource).toContain('aria-label="Paycheck plan summary"');
    expect(dailySource).not.toContain("roomRatio");
    expect(overviewSource).toContain('data-account-summary="true"');
    expect(freedomSource).toContain("getFreedomScorePresentation(data.score)");
    expect(freedomSource).not.toContain("[T.status.blue, T.accent.primary]");
    expect(overviewSource).toContain("function savingsRatePresentation");
    expect(setupSource).toContain("color: T.accent.emerald");
    expect(setupSource).toContain("Improve Audit Accuracy");
    expect(safetySource).toContain("color={privacyMode ? T.text.dim : safetyColor}");
  });

  it("high-intensity dashboard surfaces remain excluded", async () => {
    const dailySource = await readText("src/modules/dashboard/DailyBriefCard.tsx");
    const insightsSource = await readText("src/modules/dashboard/InsightsBoardCard.tsx");
    const purchaseCheckSource = sliceBetween(dailySource, "Check a Purchase", "Daily AI Prompts");

    expect(purchaseCheckSource).toContain("decisionColor");
    expect(purchaseCheckSource).not.toContain("safetyColor");
    expect(insightsSource).toContain("color: safetyColor");
    expect(insightsSource).not.toContain("background: `${safetyColor}");
  });

  it("keeps the paycheck decision and weekly action compact by default", async () => {
    const dailySource = await readText("src/modules/dashboard/DailyBriefCard.tsx");
    const weeklySource = await readText("src/modules/tabs/WeeklyChallenges.tsx");

    expect(dailySource).toContain("const [purchaseCheckOpen, setPurchaseCheckOpen] = useState(false)");
    expect(dailySource).toContain("aria-expanded={purchaseCheckOpen}");
    expect(dailySource).toContain("{purchaseCheckOpen ? (");
    expect(weeklySource).toContain('"Mark Weekly Focus Complete"');
    expect(weeklySource).toContain('"Mark Weekly Focus Incomplete"');
    expect(weeklySource).toContain("width: 40");
    expect(weeklySource).not.toContain("minWidth: 140");
  });

  it("blank dashboard setup, hero, and backup sections use the flat divider treatment", async () => {
    const setupSource = await readText("src/modules/dashboard/SetupChecklistCard.tsx");
    const chromeSource = await readText("src/modules/dashboard/DashboardTopChrome.tsx");
    const emptySource = await readText("src/modules/dashboard/EmptyDashboard.tsx");
    const overviewSource = await readText("src/modules/dashboard/DashboardOverview.tsx");
    const emptyHeroSource = sliceBetween(emptySource, 'data-empty-dashboard-hero="flat"', "{showFinancesAtAGlance");
    const syncWarningSource = sliceBetween(overviewSource, "syncState.phase === \"syncing\" || syncState.phase === \"warning\"", "</section>");

    expect(setupSource).toContain("borderTop: `1px solid ${T.accent.emerald}32`");
    expect(setupSource).toContain('background: "transparent"');
    expect(setupSource).not.toContain("boxShadow: T.shadow.card");
    expect(chromeSource).toContain("borderTop: `1px solid ${T.status.amber}32`");
    expect(chromeSource).toContain('background: "transparent"');
    expect(chromeSource).not.toContain("boxShadow: T.shadow.card");
    expect(chromeSource).not.toContain("linear-gradient(180deg");
    expect(emptyHeroSource).toContain('background: "transparent"');
    expect(emptyHeroSource).toContain("borderTop: `1px solid ${T.accent.emerald}32`");
    expect(emptyHeroSource).not.toContain("<Card");
    expect(emptyHeroSource).not.toContain("boxShadow");
    expect(syncWarningSource).toContain("Bank sync needs attention");
  });

  it("keeps empty dashboard finance metrics compact on narrow screens", async () => {
    const emptySource = await readText("src/modules/dashboard/EmptyDashboard.tsx");
    const financeSource = sliceBetween(emptySource, "Your Finances at a Glance", "{netPosition != null");

    expect(emptySource).toContain("const isNarrowFinanceLayout = viewportWidth <= 520");
    expect(financeSource).toContain("gridTemplateColumns: cells.length > 1 ? `repeat(${cells.length}, minmax(0, 1fr))` : \"1fr\"");
    expect(financeSource).toContain("flexDirection: isNarrowFinanceLayout ? \"column\" : \"row\"");
    expect(financeSource).toContain('alignItems: "center"');
    expect(financeSource).toContain('textAlign: "center"');
    expect(financeSource).toContain("fontSize: isNarrowFinanceLayout ? 9.5 : 11");
    expect(financeSource).toContain('whiteSpace: "nowrap"');
    expect(financeSource).not.toContain("borderBottom: isSmallPhone && i !== cells.length - 1");
  });
});
