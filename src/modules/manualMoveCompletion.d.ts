import type { BankAccount, Card, CatalystCashConfig, ParsedMoveItem } from "../types/index.js";

export interface ManualMoveEffectInverse {
  cards?: Array<{ id: string; balance: unknown; balanceObservedAt?: string | null }>;
  bankAccounts?: Array<{ id: string; balance: unknown }>;
  financialConfig?: {
    fields?: Array<{ key: string; value: unknown; existed?: boolean }>;
    nonCardDebts?: Array<{ index: number; id?: string | null; balance: unknown }>;
  };
}

export interface ManualMoveEffectRecord {
  applied: true;
  appliedAt?: string;
  inverse: ManualMoveEffectInverse;
}

export interface ApplyManualMoveCompletionInput {
  moveText?: string;
  move?: ParsedMoveItem | null;
  assignment?: {
    sourceAccountId?: string | null;
    targetAccountId?: string | null;
  } | null;
  cards?: Card[];
  bankAccounts?: BankAccount[];
  financialConfig?: CatalystCashConfig;
}

export interface ApplyManualMoveCompletionResult {
  applied: boolean;
  updatedCards: Card[];
  updatedBankAccounts: BankAccount[];
  updatedFinancialConfig: CatalystCashConfig;
  summary: string | null;
  effect: ManualMoveEffectRecord | null;
}

export function applyManualMoveCompletion(
  input?: ApplyManualMoveCompletionInput
): ApplyManualMoveCompletionResult;

export interface RestoreManualMoveCompletionInput {
  effect?: ManualMoveEffectRecord | boolean | null | undefined;
  cards?: Card[];
  bankAccounts?: BankAccount[];
  financialConfig?: CatalystCashConfig;
}

export interface RestoreManualMoveCompletionResult {
  restored: boolean;
  updatedCards: Card[];
  updatedBankAccounts: BankAccount[];
  updatedFinancialConfig: CatalystCashConfig;
  summary: string | null;
}

export function isUndoableMoveEffect(effect: unknown): effect is ManualMoveEffectRecord;

export function restoreManualMoveCompletion(
  input?: RestoreManualMoveCompletionInput
): RestoreManualMoveCompletionResult;
