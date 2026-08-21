import { isHouseholdIdentityRequired } from "../lib/runtimeConfig.js";

export async function handleHouseholdRoute({
  request,
  url,
  env,
  cors,
  buildHeaders,
  resolveAuthenticatedActor,
  sha256Hex,
  buildHouseholdIntegrityTag,
  verifyHouseholdIntegrity,
  workerLog,
}) {
  if (!url.pathname.startsWith("/api/household/")) return null;
  if (url.pathname === "/api/household/sync" && request.method !== "POST") {
    return new Response(JSON.stringify({ error: "method_not_allowed" }), {
      status: 405,
      headers: buildHeaders(cors, { "Content-Type": "application/json", Allow: "POST" }),
    });
  }

  if (!env.DB) {
    return new Response(JSON.stringify({ error: "DB not configured" }), {
      status: 500,
      headers: buildHeaders(cors, { "Content-Type": "application/json" }),
    });
  }

  try {
    if (url.pathname === "/api/household/sync" && request.method === "POST") {
      const actor = await resolveAuthenticatedActor(request, env.DB, env).catch(() => null);
      // Emergency-only: disabling REQUIRE_HOUSEHOLD_IDENTITY skips the signed
      // session check, so possession of the household credential becomes sufficient.
      // Credential matching, integrity, replay, and the overwrite 403 stay enforced.
      if (!actor && isHouseholdIdentityRequired(env)) {
        return new Response(JSON.stringify({ error: "Invalid or missing identity session" }), {
          status: 401,
          headers: buildHeaders(cors, { "Content-Type": "application/json" }),
        });
      }
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return new Response(JSON.stringify({ error: "invalid_json" }), {
          status: 400,
          headers: buildHeaders(cors, { "Content-Type": "application/json" }),
        });
      }
      const action = body.action;
      const householdId = String(body?.householdId || "").trim();
      const authToken = String(body?.authToken || "").trim();
      const legacyAuthToken = String(body?.legacyAuthToken || "").trim();

      if (!householdId || !authToken || !action) {
        return new Response(
          JSON.stringify({
            error: "invalid_request",
            message: "Missing household sync credentials.",
          }),
          { status: 400, headers: buildHeaders(cors, { "Content-Type": "application/json" }) }
        );
      }

      const authTokenHash = await sha256Hex(authToken);
      const legacyAuthTokenHash = legacyAuthToken ? await sha256Hex(legacyAuthToken) : "";
      const { results } = await env.DB.prepare(
        `SELECT household_id, encrypted_blob, auth_token_hash, integrity_tag, version, last_request_id, last_updated_at
           FROM household_sync WHERE household_id = ?`
      ).bind(householdId).all();
      const existing = results?.[0] || null;
      const matchedLegacyCredential = Boolean(
        existing?.auth_token_hash &&
        legacyAuthTokenHash &&
        existing.auth_token_hash === legacyAuthTokenHash &&
        existing.auth_token_hash !== authTokenHash
      );
      const householdCredentialMatches = !existing ||
        existing.auth_token_hash === authTokenHash ||
        matchedLegacyCredential;
      const shouldRefreshStoredCredential = Boolean(matchedLegacyCredential);

      if (action === "fetch") {
        if (!existing) {
          return new Response(JSON.stringify({ hasData: false }), {
            status: 200,
            headers: buildHeaders(cors, { "Content-Type": "application/json" }),
          });
        }

        if (!existing.auth_token_hash) {
          return new Response(JSON.stringify({
            error: "legacy_household_credential_required",
            message: "This legacy household sync record must be recreated before it can be fetched.",
          }), {
            status: 409,
            headers: buildHeaders(cors, { "Content-Type": "application/json" }),
          });
        }

        if (!householdCredentialMatches) {
          return new Response(JSON.stringify({ hasData: false }), {
            status: 404,
            headers: buildHeaders(cors, { "Content-Type": "application/json" }),
          });
        }

        const resolvedVersion = Number(existing.version || 0);
        const resolvedRequestId = existing.last_request_id || "";
        const resolvedIntegrityTag = shouldRefreshStoredCredential || !existing.integrity_tag
          ? await buildHouseholdIntegrityTag({
            householdId,
            authToken,
            encryptedBlob: existing.encrypted_blob,
            version: resolvedVersion,
            requestId: resolvedRequestId,
          })
          : existing.integrity_tag;

        if (shouldRefreshStoredCredential || !existing.integrity_tag) {
          await env.DB.prepare(
            "UPDATE household_sync SET auth_token_hash = ?, integrity_tag = ?, last_updated_at = CURRENT_TIMESTAMP WHERE household_id = ?"
          ).bind(authTokenHash, resolvedIntegrityTag, householdId).run();
        }

        return new Response(
          JSON.stringify({
            hasData: true,
            encryptedBlob: existing.encrypted_blob,
            integrityTag: resolvedIntegrityTag,
            version: resolvedVersion,
            requestId: resolvedRequestId,
            lastUpdatedAt: existing.last_updated_at,
          }),
          {
            status: 200,
            headers: buildHeaders(cors, { "Content-Type": "application/json" }),
          }
        );
      }

      if (action === "push") {
        const encryptedBlob = body?.encryptedBlob;
        const integrityTag = String(body?.integrityTag || "").trim();
        const requestId = String(body?.requestId || "").trim();
        const version = Number(body?.version || 0);

        if (!encryptedBlob || !integrityTag || !requestId || !Number.isInteger(version) || version < 1) {
          return new Response(
            JSON.stringify({
              error: "invalid_request",
              message: "Missing ciphertext, integrity tag, request id, or version.",
            }),
            { status: 400, headers: buildHeaders(cors, { "Content-Type": "application/json" }) }
          );
        }

        const integrityOk = await verifyHouseholdIntegrity({
          householdId,
          authToken,
          encryptedBlob,
          version,
          requestId,
          integrityTag,
        });
        if (!integrityOk) {
          return new Response(
            JSON.stringify({
              error: "integrity_check_failed",
              message: "Ciphertext integrity verification failed.",
            }),
            { status: 422, headers: buildHeaders(cors, { "Content-Type": "application/json" }) }
          );
        }

        if (existing && !existing.auth_token_hash) {
          return new Response(JSON.stringify({
            error: "legacy_household_credential_required",
            message: "This legacy household sync record must be recreated before it can be overwritten.",
          }), {
            status: 409,
            headers: buildHeaders(cors, { "Content-Type": "application/json" }),
          });
        }

        if (!householdCredentialMatches && existing?.auth_token_hash) {
          workerLog?.(env, "warn", "household-sync", "Unauthorized household push attempt", {
            householdIdHash: (await sha256Hex(householdId)).slice(0, 12),
          });
          return new Response(
            JSON.stringify({
              error: "unauthorized_household_access",
              message: "This household credential does not match the existing shared household.",
            }),
            { status: 403, headers: buildHeaders(cors, { "Content-Type": "application/json" }) }
          );
        }

        const existingVersion = Number(existing?.version || 0);
        if (existing?.last_request_id && existing.last_request_id === requestId) {
          return new Response(
            JSON.stringify({
              error: "replay_detected",
              message: "This household sync request was already applied.",
              currentVersion: existingVersion,
            }),
            { status: 409, headers: buildHeaders(cors, { "Content-Type": "application/json" }) }
          );
        }

        if (version <= existingVersion) {
          return new Response(
            JSON.stringify({
              error: "stale_version",
              message: "A newer household sync already exists. Pull the latest household data before pushing again.",
              currentVersion: existingVersion,
            }),
            { status: 409, headers: buildHeaders(cors, { "Content-Type": "application/json" }) }
          );
        }

        await env.DB.prepare(
          `INSERT INTO household_sync (
             household_id,
             encrypted_blob,
             auth_token_hash,
             integrity_tag,
             version,
             last_request_id,
             last_updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
           ON CONFLICT(household_id) DO UPDATE SET
             encrypted_blob = excluded.encrypted_blob,
             auth_token_hash = excluded.auth_token_hash,
             integrity_tag = excluded.integrity_tag,
             version = excluded.version,
             last_request_id = excluded.last_request_id,
             last_updated_at = CURRENT_TIMESTAMP`
        ).bind(householdId, encryptedBlob, authTokenHash, integrityTag, version, requestId).run();

        return new Response(JSON.stringify({ success: true, version, actorId: actor?.actorId || null }), {
          status: 200,
          headers: buildHeaders(cors, { "Content-Type": "application/json" }),
        });
      }

      return new Response(
        JSON.stringify({
          error: "invalid_action",
          message: "Unsupported household sync action.",
        }),
        {
          status: 400,
          headers: buildHeaders(cors, { "Content-Type": "application/json" }),
        }
      );
    }
  } catch (err) {
    workerLog?.(env, "error", "household-sync", "Household sync request failed", { error: err });
    return new Response(JSON.stringify({ error: "household_sync_unavailable" }), {
      status: 500,
      headers: buildHeaders(cors, { "Content-Type": "application/json" }),
    });
  }

  return null;
}
