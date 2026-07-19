import type {
  BankAccount,
  Card,
  CatalystCashConfig,
  MoveCheckState,
  ParsedMoveItem,
} from "../types/index.js";

import { resolveMoveAction } from "./moveSemantics.js";
import {
  findBankAccountByRenewalPaymentId,
  findCardByRenewalPaymentId,
} from "./renewalPaymentSources.js";
import {
  isLedgerPaymentOrTransfer,
  transactionAmountCents,
  transactionDate,
  transactionId,
  transactionPaymentSourceId,
} from "./renewalLedgerLinks/normalize.js";
import type { RenewalLedgerTransaction } from "./renewalLedgerLinks/types.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const MATCH_WINDOW_DAYS = 35;
const AMOUNT_TOLERANCE_FLOOR_CENTS = 200;
const AMOUNT_TOLERANCE_RATE = 0.02;
const SUPPORTED_KINDS = new Set([
  "card-payment",
  "bank-savings-increase",
  "bank-checking-increase",
]);

export interface AuditMoveAutodetectDecision {
  transactionId: string;
  suggestedAt: string;
  dismissedAt?: string;
}

export type AuditMoveAutodetectDecisionMap = Record<string, AuditMoveAutodetectDecision>;

export interface MoveCompletionSuggestion {
  moveIndex: number;
  transactionId: string;
  transactionDate: string;
  amountCents: number;
  targetId: string;
  targetLabel: string;
  kind: "card-payment" | "bank-savings-increase" | "bank-checking-increase";
}

interface BuildMoveCompletionSuggestionsInput {
  moveItems?: ParsedMoveItem[];
  cards?: Card[];
  bankAccounts?: BankAccount[];
  financialConfig?: Partial<CatalystCashConfig>;
  transactions?: RenewalLedgerTransaction[];
  auditCreatedAt?: string | number | null;
  decisions?: AuditMoveAutodetectDecisionMap;
  moveChecks?: MoveCheckState;
  appliedMoveEffects?: Record<string, unknown>;
}

interface MatchCandidate {
  moveIndex: number;
  transactionId: string;
  transactionDate: string;
  amountCents: number;
  amountDeltaCents: number;
  targetId: string;
  targetLabel: string;
  kind: MoveCompletionSuggestion["kind"];
}

function isIncomingLedgerMovement(transaction: RenewalLedgerTransaction) {
  if (typeof transaction.isCredit === "boolean") return transaction.isCredit;
  if (typeof transaction.credit === "boolean") return transaction.credit;

  const classification = `${String(transaction.category || "").trim()} ${String(transaction.subcategory || "").trim()}`.toLowerCase();
  if (/\b(?:transfer in|incoming transfer)\b/.test(classification)) return true;
  if (/\b(?:transfer out|outgoing transfer)\b/.test(classification)) return false;

  const explicitCents = Number(transaction.amountCents ?? transaction.amount_cents);
  if (Number.isFinite(explicitCents) && explicitCents !== 0) return explicitCents < 0;
  const rawAmount = Number(transaction.amount);
  return Number.isFinite(rawAmount) && rawAmount < 0;
}

function calendarDayTimestamp(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? null
      : Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  }

  const raw = String(value || "").trim();
  if (!raw) return null;
  if (/^\d{12,}$/.test(raw)) return calendarDayTimestamp(Number(raw));
  const day = /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : "";
  if (!day) return null;
  const parsed = Date.parse(`${day}T12:00:00Z`);
  return Number.isFinite(parsed) ? parsed : null;
}

function isMoveAlreadyComplete(
  moveChecks: MoveCheckState,
  appliedMoveEffects: Record<string, unknown>,
  move: ParsedMoveItem,
  index: number,
) {
  let checked = false;
  if (Object.prototype.hasOwnProperty.call(moveChecks, index)) checked = Boolean(moveChecks[index]);
  const key = String(index);
  if (Object.prototype.hasOwnProperty.call(moveChecks, key)) checked = Boolean(moveChecks[key]);
  return checked || move.done === true || Boolean(appliedMoveEffects[key]);
}

function accountMatchesTarget(
  kind: MoveCompletionSuggestion["kind"],
  targetId: string,
  paymentSourceId: string,
  cards: Card[],
  bankAccounts: BankAccount[],
) {
  if (!targetId || !paymentSourceId) return false;
  if (kind === "card-payment") {
    const target = findCardByRenewalPaymentId(cards, targetId);
    const transactionAccount = findCardByRenewalPaymentId(cards, paymentSourceId);
    return Boolean(target?.id && transactionAccount?.id && target.id === transactionAccount.id);
  }

  const target = findBankAccountByRenewalPaymentId(bankAccounts, targetId);
  const transactionAccount = findBankAccountByRenewalPaymentId(bankAccounts, paymentSourceId);
  return Boolean(target?.id && transactionAccount?.id && target.id === transactionAccount.id);
}

export function buildMoveCompletionSuggestions({
  moveItems = [],
  cards = [],
  bankAccounts = [],
  financialConfig = {},
  transactions = [],
  auditCreatedAt = null,
  decisions = {},
  moveChecks = {},
  appliedMoveEffects = {},
}: BuildMoveCompletionSuggestionsInput = {}): MoveCompletionSuggestion[] {
  const auditDay = calendarDayTimestamp(auditCreatedAt);
  if (auditDay == null) return [];

  const candidates: MatchCandidate[] = [];
  for (const [moveIndex, move] of moveItems.entries()) {
    const moveKey = String(moveIndex);
    const existingDecision = decisions[moveKey];
    if (isMoveAlreadyComplete(moveChecks, appliedMoveEffects, move, moveIndex)) continue;
    if (existingDecision?.dismissedAt) continue;

    const classification = resolveMoveAction({
      move,
      cards,
      bankAccounts,
      financialConfig: financialConfig as CatalystCashConfig,
      manualOnly: false,
    });
    if (
      !classification ||
      classification.transactional !== true ||
      !SUPPORTED_KINDS.has(classification.kind)
    ) continue;

    const kind = classification.kind as MoveCompletionSuggestion["kind"];
    const targetId = String(classification.targetId || "").trim();
    const moveAmount = Number(classification.amount);
    if (!targetId || !Number.isFinite(moveAmount) || moveAmount <= 0) continue;

    const moveAmountCents = Math.round(Math.abs(moveAmount) * 100);
    const toleranceCents = Math.max(
      AMOUNT_TOLERANCE_FLOOR_CENTS,
      Math.round(moveAmountCents * AMOUNT_TOLERANCE_RATE),
    );

    for (const transaction of transactions) {
      if (
        transaction.pending === true ||
        !isLedgerPaymentOrTransfer(transaction) ||
        !isIncomingLedgerMovement(transaction)
      ) continue;
      const id = transactionId(transaction);
      if (existingDecision?.transactionId && id !== existingDecision.transactionId) continue;
      const date = transactionDate(transaction);
      const transactionDay = calendarDayTimestamp(date);
      if (!id || transactionDay == null) continue;
      const ageDays = (transactionDay - auditDay) / DAY_MS;
      if (ageDays < 0 || ageDays > MATCH_WINDOW_DAYS) continue;

      const amountCents = transactionAmountCents(transaction);
      const amountDeltaCents = Math.abs(amountCents - moveAmountCents);
      if (!amountCents || amountDeltaCents > toleranceCents) continue;
      if (!accountMatchesTarget(
        kind,
        targetId,
        transactionPaymentSourceId(transaction),
        cards,
        bankAccounts,
      )) continue;

      candidates.push({
        moveIndex,
        transactionId: id,
        transactionDate: date,
        amountCents,
        amountDeltaCents,
        targetId,
        targetLabel: String(classification.targetLabel || "Account").trim() || "Account",
        kind,
      });
    }
  }

  candidates.sort((left, right) => (
    left.amountDeltaCents - right.amountDeltaCents ||
    left.moveIndex - right.moveIndex ||
    left.transactionDate.localeCompare(right.transactionDate) ||
    left.transactionId.localeCompare(right.transactionId)
  ));

  const usedMoves = new Set<number>();
  const usedTransactions = new Set<string>();
  const suggestions: MoveCompletionSuggestion[] = [];
  for (const candidate of candidates) {
    if (usedMoves.has(candidate.moveIndex) || usedTransactions.has(candidate.transactionId)) continue;
    usedMoves.add(candidate.moveIndex);
    usedTransactions.add(candidate.transactionId);
    const { amountDeltaCents: _amountDeltaCents, ...suggestion } = candidate;
    suggestions.push(suggestion);
  }

  return suggestions.sort((left, right) => left.moveIndex - right.moveIndex);
}
