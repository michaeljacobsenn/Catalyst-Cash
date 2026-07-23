import type { Renewal } from "../../types/index.js";
import { trackPotentialOpportunityValueVerified } from "../funnelAnalytics.js";
import type { SubscriptionSavingsOutcome } from "../subscriptionSavingsOutcomes.js";

import { deriveRenewalLedgerVerificationCommands } from "./ledgerVerification.js";
import {
  cleanIsoDate,
  cleanIsoTimestamp,
  fingerprintRenewal,
  fingerprintValue,
  normalizeRenewalForFinancialState,
} from "./normalize.js";
import {
  loadLedgerVerificationSnapshot,
  persistRenewalFinancialCompatibilityShadow,
  reconcileRenewalFinancialStateForRuntime,
  repairRenewalFinancialCompatibilityShadow,
  resolveRuntimeEvidenceFingerprint,
  toLegacySubscriptionSavingsOutcomes,
  type CommitRenewalFinancialActionResult,
} from "./runtime.js";
import {
  commitRenewalFinancialCommand,
  loadPendingRenewalFinancialCommand,
  loadRenewalFinancialState,
  prepareRenewalFinancialStateFromLegacy,
  recoverPendingRenewalFinancialCommand,
} from "./storage.js";
import type {
  ApplyRenewalFinancialCommandResult,
  RecordRenewalRestoreCommand,
  RenewalFinancialCommand,
  RenewalFinancialStateV2,
} from "./types.js";

const RESTORE_POLICY_VERSION = "renewal-restore-command-v1";
const MAX_AUTO_VERIFICATIONS_PER_PASS = 100;

function timestamp(value?: string | number | Date) {
  const parsed = value instanceof Date ? value : new Date(value ?? Date.now());
  if (!Number.isFinite(parsed.getTime())) throw new TypeError("A valid lifecycle timestamp is required");
  const normalized = cleanIsoTimestamp(parsed.toISOString());
  if (!normalized) throw new TypeError("Lifecycle timestamps cannot be in the future");
  return normalized;
}

async function commitWithRecovery(
  command: RenewalFinancialCommand,
  resolveEvidenceFingerprint: () => string | null | Promise<string | null>
) {
  let committed: ApplyRenewalFinancialCommandResult;
  try {
    committed = await commitRenewalFinancialCommand(command, {
      resolveEvidenceFingerprint,
      preparedAt: command.occurredAt,
    });
  } catch (error) {
    const recovery = await recoverPendingRenewalFinancialCommand({
      resolveEvidenceFingerprint: resolveRuntimeEvidenceFingerprint,
    });
    if (recovery.status !== "recovered" && recovery.status !== "already_applied") throw error;
    committed = recovery.result;
  }
  if (committed.status === "rejected") {
    throw new Error(`Renewal lifecycle command was rejected: ${committed.reason}`);
  }
  return committed;
}

async function withCompatibilityShadow(
  state: RenewalFinancialStateV2,
  alreadyApplied: boolean
): Promise<CommitRenewalFinancialActionResult> {
  let nextState = state;
  let shadowSynced = false;
  let shadowError: unknown | null = null;
  try {
    nextState = await persistRenewalFinancialCompatibilityShadow(nextState);
    shadowSynced = true;
  } catch (error) {
    shadowError = error;
  }
  return {
    state: nextState,
    renewals: nextState.renewals,
    outcomes: toLegacySubscriptionSavingsOutcomes(nextState.outcomes),
    shadowSynced,
    shadowError,
    alreadyApplied,
  };
}

async function prepareLifecycleState({
  currentRenewals,
  legacyOutcomes,
  preparedAt,
}: {
  currentRenewals: Renewal[];
  legacyOutcomes: SubscriptionSavingsOutcome[];
  preparedAt: string;
}) {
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
  if ((canonicalStateWasAhead || recoveryWasPending) && repaired) return repaired;
  return prepareRenewalFinancialStateFromLegacy({
    legacyRenewals: currentRenewals,
    legacyOutcomes,
    preparedAt,
  });
}

export interface CommitRenewalFinancialRestoreInput {
  currentRenewals: Renewal[];
  legacyOutcomes: SubscriptionSavingsOutcome[];
  renewalId?: string;
  renewalIndex?: number;
  restartDate: string;
  occurredAt?: string | number | Date;
}

export async function commitRenewalFinancialRestore(
  input: CommitRenewalFinancialRestoreInput
): Promise<CommitRenewalFinancialActionResult> {
  const occurredAt = timestamp(input.occurredAt);
  const restartDate = cleanIsoDate(input.restartDate);
  if (!restartDate) throw new TypeError("A valid restart date is required");
  const normalizedRenewals = input.currentRenewals.map((renewal) =>
    normalizeRenewalForFinancialState(renewal, { allowGeneratedId: true })
  );
  if (normalizedRenewals.some((renewal) => !renewal)) {
    throw new Error("The renewal list contains an invalid record");
  }
  const inputRenewal = input.renewalId
    ? normalizedRenewals.find((renewal) => String(renewal?.id || "") === input.renewalId)
    : normalizedRenewals[input.renewalIndex ?? -1];
  if (!inputRenewal) throw new Error("The renewal changed before it could be restored");
  const renewalId = String(inputRenewal.id || "");
  const prepared = await prepareLifecycleState({
    currentRenewals: input.currentRenewals,
    legacyOutcomes: input.legacyOutcomes,
    preparedAt: occurredAt,
  });
  const renewal = prepared.renewals.find((entry) => String(entry.id || "") === renewalId);
  if (!renewal) throw new Error("The renewal changed before it could be restored");

  const alreadyRestored = prepared.outcomes.some((outcome) =>
    outcome.renewalId === renewalId &&
    outcome.kind === "cancelled" &&
    Boolean(outcome.endedByCommandId) &&
    renewal.status !== "cancelled" &&
    !renewal.isCancelled &&
    renewal.nextDue === restartDate
  );
  if (alreadyRestored) return withCompatibilityShadow(prepared, true);
  const target = [...prepared.outcomes].reverse().find((outcome) =>
    outcome.renewalId === renewalId && outcome.kind === "cancelled" && !outcome.endedAt
  );
  if (!target) throw new Error("No active cancellation outcome is available to restore");
  const evidenceFingerprint = fingerprintValue({
    policy: RESTORE_POLICY_VERSION,
    renewal: fingerprintRenewal(renewal),
    outcomeId: target.id,
    restartDate,
  });
  const command: RecordRenewalRestoreCommand = {
    kind: "record_restore",
    commandId: `renewal-command:${fingerprintValue({ kind: "record_restore", outcomeId: target.id, restartDate })}`,
    expectedRevision: prepared.revision,
    renewalId,
    expectedRenewalFingerprint: fingerprintRenewal(renewal),
    sourceAttribution: {
      sourceType: "renewal_savings",
      originSource: target.sourceAttribution?.originSource || "manual",
      opportunityId: target.sourceAttribution?.opportunityId || `manual:${renewalId}`,
      evidenceFingerprint,
      observedAt: occurredAt.slice(0, 10),
    },
    occurredAt,
    calculationPolicyVersion: RESTORE_POLICY_VERSION,
    outcomeId: target.id,
    restartDate,
  };
  const committed = await commitWithRecovery(command, () => evidenceFingerprint);
  return withCompatibilityShadow(committed.state, committed.status === "already_applied");
}

export interface VerifyRenewalFinancialOutcomesResult extends CommitRenewalFinancialActionResult {
  verifiedCount: number;
}

export async function verifyRenewalFinancialOutcomesFromLedger({
  now = Date.now(),
  currentRenewals,
  legacyOutcomes,
}: {
  now?: number | Date;
  currentRenewals?: Renewal[];
  legacyOutcomes?: SubscriptionSavingsOutcome[];
} = {}): Promise<VerifyRenewalFinancialOutcomesResult | null> {
  let state = currentRenewals && legacyOutcomes
    ? await reconcileRenewalFinancialStateForRuntime({
        currentRenewals,
        legacyOutcomes,
        occurredAt: now,
      })
    : await repairRenewalFinancialCompatibilityShadow();
  if (!state) return null;
  const snapshot = await loadLedgerVerificationSnapshot();
  let verifiedCount = 0;
  while (verifiedCount < MAX_AUTO_VERIFICATIONS_PER_PASS) {
    const command = deriveRenewalLedgerVerificationCommands({ state, snapshot, now })[0];
    if (!command) break;
    const sourceOutcome = state.outcomes.find((outcome) => outcome.id === command.outcomeId);
    const committed = await commitWithRecovery(
      command,
      () => command.sourceAttribution.evidenceFingerprint
    );
    state = committed.state;
    if (committed.status !== "applied") break;
    verifiedCount += 1;
    if (sourceOutcome?.sourceAttribution?.originSource === "potential_opportunities") {
      void trackPotentialOpportunityValueVerified({
        surface: "renewals",
        sourceType: "renewal_savings",
        outcome: sourceOutcome.kind,
      });
    }
  }
  if (verifiedCount === 0 && state.compatibilityShadowRevision === state.revision) {
    return {
      state,
      renewals: state.renewals,
      outcomes: toLegacySubscriptionSavingsOutcomes(state.outcomes),
      shadowSynced: true,
      shadowError: null,
      alreadyApplied: false,
      verifiedCount: 0,
    };
  }
  const result = await withCompatibilityShadow(state, false);
  return { ...result, verifiedCount };
}
