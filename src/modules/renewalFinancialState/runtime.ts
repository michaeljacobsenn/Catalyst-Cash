import type { Renewal } from "../../types/index.js";
import { loadRenewalLedgerLinkStore } from "../renewalLedgerLinks/storage.js";
import { getHydratedStoredTransactions } from "../storedTransactions.js";
import {
  SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY,
  SUBSCRIPTION_SAVINGS_OUTCOMES_UPDATED_EVENT,
  type SubscriptionSavingsOutcome,
} from "../subscriptionSavingsOutcomes.js";
import {
  getDeletedRenewalIntents,
  getDeletedRenewalKeys,
  getRenewalTombstoneKeys,
  clearDeletedRenewal,
  recordCancelledRenewal,
} from "../renewalTombstones.js";
import { db } from "../utils.js";
import {
  commitRenewalFinancialCommand,
  loadPendingRenewalFinancialCommand,
  loadRenewalFinancialState,
  markRenewalFinancialCompatibilityShadowSynced,
  prepareRenewalFinancialStateFromLegacy,
  recoverPendingRenewalFinancialCommand,
  replaceRenewalFinancialRenewals,
} from "./storage.js";
import {
  fingerprintRenewal,
  fingerprintValue,
  cleanIsoTimestamp,
  normalizeRenewalForFinancialState,
  stableSerialize,
} from "./normalize.js";
import {
  ledgerVerificationCommandMatchesEvidence,
  type RenewalLedgerVerificationSnapshot,
} from "./ledgerVerification.js";
import type {
  RenewalFinancialCommand,
  RenewalFinancialOutcomeV2,
  RenewalFinancialStateV2,
  RenewalOpportunityAttribution,
} from "./types.js";

const LEGACY_RENEWALS_STORAGE_KEY = "renewals";
const CALCULATION_POLICY_VERSION = "renewal-savings-command-v2";

function timestamp(value?: string | number | Date) {
  const parsed = value instanceof Date ? value : new Date(value ?? Date.now());
  if (!Number.isFinite(parsed.getTime())) throw new TypeError("A valid action timestamp is required");
  const normalized = cleanIsoTimestamp(parsed.toISOString());
  if (!normalized) throw new TypeError("Action timestamps cannot be in the future");
  return normalized;
}

export async function loadLedgerVerificationSnapshot(): Promise<RenewalLedgerVerificationSnapshot> {
  const [links, transactions] = await Promise.all([
    loadRenewalLedgerLinkStore(),
    getHydratedStoredTransactions(),
  ]);
  if (!links.ready || !links.compatible || links.stale || links.error) {
    throw new Error("Renewal Ledger relationships are unavailable for verification");
  }
  if (!transactions.ready || transactions.stale || transactions.error) {
    throw new Error("Ledger transactions are unavailable for verification");
  }
  return {
    transactions: transactions.data || [],
    linkStore: links.store,
    linksCompatible: links.compatible,
    fetchedAt: transactions.fetchedAt,
    stale: transactions.stale,
    historyRetainedDays: transactions.historyRetainedDays,
    transactionSnapshot: transactions.transactionSnapshot || null,
  };
}

export async function resolveRuntimeEvidenceFingerprint(command: RenewalFinancialCommand) {
  if (command.kind !== "record_ledger_verification") {
    return command.sourceAttribution.evidenceFingerprint;
  }
  const loaded = await loadRenewalFinancialState();
  if (loaded.status !== "compatible" || loaded.source === "empty") return null;
  const committedOutcome = loaded.state.outcomes.find((outcome) => outcome.id === command.outcomeId);
  if (
    committedOutcome?.verificationCommandId === command.commandId &&
    committedOutcome.verificationCommandFingerprint === fingerprintValue(command) &&
    committedOutcome.verificationEvidenceId === command.verificationEvidenceId &&
    committedOutcome.verificationSource === command.verificationSource &&
    committedOutcome.verifiedAt === command.verifiedAt
  ) return command.sourceAttribution.evidenceFingerprint;
  const snapshot = await loadLedgerVerificationSnapshot();
  return ledgerVerificationCommandMatchesEvidence({ command, state: loaded.state, snapshot });
}

function dateKey(value: string) {
  return value.slice(0, 10);
}

export function toLegacySubscriptionSavingsOutcomes(
  outcomes: RenewalFinancialOutcomeV2[]
): SubscriptionSavingsOutcome[] {
  return outcomes.map((outcome) => ({
    kind: outcome.kind,
    renewalId: outcome.renewalId,
    beforeCents: outcome.beforeAnnualCents,
    afterCents: outcome.afterAnnualCents,
    ts: Date.parse(outcome.actionRecordedAt),
    verificationStatus: outcome.verificationStatus,
    ...(outcome.cycleSavingsCents !== undefined ? { cycleSavingsCents: outcome.cycleSavingsCents } : {}),
    ...(outcome.nextDue ? { nextDue: outcome.nextDue } : {}),
    ...(outcome.effectiveDate ? { effectiveDate: outcome.effectiveDate } : {}),
    ...(outcome.interval !== undefined ? { interval: outcome.interval } : {}),
    ...(outcome.intervalUnit ? { intervalUnit: outcome.intervalUnit } : {}),
    ...(outcome.verifiedCents !== undefined ? { verifiedCents: outcome.verifiedCents } : {}),
    ...(outcome.verifiedAt ? { verifiedAt: Date.parse(outcome.verifiedAt) } : {}),
    ...(outcome.reversedAt ? { reversedAt: Date.parse(outcome.reversedAt) } : {}),
    ...(outcome.verificationSource ? { verificationSource: outcome.verificationSource } : {}),
    ...(outcome.verificationEvidenceId ? { verificationEvidenceId: outcome.verificationEvidenceId } : {}),
    ...(outcome.calculationPolicyVersion ? { calculationPolicyVersion: outcome.calculationPolicyVersion } : {}),
    ...(outcome.endedAt ? { endedAt: Date.parse(outcome.endedAt) } : {}),
    ...(outcome.label ? { label: outcome.label } : {}),
  }));
}

async function writeAndVerify(key: string, value: unknown) {
  if ((await db.set(key, value)) !== true) throw new Error(`${key} compatibility write failed`);
  const verified = await db.get(key);
  if (stableSerialize(verified) !== stableSerialize(value)) {
    throw new Error(`${key} compatibility write could not be verified`);
  }
}

async function persistCancelledTombstones(state: RenewalFinancialStateV2) {
  const cancelledRenewalIds = new Set(
    state.outcomes
      .filter((outcome) => outcome.kind === "cancelled" && !outcome.endedAt && outcome.verificationStatus !== "reversed")
      .map((outcome) => outcome.renewalId)
  );
  const activeRenewals = state.renewals.filter((renewal) =>
    !cancelledRenewalIds.has(String(renewal.id || ""))
  );
  const cancelledRenewals = state.renewals.filter((renewal) =>
    cancelledRenewalIds.has(String(renewal.id || ""))
  );
  for (const renewal of activeRenewals) {
    const requiredKeys = getRenewalTombstoneKeys(renewal);
    await clearDeletedRenewal(renewal);
    const storedKeys = await getDeletedRenewalKeys();
    const storedIntents = await getDeletedRenewalIntents();
    if (
      requiredKeys.some((key) => storedKeys.has(key)) ||
      requiredKeys.some((key) => storedIntents.has(key))
    ) throw new Error("Restored renewal tombstones could not be cleared");
  }
  for (const renewal of cancelledRenewals) {
    const requiredKeys = getRenewalTombstoneKeys(renewal);
    await recordCancelledRenewal(renewal);
    const storedKeys = await getDeletedRenewalKeys();
    const storedIntents = await getDeletedRenewalIntents();
    if (
      requiredKeys.some((key) => !storedKeys.has(key)) ||
      requiredKeys.some((key) => storedIntents.get(key) !== "cancelled")
    ) {
      throw new Error("Cancelled renewal tombstones could not be verified");
    }
  }
}

export async function persistRenewalFinancialCompatibilityShadow(state: RenewalFinancialStateV2) {
  const legacyOutcomes = toLegacySubscriptionSavingsOutcomes(state.outcomes);
  await writeAndVerify(LEGACY_RENEWALS_STORAGE_KEY, state.renewals);
  await writeAndVerify(SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY, legacyOutcomes);
  await persistCancelledTombstones(state);
  const synced = await markRenewalFinancialCompatibilityShadowSynced({ expectedRevision: state.revision });
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SUBSCRIPTION_SAVINGS_OUTCOMES_UPDATED_EVENT));
  }
  return synced;
}

export async function repairRenewalFinancialCompatibilityShadow() {
  const recovery = await recoverPendingRenewalFinancialCommand({
    resolveEvidenceFingerprint: resolveRuntimeEvidenceFingerprint,
  });
  if (recovery.status === "blocked") {
    throw new Error(`Renewal financial recovery is blocked: ${recovery.reason}`);
  }
  const loaded = await loadRenewalFinancialState();
  if (loaded.status !== "compatible" || loaded.source === "empty") return null;
  if (loaded.state.compatibilityShadowRevision < loaded.state.revision) {
    return persistRenewalFinancialCompatibilityShadow(loaded.state);
  }
  return loaded.state;
}

export async function resolveRenewalsForPortfolioHydration(legacyRenewals: Renewal[]) {
  const [stateBefore, pendingBefore] = await Promise.all([
    loadRenewalFinancialState(),
    loadPendingRenewalFinancialCommand(),
  ]);
  const canonicalStateWasAhead =
    stateBefore.status === "compatible" &&
    stateBefore.source === "stored" &&
    stateBefore.state.compatibilityShadowRevision < stateBefore.state.revision;
  const recoveryWasPending = pendingBefore.status === "compatible";
  try {
    const repaired = await repairRenewalFinancialCompatibilityShadow();
    return canonicalStateWasAhead || recoveryWasPending
      ? repaired?.renewals || legacyRenewals
      : legacyRenewals;
  } catch (error) {
    if (canonicalStateWasAhead && stateBefore.status === "compatible") {
      return stateBefore.state.renewals;
    }
    throw error;
  }
}

export interface CommitRenewalFinancialActionInput {
  kind: "cancelled" | "negotiated";
  renewalId?: string;
  renewalIndex?: number;
  currentRenewals: Renewal[];
  legacyOutcomes: SubscriptionSavingsOutcome[];
  nextCycleAmountCents?: number;
  effectiveDate?: string;
  occurredAt?: string | number | Date;
  attribution?: Partial<RenewalOpportunityAttribution>;
}

export interface CommitRenewalFinancialActionResult {
  state: RenewalFinancialStateV2;
  renewals: Renewal[];
  outcomes: SubscriptionSavingsOutcome[];
  shadowSynced: boolean;
  shadowError: unknown | null;
  alreadyApplied: boolean;
}

export interface CommitRenewalFinancialRenewalMutationInput {
  currentRenewals: Renewal[];
  nextRenewals: Renewal[];
  legacyOutcomes: SubscriptionSavingsOutcome[];
  occurredAt?: string | number | Date;
}

function normalizeRenewalList(renewals: Renewal[]) {
  const normalized = renewals.map((entry) =>
    normalizeRenewalForFinancialState(entry, { allowGeneratedId: true })
  );
  if (normalized.some((entry) => !entry)) {
    throw new Error("The renewal list contains an invalid record");
  }
  return normalized as Renewal[];
}

export async function reconcileRenewalFinancialStateForRuntime({
  currentRenewals: inputRenewals,
  legacyOutcomes,
  occurredAt: occurredAtInput,
  requireCurrentSnapshot = false,
}: {
  currentRenewals: Renewal[];
  legacyOutcomes: SubscriptionSavingsOutcome[];
  occurredAt?: string | number | Date;
  requireCurrentSnapshot?: boolean;
}) {
  const occurredAt = timestamp(occurredAtInput);
  const currentRenewals = normalizeRenewalList(inputRenewals);
  const [stateBefore, pendingBefore] = await Promise.all([
    loadRenewalFinancialState(),
    loadPendingRenewalFinancialCommand(),
  ]);
  const canonicalStateWasAhead =
    stateBefore.status === "compatible" &&
    stateBefore.source === "stored" &&
    stateBefore.state.compatibilityShadowRevision < stateBefore.state.revision;
  const recoveryWasPending = pendingBefore.status === "compatible";
  const repaired = await repairRenewalFinancialCompatibilityShadow();
  let prepared = (canonicalStateWasAhead || recoveryWasPending) && repaired
    ? repaired
    : await prepareRenewalFinancialStateFromLegacy({
        legacyRenewals: currentRenewals,
        legacyOutcomes,
        preparedAt: occurredAt,
      });
  if (
    requireCurrentSnapshot &&
    fingerprintValue(prepared.renewals) !== fingerprintValue(currentRenewals)
  ) {
    throw new Error("The renewal list changed before this edit could be saved");
  }
  if (prepared.compatibilityShadowRevision < prepared.revision) {
    prepared = await persistRenewalFinancialCompatibilityShadow(prepared);
  }
  return prepared;
}

export async function commitRenewalFinancialRenewalMutation(
  input: CommitRenewalFinancialRenewalMutationInput
): Promise<CommitRenewalFinancialActionResult> {
  const occurredAt = timestamp(input.occurredAt);
  const currentRenewals = normalizeRenewalList(input.currentRenewals);
  const nextRenewals = normalizeRenewalList(input.nextRenewals);
  const prepared = await reconcileRenewalFinancialStateForRuntime({
    currentRenewals,
    legacyOutcomes: input.legacyOutcomes,
    occurredAt,
    requireCurrentSnapshot: true,
  });
  let state = await replaceRenewalFinancialRenewals({
    renewals: nextRenewals,
    expectedRevision: prepared.revision,
    expectedRenewalsFingerprint: fingerprintValue(prepared.renewals),
    replacedAt: occurredAt,
  });
  let shadowSynced = state.compatibilityShadowRevision === state.revision;
  let shadowError: unknown | null = null;
  if (!shadowSynced) {
    try {
      state = await persistRenewalFinancialCompatibilityShadow(state);
      shadowSynced = true;
    } catch (error) {
      shadowError = error;
    }
  }
  return {
    state,
    renewals: state.renewals,
    outcomes: toLegacySubscriptionSavingsOutcomes(state.outcomes),
    shadowSynced,
    shadowError,
    alreadyApplied: fingerprintValue(currentRenewals) === fingerprintValue(nextRenewals),
  };
}

export async function commitRenewalFinancialAction(
  input: CommitRenewalFinancialActionInput
): Promise<CommitRenewalFinancialActionResult> {
  const occurredAt = timestamp(input.occurredAt);
  const normalizedInputRenewals = normalizeRenewalList(input.currentRenewals);
  const inputRenewal = input.renewalId
    ? normalizedInputRenewals.find((entry) => String(entry?.id || "") === input.renewalId)
    : normalizedInputRenewals[input.renewalIndex ?? -1];
  if (!inputRenewal) throw new Error("The renewal changed before the action could be recorded");
  const renewalId = String(inputRenewal.id || "");
  const commandId = `renewal-command:${fingerprintValue({
    kind: input.kind,
    renewalId,
    occurredAt,
    effectiveDate: input.effectiveDate || dateKey(occurredAt),
    nextCycleAmountCents: input.nextCycleAmountCents ?? null,
  })}`;

  const [stateBefore, pendingBefore] = await Promise.all([
    loadRenewalFinancialState(),
    loadPendingRenewalFinancialCommand(),
  ]);
  const canonicalStateWasAhead =
    stateBefore.status === "compatible" &&
    stateBefore.source === "stored" &&
    stateBefore.state.compatibilityShadowRevision < stateBefore.state.revision;
  const recoveryWasPending = pendingBefore.status === "compatible";
  const repaired = await repairRenewalFinancialCompatibilityShadow();
  const priorState = repaired?.outcomes.some((outcome) => outcome.commandId === commandId)
    ? repaired
    : null;
  if (priorState) {
    return {
      state: priorState,
      renewals: priorState.renewals,
      outcomes: toLegacySubscriptionSavingsOutcomes(priorState.outcomes),
      shadowSynced: priorState.compatibilityShadowRevision === priorState.revision,
      shadowError: null,
      alreadyApplied: true,
    };
  }

  const prepared = (canonicalStateWasAhead || recoveryWasPending) && repaired
    ? repaired
    : await prepareRenewalFinancialStateFromLegacy({
        legacyRenewals: input.currentRenewals,
        legacyOutcomes: input.legacyOutcomes,
        preparedAt: occurredAt,
      });
  const renewal = prepared.renewals.find((entry) => String(entry.id || "") === renewalId);
  if (!renewal) throw new Error("The renewal changed before the action could be recorded");

  const evidenceFingerprint = input.attribution?.evidenceFingerprint || fingerprintValue({
    renewal: fingerprintRenewal(renewal),
    kind: input.kind,
    nextCycleAmountCents: input.nextCycleAmountCents ?? 0,
  });
  const sourceAttribution: RenewalOpportunityAttribution = {
    sourceType: "renewal_savings",
    originSource: input.attribution ? "potential_opportunities" : "manual",
    opportunityId: input.attribution?.opportunityId || `manual:${renewalId}`,
    evidenceFingerprint,
    observedAt: input.attribution?.observedAt || dateKey(occurredAt),
  };
  const commandBase = {
    commandId,
    expectedRevision: prepared.revision,
    renewalId,
    expectedRenewalFingerprint: fingerprintRenewal(renewal),
    sourceAttribution,
    occurredAt,
    calculationPolicyVersion: CALCULATION_POLICY_VERSION,
  };
  const command: RenewalFinancialCommand = input.kind === "cancelled"
    ? {
        ...commandBase,
        kind: "record_cancellation",
        effectiveDate: input.effectiveDate || dateKey(occurredAt),
      }
    : {
        ...commandBase,
        kind: "record_negotiation",
        nextCycleAmountCents: Math.round(Number(input.nextCycleAmountCents)),
      };
  let committed;
  try {
    committed = await commitRenewalFinancialCommand(command, {
      resolveEvidenceFingerprint: () => evidenceFingerprint,
      preparedAt: occurredAt,
    });
  } catch (error) {
    const recovery = await recoverPendingRenewalFinancialCommand({
      resolveEvidenceFingerprint: () => evidenceFingerprint,
    });
    if (recovery.status !== "recovered" && recovery.status !== "already_applied") throw error;
    committed = recovery.result;
  }
  if (committed.status === "rejected") {
    throw new Error(`Renewal financial action was rejected: ${committed.reason}`);
  }

  let state = committed.state;
  let shadowSynced = false;
  let shadowError: unknown | null = null;
  try {
    state = await persistRenewalFinancialCompatibilityShadow(state);
    shadowSynced = true;
  } catch (error) {
    shadowError = error;
  }
  return {
    state,
    renewals: state.renewals,
    outcomes: toLegacySubscriptionSavingsOutcomes(state.outcomes),
    shadowSynced,
    shadowError,
    alreadyApplied: committed.status === "already_applied",
  };
}
