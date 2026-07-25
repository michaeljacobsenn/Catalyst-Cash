import type { Renewal } from "../../types/index.js";

import {
  hasOpenFutureMatchingPeriod,
  withFutureMatchingApproved,
  withFutureMatchingClosed,
} from "./futureMatching.js";
import { loadMutableStore, nowTimestamp } from "./mutationSupport.js";
import {
  runRenewalLedgerLinkMutation,
  saveRenewalLedgerLinkStore,
} from "./storage.js";
import type { RenewalLedgerLinkRecord, RenewalLedgerLinkStoreV1 } from "./types.js";

function isoDate(value: unknown) {
  const raw = String(value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) && Number.isFinite(Date.parse(`${raw}T12:00:00Z`)) ? raw : "";
}

export function renewalLifecycleActive(renewal: Renewal | undefined) {
  if (!renewal) return false;
  if (renewal.isCancelled || renewal.status === "cancelled") return false;
  if (renewal.status === "paused" || renewal.status === "skipped") return false;
  if (renewal.archivedAt || renewal.isExpired) return false;
  return true;
}

function lifecycleEffectiveDate(renewal: Renewal | undefined, today: string) {
  const stamped = isoDate(
    renewal?.cancelledAt || renewal?.pausedAt || renewal?.skippedAt || renewal?.skipDate || renewal?.archivedAt
  );
  // Suspension is never retroactive beyond what the ledger already confirmed;
  // a back-dated cancellation still stops matching no later than today.
  return stamped && stamped <= today ? stamped : today;
}

function syncRecordWithLifecycle(
  record: RenewalLedgerLinkRecord,
  renewal: Renewal | undefined,
  today: string,
  now: string
): RenewalLedgerLinkRecord {
  const active = renewalLifecycleActive(renewal);
  if (!active) {
    if (!record.futureMatchingApproved && !record.futureMatching) return record;
    if (!record.futureMatchingApproved && !hasOpenFutureMatchingPeriod(record)) return record;
    return withFutureMatchingClosed(record, {
      renewal,
      endDate: lifecycleEffectiveDate(renewal, today),
      closedBy: "lifecycle_suspended",
      now,
    });
  }
  const rule = record.futureMatching;
  if (!rule || rule.state !== "on" || hasOpenFutureMatchingPeriod(record)) return record;
  const lastPeriod = [...rule.periods]
    .sort((left, right) => left.startDate.localeCompare(right.startDate))
    .at(-1);
  if (lastPeriod?.closedBy !== "lifecycle_suspended") return record;
  // Restoration requires a fresh forward anchor: without a next due date there
  // is no reviewed schedule to resume, so matching stays paused.
  const nextDue = isoDate(renewal?.nextDue);
  if (!nextDue || nextDue < today) return record;
  return withFutureMatchingApproved(record, {
    renewal,
    startDate: today,
    openedBy: "lifecycle_restore",
    now,
    basis: {
      ...lastPeriod.basis,
      merchantKeys: [...lastPeriod.basis.merchantKeys],
      merchantEntityIds: [...lastPeriod.basis.merchantEntityIds],
      cadence: { ...lastPeriod.basis.cadence, anchorDate: nextDue },
      amountPolicy: { ...lastPeriod.basis.amountPolicy },
    },
  });
}

export function planRenewalLedgerLifecycleSync(
  store: RenewalLedgerLinkStoreV1,
  renewals: Renewal[],
  now = new Date().toISOString()
) {
  const timestamp = nowTimestamp(now);
  const today = timestamp.slice(0, 10);
  const renewalById = new Map((renewals || []).map((renewal) => [String(renewal.id || ""), renewal]));
  const changes: Record<string, RenewalLedgerLinkRecord> = {};
  for (const [renewalId, record] of Object.entries(store.byRenewalId)) {
    const renewal = renewalById.get(renewalId);
    if (!renewal) continue;
    const synced = syncRecordWithLifecycle(record, renewal, today, timestamp);
    if (synced !== record) changes[renewalId] = synced;
  }
  return Object.keys(changes).length > 0 ? changes : null;
}

async function syncRenewalLedgerLifecycleMutation(renewals: Renewal[], now?: string) {
  const timestamp = nowTimestamp(now);
  const store = await loadMutableStore();
  const changes = planRenewalLedgerLifecycleSync(store, renewals, timestamp);
  if (!changes) return store;
  return saveRenewalLedgerLinkStore(
    { ...store, byRenewalId: { ...store.byRenewalId, ...changes }, updatedAt: timestamp },
    { reason: "lifecycle-sync", renewalIds: Object.keys(changes) }
  );
}

export const syncRenewalLedgerLifecycle = (...args: Parameters<typeof syncRenewalLedgerLifecycleMutation>) =>
  runRenewalLedgerLinkMutation(() => syncRenewalLedgerLifecycleMutation(...args));
