const REQUEST_PATTERN = /\b(which|what|best|better|recommend|maximize|optim(?:al|ize)).{0,60}\b(card|rewards?)\b|\b(card|rewards?).{0,60}\b(which|best|better|recommend|maximize|optim(?:al|ize))\b/i;
const OUTPUT_PATTERN = /\b(best|better|top|optimal|winner|recommend(?:ed)?|should use|use the).{0,50}\bcard\b|\bcard\b.{0,50}\b(best|better|top|optimal|winner|recommend(?:ed)?|should use)\b/i;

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
  return financialBrief?.rewardsComparison?.comparisonEligible === false
    && (REQUEST_PATTERN.test(String(request || "")) || OUTPUT_PATTERN.test(String(output || "")));
}

export function buildClosedRewardsComparisonResponse(financialBrief) {
  const coverage = financialBrief?.rewardsComparison || {};
  const eligible = Number(coverage.eligibleCardCount) || 0;
  const total = Number(coverage.walletCardCount) || 0;
  return `I can share current facts for an individually verified card, but I cannot rank this wallet or name a best card because only ${eligible} of ${total} wallet cards have current authorized rewards evidence. Cards without current evidence remain unavailable rather than being treated as weaker or absent.`;
}
