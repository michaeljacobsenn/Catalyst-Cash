// AUDIT CARD RETENTION — assembles the native keep/downgrade/close review for the
// weekly audit.
//
// Lives outside AuditContext because it needs three stored sources (benefit
// credits, the ledger, and the card list) and the provider is already large. The
// chat brief assembles the same review inline from data it already holds.

import { log } from "../logger.js";
import { db } from "../utils.js";

import type { Card } from "../../types/index.js";
import type { CardRetentionReview } from "../cardRetentionReview.js";

/**
 * Loads what the retention engine needs and returns its verdicts.
 *
 * @param cards The audit's resolved card list.
 * @param customValuations User cents-per-point overrides.
 * @param reconnectConnectionIds Plaid connections needing reconnection, so balances
 *   match every other surface.
 * @param snapshotDate The audit's date, used as "today" for age and spend windows.
 */
export async function buildAuditCardRetentionReview({
  cards,
  customValuations = {},
  reconnectConnectionIds,
  snapshotDate,
  currencyCode,
}: {
  cards: Card[];
  customValuations?: Record<string, number | undefined>;
  reconnectConnectionIds?: ReadonlySet<string> | undefined;
  snapshotDate?: string | null;
  currencyCode?: string | null;
}): Promise<CardRetentionReview | null> {
  const [
    { buildCardRetentionReview },
    { CARD_BENEFITS_KEY, aggregateCardBenefitCreditsByCard },
    { summarizeCardSpend },
    { getHydratedStoredTransactions },
  ] = await Promise.all([
    import("../cardRetentionReview.js"),
    import("../cardBenefits.js"),
    import("../cardSpendWindow.js"),
    import("../storedTransactions.js"),
  ]);

  const [storedCardBenefits, storedLedger] = await Promise.all([
    db.get(CARD_BENEFITS_KEY).catch((error: unknown) => {
      log.warn("audit", "Failed to load card benefit credits", { error });
      return null;
    }),
    // The audit needs the ledger to tell a dormant fee card from a used one.
    // Without it every card reported unknown usage, so the engine could never
    // reach a keep/close verdict on evidence the user actually has.
    getHydratedStoredTransactions().catch((error: unknown) => {
      log.warn("audit", "Failed to load ledger for card retention review", { error });
      return null;
    }),
  ]);

  const parsedDate = snapshotDate ? new Date(`${snapshotDate}T12:00:00Z`) : new Date();
  const referenceDate = Number.isFinite(parsedDate.getTime()) ? parsedDate : new Date();
  const today = referenceDate.toISOString().slice(0, 10);
  const ledger = Array.isArray(storedLedger?.data) ? storedLedger.data : [];

  return buildCardRetentionReview(cards, {
    benefitCreditsByCard: aggregateCardBenefitCreditsByCard(storedCardBenefits),
    spendByCard: summarizeCardSpend(ledger, today, cards, {
      observedAt: typeof storedLedger?.fetchedAt === "string" ? storedLedger.fetchedAt : null,
      reconnectConnectionIds,
    }),
    customValuations,
    reconnectConnectionIds,
    referenceDate,
    currencyCode,
  });
}
