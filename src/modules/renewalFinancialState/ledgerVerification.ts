import {
  describeRenewalLedgerTransaction,
  transactionDate,
  transactionFingerprint,
  transactionId,
} from "../renewalLedgerLinks/normalize.js";
import { matchRenewalLedgerTransactions } from "../renewalLedgerLinks/matcher.js";
import type {
  RenewalLedgerLinkStoreV1,
  RenewalLedgerTransaction,
} from "../renewalLedgerLinks/types.js";

import { fingerprintRenewal, fingerprintValue } from "./normalize.js";
import {
  buildCancellationAbsenceWindow,
  isFreshLedgerObservation,
} from "./ledgerVerificationPolicy.js";
import type {
  RecordRenewalLedgerVerificationCommand,
  RenewalFinancialOutcomeV2,
  RenewalFinancialStateV2,
} from "./types.js";

export const RENEWAL_LEDGER_VERIFICATION_POLICY_VERSION = "renewal-ledger-evidence-v1";

interface TransactionSnapshotStatus {
  kind?: unknown;
  completeItemIds?: unknown;
  lastSyncedAt?: unknown;
}

export interface RenewalLedgerVerificationSnapshot {
  transactions: RenewalLedgerTransaction[];
  linkStore: RenewalLedgerLinkStoreV1;
  linksCompatible: boolean;
  fetchedAt?: unknown;
  stale?: boolean;
  historyRetainedDays?: unknown;
  transactionSnapshot?: TransactionSnapshotStatus | null;
}

function timestamp(value: unknown) {
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : "";
}

function cleanTexts(value: unknown) {
  return [...new Set((Array.isArray(value) ? value : []).map((entry) => String(entry || "").trim()).filter(Boolean))];
}

function transactionScope(transaction: RenewalLedgerTransaction) {
  const source = transaction as RenewalLedgerTransaction & {
    itemId?: unknown;
    item_id?: unknown;
    _plaidConnectionId?: unknown;
  };
  return String(source.itemId || source.item_id || source._plaidConnectionId || "").trim();
}

function observation(snapshot: RenewalLedgerVerificationSnapshot, nowMs: number) {
  if (snapshot.stale || !isFreshLedgerObservation(snapshot.fetchedAt, nowMs)) return null;
  const observedAt = timestamp(snapshot.transactionSnapshot?.lastSyncedAt);
  if (!observedAt || !isFreshLedgerObservation(observedAt, nowMs)) return null;
  return observedAt;
}

function commandBase({
  state,
  outcome,
  observedAt,
  evidenceFingerprint,
}: {
  state: RenewalFinancialStateV2;
  outcome: RenewalFinancialOutcomeV2;
  observedAt: string;
  evidenceFingerprint: string;
}) {
  const renewal = state.renewals.find((entry) => String(entry.id || "") === outcome.renewalId);
  if (!renewal) return null;
  return {
    commandId: `renewal-command:${fingerprintValue({
      kind: "record_ledger_verification",
      outcomeId: outcome.id,
      evidenceFingerprint,
    })}`,
    expectedRevision: state.revision,
    renewalId: outcome.renewalId,
    expectedRenewalFingerprint: fingerprintRenewal(renewal),
    sourceAttribution: {
      sourceType: "renewal_savings" as const,
      ...(outcome.sourceAttribution?.originSource
        ? { originSource: outcome.sourceAttribution.originSource }
        : {}),
      opportunityId: outcome.sourceAttribution?.opportunityId || `ledger:${outcome.renewalId}`,
      evidenceFingerprint,
      observedAt: observedAt.slice(0, 10),
    },
    occurredAt: observedAt,
    calculationPolicyVersion: RENEWAL_LEDGER_VERIFICATION_POLICY_VERSION,
  };
}

function usedEvidenceIds(state: RenewalFinancialStateV2, targetOutcomeId: string) {
  return new Set(state.outcomes
    .filter((outcome) => outcome.id !== targetOutcomeId && outcome.verificationEvidenceId)
    .map((outcome) => `${outcome.verificationSource}:${outcome.verificationEvidenceId}`));
}

function deriveNegotiationCommand({
  state,
  outcome,
  snapshot,
  observedAt,
}: {
  state: RenewalFinancialStateV2;
  outcome: RenewalFinancialOutcomeV2;
  snapshot: RenewalLedgerVerificationSnapshot;
  observedAt: string;
}): RecordRenewalLedgerVerificationCommand | null {
  const renewal = state.renewals.find((entry) => String(entry.id || "") === outcome.renewalId);
  if (!renewal || outcome.kind !== "negotiated") return null;
  const expectedAmountCents = Math.round(Math.max(0, Number(renewal.amount) || 0) * 100);
  if (expectedAmountCents <= 0 || Math.round(Number(outcome.cycleSavingsCents)) <= 0) return null;
  const matchResult = matchRenewalLedgerTransactions({
    store: snapshot.linkStore,
    renewals: state.renewals,
    transactions: snapshot.transactions,
  });
  const actionDate = outcome.actionRecordedAt.slice(0, 10);
  const observationDate = observedAt.slice(0, 10);
  const used = usedEvidenceIds(state, outcome.id);
  const candidates = (matchResult.byRenewalId.get(outcome.renewalId) || [])
    .filter((match) =>
      match.state === "linked" &&
      match.renewalId === outcome.renewalId &&
      match.competingRenewalIds.length === 0
    )
    .map((match) => ({ match, transaction: matchResult.transactionsById.get(match.transactionId) }))
    .filter((entry): entry is typeof entry & { transaction: RenewalLedgerTransaction } => Boolean(entry.transaction))
    .filter(({ transaction }) => {
      const descriptor = describeRenewalLedgerTransaction(transaction);
      const date = descriptor.date;
      return descriptor.eligible &&
        !matchResult.fingerprintCollisions.has(descriptor.fingerprint) &&
        date > actionDate && date <= observationDate &&
        descriptor.amountCents === expectedAmountCents;
    })
    .sort((left, right) =>
      transactionDate(left.transaction).localeCompare(transactionDate(right.transaction)) ||
      transactionId(left.transaction).localeCompare(transactionId(right.transaction))
    );
  for (const { transaction } of candidates) {
    const id = transactionId(transaction);
    const evidenceId = `ledger-transaction:${fingerprintValue({ id })}`;
    if (!id || used.has(`ledger_transaction:${evidenceId}`)) continue;
    const descriptor = describeRenewalLedgerTransaction(transaction);
    const evidenceFingerprint = fingerprintValue({
      policy: RENEWAL_LEDGER_VERIFICATION_POLICY_VERSION,
      source: "ledger_transaction",
      outcomeId: outcome.id,
      transactionId: id,
      transactionFingerprint: descriptor.fingerprint,
      transactionDate: descriptor.date,
      amountCents: descriptor.amountCents,
      observedAt,
    });
    const base = commandBase({ state, outcome, observedAt, evidenceFingerprint });
    if (!base) return null;
    return {
      ...base,
      kind: "record_ledger_verification",
      outcomeId: outcome.id,
      verificationSource: "ledger_transaction",
      verificationEvidenceId: evidenceId,
      verifiedAt: observedAt,
      evidenceAmountCents: descriptor.amountCents,
    };
  }
  return null;
}

function deriveCancellationCommand({
  state,
  outcome,
  snapshot,
  observedAt,
}: {
  state: RenewalFinancialStateV2;
  outcome: RenewalFinancialOutcomeV2;
  snapshot: RenewalLedgerVerificationSnapshot;
  observedAt: string;
}): RecordRenewalLedgerVerificationCommand | null {
  if (outcome.kind !== "cancelled" || snapshot.transactionSnapshot?.kind !== "full") return null;
  const window = outcome.nextDue ? buildCancellationAbsenceWindow(outcome.nextDue) : null;
  if (!window || observedAt.slice(0, 10) <= window.end) return null;
  const effectiveDate = outcome.effectiveDate || outcome.actionRecordedAt.slice(0, 10);
  if (effectiveDate >= window.start) return null;
  const retainedDays = Math.floor(Number(snapshot.historyRetainedDays));
  const requiredHistoryDays = Math.ceil(
    (Date.parse(`${observedAt.slice(0, 10)}T12:00:00.000Z`) - Date.parse(`${window.start}T12:00:00.000Z`)) /
    86_400_000
  ) + 1;
  if (!Number.isSafeInteger(retainedDays) || retainedDays < requiredHistoryDays) return null;
  const completeItemIds = new Set(cleanTexts(snapshot.transactionSnapshot.completeItemIds));
  if (completeItemIds.size === 0) return null;
  const coveredScopes = [...completeItemIds].sort();
  const relationship = snapshot.linkStore.byRenewalId[outcome.renewalId];
  if (!relationship || relationship.mode !== "confirmed_series" || !relationship.futureMatchingApproved) return null;

  const matchResult = matchRenewalLedgerTransactions({
    store: snapshot.linkStore,
    renewals: state.renewals,
    transactions: snapshot.transactions,
  });
  const actionDate = outcome.actionRecordedAt.slice(0, 10);
  const historicalEvidence = (matchResult.byRenewalId.get(outcome.renewalId) || [])
    .filter((match) => match.state === "linked" && match.renewalId === outcome.renewalId && match.competingRenewalIds.length === 0)
    .map((match) => ({ match, transaction: matchResult.transactionsById.get(match.transactionId) }))
    .filter((entry): entry is typeof entry & { transaction: RenewalLedgerTransaction } => Boolean(entry.transaction))
    .filter(({ transaction }) => {
      const descriptor = describeRenewalLedgerTransaction(transaction);
      const scope = transactionScope(transaction);
      return descriptor.eligible &&
        descriptor.date < actionDate &&
        Boolean(scope) &&
        completeItemIds.has(scope) &&
        !matchResult.fingerprintCollisions.has(descriptor.fingerprint);
    })
    .sort((left, right) =>
      transactionDate(right.transaction).localeCompare(transactionDate(left.transaction)) ||
      transactionId(right.transaction).localeCompare(transactionId(left.transaction))
    );
  const anchor = historicalEvidence[0]?.transaction;
  if (!anchor) return null;
  const merchantKeys = new Set(relationship.merchantKeys);
  const merchantEntityIds = new Set(relationship.merchantEntityIds);
  const disqualifyingCharge = snapshot.transactions.some((transaction) => {
    const descriptor = describeRenewalLedgerTransaction(transaction);
    if (!descriptor.eligible || !completeItemIds.has(transactionScope(transaction))) return false;
    if (descriptor.date < window.start || descriptor.date > window.end) return false;
    return merchantEntityIds.has(descriptor.merchantEntityId) || merchantKeys.has(descriptor.merchantKey);
  });
  if (disqualifyingCharge) return null;

  const evidenceFingerprint = fingerprintValue({
    policy: RENEWAL_LEDGER_VERIFICATION_POLICY_VERSION,
      source: "ledger_absence_window",
      outcomeId: outcome.id,
      coveredScopes,
      window,
      effectiveDate,
    observedAt,
    anchorId: transactionId(anchor),
    anchorFingerprint: transactionFingerprint(anchor),
      linkUpdatedAt: relationship.updatedAt,
  });
  const evidenceId = `ledger-absence:${evidenceFingerprint}`;
  if (usedEvidenceIds(state, outcome.id).has(`ledger_absence_window:${evidenceId}`)) return null;
  const base = commandBase({ state, outcome, observedAt, evidenceFingerprint });
  if (!base) return null;
  return {
    ...base,
    kind: "record_ledger_verification",
    outcomeId: outcome.id,
    verificationSource: "ledger_absence_window",
    verificationEvidenceId: evidenceId,
    verifiedAt: observedAt,
    absenceWindowStart: window.start,
    absenceWindowEnd: window.end,
  };
}

export function deriveRenewalLedgerVerificationCommands({
  state,
  snapshot,
  now = Date.now(),
}: {
  state: RenewalFinancialStateV2;
  snapshot: RenewalLedgerVerificationSnapshot;
  now?: number | Date;
}) {
  if (!snapshot.linksCompatible) return [];
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(nowMs)) return [];
  const observedAt = observation(snapshot, nowMs);
  if (!observedAt) return [];
  return state.outcomes
    .filter((outcome) => !outcome.endedAt && outcome.verificationStatus === "action_recorded")
    .sort((left, right) => left.actionRecordedAt.localeCompare(right.actionRecordedAt) || left.id.localeCompare(right.id))
    .map((outcome) => outcome.kind === "negotiated"
      ? deriveNegotiationCommand({ state, outcome, snapshot, observedAt })
      : deriveCancellationCommand({ state, outcome, snapshot, observedAt }))
    .filter((command): command is RecordRenewalLedgerVerificationCommand => Boolean(command));
}

export function ledgerVerificationCommandMatchesEvidence({
  command,
  state,
  snapshot,
  now = Date.now(),
}: {
  command: RecordRenewalLedgerVerificationCommand;
  state: RenewalFinancialStateV2;
  snapshot: RenewalLedgerVerificationSnapshot;
  now?: number | Date;
}) {
  const target = state.outcomes.find((outcome) => outcome.id === command.outcomeId);
  if (
    target?.verificationCommandId === command.commandId &&
    target.verificationEvidenceId === command.verificationEvidenceId &&
    target.verificationSource === command.verificationSource &&
    target.verifiedAt === command.verifiedAt
  ) return command.sourceAttribution.evidenceFingerprint;
  const derived = deriveRenewalLedgerVerificationCommands({ state, snapshot, now })
    .find((candidate) => candidate.outcomeId === command.outcomeId);
  return derived && fingerprintValue(derived) === fingerprintValue(command)
    ? derived.sourceAttribution.evidenceFingerprint
    : null;
}
