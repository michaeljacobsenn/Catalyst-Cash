export const DEMO_SCENARIO_ORDER = ["everyday_momentum", "debt_reset", "steady_builder", "wealth_builder"];

const DEMO_SCENARIO_SUMMARIES = {
  everyday_momentum: {
    id: "everyday_momentum",
    name: "John Smith - Month 1",
    description: "Starting point: high-interest debt, thin liquidity, starter investments, and one clear payoff priority.",
  },
  debt_reset: {
    id: "debt_reset",
    name: "John Smith - Month 3",
    description: "Debt reset: card balances are down and the emergency fund is starting to recover.",
  },
  steady_builder: {
    id: "steady_builder",
    name: "John Smith - Month 5",
    description: "Steady builder: liquidity is improving, investments are still minimal, and card debt is low enough to see the finish line.",
  },
  wealth_builder: {
    id: "wealth_builder",
    name: "John Smith - Month 6",
    description: "Wealth builder: revolving debt is cleared, liquidity is healthy, and the next step is Roth investing.",
  },
};

const DEMO_PHASE_TOUR = {
  everyday_momentum: {
    stageLabel: "Phase 1",
    shortLabel: "P1",
    focus: "Baseline setup",
    outcome: "Thin liquidity, high-APR debt, tracked bills, and the first weekly payoff decision.",
    highlights: [
      { surface: "Dashboard", label: "Safety snapshot", detail: "Shows the cash floor, current pressure, next action, and journey trend." },
      { surface: "Bills", label: "Recurring spend baseline", detail: "Monthly and annual bills, an inactive subscription, billing stacks, price history, and a detected Microsoft 365 renewal all have real data." },
      { surface: "Budget", label: "Starter plan", detail: "Paycheck budget lines compare tracked bills and actual spending." },
      { surface: "Rewards", label: "Missed reward signal", detail: "A grocery transaction demonstrates why best-card guidance matters." },
      { surface: "Portfolio", label: "Debt-first view", detail: "Cards, bank accounts, and transaction feed reconcile the payoff priority." },
      { surface: "Dashboard", label: "Momentum tools", detail: "Achievement badges and a weekly debt challenge begin the six-month streak." },
    ],
  },
  debt_reset: {
    stageLabel: "Phase 2",
    shortLabel: "P2",
    focus: "Debt reset",
    outcome: "Lower balances, a recovering buffer, first Roth seed, and active reward offers to review.",
    highlights: [
      { surface: "Dashboard", label: "Progress check", detail: "Shows lower card pressure while keeping the liquidity guardrail visible." },
      { surface: "Your Plan", label: "Goal progress", detail: "Tracks movement from John's setup baseline toward the debt and savings goals he picked." },
      { surface: "Bills", label: "Payment routing", detail: "Bills stay linked to cards and checking so cash-flow pressure is clear." },
      { surface: "Budget", label: "Actuals vs plan", detail: "Lower category spend makes the remaining payoff room easier to inspect." },
      { surface: "Rewards", label: "Offer activation", detail: "Welcome bonus progress and Costco/Chipotle offers are seeded." },
      { surface: "Ask AI", label: "Personalized coaching", detail: "Guidance reflects John's payoff goal and treading-water money-feeling tone." },
    ],
  },
  steady_builder: {
    stageLabel: "Phase 3",
    shortLabel: "P3",
    focus: "Optimization",
    outcome: "Better liquidity, low card debt, Disney+ added, stronger reward matching, and Roth readiness.",
    highlights: [
      { surface: "Dashboard", label: "Finish-line pressure", detail: "Shows the last high-APR balance while the cash buffer improves." },
      { surface: "Your Plan", label: "Baseline movement", detail: "Shows how far the plan has moved since John's Month 1 setup baseline." },
      { surface: "Bills", label: "New subscription review", detail: "Disney+ expands the renewal list and keeps stacking/editing paths visible." },
      { surface: "Budget", label: "Category performance", detail: "Drivers and categories show how the budget is trending against audit actuals." },
      { surface: "Rewards", label: "Best-card behavior", detail: "Welcome bonus progress, active offers, and merchant matching are visible." },
      { surface: "Portfolio", label: "Early investing", detail: "Roth holdings appear alongside bank accounts, cards, and transactions." },
      { surface: "Cash Flow", label: "30-day horizon", detail: "Paydays, bills, loan minimums, daily spending, and savings transfers build a projected balance calendar." },
    ],
  },
  wealth_builder: {
    stageLabel: "Phase 4",
    shortLabel: "P4",
    focus: "Wealth builder",
    outcome: "Revolving debt cleared, healthy operating cash, more bills, investments, and a Roth next move.",
    highlights: [
      { surface: "Dashboard", label: "Green operating state", detail: "Debt is cleared and the next move shifts toward measured investing." },
      { surface: "Your Plan", label: "Goal adjustment", detail: "The plan shifts from payoff pressure toward wealth-building progress for this persona." },
      { surface: "Bills", label: "Full renewal workload", detail: "Apple Music, TV+, and Arcade join the list, making the Apple One comparison mathematically real and reviewable." },
      { surface: "Budget", label: "Stable plan", detail: "Audit actuals show a cleaner month with editable budget structure." },
      { surface: "Ask AI", label: "Tone and goals", detail: "Answers stay tuned to John's stable money feeling and investing-ready goals." },
      { surface: "Rewards", label: "Advanced rewards", detail: "Urgent Apple offer, AMC/Sweetgreen/Shell offers, and near-complete bonus are seeded." },
      { surface: "Portfolio", label: "Net-worth view", detail: "401(k), Roth, brokerage, cash, cards, other assets, and transactions are populated." },
      { surface: "History", label: "Continuous timeline", detail: "All four milestone audits and the weekly filler snapshots remain visible as one coherent journey." },
    ],
  },
};

export const DEMO_FEATURE_OUTLINE = [
  {
    surface: "Dashboard",
    panels: ["Money Snapshot", "Safe-to-spend", "Next move", "Risk drivers", "Journey trend", "Achievement badges", "Weekly challenge"],
  },
  {
    surface: "Your Plan",
    panels: ["Setup baseline", "Goal progress", "Current plan items", "Primary goal focus"],
  },
  {
    surface: "Weekly Briefing",
    panels: ["Audit result", "Move checklist", "Cash/debt/bill reasoning", "Exportable report", "Cumulative milestone history"],
  },
  {
    surface: "Ask AI",
    panels: ["Private finance chat", "Goal-aware answers", "Money-feeling tone", "Snapshot context", "Follow-up coaching", "Clear chat control"],
  },
  {
    surface: "Bills",
    panels: [
      "Recurring spend status",
      "Detected subscriptions",
      "Audit snapshot note",
      "Active renewals",
      "Billing stacks",
      "Category groups",
      "Row signal details",
      "Best-card chips",
      "Cancel and negotiation actions",
      "Add/edit/skip flows",
      "Inactive recovery",
      "Collapsible subscription savings",
      "Lifetime cost and price history",
      "Dismissible evidence signals",
      "Review deep links",
      "Price-hike signal",
      "Trial-conversion signal",
      "Bundle opportunity",
    ],
  },
  {
    surface: "Budget",
    panels: ["Monthly status", "Remaining cycle", "Drivers", "Categories", "Tracked-bills import", "Adjust plan", "30-day cash-flow calendar"],
  },
  {
    surface: "Rewards",
    panels: ["Operational summary", "Welcome bonuses", "Active offers", "Missed rewards", "Best-card search", "Loyalty programs", "Card incentives", "Reward caps"],
  },
  {
    surface: "Portfolio",
    panels: ["Bank accounts", "Credit cards", "Utilization", "Investments", "Other assets", "Savings goals", "Installment debts", "Debt payoff simulator", "What-if sandbox", "Transactions"],
  },
  {
    surface: "History and exports",
    panels: ["28-week journey", "Phase milestones", "Status filters", "Per-audit export", "Archive CSV and JSON export"],
  },
  {
    surface: "Settings and Guide",
    panels: ["Financial profile", "Privacy mode", "Backup/export", "Demo reset", "Free/Pro guide"],
  },
];

export function getDefaultDemoScenarioId() {
  return DEMO_SCENARIO_ORDER[0];
}

export function getNextDemoScenarioId(currentScenarioId) {
  const currentIndex = DEMO_SCENARIO_ORDER.indexOf(currentScenarioId);
  if (currentIndex === -1) return DEMO_SCENARIO_ORDER[0];
  return DEMO_SCENARIO_ORDER[(currentIndex + 1) % DEMO_SCENARIO_ORDER.length];
}

export function getDemoScenarioMeta(scenarioId) {
  const summary = DEMO_SCENARIO_SUMMARIES[scenarioId] || DEMO_SCENARIO_SUMMARIES[DEMO_SCENARIO_ORDER[0]];
  const tour = DEMO_PHASE_TOUR[summary.id] || DEMO_PHASE_TOUR[DEMO_SCENARIO_ORDER[0]];
  return {
    ...summary,
    stageLabel: tour.stageLabel,
    shortLabel: tour.shortLabel,
    focus: tour.focus,
    outcome: tour.outcome,
    highlights: tour.highlights.map((highlight) => ({ ...highlight })),
  };
}

export function getAllDemoScenarioMetas() {
  return DEMO_SCENARIO_ORDER.map((scenarioId) => getDemoScenarioMeta(scenarioId));
}

export function getDemoFeatureOutline() {
  return DEMO_FEATURE_OUTLINE.map((section) => ({
    ...section,
    panels: [...section.panels],
  }));
}
