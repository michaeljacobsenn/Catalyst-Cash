import { normalizeAuditHistoryNextAction, normalizeAuditRecordNextAction } from "./auditPersistence.js";

import type { AuditRecord, MoveOutcome, ParsedMoveItem } from "../types/index.js";

export interface MoveOutcomeOptions {
  move?: ParsedMoveItem | null;
  reason?: string | null;
  observedResult?: string | null;
}

function normalizeOptionalOutcomeText(value: string | null | undefined, previous: string | null | undefined) {
  if (value === undefined) return previous || null;
  return value?.trim() || null;
}

export function recordMoveOutcome(
  record: AuditRecord,
  index: string | number,
  status: MoveOutcome["status"],
  options: MoveOutcomeOptions = {}
): AuditRecord {
  const moveKey = String(index);
  const sourceMove = options.move || record.parsed?.moveItems?.[Number(index)] || null;
  const previous = record.moveOutcomes?.[moveKey] || null;
  const nextOutcomes: NonNullable<AuditRecord["moveOutcomes"]> = {
    ...(record.moveOutcomes || {}),
    [moveKey]: {
      ...(previous || {}),
      status,
      reason: normalizeOptionalOutcomeText(options.reason, previous?.reason),
      expectedImpact: sourceMove?.decisionEvidence?.expectedImpact || previous?.expectedImpact || null,
      observedResult: normalizeOptionalOutcomeText(options.observedResult, previous?.observedResult),
      updatedAt: new Date().toISOString(),
    },
  };
  return normalizeAuditRecordNextAction({ ...record, moveOutcomes: nextOutcomes }) as AuditRecord;
}

export function recordMoveOutcomeAndHistory(
  record: AuditRecord,
  history: AuditRecord[],
  index: string | number,
  status: MoveOutcome["status"],
  options: MoveOutcomeOptions = {}
) {
  const updatedRecord = recordMoveOutcome(record, index, status, options);
  const nextHistory = normalizeAuditHistoryNextAction(
    history.map((audit) => audit.ts === record.ts ? updatedRecord : audit)
  ) as AuditRecord[];
  return { updatedRecord, nextHistory };
}
