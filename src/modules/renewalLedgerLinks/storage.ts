import { requestImportantAutoBackup } from "../autoBackupSignals.js";
import { db } from "../utils.js";

import { createEmptyRenewalLedgerLinkStore, normalizeRenewalLedgerLinkStore } from "./normalize.js";
import type { RenewalLedgerLinkStoreV1 } from "./types.js";
import { RENEWAL_LEDGER_LINKS_STORAGE_KEY, RENEWAL_LEDGER_LINKS_UPDATED_EVENT } from "./types.js";

let lastKnownStore: RenewalLedgerLinkStoreV1 | null = null;
let mutationQueue: Promise<void> = Promise.resolve();

export interface RenewalLedgerLinkLoadState {
  store: RenewalLedgerLinkStoreV1;
  loading: false;
  ready: boolean;
  stale: boolean;
  compatible: boolean;
  error: unknown;
  discardedRenewalIds: string[];
}

function dispatchUpdated(detail: Record<string, unknown>) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(RENEWAL_LEDGER_LINKS_UPDATED_EVENT, { detail }));
  }
}

export async function loadRenewalLedgerLinkStore(): Promise<RenewalLedgerLinkLoadState> {
  try {
    const normalized = normalizeRenewalLedgerLinkStore(await db.get(RENEWAL_LEDGER_LINKS_STORAGE_KEY));
    lastKnownStore = normalized.store;
    return {
      ...normalized,
      loading: false,
      ready: true,
      stale: false,
      error: null,
    };
  } catch (error) {
    return {
      store: lastKnownStore || createEmptyRenewalLedgerLinkStore(),
      loading: false,
      ready: Boolean(lastKnownStore),
      stale: true,
      compatible: Boolean(lastKnownStore),
      error,
      discardedRenewalIds: [],
    };
  }
}

export async function saveRenewalLedgerLinkStore(
  nextStore: RenewalLedgerLinkStoreV1,
  detail: Record<string, unknown> = {},
  options: { requestBackup?: boolean } = {}
) {
  const normalized = normalizeRenewalLedgerLinkStore(nextStore);
  if (!normalized.compatible) throw new Error("Unsupported renewal Ledger relationship version");
  if (normalized.discardedRenewalIds.length > 0) {
    throw new Error("Renewal Ledger relationship write would discard financial history");
  }
  const saved = await db.set(RENEWAL_LEDGER_LINKS_STORAGE_KEY, normalized.store);
  if (saved !== true) {
    const error = new Error("Renewal Ledger relationship write failed");
    Object.assign(error, { code: "RENEWAL_LEDGER_LINK_WRITE_FAILED" });
    throw error;
  }
  lastKnownStore = normalized.store;
  dispatchUpdated({ updatedAt: normalized.store.updatedAt, ...detail });
  if (options.requestBackup !== false) requestImportantAutoBackup("renewal-ledger-link-changed");
  return normalized.store;
}

export function runRenewalLedgerLinkMutation<T>(mutation: () => Promise<T>): Promise<T> {
  const pending = mutationQueue.then(mutation, mutation);
  mutationQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

export function reconcileOrphanRenewalLedgerLinks(
  renewalIds: Iterable<string>,
  options: { hydrationStartedAt?: string } = {}
) {
  return runRenewalLedgerLinkMutation(async () => {
    const state = await loadRenewalLedgerLinkStore();
    if (state.stale || state.error) {
      throw state.error || new Error("Renewal Ledger relationships could not be read safely");
    }
    if (!state.ready || !state.compatible) return state.store;
    if (state.discardedRenewalIds.length > 0) {
      throw new Error("Renewal Ledger relationships could not be reconciled without data loss");
    }
    const activeIds = new Set([...renewalIds].map((id) => String(id || "").trim()).filter(Boolean));
    const hydrationStartedAt = Date.parse(String(options.hydrationStartedAt || ""));
    const changedDuringHydration = (createdAt: string, updatedAt: string) => (
      Number.isFinite(hydrationStartedAt) &&
      [createdAt, updatedAt].some((value) => Date.parse(value) >= hydrationStartedAt)
    );
    const byRenewalId = Object.fromEntries(
      Object.entries(state.store.byRenewalId).filter(([renewalId, record]) => (
        activeIds.has(renewalId) || changedDuringHydration(record.createdAt, record.updatedAt)
      ))
    );
    if (Object.keys(byRenewalId).length === Object.keys(state.store.byRenewalId).length) return state.store;
    return saveRenewalLedgerLinkStore(
      { ...state.store, byRenewalId, updatedAt: new Date().toISOString() },
      { reason: "orphan-reconciliation" }
    );
  });
}

export function resetRenewalLedgerLinkStorageForTests() {
  lastKnownStore = null;
  mutationQueue = Promise.resolve();
}
