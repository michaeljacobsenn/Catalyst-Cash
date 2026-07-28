#!/usr/bin/env node

// Budgets adjusted 2026-05-28 to accommodate prompt-quality improvements from
// docs/archive/2026-07-08/ai-proposals/2026-05-28-audit-prompt-improvements.md:
//   #1 voice exemplars (~50 tokens)
//   #3 doctrine priority preamble (~50 tokens)
//   #7 situational-specificity rules (~65 tokens) — preferredName usage + named alertsCard
//   #4 field visibility classification (~140 tokens) — guides effort allocation
//   #5 healthScore.narrative + summary-vs-narrative role guidance (~100 tokens)
//   #6 DEBT_METHOD gate (-181 tokens when no debt present; 0 when debt present)
//   #8 INVESTING_READINESS + WEALTH_LADDER gate (-239 tokens for early-stage no-retirement users)
// Net cost on a fully-loaded audit (has debt + has retirement tracking + classified stage):
//   ~+405 tokens vs pre-rec baseline.
// Net cost on a no-debt early-stage no-retirement returning user:
//   ~-15 tokens vs pre-rec baseline (gates more than pay for the additions).
// Lean tier (no debt in profile-prompts fixture, conservative default for compactState=null) shows the #6 savings only.
// 2026-07-07: audit budgets raised ~60 chars / ~15 tokens for the deliberate
// doctrine tail "Voice never overrides math; gate never bends." on the
// PRIORITY line (full + compact variants). Not drift — see branch
// codex/onboarding-follow-through-audit-hardening.
const budgets = {
  leanAudit: { maxChars: 15360, maxTokens: 3840 },
  medianAudit: { maxChars: 19310, maxTokens: 4840 },
  collectionAudit: { maxChars: 17660, maxTokens: 4415 },
  collectionChat: { maxChars: 13000, maxTokens: 3250 },
  richAudit: { maxChars: 22960, maxTokens: 5740 },
  richChat: { maxChars: 14500, maxTokens: 3650 },
};

const legacyBaselines = {
  richAudit: { chars: 58784, tokens: 14696 },
  richChat: { chars: 13034, tokens: 3259 },
};

function percentDelta(before, after) {
  if (!before) return null;
  return Number((((after - before) / before) * 100).toFixed(1));
}

async function main() {
  const { getSystemPrompt, estimatePromptTokens } = await import("../worker/src/promptBuilders.js");
  const { getChatSystemPrompt } = await import("../worker/src/chatPromptBuilders.js");

  const minConfig = {
    paycheckStandard: 2000,
    payFrequency: "bi-weekly",
    payday: "Friday",
    paycheckUsableTime: "09:00",
    emergencyFloor: 500,
    weeklySpendAllowance: 200,
    greenStatusTarget: 1500,
    emergencyReserveTarget: 5000,
    vaultTarget: 1000,
    taxBracket: 22,
    currencyCode: "USD",
  };

  const medianConfig = {
    ...minConfig,
    monthlyRent: 1850,
    track401k: true,
    k401EmployerMatchPct: 50,
    k401EmployerMatchLimit: 6,
    notes: "Keep emergency fund first.",
    nonCardDebts: [{ name: "Student Loan", type: "student", balance: 8400, minimum: 120, apr: 5.9, dueDay: 18 }],
  };

  const richConfig = {
    ...minConfig,
    taxBracketPercent: 24,
    stateCode: "NY",
    birthYear: 1991,
    monthlyRent: 2100,
    incomeType: "variable",
    track401k: true,
    k401Balance: 15000,
    k401EmployerMatchPct: 50,
    k401EmployerMatchLimit: 6,
    trackRoth: true,
    rothContributedYTD: 1200,
    rothAnnualLimit: 0,
    trackHSA: true,
    hsaBalance: 800,
    hsaContributedYTD: 500,
    hsaEligible: true,
    hsaCoverageType: "self_only",
    hsaAnnualLimit: 0,
    trackBrokerage: true,
    trackCrypto: true,
    enableHoldings: true,
    holdings: {
      roth: [{ symbol: "VTI", shares: 10 }],
      brokerage: [{ symbol: "VXUS", shares: 4 }],
      k401: [{ symbol: "VFIFX", shares: 20 }],
      hsa: [{ symbol: "VTI", shares: 2 }],
      crypto: [{ symbol: "ETH-USD", shares: 0.5 }],
    },
    budgetCategories: [{ name: "Dining", monthlyTarget: 400 }],
    nonCardDebts: [{ name: "Student Loan", type: "student", balance: 14000, minimum: 180, apr: 5.8, dueDay: 16 }],
    savingsGoals: [{ name: "House Fund", targetAmount: 30000, currentAmount: 8000, targetDate: "2027-12-01" }],
    insuranceDeductibles: [{ type: "Auto", deductible: 1000, annualPremium: 1800 }],
    bigTicketItems: [{ name: "Vacation", cost: 2500, targetDate: "2026-07-01", priority: "medium" }],
    trackHabits: true,
    habitName: "Nicotine",
    habitCount: 4,
    habitRestockCost: 28,
    habitCriticalThreshold: 2,
    isContractor: true,
    taxWithholdingRate: 25,
    quarterlyTaxEstimate: 2400,
    notes: "Rent already paid this month.",
  };

  // Exercises the Collections debt prompt path (status / original creditor / collector context).
  const collectionConfig = {
    ...medianConfig,
    notes: "Behind on an old utility bill that went to collections.",
    nonCardDebts: [
      {
        name: "Old Utility Collection",
        type: "collections",
        balance: 760,
        minimum: 0,
        apr: 0,
        collectionStatus: "active",
        originalCreditor: "Metro Utilities",
        collectionAgency: "Northstar Recovery",
      },
    ],
  };

  const richCards = [{ name: "Capital One Savor", institution: "Capital One", limit: 10000, apr: 24.99, minPayment: 55, balance: 3200 }];
  const richRenewals = [
    { category: "subscription", name: "Netflix", amount: 22.99, interval: 1, intervalUnit: "months", nextDue: "2026-03-21", chargedTo: "Capital One Savor" },
  ];
  const richStrategy = {
    nextPayday: "2026-03-20",
    totalCheckingFloor: 1625,
    timeCriticalAmount: 460,
    requiredTransfer: 0,
    operationalSurplus: 740,
    debtStrategy: { target: "Capital One Savor", amount: 740 },
    auditSignals: {
      nativeScore: { score: 74, grade: "C" },
      liquidity: { checkingAfterFloorAndBills: 431, transferNeeded: 0 },
      emergencyFund: { current: 1200, target: 10000, coverageWeeks: 2.8 },
      debt: { total: 18100, toxicDebtCount: 0, highAprCount: 1 },
      utilization: { pct: 29 },
      riskFlags: ["emergency-fund-gap", "high-apr-debt"],
    },
  };
  const trends = Array.from({ length: 6 }, (_, i) => ({
    week: i + 1,
    score: 68 + i,
    checking: 1800 + i * 75,
    vault: i * 100,
    totalDebt: 19000 - i * 250,
    status: i < 3 ? "tight" : "improving",
  }));

  const cases = {
    leanAudit: getSystemPrompt("gemini", minConfig),
    medianAudit: getSystemPrompt(
      "gemini",
      medianConfig,
      [{ name: "Freedom Unlimited", institution: "Chase", limit: 15000, apr: 23.99, minPayment: 60, balance: 2400 }],
      [],
      "",
      null,
      null,
      {
        nextPayday: "2026-03-20",
        totalCheckingFloor: 1100,
        timeCriticalAmount: 300,
        requiredTransfer: 0,
        operationalSurplus: 350,
        debtStrategy: { target: "Freedom Unlimited", amount: 350 },
        auditSignals: {
          nativeScore: { score: 76, grade: "C+" },
          liquidity: { checkingAfterFloorAndBills: 525, transferNeeded: 0 },
          emergencyFund: { current: 2100, target: 7000, coverageWeeks: 4.5 },
          debt: { total: 10800, toxicDebtCount: 0, highAprCount: 1 },
          utilization: { pct: 16 },
          riskFlags: ["emergency-fund-gap"],
        },
      }
    ),
    collectionAudit: getSystemPrompt("gemini", collectionConfig),
    collectionChat: getChatSystemPrompt(
      { parsed: { netWorth: -1200, healthScore: { score: 72, grade: "C", trend: "up", summary: "Improving." }, status: "YELLOW" } },
      collectionConfig,
      [{ name: "Freedom Unlimited", institution: "Chase", limit: 15000, apr: 23.99, minPayment: 60, balance: 2400 }],
      [],
      [],
      { name: "Coach", style: "direct and no-fluff" },
      "Behind on an old utility bill that went to collections.",
      null,
      null,
      "gemini",
      "",
      [],
      null
    ),
    richAudit: getSystemPrompt("gemini", richConfig, richCards, richRenewals, "Keep emergency fund first.", trends, "coach", richStrategy),
    richChat: getChatSystemPrompt(
      { parsed: { netWorth: -2500, healthScore: { score: 74, grade: "C", trend: "up", summary: "Improving." }, status: "YELLOW" } },
      richConfig,
      richCards,
      richRenewals,
      [],
      { name: "Coach", style: "direct and no-fluff" },
      "Keep emergency fund first.",
      richStrategy,
      null,
      "gemini",
      "",
      [{ flag: "emergency-reserve-gap", active: true, severity: "high", rationale: "Emergency reserve is below target." }],
      null
    ),
  };

  const rows = Object.entries(cases).map(([name, prompt]) => {
    const chars = prompt.length;
    const tokens = estimatePromptTokens(prompt);
    const baseline = legacyBaselines[name];
    return {
      case: name,
      chars,
      tokens,
      chars_vs_legacy_pct: baseline ? percentDelta(baseline.chars, chars) : "",
      tokens_vs_legacy_pct: baseline ? percentDelta(baseline.tokens, tokens) : "",
    };
  });

  console.table(rows);

  const shouldCheck = process.argv.includes("--check");
  if (!shouldCheck) return;

  const failures = [];
  for (const row of rows) {
    const budget = budgets[row.case];
    if (!budget) continue;
    if (row.chars > budget.maxChars) {
      failures.push(`${row.case} chars ${row.chars} exceeded budget ${budget.maxChars}`);
    }
    if (row.tokens > budget.maxTokens) {
      failures.push(`${row.case} tokens ${row.tokens} exceeded budget ${budget.maxTokens}`);
    }
  }

  if (failures.length > 0) {
    console.error("\nPrompt budget regression detected:");
    for (const failure of failures) {
      console.error(`- ${failure}`);
    }
    process.exit(1);
  }

  console.log("\nPrompt budgets passed.");
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
