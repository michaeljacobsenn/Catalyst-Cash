import type { Card, CatalystCashConfig, NonCardDebt } from "../types/index.js";
import { getDebtSourceId } from "./assetSourceIds.js";
import type { DebtPayoffInput } from "./debtPayoff.js";
import { getVisibleCardBalance } from "./portfolio/cardBalances.js";

function visibleNonCardBalance(debt: NonCardDebt): number {
  if (!debt._plaidManualFallback && debt._plaidBalance != null) {
    return Math.max(0, Number(debt._plaidBalance) || 0);
  }
  return Math.max(0, Number(debt.balance) || 0);
}

function isExplicitCardZeroApr(card: Card): boolean {
  return card.apr !== null && card.apr !== undefined && Number(card.apr) === 0;
}

function isKnownNonCardZeroApr(debt: NonCardDebt, apr: number | null): boolean {
  if (apr !== 0) return false;
  const type = String(debt.type || "").trim().toLowerCase();
  return debt._plaidLiability?.apr === 0 || type === "collection" || type === "collections";
}

export function buildDebtPayoffInputs(
  cards: Card[] = [],
  financialConfig: Partial<CatalystCashConfig> = {}
): DebtPayoffInput[] {
  const cardDebts = cards.flatMap<DebtPayoffInput>(card => {
    const balance = Math.max(0, getVisibleCardBalance(card));
    if (balance <= 0) return [];
    return [{
      name: card.nickname || card.name || card.institution || "Card",
      balance,
      apr: card.apr ?? null,
      minPayment: card.minPayment ?? null,
      knownZeroApr: isExplicitCardZeroApr(card),
      hasPromoApr: Boolean(card.hasPromoApr),
      promoAprAmount: card.promoAprAmount ?? null,
      promoAprExp: card.promoAprExp ?? null,
    }];
  });

  const excludedIds = new Set(financialConfig.excludedNonCardDebtIds || []);
  const nonCardDebts = (financialConfig.nonCardDebts || []).flatMap<DebtPayoffInput>((debt, index) => {
    const balance = visibleNonCardBalance(debt);
    if (balance <= 0 || excludedIds.has(getDebtSourceId(debt, index))) return [];
    const linkedTerms = debt._plaidLiability;
    const apr = linkedTerms?.apr ?? debt.apr ?? null;
    const minimum = linkedTerms?.minimumPayment ?? debt.minimum ?? debt.minPayment ?? 0;
    const input: DebtPayoffInput = {
      name: debt.name || "Loan",
      balance,
      apr,
      minPayment: minimum,
      knownZeroApr: isKnownNonCardZeroApr(debt, apr),
    };
    if (debt.type) input.type = debt.type;
    return [input];
  });

  return [...cardDebts, ...nonCardDebts];
}
