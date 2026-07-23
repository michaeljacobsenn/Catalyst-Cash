import type { Renewal } from "../../types/index.js";
import { reanchorRenewal } from "../renewalSchedule.js";

import {
  fingerprintRenewal,
  fingerprintValue,
  normalizeRenewalFinancialCommand,
  normalizeRenewalFinancialState,
} from "./normalize.js";
import {
  MAX_RENEWAL_FINANCIAL_COMMAND_RECEIPTS,
  type ApplyRenewalFinancialCommandResult,
  type RenewalFinancialCommand,
  type RenewalFinancialCommandRejectionReason,
  type RenewalFinancialCommandReceipt,
  type RenewalFinancialOutcomeV2,
  type RenewalFinancialStateV2,
} from "./types.js";
import {
  buildCancellationAbsenceWindow,
  MAX_RENEWAL_LEDGER_VERIFIED_CENTS,
} from "./ledgerVerificationPolicy.js";

function annualizeCycleCents(cycleCents: number, interval: number, intervalUnit: string) {
  const cents = Math.max(0, Math.round(cycleCents));
  const amount = Math.max(1, Math.round(Number(interval) || 1));
  const unit = String(intervalUnit || "months").trim().toLowerCase();
  if (unit === "one-time" || unit === "once") return cents;
  if (unit.startsWith("day")) return Math.round((cents * 365) / amount);
  if (unit.startsWith("week")) return Math.round((cents * 52) / amount);
  if (unit.startsWith("year") || unit === "annual" || unit === "annually") return Math.round(cents / amount);
  return Math.round((cents * 12) / amount);
}

function priorCommand(
  state: RenewalFinancialStateV2,
  commandId: string
): { commandFingerprint: string; receipt: RenewalFinancialCommandReceipt } | null {
  const receipt = state.recentReceipts.find((entry) => entry.commandId === commandId);
  if (receipt) return { commandFingerprint: receipt.commandFingerprint, receipt };
  const outcome = state.outcomes.find((entry) =>
    entry.commandId === commandId ||
    entry.verificationCommandId === commandId ||
    entry.endedByCommandId === commandId
  );
  if (!outcome) return null;
  const isVerification = outcome.verificationCommandId === commandId;
  const isEnding = outcome.endedByCommandId === commandId;
  const commandFingerprint = isVerification
    ? outcome.verificationCommandFingerprint
    : isEnding
      ? outcome.endedByCommandFingerprint
      : outcome.commandFingerprint;
  const committedRevision = isVerification
    ? outcome.verificationCommittedRevision
    : isEnding
      ? outcome.endedCommittedRevision
      : outcome.committedRevision;
  const committedAt = isVerification
    ? outcome.verifiedAt
    : isEnding
      ? outcome.endedAt
      : outcome.actionRecordedAt;
  if (!commandFingerprint || !committedRevision || !committedAt) return null;
  return {
    commandFingerprint,
    receipt: {
      commandId,
      commandFingerprint,
      committedRevision,
      committedAt,
      renewalId: outcome.renewalId,
      outcomeId: outcome.id,
    },
  };
}

function buildActionMutation(
  renewal: Renewal,
  command: Extract<RenewalFinancialCommand, { kind: "record_cancellation" | "record_negotiation" }>,
  commandFingerprint: string,
  nextRevision: number
): { renewal: Renewal; outcome: RenewalFinancialOutcomeV2 } | null {
  const currentCycleCents = Math.round(Math.max(0, Number(renewal.amount) || 0) * 100);
  const beforeAnnualCents = annualizeCycleCents(currentCycleCents, renewal.interval, renewal.intervalUnit);
  if (beforeAnnualCents <= 0) return null;
  if (command.kind === "record_cancellation") {
    if (renewal.status === "cancelled" || renewal.isCancelled) return null;
    const outcomeId = `outcome:${command.commandId}`;
    return {
      renewal: {
        ...renewal,
        status: "cancelled",
        isCancelled: true,
        cancelledAt: command.effectiveDate,
      },
      outcome: {
        id: outcomeId,
        commandId: command.commandId,
        commandFingerprint,
        committedRevision: nextRevision,
        kind: "cancelled",
        renewalId: command.renewalId,
        beforeAnnualCents,
        afterAnnualCents: 0,
        cycleSavingsCents: currentCycleCents,
        ...(renewal.nextDue ? { nextDue: renewal.nextDue } : {}),
        effectiveDate: command.effectiveDate,
        interval: renewal.interval,
        intervalUnit: renewal.intervalUnit,
        actionRecordedAt: command.occurredAt,
        verificationStatus: "action_recorded",
        calculationPolicyVersion: command.calculationPolicyVersion,
        sourceAttribution: command.sourceAttribution,
        label: renewal.name,
      },
    };
  }
  if (renewal.status === "cancelled" || renewal.isCancelled) return null;
  if (command.nextCycleAmountCents <= 0 || command.nextCycleAmountCents >= currentCycleCents) return null;
  const afterAnnualCents = annualizeCycleCents(
    command.nextCycleAmountCents,
    renewal.interval,
    renewal.intervalUnit
  );
  if (afterAnnualCents >= beforeAnnualCents) return null;
  return {
    renewal: {
      ...renewal,
      amount: command.nextCycleAmountCents / 100,
      negotiatedAt: command.occurredAt,
      savingsOutcomeKind: "negotiated",
    },
    outcome: {
      id: `outcome:${command.commandId}`,
      commandId: command.commandId,
      commandFingerprint,
      committedRevision: nextRevision,
      kind: "negotiated",
      renewalId: command.renewalId,
      beforeAnnualCents,
      afterAnnualCents,
      cycleSavingsCents: currentCycleCents - command.nextCycleAmountCents,
      ...(renewal.nextDue ? { nextDue: renewal.nextDue } : {}),
      interval: renewal.interval,
      intervalUnit: renewal.intervalUnit,
      actionRecordedAt: command.occurredAt,
      verificationStatus: "action_recorded",
      calculationPolicyVersion: command.calculationPolicyVersion,
      sourceAttribution: command.sourceAttribution,
      label: renewal.name,
    },
  };
}

function buildVerificationMutation(
  state: RenewalFinancialStateV2,
  renewal: Renewal,
  command: Extract<RenewalFinancialCommand, { kind: "record_ledger_verification" }>,
  commandFingerprint: string,
  nextRevision: number
): { outcomes: RenewalFinancialOutcomeV2[]; outcome: RenewalFinancialOutcomeV2 } | RenewalFinancialCommandRejectionReason {
  const targetIndex = state.outcomes.findIndex((outcome) =>
    outcome.id === command.outcomeId && outcome.renewalId === command.renewalId
  );
  if (targetIndex < 0) return "outcome_missing";
  const target = state.outcomes[targetIndex];
  if (!target || target.endedAt || target.verificationStatus !== "action_recorded") return "invalid_transition";
  if (command.verifiedAt < target.actionRecordedAt) return "invalid_transition";
  if (state.outcomes.some((outcome, index) =>
    index !== targetIndex &&
    outcome.verificationSource === command.verificationSource &&
    outcome.verificationEvidenceId === command.verificationEvidenceId
  )) return "evidence_reused";

  const cycleSavingsCents = Math.round(Number(target.cycleSavingsCents));
  if (
    !Number.isSafeInteger(cycleSavingsCents) || cycleSavingsCents <= 0 ||
    cycleSavingsCents > MAX_RENEWAL_LEDGER_VERIFIED_CENTS
  ) return "invalid_transition";

  let verifiedCents = 0;
  if (target.kind === "negotiated") {
    if (command.verificationSource !== "ledger_transaction") return "invalid_transition";
    const evidenceAmountCents = Math.round(Number(command.evidenceAmountCents));
    const currentCycleCents = Math.round(Math.max(0, Number(renewal.amount) || 0) * 100);
    const beforeCycleCents = currentCycleCents + cycleSavingsCents;
    if (
      !Number.isSafeInteger(evidenceAmountCents) || evidenceAmountCents <= 0 ||
      evidenceAmountCents !== currentCycleCents || evidenceAmountCents >= beforeCycleCents
    ) return "invalid_transition";
    verifiedCents = beforeCycleCents - evidenceAmountCents;
  } else {
    if (command.verificationSource !== "ledger_absence_window") return "invalid_transition";
    const expectedWindow = target.nextDue ? buildCancellationAbsenceWindow(target.nextDue) : null;
    const effectiveDate = target.effectiveDate || target.actionRecordedAt.slice(0, 10);
    if (
      !expectedWindow || command.absenceWindowStart !== expectedWindow.start ||
      command.absenceWindowEnd !== expectedWindow.end || command.verifiedAt.slice(0, 10) <= expectedWindow.end ||
      effectiveDate >= expectedWindow.start
    ) return "invalid_transition";
    verifiedCents = cycleSavingsCents;
  }
  if (
    !Number.isSafeInteger(verifiedCents) || verifiedCents <= 0 ||
    verifiedCents > MAX_RENEWAL_LEDGER_VERIFIED_CENTS || verifiedCents > target.beforeAnnualCents
  ) return "invalid_transition";

  const outcome: RenewalFinancialOutcomeV2 = {
    ...target,
    verificationStatus: "ledger_verified",
    verifiedCents,
    verifiedAt: command.verifiedAt,
    verificationSource: command.verificationSource,
    verificationEvidenceId: command.verificationEvidenceId,
    verificationCommandId: command.commandId,
    verificationCommandFingerprint: commandFingerprint,
    verificationCommittedRevision: nextRevision,
    calculationPolicyVersion: command.calculationPolicyVersion,
  };
  return {
    outcome,
    outcomes: state.outcomes.map((entry, index) => index === targetIndex ? outcome : entry),
  };
}

function buildRestoreMutation(
  state: RenewalFinancialStateV2,
  renewal: Renewal,
  command: Extract<RenewalFinancialCommand, { kind: "record_restore" }>,
  commandFingerprint: string,
  nextRevision: number
): { renewal: Renewal; outcomes: RenewalFinancialOutcomeV2[]; outcome: RenewalFinancialOutcomeV2 } | RenewalFinancialCommandRejectionReason {
  if (renewal.status !== "cancelled" && !renewal.isCancelled) return "invalid_transition";
  const target = state.outcomes.find((outcome) =>
    outcome.id === command.outcomeId &&
    outcome.renewalId === command.renewalId &&
    outcome.kind === "cancelled" &&
    !outcome.endedAt
  );
  if (!target) return "outcome_missing";
  const outcomes = state.outcomes.map((outcome) =>
    outcome.renewalId === command.renewalId && outcome.kind === "cancelled" && !outcome.endedAt
      ? {
          ...outcome,
          endedAt: command.occurredAt,
          ...(outcome.id === target.id
            ? {
                endedByCommandId: command.commandId,
                endedByCommandFingerprint: commandFingerprint,
                endedCommittedRevision: nextRevision,
              }
            : {}),
          supersededByCommandId: command.commandId,
        }
      : outcome
  );
  return {
    renewal: reanchorRenewal(renewal, command.restartDate),
    outcomes,
    outcome: outcomes.find((outcome) => outcome.id === target.id) as RenewalFinancialOutcomeV2,
  };
}

export function applyRenewalFinancialCommand(
  state: RenewalFinancialStateV2,
  rawCommand: RenewalFinancialCommand,
  { resolvedEvidenceFingerprint }: { resolvedEvidenceFingerprint: string }
): ApplyRenewalFinancialCommandResult {
  const command = normalizeRenewalFinancialCommand(rawCommand);
  if (!command) return { status: "rejected", state, reason: "invalid_command" };
  const commandFingerprint = fingerprintValue(command);
  const prior = priorCommand(state, command.commandId);
  if (prior) {
    return prior.commandFingerprint === commandFingerprint
      ? { status: "already_applied", state, receipt: prior.receipt }
      : { status: "rejected", state, reason: "command_id_conflict" };
  }
  if (command.expectedRevision !== state.revision) {
    return { status: "rejected", state, reason: "stale_revision" };
  }
  const renewalIndex = state.renewals.findIndex((entry) => entry.id === command.renewalId);
  if (renewalIndex < 0) return { status: "rejected", state, reason: "renewal_missing" };
  const renewal = state.renewals[renewalIndex];
  if (!renewal || fingerprintRenewal(renewal) !== command.expectedRenewalFingerprint) {
    return { status: "rejected", state, reason: "renewal_changed" };
  }
  if (resolvedEvidenceFingerprint !== command.sourceAttribution.evidenceFingerprint) {
    return { status: "rejected", state, reason: "evidence_changed" };
  }
  const nextRevision = state.revision + 1;
  const actionMutation = command.kind === "record_cancellation" || command.kind === "record_negotiation"
    ? buildActionMutation(renewal, command, commandFingerprint, nextRevision)
    : null;
  const verificationMutation = command.kind === "record_ledger_verification"
    ? buildVerificationMutation(state, renewal, command, commandFingerprint, nextRevision)
    : null;
  const restoreMutation = command.kind === "record_restore"
    ? buildRestoreMutation(state, renewal, command, commandFingerprint, nextRevision)
    : null;
  const rejection = typeof verificationMutation === "string"
    ? verificationMutation
    : typeof restoreMutation === "string"
      ? restoreMutation
      : null;
  if (rejection) return { status: "rejected", state, reason: rejection };
  if (!actionMutation && !verificationMutation && !restoreMutation) {
    return { status: "rejected", state, reason: "invalid_transition" };
  }
  const mutatedOutcome = actionMutation?.outcome ||
    (verificationMutation && typeof verificationMutation === "object" ? verificationMutation.outcome : null) ||
    (restoreMutation && typeof restoreMutation === "object" ? restoreMutation.outcome : null);
  if (!mutatedOutcome) return { status: "rejected", state, reason: "invariant_failed" };
  const receipt: RenewalFinancialCommandReceipt = {
    commandId: command.commandId,
    commandFingerprint,
    committedRevision: nextRevision,
    committedAt: command.occurredAt,
    renewalId: command.renewalId,
    outcomeId: mutatedOutcome.id,
  };
  const candidate: RenewalFinancialStateV2 = {
    ...state,
    revision: nextRevision,
    updatedAt: command.occurredAt,
    renewals: state.renewals.map((entry, index) => index === renewalIndex
      ? actionMutation?.renewal || (restoreMutation && typeof restoreMutation === "object" ? restoreMutation.renewal : entry)
      : entry),
    outcomes: actionMutation
      ? [
          ...state.outcomes.map((outcome) =>
            outcome.renewalId === command.renewalId && !outcome.endedAt
              ? {
                  ...outcome,
                  endedAt: command.occurredAt,
                  supersededByCommandId: command.commandId,
                }
              : outcome
          ),
          actionMutation.outcome,
        ]
      : verificationMutation && typeof verificationMutation === "object"
        ? verificationMutation.outcomes
        : restoreMutation && typeof restoreMutation === "object"
          ? restoreMutation.outcomes
          : state.outcomes,
    recentReceipts: [...state.recentReceipts, receipt].slice(-MAX_RENEWAL_FINANCIAL_COMMAND_RECEIPTS),
  };
  const normalized = normalizeRenewalFinancialState(candidate);
  return normalized.status === "compatible"
    ? { status: "applied", state: normalized.value, receipt }
    : { status: "rejected", state, reason: "invariant_failed" };
}
