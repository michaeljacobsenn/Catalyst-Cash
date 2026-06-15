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
  it("capital sign leads capital color while safety color leads next-action reads", async () => {
    const dashboardSource = await readText("src/modules/tabs/DashboardTab.tsx");
    const capitalSource = sliceBetween(dashboardSource, 'aria-labelledby="money-snapshot-capital-position"', "</section>");
    const nextActionSource = sliceBetween(dashboardSource, 'aria-label="Money Snapshot next action"', "</section>");

    expect(dashboardSource).toContain("function getCapitalPositionColor");
    expect(dashboardSource).toContain("if (value < 0) return T.status.red");
    expect(dashboardSource).toContain("return T.status.blue");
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

  it("navy retreats to Dashboard command and link surfaces", async () => {
    const overviewSource = await readText("src/modules/dashboard/DashboardOverview.tsx");
    const runwayLabelSource = sliceBetween(overviewSource, '<span style={{ fontSize: 10, fontWeight: 850, color: safeColor', "</span>");
    const syncActionSource = sliceBetween(overviewSource, "<Zap size={10}", "</button>");
    const freeBannerSource = sliceBetween(overviewSource, "{showFreeBanner && (", "</button>");

    expect(runwayLabelSource).toContain("color: safeColor");
    expect(runwayLabelSource).not.toContain("color: T.accent.primary");
    expect(syncActionSource).toContain("T.accent.primary");
    expect(freeBannerSource).toContain("color: T.accent.primary");
  });

  it("medium data-viz color surfaces are encoded with status-led tokens", async () => {
    const dailySource = await readText("src/modules/dashboard/DailyBriefCard.tsx");
    const overviewSource = await readText("src/modules/dashboard/DashboardOverview.tsx");
    const freedomSource = await readText("src/modules/dashboard/FreedomScoreCard.tsx");
    const setupSource = await readText("src/modules/dashboard/SetupChecklistCard.tsx");
    const safetySource = await readText("src/modules/dashboard/SafetySnapshotCard.tsx");

    expect(dailySource).toContain("linear-gradient(90deg, ${safetyColor}, ${T.status.blue})");
    expect(overviewSource).toContain("linear-gradient(90deg, ${safeColor}, ${scoreColor})");
    expect(freedomSource).toContain("if (score >= 60) return [T.status.blue, T.status.green]");
    expect(freedomSource).not.toContain("[T.status.blue, T.accent.primary]");
    expect(overviewSource).toContain("function SavingsRateCard");
    expect(setupSource).toContain("background: T.status.green");
    expect(safetySource).toContain("color={privacyMode ? T.text.dim : safetyColor}");
  });

  it("high-intensity dashboard surfaces remain excluded", async () => {
    const dailySource = await readText("src/modules/dashboard/DailyBriefCard.tsx");
    const insightsSource = await readText("src/modules/dashboard/InsightsBoardCard.tsx");
    const purchaseCheckSource = sliceBetween(dailySource, "Check a purchase", "Daily AI prompts");

    expect(purchaseCheckSource).toContain("decisionColor");
    expect(purchaseCheckSource).not.toContain("safetyColor");
    expect(insightsSource).toContain("color: safetyColor");
    expect(insightsSource).not.toContain("background: `${safetyColor}");
  });

  it("blank dashboard setup, hero, and backup sections use the flat divider treatment", async () => {
    const setupSource = await readText("src/modules/dashboard/SetupChecklistCard.tsx");
    const chromeSource = await readText("src/modules/dashboard/DashboardTopChrome.tsx");
    const emptySource = await readText("src/modules/dashboard/EmptyDashboard.tsx");
    const overviewSource = await readText("src/modules/dashboard/DashboardOverview.tsx");
    const emptyHeroSource = sliceBetween(emptySource, 'data-empty-dashboard-hero="flat"', "{showFinancesAtAGlance");
    const syncWarningSource = sliceBetween(overviewSource, "syncState.phase === \"syncing\" || syncState.phase === \"warning\"", "{showFreeBanner");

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
    expect(syncWarningSource).toContain("boxShadow: `inset 0 1px 0 rgba(255,255,255,0.03)`");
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
