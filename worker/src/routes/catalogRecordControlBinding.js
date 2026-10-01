// The record-control release binding the Worker is configured with (G0, live parity 764b0b00): six
// CATALOG_RECORD_CONTROL_* variables naming the registered record release, read from the environment,
// validated (a real release id, five sha256 hashes, never UNSET) and normalised to exactly those keys.
import { HASH_PATTERN } from "./catalogControlSchema.js";
import { hasExactKeys } from "./catalogControlValidation.js";

function catalogRecordControlKeys() {
  return Object.freeze([
    "releaseId",
    "bundleCanonicalHash",
    "manifestBytesHash",
    "planCanonicalHash",
    "controlContractHash",
    "enforcementBundleHash",
  ]);
}
function catalogRecordControlEnv() {
  return Object.freeze([
    ["releaseId", "CATALOG_RECORD_CONTROL_RELEASE_ID"],
    ["bundleCanonicalHash", "CATALOG_RECORD_CONTROL_BUNDLE_CANONICAL_HASH"],
    ["manifestBytesHash", "CATALOG_RECORD_CONTROL_MANIFEST_BYTES_HASH"],
    ["planCanonicalHash", "CATALOG_RECORD_CONTROL_PLAN_CANONICAL_HASH"],
    ["controlContractHash", "CATALOG_RECORD_CONTROL_CONTRACT_HASH"],
    ["enforcementBundleHash", "CATALOG_RECORD_CONTROL_ENFORCEMENT_BUNDLE_HASH"],
  ]);
}

export function catalogRecordControlBindingFromEnv(env = {}) {
  return Object.fromEntries(
    catalogRecordControlEnv().map(([field, key]) => [
      field,
      String(env[key] || "").trim(),
    ]),
  );
}

export function validateCatalogRecordControlBinding(binding) {
  const errors = [];
  if (!hasExactKeys(binding, catalogRecordControlKeys())) {
    return ["shape_invalid"];
  }
  if (binding.releaseId === "UNSET"
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/.test(binding.releaseId)) {
    errors.push("release_id_invalid");
  }
  for (const key of catalogRecordControlKeys().slice(1)) {
    if (!HASH_PATTERN.test(binding[key])) errors.push(key + "_invalid");
  }
  return errors;
}

export function normalizeCatalogRecordControlBinding(value) {
  if (validateCatalogRecordControlBinding(value).length > 0) return null;
  return Object.freeze(
    Object.fromEntries(catalogRecordControlKeys().map((key) => [key, value[key]])),
  );
}
