import type { Card as PortfolioCard } from "../types/index.js";

export async function buildCardIncentiveGeofenceRecommendation({
  store,
  cards,
  valuations,
}: {
  store: string;
  cards: PortfolioCard[];
  valuations: Record<string, unknown> | undefined;
}) {
  const [
    { extractCategoryByKeywords },
    { rankOptimalCards },
    { rankCardsWithProjectedIncentives },
    { loadCardIncentives },
  ] = await Promise.all([
    import("./merchantDatabase.js"),
    import("./rewardsCatalog.js"),
    import("./cardIncentiveRecommendation.js"),
    import("./cardIncentives.js"),
  ]);
  const cardIncentives = await loadCardIncentives().catch(() => []);
  const category = extractCategoryByKeywords(store) || "catch-all";
  const baseRanked = rankOptimalCards(cards || [], category, valuations || {}, {
    merchantName: store,
    capMode: "conservative",
    spendAmount: 100,
  }) || [];
  const optimal = rankCardsWithProjectedIncentives({
    cards: baseRanked,
    cardIncentives,
    spendAmountUsd: 100,
    transactionDate: new Date(),
  })[0] || null;

  if (!optimal?.effectiveYield) {
    return "Open Catalyst Cash to see the best card in your wallet.";
  }
  if (optimal.cardIncentiveProjection) {
    return `Use ${optimal.name}. Earned now: ${parseFloat(optimal.effectiveYield.toFixed(1))}% back. Projected first-year match: +${parseFloat(optimal.cardIncentiveProjection.projectedMatchYield.toFixed(1))}% after issuer reporting; not realized until Confirmed received.`;
  }

  const recommendation =
    `Use ${optimal.name} here for ${parseFloat(optimal.effectiveYield.toFixed(1))}% back.`;
  return optimal.rewardNotes
    ? recommendation + " Check Catalyst for issuer-specific conditions."
    : recommendation;
}
