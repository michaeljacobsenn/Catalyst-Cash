// Transport is always injected: this module never looks up a credential or reaches for an
// ambient fetch. The cron binding lives one layer out, in catalogControlScopedNotice.js,
// which chooses the transport and hands it in; that keeps the lifecycle here testable
// against a synthetic transport and keeps channel choice out of the state machine.
const TABLE = "catalog_control_scoped_occurrence_outbox";
const ACCEPTED = new Set(["ACCEPTED", "DELIVERED", "BOUNCED"]);
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const DAY = 86_400_000;
async function identity(row) {
  const bytes = new TextEncoder().encode(JSON.stringify([row.assignment_identity, row.occurrence, row.recipient, row.sender, row.message, row.created_at]));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), byte => byte.toString(16).padStart(2, "0")).join("");
}
export async function consumeScopedOccurrenceOutbox({ db, assignmentIdentity, occurrence, transport, now, reconcile = false }) {
  if (!db || !["SYNTHETIC", "RESEND_INJECTED", "ALERT_OUTBOX"].includes(transport?.mode) || typeof transport.send !== "function" || typeof transport.reconcile !== "function" || !Number.isFinite(Date.parse(now))) throw new Error("SCOPED_OUTBOX_INJECTED_CONFIGURATION_REQUIRED");
  const row = await db.prepare(`SELECT * FROM ${TABLE} WHERE assignment_identity = ? AND occurrence = ?`).bind(assignmentIdentity, occurrence).first();
  if (!row) return { status: "ABSENT", attempted: 0 };
  if (row.status === "sent") return { status: "sent", attempted: 0 };
  const expiredClaim = row.status === "claimed" && Date.parse(row.claimed_at) + 300_000 <= Date.parse(now);
  const allowed = reconcile ? ["unknown", "needs_attention"].includes(row.status) || expiredClaim : ["pending", "retry"].includes(row.status) && (!row.next_at || row.next_at <= now);
  if (!allowed) return { status: row.status, attempted: 0 };
  const key = await identity(row);
  if (row.idempotency_key && row.idempotency_key !== key) throw new Error("SCOPED_OUTBOX_IDENTITY_CHANGED");
  const claim = crypto.randomUUID();
  const changed = await db.prepare(`UPDATE ${TABLE} SET status = 'claimed', claim_token = ?, claimed_at = ?, idempotency_key = ?, first_attempt_at = COALESCE(first_attempt_at, ?) WHERE assignment_identity = ? AND occurrence = ? AND status = ? AND claim_token IS ? AND recipient = ? AND sender = ? AND message = ? AND created_at = ?`).bind(claim, now, key, now, assignmentIdentity, occurrence, row.status, row.claim_token, row.recipient, row.sender, row.message, row.created_at).run();
  if (Number(changed?.meta?.changes) !== 1) return { status: "CLAIM_LOST", attempted: 0 };
  let result;
  try { result = await transport[reconcile ? "reconcile" : "send"]({ idempotencyKey: key, recipient: row.recipient, sender: row.sender, text: row.message, provider: row.provider_id ? { id: row.provider_id, accepted: true } : null }); } catch { result = { kind: "UNKNOWN" }; }
  let status = "unknown", providerId = null, nextAt = null;
  if (ACCEPTED.has(result?.kind) && TOKEN.test(result.providerId || "")) { status = "sent"; providerId = result.providerId; }
  else if (reconcile && result?.kind === "NOT_ACCEPTED" || !reconcile && result?.kind === "TRANSIENT") {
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
  const saved = await db.prepare(`UPDATE ${TABLE} SET status = ?, provider_id = ?, next_at = ?, escalated_at = ?, claim_token = NULL WHERE assignment_identity = ? AND occurrence = ? AND status = 'claimed' AND claim_token = ? AND idempotency_key = ?`).bind(status, providerId, nextAt, escalatedAt, assignmentIdentity, occurrence, claim, key).run();
  if (Number(saved?.meta?.changes) !== 1) return { status: "STALE_CLAIM", attempted: reconcile ? 0 : 1 };
  return { status, attempted: reconcile ? 0 : 1, idempotencyKey: key, evidence: "INJECTED_NOT_LIVE" };
}
