import type { TransactionRecord } from "./types";

export function sortTransactionsNewestFirst(transactions: TransactionRecord[]): TransactionRecord[] {
  return transactions
    .map((transaction, index) => ({ transaction, index, timestamp: new Date(transaction.date).getTime() }))
    .sort((left, right) => {
      const leftTime = Number.isFinite(left.timestamp) ? left.timestamp : Number.NEGATIVE_INFINITY;
      const rightTime = Number.isFinite(right.timestamp) ? right.timestamp : Number.NEGATIVE_INFINITY;
      return rightTime - leftTime || left.index - right.index;
    })
    .map(({ transaction }) => transaction);
}
