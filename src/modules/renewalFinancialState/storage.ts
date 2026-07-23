import { db } from "../utils.js";

import {
  createEmptyRenewalFinancialState,
  fingerprintValue,
  normalizePendingRenewalFinancialCommand,
  normalizeRenewalFinancialCommand,
  normalizeRenewalFinancialState,
  normalizeRenewalForFinancialState,
  stableSerialize,
} from "./normalize.js";
import { previewLegacyRenewalFinancialStateMigration } from "./migration.js";
import { applyRenewalFinancialCommand } from "./reducer.js";
import {
  classifyLegacyOutcomeCompatibility,
  reconcileOutcomesForRenewalSnapshot,
} from "./snapshotReconciliation.js";
import {
  RENEWAL_FINANCIAL_JOURNAL_SCHEMA_VERSION,
  RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY,
  RENEWAL_FINANCIAL_STATE_STORAGE_KEY,
  type ApplyRenewalFinancialCommandResult,
  type PendingRenewalFinancialCommandV1,
  type RenewalFinancialCommand,
  type RenewalFinancialCompatibility,
  type RenewalFinancialEvidenceResolver,
  type RenewalFinancialStateV2,
  type RenewalFinancialStorageAdapter,
} from "./types.js";

export type RenewalFinancialStateLoadResult =
  | {
      status: "compatible";
      state: RenewalFinancialStateV2;
      source: "empty" | "stored";
      error: null;
    }
  | {
      status: Exclude<RenewalFinancialCompatibility, "compatible">;
      state: null;
      source: "stored" | "unavailable";
      error: unknown;
    };

export type PendingRenewalFinancialCommandLoadResult =
  | { status: "none"; journal: null; error: null }
  | { status: "compatible"; journal: PendingRenewalFinancialCommandV1; error: null }
  | {
      status: "future_version" | "corrupt" | "unavailable";
      journal: null;
      error: unknown;
    };

export type RecoverRenewalFinancialCommandResult =
  | { status: "none" }
  | { status: "recovered" | "already_applied"; result: ApplyRenewalFinancialCommandResult }
  | { status: "rejected"; result: ApplyRenewalFinancialCommandResult }
  | { status: "blocked"; reason: "journal_incompatible" | "state_incompatible" | "evidence_unavailable" };

export type RenewalFinancialStorageErrorCode =
  | "STATE_INCOMPATIBLE"
  | "STATE_WRITE_FAILED"
  | "STATE_VERIFY_FAILED"
  | "JOURNAL_INCOMPATIBLE"
  | "JOURNAL_PENDING"
  | "JOURNAL_WRITE_FAILED"
  | "JOURNAL_VERIFY_FAILED"
  | "JOURNAL_CLEAR_FAILED"
  | "EVIDENCE_UNAVAILABLE";

export class RenewalFinancialStorageError extends Error {
  readonly code: RenewalFinancialStorageErrorCode;

  constructor(code: RenewalFinancialStorageErrorCode, message: string) {
    super(message);
    this.name = "RenewalFinancialStorageError";
    this.code = code;
  }
}

const defaultStorage: RenewalFinancialStorageAdapter = {
  get: (key) => db.get(key),
  set: (key, value) => db.set(key, value),
  del: (key) => db.del(key),
};

let mutationQueue: Promise<unknown> = Promise.resolve();

function enqueueMutation<T>(operation: () => Promise<T>): Promise<T> {
  const pending = mutationQueue.then(operation, operation);
  mutationQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

export async function loadRenewalFinancialState({
  storage = defaultStorage,
  emptyStateTimestamp = new Date().toISOString(),
}: {
  storage?: RenewalFinancialStorageAdapter;
  emptyStateTimestamp?: string;
} = {}): Promise<RenewalFinancialStateLoadResult> {
  try {
    const raw = await storage.get(RENEWAL_FINANCIAL_STATE_STORAGE_KEY);
    if (raw === null || raw === undefined) {
      return {
        status: "compatible",
        state: createEmptyRenewalFinancialState(emptyStateTimestamp),
        source: "empty",
        error: null,
      };
    }
    const normalized = normalizeRenewalFinancialState(raw);
    if (normalized.status === "compatible") {
      return { status: "compatible", state: normalized.value, source: "stored", error: null };
    }
    return { status: normalized.status, state: null, source: "stored", error: normalized.issues };
  } catch (error) {
    return { status: "unavailable", state: null, source: "unavailable", error };
  }
}

export async function loadPendingRenewalFinancialCommand({
  storage = defaultStorage,
}: {
  storage?: RenewalFinancialStorageAdapter;
} = {}): Promise<PendingRenewalFinancialCommandLoadResult> {
  try {
    const raw = await storage.get(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY);
    if (raw === null || raw === undefined) return { status: "none", journal: null, error: null };
    const normalized = normalizePendingRenewalFinancialCommand(raw);
    return normalized.status === "compatible"
      ? { status: "compatible", journal: normalized.value, error: null }
      : { status: normalized.status, journal: null, error: normalized.issues };
  } catch (error) {
    return { status: "unavailable", journal: null, error };
  }
}

async function saveState(
  state: RenewalFinancialStateV2,
  storage: RenewalFinancialStorageAdapter
) {
  const normalized = normalizeRenewalFinancialState(state);
  if (normalized.status !== "compatible") {
    throw new RenewalFinancialStorageError("STATE_INCOMPATIBLE", "Renewal financial state is invalid");
  }
  const saved = await storage.set(RENEWAL_FINANCIAL_STATE_STORAGE_KEY, normalized.value);
  if (saved !== true) {
    throw new RenewalFinancialStorageError("STATE_WRITE_FAILED", "Renewal financial state write failed");
  }
  const verified = await loadRenewalFinancialState({ storage, emptyStateTimestamp: normalized.value.updatedAt });
  if (
    verified.status !== "compatible" || verified.source !== "stored" ||
    stableSerialize(verified.state) !== stableSerialize(normalized.value)
  ) {
    throw new RenewalFinancialStorageError("STATE_VERIFY_FAILED", "Renewal financial state could not be verified after write");
  }
  return verified.state;
}

async function writeJournal(
  journal: PendingRenewalFinancialCommandV1,
  storage: RenewalFinancialStorageAdapter
) {
  const normalized = normalizePendingRenewalFinancialCommand(journal);
  if (normalized.status !== "compatible") {
    throw new RenewalFinancialStorageError("JOURNAL_INCOMPATIBLE", "Pending renewal command is invalid");
  }
  const saved = await storage.set(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY, normalized.value);
  if (saved !== true) {
    throw new RenewalFinancialStorageError("JOURNAL_WRITE_FAILED", "Pending renewal command could not be saved");
  }
  const verified = await loadPendingRenewalFinancialCommand({ storage });
  if (
    verified.status !== "compatible" ||
    stableSerialize(verified.journal) !== stableSerialize(normalized.value)
  ) {
    throw new RenewalFinancialStorageError("JOURNAL_VERIFY_FAILED", "Pending renewal command could not be verified");
  }
  return verified.journal;
}

async function clearJournal(storage: RenewalFinancialStorageAdapter) {
  try {
    await storage.del(RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY);
  } catch {
    throw new RenewalFinancialStorageError("JOURNAL_CLEAR_FAILED", "Pending renewal command could not be cleared");
  }
  const verified = await loadPendingRenewalFinancialCommand({ storage });
  if (verified.status !== "none") {
    throw new RenewalFinancialStorageError("JOURNAL_CLEAR_FAILED", "Pending renewal command could not be cleared");
  }
}

function requireCompatibleState(result: RenewalFinancialStateLoadResult) {
  if (result.status !== "compatible") {
    throw new RenewalFinancialStorageError("STATE_INCOMPATIBLE", `Renewal financial state is ${result.status}`);
  }
  return result.state;
}

async function applyAndPersistJournal(
  journal: PendingRenewalFinancialCommandV1,
  resolveEvidenceFingerprint: RenewalFinancialEvidenceResolver,
  storage: RenewalFinancialStorageAdapter
) {
  const state = requireCompatibleState(await loadRenewalFinancialState({
    storage,
    emptyStateTimestamp: journal.preparedAt,
  }));
  let resolvedEvidenceFingerprint: string | null;
  try {
    resolvedEvidenceFingerprint = await resolveEvidenceFingerprint(journal.command);
  } catch {
    throw new RenewalFinancialStorageError("EVIDENCE_UNAVAILABLE", "Renewal opportunity evidence is unavailable");
  }
  if (!resolvedEvidenceFingerprint) {
    throw new RenewalFinancialStorageError("EVIDENCE_UNAVAILABLE", "Renewal opportunity evidence is unavailable");
  }
  const result = applyRenewalFinancialCommand(state, journal.command, { resolvedEvidenceFingerprint });
  if (result.status === "rejected") {
    await clearJournal(storage);
    return result;
  }
  if (result.status === "applied") await saveState(result.state, storage);
  await clearJournal(storage);
  return result;
}

export function commitRenewalFinancialCommand(
  rawCommand: RenewalFinancialCommand,
  {
    resolveEvidenceFingerprint,
    storage = defaultStorage,
    preparedAt = new Date().toISOString(),
  }: {
    resolveEvidenceFingerprint: RenewalFinancialEvidenceResolver;
    storage?: RenewalFinancialStorageAdapter;
    preparedAt?: string;
  }
): Promise<ApplyRenewalFinancialCommandResult> {
  return enqueueMutation(async () => {
    const command = normalizeRenewalFinancialCommand(rawCommand);
    if (!command) {
      const state = requireCompatibleState(await loadRenewalFinancialState({ storage, emptyStateTimestamp: preparedAt }));
      return { status: "rejected", state, reason: "invalid_command" };
    }
    const pending = await loadPendingRenewalFinancialCommand({ storage });
    if (pending.status === "future_version" || pending.status === "corrupt" || pending.status === "unavailable") {
      throw new RenewalFinancialStorageError("JOURNAL_INCOMPATIBLE", `Pending renewal command is ${pending.status}`);
    }
    let journal: PendingRenewalFinancialCommandV1;
    if (pending.status === "compatible") {
      const sameCommand = pending.journal.command.commandId === command.commandId &&
        fingerprintValue(pending.journal.command) === fingerprintValue(command);
      if (!sameCommand) {
        throw new RenewalFinancialStorageError("JOURNAL_PENDING", "Another renewal command is pending recovery");
      }
      journal = pending.journal;
    } else {
      const state = requireCompatibleState(await loadRenewalFinancialState({ storage, emptyStateTimestamp: preparedAt }));
      let preflightEvidence: string | null;
      try {
        preflightEvidence = await resolveEvidenceFingerprint(command);
      } catch {
        throw new RenewalFinancialStorageError("EVIDENCE_UNAVAILABLE", "Renewal opportunity evidence is unavailable");
      }
      if (!preflightEvidence) {
        throw new RenewalFinancialStorageError("EVIDENCE_UNAVAILABLE", "Renewal opportunity evidence is unavailable");
      }
      const preflight = applyRenewalFinancialCommand(state, command, {
        resolvedEvidenceFingerprint: preflightEvidence,
      });
      if (preflight.status === "rejected" || preflight.status === "already_applied") return preflight;
      journal = await writeJournal({
        schemaVersion: RENEWAL_FINANCIAL_JOURNAL_SCHEMA_VERSION,
        preparedAt,
        preparedAgainstRevision: command.expectedRevision,
        command,
      }, storage);
    }
    return applyAndPersistJournal(journal, resolveEvidenceFingerprint, storage);
  });
}

export function prepareRenewalFinancialStateFromLegacy({
  legacyRenewals,
  legacyOutcomes,
  preparedAt = new Date().toISOString(),
  storage = defaultStorage,
}: {
  legacyRenewals: unknown;
  legacyOutcomes: unknown;
  preparedAt?: string;
  storage?: RenewalFinancialStorageAdapter;
}): Promise<RenewalFinancialStateV2> {
  return enqueueMutation(async () => {
    const pending = await loadPendingRenewalFinancialCommand({ storage });
    if (pending.status !== "none") {
      throw new RenewalFinancialStorageError(
        pending.status === "compatible" ? "JOURNAL_PENDING" : "JOURNAL_INCOMPATIBLE",
        `Pending renewal command is ${pending.status}`
      );
    }
    const loaded = await loadRenewalFinancialState({ storage, emptyStateTimestamp: preparedAt });
    const state = requireCompatibleState(loaded);
    if (loaded.source === "empty") {
      const preview = previewLegacyRenewalFinancialStateMigration({
        legacyRenewals,
        legacyOutcomes,
        previewedAt: preparedAt,
      });
      if (preview.status !== "ready") {
        throw new RenewalFinancialStorageError("STATE_INCOMPATIBLE", "Legacy renewal state cannot be migrated safely");
      }
      return saveState(preview.state, storage);
    }
    if (state.compatibilityShadowRevision < state.revision) return state;
    const preview = previewLegacyRenewalFinancialStateMigration({
      legacyRenewals,
      legacyOutcomes,
      previewedAt: preparedAt,
    });
    if (preview.status !== "ready") {
      throw new RenewalFinancialStorageError("STATE_INCOMPATIBLE", "Legacy renewal state cannot be reconciled safely");
    }
    const normalizedRenewals = preview.state.renewals;
    const legacyOutcomeCompatibility = classifyLegacyOutcomeCompatibility(state.outcomes, preview.state.outcomes);
    if (legacyOutcomeCompatibility !== "compatible") {
      throw new RenewalFinancialStorageError(
        "STATE_INCOMPATIBLE",
        legacyOutcomeCompatibility === "diverged"
          ? "Legacy savings outcome history diverged from canonical state"
          : "Legacy savings outcome shadow cannot mutate canonical financial evidence"
      );
    }
    const reconciledOutcomes = reconcileOutcomesForRenewalSnapshot(
      state,
      normalizedRenewals,
      preparedAt
    );
    if (
      fingerprintValue(normalizedRenewals) === fingerprintValue(state.renewals) &&
      fingerprintValue(reconciledOutcomes) === fingerprintValue(state.outcomes)
    ) return state;
    const revision = state.revision + 1;
    const outcomesChanged = fingerprintValue(reconciledOutcomes) !== fingerprintValue(state.outcomes);
    return saveState({
      ...state,
      revision,
      updatedAt: preparedAt,
      renewals: normalizedRenewals,
      outcomes: reconciledOutcomes,
      compatibilityShadowRevision: outcomesChanged ? state.compatibilityShadowRevision : revision,
    }, storage);
  });
}

export function replaceRenewalFinancialRenewals({
  renewals,
  expectedRevision,
  expectedRenewalsFingerprint,
  replacedAt = new Date().toISOString(),
  storage = defaultStorage,
}: {
  renewals: unknown;
  expectedRevision: number;
  expectedRenewalsFingerprint: string;
  replacedAt?: string;
  storage?: RenewalFinancialStorageAdapter;
}): Promise<RenewalFinancialStateV2> {
  return enqueueMutation(async () => {
    const pending = await loadPendingRenewalFinancialCommand({ storage });
    if (pending.status !== "none") {
      throw new RenewalFinancialStorageError(
        pending.status === "compatible" ? "JOURNAL_PENDING" : "JOURNAL_INCOMPATIBLE",
        `Pending renewal command is ${pending.status}`
      );
    }
    const state = requireCompatibleState(await loadRenewalFinancialState({
      storage,
      emptyStateTimestamp: replacedAt,
    }));
    if (
      state.revision !== expectedRevision ||
      fingerprintValue(state.renewals) !== expectedRenewalsFingerprint
    ) {
      throw new RenewalFinancialStorageError(
        "STATE_INCOMPATIBLE",
        "Renewals changed before the canonical replacement could be saved"
      );
    }
    if (!Array.isArray(renewals)) {
      throw new RenewalFinancialStorageError("STATE_INCOMPATIBLE", "Renewal replacement is not an array");
    }
    const normalizedRenewals = renewals.map((entry) =>
      normalizeRenewalForFinancialState(entry, { allowGeneratedId: true })
    );
    if (normalizedRenewals.some((entry) => !entry)) {
      throw new RenewalFinancialStorageError("STATE_INCOMPATIBLE", "Renewal replacement contains an invalid record");
    }
    const nextRenewals = normalizedRenewals as RenewalFinancialStateV2["renewals"];
    const nextOutcomes = reconcileOutcomesForRenewalSnapshot(state, nextRenewals, replacedAt);
    if (
      fingerprintValue(nextRenewals) === fingerprintValue(state.renewals) &&
      fingerprintValue(nextOutcomes) === fingerprintValue(state.outcomes)
    ) return state;
    return saveState({
      ...state,
      revision: state.revision + 1,
      updatedAt: replacedAt,
      renewals: nextRenewals,
      outcomes: nextOutcomes,
    }, storage);
  });
}

export function markRenewalFinancialCompatibilityShadowSynced({
  expectedRevision,
  storage = defaultStorage,
}: {
  expectedRevision: number;
  storage?: RenewalFinancialStorageAdapter;
}): Promise<RenewalFinancialStateV2> {
  return enqueueMutation(async () => {
    const state = requireCompatibleState(await loadRenewalFinancialState({ storage }));
    if (state.revision !== expectedRevision) {
      throw new RenewalFinancialStorageError("STATE_INCOMPATIBLE", "Renewal financial revision changed before shadow acknowledgement");
    }
    if (state.compatibilityShadowRevision === state.revision) return state;
    return saveState({ ...state, compatibilityShadowRevision: state.revision }, storage);
  });
}

export function recoverPendingRenewalFinancialCommand({
  resolveEvidenceFingerprint,
  storage = defaultStorage,
}: {
  resolveEvidenceFingerprint: RenewalFinancialEvidenceResolver;
  storage?: RenewalFinancialStorageAdapter;
}): Promise<RecoverRenewalFinancialCommandResult> {
  return enqueueMutation(async () => {
    const pending = await loadPendingRenewalFinancialCommand({ storage });
    if (pending.status === "none") return { status: "none" };
    if (pending.status !== "compatible") return { status: "blocked", reason: "journal_incompatible" };
    const state = await loadRenewalFinancialState({ storage, emptyStateTimestamp: pending.journal.preparedAt });
    if (state.status !== "compatible") return { status: "blocked", reason: "state_incompatible" };
    let evidenceFingerprint: string | null;
    try {
      evidenceFingerprint = await resolveEvidenceFingerprint(pending.journal.command);
    } catch {
      return { status: "blocked", reason: "evidence_unavailable" };
    }
    if (!evidenceFingerprint) return { status: "blocked", reason: "evidence_unavailable" };
    const result = await applyAndPersistJournal(pending.journal, () => evidenceFingerprint, storage);
    if (result.status === "rejected") return { status: "rejected", result };
    return {
      status: result.status === "applied" ? "recovered" : "already_applied",
      result,
    };
  });
}

export function resetRenewalFinancialStorageQueueForTests() {
  mutationQueue = Promise.resolve();
}
