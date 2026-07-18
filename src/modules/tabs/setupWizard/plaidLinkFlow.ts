import { Capacitor } from "@capacitor/core";
import { sanitizeManualInvestmentHoldings } from "../../investmentHoldings.js";
import {
  applyBalanceSync,
  autoMatchAccounts,
  connectBank,
  dedupePlaidPortfolioRecords,
  describePlaidLinkFailure,
  fetchBalancesAndLiabilities,
  saveConnectionLinks,
} from "../../plaid/portfolioFlow.js";
import { reviewPlaidDuplicateCandidates } from "../../plaidDuplicateResolution.js";
import { db } from "../../utils.js";
import { getWindowToast } from "./shared.js";

function mergeUniqueById<T extends { id?: string | null }>(existing: T[] = [], incoming: T[] = []): T[] {
  const ids = new Set(existing.map((item) => item.id).filter(Boolean));
  return [...existing, ...incoming.filter((item) => item.id && !ids.has(item.id))];
}

/**
 * Full Plaid link + auto-match + first balance sync, shared by the setup
 * wizard's Connections and Cards pages. Persists matched cards, bank
 * accounts, investments, and debts to storage. Resolves true when a
 * connection linked successfully; user cancellation resolves false without
 * an error toast.
 */
export async function linkBankViaPlaid(): Promise<boolean> {
  if (Capacitor.getPlatform() === "web") {
    getWindowToast()?.info?.("Plaid linking is available in the native iPhone app. Add accounts manually while using the browser.");
    return false;
  }

  let failureReported = false;
  try {
    const connection = await connectBank(
      async connection => {
        const existingCards = (await db.get("card-portfolio")) || [];
        const existingBanks = (await db.get("bank-accounts")) || [];
        const existingConfig = (await db.get("financial-config")) || {};
        const plaidInvestments = existingConfig.plaidInvestments || [];
        const nonCardDebts = existingConfig.nonCardDebts || [];
        const cardCatalog = (await db.get("card-catalog")) || [];

        const {
          newCards,
          newBankAccounts,
          newPlaidInvestments,
          newNonCardDebts = [],
          duplicateCandidates = [],
        } = autoMatchAccounts(
          connection,
          existingCards,
          existingBanks,
          cardCatalog,
          plaidInvestments,
          { nonCardDebts }
        );
        const duplicateReview = reviewPlaidDuplicateCandidates({
          connection,
          newCards,
          newBankAccounts,
          newNonCardDebts,
          duplicateCandidates,
          cards: existingCards,
          bankAccounts: existingBanks,
          nonCardDebts,
        });
        await saveConnectionLinks(connection);

        const dedupedState = dedupePlaidPortfolioRecords(
          mergeUniqueById(existingCards, duplicateReview.newCards),
          mergeUniqueById(existingBanks, duplicateReview.newBankAccounts)
        );
        const allCards = dedupedState.cards;
        const allBanks = dedupedState.bankAccounts;
        const allInvests = mergeUniqueById(plaidInvestments, newPlaidInvestments);
        const allDebts = mergeUniqueById(nonCardDebts, duplicateReview.newNonCardDebts || newNonCardDebts);

        await db.set("card-portfolio", allCards);
        await db.set("bank-accounts", allBanks);
        if (newPlaidInvestments.length > 0 || newNonCardDebts.length > 0) {
          existingConfig.plaidInvestments = allInvests;
          existingConfig.nonCardDebts = allDebts;
          await db.set("financial-config", sanitizeManualInvestmentHoldings(existingConfig));
        }

        try {
          const refreshed = await fetchBalancesAndLiabilities(connection.id, { maxRetries: 0 });
          if (refreshed) {
            const syncData = applyBalanceSync(refreshed, allCards, allBanks, allInvests, allDebts) as {
              updatedCards: unknown[];
              updatedBankAccounts: unknown[];
              updatedPlaidInvestments?: unknown[];
              updatedNonCardDebts?: unknown[];
            };
            const dedupedSyncState = dedupePlaidPortfolioRecords(
              syncData.updatedCards,
              syncData.updatedBankAccounts
            );
            await db.set("card-portfolio", dedupedSyncState.cards);
            await db.set("bank-accounts", dedupedSyncState.bankAccounts);
            if (syncData.updatedPlaidInvestments || syncData.updatedNonCardDebts) {
              if (syncData.updatedPlaidInvestments) existingConfig.plaidInvestments = syncData.updatedPlaidInvestments;
              if (syncData.updatedNonCardDebts) existingConfig.nonCardDebts = syncData.updatedNonCardDebts;
              await db.set("financial-config", sanitizeManualInvestmentHoldings(existingConfig));
            }
            await saveConnectionLinks(refreshed);
          }
        } catch {
          // Non-fatal: account link succeeded, balances can refresh later.
        }
        if (duplicateReview.ambiguousCount > 0) {
          getWindowToast()?.info?.(
            `${duplicateReview.ambiguousCount} possible duplicate account${duplicateReview.ambiguousCount === 1 ? "" : "s"} were kept separate for review in Portfolio.`
          );
        }
      },
      (err: unknown) => {
        failureReported = true;
        const repair = describePlaidLinkFailure(err);
        if (repair) getWindowToast()?.error?.(repair);
      }
    );

    if (!connection) return false;
    getWindowToast()?.success?.("Bank connected successfully!");
    return true;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Connection failed";
    if (!failureReported && !message.toLowerCase().includes("exit") && !message.toLowerCase().includes("cancel")) {
      getWindowToast()?.error?.(message || "Connection failed");
    }
    return false;
  }
}
