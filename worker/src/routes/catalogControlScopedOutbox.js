// Transport is always injected: this module never looks up a credential or reaches for an
// ambient fetch. The cron binding lives one layer out, in catalogControlScopedNotice.js,
// which chooses the transport and hands it in; that keeps the lifecycle here testable
// against a synthetic transport and keeps channel choice out of the state machine.
import { resendCutoffInstant, resendPostWithinIdempotencyWindow } from "../../../shared/catalogEmailNotice.js";

import { c341CheckEffect } from "./catalogControlK1PilotPurpose.js";

const TABLE = "catalog_control_scoped_occurrence_outbox";
const ACCEPTED = new Set(["ACCEPTED", "DELIVERED", "BOUNCED"]);
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const DAY = 86_400_000;
async function identity(row) {
  const bytes = new TextEncoder().encode(JSON.stringify([row.assignment_identity, row.occurrence, row.recipient, row.sender, row.message, row.created_at]));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), byte => byte.toString(16).padStart(2, "0")).join("");
}
// Every Resend POST for a row reuses one Idempotency-Key, and Resend honours it for 24 h only,
// so a POST is automatic only while it is provably inside that window. The window is measured
// from `first_attempt_at`: written once, by the first claim, before the first POST, and never
// moved by a retry, an expired claim, a restart or an escalation. A row with no attempt yet
// (`pending`, no `first_attempt_at`) may send; any other row without readable timing evidence
// may not. A reconcile that only reads (the row carries a provider id) is never withheld.
export function scopedOutboxEmailPostAllowed(row, now, reconcile) {
  if (reconcile && row.provider_id) return true;
  if (row.first_attempt_at === null || row.first_attempt_at === undefined) return row.status === "pending";
  return resendPostWithinIdempotencyWindow(row.first_attempt_at, resendCutoffInstant(now));
}

export async function consumeScopedOccurrenceOutbox({ db, assignmentIdentity, occurrence, transport, now, reconcile = false,
  guard = null, recoveryGuard = () => false, firstDayGuard = null }) {
  if (!db || !["SYNTHETIC", "RESEND_INJECTED", "ALERT_OUTBOX"].includes(transport?.mode) || typeof transport.send !== "function" || typeof transport.reconcile !== "function" || !Number.isFinite(Date.parse(now))) throw new Error("SCOPED_OUTBOX_INJECTED_CONFIGURATION_REQUIRED");
  if (guard === false) return { status: "C341_HELD", attempted: 0 };
  const fence = guard ? " AND (" + guard.predicate + ")" : "";
  const args = guard?.args ?? [];
  const row = await db.prepare(`SELECT * FROM ${TABLE} WHERE assignment_identity = ? AND occurrence = ?`).bind(assignmentIdentity, occurrence).first();
  if (!row) return { status: "ABSENT", attempted: 0 };
  if (row.status === "sent") return { status: "sent", attempted: 0 };
  const expiredClaim = row.status === "claimed" && Date.parse(row.claimed_at) + 300_000 <= Date.parse(now);
  const allowed = reconcile ? ["unknown", "needs_attention"].includes(row.status) || expiredClaim : ["pending", "retry"].includes(row.status) && (!row.next_at || row.next_at <= now);
  if (!allowed) return { status: row.status, attempted: 0 };
  // Outside the original send, only a known provider receipt admits status-only reconciliation.
  if (guard && reconcile && (!TOKEN.test(row.provider_id || "") || transport.mode !== "RESEND_INJECTED")) {
    return { status: "C341_STATUS_RECEIPT_REQUIRED", attempted: 0 };
  }
  if (guard && !reconcile && row.provider_id) return { status: "C341_STATUS_RECONCILIATION_REQUIRED", attempted: 0 };
  const key = await identity(row);
  if (row.idempotency_key && row.idempotency_key !== key) throw new Error("SCOPED_OUTBOX_IDENTITY_CHANGED");
  // Past the window no POST is made: the row is escalated and stays visibly owed, and only an
  // operator can decide whether the first copy arrived. A withheld row must not gain timing
  // evidence it never had, so its claim leaves `first_attempt_at` exactly as it was.
  const withheld = transport.mode === "RESEND_INJECTED" && !scopedOutboxEmailPostAllowed(row, now, reconcile);
  const claim = crypto.randomUUID();
  const changed = await db.prepare(`UPDATE ${TABLE} SET status = 'claimed', claim_token = ?, claimed_at = ?, idempotency_key = ?, first_attempt_at = COALESCE(first_attempt_at, ?) WHERE assignment_identity = ? AND occurrence = ? AND status = ? AND claim_token IS ? AND recipient = ? AND sender = ? AND message = ? AND created_at = ?${fence}`).bind(claim, now, key, withheld ? null : now, assignmentIdentity, occurrence, row.status, row.claim_token, row.recipient, row.sender, row.message, row.created_at, ...args).run();
  if (Number(changed?.meta?.changes) !== 1) return { status: "CLAIM_LOST", attempted: 0 };
  if (firstDayGuard) {
    // Only this invocation owns the newly claimed row. A restart cannot reuse its send.
    const fresh = await firstDayGuard(false);
    const admitted = fresh && await db.prepare(
      `SELECT 1 AS allowed FROM ${TABLE} AS notice WHERE assignment_identity = ? AND occurrence = ?
        AND status = 'claimed' AND claim_token = ? AND idempotency_key = ?
        AND recipient = ? AND sender = ? AND message = ? AND created_at = ?
        AND EXISTS (SELECT 1 FROM catalog_control_scoped_occurrence_incidents AS incident
          WHERE incident.assignment_identity = notice.assignment_identity AND incident.occurrence = notice.occurrence
          AND incident.status = 'MISSING')
        AND NOT EXISTS (SELECT 1 FROM catalog_control_scoped_occurrence_reports AS report
          WHERE report.assignment_identity = notice.assignment_identity AND report.occurrence = notice.occurrence
          AND report.status = 'COMPLETED') AND (${fresh.predicate})`,
    ).bind(assignmentIdentity, occurrence, claim, key, row.recipient, row.sender, row.message, row.created_at, ...fresh.args).first();
    if (admitted?.allowed !== 1) return { status: "C341_EFFECT_HELD_AFTER_CLAIM", attempted: 0 };
  } else if (!await c341CheckEffect(db, guard)) return { status: "C341_EFFECT_HELD_AFTER_CLAIM", attempted: 0 };
  let result = null;
  if (!withheld) try { result = await transport[reconcile ? "reconcile" : "send"]({ idempotencyKey: key, recipient: row.recipient, sender: row.sender, text: row.message, provider: row.provider_id ? { id: row.provider_id, accepted: true } : null }); } catch { result = { kind: "UNKNOWN" }; }
  let status = "unknown", providerId = guard && reconcile ? row.provider_id : null, nextAt = null;
  if (withheld) status = "needs_attention";
  else if (ACCEPTED.has(result?.kind) && TOKEN.test(result.providerId || "")) { status = "sent"; providerId = result.providerId; }
  else if (!guard && reconcile && result?.kind === "NOT_ACCEPTED" || !reconcile && result?.kind === "TRANSIENT") {
    const delay = result.retryAfterMs ?? 60_000;
    if (Number.isSafeInteger(delay) && delay >= 0 && delay <= DAY) { status = "retry"; nextAt = new Date(Date.parse(now) + Math.max(60_000, delay)).toISOString(); }
  } else if (["PERMANENT_AUTH", "PERMANENT_RECIPIENT"].includes(result?.kind)) status = "needs_attention";
  if (status === "unknown" && Date.parse(now) - Date.parse(row.first_attempt_at || now) >= DAY) status = "needs_attention";
  // An escalation already raised is not lowered by an inconclusive answer. Without this a
  // reconcile that learns nothing writes `unknown` back over `needs_attention`, and the row
  // only re-escalates when the 24 h ambiguity clock catches up — so a permanent failure looks
  // merely ambiguous for a day, which is exactly the window an operator would act in.
  //
  // `escalated_at` rather than `status`, because a claim overwrites status with 'claimed': a
  // dispatcher that died mid-reconcile of an escalated row would otherwise leave nothing behind
  // to say it had ever been escalated, and the escalation would be lost through that door.
  if (status === "unknown" && (row.status === "needs_attention" || row.escalated_at)) status = "needs_attention";
  const escalatedAt = status === "needs_attention" ? (row.escalated_at || now) : null;
  const accepted = guard && !reconcile && status === "sent" && transport.mode === "RESEND_INJECTED";
  const attempted = reconcile || withheld ? 0 : 1;
  const firstDaySettlement = firstDayGuard && await firstDayGuard(!!accepted);
  if (firstDayGuard && !firstDaySettlement) return { status: "STALE_CLAIM", attempted };
  const resultGuard = !firstDayGuard && accepted ? recoveryGuard() : false;
  // A receipt for an already dispatched send can settle its original exclusive
  // claim during recovery. This path cannot admit another transport.
  const settlement = firstDaySettlement ? " AND (" + firstDaySettlement.predicate + ")"
    : resultGuard ? " AND ((" + guard.predicate + ") OR (" + resultGuard.predicate + "))" : fence;
  const settlementArgs = firstDaySettlement?.args ?? [...args, ...(resultGuard?.args ?? [])];
  const saved = await db.prepare(`UPDATE ${TABLE} SET status = ?, provider_id = ?, next_at = ?, escalated_at = ?, claim_token = NULL WHERE assignment_identity = ? AND occurrence = ? AND status = 'claimed' AND claim_token = ? AND idempotency_key = ?${settlement}`).bind(status, providerId, nextAt, escalatedAt, assignmentIdentity, occurrence, claim, key, ...settlementArgs).run();
  if (Number(saved?.meta?.changes) !== 1) return { status: "STALE_CLAIM", attempted };
  return { status, attempted, idempotencyKey: key, evidence: "INJECTED_NOT_LIVE", ...(withheld ? { withheld: "PROVIDER_IDEMPOTENCY_WINDOW_ELAPSED" } : {}) };
}
