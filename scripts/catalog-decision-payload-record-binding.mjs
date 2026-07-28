import {
  isPlainObject,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import {
  canonicalIdleCashBenchmarkValue,
  canonicalRewardsRecordParts,
} from "./catalog-decision-record-values.mjs";

function normalizeValue(value) {
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .filter(([, child]) => child !== undefined && typeof child !== "function")
      .map(([key, child]) => [key, normalizeValue(child)]));
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    if (value === Number.POSITIVE_INFINITY) return "UNBOUNDED";
    if (value === Number.NEGATIVE_INFINITY) return "NEGATIVE_UNBOUNDED";
    return "NOT_A_NUMBER";
  }
  if (typeof value === "bigint") return value.toString();
  return value;
}

function normalizeIdentity(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/\+/g, " plus ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function identityDiscriminator(value) {
  return sha256Canonical(String(value)).slice(0, 12);
}

function record(surfaceId, recordId, value) {
  return {
    surfaceId,
    recordId: String(recordId),
    recordValueHash: sha256Canonical(normalizeValue(value)),
  };
}

function requireObject(value, errors, field) {
  if (isPlainObject(value)) return value;
  errors.push(field + ":OBJECT_REQUIRED");
  return {};
}

function requireArray(value, errors, field) {
  if (Array.isArray(value)) return value;
  errors.push(field + ":ARRAY_REQUIRED");
  return [];
}

function requireRecordId(value, errors, field) {
  if (typeof value === "string" && value.trim().length > 0) return value;
  errors.push(field + ":RECORD_ID_REQUIRED");
  return null;
}

function deriveCancellationLinks(value, errors) {
  const links = requireObject(value, errors, "CANCELLATION_LINKS");
  return Object.entries(links).map(([alias, url]) => record(
    "CANCELLATION_LINKS",
    `cancellation:${normalizeIdentity(alias)}:${identityDiscriminator(alias)}`,
    { alias, url },
  ));
}

function deriveFinancialSafetyResources(value, errors) {
  const payload = requireObject(value, errors, "FINANCIAL_SAFETY_SUPPORT_RESOURCES");
  const resources = requireObject(payload.US, errors, "FINANCIAL_SAFETY_SUPPORT_RESOURCES.US");
  return Object.entries(resources).map(([key, resource]) => record(
    "FINANCIAL_SAFETY_SUPPORT_RESOURCES",
    `safety-resource:US:${key}`,
    { key, ...requireObject(resource, errors, `FINANCIAL_SAFETY_SUPPORT_RESOURCES.US.${key}`) },
  ));
}

function deriveFinancialPolicy(value, errors) {
  const payload = requireObject(value, errors, "FINANCIAL_POLICY_CATALOG");
  const jurisdictions = requireObject(payload.US, errors, "FINANCIAL_POLICY_CATALOG.US");
  const records = [];
  for (const [yearKey, candidate] of Object.entries(jurisdictions)) {
    const policy = requireObject(candidate, errors, `FINANCIAL_POLICY_CATALOG.US.${yearKey}`);
    const taxYear = Number(policy.taxYear ?? yearKey);
    const jurisdiction = policy.jurisdiction;
    const verifiedAt = policy.verifiedAt;
    for (const [key, benefit] of Object.entries(
      requireObject(policy.publicBenefits, errors, `FINANCIAL_POLICY_CATALOG.US.${yearKey}.publicBenefits`),
    )) {
      records.push(record(
        "RETIREMENT_AND_PUBLIC_BENEFIT_POLICY",
        `retirement-benefit:US:${key}`,
        { key, ...requireObject(benefit, errors, `FINANCIAL_POLICY_CATALOG.US.${yearKey}.publicBenefits.${key}`) },
      ));
    }
    for (const family of ["hsa", "retirement", "estimatedTax"]) {
      if (!isPlainObject(policy[family])) {
        errors.push(`FINANCIAL_POLICY_CATALOG.US.${yearKey}.${family}:OBJECT_REQUIRED`);
        continue;
      }
      const recordFamily = family === "estimatedTax" ? "estimated-tax" : family;
      records.push(record(
        "TAX_POLICY_TABLES",
        `tax:US:${taxYear}:policy:${recordFamily}`,
        { jurisdiction, taxYear, verifiedAt, ...policy[family] },
      ));
    }
    if (isPlainObject(policy.federalBrackets)) {
      for (const [filingStatus, brackets] of Object.entries(policy.federalBrackets)) {
        requireArray(brackets, errors, `FINANCIAL_POLICY_CATALOG.US.${yearKey}.federalBrackets.${filingStatus}`)
          .forEach((bracket, index) => records.push(record(
            "TAX_POLICY_TABLES",
            `tax:US:${taxYear}:federal-bracket:${filingStatus}:${index + 1}`,
            { filingStatus, bracketNumber: index + 1, ...requireObject(bracket, errors, `federalBrackets.${filingStatus}.${index}`) },
          )));
      }
    }
    if (isPlainObject(policy.standardDeductions)) {
      for (const [filingStatus, deductionCents] of Object.entries(policy.standardDeductions)) {
        records.push(record(
          "TAX_POLICY_TABLES",
          `tax:US:${taxYear}:standard-deduction:${filingStatus}`,
          { filingStatus, deductionCents },
        ));
      }
    }
    if (isPlainObject(policy.stateTaxRates)) {
      for (const [stateCode, rateBps] of Object.entries(policy.stateTaxRates)) {
        records.push(record(
          "TAX_POLICY_TABLES",
          `tax:US:${taxYear}:state-rate:${stateCode}`,
          { stateCode, rateBps },
        ));
      }
    }
  }
  return records;
}

function deriveIdleCashPolicy(value, errors) {
  const policy = requireObject(value, errors, "IDLE_CASH_RATE_POLICY");
  const benchmarks = requireArray(policy.benchmarkRates, errors, "IDLE_CASH_RATE_POLICY.benchmarkRates");
  const rows = benchmarks.map((benchmark, index) => record(
    "IDLE_CASH_RATE_POLICY",
    "idle-benchmark:marcus:online-savings",
    canonicalIdleCashBenchmarkValue(
      policy,
      requireObject(benchmark, errors, `IDLE_CASH_RATE_POLICY.benchmarkRates.${index}`),
    ),
  ));
  if (isPlainObject(policy.depositInsurance)) {
    rows.push(record(
      "IDLE_CASH_RATE_POLICY",
      "deposit-insurance:US:FDIC",
      policy.depositInsurance,
    ));
  } else {
    errors.push("IDLE_CASH_RATE_POLICY.depositInsurance:OBJECT_REQUIRED");
  }
  return rows;
}

function deriveLoyaltyPrograms(value, errors) {
  return requireArray(value, errors, "LOYALTY_PROGRAMS").flatMap((candidate, index) => {
    const program = requireObject(candidate, errors, `LOYALTY_PROGRAMS.${index}`);
    const id = requireRecordId(program.id, errors, `LOYALTY_PROGRAMS.${index}.id`);
    if (!id) return [];
    const {
      aliases: _deterministicAliases,
      defaultCentsPerPoint: _valuation,
      logoUrl: _asset,
      ...externalProgram
    } = program;
    return [record("LOYALTY_PROGRAMS", `loyalty-program:${id}`, externalProgram)];
  });
}

function deriveArrayRecords(value, errors, payloadKey, surfaceId) {
  return requireArray(value, errors, payloadKey).flatMap((candidate, index) => {
    const row = requireObject(candidate, errors, `${payloadKey}.${index}`);
    const id = requireRecordId(row.id, errors, `${payloadKey}.${index}.id`);
    return id ? [record(surfaceId, id, row)] : [];
  });
}

function deriveRewardsCatalog(value, errors) {
  const catalog = requireObject(value, errors, "REWARDS_CATALOG");
  const rows = [];
  for (const [cardKey, candidate] of Object.entries(catalog)) {
    const rules = requireObject(candidate, errors, `REWARDS_CATALOG.${cardKey}`);
    if (rules.abstract === true) continue;
    const { recordValue, rotatingCalendar } = canonicalRewardsRecordParts(catalog, cardKey);
    rows.push(record(
      "REWARDS_CATALOG",
      `rewards-card:${normalizeIdentity(cardKey)}`,
      recordValue,
    ));
    if (rotatingCalendar == null) continue;
    for (const [quarter, candidateTerms] of Object.entries(
      requireObject(rotatingCalendar, errors, `REWARDS_CATALOG.${cardKey}.rotatingCalendar`),
    )) {
      const terms = requireObject(
        candidateTerms,
        errors,
        `REWARDS_CATALOG.${cardKey}.rotatingCalendar.${quarter}`,
      );
      if (terms.status === "tba" && Array.isArray(terms.categories)
        && terms.categories.length === 0) continue;
      rows.push(record(
        "ROTATING_CATEGORIES",
        `rotating:${normalizeIdentity(cardKey)}:${quarter}`,
        { cardKey, quarter, ...terms },
      ));
    }
  }
  return rows;
}

const EXTERNAL_PAYLOAD_ADAPTERS = Object.freeze({
  CANCELLATION_LINKS: deriveCancellationLinks,
  FINANCIAL_SAFETY_SUPPORT_RESOURCES: deriveFinancialSafetyResources,
  FINANCIAL_POLICY_CATALOG: deriveFinancialPolicy,
  IDLE_CASH_RATE_POLICY: deriveIdleCashPolicy,
  LOYALTY_PROGRAMS: deriveLoyaltyPrograms,
  PUBLIC_CARD_INCENTIVES: (value, errors) => deriveArrayRecords(
    value,
    errors,
    "PUBLIC_CARD_INCENTIVES",
    "PUBLIC_CARD_INCENTIVES",
  ),
  PUBLIC_OFFERS: (value, errors) => deriveArrayRecords(
    value,
    errors,
    "PUBLIC_OFFERS",
    "PUBLIC_OFFERS",
  ),
  PUBLIC_WELCOME_BONUSES: (value, errors) => deriveArrayRecords(
    value,
    errors,
    "PUBLIC_WELCOME_BONUSES",
    "PUBLIC_WELCOME_BONUSES",
  ),
  REWARDS_CATALOG: deriveRewardsCatalog,
});

function sortedRows(rows) {
  return [...rows].sort((left, right) =>
    left.surfaceId.localeCompare(right.surfaceId)
    || left.recordId.localeCompare(right.recordId));
}

function rowKey(row) {
  return row.surfaceId + "\u0000" + row.recordId;
}

function recordSetHash(rows) {
  return sha256Canonical(sortedRows(rows).map((row) => [
    row.surfaceId,
    row.recordId,
    row.recordValueHash,
  ]));
}

export function deriveDecisionPayloadRecords(payloadKey, payloadValue) {
  const errors = [];
  const adapter = EXTERNAL_PAYLOAD_ADAPTERS[payloadKey];
  if (!adapter) return { records: [], errors: [payloadKey + ":EXTERNAL_PAYLOAD_ADAPTER_MISSING"] };
  let records = [];
  try {
    records = sortedRows(adapter(payloadValue, errors));
  } catch (error) {
    errors.push(payloadKey + ":PAYLOAD_ADAPTER_FAILED:" + String(error?.message || error));
  }
  const keys = records.map(rowKey);
  if (new Set(keys).size !== keys.length) errors.push(payloadKey + ":DUPLICATE_PAYLOAD_RECORD");
  return {
    records,
    errors: [...new Set(errors)].sort(),
  };
}

export function reconcileDerivedDecisionRecords({
  payloadKey,
  descriptors,
  derivedRecords,
  evidenceRows,
  adapterErrors = [],
} = {}) {
  const errors = [...adapterErrors];
  const externalSurfaceIds = (descriptors || [])
    .filter((descriptor) => descriptor.maintenanceClass === "EXTERNAL_RECORD")
    .map((descriptor) => descriptor.surfaceId);
  const allowedSurfaceIds = new Set(externalSurfaceIds);
  const unexpectedSurfaces = [...new Set((derivedRecords || [])
    .map((row) => row.surfaceId)
    .filter((surfaceId) => !allowedSurfaceIds.has(surfaceId)))].sort();
  unexpectedSurfaces.forEach((surfaceId) => errors.push(
    `${payloadKey}:WRONG_SURFACE_MAPPING:${surfaceId}`,
  ));

  const derivedKeys = (derivedRecords || []).map(rowKey);
  if (new Set(derivedKeys).size !== derivedKeys.length) {
    errors.push(`${payloadKey}:DUPLICATE_PAYLOAD_RECORD`);
  }

  const surfaceBindings = {};
  for (const surfaceId of externalSurfaceIds) {
    const expected = sortedRows((evidenceRows || []).filter((row) => row.surfaceId === surfaceId));
    const actual = sortedRows((derivedRecords || []).filter((row) => row.surfaceId === surfaceId));
    const surfaceErrors = [];
    const expectedById = new Map(expected.map((row) => [row.recordId, row]));
    const actualById = new Map(actual.map((row) => [row.recordId, row]));
    if (expectedById.size !== expected.length) surfaceErrors.push("EVIDENCE_RECORD_ID_DUPLICATE");
    if (actualById.size !== actual.length) surfaceErrors.push("PAYLOAD_RECORD_ID_DUPLICATE");
    const missing = [...expectedById.keys()].filter((recordId) => !actualById.has(recordId)).sort();
    const extra = [...actualById.keys()].filter((recordId) => !expectedById.has(recordId)).sort();
    if (missing.length > 0) surfaceErrors.push("PAYLOAD_RECORDS_MISSING:" + missing.length);
    if (extra.length > 0) surfaceErrors.push("PAYLOAD_RECORDS_EXTRA:" + extra.length);
    const drifted = [...expectedById.entries()].filter(([recordId, expectedRow]) =>
      actualById.has(recordId)
      && actualById.get(recordId).recordValueHash !== expectedRow.recordValueHash)
      .map(([recordId]) => recordId)
      .sort();
    if (drifted.length > 0) surfaceErrors.push("PAYLOAD_RECORD_VALUES_DRIFTED:" + drifted.length);
    const exact = surfaceErrors.length === 0;
    surfaceErrors.forEach((error) => errors.push(`${payloadKey}:${surfaceId}:${error}`));
    surfaceBindings[surfaceId] = {
      exact,
      expectedRecordCount: expected.length,
      payloadRecordCount: actual.length,
      expectedRecordHash: recordSetHash(expected),
      payloadRecordHash: recordSetHash(actual),
      matchedRecordCount: exact ? expected.length : 0,
      errors: surfaceErrors,
    };
  }

  return {
    exact: errors.length === 0
      && externalSurfaceIds.every((surfaceId) => surfaceBindings[surfaceId]?.exact === true),
    surfaceBindings,
    errors: [...new Set(errors)].sort(),
  };
}

export function reconcileDecisionPayloadRecords({
  payloadKey,
  payloadValue,
  descriptors,
  evidenceRows,
} = {}) {
  const derived = deriveDecisionPayloadRecords(payloadKey, payloadValue);
  return reconcileDerivedDecisionRecords({
    payloadKey,
    descriptors,
    derivedRecords: derived.records,
    evidenceRows,
    adapterErrors: derived.errors,
  });
}
