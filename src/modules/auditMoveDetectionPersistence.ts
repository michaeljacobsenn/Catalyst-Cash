import type {
  AuditMoveAutodetectDecision,
  AuditMoveAutodetectDecisionMap,
  MoveCompletionSuggestion,
} from "./auditMoveDetection.js";
import { AUDIT_MOVE_AUTODETECT_STORAGE_KEY } from "./auditMoveDetectionStorageKey.js";
import { db } from "./utils.js";

export { AUDIT_MOVE_AUTODETECT_STORAGE_KEY };

export type AuditMoveAutodetectStore = Record<string, AuditMoveAutodetectDecisionMap>;

export interface AuditMoveAutodetectLoadState {
  store: AuditMoveAutodetectStore;
  ready: boolean;
  stale: boolean;
  error: unknown;
}

const MAX_AUDITS = 24;
const MAX_MOVES_PER_AUDIT = 100;
const MAX_ID_LENGTH = 256;

let lastKnownStore: AuditMoveAutodetectStore | null = null;
let mutationQueue: Promise<void> = Promise.resolve();

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function normalizedId(value: unknown) {
  return String(value || "").trim().slice(0, MAX_ID_LENGTH);
}

function normalizedTimestamp(value: unknown) {
  const timestamp = String(value || "").trim();
  return timestamp && Number.isFinite(Date.parse(timestamp)) ? timestamp : "";
}

function normalizeDecision(value: unknown): AuditMoveAutodetectDecision | null {
  if (!isRecord(value)) return null;
  const transactionId = normalizedId(value.transactionId);
  const suggestedAt = normalizedTimestamp(value.suggestedAt);
  if (!transactionId || !suggestedAt) return null;
  const dismissedAt = normalizedTimestamp(value.dismissedAt);
  return {
    transactionId,
    suggestedAt,
    ...(dismissedAt ? { dismissedAt } : {}),
  };
}

export function normalizeAuditMoveAutodetectStore(value: unknown) {
  if (!isRecord(value)) {
    return { store: {} as AuditMoveAutodetectStore, changed: value != null };
  }

  const store: AuditMoveAutodetectStore = {};
  for (const [rawAuditId, rawDecisions] of Object.entries(value).slice(0, MAX_AUDITS)) {
    const auditId = normalizedId(rawAuditId);
    if (!auditId || !isRecord(rawDecisions)) continue;
    const decisions: AuditMoveAutodetectDecisionMap = {};
    for (const [rawMoveIndex, rawDecision] of Object.entries(rawDecisions).slice(0, MAX_MOVES_PER_AUDIT)) {
      const moveIndex = Number(rawMoveIndex);
      if (!Number.isSafeInteger(moveIndex) || moveIndex < 0 || String(moveIndex) !== rawMoveIndex) continue;
      const decision = normalizeDecision(rawDecision);
      if (decision) decisions[rawMoveIndex] = decision;
    }
    if (Object.keys(decisions).length > 0) store[auditId] = decisions;
  }

  return {
    store,
    changed: JSON.stringify(store) !== JSON.stringify(value),
  };
}

async function saveStore(value: AuditMoveAutodetectStore) {
  const normalized = normalizeAuditMoveAutodetectStore(value).store;
  const saved = await db.set(AUDIT_MOVE_AUTODETECT_STORAGE_KEY, normalized);
  if (saved !== true) {
    const error = new Error("Audit move detection write failed");
    Object.assign(error, { code: "AUDIT_MOVE_AUTODETECT_WRITE_FAILED" });
    throw error;
  }
  lastKnownStore = normalized;
  return normalized;
}

export async function loadAuditMoveAutodetectStore(): Promise<AuditMoveAutodetectLoadState> {
  try {
    const normalized = normalizeAuditMoveAutodetectStore(
      await db.get(AUDIT_MOVE_AUTODETECT_STORAGE_KEY),
    );
    const store = normalized.changed ? await saveStore(normalized.store) : normalized.store;
    lastKnownStore = store;
    return { store, ready: true, stale: false, error: null };
  } catch (error) {
    return {
      store: lastKnownStore || {},
      ready: Boolean(lastKnownStore),
      stale: true,
      error,
    };
  }
}

function runMutation<T>(mutation: () => Promise<T>) {
  const pending = mutationQueue.then(mutation, mutation);
  mutationQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

function timestampOrNow(value: string | undefined) {
  return normalizedTimestamp(value) || new Date().toISOString();
}

function validAuditId(value: unknown) {
  const auditId = normalizedId(value);
  if (!auditId) throw new Error("Audit id is required for move detection persistence");
  return auditId;
}

async function loadWritableStore() {
  const state = await loadAuditMoveAutodetectStore();
  if (!state.ready || state.stale || state.error) {
    throw state.error || new Error("Audit move detection storage is unavailable");
  }
  return state.store;
}

export function recordMoveCompletionSuggestions(
  auditIdValue: unknown,
  suggestions: MoveCompletionSuggestion[],
  suggestedAt?: string,
) {
  return runMutation(async () => {
    const auditId = validAuditId(auditIdValue);
    const store = await loadWritableStore();
    const current = store[auditId] || {};
    const nextDecisions = { ...current };
    let changed = false;
    for (const suggestion of suggestions) {
      const moveKey = String(suggestion.moveIndex);
      const transactionId = normalizedId(suggestion.transactionId);
      if (!transactionId || nextDecisions[moveKey]?.dismissedAt) continue;
      const existing = nextDecisions[moveKey];
      if (existing?.transactionId === transactionId) continue;
      nextDecisions[moveKey] = {
        transactionId,
        suggestedAt: existing?.suggestedAt || timestampOrNow(suggestedAt),
      };
      changed = true;
    }
    if (!changed) return store;
    return saveStore({ ...store, [auditId]: nextDecisions });
  });
}

export function recordMoveCompletionEvidence(
  auditIdValue: unknown,
  suggestion: MoveCompletionSuggestion,
  suggestedAt?: string,
) {
  return recordMoveCompletionSuggestions(auditIdValue, [suggestion], suggestedAt);
}

export function dismissMoveCompletionSuggestion(
  auditIdValue: unknown,
  suggestion: MoveCompletionSuggestion,
  dismissedAt?: string,
) {
  return runMutation(async () => {
    const auditId = validAuditId(auditIdValue);
    const store = await loadWritableStore();
    const moveKey = String(suggestion.moveIndex);
    const current = store[auditId] || {};
    const existing = current[moveKey];
    const transactionId = normalizedId(suggestion.transactionId);
    if (!transactionId) throw new Error("Transaction id is required to dismiss a move suggestion");
    const nextDecision: AuditMoveAutodetectDecision = {
      transactionId,
      suggestedAt: existing?.suggestedAt || timestampOrNow(undefined),
      dismissedAt: timestampOrNow(dismissedAt),
    };
    return saveStore({
      ...store,
      [auditId]: {
        ...current,
        [moveKey]: nextDecision,
      },
    });
  });
}

export function resetAuditMoveAutodetectPersistenceForTests() {
  lastKnownStore = null;
  mutationQueue = Promise.resolve();
}
