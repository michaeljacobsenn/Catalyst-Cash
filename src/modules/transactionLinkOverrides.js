import { db } from "./utils.js";

const TXN_LINK_OVERRIDE_KEY = "txn-link-overrides-v1";

export async function loadTransactionLinkOverrides() {
  const stored = await db.get(TXN_LINK_OVERRIDE_KEY);
  return stored && typeof stored === "object" ? stored : {};
}

export async function saveTransactionLinkOverride(transactionId, override) {
  if (!transactionId) return {};
  const existing = await loadTransactionLinkOverrides();
  const hasExplicitSource = Boolean(
    override?.linkedCardId ||
    override?.linkedBankAccountId ||
    override?.linkedInvestmentId ||
    override?.paymentSourceId
  );
  if (!override || !hasExplicitSource) {
    const next = { ...existing };
    delete next[transactionId];
    if (await db.set(TXN_LINK_OVERRIDE_KEY, next) !== true) throw new Error("Transaction payment-source override write failed");
    return next;
  }
  const next = {
    ...existing,
    [transactionId]: {
      linkedCardId: override?.linkedCardId || null,
      linkedBankAccountId: override?.linkedBankAccountId || null,
      linkedInvestmentId: override?.linkedInvestmentId || null,
      paymentSourceId: override?.paymentSourceId || null,
      paymentSourceType: override?.paymentSourceType || null,
      updatedAt: new Date().toISOString(),
    },
  };
  if (await db.set(TXN_LINK_OVERRIDE_KEY, next) !== true) throw new Error("Transaction payment-source override write failed");
  return next;
}
