import { exactKeys, isPlainObject } from "./catalog-maintenance-adapter-contracts.mjs";

const PROPOSED_RECORD_KEYS = Object.freeze(["surfaceId", "recordId", "value"]);

function bindingKey(surfaceId, recordId) {
  return surfaceId + "\u0000" + recordId;
}

function validateProposedRecord(proposed, operationalByKey) {
  if (!isPlainObject(proposed) || !exactKeys(proposed, PROPOSED_RECORD_KEYS)
    || typeof proposed.surfaceId !== "string" || proposed.surfaceId.length < 1
    || typeof proposed.recordId !== "string" || proposed.recordId.length < 1
    || !isPlainObject(proposed.value)) {
    throw new TypeError("proposedRecords entries must be exact typed records");
  }
  const key = bindingKey(proposed.surfaceId, proposed.recordId);
  const operational = operationalByKey.get(key);
  if (!operational) {
    throw new TypeError("proposedRecords entries must replace selector-derived records");
  }
  return { key, operational };
}

/**
 * Overlay bounded candidate values on selector-derived rows without allowing a
 * caller to invent an identity, tombstone, or lifecycle claim. The selector
 * remains authoritative for record membership and lifecycle shape; only the
 * proposed value is replaced for the isolated validation run.
 */
export function overlayCatalogRecordRows(operationalRecords, proposedRecords = []) {
  if (!Array.isArray(operationalRecords)) {
    throw new TypeError("operationalRecords must be an array");
  }
  if (!Array.isArray(proposedRecords)) {
    throw new TypeError("proposedRecords must be an array");
  }

  const operationalByKey = new Map(operationalRecords.map((record) => [
    bindingKey(record.surfaceId, record.recordId),
    record,
  ]));
  const replacements = new Map();
  for (const proposed of proposedRecords) {
    const { key, operational } = validateProposedRecord(proposed, operationalByKey);
    if (replacements.has(key)) {
      throw new TypeError("proposedRecords must have unique identities");
    }
    replacements.set(key, {
      surfaceId: operational.surfaceId,
      recordId: operational.recordId,
      value: structuredClone(proposed.value),
      lifecycle: structuredClone(operational.lifecycle || {}),
      tombstone: operational.tombstone === true,
    });
  }

  return operationalRecords.map((record) => replacements.get(
    bindingKey(record.surfaceId, record.recordId),
  ) || record);
}
