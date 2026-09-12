const REQUEST_PATTERN = /\b(which|what|best|better|recommend|maximize|optim(?:al|ize)).{0,60}\b(card|rewards?)\b|\b(card|rewards?).{0,60}\b(which|best|better|recommend|maximize|optim(?:al|ize))\b/i;
const OUTPUT_PATTERN = /\b(best|better|top|optimal|winner|recommend(?:ed)?|should use|use the).{0,50}\bcard\b|\bcard\b.{0,50}\b(best|better|top|optimal|winner|recommend(?:ed)?|should use)\b/i;
const CHOICE_REQUEST_PATTERN = /\b(?:which|what)\b.{0,80}\b(?:use|choose|pick|pay with)\b|\bshould\s+i\s+(?:use|choose|pick|pay with)\b/i;
const REWARD_CHOICE_CONTEXT_PATTERN = /\b(?:grocer\w*|dining|restaurant\w*|gas|fuel|travel|transit|shopping|streaming|drugstore\w*|utilities|shipping|purchase|checkout|spend|merchant)\b/i;
const PRODUCT_COMPARISON_PATTERN = /\b(?:choose|pick|prefer|use|better|best|stronger|optimal|recommend\w*|outperform\w*|beats?|earns? more|higher (?:rate|return|reward))\b/i;
const OPTIMIZATION_REQUEST_PATTERN = /\b(?:maximize|optim(?:al|ize))\b.{0,80}\b(?:earnings?|rewards?|points?|miles?|grocer\w*|dining|gas|travel|shopping)\b/i;
const GENERIC_PRODUCT_WORDS = new Set(["american", "business", "card", "cash", "credit", "express", "mastercard", "rewards", "signature", "visa"]);

function mentionedWalletProducts(financialBrief, text) {
  const words = new Set(String(text || "").toLowerCase().match(/[a-z0-9]+/g) || []);
  return (Array.isArray(financialBrief?.cards) ? financialBrief.cards : []).filter((card) => {
    const name = String(card?.name || "").toLowerCase();
    const tokens = (name.match(/[a-z0-9]+/g) || [])
      .filter((word) => word.length >= 5 && !GENERIC_PRODUCT_WORDS.has(word));
    if (name.includes("american express")) tokens.push("amex");
    return tokens.some((word) => words.has(word));
  }).length;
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
  const requestMentions = mentionedWalletProducts(financialBrief, requestText);
  const outputMentions = mentionedWalletProducts(financialBrief, outputText);
  return REQUEST_PATTERN.test(requestText)
    || OUTPUT_PATTERN.test(outputText)
    || CHOICE_REQUEST_PATTERN.test(requestText)
    || OPTIMIZATION_REQUEST_PATTERN.test(requestText)
    || (requestMentions > 0 && REWARD_CHOICE_CONTEXT_PATTERN.test(requestText))
    || (outputMentions > 0 && PRODUCT_COMPARISON_PATTERN.test(outputText));
}

export function buildClosedRewardsComparisonResponse(financialBrief) {
  const coverage = financialBrief?.rewardsComparison || {};
  const eligible = Number(coverage.eligibleCardCount) || 0;
  const total = Number(coverage.walletCardCount) || 0;
  return `I can share current facts for an individually verified card, but I cannot rank this wallet or name a best card because only ${eligible} of ${total} wallet cards have current authorized rewards evidence. Cards without current evidence remain unavailable rather than being treated as weaker or absent.`;
}
