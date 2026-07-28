import type { BankAccount, Card as PortfolioCard, Renewal } from "../../../types/index.js";
import { mergeCardAnnualFeeProvenance } from "../../cardAnnualFeeProvenance.js";

export function mergeUniqueById<T extends { id?: string | null }>(existing: T[] = [], incoming: T[] = []) {
  if (!incoming.length) return existing;
  const map = new Map(existing.map((item) => [item.id, item]));
  for (const item of incoming) {
    if (item.id && !map.has(item.id)) map.set(item.id, item);
  }
  return Array.from(map.values());
}

export function remapRenewalPaymentIds(
  renewals: Renewal[] = [],
  kind: "card" | "bank",
  fromId: string,
  toId: string,
): Renewal[] {
  return renewals.map((renewal) => {
    if (kind === "card") {
      const linkedCardId = String(renewal?.linkedCardId || "").trim();
      const chargedToId = String(renewal?.chargedToId || "").trim();
      const chargedToType = String(renewal?.chargedToType || "").trim().toLowerCase();
      if (linkedCardId !== fromId && !(chargedToType === "card" && chargedToId === fromId)) return renewal;
      const nextRenewal: Renewal = { ...renewal };
      if (linkedCardId === fromId) nextRenewal.linkedCardId = toId;
      if (chargedToType === "card" && chargedToId === fromId) nextRenewal.chargedToId = toId;
      return nextRenewal;
    }

    const chargedToId = String(renewal?.chargedToId || "").trim();
    const chargedToType = String(renewal?.chargedToType || "").trim().toLowerCase();
    if (!(chargedToType === "bank" && chargedToId === fromId)) return renewal;
    return {
      ...renewal,
      chargedToId: toId,
    };
  });
}

export function mergePlaidCardDuplicate(keepCard: PortfolioCard, removeCard: PortfolioCard): PortfolioCard {
  return {
    ...removeCard,
    ...keepCard,
    ...mergeCardAnnualFeeProvenance(keepCard, removeCard),
    id: keepCard.id,
    institution: keepCard.institution || removeCard.institution,
    name: (removeCard._nameUserSet && !keepCard._nameUserSet ? removeCard.name : keepCard.name) || removeCard.name,
    ...(keepCard._nameUserSet || removeCard._nameUserSet ? { _nameUserSet: true } : {}),
    nickname: keepCard.nickname || removeCard.nickname || "",
    notes: keepCard.notes || removeCard.notes || "",
    last4: keepCard.last4 || removeCard.last4 || removeCard.mask || null,
    mask: keepCard.mask || removeCard.mask || null,
    limit: keepCard.limit ?? removeCard.limit ?? removeCard._plaidLimit ?? null,
    ...(removeCard._plaidAccountId ? { _plaidAccountId: removeCard._plaidAccountId } : {}),
    ...(removeCard._plaidConnectionId ? { _plaidConnectionId: removeCard._plaidConnectionId } : {}),
    _plaidBalance: removeCard._plaidBalance ?? null,
    _plaidAvailable: removeCard._plaidAvailable ?? null,
    _plaidLimit: removeCard._plaidLimit ?? null,
    ...(typeof removeCard._plaidManualFallback === "boolean"
      ? { _plaidManualFallback: removeCard._plaidManualFallback }
      : {}),
  };
}

export function mergePlaidBankDuplicate(keepBank: BankAccount, removeBank: BankAccount): BankAccount {
  return {
    ...removeBank,
    ...keepBank,
    id: keepBank.id,
    bank: keepBank.bank || removeBank.bank,
    name: (removeBank._nameUserSet && !keepBank._nameUserSet ? removeBank.name : keepBank.name) || removeBank.name,
    ...(keepBank._nameUserSet || removeBank._nameUserSet ? { _nameUserSet: true } : {}),
    notes: keepBank.notes || removeBank.notes || "",
    ...(removeBank._plaidAccountId ? { _plaidAccountId: removeBank._plaidAccountId } : {}),
    ...(removeBank._plaidConnectionId ? { _plaidConnectionId: removeBank._plaidConnectionId } : {}),
    _plaidBalance: removeBank._plaidBalance ?? null,
    _plaidAvailable: removeBank._plaidAvailable ?? null,
    ...(typeof removeBank._plaidManualFallback === "boolean"
      ? { _plaidManualFallback: removeBank._plaidManualFallback }
      : {}),
  };
}
