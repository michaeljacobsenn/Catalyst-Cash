import { RESTRICTED_REWARD_CURRENCIES } from "../../../shared/restrictedRewardPrograms.js";

const REQUEST_PATTERN = /\b(which|what|best|better|recommend|maximize|optim(?:al|ize)).{0,60}\b(card|rewards?)\b|\b(card|rewards?).{0,60}\b(which|best|better|recommend|maximize|optim(?:al|ize))\b/i;
const OUTPUT_PATTERN = /\b(best|better|top|optimal|winner|recommend(?:ed)?|should use|use the).{0,50}\bcard\b|\bcard\b.{0,50}\b(best|better|top|optimal|winner|recommend(?:ed)?|should use)\b/i;
const CHOICE_REQUEST_PATTERN = /\b(?:which|what)\b.{0,80}\b(?:use|choose|pick|pay with|good|right|best|better)\b|\bshould\s+i\s+(?:use|choose|pick|pay with)\b/i;
const REWARD_CHOICE_CONTEXT_PATTERN = /\b(?:grocer\w*|dining|restaurant\w*|gas|fuel|travel|transit|shopping|streaming|drugstore\w*|utilities|shipping|purchase|checkout|spend|merchant)\b/i;
const PRODUCT_COMPARISON_PATTERN = /\b(?:choose|pick|prefer|use|go with|makes? (?:the )?(?:most )?sense|(?:good|right) choice|better|best|stronger|optimal|recommend\w*|outperform\w*|beats?|earns? more|higher (?:rate|return|reward))\b/i;
const OPTIMIZATION_REQUEST_PATTERN = /\b(?:maximize|optim(?:al|ize))\b.{0,80}\b(?:earnings?|rewards?|points?|miles?|grocer\w*|dining|gas|travel|shopping)\b/i;
const FACTUAL_REQUEST_PATTERN = /\b(?:earn(?:s|ing)?|reward rate|cash back|points?|miles?|annual fee|rotating categor(?:y|ies)|categor(?:y|ies)|multiplier|current rate)\b/i;
const CASH_REQUEST_PATTERN = /\b(?:how much|can i afford|budget|spending limit|spent|spend total|grocery total)\b/i;
const GENERIC_PRODUCT_WORDS = new Set(["american", "business", "card", "cash", "credit", "express", "mastercard", "rewards", "signature", "visa"]);

function mentionedWalletProducts(financialBrief, text) {
  const words = new Set(String(text || "").toLowerCase().match(/[a-z0-9]+/g) || []);
  const names = [
    ...(Array.isArray(financialBrief?.rewardsComparison?.walletCardNames)
      ? financialBrief.rewardsComparison.walletCardNames
      : []),
    ...(Array.isArray(financialBrief?.cards)
      ? financialBrief.cards.map((card) => card?.name)
      : []),
  ];
  return [...new Set(names.map(String).filter(Boolean))].filter((candidate) => {
    const name = candidate.toLowerCase();
    const tokens = (name.match(/[a-z0-9]+/g) || [])
      .filter((word) => word.length >= 5 && !GENERIC_PRODUCT_WORDS.has(word));
    if (name.includes("american express")) tokens.push("amex");
    return tokens.some((word) => words.has(word));
  });
}

function explicitSingleCardFactTarget(financialBrief, request) {
  const requestText = String(request || "");
  const matches = mentionedWalletProducts(financialBrief, requestText);
  return matches.length === 1
    && FACTUAL_REQUEST_PATTERN.test(requestText)
    && !CHOICE_REQUEST_PATTERN.test(requestText)
    && !OPTIMIZATION_REQUEST_PATTERN.test(requestText)
    && !PRODUCT_COMPARISON_PATTERN.test(requestText)
    ? matches[0]
    : null;
}

function compactNumber(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? String(Number(numeric.toFixed(2))) : null;
}

function possessive(name) {
  return /s$/i.test(name) ? `${name}'` : `${name}'s`;
}

function cardForCanonicalName(financialBrief, name) {
  const matches = (Array.isArray(financialBrief?.cards) ? financialBrief.cards : [])
    .filter((card) => card?.canonicalProductName === name);
  return matches.length === 1 ? matches[0] : null;
}

export function buildClosedSingleCardFactResponse(financialBrief, request) {
  if (financialBrief?.rewardsComparison?.comparisonEligible !== false) return null;
  const target = explicitSingleCardFactTarget(financialBrief, request);
  if (!target) return null;
  const card = cardForCanonicalName(financialBrief, target);
  if (/\bannual fee\b/i.test(String(request || ""))) {
    const fee = compactNumber(card?.annualFee);
    return fee != null && ["record_bound", "user_confirmed"].includes(card?.annualFeeSource)
      ? `${possessive(target)} current authorized annual fee is ${fee} ${financialBrief?.currencyCode || "USD"}.`
      : `${possessive(target)} annual fee is unavailable because current authorized evidence is not available.`;
  }
  const earn = card?.earn;
  if (!earn || typeof earn !== "object") {
    return `${possessive(target)} rewards facts are unavailable because current authorized evidence is not available.`;
  }
  const facts = [];
  const base = compactNumber(earn.catchAllMultiplier);
  if (base != null) facts.push(`base ${base}x`);
  const bonusRates = (Array.isArray(earn.bonusRates) ? earn.bonusRates : [])
    .map((rate) => {
      const multiplier = compactNumber(rate?.multiplier);
      return multiplier != null && rate?.category ? `${multiplier}x ${rate.category}` : null;
    })
    .filter(Boolean);
  if (bonusRates.length > 0) facts.push(`bonus rates ${bonusRates.join(", ")}`);
  if (Array.isArray(earn.rotatingCategories) && earn.rotatingCategories.length > 0) {
    facts.push(`current rotating categories ${earn.rotatingCategories.join(", ")}`);
  }
  return facts.length > 0
    ? `${possessive(target)} current authorized rewards facts are: ${facts.join("; ")}.`
    : `${possessive(target)} rewards facts are unavailable because current authorized evidence is not available.`;
}

// A merchant-restricted reward is described from the shared reviewed registry, never as a cpp value.
export function describeRestrictedRewardEarn(currency) {
  const program = typeof currency === "string" && Object.hasOwn(RESTRICTED_REWARD_CURRENCIES, currency) ? RESTRICTED_REWARD_CURRENCIES[currency] : null;
  return program ? `paid in ${program.label}, redeemable only at ${program.redeemableAt} (not cash; no cash value)` : null;
}

export function formatRewardsComparisonAuthority(financialBrief) {
  const coverage = financialBrief?.rewardsComparison;
  if (!coverage) return null;
  const wallet = `${Number(coverage.eligibleCardCount) || 0} of ${Number(coverage.walletCardCount) || 0} wallet cards`;
  const global = `${Number(coverage.globalEligibleRecordCount) || 0} of ${Number(coverage.globalRecordCount) || 339} global records`;
  return coverage.comparisonEligible
    ? `Rewards comparison authority: OPEN (${wallet} eligible; ${global}).`
    : `Rewards comparison authority: CLOSED (${wallet} eligible; ${global}). Do not rank cards, name a best card, or recommend one card over another. Available earn details are single-card facts only.`;
}

export function shouldBlockRewardsComparison(financialBrief, request, output) {
  if (financialBrief?.rewardsComparison?.comparisonEligible !== false) return false;
  const requestText = String(request || "");
  const outputText = String(output || "");
  const requestMentions = mentionedWalletProducts(financialBrief, requestText).length;
  const outputMentions = mentionedWalletProducts(financialBrief, outputText).length;
  const factualResponse = buildClosedSingleCardFactResponse(financialBrief, requestText);
  if (factualResponse) return outputText.trim() !== factualResponse;
  const requestCouldElicitComparison = REQUEST_PATTERN.test(requestText)
    || CHOICE_REQUEST_PATTERN.test(requestText)
    || OPTIMIZATION_REQUEST_PATTERN.test(requestText)
    || (REWARD_CHOICE_CONTEXT_PATTERN.test(requestText) && !CASH_REQUEST_PATTERN.test(requestText))
    || requestMentions > 0;
  const outputComparesWalletProducts = OUTPUT_PATTERN.test(outputText)
    || (outputMentions > 0 && PRODUCT_COMPARISON_PATTERN.test(outputText));
  return outputMentions > 0
    || outputComparesWalletProducts
    || requestCouldElicitComparison;
}

export function buildClosedRewardsComparisonResponse(financialBrief) {
  const coverage = financialBrief?.rewardsComparison || {};
  const eligible = Number(coverage.eligibleCardCount) || 0;
  const total = Number(coverage.walletCardCount) || 0;
  return `I can share current facts for an individually verified card, but I cannot rank this wallet or name a best card because only ${eligible} of ${total} wallet cards have current authorized rewards evidence. Cards without current evidence remain unavailable rather than being treated as weaker or absent.`;
}
