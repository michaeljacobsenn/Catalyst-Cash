import {
  deleteExpiredPlaidLinkAttempts,
  getPlaidLinkAttempt,
  normalizePlaidLinkAttemptId,
  resolvePlaidLinkAttemptReadState,
} from "../lib/plaidLinkAttempts.js";

// Metadata-only status read for persisted OAuth resume: answers "did this
// attempt already finish?" from our own D1 row. Never touches a Plaid API.
export async function handlePlaidLinkAttemptStatusRoute(context) {
  if (context.url.pathname !== "/plaid/link-attempt") return null;
  const { env, cors, buildHeaders, plaidActor, reqBody, workerLog } = context;

  const linkAttemptId = normalizePlaidLinkAttemptId(reqBody.linkAttemptId);
  if (!linkAttemptId) {
    return new Response(JSON.stringify({ error: "invalid_link_attempt_id" }), {
      status: 400,
      headers: buildHeaders(cors, { "Content-Type": "application/json" }),
    });
  }

  const attempt = await getPlaidLinkAttempt(env.DB, plaidActor.userId, linkAttemptId);
  const readState = resolvePlaidLinkAttemptReadState(attempt);
  if (readState.state === "expired" || readState.state === "absent") {
    try {
      await deleteExpiredPlaidLinkAttempts(env.DB, plaidActor.userId);
    } catch (cleanupErr) {
      workerLog(env, "warn", "plaid-proxy", "Failed to purge expired Plaid link attempts", {
        error: cleanupErr,
      });
    }
  }

  return new Response(
    JSON.stringify({
      state: readState.state,
      ...(readState.itemId ? { itemId: readState.itemId } : {}),
      ...(Number.isFinite(readState.retryAfterMs) ? { retryAfterMs: readState.retryAfterMs } : {}),
      ...(readState.lastErrorCode ? { lastErrorCode: readState.lastErrorCode } : {}),
    }),
    {
      status: 200,
      headers: buildHeaders(cors, { "Content-Type": "application/json" }),
    }
  );
}
