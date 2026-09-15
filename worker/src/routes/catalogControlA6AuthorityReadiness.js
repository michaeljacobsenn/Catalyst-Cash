import { getMissingA6AuthorityIssuanceBindings } from "../lib/runtimeConfig.js";
import { validateConfiguredCatalogSigningKeyPair } from "../lib/catalogSigningReadiness.js";
import { catalogControlA6AuthorityInternals } from "./catalogControlA6Authority.js";

export const A6_AUTHORITY_STORAGE_COLUMNS = Object.freeze({
  a6_authority_issuances: Object.freeze([
    "lifecycle_id", "authority_epoch", "authority_id", "supersedes_authority_id",
    "supersedes_unsigned_authority_hash", "unsigned_authority_hash", "signed_authority_json",
    "created_at",
  ]),
  a6_authority_controls: Object.freeze([
    "lifecycle_id", "sequence", "control_id", "action", "authority_id", "authority_epoch",
    "unsigned_authority_hash", "successor_authority_id", "successor_authority_epoch",
    "successor_unsigned_authority_hash", "previous_control_hash", "unsigned_control_hash",
    "signed_control_json", "signed_successor_authority_json", "created_at",
  ]),
});

async function getA6StorageErrors(db) {
  if (!db) return ["a6_authority_database_unavailable"];
  const errors = [];
  try {
    for (const [table, required] of Object.entries(A6_AUTHORITY_STORAGE_COLUMNS)) {
      const result = await db.prepare("PRAGMA table_info(" + table + ")").bind().all();
      const actual = new Set((result?.results || []).map((row) => String(row?.name || "")));
      if (required.some((column) => !actual.has(column))) {
        errors.push("a6_authority_storage_schema_invalid:" + table);
      }
    }
  } catch {
    errors.push("a6_authority_storage_schema_unavailable");
  }
  return errors;
}

export async function getA6AuthorityReadiness(env = {}) {
  const configuredBindings = getMissingA6AuthorityIssuanceBindings(env);
  const anyConfigured = ["CATALOG_A6_AUTHORITY_TOKEN", "CATALOG_A6_AUTHORITY_CONTROL_TOKEN",
    "CATALOG_A6_ISSUANCE_POLICY_JSON"].some((name) => String(env[name] || "").trim());
  if (!anyConfigured) return { enabled: false, ready: false, errors: ["a6_authority_not_configured"] };
  const errors = configuredBindings.map((name) => "a6_authority_binding_missing:" + name);
  let policy = null;
  try { policy = catalogControlA6AuthorityInternals.loadPolicy(env); }
  catch { errors.push("a6_authority_policy_invalid"); }
  const issuanceToken = String(env.CATALOG_A6_AUTHORITY_TOKEN || "").trim();
  const controlToken = String(env.CATALOG_A6_AUTHORITY_CONTROL_TOKEN || "").trim();
  if (issuanceToken && !catalogControlA6AuthorityInternals.areAuthorityTokensSeparated(env, issuanceToken)) {
    errors.push("a6_authority_issuance_token_not_separated");
  }
  if (controlToken && !catalogControlA6AuthorityInternals.areAuthorityTokensSeparated(
    env, controlToken, "CATALOG_A6_AUTHORITY_CONTROL_TOKEN",
  )) errors.push("a6_authority_control_token_not_separated");
  if (policy && !catalogControlA6AuthorityInternals.hasCurrentReleaseBinding(env, policy)) {
    errors.push("a6_authority_release_not_current");
  }
  if (!await validateConfiguredCatalogSigningKeyPair(env)) errors.push("a6_authority_signer_not_ready");
  errors.push(...await getA6StorageErrors(env.DB));
  return { enabled: true, ready: errors.length === 0, errors };
}
