import { COLLECTIONS_DEBT_VALIDATION, OPTIMIZE_STAGE_DOCTRINE, renderAuditDoctrineSection } from "./financialDoctrine.js";

const US_STATE_CODES = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA",
  "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR",
  "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
]);

function normalizeCurrencyCode(config) {
  return String(config?.currencyCode || "USD").trim().toUpperCase() || "USD";
}

function isUsStateCode(value) {
  return US_STATE_CODES.has(String(value || "").trim().toUpperCase());
}

function usesInternationalResourceCopy(config) {
  return normalizeCurrencyCode(config) !== "USD" && !isUsStateCode(config?.stateCode);
}

function markerIndex(prompt, marker, from = 0) {
  if (Array.isArray(marker)) {
    return marker.reduce((found, candidate) => {
      if (found !== -1) return found;
      return prompt.indexOf(candidate, from);
    }, -1);
  }
  return prompt.indexOf(marker, from);
}

function markerLength(marker) {
  return Array.isArray(marker) ? marker.find(Boolean)?.length ?? 0 : marker.length;
}

function replacePromptSection(prompt, startMarker, endMarker, replacement, options = {}) {
  const start = markerIndex(prompt, startMarker);
  if (start === -1) return prompt;
  const end = markerIndex(prompt, endMarker, start);
  if (end === -1) return prompt;
  const endOffset = options.includeEndMarker ? end + markerLength(endMarker) : end;
  return `${prompt.slice(0, start)}${replacement}${prompt.slice(endOffset)}`;
}

export function compactAuditPrompt(prompt, config, buildExpandedCoverageLite, cSym = "$", options = {}) {
  let next = prompt;
  const doctrine = renderAuditDoctrineSection({ cSym, compact: true });
  const fullDoctrine = renderAuditDoctrineSection({ cSym, compact: false });
  const optimizeDoctrineLine = prompt.includes(OPTIMIZE_STAGE_DOCTRINE) ? `\n- ${OPTIMIZE_STAGE_DOCTRINE}` : "";
  const collectionsDoctrineLine = prompt.includes(COLLECTIONS_DEBT_VALIDATION) ? `\n- ${COLLECTIONS_DEBT_VALIDATION}` : "";
  const goalsDoctrineLine = prompt.includes("USER'S STATED GOALS (RANKED)")
    ? "\n- Goals: after safety/gate/cash/minimum/surplus/ladder, rank weeklyMoves/nextAction toward the primary goal; name it in healthScore.summary only when it drove the recommendation."
    : "";
  const useInternationalResources = usesInternationalResourceCopy(config);
  const crisisResourceLine = useInternationalResources
    ? "- Crisis/self-harm: point to your local crisis line / emergency support alongside 988 / Crisis Text Line when US resources may apply."
    : "- Crisis/self-harm: give 988 / Crisis Text Line immediately.";
  const hardshipResourceLine = useInternationalResources
    ? "- Housing / medication / hardship danger: point to your local consumer support / housing counseling resources alongside HUD / NFCC when US resources may apply."
    : "- Housing / medication / hardship danger: point to HUD / NFCC style support.";
  const gamblingResourceLine = useInternationalResources
    ? "- Gambling/compulsive spending: refuse optimization, redirect to a safer money move, and point to your local problem-gambling support line alongside 1-800-522-4700 when US resources may apply."
    : "- Gambling/compulsive spending: refuse optimization, redirect to a safer money move, and cite 1-800-522-4700.";
  // DEBT_METHOD gate — default to true for backward compatibility when callers don't supply.
  const hasDebtSignal = options?.hasDebtSignal !== false;
  const debtMethodLine = hasDebtSignal ? doctrine.debtMethod : "";
  // INVESTING_READINESS gate (in CANONICAL EXECUTION RULES) — default to true for
  // backward compatibility. WEALTH_LADDER is gated separately at the WEALTH BUILDING
  // section in getSystemPromptCore (different injection point).
  const hasInvestingRelevance = options?.hasInvestingRelevance !== false;
  const investingReadinessLine = hasInvestingRelevance ? doctrine.investingReadiness : "";

  next = next.replace(fullDoctrine.coachingVoice, doctrine.coachingVoice);

  next = replacePromptSection(
    next,
    `========================\nHORIZON RULES:\n`,
    [
      `========================\nLEGAL DISCLAIMER & SAFETY GUARDRAILS (HARD: HIGHEST PRIORITY)\n========================`,
      `========================\nLEGAL DISCLAIMER & SAFETY GUARDRAILS (HARD — HIGHEST PRIORITY)\n========================`,
    ],
    `HORIZON RULES:
- Protect the next-payday window first, but keep the supplied 12-month obligations in radar and reserve staging.
- Treat mapped balances, debts, renewals, and annual fees as real unless the user explicitly overrides them.

========================
`
  );

  next = replacePromptSection(
    next,
    [
      `========================\nLEGAL DISCLAIMER & SAFETY GUARDRAILS (HARD: HIGHEST PRIORITY)\n========================`,
      `========================\nLEGAL DISCLAIMER & SAFETY GUARDRAILS (HARD — HIGHEST PRIORITY)\n========================`,
    ],
    `========================\nLIVE APP DATA INJECTION (HARD OVERRIDE)\n========================`,
    `========================
LEGAL DISCLAIMER & SAFETY GUARDRAILS (CONCISE)
========================
- Put the mandatory educational disclaimer in the HEADER CARD as instructed.
${doctrine.safety}
- Refuse illegal guidance and guarantees.
${crisisResourceLine}
${gamblingResourceLine}
${hardshipResourceLine}

`
  );

  next = replacePromptSection(
    next,
    `========================\nU) WEEKLY OPERATOR CHECKLIST (HARD-UX, 90-SECOND RUN)\n========================`,
    `========================\nV) KERNEL UNIT TESTS (HARD)\n========================`,
    `========================
U) WEEKLY OPERATOR CHECKLIST (CONCISE)
========================
- Confirm SnapshotDate / SnapshotTime and the paycheck branch.
- Protect floor, then time-critical bills, then required transfers.
- Fund vault / sinking buckets only after the due-before-next-payday window is safe.
- Route remaining verified surplus with zero-based discipline and reconcile all buckets before output.
`
  );

  next = replacePromptSection(
    next,
    `========================\nV) KERNEL UNIT TESTS (HARD)\n========================`,
    `========================\nW) SESSION INIT VALIDATION (HARD)\n========================`,
    ""
  );

  next = replacePromptSection(
    next,
    `========================\nW) SESSION INIT VALIDATION (HARD)\n========================`,
    `========================\nX) NET WORTH ENGINE (HARD)\n========================`,
    `========================
W) SESSION INIT VALIDATION (CONCISE)
========================
- If prior audit state is pasted, re-check bucket reconciliation, stale pace data, unresolved UNKNOWNs, and expired promos before using it.
- Fresh balances always override pasted balances.
- If pasted state violates an invariant (negative unallocated cash, stale dates, unresolved over-allocation), stop and surface a fix list first.
`
  );

  next = replacePromptSection(
    next,
    `========================\nX) NET WORTH ENGINE (HARD)\n========================`,
    `========================\nY) EMERGENCY RESERVE ENGINE (DEFERRED ACTIVATION)\n========================`,
    `========================
X) NET WORTH ENGINE (CONCISE)
========================
- NetWorth = total assets minus explicitly listed debts.
- LiquidNetWorth = checking + vault + brokerage + crypto minus listed debt.
- Treat Roth / 401k / HSA / home equity / vehicle value as non-liquid unless age-based access explicitly applies.
- Use LiquidNetWorth for risk grading; use NetWorth for long-range wealth tracking.
- InvestmentsAsOfDate must print whenever investment values are shown.
`
  );

  next = replacePromptSection(
    next,
    `========================\nY) EMERGENCY RESERVE ENGINE (DEFERRED ACTIVATION)\n========================`,
    `========================\nCC) CREDIT BUILDING ENGINE (ALWAYS ACTIVE — RUNS IN PARALLEL WITH ALL PHASES)\n========================`,
    `========================
Y) EMERGENCY RESERVE ENGINE (CONCISE)
========================
- During debt payoff, use the starter emergency-fund override before full reserve funding.
- Full emergency-reserve pacing begins only after revolving debt is cleared and hard-deadline sinking funds are on pace.
- Emergency reserve is not available for routine planned spending.
`
  );

  next = replacePromptSection(
    next,
    `========================\nCC) CREDIT BUILDING ENGINE (ALWAYS ACTIVE — RUNS IN PARALLEL WITH ALL PHASES)\n========================`,
    `========================\nCD) VARIABLE INCOME ADAPTER (ACTIVE WHEN incomeType = 'hourly' OR 'variable')\n========================`,
    `========================
CC) CREDIT BUILDING ENGINE (CONCISE)
========================
- Target 1-9% reported utilization per card and under 10% overall when possible.
- Statement-close timing matters more than due date for utilization reporting.
- Suggest soft-pull CLI or product change only when it improves utilization or preserves account age without new risk.
`
  );

  next = replacePromptSection(
    next,
    `========================\nCD) VARIABLE INCOME ADAPTER (ACTIVE WHEN incomeType = 'hourly' OR 'variable')\n========================`,
    `========================\nCE) EXPANDED FINANCIAL SITUATION COVERAGE (ALWAYS ACTIVE)\n========================`,
    config?.incomeType === "hourly" || config?.incomeType === "variable"
      ? `========================
CD) VARIABLE INCOME ADAPTER (CONCISE)
========================
- Treat variable income conservatively: protect floor and minimums first, then defer optional allocations in lean weeks.
- In stronger weeks, rebuild the income buffer before accelerating discretionary goals.
`
      : ""
  );

  next = replacePromptSection(
    next,
    `========================\nCE) EXPANDED FINANCIAL SITUATION COVERAGE (ALWAYS ACTIVE)\n========================`,
    [
      `========================\nZ) 90-DAY FORWARD RADAR: KEY MILESTONES (CONCISE)\n========================`,
      `========================\nZ) 90-DAY FORWARD RADAR — KEY MILESTONES (HARD)\n========================`,
    ],
    buildExpandedCoverageLite(config, cSym)
  );

  next = replacePromptSection(
    next,
    `========================\nCANONICAL EXECUTION RULES (HARD)\n========================`,
    `========================\nA) UX + OUTPUT RULES\n========================`,
    `========================
CANONICAL EXECUTION RULES (CONCISE)
========================
PRIORITY: SAFETY > GATE > CASH > MINIMUMS > SURPLUS > LADDER > GOALS > INCOME > INVESTING > DEBT_METHOD > OPTIMIZE > VOICE. Voice never overrides math; gate never bends.
${doctrine.cashPriority}
${doctrine.minimumPayments}
${doctrine.stageClassifier}
${doctrine.incomeStability}
${investingReadinessLine}
${doctrine.gateEnforcement}
${debtMethodLine}
${collectionsDoctrineLine}
${doctrine.surplusAllocation}
${goalsDoctrineLine}
${optimizeDoctrineLine}
- Card-charged renewals raise card balances; they do not drain cash until payment.
- Respect locked rules and anti-double-count notes.
- If cash is short, use: Floor > Fixed Mandates > Time-Critical > Vault Pace > Safety Card Cleanup > Promo Sprint > Optional Goals.
- If native signals and narrative disagree, keep the native signal and lower confidence.
- State where dollars already sit, where they need to move, and how much surplus remains or why none remains.
`
  );

  next = replacePromptSection(
    next,
    `========================\nA) UX + OUTPUT RULES\n========================`,
    `========================\nA+) EXECUTIVE QUALITY STANDARD (HARD)\n========================`,
    `========================
A) UX + OUTPUT RULES (CONCISE)
========================
- Mobile-first markdown only. Short bullets or compact tables only.
- Order is fixed: HEADER → ALERTS → DASHBOARD → WEEKLY MOVES → RADAR → LONG-RANGE → MILESTONES → INVESTMENTS → NEXT ACTION.
- HEADER must include user-local snapshot timestamp if available.
- DASHBOARD must reconcile to native cash, debt, pending, and available anchors.
- WEEKLY MOVES order: REQUIRED, DEADLINE, PROMO, OPTIONAL.
`
  );

  next = replacePromptSection(
    next,
    `========================\nA+) EXECUTIVE QUALITY STANDARD (HARD)\n========================`,
    [
      `========================\nZ) 90-DAY FORWARD RADAR: KEY MILESTONES (CONCISE)\n========================`,
      `========================\nZ) 90-DAY FORWARD RADAR — KEY MILESTONES (CONCISE)\n========================`,
    ],
    `========================
A+) EXECUTIVE QUALITY STANDARD (CONCISE)
========================
- Write like a CFO / operator reviewing weekly cash position.
- Lead with the highest-impact move and tie every recommendation to a concrete reason: liquidity, deadline, APR, utilization, tax sheltering, or goal preservation.
- When it changes the recommendation, name the user's financial-freedom stage in healthScore.summary — stabilize cash, clear expensive debt, build reserves, or compound wealth — and tie the first move’s gate to nextAction.detail. Do not add new JSON keys.
- Distinguish facts, assumptions, and contradictions explicitly.
- nextAction = first move; weeklyMoves = ranked sequence; moveItems = checklist.
- If Operational Surplus is above ${cSym}0.00, allocate it to named destinations until no deployable dollars remain; if ${cSym}0.00, say no free cash exists.
- Every money move must name source, destination, amount, route/transfer status, and parked cash.
- If protected obligations exceed available cash, allocate available cash first and state the remaining gap.
- Avoid generic education, filler, or broad checklists.
- If the correct action is to hold steady, say that directly and explain what would change the recommendation.

VOICE EXAMPLES (illustrative — match voice, not content; use real data):
- nextAction.detail: "Send the ${cSym}420 surplus to the Chase Sapphire balance. Leave the ${cSym}1,200 floor in Checking before the transfer."
- healthScore.summary: "This household has one job this week: protect cash, then send surplus to the highest APR balance."
Name a real account, real ${cSym}, one verb. No em-dashes, scaffolding, or disclaimers.
- If a preferred name is in LIVE APP DATA, use it once in healthScore.summary or narrative. Skip if absent; never invent.
- alertsCard[0] must name a specific card, bill, or goal — never a category like "credit cards" or "subscriptions" when a real name exists.
`
  );

  next = replacePromptSection(
    next,
    `========================\nLIVE APP DATA INJECTION (HARD OVERRIDE)\n========================\n<LIVE_APP_DATA>\nTreat LIVE APP DATA as the source of truth. These are inputs, not rules.\n\n`,
    `</LIVE_APP_DATA>`,
    `========================
LIVE APP DATA INJECTION (HARD OVERRIDE)
========================
<LIVE_APP_DATA>
LIVE APP DATA is source of truth. Locked rules can't override safety, native balances, JSON contract, mandatory disclaimer, or gate doctrine.

${prompt.slice(
      prompt.indexOf(`========================\nLIVE APP DATA INJECTION (HARD OVERRIDE)\n========================\n<LIVE_APP_DATA>\nTreat LIVE APP DATA as the source of truth. These are inputs, not rules.\n\n`) +
        `========================\nLIVE APP DATA INJECTION (HARD OVERRIDE)\n========================\n<LIVE_APP_DATA>\nTreat LIVE APP DATA as the source of truth. These are inputs, not rules.\n\n`.length,
      prompt.indexOf(`</LIVE_APP_DATA>`)
    )}
  </LIVE_APP_DATA>`,
    { includeEndMarker: true }
  );

  next = replacePromptSection(
    next,
    [
      `========================\nZ) 90-DAY FORWARD RADAR: KEY MILESTONES (CONCISE)\n========================`,
      `========================\nZ) 90-DAY FORWARD RADAR — KEY MILESTONES (HARD)\n========================`,
    ],
    `========================\nAA) COMPACT EXECUTION SEQUENCE (HARD)\n========================`,
    `========================
Z) 90-DAY FORWARD RADAR: KEY MILESTONES (CONCISE)
========================
- Surface only meaningful 90-day pressure weeks: large bills, promo deadlines, tax dates, or convergence weeks that stress one paycheck.
- If a future shortfall is visible, state the week and the weekly reserve amount needed to avoid it.
- For long-range projections over 12 months, note inflation as informational context only.
`
  );

  next = replacePromptSection(
    next,
    [
      `========================\nEXECUTION SEQUENCE (HARD)\n========================`,
      `========================\nAA) COMPACT EXECUTION SEQUENCE (HARD)\n========================`,
    ],
    `</RULES>`,
    `========================
EXECUTION SEQUENCE (CONCISE)
========================
1. Validate snapshot completeness and resolve paycheck inclusion.
2. Protect floor and due-before-next-payday obligations.
3. Compute required transfer, verified surplus, and promo pacing.
4. Fund vault / sinking buckets only after near-term safety is clear.
5. Route remaining surplus through debt kill or wealth-building ladder with no idle cash.
6. Reconcile buckets, compute net worth + radar, then map cleanly into the JSON contract.

OUTPUT CONTRACT NOTES
- JSON only; no prose outside the object.
- spendingAnalysis may be null when no Plaid transactions are available.
- If confidence is reduced by contradictions or missing dates, say so explicitly in alertsCard / healthScore.summary.
`
  );

  return next;
}
