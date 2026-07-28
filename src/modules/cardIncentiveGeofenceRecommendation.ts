import type { Card as PortfolioCard } from "../types/index.js";

const RECEIPT_REQUIRED_MESSAGE =
  "Open Catalyst Cash to review cards after merchant category evidence is verified.";

export async function buildCardIncentiveGeofenceRecommendation({
  store: _store,
  cards: _cards,
  valuations: _valuations,
}: {
  store: string;
  cards: PortfolioCard[];
  valuations: Record<string, unknown> | undefined;
}) {
  // A store name inferred from geofence text is not category evidence. Keep the
  // notification nonmonetary until a receipt-backed merchant/category binding
  // can be passed as an in-memory verified capability.
  return RECEIPT_REQUIRED_MESSAGE;
}
