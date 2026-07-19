import { parseStoredJson } from "./json.js";

export function buildPlaidTransactionSnapshotStatus(payloadRows, freshnessRows, kind) {
  const completeRows = payloadRows.filter((row) => {
    const itemId = String(row?.item_id || "").trim();
    const parsed = parseStoredJson(row?.transactions_json, null);
    return itemId && parsed && typeof parsed === "object" && Array.isArray(parsed.transactions);
  });
  const lastSyncedAt = completeRows
    .map((row) => freshnessRows.get(String(row.item_id || ""))?.transactions || row?.last_synced_at)
    .filter(Boolean)
    .sort()
    .at(-1) || null;
  return {
    kind,
    completeItemIds: completeRows.map((row) => String(row.item_id)),
    lastSyncedAt,
  };
}
