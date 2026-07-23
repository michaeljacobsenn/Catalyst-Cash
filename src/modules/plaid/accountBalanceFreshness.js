import { normalizePlaidBalanceSnapshot } from "./balanceSnapshot.js";

function toFiniteMoney(value) {
  if (value == null || value === "") return null;
  const number = typeof value === "number" ? value : parseFloat(String(value));
  return Number.isFinite(number) ? number : null;
}

export function normalizePlaidAccountId(value) {
  return String(value || "").trim();
}

export function applyFreshAccountBalanceSnapshots(
  connectionAccounts = [],
  freshAccounts = [],
  observedAt = null
) {
  const freshById = new Map(
    (Array.isArray(freshAccounts) ? freshAccounts : [])
      .map((account) => [normalizePlaidAccountId(account?.account_id), account])
      .filter(([id]) => Boolean(id))
  );
  const balanceObservedAt = String(observedAt || "").trim() || null;

  return (Array.isArray(connectionAccounts) ? connectionAccounts : []).map((account) => {
    const accountId = normalizePlaidAccountId(account?.plaidAccountId || account?.id);
    const fresh = freshById.get(accountId);
    const hasObservedBalance = [
      fresh?.balances?.current,
      fresh?.balances?.available,
      fresh?.balances?.limit,
    ].some((value) => toFiniteMoney(value) !== null);
    if (!fresh || !hasObservedBalance) return account;
    return {
      ...account,
      balance: normalizePlaidBalanceSnapshot(fresh.balances, account?.balance, {
        deriveLimit: account?.type === "credit",
      }),
      ...(balanceObservedAt ? { balanceObservedAt } : {}),
    };
  });
}
