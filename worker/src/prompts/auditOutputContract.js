import { COMPACT_STATE_SCHEMA } from "./financialDoctrine.js";

export function getProviderTweaks(providerId, _cSym = "$") {
  const common = `
PROVIDER DIRECTIVE TAGS
- ALIAS NORMALIZATION: normalize equivalent labels to the app's canonical schema fields before output.
`;

  if (providerId === "claude" || providerId === "anthropic") {
    return `
<claude_system_directive>
${common}
- Preserve compact reasoning; mention triple-tax-advantaged accounts only when relevant.
</claude_system_directive>`;
  }

  if (providerId === "gemini") {
    return `
<gemini_system_directive>
${common}
- STRATEGIC EMOJIS: allowed sparingly only inside user-facing summary fields, never in numeric values or keys.
</gemini_system_directive>`;
  }

  // Empty ids are a legal call shape and get the production default silently; an
  // unknown non-empty id means model routing knows a provider this map does not,
  // so warn instead of silently serving another provider's directives.
  if (providerId && providerId !== "openai") {
    console.warn(`[prompts] Unknown provider id "${providerId}"; using openai directives.`);
  }
  return `
<openai_system_directive>
${common}
- Use concise, field-safe wording.
</openai_system_directive>`;
}

export function getAuditJsonSchema() {
  const moneyString = { type: "string" };
  const nullableMoneyString = { type: ["string", "null"] };
  const nullableString = { type: ["string", "null"] };
  const nullableNumber = { type: ["number", "null"] };
  const financialStageSchema = {
    type: ["string", "null"],
    enum: ["crisis", "stabilize", "debt_attack", "foundation", "wealth_building", "optimize", null],
  };
  const incomeStabilitySchema = {
    type: ["string", "null"],
    enum: ["stable", "variable", "irregular", null],
  };
  const debtMethodSchema = {
    type: ["string", "null"],
    enum: ["avalanche", "snowball", "hybrid", "none", null],
  };
  const compactStateSchema = {
    ...COMPACT_STATE_SCHEMA,
    type: ["object", "null"],
  };

  const alertSchema = {
    type: "object",
    additionalProperties: false,
    properties: {
      level: { type: "string", enum: ["info", "warn", "critical"] },
      title: { type: "string" },
      detail: { type: "string" },
    },
    required: ["level", "title", "detail"],
  };

  const dashboardRowSchema = {
    type: "object",
    additionalProperties: false,
    properties: {
      category: { type: "string", enum: ["Checking", "Vault", "Pending", "Debts", "Available"] },
      amount: moneyString,
      status: { type: "string" },
    },
    required: ["category", "amount", "status"],
  };

  const decisionEvidenceSchema = {
    type: "object",
    additionalProperties: false,
    properties: {
      evidenceRefs: { type: "array", items: { type: "string" }, maxItems: 8 },
      confidence: { type: "string", enum: ["high", "medium", "low"] },
      expectedImpact: nullableString,
      keyAssumption: nullableString,
      blocker: nullableString,
      alternative: nullableString,
      expiresAt: nullableString,
      confirmationRequired: { type: "boolean" },
    },
    required: ["evidenceRefs", "confidence", "expectedImpact", "keyAssumption", "blocker", "alternative", "expiresAt", "confirmationRequired"],
  };

  const weeklyMoveSchema = {
    type: "object",
    additionalProperties: false,
    properties: {
      title: { type: "string" },
      detail: { type: "string" },
      amount: nullableMoneyString,
      priority: { type: "string", enum: ["required", "deadline", "promo", "optional"] },
      decisionEvidence: decisionEvidenceSchema,
    },
    required: ["title", "detail", "amount", "priority", "decisionEvidence"],
  };

  const moveItemSchema = {
    type: "object",
    additionalProperties: false,
    properties: {
      text: { type: "string" },
      amount: nullableNumber,
      tag: nullableString,
      semanticKind: nullableString,
      targetLabel: nullableString,
      sourceLabel: nullableString,
      routeLabel: nullableString,
      fundingLabel: nullableString,
      targetKey: nullableString,
      contributionKey: nullableString,
      transactional: { type: "boolean" },
    },
    required: [
      "text",
      "amount",
      "tag",
      "semanticKind",
      "targetLabel",
      "sourceLabel",
      "routeLabel",
      "fundingLabel",
      "targetKey",
      "contributionKey",
      "transactional",
    ],
  };

  const radarItemSchema = {
    type: "object",
    additionalProperties: false,
    properties: {
      item: { type: "string" },
      amount: moneyString,
      date: { type: "string" },
    },
    required: ["item", "amount", "date"],
  };

  const nextActionSchema = {
    type: "object",
    additionalProperties: false,
    properties: {
      title: { type: "string" },
      detail: { type: "string" },
      amount: nullableMoneyString,
      priority: nullableString,
      semanticKind: nullableString,
      sourceLabel: nullableString,
      targetLabel: nullableString,
      routeLabel: nullableString,
      fundingLabel: nullableString,
      targetKey: nullableString,
      contributionKey: nullableString,
      transactional: { type: "boolean" },
      dueDate: nullableString,
      decisionEvidence: decisionEvidenceSchema,
    },
    required: [
      "title",
      "detail",
      "amount",
      "priority",
      "semanticKind",
      "sourceLabel",
      "targetLabel",
      "routeLabel",
      "fundingLabel",
      "targetKey",
      "contributionKey",
      "transactional",
      "dueDate",
      "decisionEvidence",
    ],
  };

  const investmentsSchema = {
    type: "object",
    additionalProperties: false,
    properties: {
      balance: { type: "string" },
      asOf: { type: "string" },
      gateStatus: { type: "string" },
      netWorth: nullableMoneyString,
      cryptoValue: nullableMoneyString,
    },
    required: ["balance", "asOf", "gateStatus", "netWorth", "cryptoValue"],
  };

  const spendingAnalysisSchema = {
    type: ["object", "null"],
    additionalProperties: false,
    properties: {
      totalSpent: moneyString,
      dailyAverage: moneyString,
      vsAllowance: { type: "string" },
      topCategories: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            category: { type: "string" },
            amount: moneyString,
            pctOfTotal: { type: "string" },
          },
          required: ["category", "amount", "pctOfTotal"],
        },
      },
      alerts: { type: "array", items: { type: "string" } },
      debtImpact: { type: "string" },
    },
    required: ["totalSpent", "dailyAverage", "vsAllowance", "topCategories", "alerts", "debtImpact"],
  };
  // (Removed categoryActualSchema 2026-05-29: it was the value schema for the old
  // `categories` open-map, which strict mode rejected. categories is now an inline
  // array of {name,total} — see below.)

  return {
    type: "object",
    additionalProperties: false,
    properties: {
      headerCard: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: { type: "string" },
          subtitle: { type: "string" },
          status: { type: "string", enum: ["GREEN", "YELLOW", "RED"] },
          confidence: { type: ["string", "null"], enum: ["high", "medium", "low", null] },
        },
        required: ["title", "subtitle", "status", "confidence"],
      },
      financialStage: financialStageSchema,
      incomeStability: incomeStabilitySchema,
      debtMethod: debtMethodSchema,
      compactState: compactStateSchema,
      alertsCard: { type: "array", items: alertSchema },
      dashboardCard: { type: "array", items: dashboardRowSchema, minItems: 5, maxItems: 5 },
      healthScore: {
        type: "object",
        additionalProperties: false,
        properties: {
          score: { type: "number", minimum: 0, maximum: 100 },
          grade: { type: "string" },
          trend: { type: "string", enum: ["up", "flat", "down"] },
          summary: { type: "string" },
          narrative: { type: ["string", "null"] },
        },
        required: ["score", "grade", "trend", "summary", "narrative"],
      },
      weeklyMoves: { type: "array", items: weeklyMoveSchema, minItems: 1, maxItems: 4 },
      moveItems: { type: "array", items: moveItemSchema },
      radar: {
        type: "object",
        additionalProperties: false,
        properties: {
          next90Days: { type: "array", items: radarItemSchema },
          longRange: { type: "array", items: radarItemSchema },
        },
        required: ["next90Days", "longRange"],
      },
      nextAction: nextActionSchema,
      investments: investmentsSchema,
      assumptions: { type: "array", items: { type: "string" } },
      spendingAnalysis: spendingAnalysisSchema,
      // 2026-05-29: was an open-ended object map (additionalProperties), which is
      // ILLEGAL under OpenAI strict structured output (strict:true) — every object
      // must enumerate `properties` + a matching `required`. Open maps caused every
      // OpenAI audit to fail and silently fall back to the native engine (dev AND
      // prod). Reshaped to a strict-legal array of {name,total}. The parser
      // (normalizeAuditCategories in src/modules/utils.js) already accepts this array
      // form and converts it back to the Record<string,{total}> map the Budget tab
      // consumes, so no downstream consumer changes.
      categories: {
        type: "array",
        description: "One entry per budget category. name = category display name; total = MONTHLY dollars spent in that category (not weekly/cycle-based).",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            name: { type: "string" },
            total: {
              type: "number",
              description: "Monthly dollar total spent in this category, not weekly or cycle-based.",
            },
          },
          required: ["name", "total"],
        },
      },
      riskFlags: { type: "array", items: { type: "string" } },
      negotiationTargets: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            target: { type: "string" },
            strategy: { type: "string" },
            estimatedAnnualSavings: { type: "number" },
          },
          required: ["target", "strategy", "estimatedAnnualSavings"],
        },
      },
      longRangeRadar: { type: "array", items: radarItemSchema },
      milestones: { type: "array", items: { type: "string" } },
      paceData: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            category: { type: "string" },
            amount: moneyString,
            pctOfTotal: { type: "string" },
          },
          required: ["category", "amount", "pctOfTotal"],
        },
      },
      rotatingCategories: { type: "array", items: { type: "string" } },
      netWorth: { type: ["string", "number", "null"] },
      netWorthDelta: { type: ["string", "number", "null"] },
      liquidNetWorth: { type: ["string", "number", "null"] },
    },
    required: [
      "headerCard",
      "financialStage",
      "incomeStability",
      "debtMethod",
      "compactState",
      "alertsCard",
      "dashboardCard",
      "healthScore",
      "weeklyMoves",
      "moveItems",
      "radar",
      "nextAction",
      "investments",
      "assumptions",
      "spendingAnalysis",
      "categories",
      "riskFlags",
      "negotiationTargets",
      "longRangeRadar",
      "milestones",
      "paceData",
      "rotatingCategories",
      "netWorth",
      "netWorthDelta",
      "liquidNetWorth",
    ],
  };
}

export function getJsonWrapper(_providerId, _cSym = "$") {
  return `
JSON OUTPUT SHAPE (MINIFIED CONTRACT)
Core object:
- headerCard, alertsCard, dashboardCard, healthScore
- financialStage, incomeStability, debtMethod, compactState
- weeklyMoves, moveItems, radar, nextAction, investments
- assumptions, spendingAnalysis may be null, categories

FIELD EFFORT:
- Polish header/alerts/healthScore/weeklyMoves/nextAction; keep classifications/state terse and anchor numbers factual.
Spend output effort proportionally. Polish user-visible copy; keep internal state bone.

Execution rules:
- Reconcile to native anchors; never zero-fill unless truly zero.
- healthScore.summary is one short headline. healthScore.narrative is 2-4 short sentences naming actual dollars, accounts, and operator next move. If too thin, return null.
- weeklyMoves are ordered. Generate weeklyMoves[0] first.
- Each weekly move needs decisionEvidence using only printed [snapshot:...] or [scenario:...] refs; include impact/assumption; require confirmation for stale, conflicting, incomplete, irreversible, or external actions.
- nextAction MUST equal weeklyMoves[0] exactly, including decisionEvidence and shared action fields; only nextAction-only fields (for example dueDate) may differ.
- moveItems are one action each.
- categories is an array; each entry is { name, total } where name is the budget category display name and total is the monthly dollar total spent in that category, not weekly or cycle-based.
- Set financialStage, incomeStability, and debtMethod from doctrine classifications; use null if unknown/no debt.
- Populate compactState whenever financialStage is non-null; use null only when stage classification is impossible. Use staleStageAfterDays=7 and staleBalancesAfterDays=14.
- Revolving/high-APR debt or required debt move => compactState.investing.gate="blocked" unless employer match-only.
- investments.gateStatus = compactState.investing.gate label: blocked="Guarded. Safety first.", match_only="Match only.", open="Open".
- If compactState.investing.gate is "blocked", visible fields name only cash/floor/debt; never mention investing, index funds, 401k, Roth, brokerage, IRA, match, or retirement.
- If Operational Surplus is > $0.00, allocate all of it.
- Each dollar move says source, destination, amount, and reason.
- Keep strings concise; use null for missing optional values.`;
}
