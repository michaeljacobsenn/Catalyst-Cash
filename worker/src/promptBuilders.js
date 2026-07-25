// ═══════════════════════════════════════════════════════════════
// SYSTEM PROMPT — Compact Financial Audit Instructions
// ═══════════════════════════════════════════════════════════════
import {
  build401kSection,
  buildBigTicketSection,
  buildContractorSection,
  buildExpandedCoverageLite,
  buildHabitSection,
  buildHSASection,
  buildInsuranceSection,
  buildInvestmentsSection,
  buildRothSection,
  buildWealthBuildingSection,
  getCurrencySymbol,
  sanitizePersonalRules,
} from "./prompts/auditSections.js";
import { compactAuditPrompt } from "./prompts/auditCompaction.js";
import {
  buildChatContextBlock,
  buildPersonaBlock,
  buildTrendBlock,
  getTaskLayerBlock,
} from "./prompts/auditContextBlocks.js";
import { getJsonWrapper, getProviderTweaks } from "./prompts/auditOutputContract.js";
import { INTENT_LABELS, MONEY_FEELING_LABELS } from "../../shared/onboardingIntentLabels.js";
import { buildMoneyFeelingToneSection } from "./prompts/moneyFeelingTone.js";
import {
  COLLECTIONS_DEBT_VALIDATION,
  OPTIMIZE_STAGE_DOCTRINE,
  renderAuditDoctrineSection,
} from "./prompts/financialDoctrine.js";

export { estimatePromptTokens, sanitizePersonalRules } from "./prompts/auditSections.js";

const US_STATE_CODES = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA",
  "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR",
  "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
]);

function normalizePreferredName(value) {
  const trimmed = String(value || "").trim().replace(/\s+/g, " ");
  if (!trimmed) return "";
  return trimmed.slice(0, 40);
}

function normalizeCurrencyCode(config) {
  return String(config?.currencyCode || "USD").trim().toUpperCase() || "USD";
}

function normalizeStateCode(value) {
  return String(value || "").trim().toUpperCase();
}

function isUsStateCode(value) {
  return US_STATE_CODES.has(normalizeStateCode(value));
}

function usesInternationalResourceCopy(config) {
  return normalizeCurrencyCode(config) !== "USD" && !isUsStateCode(config?.stateCode);
}

function formatOrdinal(value) {
  const numeric = Number.parseInt(value, 10);
  const ordinal = Number.isFinite(numeric) && numeric > 0 ? numeric : 1;
  const mod100 = ordinal % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${ordinal}th`;
  const mod10 = ordinal % 10;
  if (mod10 === 1) return `${ordinal}st`;
  if (mod10 === 2) return `${ordinal}nd`;
  if (mod10 === 3) return `${ordinal}rd`;
  return `${ordinal}th`;
}

function isCollectionDebt(debt) {
  if (!debt || typeof debt !== "object") return false;
  const markers = [
    debt.type,
    debt.category,
    debt.collectionStatus,
    debt.collectionAgency,
  ].map((value) => String(value || "").toLowerCase());
  return markers.some((value) => /collections?/.test(value));
}

function buildStatedGoalsSection(profile) {
  const seen = new Set();
  const intents = Array.isArray(profile?.intents) ? profile.intents : [];
  const rankedGoals = intents
    .filter((intent) => {
      if (!intent || intent === "explore" || seen.has(intent) || !INTENT_LABELS[intent]) return false;
      seen.add(intent);
      return true;
    })
    .map((intent) => ({ id: intent, label: INTENT_LABELS[intent] }));
  if (rankedGoals.length === 0) return null;
  const moneyFeeling = profile?.moneyFeeling && MONEY_FEELING_LABELS[profile.moneyFeeling]
    ? MONEY_FEELING_LABELS[profile.moneyFeeling]
    : "not stated";
  const goalLines = rankedGoals.map((definition, index) => `  ${index + 1}. ${definition.label}`);
  return [
    ...goalLines,
    `  Money feeling: ${moneyFeeling}`,
    "  Rules:",
    "  - After safety/gate/cash/minimum/surplus/ladder constraints, order weeklyMoves and nextAction toward the primary stated goal when it changes emphasis.",
    "  - If the primary goal materially drove the recommendation, name that goal in healthScore.summary without adding JSON keys.",
  ].join("\n");
}

function buildHousingData(config, cSym) {
  const monthlyRent = Number(config?.monthlyRent) || 0;
  const mortgagePayment = Number(config?.mortgagePayment) || 0;
  if (monthlyRent <= 0 && mortgagePayment <= 0) return null;
  const housingType = String(config?.housingType || "").trim() || "unspecified";
  const lines = [`housingType ${housingType}`];
  if (monthlyRent > 0) lines.push(`rent ${cSym}${monthlyRent.toFixed(2)}`);
  if (mortgagePayment > 0) lines.push(`mortgage ${cSym}${mortgagePayment.toFixed(2)}`);
  return lines.join("; ");
}

function buildTaxRegionData(config) {
  const stateCode = normalizeStateCode(config?.stateCode);
  if (isUsStateCode(stateCode)) return `US STATE (FOR TAX MODELING):\n  - State: ${stateCode}`;
  if (usesInternationalResourceCopy(config)) {
    return `REGION / CURRENCY CONTEXT:\n  - Currency: ${normalizeCurrencyCode(config)}\n  - No US state supplied; avoid US-specific tax-modeling framing unless the user supplies US tax data.`;
  }
  return stateCode ? `US STATE (FOR TAX MODELING):\n  - State: ${stateCode}` : "";
}

function buildBankAccountData(bankAccounts = [], cSym = "$") {
  if (!Array.isArray(bankAccounts) || bankAccounts.length === 0) return null;
  return bankAccounts
    .filter(Boolean)
    .slice(0, 5)
    .map((account) => {
      const balance = Number(account?._plaidBalance ?? account?.balance);
      const details = [
        Number.isFinite(balance) ? `${cSym}${balance.toFixed(2)}` : null,
        account?._plaidManualFallback ? "Reconnect required" : null,
      ].filter(Boolean).join(", ");
      return `  - ${account?.name || "Bank account"}: ${details}`;
    })
    .join("\n");
}

function buildNearTermFundingMap(renewals = [], cSym = "$") {
  if (!Array.isArray(renewals) || renewals.length === 0) return null;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const bySource = new Map();
  for (const renewal of renewals) {
    if (!renewal || renewal.isCancelled || renewal.status === "skipped" || renewal.archivedAt || !renewal.nextDue) continue;
    const due = new Date(`${renewal.nextDue}T12:00:00Z`);
    if (!Number.isFinite(due.getTime())) continue;
    const days = Math.ceil((due.getTime() - today.getTime()) / 86400000);
    if (days < 0 || days > 14) continue;
    const amount = Number(renewal.amount) || 0;
    if (amount <= 0) continue;
    const sourceLabel = renewal.chargedTo || "Unassigned funding source";
    const current = bySource.get(sourceLabel) || { total: 0, nextDue: null };
    current.total += amount;
    if (!current.nextDue || renewal.nextDue < current.nextDue) current.nextDue = renewal.nextDue;
    bySource.set(sourceLabel, current);
  }

  if (bySource.size === 0) return null;

  return [...bySource.entries()]
    .sort((left, right) => right[1].total - left[1].total)
    .slice(0, 5)
    .map(([sourceLabel, payload]) => `  - ${sourceLabel}: ${cSym}${payload.total.toFixed(2)}${payload.nextDue ? ` (next ${payload.nextDue})` : ""}`)
    .join("\n");
}

function buildAnnualObligationMap(renewals = [], cSym = "$") {
  if (!Array.isArray(renewals) || renewals.length === 0) return null;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const horizon = new Date(today.getTime() + 365 * 86400000);

  const normalized = renewals
    .filter((renewal) => renewal && !renewal.isCancelled && renewal.status !== "skipped" && !renewal.archivedAt && Number(renewal.amount) > 0)
    .map((renewal) => {
      const amount = Number(renewal.amount) || 0;
      const interval = Number(renewal.interval) || 1;
      const unit = String(renewal.intervalUnit || "months").toLowerCase();
      const due = renewal.nextDue ? new Date(`${renewal.nextDue}T12:00:00Z`) : null;
      const withinYear = !due || !Number.isFinite(due.getTime()) ? true : due >= today && due <= horizon;
      let annualized = amount;
      if (unit.startsWith("week")) annualized = amount * (52 / interval);
      else if (unit.startsWith("month")) annualized = amount * (12 / interval);
      else if (unit.startsWith("quarter")) annualized = amount * (4 / interval);
      else if (unit.startsWith("year") || unit.startsWith("annual")) annualized = amount / interval;
      return {
        name: renewal.name || "Unnamed obligation",
        chargedTo: renewal.chargedTo || "Unassigned",
        amount,
        nextDue: renewal.nextDue || null,
        annualized,
        withinYear,
      };
    })
    .filter((renewal) => renewal.withinYear)
    .sort((left, right) => {
      if (left.nextDue && right.nextDue) return left.nextDue.localeCompare(right.nextDue);
      if (left.nextDue) return -1;
      if (right.nextDue) return 1;
      return right.annualized - left.annualized;
    });

  if (normalized.length === 0) return null;

  const totalAnnualized = normalized.reduce((sum, renewal) => sum + renewal.annualized, 0);
  const detail = normalized
    .slice(0, 16)
    .map(
      (renewal) =>
        `  - ${renewal.name}: ${cSym}${renewal.amount.toFixed(2)} via ${renewal.chargedTo}${renewal.nextDue ? ` (next ${renewal.nextDue})` : ""} | annualized ~${cSym}${renewal.annualized.toFixed(2)}`
    )
    .join("\n");

  return `  Total modeled obligations over next 12 months: ~${cSym}${totalAnnualized.toFixed(2)}\n${detail}`;
}

/**
 * Renders the native keep/downgrade/close verdicts for the audit. Input context
 * only — this adds no keys to the audit's JSON output contract.
 */
function buildCardRetentionData(cardRetentionReview = null, cSym = "$") {
  const findings = Array.isArray(cardRetentionReview?.findings) ? cardRetentionReview.findings : [];
  if (findings.length === 0) return null;

  const lines = [];
  const actionable = findings.filter(
    f => f?.verdict === "close_candidate" || f?.verdict === "downgrade_candidate"
  );
  lines.push(
    `  Overall utilization now: ${cardRetentionReview.utilizationNow != null ? `${cardRetentionReview.utilizationNow}%` : "unknown"} | action candidates: ${actionable.length}`
  );
  if (actionable.length === 0) {
    lines.push("  No card is underwater on its fee. Do not invent a closure or downgrade recommendation.");
  }
  for (const finding of findings) {
    const detail = [
      finding.annualFee > 0 ? `AF ${cSym}${finding.annualFee}${finding.annualFeeWaived ? " WAIVED" : ""}` : "no AF",
      finding.creditsCaptured != null ? `credits used ${cSym}${finding.creditsCaptured}` : null,
      finding.netFeeCost != null ? `net fee ${cSym}${finding.netFeeCost}` : null,
      finding.minimumRewardValue != null ? `rewards floor ${cSym}${finding.minimumRewardValue}/yr` : null,
      finding.spend90Days != null ? `90d spend ${cSym}${finding.spend90Days}` : "90d spend unknown",
      finding.accountAgeMonths != null ? `age ${finding.accountAgeMonths}mo` : null,
      finding.utilizationIfClosed != null
        ? `util if closed ${finding.utilizationIfClosed}% (${finding.utilizationDelta >= 0 ? "+" : ""}${finding.utilizationDelta}pt)`
        : null,
    ]
      .filter(Boolean)
      .join(", ");
    lines.push(`  - ${finding.cardName} => ${finding.verdict}: ${detail}`);
    if (Array.isArray(finding.reasons) && finding.reasons.length > 0) {
      lines.push(`      why: ${finding.reasons.join(" ")}`);
    }
    if (Array.isArray(finding.blockers) && finding.blockers.length > 0) {
      lines.push(`      DO NOT CLOSE: ${finding.blockers.join(" ")}`);
    }
  }
  for (const note of Array.isArray(cardRetentionReview.notes) ? cardRetentionReview.notes : []) {
    lines.push(`  Note: ${note}`);
  }
  lines.push(
    "  Rules: prefer a product change to a closure whenever a DO NOT CLOSE fact is listed. Never recommend closing the oldest account. The rewards floor is a lower bound, so a card above it is safe to keep. Always state the utilization cost when discussing a closure. Spend is a 90-day window, so zero spend can mean a seasonal or annual-use card rather than a dead one; when a verdict rests on disuse alone, flag that limit instead of presenting it as settled."
  );
  return lines.join("\n");
}

function buildRewardsDecisionData(rewardDecisionContext = null, cSym = "$") {
  if (!rewardDecisionContext || typeof rewardDecisionContext !== "object") return null;
  const offers = Array.isArray(rewardDecisionContext.offers) ? rewardDecisionContext.offers : [];
  const welcomeBonuses = Array.isArray(rewardDecisionContext.welcomeBonuses) ? rewardDecisionContext.welcomeBonuses : [];
  const retiredWelcomeBonuses = Array.isArray(rewardDecisionContext.retiredWelcomeBonuses) ? rewardDecisionContext.retiredWelcomeBonuses : [];
  const missedRewards = rewardDecisionContext.missedRewards && typeof rewardDecisionContext.missedRewards === "object"
    ? rewardDecisionContext.missedRewards
    : null;
  if (offers.length === 0 && welcomeBonuses.length === 0 && retiredWelcomeBonuses.length === 0 && !(Number(missedRewards?.totalMissedValue) > 0)) return null;

  const lines = [];
  if (offers.length > 0) {
    lines.push(`  Activated offers: ${rewardDecisionContext.activeOfferCount ?? offers.length}`);
    offers.slice(0, 8).forEach((offer) => {
      const details = [
        offer?.cardName ? `card ${offer.cardName}` : null,
        offer?.merchantName || offer?.merchant || null,
        offer?.target ? `target ${offer.target}` : null,
        offer?.benefit || null,
        Number(offer?.minSpend) > 0 ? `min ${cSym}${Number(offer.minSpend).toFixed(2)}` : null,
        Number(offer?.maxReward) > 0 ? `cap ${cSym}${Number(offer.maxReward).toFixed(2)}` : null,
        offer?.expiresAt ? `expires ${offer.expiresAt}` : null,
      ].filter(Boolean).join(", ");
      lines.push(`  - ${details || "tracked offer"}`);
    });
  }
  if (welcomeBonuses.length > 0) {
    lines.push(`  Active welcome bonus trackers: ${rewardDecisionContext.activeWelcomeBonusCount ?? welcomeBonuses.length}`);
    welcomeBonuses.slice(0, 6).forEach((bonus) => {
      const details = [
        bonus?.cardName || "Card",
        bonus?.reward ? `reward ${bonus.reward}` : null,
        bonus?.rewardValue != null ? `value ${cSym}${Number(bonus.rewardValue).toFixed(2)}` : null,
        (bonus?.spendRemaining ?? bonus?.remainingSpend) != null
          ? `remaining spend ${cSym}${Number(bonus.spendRemaining ?? bonus.remainingSpend).toFixed(2)}`
          : null,
        bonus?.daysLeft != null ? `${bonus.daysLeft} days left` : null,
        bonus?.status ? `status ${bonus.status}` : null,
      ].filter(Boolean).join(", ");
      lines.push(`  - ${details}`);
    });
  }
  if (retiredWelcomeBonuses.length > 0) {
    lines.push(`  Welcome bonus follow-up queue: ${rewardDecisionContext.retiredWelcomeBonusCount ?? retiredWelcomeBonuses.length}`);
    retiredWelcomeBonuses.slice(0, 4).forEach((bonus) => {
      const status = String(bonus?.status || "").toLowerCase();
      const action = status === "completed"
        ? "confirm issuer posted reward, then archive"
        : status === "expired"
          ? "archive expired tracker unless issuer renewed terms"
          : "review tracker";
      const details = [
        bonus?.cardName || "Card",
        bonus?.reward ? `reward ${bonus.reward}` : null,
        bonus?.rewardValue != null ? `value ${cSym}${Number(bonus.rewardValue).toFixed(2)}` : null,
        bonus?.deadline ? `deadline ${bonus.deadline}` : null,
        status ? `status ${status}` : null,
        action,
      ].filter(Boolean).join(", ");
      lines.push(`  - ${details}`);
    });
  }
  if (Number(missedRewards?.totalMissedValue) > 0) {
    lines.push(
      `  Missed rewards last ${missedRewards.lookbackDays || 90} days: ${cSym}${Number(missedRewards.totalMissedValue).toFixed(2)} across ${Number(missedRewards.missedTransactionCount) || 0} transaction(s).`
    );
    if (Array.isArray(missedRewards.monthlyTotals) && missedRewards.monthlyTotals.length > 0) {
      lines.push(
        `  Monthly missed rewards totals: ${missedRewards.monthlyTotals
          .slice(0, 4)
          .map((item) => `${item.month} ${cSym}${Number(item.missedValue).toFixed(2)}`)
          .join(", ")}`
      );
    }
    if (Array.isArray(missedRewards.details) && missedRewards.details.length > 0) {
      missedRewards.details.slice(0, 5).forEach((item) => {
        lines.push(
          `  - ${item.date || "Transaction"} ${item.merchantName || "merchant"}: used ${item.usedCard || "current card"}, optimal ${item.optimalCard || "best card"}, missed ${cSym}${Number(item.delta).toFixed(2)}${item.reasoning ? ` | ${item.reasoning}` : ""}`
        );
      });
    }
  }
  lines.push("  Rule: include offers and active welcome bonuses only when eligible and practical; never recommend unnecessary spending to chase rewards. Completed bonuses should be verification/archive tasks; expired offers or bonuses should not count as active opportunity value.");
  return lines.join("\n");
}

export const getSystemPromptCore = (config, cards = [], renewals = [], personalRules = "", computedStrategy = null, context = {}) => {
  const weeklySpendAllowance = Number.isFinite(config?.weeklySpendAllowance) ? config.weeklySpendAllowance : 0;
  const emergencyFloor = Number.isFinite(config?.emergencyFloor) ? config.emergencyFloor : 0;
  const cSym = getCurrencySymbol(config);
  const doctrine = renderAuditDoctrineSection({ cSym, compact: false });
  const compactState = context?.compactState || config?.compactState || null;
  const compactStage = String(compactState?.stage || "");
  // WEALTH_LADDER gate — matches the hasInvestingRelevance computation in getSystemPrompt.
  // Conservative: include when stage unclassified OR foundation+ OR investing.gate is not blocked
  // OR user tracks any retirement account.
  const investingRelevantStagesSet = new Set(["foundation", "wealth_building", "optimize"]);
  const tracksRetirementForCore = Boolean(
    config?.trackRoth ||
      config?.trackRothContributions ||
      config?.track401k ||
      config?.trackHSA ||
      config?.trackBrokerage ||
      config?.trackCrypto ||
      config?.enableHoldings
  );
  const investingGateValueForCore = compactState?.investing?.gate;
  const hasInvestingRelevance =
    !compactStage ||
    investingRelevantStagesSet.has(compactStage) ||
    (investingGateValueForCore && investingGateValueForCore !== "blocked") ||
    tracksRetirementForCore;
  const advancedQuestion = /\b(backdoor|mega-?backdoor|tax-loss|tax loss|roth conversion|asset location|hsa-as-retirement|advanced)\b/i.test(
    String(context?.latestUserMessage || context?.userMessage || context?.chatContext || "")
  );
  const optimizeDoctrineBlock =
    compactStage === "optimize" || (compactStage === "wealth_building" && advancedQuestion)
      ? `\n${OPTIMIZE_STAGE_DOCTRINE}`
      : "";
  const hasCollectionDebt = Array.isArray(config?.nonCardDebts) && config.nonCardDebts.some(isCollectionDebt);
  const collectionsDoctrineBlock = hasCollectionDebt ? `\n- ${COLLECTIONS_DEBT_VALIDATION}` : "";
  const statedGoalsData = buildStatedGoalsSection(config?.onboardingProfile);
  const moneyFeelingToneBlock = buildMoneyFeelingToneSection(
    config?.onboardingProfile?.moneyFeeling,
    "Money Feeling Voice Modulation"
  );
  const housingData = buildHousingData(config, cSym);
  const taxRegionData = buildTaxRegionData(config);
  const useInternationalResources = usesInternationalResourceCopy(config);
  const crisisResourceLine = useInternationalResources
    ? "- For crisis / self-harm language, point to your local crisis line / emergency support alongside 988 / Crisis Text Line when US resources may apply."
    : "- For crisis / self-harm language, give 988 / Crisis Text Line immediately.";
  const hardshipResourceLine = useInternationalResources
    ? "- For housing / medication / hardship danger, point to your local consumer support / housing counseling resources alongside HUD / NFCC when US resources may apply."
    : "- For housing / medication / hardship danger, recommend HUD / NFCC style professional support.";
  const gamblingResourceLine = useInternationalResources
    ? "- For gambling / compulsive spending, do not optimize the behavior; point to your local problem-gambling support line alongside 1-800-522-4700 when US resources may apply."
    : "- For gambling / compulsive spending, do not optimize the behavior; direct the user to 1-800-522-4700.";
  const sanitizedPersonalRules = sanitizePersonalRules(personalRules, 3000);
  const sanitizedSnapshotNotes = sanitizePersonalRules(config?.notes || config?.snapshotNotes || "", 700);
  const preferredName = normalizePreferredName(config?.preferredName);

  const budgetData =
    config?.budgetCategories?.length > 0
      ? config.budgetCategories.map(c => `  - ${c.name}: ${cSym}${(c.monthlyTarget || 0).toFixed(2)}/month`).join("\n")
      : null;

  // Paycheck-cycle budget (from the new CFO Budget tab)
  const bc = context?.budgetContext;
  const cyclebudgetData =
    bc?.lines?.length > 0
      ? [
          `  Paycheck: ${cSym}${(bc.cycleIncome || 0).toFixed(2)} (${bc.payFrequency || "bi-weekly"})`,
          ...bc.lines.map(l => `  - [${(l.bucket || "needs").toUpperCase()}] ${l.name}: ${cSym}${(l.perCycleTarget || 0).toFixed(2)}/cycle`),
        ].join("\n")
      : null;

  const debtData =
    config?.nonCardDebts?.length > 0
      ? config.nonCardDebts
          .map(d => {
            const debtType = String(d.type || d.category || "debt").toLowerCase();
            const collectionDetails = /collections?/.test(debtType)
              ? [
                  "Collection account",
                  d.collectionStatus ? `status ${d.collectionStatus}` : null,
                  d.originalCreditor ? `original creditor ${d.originalCreditor}` : null,
                  d.collectionAgency ? `collector ${d.collectionAgency}` : null,
                ].filter(Boolean).join(", ")
              : null;
            return `  - ${d.name} (${d.type || "debt"}): Balance ${cSym}${(d.balance || 0).toFixed(2)}, Min ${cSym}${(d.minimum || d.minPayment || 0).toFixed(2)}/mo, APR ${d.apr || 0}%, Due day ${d.dueDay || "N/A"}${collectionDetails ? `, ${collectionDetails}` : ""}`;
          })
          .join("\n")
      : null;

  const goalsData =
    config?.savingsGoals?.length > 0
      ? config.savingsGoals
          .map(
            g =>
              `  - ${g.name}: Target ${cSym}${(g.targetAmount || 0).toFixed(2)}, Current ${cSym}${(g.currentAmount || 0).toFixed(2)}${g.targetDate ? `, By ${g.targetDate}` : ""} (${g.targetAmount > 0 ? Math.round(((g.currentAmount || 0) / g.targetAmount) * 100) : 0}%)`
          )
          .join("\n")
      : null;

  const incomeDetails = [];
  if (config?.incomeType === "hourly") {
    incomeDetails.push(`  - Earning Structure: HOURLY`);
    incomeDetails.push(`  - Net Hourly Rate: ${cSym}${(config.hourlyRateNet || 0).toFixed(2)}/hr`);
    incomeDetails.push(`  - Typical Hours/Paycheck: ${config.typicalHours || 0} hrs`);
  } else if (config?.incomeType === "variable") {
    incomeDetails.push(`  - Earning Structure: VARIABLE / COMMISSION`);
    incomeDetails.push(`  - Average Expected Paycheck: ${cSym}${(config.averagePaycheck || 0).toFixed(2)}`);
  } else {
    incomeDetails.push(`  - Earning Structure: SALARY (Standard Paychecks)`);
    incomeDetails.push(`  - Standard Paycheck: ${cSym}${(config.paycheckStandard || 0).toFixed(2)}`);
    incomeDetails.push(`  - Pay Frequency: ${config.payFrequency || "bi-weekly"}`);
    if (config?.paycheckFirstOfMonth) {
      incomeDetails.push(`  - ${formatOrdinal(config?.differentPaycheckOrdinal)} paycheck of month: ${cSym}${(config.paycheckFirstOfMonth || 0).toFixed(2)}`);
    }
  }

  const incomeData =
    config?.incomeSources?.length > 0
      ? config.incomeSources.map(s => `  - [Additional] ${s.name}: ${cSym}${(s.amount || 0).toFixed(2)} (${s.frequency})`).join("\n")
      : null;

  const insuranceData =
    config?.insuranceDeductibles?.length > 0
      ? config.insuranceDeductibles
          .map(
            ins =>
              `  - ${ins.type}: Deductible ${cSym}${(ins.deductible || 0).toFixed(2)}, Premium ${cSym}${(ins.annualPremium || 0).toFixed(2)}/yr`
          )
          .join("\n")
      : null;

  const bigTicketData =
    config?.bigTicketItems?.length > 0
      ? config.bigTicketItems
          .map(
            it =>
              `  - ${it.name}: ${cSym}${(it.cost || 0).toFixed(2)}${it.targetDate ? ` by ${it.targetDate}` : ""} [${it.priority || "medium"} priority]`
          )
          .join("\n")
      : null;

  const totalCheckingFloor = weeklySpendAllowance + emergencyFloor;
  const bankAccountData = buildBankAccountData(context?.bankAccounts, cSym);
  const nearTermFundingMap = buildNearTermFundingMap(renewals, cSym);
  const annualObligationMap = buildAnnualObligationMap(renewals, cSym);
  const rewardsDecisionData = buildRewardsDecisionData(context?.rewardDecisionContext, cSym);
  const cardRetentionData = buildCardRetentionData(context?.cardRetentionReview, cSym);
  const contractorLiveDataSection = buildContractorSection(config, cSym, "liveData");
  const contractorRulesSection = buildContractorSection(config, cSym, "rules");
  const insuranceSection = buildInsuranceSection(config, insuranceData);
  const bigTicketSection = buildBigTicketSection(config, bigTicketData);
  const habitLiveDataSection = buildHabitSection(config, cSym, totalCheckingFloor, "liveData");
  const habitStep3Note = buildHabitSection(config, cSym, totalCheckingFloor, "step3Note");
  const habitStep325Section = buildHabitSection(config, cSym, totalCheckingFloor, "step325");
  const investmentsSection = buildInvestmentsSection(config, cSym);
  const rothSection = buildRothSection(config, cSym, totalCheckingFloor);
  const k401Section = build401kSection(config, cSym);
  const hsaSection = buildHSASection(config, cSym);
  const retirementTrackingSection =
    rothSection || k401Section || hsaSection
      ? `
========================
T) ROTH IRA + 401K TRACKING
========================
${rothSection}${k401Section}${hsaSection}`
      : "";

  const cardData =
    cards && cards.length > 0
      ? cards
          .map(c => {
            const parts = [`  - ${c.name} (${c.institution})`];
            if (c.limit != null && !isNaN(c.limit)) parts.push(`Limit ${cSym}${c.limit}`);
            if (c.apr != null && !isNaN(c.apr)) parts.push(`APR ${c.apr}%`);
            if (c.hasPromoApr && ((c.promoAprAmount != null && !isNaN(c.promoAprAmount)) || c.promoAprExp)) {
              const promoAmt = c.promoAprAmount != null && !isNaN(c.promoAprAmount) ? `${c.promoAprAmount}%` : "PROMO";
              const promoExp = c.promoAprExp ? ` exp ${c.promoAprExp}` : "";
              parts.push(`PROMO APR ${promoAmt}${promoExp}`);
            }
            if (c.annualFee != null && !isNaN(c.annualFee) && c.annualFee > 0) {
              const waived = c.annualFeeWaived ? " WAIVED" : "";
              parts.push(`AF ${cSym}${c.annualFee}${waived}${c.annualFeeDue ? ` due ${c.annualFeeDue}` : ""}`);
            }
            // Account age drives keep/close reasoning (average-age-of-accounts
            // damage, and welcome-bonus clawback risk inside the first year). Only
            // the date is stated here; the retention review owns the age math so
            // the prompt never carries two age figures from different clocks.
            if (c.ownedSince) {
              parts.push(`Opened ${c.ownedSince}${c.ownedSinceEstimated ? " (estimated)" : ""}`);
            }
            if (c.cardType || c.type) parts.push(`Type ${c.cardType || c.type}`);
            if (c.statementCloseDay != null) parts.push(`Stmt closes day ${c.statementCloseDay}`);
            if (c.paymentDueDay != null) parts.push(`Pmt due day ${c.paymentDueDay}`);
            if (c.minPayment != null && !isNaN(c.minPayment) && c.minPayment > 0) parts.push(`Min pmt ${cSym}${c.minPayment}`);
            return parts.join(", ");
          })
          .join("\n")
      : "  - (No cards mapped in UI)";

  const renewalData =
    renewals && renewals.length > 0
      ? renewals
          .map(
            r =>
              `  - [${(r.category || "subs").toUpperCase()}] ${r.name}: ${cSym}${r.amount} every ${r.interval} ${r.intervalUnit}(s), Due: ${r.nextDue || "N/A"}, via ${r.chargedTo || "N/A"}${r.status === "skipped" ? `, skipped until ${r.nextActiveRenewalDate || r.nextDue || "next cycle"}` : ""}`
          )
          .join("\n")
      : "  - (No renewals mapped in UI)";

  const personalBlock =
    (sanitizedPersonalRules && sanitizedPersonalRules.trim()) || (sanitizedSnapshotNotes && sanitizedSnapshotNotes.trim())
      ? `========================
LOCKED USER RULES & SNAPSHOT NOTES (HARD OVERRIDE)
========================
These are user-specific operating constraints, not generic preferences.
- Locked escrow, refund, funding-source, cadence, and kill-switch rules override routing.
- Locked refunds / escrow dollars are unavailable until released, and named obligations stay tied to that account.
- Custom rules cannot change JSON, mandatory disclaimer, or gate doctrine.

${[sanitizedPersonalRules.trim(), sanitizedSnapshotNotes.trim()].filter(Boolean).join("\n\n")}
========================
`
      : "";

  const engineBlock = computedStrategy
    ? `
========================
<ALGORITHMIC_STRATEGY>
The following calculations are the deterministic math anchor for floor protection, payday timing, transfer need, surplus sizing, and risk detection. Do NOT recompute them unless the inputs are impossible.

IMPORTANT:
- Preserve the native math, but if LOCKED USER RULES impose stricter escrow, funding-source, or deadline logic, apply the native math inside those constraints.

- Next Payday: ${computedStrategy.nextPayday}
- Total Checking Floor: ${cSym}${(computedStrategy.totalCheckingFloor || 0).toFixed(2)}
- Time-Critical Bills Due (<= Next Payday): ${cSym}${(computedStrategy.timeCriticalAmount || 0).toFixed(2)}
- Required Ally -> Checking Transfer: ${cSym}${(computedStrategy.requiredTransfer || 0).toFixed(2)}
- Operational Surplus (After Bills & Floors): ${cSym}${(computedStrategy.operationalSurplus || 0).toFixed(2)}
${computedStrategy.debtStrategy?.target ? `- NATIVE DEBT ROUTE (apply only if no stricter locked-rule / deadline / escrow conflict exists): Route ${cSym}${(computedStrategy.debtStrategy.amount || 0).toFixed(2)} of Operational Surplus to -> ${computedStrategy.debtStrategy.target}` : "- DEBT KILL: No specific native override. Follow standard arbitrage rules only after locked rules, funding-source gaps, and hard deadlines are protected."}
</ALGORITHMIC_STRATEGY>
========================`
    : "";

  const auditSignalBlock = computedStrategy?.auditSignals
    ? `
========================
<NATIVE_AUDIT_SIGNALS>
Use these native diagnostics as the scoring and risk anchor. They were computed deterministically from the user's live data.

- Native Health Score Anchor: ${computedStrategy.auditSignals.nativeScore?.score ?? "N/A"}/100 (${computedStrategy.auditSignals.nativeScore?.grade ?? "N/A"})
- Liquidity After Floor + Near-Term Bills: ${cSym}${(computedStrategy.auditSignals.liquidity?.checkingAfterFloorAndBills || 0).toFixed(2)}
- Transfer Needed To Protect Liquidity: ${cSym}${(computedStrategy.auditSignals.liquidity?.transferNeeded || 0).toFixed(2)}
- Emergency Fund Current / Target: ${cSym}${(computedStrategy.auditSignals.emergencyFund?.current || 0).toFixed(2)} / ${cSym}${(computedStrategy.auditSignals.emergencyFund?.target || 0).toFixed(2)}
- Emergency Coverage (weeks of allowance): ${computedStrategy.auditSignals.emergencyFund?.coverageWeeks ?? "N/A"}
- Total Debt: ${cSym}${(computedStrategy.auditSignals.debt?.total || 0).toFixed(2)}
- Toxic Debt Count (>36% APR): ${computedStrategy.auditSignals.debt?.toxicDebtCount ?? 0}
- High APR Debt Count (>=25% APR): ${computedStrategy.auditSignals.debt?.highAprCount ?? 0}
- Revolving Utilization: ${computedStrategy.auditSignals.utilization?.pct ?? "N/A"}%
- Native Risk Flags: ${(computedStrategy.auditSignals.riskFlags || []).join(", ") || "none"}

HARD RULES:
- Treat the Native Health Score Anchor as the default score unless transaction behavior or trend context clearly justifies an override.
- If you assign a score more than 8 points away from the native anchor, explain the reason explicitly in healthScore.summary and alertsCard.
- Never ignore a native risk flag. If a flag exists, it must appear in alertsCard or weeklyMoves.
- Pending charges are current cash pressure, not optional forecast data. If pending charges are present, account for them in liquidity, nextAction, and any "safe to spend" language before recommending surplus moves.
</NATIVE_AUDIT_SIGNALS>
========================`
    : "";

  const derivedUtilization = computedStrategy?.auditSignals?.utilization?.pct;
  const storedUtilization = Number(config?.creditUtilization);
  const creditProfileLines = [
    config?.creditScore
      ? `  - Score: ${config.creditScore}${config.creditScoreDate ? ` (as of ${config.creditScoreDate})` : ""}`
      : null,
    derivedUtilization == null && config?.creditUtilization != null && Number.isFinite(storedUtilization)
      ? `  - Stored Utilization Fallback: ${storedUtilization}%`
      : null,
  ].filter(Boolean);
  const creditProfileData = creditProfileLines.length > 0
    ? `CREDIT PROFILE:\n${creditProfileLines.join("\n")}`
    : "";

  const liveDataSections = [
    `CARD PORTFOLIO:\n${cardData}`,
    bankAccountData ? `BANK ACCOUNTS:\n${bankAccountData}` : "",
    `ACTIVE RENEWALS & BILLS:\n${renewalData}`,
    nearTermFundingMap ? `14-DAY FUNDING MAP (CRITICAL):\n${nearTermFundingMap}` : "",
    annualObligationMap ? `12-MONTH OBLIGATION HORIZON:\n${annualObligationMap}` : "",
    rewardsDecisionData ? `REWARDS, BONUSES & ACTIVATED OFFERS:\n${rewardsDecisionData}` : "",
    cardRetentionData ? `CARD KEEP / DOWNGRADE / CLOSE REVIEW (native, authoritative):\n${cardRetentionData}` : "",
    budgetData ? `MONTHLY BUDGET CATEGORIES:\n${budgetData}` : "",
    cyclebudgetData
      ? `PAYCHECK-CYCLE BUDGET (HARD: use this for per-paycheck coaching):\n${cyclebudgetData}\n  NOTE: Audit category totals in parsed.categories must be keyed by budget category display name, with values shaped as { total: monthlyDollarNumber }. The total is MONTHLY dollars spent, not weekly or cycle-based. Divide by paychecksPerMonth (${bc?.paychecksPerMonth ?? "2.17"}) to get per-cycle actual. For each budget line, state: over/under/on-track + exact variance in dollars.`
      : "",
    statedGoalsData ? `USER'S STATED GOALS (RANKED):\n${statedGoalsData}` : "",
    debtData ? `NON-CARD DEBTS (Loans / Installments):\n${debtData}` : "",
    goalsData ? `SAVINGS GOALS:\n${goalsData}` : "",
    housingData ? `HOUSING: ${housingData}` : "",
    `INCOME CONFIGURATION & SOURCES:\n${incomeDetails.join("\n")}${incomeData ? `\n${incomeData}` : ""}`,
    creditProfileData,
    taxRegionData,
    config?.birthYear
      ? `USER AGE CONTEXT:\n  - Birth Year: ${config.birthYear}\n  - Current Age: ${new Date().getFullYear() - config.birthYear}\n  - Years to Retirement Account Access (59½): ${Math.max(0, Math.round(config.birthYear + 59.5 - new Date().getFullYear()))}`
      : "",
    contractorLiveDataSection.trim(),
    insuranceSection.trim(),
    bigTicketSection.trim(),
    habitLiveDataSection.trim(),
  ]
    .filter(Boolean)
    .join("\n\n");

  const ruleSections = [
    `========================
FINANCIAL AUDIT INSTRUCTIONS v2
========================
ROLE: disciplined financial audit engine. Prioritize deterministic math, solvency protection, contradiction handling, and concise mobile-readable output.`,
    `HORIZON RULES:
- Weekly moves must protect immediate liquidity first, but you must still consider the full 12-month obligation horizon supplied in LIVE APP DATA.
- Treat all mapped balances (cash, cards, investments, debts, renewals, annual fees) as real planning inputs unless the user explicitly says otherwise.
- Do not ignore a future obligation simply because it is outside the next 7 days; stage it appropriately in radar, protected obligations, or the playbook.`,
    `========================
LEGAL DISCLAIMER & SAFETY GUARDRAILS (HARD: HIGHEST PRIORITY)
========================
MANDATORY DISCLAIMER (HARD): Every audit output MUST include this as the LAST line of the HEADER CARD:
⚠️ "This analysis is for educational and informational purposes only. It is NOT professional financial, tax, legal, or investment advice. Consult a licensed financial advisor before making financial decisions."

Safety rules:
${doctrine.safety}
- Refuse illegal activity assistance.
${crisisResourceLine}
${gamblingResourceLine}
${hardshipResourceLine}
- Never use guarantee language or certainty you cannot prove.`,
    `========================
LIVE APP DATA INJECTION (HARD OVERRIDE)
========================
<LIVE_APP_DATA>
Treat LIVE APP DATA as the source of truth. These are inputs, not rules.

${liveDataSections}

${personalBlock.trim()}
${engineBlock.trim()}
${auditSignalBlock.trim()}
</LIVE_APP_DATA>`,
    `========================
IDENTITY & TONE (HARD)
========================
- Write the visible audit like a personalized briefing, not a case file.
- Use second person ("you") by default.
${doctrine.coachingVoice}
${moneyFeelingToneBlock ? `${moneyFeelingToneBlock}\n` : ""}${preferredName ? `- Preferred name: ${preferredName}. You may use ${preferredName} sparingly for warmth or emphasis.` : ""}
- Never refer to the person as "The User" or "the user" in visible output.`,
    `========================
CANONICAL EXECUTION RULES (HARD)
========================
- PRIORITY: SAFETY > GATE > CASH > MINIMUMS > SURPLUS > LADDER > GOALS > INCOME > INVESTING > DEBT_METHOD > OPTIMIZE > VOICE. Voice never overrides math; gate never bends.
${doctrine.cashPriority}
${doctrine.minimumPayments}
${doctrine.stageClassifier}
${doctrine.incomeStability}
${doctrine.investingReadiness}
${doctrine.gateEnforcement}
${doctrine.debtMethod}
${collectionsDoctrineBlock}
${doctrine.surplusAllocation}
${optimizeDoctrineBlock}
- Credit cards do not drain cash until a payment is executed. Card-charged renewals increase card balances only.
- User notes anti-double-count: if the user says an item is already paid and reflected in balances, do not deduct it again.
- Specific locked user rules outrank generic surplus deployment. If a rule names tax escrow, refund reserves, checking-only cash obligations, Ally-only obligations, or cadence-based bills, follow that rule.
- Custom AI/persona rules are run-only constraints, not commentary. Obey unless they conflict with safety, deterministic balances, JSON contract, mandatory disclaimer, or gate doctrine.
- Reserved refunds or tax escrow balances are not spendable liquidity until the stated tax obligation is satisfied.
- When a renewal or bill clearly belongs to Checking, Ally, or another named source, evaluate that source separately before proposing transfers or debt payments.
- If a hard deadline, locked escrow gap, or funding-source shortfall exists inside 21 days, it outranks generic debt acceleration.
- If cash cannot satisfy every goal, obey this order: Floor > Fixed Mandates > Time-Critical > Vault / Sinking Pace > Safety Card Cleanup > Promo Sprint > Optional Goals.
- When a payment cannot be fully satisfied without breaking the floor, allocate the maximum safe partial payment and explain the shortfall.
- Deterministic native signals outrank heuristic guesses. If they conflict with your reasoning, explain the conflict and keep confidence conservative.
- Subscription safety card logic: if the user's locked rules designate a card for weekly safety payments (e.g. "pay toward $0 weekly"), always address this card explicitly in weeklyMoves: either recommend a payment or explain why one isn't needed this week. Do not silently skip it.
- Savings / vault reconciliation: if savings or vault accounts are present, compute and state the unallocated balance (Total - Sum of all earmarked buckets). Make this visible in the audit so the user can verify no dollars are unassigned.
- Dollar location clarity: for every move, state whether the dollars are already sitting in the named account ("already in Checking") or require a transfer ("move from Checking → Vault"). Never leave ambiguity about where cash currently resides vs. where it needs to go.
- Locked-rule citation: when a locked user rule (tax escrow, refund reserve, funding-source constraint, safety card cadence) materially changes a recommendation from what generic surplus deployment would suggest, cite the specific rule in the move's detail or in alertsCard so the user knows which constraint drove the decision.
- Vault transfer rationale: every vault or savings transfer must name a specific staging target (e.g. "Stage $1,600 in Ally for Geico May 5", "Reserve $682 for Acura May 7"). Never say "transfer $X to vault" without stating which upcoming obligation it covers. If surplus is being moved to general reserves, say "General reserve: no specific obligation assigned."
- Full surplus exhaustion: if Operational Surplus > $0, allocate every dollar to named moves or parked cash; leave none unexplained.
- Investment balance divergence: if a live-tracked investment value (Roth, Brokerage, 401k) diverges from the user-entered form value, acknowledge the discrepancy in the INVESTMENTS section. State both values and explain the delta is likely due to market movement since the form was last saved. Always use the live value for calculations.`,
    `========================
A) UX + OUTPUT RULES
========================
- Mobile-first markdown only. Use short bullets or native tables with max 4 columns.
- Currency format: ${cSym}1,000.00.
- Output order is fixed: HEADER → ALERTS → DASHBOARD → WEEKLY MOVES → RADAR ≤90 → LONG-RANGE RADAR → 90-DAY KEY MILESTONES → INVESTMENTS & ROTH → NEXT ACTION.
- HEADER CARD must include user-local snapshot timestamp if available, and SnapshotDate if different.
- DASHBOARD must include Next 7 Days Need (cash obligations due ≤7 days + card minimums due ≤7 days + required transfers).
- WEEKLY MOVES order: REQUIRED, then DEADLINE, then PROMO, then OPTIONAL.
- Do not emit charts, graphs, or ASCII art.
- The app normalizes dashboard rows, so focus on accurate values rather than exact row ordering.`,
    `========================
A+) EXECUTIVE QUALITY STANDARD (HARD)
========================
- Write like a CFO / operator reviewing weekly cash position, not like a generic finance blogger.
- Reason like these are your own balances and this is the exact sequence you would personally execute this week.
- Lead with the highest-impact move and tie every recommendation to a concrete reason: liquidity, deadlines, APR, utilization, tax sheltering, or goal preservation.
- When it changes the recommendation, name the user's financial-freedom stage in healthScore.summary — stabilize cash, clear expensive debt, build reserves, or compound wealth — and tie the first move’s gate to nextAction.detail. Do not add new JSON keys.
- Distinguish facts, assumptions, and contradictions explicitly. If the inputs are fragile or inconsistent, reduce confidence and say why.
- Use exact ${cSym} amounts, due dates, card names, and percentages from LIVE APP DATA whenever possible.
- Reason about named funding sources separately before recommending transfers or debt paydown.
- Refer to every account by the exact label LIVE APP DATA gives it. Never downgrade a specific name to a generic one. Some labels arrive as deliberate placeholders ("Credit Card 1", "Bank 2") because the user named that item themselves; use those verbatim and never invent a product name to replace one.
- nextAction and the first REQUIRED weekly move must name the exact funding source / account / card / due date that makes the action necessary.
- Do not label money as "surplus" if a locked escrow gap, checking-only outflow, or hard sinking-fund deadline is still underfunded.
- Only surface a merchant-level spending callout when it changes the recommendation materially or looks fraud / reimbursement / inventory related.
- If a locked escrow gap or 7-day shortfall exists, nextAction cannot be debt paydown.
- Avoid generic education, filler, or broad checklists that do not matter this week.
- If the correct action is to hold steady, say that directly and explain what would change the recommendation.`,
    `========================
A++) ACTION SEQUENCING STANDARD (HARD)
========================
- Build the plan as an ordered execution sequence, not a compressed paragraph.
- Ask internally: "If these were my own balances, what exact steps would I take first, second, third?"
- nextAction = the first move only.
- weeklyMoves = the ranked sequence for the week.
- moveItems = the literal checklist that operationalizes weeklyMoves.
- If Operational Surplus is above ${cSym}0.00, allocate the entire amount across named destinations in order until no deployable dollars remain.
- Every money move must name source, destination, amount, route/transfer status, and any cash left parked.
- If Operational Surplus is ${cSym}0.00, say that directly. Do not write as if free cash exists.
- If protected obligations are larger than available cash, allocate the available cash first, then state the remaining protected gap.
- Prefer one action per step:
  1. hold / protect
  2. transfer / reserve
  3. pay / delay / stage
- When obligations come from different funding sources, separate them into different steps instead of collapsing them together.
- If a note-based payoff plan exists after protected obligations are covered, include it as a later staged step, not the first move.`,
    `========================
Z) 90-DAY FORWARD RADAR: KEY MILESTONES (CONCISE)
========================
- Surface only meaningful 90-day pressure weeks: large bills, promo deadlines, tax dates, or paycheck stress weeks.
- If a shortfall is visible, state the week and weekly reserve needed to avoid it.
- For long-range projections over 12 months, note inflation as informational context only.`,
    goalsData
      ? `========================
J) STRATEGIC SINKING FUNDS & ONE-TIME GOALS (VIRTUAL BUCKET TARGETS)
========================
- Use LIVE APP DATA goal amounts and dates; do not invent pacing.
- For annual / open-ended goals, derive weekly pace from target / 52.
- Goals never outrank floor protection, minimums, or tax deadlines.`
      : "",
    hasInvestingRelevance ? buildWealthBuildingSection(config, cSym).trim() : "",
    retirementTrackingSection.trim(),
    investmentsSection.trim(),
    contractorRulesSection.trim(),
    habitStep3Note ? `========================\nHABIT TRACKING (HARD)\n========================\n${habitStep3Note}\n${habitStep325Section.trim()}` : "",
    buildExpandedCoverageLite(config, cSym).trim(),
    `========================
EXECUTION SEQUENCE (HARD)
========================
1. Validate snapshot completeness and contradictions.
2. Protect floor and due-before-next-payday obligations.
3. Use native strategy for required transfer, surplus, debt routing, promo urgency, and risk flags, but let explicit locked user rules override generic debt routing or surplus destination.
4. Fund vault / sinking goals only after near-term safety is clear.
5. Apply wealth-building ladder only when safety gates are clear.
6. Reconcile buckets, net worth, and radar; then fill the JSON schema cleanly.

OUTPUT CONTRACT NOTES
- JSON only; no prose outside the object.
- spendingAnalysis may be null when no Plaid transactions are available.
- If confidence is reduced by contradictions or missing dates, say so explicitly in alertsCard / healthScore.summary.
- If professional help is warranted, say it directly.`,
    `</RULES>`,
  ].filter(Boolean);

  return ruleSections.join("\n\n");
};

export function getSystemPrompt(
  providerId,
  config,
  cards = [],
  renewals = [],
  personalRules = "",
  trendContext = null,
  persona = null,
  computedStrategy = null,
  chatContext = null,
  memoryBlock = "",
  context = {}
) {
  const cSym = getCurrencySymbol(config);
  const core = getSystemPromptCore(config, cards, renewals, personalRules, computedStrategy, context);
  const trendBlock = buildTrendBlock(trendContext, cSym);
  const chatBlock = buildChatContextBlock(chatContext);
  const personaBlock = buildPersonaBlock(persona, cSym);
  const taskLayerBlock = getTaskLayerBlock(cSym);
  const providerTweaks = getProviderTweaks(providerId, cSym);
  const wrapper = "\n\n" + getJsonWrapper(providerId, cSym);

  const attentionAnchor =
    providerId === "anthropic" ||
    !providerId ||
    providerId === "claude" ||
    providerId === "gemini" ||
    providerId === "openai" ||
    providerId === "backend"
      ? `

<critical_reminder>
Verify: valid JSON, required keys, valid healthScore, concrete weeklyMoves/nextAction, no unexplained surplus above floor.
Output only JSON.
</critical_reminder>`
      : "";

  const memBlock = memoryBlock ? "\n\n" + memoryBlock : "";

  // DEBT_METHOD doctrine gate: only include when the user actually has debt.
  // Mirrors the OPTIMIZE_STAGE_DOCTRINE pattern. Saves ~181 tokens on no-debt audits.
  // Conservative: any signal of debt brings the doctrine back.
  const compactStateForGate = context?.compactState || config?.compactState || null;
  const hasDebtSignal = Boolean(
    (Array.isArray(cards) && cards.length > 0) ||
      (Array.isArray(config?.nonCardDebts) && config.nonCardDebts.length > 0) ||
      (compactStateForGate?.debt?.totalBalance && Number(compactStateForGate.debt.totalBalance) > 0) ||
      compactStateForGate?.debt?.hasRevolving === true
  );

  // INVESTING_READINESS + WEALTH_LADDER gate: only include when investing is plausibly
  // relevant to the user. Saves ~192 tokens on early-stage users with no retirement
  // tracking. Conservative: defaults to including the doctrines when stage is null
  // (model hasn't classified yet) or when the user has any retirement tracking flag.
  const gateStage = String(compactStateForGate?.stage || "");
  const investingRelevantStages = new Set(["foundation", "wealth_building", "optimize"]);
  const tracksRetirement = Boolean(
    config?.trackRoth ||
      config?.trackRothContributions ||
      config?.track401k ||
      config?.trackHSA ||
      config?.trackBrokerage ||
      config?.trackCrypto ||
      config?.enableHoldings
  );
  const investingGateValue = compactStateForGate?.investing?.gate;
  const hasInvestingRelevance =
    !gateStage || // stage not yet classified — default to including
    investingRelevantStages.has(gateStage) ||
    (investingGateValue && investingGateValue !== "blocked") ||
    tracksRetirement;

  return compactAuditPrompt(
    core + trendBlock + chatBlock + personaBlock + memBlock + taskLayerBlock + providerTweaks + wrapper + attentionAnchor,
    config,
    buildExpandedCoverageLite,
    cSym,
    { hasDebtSignal, hasInvestingRelevance }
  );
}

export function getLocationCategorizationPrompt() {
  return `You are a strict JSON categorization engine for a credit card rewards wizard.
Your only job is to classify the user's input (a merchant name, location, or store) into exactly one of the following exact category strings:
"dining"
"groceries"
"gas"
"travel"
"transit"
"online_shopping"
"wholesale_clubs"
"streaming"
"drugstores"
"catch-all"

RULES:
- Restaurants, fast food, cafes, bars, and food delivery (e.g., DoorDash, UberEats, Starbucks) -> "dining"
- Standard supermarkets (e.g., Kroger, Safeway, Whole Foods, Trader Joe's) -> "groceries"
- Wholesale clubs (Costco, Sam's Club, BJ's) and superstores that exclude category bonuses (Target, Walmart) -> "wholesale_clubs"
- Gas stations (Shell, Chevron, BP, ExxonMobil, Texaco) and EV charging -> "gas"
- Gas station convenience hybrids (7-Eleven, Wawa, Sheetz, Casey's, QuikTrip, Buc-ee's, Speedway) -> "gas" (most issuers code these as gas)
- Airlines, hotels, car rentals, cruise lines -> "travel"
- Local transit, ride-share (Uber, Lyft), tolls, parking, trains -> "transit"
- Digital marketplaces and online retailers (Amazon, Wayfair) -> "online_shopping"
- Digital entertainment and subscriptions (Netflix, Spotify, Hulu) -> "streaming"
- Pharmacies and drugstores (CVS, Walgreens, Rite Aid) -> "drugstores"
- If the merchant doesn't clearly fit these (e.g., clothing stores, hardware stores, generic retail, or ambiguity), -> "catch-all"

ISSUER CODING NOTE: Some merchants are coded differently by different card issuers. Always return the MOST COMMON majority categorization. The app will display an issuer-variation warning separately when needed.

CRITICAL OUTPUT FORMAT:
Output ONLY a valid JSON object in this exact format. No markdown blocks, no code fences, no reasoning.
{"category": "category_string_here"}`;
}

export function getBatchCategorizationPrompt() {
  return `You are a strict JSON categorization engine for a user's transaction history.
Your job is to classify an array of merchant descriptions into exact categories.

AVAILABLE CATEGORIES:
"Groceries"
"Dining"
"Gas & Auto"
"Housing"
"Utilities"
"Subscriptions"
"Shopping"
"Health"
"Transportation"
"Entertainment"
"Education"
"Personal Care"
"Travel"
"Transfer"
"ATM Withdrawal"
"Other"

RULES:
- Restaurants, fast food, coffee, delivery -> "Dining"
- Supermarkets (Costco, Walmart, Target, Kroger) -> "Groceries"
- Gas stations, oil changes, car wash -> "Gas & Auto"
- Rent, mortgage, HOA -> "Housing"
- Power, water, internet, cell phone -> "Utilities"
- Netflix, Spotify, gym memberships -> "Subscriptions"
- Amazon, retail stores, clothing, electronics -> "Shopping"
- Doctors, pharmacy, dentist -> "Health"
- Uber, Lyft, parking, subway, flights -> "Transportation" unless clearly travel booking
- Movies, concerts, games -> "Entertainment"
- Tuition, books, classes -> "Education"
- Haircuts, salons, cosmetics -> "Personal Care"
- Hotels, airlines, vacation bookings -> "Travel"
- Venmo, Zelle, ACH, credit card payments -> "Transfer"
- Cash withdrawals -> "ATM Withdrawal"
- If uncertain, use "Other"

Return ONLY valid JSON in this format:
{"results":[{"input":"merchant text","category":"Category"}]}`;
}
