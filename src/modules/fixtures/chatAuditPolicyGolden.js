export const chatAuditPolicyGoldenFixtures = {
  riskStatusCorrection: {
    rawAudit: {
      headerCard: { status: "GREEN", title: "On track", subtitle: "Provider says stable", confidence: "medium" },
      healthScore: { score: 82, grade: "B-", trend: "up", summary: "Provider says stable." },
      dashboardCard: [{ category: "Checking", amount: "$4,600.00", status: "Protected" }],
      weeklyMoves: ["Review autopay timing."],
      alertsCard: [],
      nextAction: "Act now.",
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    },
    options: {
      nativeScore: 82,
      nativeRiskFlags: ["critical-promo-expiry"],
    },
    expected: {
      status: "RED",
      score: 82,
      grade: "B-",
      requiredFlags: ["status-corrected-to-native-risk", "native-risk-flags-backfilled"],
      consistency: {
        statusCorrected: true,
        nativeRiskFlagsBackfilled: true,
      },
      alertIncludes: ["Critical Promo Expiry"],
    },
  },
  scoreAnchoring: {
    rawAudit: {
      headerCard: { status: "GREEN", title: "Excellent", subtitle: "Provider overstates risk posture", confidence: "medium" },
      healthScore: { score: 95, grade: "A", trend: "up", summary: "Excellent." },
      dashboardCard: [{ category: "Checking", amount: "$4,600.00", status: "Protected" }],
      weeklyMoves: ["Move 1"],
      alertsCard: [],
      nextAction: "Act now.",
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    },
    options: {
      nativeScore: 68,
      nativeRiskFlags: ["transfer-needed"],
    },
    expected: {
      status: "RED",
      score: 68,
      grade: "D+",
      requiredFlags: ["health-score-reanchored-to-native", "status-corrected-to-native-risk"],
      consistency: {
        nativeScoreAnchor: 68,
        scoreAnchoredToNative: true,
        statusCorrected: true,
      },
    },
  },
  allocationGuidance: {
    rawAudit: {
      headerCard: { status: "YELLOW", title: "Watch cash flow", subtitle: "Protect deadlines", confidence: "medium" },
      healthScore: { score: 82, grade: "B-", trend: "flat", summary: "Watch the next week carefully." },
      dashboardCard: [
        { category: "Checking", amount: "$3,700.00", status: "tracked" },
        { category: "Vault", amount: "$2,155.39", status: "tracked" },
        { category: "Pending", amount: "$0.00", status: "clear" },
        { category: "Debts", amount: "$3,000.00", status: "tracked" },
        { category: "Available", amount: "$2,500.00", status: "deploy" },
      ],
      weeklyMoves: [
        { title: "Review upcoming bills", detail: "Prepare for the next few obligations.", priority: "required" },
      ],
      alertsCard: [],
      nextAction: { title: "Review upcoming bills", detail: "Prepare for the next few obligations.", amount: null },
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$5,809.31", asOf: "2026-03-31", gateStatus: "open", netWorth: "$4,994.30", cryptoValue: null },
    },
    options: {
      nativeScore: 82,
      nativeRiskFlags: [],
      operationalSurplus: 2500,
      formData: {
        date: "2026-03-31",
        checking: "3700",
        savings: "2155.39",
        roth: "5809.31",
      },
      renewals: [
        { name: "Dad / EZPass", amount: "52.50", nextDue: "2026-04-01", chargedTo: "Checking" },
        { name: "San Francisco Trip", amount: "750", nextDue: "2026-04-02", chargedTo: "Checking" },
        { name: "Acura Payment", amount: "682", nextDue: "2026-04-08", chargedTo: "Checking" },
      ],
      computedStrategy: {
        operationalSurplus: 2500,
        debtStrategy: { target: "Blue Cash Everyday", amount: 1015.5 },
      },
      investmentAnchors: { balance: 5809.31, asOf: "2026-03-31", gateStatus: "Guarded - safety first", netWorth: 4994.3 },
      financialConfig: {
        investmentRoth: 5809.31,
      },
    },
    expected: {
      status: "YELLOW",
      nextAction: {
        title: "Protect near-term obligations",
        amount: "$2,500.00",
        detailIncludes: ["Dad / EZPass", "San Francisco Trip", "Acura Payment"],
      },
      moveTitles: ["Dad / EZPass", "San Francisco Trip", "Acura Payment", "Blue Cash Everyday"],
      requiredFlags: ["next-action-reanchored-to-allocation-plan", "weekly-moves-reanchored-to-allocation-plan"],
      consistency: {
        deterministicPlanReanchored: true,
        expectedOperationalSurplus: 2500,
      },
    },
  },
  structuredNextActionGeneration: {
    rawAudit: {
      headerCard: { status: "YELLOW", title: "Keep cash protected", subtitle: "Provider omitted action", confidence: "medium" },
      healthScore: { score: 82, grade: "B-", trend: "flat", summary: "Cash posture is watchful." },
      dashboardCard: [
        { category: "Checking", amount: "$1,200.00", status: "tracked" },
        { category: "Vault", amount: "$500.00", status: "tracked" },
        { category: "Pending", amount: "$0.00", status: "clear" },
        { category: "Debts", amount: "$1,100.00", status: "tracked" },
        { category: "Available", amount: "$0.00", status: "protected" },
      ],
      weeklyMoves: [
        { title: "Keep cash parked", detail: "Preserve liquidity until the next review.", priority: "required" },
      ],
      alertsCard: [],
      nextAction: { title: "", detail: "", amount: null },
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    },
    options: {
      nativeScore: 82,
      nativeRiskFlags: [],
      computedStrategy: {
        requiredTransfer: 120,
        operationalSurplus: 0,
        auditSignals: {
          nativeScore: { score: 82, grade: "B-" },
          riskFlags: [],
        },
      },
      formData: {
        date: "2026-03-31",
      },
      renewals: [],
    },
    expected: {
      status: "YELLOW",
      score: 82,
      grade: "B-",
      nextAction: {
        title: "No free cash to deploy",
        amount: "$0.00",
        detailIncludes: ["Every current dollar above your floor", "avoid optional outflows"],
      },
      requiredFlags: ["next-action-backfilled"],
      consistency: {
        nextActionBackfilled: true,
      },
    },
  },
  degradedNextAction: {
    input: {
      reason: "Full AI narrative unavailable - showing deterministic engine signals only.",
      retryAttempted: true,
      computedStrategy: {
        operationalSurplus: 0,
        requiredTransfer: 0,
        debtStrategy: { target: "Blue Cash Everyday", amount: 150 },
        auditSignals: {
          nativeScore: { score: 74, grade: "C" },
          debt: { total: 2418.96 },
          riskFlags: ["floor-breach-risk"],
        },
      },
      financialConfig: {
        weeklySpendAllowance: 200,
        emergencyFloor: 0,
      },
      formData: {
        date: "2026-03-31",
        checking: 300,
        savings: 2155.39,
      },
      renewals: [
        { name: "Dad / EZPass", amount: "52.50", nextDue: "2026-04-01", chargedTo: "Checking" },
        { name: "San Francisco Trip", amount: "750", nextDue: "2026-04-02", chargedTo: "Checking" },
      ],
      cards: [],
      personalRules: "",
    },
    expected: {
      mode: "DEGRADED",
      status: "RED",
      score: 74,
      nextAction: {
        title: "Protect near-term obligations",
        detailIncludes: ["Assign the current liquid cash in order", "Dad / EZPass", "San Francisco Trip"],
      },
      moveTitles: ["Dad / EZPass", "San Francisco Trip"],
      requiredFlags: ["degraded-audit-state"],
    },
  },
};
