import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import type { BudgetLine } from "../contexts/BudgetContext.js";
import { T } from "../constants.js";
import { getActualSpendForLines } from "../budgetEngine.js";
import { getDemoAuditPayload } from "../demoAudit.js";
import { buildBudgetPresentationModel, getBudgetPerformanceStatus } from "./BudgetTab.js";

async function readBudgetSource() {
  return readFile("src/modules/tabs/BudgetTab.tsx", "utf8");
}

function getEmptyBranchSource(source: string) {
  const emptyStart = source.indexOf('data-budget-empty-state-branch="true"');
  const emptyProStart = source.indexOf('data-budget-empty-pro-banner="compact"');
  const populatedStart = source.indexOf('data-budget-populated-state-branch="true"');
  expect(emptyStart).toBeGreaterThanOrEqual(0);
  expect(populatedStart).toBeGreaterThan(emptyStart);
  const branchStart = emptyProStart >= 0 && emptyProStart < emptyStart ? emptyProStart : emptyStart;
  return source.slice(branchStart, populatedStart);
}

function getPopulatedBranchSource(source: string) {
  const populatedStart = source.indexOf('data-budget-populated-state-branch="true"');
  expect(populatedStart).toBeGreaterThanOrEqual(0);
  return source.slice(populatedStart);
}

function getBudgetPageHeaderSource(source: string) {
  const headerStart = source.indexOf("!embedded && (");
  const headerEnd = source.indexOf("{showPaywall", headerStart);
  expect(headerStart).toBeGreaterThanOrEqual(0);
  expect(headerEnd).toBeGreaterThan(headerStart);
  return source.slice(headerStart, headerEnd);
}

function getBudgetCommandCenterSource(source: string) {
  const populatedSource = getPopulatedBranchSource(source);
  const commandStart = populatedSource.indexOf('data-budget-command-center="true"');
  expect(commandStart).toBeGreaterThanOrEqual(0);
  const commandEndCandidates = [
    populatedSource.indexOf("data-budget-adjust-reveal={adjustPlanRevealed", commandStart),
    populatedSource.indexOf('data-budget-no-audit-advisory="true"', commandStart),
    populatedSource.indexOf('data-budget-populated-pro-banner="compact"', commandStart),
    populatedSource.indexOf('data-budget-drivers="open"', commandStart),
  ].filter((index) => index > commandStart);
  expect(commandEndCandidates.length).toBeGreaterThan(0);
  return populatedSource.slice(commandStart, Math.min(...commandEndCandidates));
}

const budgetLines: BudgetLine[] = [
  { id: "dining", name: "Dining", amount: 100, bucket: "wants", icon: "utensils" },
  { id: "groceries", name: "Groceries", amount: 300, bucket: "needs", icon: "cart" },
  { id: "rent", name: "Rent", amount: 900, bucket: "bills", icon: "home" },
  { id: "emergency", name: "Emergency Fund", amount: 200, bucket: "savings", icon: "piggy-bank" },
];

describe("Budget tab presentation model", () => {
  it("builds a command-center summary from existing budget lines and audit actuals", () => {
    const model = buildBudgetPresentationModel({
      lines: budgetLines,
      actualSpendByLine: {
        dining: 145,
        groceries: 260,
        rent: 700,
        emergency: 0,
      },
      hasAudit: true,
      totalAssigned: 1500,
      readyToAssign: 100,
      cycleIncome: 1600,
      now: new Date("2026-05-16T12:00:00"),
    });

    expect(model.totalSpent).toBe(1105);
    expect(model.remainingVsActual).toBe(395);
    expect(model.monthProgressPct).toBe(52);
    expect(model.fundedPct).toBe(94);
    expect(model.status).toBe("over");
    expect(model.statusTone).toBe(T.status.red);
    expect(model.statusTitle).toBe("Over budget");
    expect(model.statusDetail).toBe("1 category is above plan. Start with Dining.");
    expect(model.topDriver?.line.name).toBe("Dining");
  });

  it("keeps entries ranked for the Top movers command-center view", () => {
    const model = buildBudgetPresentationModel({
      lines: budgetLines,
      actualSpendByLine: {
        dining: 125,
        groceries: 25,
        rent: 880,
        emergency: 75,
      },
      hasAudit: true,
      totalAssigned: 1500,
      readyToAssign: 100,
      cycleIncome: 1600,
      now: new Date("2026-05-16T12:00:00"),
    });

    expect(model.entries.map((entry) => entry.line.id)).toEqual(["groceries", "emergency", "dining", "rent"]);
  });

  it("groups categories into over-budget, watchlist, and on-track performance lanes", () => {
    const model = buildBudgetPresentationModel({
      lines: budgetLines,
      actualSpendByLine: {
        dining: 145,
        groceries: 260,
        rent: 700,
        emergency: 25,
      },
      hasAudit: true,
      totalAssigned: 1500,
      readyToAssign: 100,
      cycleIncome: 1600,
      now: new Date("2026-05-16T12:00:00"),
    });

    expect(model.groups.over.map((entry) => entry.line.id)).toEqual(["dining"]);
    expect(model.groups.watch.map((entry) => entry.line.id)).toEqual(["groceries"]);
    expect(model.groups["on-track"].map((entry) => entry.line.id)).toEqual(["rent", "emergency"]);
    expect(getBudgetPerformanceStatus({ amount: 100, needsReview: true }, 20, true)).toBe("watch");
  });

  it("returns a calm empty-state model when no budget lines exist", () => {
    const model = buildBudgetPresentationModel({
      lines: [],
      actualSpendByLine: {},
      hasAudit: false,
      totalAssigned: 0,
      readyToAssign: 0,
      cycleIncome: 0,
      now: new Date("2026-05-16T12:00:00"),
    });

    expect(model.isEmpty).toBe(true);
    expect(model.status).toBe("needs-setup");
    expect(model.statusTitle).toBe("Budget needs setup");
    expect(model.statusDetail).toBe("Add a few planned lines or build from bills to start seeing budget guidance.");
    expect(model.groups.over).toHaveLength(0);
    expect(model.totalSpent).toBe(0);
  });

  it("handles demo-mode budget data without requiring a different data shape", () => {
    const demoModel = buildBudgetPresentationModel({
      lines: [
        { id: "demo-groceries", name: "Groceries", amount: 450, bucket: "needs", icon: "cart", isAuto: true },
        { id: "demo-dining", name: "Dining Out", amount: 180, bucket: "wants", icon: "utensils", isAuto: true },
      ],
      actualSpendByLine: {
        "demo-groceries": 390,
        "demo-dining": 225,
      },
      hasAudit: true,
      totalAssigned: 630,
      readyToAssign: 120,
      cycleIncome: 750,
      now: new Date("2026-05-16T12:00:00"),
    });

    expect(demoModel.status).toBe("over");
    expect(demoModel.groups.over[0]?.line.name).toBe("Dining Out");
  });

  it("uses demo audit categories as the audit-backed Budget actual source", () => {
    const payload = getDemoAuditPayload({}, [], "everyday_momentum");
    const auditCategories = payload.audit.parsed.categories as Record<string, { total?: number }> | null;
    const lines: BudgetLine[] = [
      { id: "groceries", name: "Groceries", amount: 450, bucket: "needs", icon: "cart" },
      { id: "dining", name: "Dining", amount: 180, bucket: "wants", icon: "utensils" },
    ];
    const actualSpendByLine = getActualSpendForLines(auditCategories || {}, lines, "monthly");

    expect(auditCategories).toBeTruthy();
    expect(auditCategories?.Groceries?.total).toBeCloseTo(668.2, 2);
    expect(actualSpendByLine.groceries).toBeCloseTo(668.2, 2);

    const model = buildBudgetPresentationModel({
      lines,
      actualSpendByLine,
      hasAudit: !!auditCategories,
      totalAssigned: 630,
      readyToAssign: 120,
      cycleIncome: 1600,
      now: new Date("2026-05-16T12:00:00"),
    });

    expect(model.totalSpent).toBeGreaterThan(0);
    expect(model.status).toBe("over");
  });

  it("keeps old audits without categories on the no-audit Budget path", () => {
    const auditCategories = null;
    const model = buildBudgetPresentationModel({
      lines: budgetLines,
      actualSpendByLine: auditCategories ? getActualSpendForLines(auditCategories, budgetLines, "monthly") : {},
      hasAudit: !!auditCategories,
      totalAssigned: 1500,
      readyToAssign: 100,
      cycleIncome: 1600,
      now: new Date("2026-05-16T12:00:00"),
    });

    expect(model.totalSpent).toBe(0);
    expect(model.groups.planned).toHaveLength(budgetLines.length);
    expect(model.status).toBe("planned");
  });
});

describe("Budget tab structure", () => {
  it("Budget page header remains an unframed page header", async () => {
    const headerSource = getBudgetPageHeaderSource(await readBudgetSource());

    expect(headerSource).toContain("Budget workspace");
    expect(headerSource).not.toContain("<Card");
    expect(headerSource).not.toContain('variant="glass"');
    expect(headerSource).not.toContain("boxShadow");
  });

  it("Budget page header has no card-style background", async () => {
    const headerSource = getBudgetPageHeaderSource(await readBudgetSource());

    expect(headerSource).not.toContain("T.bg.card");
    expect(headerSource).not.toContain("T.bg.surface");
    expect(headerSource).not.toContain("T.bg.glass");
    expect(headerSource).not.toContain("linear-gradient");
    expect(headerSource).not.toContain("radial-gradient");
  });

  it("Budget page header stays dividerless by default", async () => {
    const headerSource = getBudgetPageHeaderSource(await readBudgetSource());

    expect(headerSource).not.toContain("borderBottom");
    expect(headerSource).not.toContain("borderTop");
    expect(headerSource).not.toContain("T.border.subtle");
  });

  it("Budget page header preserves page-scale H1 typography", async () => {
    const headerSource = getBudgetPageHeaderSource(await readBudgetSource());

    expect(headerSource).toContain("fontSize: 28");
    expect(headerSource).toContain("fontWeight: 900");
    expect(headerSource).toContain('letterSpacing: "-0.04em"');
  });

  it("Budget page header keeps the open-section content contract", async () => {
    const headerSource = getBudgetPageHeaderSource(await readBudgetSource());

    expect(headerSource.indexOf("Paycheck Budget")).toBeLessThan(headerSource.indexOf("Budget workspace"));
    expect(headerSource.indexOf("Budget workspace")).toBeLessThan(headerSource.indexOf("Allocate each paycheck"));
    expect(headerSource).not.toContain("data-budget-command-center");
  });

  it("renders the populated summary and priority insight hooks with responsive tokenized styling", async () => {
    const source = await readBudgetSource();
    const commandSource = getBudgetCommandCenterSource(source);

    expect(source).toContain('data-budget-command-center="true"');
    expect(source).toContain('data-budget-summary="flat-metric-row"');
    expect(source).toContain('data-budget-priority-insight="inline-flat"');
    expect(source).toContain('data-budget-command-view-toggle="true"');
    expect(source).toContain('data-budget-top-movers="true"');
    expect(source).toContain("Monthly budget status");
    expect(source).toContain("commandCenter.statusTitle");
    expect(commandSource).toContain('background: "transparent"');
    expect(commandSource).toContain("sectionOpenStyle(commandCenter.statusTone");
    expect(commandSource).not.toContain("boxShadow");
    expect(commandSource).not.toContain("radial-gradient");
    expect(commandSource).not.toContain("linear-gradient(180deg");
  });

  it("empty state renders single start card heading Build Your First Budget", async () => {
    const emptySource = getEmptyBranchSource(await readBudgetSource());

    expect(emptySource).toContain('data-budget-empty-start-card="true"');
    expect(emptySource).toContain("Build Your First Budget");
    expect(emptySource).not.toContain("No budget lines yet");
  });

  it("empty state does not render command center", async () => {
    const emptySource = getEmptyBranchSource(await readBudgetSource());

    expect(emptySource).not.toContain('data-budget-command-center="true"');
    expect(emptySource).not.toContain("Monthly budget status");
  });

  it("empty state does not render four-metric grid", async () => {
    const emptySource = getEmptyBranchSource(await readBudgetSource());

    expect(emptySource).not.toContain('data-budget-summary="true"');
    expect(emptySource).not.toContain("Month Progress");
    expect(emptySource).not.toContain("Planned");
  });

  it("empty state does not render allocation mix", async () => {
    const emptySource = getEmptyBranchSource(await readBudgetSource());

    expect(emptySource).not.toContain("Allocation mix");
    expect(emptySource).not.toContain("allocationMix.map");
  });

  it("empty state does not render standalone Adjust the plan section", async () => {
    const emptySource = getEmptyBranchSource(await readBudgetSource());

    expect(emptySource).not.toContain('data-budget-builder="true"');
    expect(emptySource).not.toContain("Adjust the plan");
    expect(emptySource).not.toContain("Clear plan");
  });

  it("empty state ProBanner uses compact treatment and renders above start card", async () => {
    const emptySource = getEmptyBranchSource(await readBudgetSource());
    const startCardIndex = emptySource.indexOf('data-budget-empty-start-card="true"');
    const compactProIndex = emptySource.indexOf('data-budget-empty-pro-banner="compact"');

    expect(compactProIndex).toBeGreaterThanOrEqual(0);
    expect(startCardIndex).toBeGreaterThan(compactProIndex);
    expect(emptySource).toContain("<ProBanner compact");
  });

  it("empty state with hasSeedSources shows Build Starter Budget primary CTA", async () => {
    const emptySource = getEmptyBranchSource(await readBudgetSource());
    const primaryStart = emptySource.indexOf('data-budget-empty-primary="true"');
    const primarySource = emptySource.slice(primaryStart, emptySource.indexOf("</button>", primaryStart));

    expect(primarySource).toContain("hasSeedSources");
    expect(primarySource).toContain("Build Starter Budget");
    expect(primarySource).toContain("void handleSeed()");
  });

  it("empty state without hasSeedSources shows Add First Budget Line primary CTA", async () => {
    const emptySource = getEmptyBranchSource(await readBudgetSource());
    const primaryStart = emptySource.indexOf('data-budget-empty-primary="true"');
    const primarySource = emptySource.slice(primaryStart, emptySource.indexOf("</button>", primaryStart));

    expect(primarySource).toContain("Add First Budget Line");
    expect(primarySource).toContain("setManualRevealed(true)");
  });

  it("empty state Add manually reveals bucket chip row in same card", async () => {
    const emptySource = getEmptyBranchSource(await readBudgetSource());
    const manualStart = emptySource.indexOf('data-budget-empty-manual="true"');
    const revealStart = emptySource.indexOf('data-budget-empty-manual-reveal="true"');
    const firstCardClose = emptySource.indexOf("</Card>");

    expect(manualStart).toBeGreaterThanOrEqual(0);
    expect(revealStart).toBeGreaterThan(manualStart);
    expect(revealStart).toBeLessThan(firstCardClose);
    expect(emptySource).toContain("data-budget-empty-bucket-chip={bucket}");
    expect(emptySource).toContain("<AddLineForm");
  });

  it("keeps Budget less panel-heavy by making drivers, performance, and the top add panel open sections", async () => {
    const source = await readBudgetSource();
    const commandStart = source.indexOf('data-budget-command-center="true"');
    const driversStart = source.indexOf('data-budget-drivers="open"');
    const performanceStart = source.indexOf('data-budget-category-performance="true"');
    const promptStart = source.indexOf("{showTrackedBillPrompt");
    const builderStart = source.indexOf("{addLineRevealPanel}");
    const performanceSource = source.slice(performanceStart, promptStart);

    expect(commandStart).toBeGreaterThanOrEqual(0);
    expect(builderStart).toBeGreaterThan(commandStart);
    expect(builderStart).toBeLessThan(driversStart);
    expect(driversStart).toBeGreaterThanOrEqual(0);
    expect(performanceStart).toBeGreaterThan(driversStart);
    expect(source.slice(driversStart, performanceStart)).not.toContain("<Card");
    expect(performanceSource).toContain("data-budget-performance-group={group.id}");
    expect(performanceSource).not.toContain("variant=\"glass\"");
    expect(source.slice(builderStart, source.indexOf('data-budget-populated-pro-banner="compact"', builderStart))).not.toContain("<Card");
  });

  it("populated state renders compact toolbar with line count, Sync, and Add line", async () => {
    const populatedSource = getPopulatedBranchSource(await readBudgetSource());
    const toolbarStart = populatedSource.indexOf('data-budget-populated-toolbar="compact"');
    const commandStart = populatedSource.indexOf('data-budget-command-center="true"');
    const toolbarSource = populatedSource.slice(toolbarStart, commandStart);

    expect(toolbarStart).toBeGreaterThanOrEqual(0);
    expect(toolbarSource).toContain("{lines.length} Budget");
    expect(toolbarSource).toContain("{seedPending ? \"Syncing\" : \"Sync\"}");
    expect(toolbarSource).toContain("Add line");
    expect(toolbarSource).toContain("data-budget-add-line-trigger={adjustPlanRevealed ? \"open\" : \"closed\"}");
    expect(toolbarSource).toContain("onClick={handleAddLineToolbarToggle}");
    expect(toolbarSource).toContain("aria-expanded={adjustPlanRevealed}");
  });

  it("populated state command center uses HeroMetric for the lead value", async () => {
    const commandSource = getBudgetCommandCenterSource(await readBudgetSource());

    expect(commandSource).toContain('data-budget-hero-metric="remaining-cycle"');
    expect(commandSource).toContain("<HeroMetric");
    expect(commandSource).toContain("heroMetricLabel");
    expect(commandSource).toContain("heroMetricSupport");
    expect(commandSource.indexOf("Monthly budget status")).toBeLessThan(commandSource.indexOf('data-budget-hero-metric="remaining-cycle"'));
  });

  it("keeps the reset budget action inline with Sync and Add line", async () => {
    const populatedSource = getPopulatedBranchSource(await readBudgetSource());
    const toolbarStart = populatedSource.indexOf('data-budget-populated-toolbar="compact"');
    const commandStart = populatedSource.indexOf('data-budget-command-center="true"');
    const toolbarSource = populatedSource.slice(toolbarStart, commandStart);
    const syncIndex = toolbarSource.indexOf('{seedPending ? "Syncing" : "Sync"}');
    const addLineIndex = toolbarSource.indexOf("Add line");
    const resetIndex = toolbarSource.indexOf('aria-label="Reset budget plan"');

    expect(toolbarStart).toBeGreaterThanOrEqual(0);
    expect(commandStart).toBeGreaterThan(toolbarStart);
    expect(syncIndex).toBeGreaterThanOrEqual(0);
    expect(addLineIndex).toBeGreaterThan(syncIndex);
    expect(resetIndex).toBeGreaterThan(addLineIndex);
    expect(toolbarSource).toContain("Reset");
    expect(toolbarSource).toContain("onClick={handleClearBudget}");
    expect(toolbarSource).toContain("disabled={!lines.length || isDemoBudget}");
  });

  it("command center HeroMetric leads with Ready to Assign when hasAudit is false", async () => {
    const source = await readBudgetSource();
    const branchStart = source.indexOf("const heroMetricLabel = !hasAudit");
    const branchSource = source.slice(branchStart, source.indexOf("const takeHomeDescriptor", branchStart));

    expect(branchStart).toBeGreaterThanOrEqual(0);
    expect(branchSource).toContain('? "Ready to assign"');
    expect(branchSource).toContain('const heroMetricSupport = !hasAudit');
    expect(branchSource).toContain('? "available to assign"');
  });

  it("command center HeroMetric leads with Remaining when hasAudit is true and cycleVariance >= 0", async () => {
    const source = await readBudgetSource();
    const branchStart = source.indexOf("const heroMetricLabel = !hasAudit");
    const branchSource = source.slice(branchStart, source.indexOf("const takeHomeDescriptor", branchStart));

    expect(branchSource).toContain(': cycleVarianceIsOver');
    expect(branchSource).toContain(': "Remaining"');
    expect(branchSource).toContain(': "remaining this cycle"');
  });

  it("command center HeroMetric leads with Over budget when hasAudit is true and cycleVariance < 0", async () => {
    const source = await readBudgetSource();
    const branchStart = source.indexOf("const cycleVarianceIsOver = hasAudit && cycleVariance < 0");
    const branchSource = source.slice(branchStart, source.indexOf("const takeHomeDescriptor", branchStart));

    expect(branchStart).toBeGreaterThanOrEqual(0);
    expect(branchSource).toContain("cycleVariance < 0");
    expect(branchSource).toContain('? "Over budget"');
    expect(branchSource).toContain('? "over budget this cycle"');
  });

  it("populated state command center renders a compact two-by-two phone grid for Planned, Spent, Month Progress, and Forecast", async () => {
    const populatedSource = getPopulatedBranchSource(await readBudgetSource());
    const rowStart = populatedSource.indexOf('data-budget-summary="flat-metric-row"');
    const rowSource = populatedSource.slice(rowStart, populatedSource.indexOf('data-budget-allocation-row="flat"', rowStart));

    expect(rowStart).toBeGreaterThanOrEqual(0);
    expect(rowSource).toContain('data-budget-stat-layout={isNarrowPhone ? "two-by-two" : "horizontal"}');
    expect(rowSource).toContain('gridTemplateColumns: isNarrowPhone ? "repeat(2, minmax(0, 1fr))" : "repeat(4, minmax(0, 1fr))"');
    expect(rowSource.match(/<FlatBudgetMetricCell/g)).toHaveLength(4);
    expect(rowSource).not.toContain("<StatCard");
    expect(rowSource).toContain('label="Planned"');
    expect(rowSource).toContain('label="Spent"');
    expect(rowSource).toContain('label="Month Progress"');
    expect(rowSource).toContain('label="Forecast"');
  });

  it("populated state command center does not render a bespoke DEMO PLAN inset block", async () => {
    const commandSource = getBudgetCommandCenterSource(await readBudgetSource());

    expect(commandSource).not.toContain('data-budget-take-home-row="true"');
    expect(commandSource).not.toContain('data-budget-take-home-row');
    expect(commandSource).not.toContain('isDemoBudget ? "Demo plan" : `${cycleLabel} take-home`');
  });

  it("populated state command center renders a single take-home descriptor line, not a separate take-home block", async () => {
    const commandSource = getBudgetCommandCenterSource(await readBudgetSource());
    const descriptorIndex = commandSource.indexOf('data-budget-take-home-descriptor="true"');

    expect(descriptorIndex).toBeGreaterThan(commandSource.indexOf('data-budget-hero-metric="remaining-cycle"'));
    expect(commandSource).toContain("takeHomeDescriptor");
    expect(commandSource).not.toContain("Assigned {formatBudgetMoney(totalAssigned)} across");
    expect(commandSource).not.toContain("Not set");
  });

  it("populated state command center does not render the legacy four-metric inline grid", async () => {
    const commandSource = getBudgetCommandCenterSource(await readBudgetSource());

    expect(commandSource).not.toContain("summaryGridColumns");
    expect(commandSource).not.toContain("label: commandCenter.remainingVsActual < 0");
    expect(commandSource).not.toContain("metric.label");
  });

  it("populated state allocation mix uses the same responsive metric-cell system as the summary", async () => {
    const commandSource = getBudgetCommandCenterSource(await readBudgetSource());

    expect(commandSource).toContain('data-budget-allocation-row="flat"');
    expect(commandSource).toContain("allocationMix.map");
    expect(commandSource).toContain("gridTemplateColumns: isNarrowPhone ? \"repeat(2, minmax(0, 1fr))\" : \"repeat(4, minmax(0, 1fr))\"");
    expect(commandSource).toContain("<FlatBudgetAllocationCell");
  });

  it("populated state allocation mix chips have no nested panel background", async () => {
    const populatedSource = getPopulatedBranchSource(await readBudgetSource());
    const rowStart = populatedSource.indexOf('data-budget-allocation-row="flat"');
    const rowSource = populatedSource.slice(rowStart, populatedSource.indexOf('data-budget-priority-insight="inline-flat"', rowStart));

    expect(rowStart).toBeGreaterThanOrEqual(0);
    expect(rowSource).toContain("allocationMix.map");
    expect(rowSource).toContain("<FlatBudgetAllocationCell");
    expect(rowSource).not.toContain("border: `1px solid ${allocation.tone}");
    expect(rowSource).not.toContain("background: `${allocation.tone}");
    expect(rowSource).not.toContain("minHeight: 34");
    expect(rowSource).not.toContain('padding: "0 11px"');
  });

  it("populated state priority insight renders as an inline row, not a nested panel", async () => {
    const source = await readBudgetSource();
    const populatedSource = getPopulatedBranchSource(source);
    const commandSource = getBudgetCommandCenterSource(source);
    const commandStart = populatedSource.indexOf('data-budget-command-center="true"');
    const priorityIndex = populatedSource.indexOf('data-budget-priority-insight="inline-flat"');
    const prioritySource = commandSource.slice(commandSource.indexOf('data-budget-priority-insight="inline-flat"'));

    expect(priorityIndex).toBeGreaterThan(commandStart);
    expect(commandSource).toContain('data-budget-priority-insight="inline-flat"');
    expect(prioritySource).toContain("Next best budget move");
    expect(prioritySource).not.toContain("background: `${budgetStatusTone}");
    expect(prioritySource).not.toContain("borderTop: `1px solid ${budgetStatusTone}");
    expect(prioritySource).not.toContain("border: `1px solid ${budgetStatusTone}24`");
  });

  it("populated state renders Budget insights with a Drivers view when entries exist", async () => {
    const populatedSource = getPopulatedBranchSource(await readBudgetSource());

    expect(populatedSource).toContain('data-budget-insights-panel={budgetDetailView}');
    expect(populatedSource).toContain("Budget insights");
    expect(populatedSource).toContain("Drivers");
    expect(populatedSource).toContain("budgetDrivers.length");
    expect(populatedSource).toContain('data-budget-drivers="open"');
  });

  it("populated state renders Category performance with grouped rows", async () => {
    const populatedSource = getPopulatedBranchSource(await readBudgetSource());

    expect(populatedSource).toContain('data-budget-category-performance="true"');
    expect(populatedSource).toContain("performanceGroupConfigs.map");
    expect(populatedSource).toContain("data-budget-performance-group={group.id}");
    expect(populatedSource).toContain("<BudgetLineRow");
  });

  it("populated state add-line panel is controlled by the toolbar trigger", async () => {
    const source = await readBudgetSource();

    expect(source).toContain("data-budget-adjust-reveal={adjustPlanRevealed ? \"expanded\" : \"collapsed\"}");
    expect(source).toContain("aria-hidden={!adjustPlanRevealed}");
    expect(source).toContain('display: adjustPlanRevealed ? "grid" : "none"');
    expect(source).not.toContain("Add or edit lines");
    expect(source).not.toContain('data-budget-builder="true"');
  });

  it("populated state add-line reveal renders near the command center with bucket chips and AddLineForm", async () => {
    const source = await readBudgetSource();
    const populatedSource = getPopulatedBranchSource(source);
    const commandStart = populatedSource.indexOf('data-budget-command-center="true"');
    const revealMountStart = populatedSource.indexOf("{addLineRevealPanel}");
    const proBannerStart = populatedSource.indexOf('data-budget-populated-pro-banner="compact"', revealMountStart);
    const revealStart = source.indexOf("const addLineRevealPanel");
    const revealSource = source.slice(revealStart, source.indexOf('  return (\n    <div className="page-body"', revealStart));

    expect(revealMountStart).toBeGreaterThan(commandStart);
    expect(proBannerStart).toBeGreaterThan(revealMountStart);
    expect(revealSource).toContain('data-budget-adjust-reveal-panel="true"');
    expect(revealSource).toContain("data-budget-adjust-bucket-chip={bucket}");
    expect(revealSource).toContain("<AddLineForm");
  });

  it("populated state Tracked Bills prompt renders below Category performance", async () => {
    const populatedSource = getPopulatedBranchSource(await readBudgetSource());
    const categoryIndex = populatedSource.indexOf('data-budget-category-performance="true"');
    const promptIndex = populatedSource.indexOf('data-budget-tracked-bills-prompt="true"');

    expect(promptIndex).toBeGreaterThan(categoryIndex);
    expect(populatedSource.slice(promptIndex)).toContain("Add tracked bills");
  });

  it("populated state ProBanner uses compact treatment between monthly status and budget drivers", async () => {
    const populatedSource = getPopulatedBranchSource(await readBudgetSource());
    const statusIndex = populatedSource.indexOf("Monthly budget status");
    const noAuditIndex = populatedSource.indexOf('data-budget-no-audit-advisory="true"');
    const proIndex = populatedSource.indexOf('data-budget-populated-pro-banner="compact"');
    const driversIndex = populatedSource.indexOf('data-budget-drivers="open"');

    expect(proIndex).toBeGreaterThan(statusIndex);
    if (noAuditIndex >= 0) expect(proIndex).toBeGreaterThan(noAuditIndex);
    expect(driversIndex).toBeGreaterThan(proIndex);
    expect(populatedSource.slice(proIndex)).toContain("<ProBanner compact");
  });

  it("no-audit advisory renders directly under command center when !hasAudit && lines.length > 0", async () => {
    const populatedSource = getPopulatedBranchSource(await readBudgetSource());
    const commandStart = populatedSource.indexOf('data-budget-command-center="true"');
    const commandEnd = populatedSource.indexOf("</section>", commandStart);
    const advisoryIndex = populatedSource.indexOf('data-budget-no-audit-advisory="true"');
    const driversIndex = populatedSource.indexOf('data-budget-drivers="open"');

    expect(advisoryIndex).toBeGreaterThan(commandEnd);
    expect(advisoryIndex).toBeLessThan(driversIndex);
    expect(populatedSource.slice(commandEnd, advisoryIndex)).toContain("!hasAudit && lines.length > 0");
  });
});
