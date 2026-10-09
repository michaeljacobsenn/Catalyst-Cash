import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(scriptsDir, "..", "worker", "migrations");
const authorityMigrationName = "0032_a6_authority_controls.sql";

function readMigration(name) {
  return fs.readFileSync(path.join(migrationsDir, name), "utf8");
}

function preAuthorityMigrationNames() {
  return fs.readdirSync(migrationsDir)
    .map((name) => ({ name, match: /^(\d+)_.*\.sql$/.exec(name) }))
    .filter(({ match }) => match && Number(match[1]) < 32)
    .sort((left, right) => Number(left.match[1]) - Number(right.match[1]) ||
      left.name.localeCompare(right.name))
    .map(({ name }) => name);
}

function quoteIdentifier(value) {
  return '"' + value.replaceAll('"', '""') + '"';
}

function isAuthorityObject(object) {
  return object.name.startsWith("a6_authority_") ||
    object.name === "idx_a6_authority_controls_latest";
}

function snapshotSchemaObjects(database) {
  return database.prepare(
    "SELECT type, name, tbl_name, sql FROM sqlite_master " +
    "WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name"
  ).all();
}

function snapshotRows(database, tableNames) {
  return Object.fromEntries(tableNames.map((tableName) => [
    tableName,
    database.prepare("SELECT * FROM " + quoteIdentifier(tableName) + " ORDER BY rowid").all(),
  ]));
}

function snapshotPreexistingState(database) {
  const schemaObjects = snapshotSchemaObjects(database).filter(
    (object) => !isAuthorityObject(object)
  );
  const tableNames = schemaObjects
    .filter((object) => object.type === "table")
    .map((object) => object.name);
  return { schemaObjects, rows: snapshotRows(database, tableNames) };
}

function seedRepresentativePreexistingRows(database) {
  database.exec(`
    INSERT INTO ai_usage_daily (
      day_key, user_id, feature, provider, model, request_count, prompt_tokens,
      completion_tokens, success_count, cached_prompt_tokens
    ) VALUES (
      '2026-09-16', 'synthetic-user', 'audit', 'synthetic-provider', 'synthetic-model',
      1, 2, 3, 1, 1
    );
    INSERT INTO audit_log (id, provider, model, user_id, response_preview)
      VALUES ('synthetic-audit', 'synthetic-provider', 'synthetic-model', 'synthetic-user', 'synthetic');

    INSERT INTO public_catalog_snapshots (
      catalog_id, catalog_version, generated_at, source_url, payload_json, stats_json
    ) VALUES (
      'synthetic-catalog', '2026.09.synthetic', '2026-09-16T00:00:00.000Z',
      'https://example.invalid/catalog', '{"synthetic":true}', '{"records":1}'
    );

    INSERT INTO catalog_control_runs (
      attempt_id, producer, epoch, status, started_at, completed_at,
      surface_contract_hash, component_census_hash, registry_hash, inventory_hash,
      state_hash, queue_watermark, attempt_manifest_hash, counts_json, payload_json
    ) VALUES (
      'synthetic-control-attempt', 'synthetic-producer', '2026-09-16', 'completed',
      '2026-09-16T00:00:00.000Z', '2026-09-16T00:01:00.000Z',
      'a', 'b', 'c', 'd', 'e', '0', 'f', '{}', '{}'
    );
    INSERT INTO catalog_control_monitor (monitor_id, last_healthy_at)
      VALUES ('synthetic-producer', '2026-09-16T00:01:00.000Z');
    INSERT INTO catalog_control_alert_outbox (
      fingerprint, alert_kind, message, next_attempt_at
    ) VALUES ('synthetic-alert', 'run-failure', 'synthetic alert', '2026-09-16T00:01:00.000Z');

    INSERT INTO discord_suggestions (discord_user_id, suggestion)
      VALUES ('synthetic-discord-user', 'synthetic suggestion');
    INSERT INTO household_sync (
      household_id, encrypted_blob, auth_token_hash, integrity_tag, version, last_request_id
    ) VALUES ('synthetic-household', 'synthetic-household-blob', 'synthetic-household-auth',
      'synthetic-household-integrity', 1, 'synthetic-request');

    INSERT INTO identity_actors (
      actor_id, revenuecat_app_user_id, session_version, active_device_key_fingerprint
    ) VALUES ('synthetic-actor', 'synthetic-rc-user', 3, 'synthetic-key');
    INSERT INTO identity_actor_aliases (alias_type, alias_hash, actor_id)
      VALUES ('legacy-device', 'synthetic-alias', 'synthetic-actor');
    INSERT INTO identity_device_keys (key_fingerprint, actor_id, public_key_jwk)
      VALUES ('synthetic-key', 'synthetic-actor', '{}');
    INSERT INTO identity_bootstrap_challenges (
      challenge_id, nonce_hash, public_key_fingerprint, public_key_jwk, expires_at
    ) VALUES ('synthetic-challenge', 'synthetic-nonce', 'synthetic-key', '{}', 9999999999);

    INSERT INTO plaid_items (item_id, user_id, access_token)
      VALUES ('synthetic-item', 'synthetic-user', 'synthetic-access-token');
    INSERT INTO sync_data (user_id, item_id, balances_json, liabilities_json, transactions_json)
      VALUES ('synthetic-user', 'synthetic-item', '{}', '{}', '[]');
    INSERT INTO plaid_usage_daily (day_key, user_id, item_id, source, balance_calls)
      VALUES ('2026-09-16', 'synthetic-user', 'synthetic-item', 'sync', 1);
    INSERT INTO plaid_usage_attribution_daily (day_key, tier, source, dataset, call_count)
      VALUES ('2026-09-16', 'free', 'sync', 'transactions', 1);
    INSERT INTO plaid_link_attempts (
      user_id, link_attempt_id, status, mode, expires_at
    ) VALUES ('synthetic-user', 'synthetic-link', 'completed', 'new', '2026-09-17T00:00:00.000Z');
    INSERT INTO plaid_connection_churn_daily (
      day_key, user_id, action, attempt_count, success_count
    ) VALUES ('2026-09-16', 'synthetic-user', 'reconnect', 1, 1);

    INSERT INTO recovery_vault (
      recovery_id, encrypted_blob, auth_token_hash, backup_kind, exported_at
    ) VALUES (
      'synthetic-recovery', 'synthetic-recovery-blob', 'synthetic-recovery-auth',
      'full', '2026-09-16T00:00:00.000Z'
    );
    INSERT INTO recovery_vault_links (actor_id, recovery_id)
      VALUES ('synthetic-actor', 'synthetic-recovery');
    INSERT INTO recovery_vault_continuity (actor_id, recovery_id, encrypted_recovery_key)
      VALUES ('synthetic-continuity-actor', 'synthetic-recovery', 'synthetic-continuity-key');
    INSERT INTO recovery_vault_trusted_continuity (actor_id, recovery_id, encrypted_recovery_key)
      VALUES ('synthetic-trusted-actor', 'synthetic-recovery', 'synthetic-trusted-key');

    INSERT INTO referrals (code, owner_device_id, owner_actor_id, owner_revenuecat_app_user_id)
      VALUES ('SYNTHETIC', 'synthetic-owner-device', 'synthetic-actor', 'synthetic-rc-user');
    INSERT INTO referral_redemptions (
      code, referee_device_id, referee_actor_id, referee_revenuecat_app_user_id, status
    ) VALUES ('SYNTHETIC', 'synthetic-referee-device', 'synthetic-referee', 'synthetic-referee-rc', 'pending');
    INSERT INTO referral_rewards (
      redemption_id, beneficiary_role, beneficiary_actor_id, status
    ) VALUES (1, 'referrer', 'synthetic-actor', 'code_issued');
    INSERT INTO referral_offer_codes (code, plan, status, issued_to_actor_id, redemption_id)
      VALUES ('SYNTHETIC-OFFER', 'annual', 'issued', 'synthetic-actor', 1);

    INSERT INTO revenuecat_webhook_events (
      event_id, event_type, telemetry_event_name, telemetry_event_type
    ) VALUES ('synthetic-webhook', 'INITIAL_PURCHASE', 'synthetic_purchase', 'funnel');
    INSERT INTO telemetry_events (event_name, event_type, device_id, context_json)
      VALUES ('synthetic_event', 'funnel', 'synthetic-device', '{}');
    INSERT INTO trial_grants (
      actor_id, revenuecat_app_user_id, device_key_fingerprint, status, granted_at, expires_at
    ) VALUES (
      'synthetic-trial-actor', 'synthetic-trial-rc', 'synthetic-trial-key', 'granted',
      '2026-09-16T00:00:00.000Z', '2026-09-23T00:00:00.000Z'
    );
  `);
}

describe("A6 authority migration rollback safety", () => {
  it("preserves every populated pre-0032 schema object and row, then preserves A6 lifecycle history on reapply", () => {
    const database = new DatabaseSync(":memory:");
    try {
      const migrationNames = preAuthorityMigrationNames();
      expect(migrationNames).toContain("0031_catalog_control_currentness.sql");
      expect(migrationNames).not.toContain(authorityMigrationName);
      for (const name of migrationNames) database.exec(readMigration(name));

      seedRepresentativePreexistingRows(database);
      const beforeAuthorityMigration = snapshotPreexistingState(database);
      expect(Object.entries(beforeAuthorityMigration.rows).filter(
        ([, rows]) => rows.length === 0
      )).toEqual([]);

      database.exec(readMigration(authorityMigrationName));
      const authorityObjects = snapshotSchemaObjects(database).filter(isAuthorityObject);
      expect(authorityObjects.map(({ type, name, tbl_name }) => ({ type, name, tbl_name }))).toEqual([
        {
          type: "index",
          name: "idx_a6_authority_controls_latest",
          tbl_name: "a6_authority_controls",
        },
        { type: "table", name: "a6_authority_controls", tbl_name: "a6_authority_controls" },
        { type: "table", name: "a6_authority_issuances", tbl_name: "a6_authority_issuances" },
      ]);
      expect(snapshotPreexistingState(database)).toEqual(beforeAuthorityMigration);

      const authorityHash = "a".repeat(64);
      const successorAuthorityHash = "b".repeat(64);
      const firstControlHash = "c".repeat(64);
      const secondControlHash = "d".repeat(64);
      database.prepare(
        "INSERT INTO a6_authority_issuances (" +
        "lifecycle_id, authority_epoch, authority_id, unsigned_authority_hash, signed_authority_json" +
        ") VALUES (?, ?, ?, ?, ?)"
      ).run("synthetic-lifecycle", 1, "synthetic-authority", authorityHash, "{}");
      database.prepare(
        "INSERT INTO a6_authority_issuances (" +
        "lifecycle_id, authority_epoch, authority_id, supersedes_authority_id, " +
        "supersedes_unsigned_authority_hash, unsigned_authority_hash, signed_authority_json" +
        ") VALUES (?, ?, ?, ?, ?, ?, ?)"
      ).run(
        "synthetic-lifecycle", 2, "synthetic-successor-authority", "synthetic-authority",
        authorityHash, successorAuthorityHash, "{\"synthetic\":\"successor\"}"
      );
      database.prepare(
        "INSERT INTO a6_authority_controls (" +
        "lifecycle_id, sequence, control_id, action, authority_id, authority_epoch, " +
        "unsigned_authority_hash, unsigned_control_hash, signed_control_json" +
        ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).run(
        "synthetic-lifecycle", 1, "synthetic-control-one", "REVOKE", "synthetic-authority", 1,
        authorityHash, firstControlHash, "{\"synthetic\":\"revoke\"}"
      );
      database.prepare(
        "INSERT INTO a6_authority_controls (" +
        "lifecycle_id, sequence, control_id, action, authority_id, authority_epoch, " +
        "unsigned_authority_hash, successor_authority_id, successor_authority_epoch, " +
        "successor_unsigned_authority_hash, previous_control_hash, unsigned_control_hash, " +
        "signed_control_json, signed_successor_authority_json" +
        ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).run(
        "synthetic-lifecycle", 2, "synthetic-control-two", "SUPERSEDE", "synthetic-authority", 1,
        authorityHash, "synthetic-successor-authority", 2, successorAuthorityHash, firstControlHash,
        secondControlHash, "{\"synthetic\":\"supersede\"}", "{\"synthetic\":\"successor\"}"
      );
      const authorityHistory = snapshotRows(database, [
        "a6_authority_issuances",
        "a6_authority_controls",
      ]);

      database.exec(readMigration(authorityMigrationName));
      expect(snapshotRows(database, [
        "a6_authority_issuances",
        "a6_authority_controls",
      ])).toEqual(authorityHistory);
    } finally {
      database.close();
    }
  });
});
