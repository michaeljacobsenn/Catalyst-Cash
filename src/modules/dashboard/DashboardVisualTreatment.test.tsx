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
  it("freedom score color leads capital while safety color leads next-action reads", async () => {
    const dashboardSource = await readText("src/modules/tabs/DashboardTab.tsx");
    const capitalSource = sliceBetween(dashboardSource, 'aria-labelledby="money-snapshot-capital-position"', "</section>");
    const nextActionSource = sliceBetween(dashboardSource, 'aria-label="Money Snapshot next action"', "</section>");

    expect(capitalSource).toContain("color: privacyMode ? T.text.dim : freedomScoreColor");
    expect(capitalSource).not.toContain("color: privacyMode ? T.text.dim : T.text.primary");
    expect(nextActionSource).toContain("color: safetyColor");
    expect(nextActionSource).not.toContain("color: T.accent.primary");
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

  it("approved Dashboard elevation exceptions remain structurally elevated", async () => {
    const setupSource = await readText("src/modules/dashboard/SetupChecklistCard.tsx");
    const chromeSource = await readText("src/modules/dashboard/DashboardTopChrome.tsx");
    const overviewSource = await readText("src/modules/dashboard/DashboardOverview.tsx");
    const syncWarningSource = sliceBetween(overviewSource, "syncState.phase === \"syncing\" || syncState.phase === \"warning\"", "{showFreeBanner");

    expect(setupSource).toContain("boxShadow: T.shadow.card");
    expect(chromeSource).toContain("boxShadow: T.shadow.card");
    expect(syncWarningSource).toContain("boxShadow: `inset 0 1px 0 rgba(255,255,255,0.03)`");
  });
});
