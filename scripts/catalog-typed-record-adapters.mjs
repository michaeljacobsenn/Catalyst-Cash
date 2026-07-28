import {
  isCanonicalIso,
  isHash,
  isPlainObject,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";

export const TYPED_RECORD_ADAPTER_SCHEMA_VERSION = 2;
export const TYPED_RECORD_ADAPTER_CONTRACT_VERSION = "2026-07-28.6";

export const RECORD_FIELD_ROLES = Object.freeze({
  SOURCE_FACT: "SOURCE_FACT",
  SOURCE_URL: "SOURCE_URL",
  LIFECYCLE_SOURCE: "LIFECYCLE_SOURCE",
  MONETARY_FACT: "MONETARY_FACT",
  INTERNAL_EVIDENCE: "INTERNAL_EVIDENCE",
});

const ASSERTED_ROLES = new Set([
  RECORD_FIELD_ROLES.SOURCE_FACT,
  RECORD_FIELD_ROLES.SOURCE_URL,
  RECORD_FIELD_ROLES.LIFECYCLE_SOURCE,
  RECORD_FIELD_ROLES.MONETARY_FACT,
]);
const VERIFIED_EMBEDDED_STATUSES = new Set(["current", "official", "verified"]);
const HTTPS_URL_PATTERN = /^https:\/\//i;

function adapterId(surfaceId) {
  return surfaceId.toLowerCase().replace(/_/g, "-") + "-typed-record-v2";
}

function spec(surfaceId, requiredPatterns, options = {}) {
  return Object.freeze({
    surfaceId,
    adapterId: adapterId(surfaceId),
    requiredPatterns: Object.freeze([...requiredPatterns].sort()),
    tombstoneRequiredPatterns: Object.freeze([...(options.tombstoneRequiredPatterns || [])].sort()),
    variants: Object.freeze((options.variants || []).map((variant) => Object.freeze({
      recordIdPattern: variant.recordIdPattern,
      requiredPatterns: Object.freeze([...variant.requiredPatterns].sort()),
      minimumMonetaryFields: variant.minimumMonetaryFields || 0,
    }))),
    sourceUrlPatterns: Object.freeze([...(options.sourceUrlPatterns || [])].sort()),
    lifecyclePatterns: Object.freeze([...(options.lifecyclePatterns || [])].sort()),
    artifactDatePatterns: Object.freeze([...(options.artifactDatePatterns || [])].sort()),
    internalEvidencePatterns: Object.freeze([...(options.internalEvidencePatterns || [])].sort()),
    monetaryPatterns: Object.freeze([...(options.monetaryPatterns || [])].sort()),
    minimumMonetaryFields: options.minimumMonetaryFields || 0,
  });
}

const ADAPTER_SPECS = Object.freeze([
  spec("AI_PROVIDER_AND_PRICING_CATALOG", ["/inputPerMillion", "/modelId", "/outputPerMillion"], {
    monetaryPatterns: ["/inputPerMillion", "/outputPerMillion"],
    minimumMonetaryFields: 2,
  }),
  spec("BANK_CATALOG", ["/accountType", "/bank", "/product"]),
  spec("CANCELLATION_LINKS", ["/alias", "/url"], {
    sourceUrlPatterns: ["/url"],
  }),
  spec("COMPETITOR_REFERENCE_CLAIMS", [
    "/claimId", "/claimType", "/claimValue", "/effectiveFrom", "/expiresAt",
    "/observedAt", "/officialSourceLocator", "/officialSourceUrl", "/status",
  ], {
    sourceUrlPatterns: ["/officialSourceUrl"],
    lifecyclePatterns: ["/effectiveFrom", "/expiresAt", "/observedAt", "/status"],
    artifactDatePatterns: ["/observedAt"],
    internalEvidencePatterns: ["/claimId"],
  }),
  spec("CURRENCY_REFERENCE_DATA", ["/code", "/flag", "/locale", "/name", "/symbol"], {
    internalEvidencePatterns: ["/flag", "/locale"],
  }),
  spec("FINANCIAL_SAFETY_SUPPORT_RESOURCES", [
    "/displayName", "/key", "/sourceUrl", "/status", "/verifiedAt",
  ], {
    variants: [
      {
        recordIdPattern: "^safety-resource:US:crisis988$",
        requiredPatterns: ["/availability", "/callOrText", "/serviceCost"],
      },
      {
        recordIdPattern: "^safety-resource:US:crisisTextLine$",
        requiredPatterns: ["/availability", "/coverage", "/serviceCost", "/textKeyword", "/textNumber"],
      },
      {
        recordIdPattern: "^safety-resource:US:problemGambling$",
        requiredPatterns: ["/availability", "/callOrText", "/coverage", "/emergencyService", "/legacyNumber", "/numericAlias"],
      },
      {
        recordIdPattern: "^safety-resource:US:housingCounseling$",
        requiredPatterns: ["/call"],
      },
      {
        recordIdPattern: "^safety-resource:US:creditCounseling$",
        requiredPatterns: ["/call", "/shortName"],
      },
      {
        recordIdPattern: "^safety-resource:US:domesticViolence$",
        requiredPatterns: ["/availability", "/call", "/numericAlias", "/textKeyword", "/textNumber"],
      },
      {
        recordIdPattern: "^safety-resource:US:reportFraud$",
        requiredPatterns: ["/action"],
      },
      {
        recordIdPattern: "^safety-resource:US:identityTheft$",
        requiredPatterns: ["/action"],
      },
    ],
    sourceUrlPatterns: ["/sourceUrl"],
    lifecyclePatterns: ["/status", "/verifiedAt"],
    artifactDatePatterns: ["/verifiedAt"],
    internalEvidencePatterns: ["/key"],
  }),
  spec("IDLE_CASH_RATE_POLICY", ["/sourceUrl"], {
    variants: [
      {
        recordIdPattern: "^idle-benchmark:",
        requiredPatterns: [
          "/apy", "/asOf", "/bank", "/decisionControls/accountEvidenceMaxAgeDays",
          "/decisionControls/lastUpdated", "/decisionControls/maxAgeDays",
          "/decisionControls/minAnnualDeltaCents", "/maxEligibleBalanceCents", "/name",
          "/sourceUrl", "/termsUrl",
        ],
        minimumMonetaryFields: 2,
      },
      {
        recordIdPattern: "^deposit-insurance:",
        requiredPatterns: ["/agency", "/asOf", "/coverageBasis", "/coverageLimitCents", "/insuredBank", "/sourceUrl"],
        minimumMonetaryFields: 1,
      },
    ],
    sourceUrlPatterns: ["/sourceUrl", "/termsUrl"],
    lifecyclePatterns: ["/asOf"],
    artifactDatePatterns: ["/asOf"],
    internalEvidencePatterns: [
      "/decisionControls/accountEvidenceMaxAgeDays", "/decisionControls/lastUpdated",
      "/decisionControls/maxAgeDays", "/decisionControls/minAnnualDeltaCents",
    ],
    monetaryPatterns: ["/apy", "/coverageLimitCents", "/maxEligibleBalanceCents"],
  }),
  spec("ISSUER_BOOST_PROGRAMS", ["/factor", "/label", "/programId", "/tierKey"], {
    internalEvidencePatterns: ["/programId", "/tierKey"],
    monetaryPatterns: ["/factor"],
    minimumMonetaryFields: 1,
  }),
  spec("LOYALTY_PROGRAMS", [
    "/currency", "/evidenceScope", "/evidenceStatus", "/id", "/name",
    "/secondarySource", "/source", "/status", "/type",
  ], {
    sourceUrlPatterns: ["/secondarySource", "/source"],
    lifecyclePatterns: ["/lastReviewed", "/status"],
    artifactDatePatterns: ["/lastReviewed"],
    internalEvidencePatterns: ["/evidenceDebtReason", "/evidenceScope", "/evidenceStatus", "/id"],
  }),
  spec("MARKET_QUICK_ADD_UNIVERSE", ["/assetClass", "/name", "/symbol"]),
  spec("PLAID_COST_AND_ACCESS_POLICY", [], {
    variants: [
      {
        recordIdPattern: "^plaid-price:",
        requiredPatterns: ["/price", "/unitKey"],
        minimumMonetaryFields: 1,
      },
      {
        recordIdPattern: "^plaid-incident:",
        requiredPatterns: ["/institutionId", "/knownIssueId", "/message"],
      },
    ],
    lifecyclePatterns: ["/status"],
    internalEvidencePatterns: ["/knownIssueId"],
    monetaryPatterns: ["/price"],
    tombstoneRequiredPatterns: ["/institutionId", "/knownIssueId", "/status"],
  }),
  spec("PUBLIC_CARD_INCENTIVES", [
    "/cardMatchers/*/issuer", "/cardMatchers/*/names/*", "/cardName", "/id", "/issuer",
    "/kind", "/notes", "/qualification/kind",
    "/qualification/requiresManualEligibilityConfirmation", "/reward/currency", "/reward/type",
    "/source", "/title", "/verifiedAt",
  ], {
    sourceUrlPatterns: ["/source"],
    lifecyclePatterns: ["/verifiedAt"],
    artifactDatePatterns: ["/verifiedAt"],
    internalEvidencePatterns: [
      "/cardMatchers/*/issuer", "/cardMatchers/*/names/*", "/id", "/notes",
      "/qualification/requiresManualEligibilityConfirmation",
      "/qualification/tasks/*/completionMode", "/qualification/tasks/*/dependsOn",
      "/qualification/tasks/*/id", "/qualification/tasks/*/title",
    ],
    monetaryPatterns: [
      "/qualification/completionWindow/months", "/qualification/postingWindow/billingCycles",
      "/qualification/postingWindowDays/maximum", "/qualification/postingWindowDays/minimum",
      "/qualification/tasks/*/dueOffsetMonths", "/qualification/tasks/*/waitAfterDependencyDays",
      "/qualification/window/billingCycles", "/qualification/window/minimumDays",
      "/reward/amount", "/reward/capAmount", "/reward/rate",
    ],
    minimumMonetaryFields: 1,
  }),
  spec("PUBLIC_OFFERS", [
    "/cardMatchers/*/issuer", "/cardMatchers/*/names/*", "/cardName", "/category",
    "/evidenceDebtReason", "/evidenceScope", "/evidenceStatus", "/fixedValue", "/id",
    "/merchantName", "/notes", "/period", "/source", "/title",
  ], {
    sourceUrlPatterns: ["/secondarySource", "/source"],
    lifecyclePatterns: ["/expiresAt", "/startsAt"],
    internalEvidencePatterns: [
      "/cardMatchers/*/issuer", "/cardMatchers/*/names/*", "/category",
      "/evidenceDebtReason", "/evidenceScope", "/evidenceStatus", "/id", "/notes",
    ],
    monetaryPatterns: ["/fixedValue", "/maxReward", "/minSpend", "/periodLimit"],
    minimumMonetaryFields: 1,
  }),
  spec("PUBLIC_WELCOME_BONUSES", [
    "/cardMatchers/*/issuer", "/cardMatchers/*/names/*", "/cardName", "/id", "/issuer",
    "/notes", "/rewardAmount", "/rewardCurrency", "/source", "/spendRequired",
    "/spendWindowDays", "/title", "/verifiedAt",
  ], {
    tombstoneRequiredPatterns: ["/id", "/status"],
    sourceUrlPatterns: ["/source", "/supportingSources/*"],
    lifecyclePatterns: ["/endsAt", "/endsAtInstant", "/startsAt", "/status", "/verifiedAt"],
    artifactDatePatterns: ["/verifiedAt"],
    internalEvidencePatterns: [
      "/cardMatchers/*/issuer", "/cardMatchers/*/names/*", "/id", "/notes", "/supersedesId",
    ],
    monetaryPatterns: [
      "/annualFee/firstYearAmountUsd", "/annualFee/introductoryPeriodMonths",
      "/annualFee/ongoingAmountUsd", "/redemptionValue/amountUsd", "/rewardAmount",
      "/spendRequired", "/spendStages/*/cumulativeSpendRequired",
      "/spendStages/*/incrementalSpendRequired", "/spendStages/*/rewardAmount",
      "/spendStages/*/spendWindowDays", "/spendWindowDays", "/statementCredit/amountUsd",
      "/statementCredit/spendRequired", "/statementCredit/spendWindowDays",
    ],
    minimumMonetaryFields: 1,
  }),
  spec("RETIREMENT_AND_PUBLIC_BENEFIT_POLICY", [
    "/key", "/sourceUrl", "/status", "/summary", "/verifiedAt",
  ], {
    sourceUrlPatterns: ["/sourceUrl"],
    lifecyclePatterns: ["/status", "/verifiedAt"],
    artifactDatePatterns: ["/verifiedAt"],
    monetaryPatterns: [
      "/earliestApplicationAge", "/generalStartingAge", "/latestIncreaseAge",
      "/monthsAfterEligibilityMonth", "/monthsBeforeEligibilityMonth",
      "/typicalEligibilityAge", "/windowMonths",
    ],
  }),
  spec("REWARDS_CATALOG", ["/cardKey"], {
    sourceUrlPatterns: [
      "/currentDistinctProductSource", "/historicalSource", "/retirementSource", "/source",
    ],
    lifecyclePatterns: ["/cardStatus", "/discontinuedAt", "/lastReviewed"],
    artifactDatePatterns: ["/lastReviewed"],
    internalEvidencePatterns: [
      "/aliases/*", "/bonusRules/*/capKey", "/choiceBonuses/*/capKey",
      "/evidenceStatus", "/notes", "/variantOf",
    ],
    monetaryPatterns: [
      "/annualFee", "/bonusRules/*/multiplier", "/caps/*",
      "/caps/*/amount", "/catch-all", "/choiceBonuses/*/multiplier", "/dining",
      "/drugstores", "/entertainment", "/gas", "/groceries", "/highest-spend",
      "/home_improvement", "/mobileWallet", "/office_supply", "/online_shopping",
      "/pointValuation", "/rotating", "/shipping", "/streaming", "/transit", "/travel",
      "/utilities", "/wholesale_clubs",
    ],
    minimumMonetaryFields: 1,
  }),
  spec("ROTATING_CATEGORIES", ["/cardKey", "/categories/*", "/quarter", "/source", "/verifiedAt"], {
    sourceUrlPatterns: ["/source"],
    lifecyclePatterns: ["/verifiedAt"],
    artifactDatePatterns: ["/verifiedAt"],
    internalEvidencePatterns: ["/notes"],
  }),
  spec("SUBSCRIPTION_SAVINGS_PROVIDER_CATALOG", [
    "/aliases", "/category", "/claims/*/claimType", "/claims/*/expiresAt",
    "/claims/*/reviewedAt", "/claims/*/sourceUrls/*", "/claims/*/text",
    "/displayName", "/manageUrl", "/providerId", "/reviewedAt", "/sourceUrls/*",
  ], {
    sourceUrlPatterns: ["/claims/*/sourceUrls/*", "/manageUrl", "/sourceUrls/*"],
    lifecyclePatterns: ["/claims/*/expiresAt", "/claims/*/reviewedAt", "/reviewedAt"],
    artifactDatePatterns: ["/claims/*/reviewedAt", "/reviewedAt"],
    internalEvidencePatterns: ["/aliases/*", "/category", "/providerId"],
  }),
  spec("TAX_POLICY_TABLES", [], {
    variants: [
      {
        recordIdPattern: "^tax:US:2026:federal-bracket:",
        requiredPatterns: ["/bracketNumber", "/filingStatus", "/rate", "/upTo"],
        minimumMonetaryFields: 2,
      },
      {
        recordIdPattern: "^tax:US:2026:standard-deduction:",
        requiredPatterns: ["/deductionCents", "/filingStatus"],
        minimumMonetaryFields: 1,
      },
      {
        recordIdPattern: "^tax:US:2026:state-rate:",
        requiredPatterns: ["/rateBps", "/stateCode"],
        minimumMonetaryFields: 1,
      },
      {
        recordIdPattern: "^tax:US:2026:policy:",
        requiredPatterns: ["/jurisdiction", "/taxYear", "/verifiedAt"],
      },
    ],
    sourceUrlPatterns: ["/sourceUrl"],
    lifecyclePatterns: ["/taxYear", "/verifiedAt"],
    artifactDatePatterns: ["/verifiedAt"],
    internalEvidencePatterns: ["/bracketNumber", "/guidance"],
    monetaryPatterns: [
      "/catchUpAmount", "/deductionCents", "/employee401kLimit", "/familyLimit",
      "/iraLimit", "/rate", "/rateBps", "/selfOnlyLimit", "/upTo",
    ],
  }),
].sort((left, right) => left.surfaceId.localeCompare(right.surfaceId)));

export const TYPED_RECORD_ADAPTERS = Object.freeze(Object.fromEntries(
  ADAPTER_SPECS.map((entry) => [entry.surfaceId, entry]),
));

function escapePointerSegment(value) {
  return String(value).replace(/~/g, "~0").replace(/\//g, "~1");
}

function valueType(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function collectLeaves(value, path = "", pattern = "", output = []) {
  if (Array.isArray(value)) {
    if (value.length === 0) output.push({ path: path || "/", pattern: pattern || "/", value });
    else value.forEach((child, index) => collectLeaves(
      child,
      path + "/" + index,
      pattern + "/*",
      output,
    ));
    return output;
  }
  if (isPlainObject(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) output.push({ path: path || "/", pattern: pattern || "/", value });
    else entries.forEach(([key, child]) => {
      const segment = escapePointerSegment(key);
      collectLeaves(child, path + "/" + segment, pattern + "/" + segment, output);
    });
    return output;
  }
  output.push({ path: path || "/", pattern: pattern || "/", value });
  return output;
}

function patternMatches(rule, pattern) {
  const ruleSegments = rule.split("/");
  const patternSegments = pattern.split("/");
  return ruleSegments.length === patternSegments.length
    && ruleSegments.every((segment, index) => segment === "*" || segment === patternSegments[index]);
}

function anyPatternMatches(rules, pattern) {
  return rules.some((rule) => patternMatches(rule, pattern));
}

function roleForPattern(adapter, pattern) {
  if (anyPatternMatches(adapter.internalEvidencePatterns, pattern)) {
    return RECORD_FIELD_ROLES.INTERNAL_EVIDENCE;
  }
  if (anyPatternMatches(adapter.sourceUrlPatterns, pattern)) return RECORD_FIELD_ROLES.SOURCE_URL;
  if (anyPatternMatches(adapter.lifecyclePatterns, pattern)) return RECORD_FIELD_ROLES.LIFECYCLE_SOURCE;
  if (anyPatternMatches(adapter.monetaryPatterns, pattern)) return RECORD_FIELD_ROLES.MONETARY_FACT;
  return RECORD_FIELD_ROLES.SOURCE_FACT;
}

function variantForRecord(adapter, recordId) {
  return adapter.variants.find((variant) => new RegExp(variant.recordIdPattern).test(recordId)) || null;
}

function isMonetaryValue(value) {
  return typeof value === "number" && Number.isFinite(value)
    || typeof value === "string" && /^(?:UNBOUNDED|\d+(?:\.\d+)?)$/.test(value);
}

function isOfficialHttpsUrl(value) {
  if (typeof value !== "string" || !HTTPS_URL_PATTERN.test(value)) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

export function buildTypedRecordProofPolicy(record, { adapterContractHash } = {}) {
  const adapter = TYPED_RECORD_ADAPTERS[record?.surfaceId];
  if (!adapter) throw new TypeError("typed record adapter is required for " + String(record?.surfaceId));
  if (!isHash(adapterContractHash)) throw new TypeError("adapterContractHash must be a SHA-256 hash");

  const errors = [];
  const leaves = collectLeaves(record.value).map((leaf) => ({
    ...leaf,
    type: valueType(leaf.value),
    role: roleForPattern(adapter, leaf.pattern),
    valueHash: sha256Canonical(leaf.value),
  })).sort((left, right) => left.path.localeCompare(right.path));
  const patterns = new Set(leaves.map((leaf) => leaf.pattern));
  const variant = variantForRecord(adapter, record.recordId);
  const requiredPatterns = record.tombstone
    ? adapter.tombstoneRequiredPatterns
    : [...adapter.requiredPatterns, ...(variant?.requiredPatterns || [])];
  for (const requiredPattern of requiredPatterns) {
    if (![...patterns].some((pattern) => patternMatches(requiredPattern, pattern))) {
      errors.push("REQUIRED_FIELD_MISSING:" + requiredPattern);
    }
  }
  if (!record.tombstone && adapter.variants.length > 0 && !variant) {
    errors.push("RECORD_VARIANT_UNCLASSIFIED");
  }

  for (const leaf of leaves) {
    if (leaf.role === RECORD_FIELD_ROLES.SOURCE_URL
      && leaf.value !== null
      && !isOfficialHttpsUrl(leaf.value)) {
      errors.push("OFFICIAL_SOURCE_URL_INVALID:" + leaf.path);
    }
    if (leaf.role === RECORD_FIELD_ROLES.MONETARY_FACT
      && leaf.value !== null
      && !isMonetaryValue(leaf.value)) {
      errors.push("MONETARY_FIELD_INVALID:" + leaf.path);
    }
  }

  const minimumMonetaryFields = variant?.minimumMonetaryFields || adapter.minimumMonetaryFields;
  const monetaryFields = leaves.filter((leaf) =>
    leaf.role === RECORD_FIELD_ROLES.MONETARY_FACT && leaf.value !== null);
  if (!record.tombstone && monetaryFields.length < minimumMonetaryFields) {
    errors.push("MONETARY_FIELD_MINIMUM_UNMET");
  }

  const evidenceStatus = String(record.value?.evidenceStatus || "").toLowerCase();
  const embeddedEvidenceDebt = [];
  if (evidenceStatus && !VERIFIED_EMBEDDED_STATUSES.has(evidenceStatus)) {
    embeddedEvidenceDebt.push("EMBEDDED_EVIDENCE_STATUS_NOT_VERIFIED");
  }
  if (typeof record.value?.evidenceDebtReason === "string" && record.value.evidenceDebtReason.trim()) {
    embeddedEvidenceDebt.push("EMBEDDED_EVIDENCE_DEBT_DECLARED");
  }

  const requiredAssertions = leaves.filter((leaf) => ASSERTED_ROLES.has(leaf.role)).map((leaf) => ({
    proofUnit: "record:" + leaf.path,
    fieldPath: leaf.path,
    fieldPattern: leaf.pattern,
    role: leaf.role,
    type: leaf.type,
    valueHash: leaf.valueHash,
  }));
  const sourceUrlValues = leaves
    .filter((leaf) => leaf.role === RECORD_FIELD_ROLES.SOURCE_URL)
    .map((leaf) => leaf.value)
    .sort();
  const artifactDateFields = leaves.filter((leaf) =>
    anyPatternMatches(adapter.artifactDatePatterns, leaf.pattern))
    .map((leaf) => ({ path: leaf.path, value: leaf.value }));
  const proofTargetHash = sha256Canonical({
    schemaVersion: TYPED_RECORD_ADAPTER_SCHEMA_VERSION,
    adapterContractHash,
    adapterId: adapter.adapterId,
    surfaceId: record.surfaceId,
    recordId: record.recordId,
    recordValueHash: sha256Canonical(record.value),
    requiredAssertions,
  });
  return {
    adapterId: adapter.adapterId,
    adapterContractHash,
    proofTargetHash,
    requiredAssertions,
    sourceUrlValues,
    artifactDateFields,
    monetaryProofUnits: monetaryFields.map((leaf) => "record:" + leaf.path).sort(),
    embeddedEvidenceDebt,
    errors: [...new Set(errors)].sort(),
  };
}

function shapeSignature(records) {
  const patterns = new Map();
  for (const record of records) {
    for (const leaf of collectLeaves(record.value)) {
      if (!patterns.has(leaf.pattern)) patterns.set(leaf.pattern, new Set());
      patterns.get(leaf.pattern).add(valueType(leaf.value));
    }
  }
  return [...patterns.entries()].sort(([left], [right]) => left.localeCompare(right))
    .map(([pattern, types]) => ({ pattern, types: [...types].sort() }));
}

export function buildTypedRecordAdapterAudit({ records, pins, externalSurfaceIds = null }) {
  const errors = [];
  const pinRows = Array.isArray(pins?.surfaces) ? pins.surfaces : [];
  const pinBySurface = new Map(pinRows.map((pin) => [pin.surfaceId, pin]));
  const populatedRecordSurfaceIds = [...new Set(records.map((record) => record.surfaceId))].sort();
  const declaredExternalSurfaceIds = externalSurfaceIds == null
    ? pinRows.map((pin) => pin.surfaceId).sort()
    : [...new Set(externalSurfaceIds)].sort();
  const adapterSurfaceIds = Object.keys(TYPED_RECORD_ADAPTERS).sort();
  if (pins?.schemaVersion !== 1) errors.push("TYPED_ADAPTER_PINS_SCHEMA_INVALID");
  if (pins?.contractVersion !== TYPED_RECORD_ADAPTER_CONTRACT_VERSION) {
    errors.push("TYPED_ADAPTER_PINS_CONTRACT_VERSION_MISMATCH");
  }
  if (JSON.stringify(declaredExternalSurfaceIds) !== JSON.stringify(adapterSurfaceIds)) {
    errors.push("TYPED_ADAPTER_EXTERNAL_SURFACE_CLOSURE_MISMATCH");
  }
  if (populatedRecordSurfaceIds.some((surfaceId) => !declaredExternalSurfaceIds.includes(surfaceId))) {
    errors.push("TYPED_ADAPTER_UNDECLARED_RECORD_SURFACE");
  }
  if (JSON.stringify(pinRows.map((pin) => pin.surfaceId)) !== JSON.stringify(adapterSurfaceIds)) {
    errors.push("TYPED_ADAPTER_PIN_SURFACE_CLOSURE_MISMATCH");
  }

  const summaries = [];
  for (const surfaceId of adapterSurfaceIds) {
    const adapter = TYPED_RECORD_ADAPTERS[surfaceId];
    const surfaceRecords = records.filter((record) => record.surfaceId === surfaceId);
    const signature = shapeSignature(surfaceRecords);
    const shapeHash = sha256Canonical(signature);
    const pin = pinBySurface.get(surfaceId);
    if (pin?.adapterId !== adapter.adapterId) errors.push(surfaceId + ":ADAPTER_ID_PIN_MISMATCH");
    if (pin?.recordCount !== surfaceRecords.length) errors.push(surfaceId + ":ADAPTER_RECORD_COUNT_DRIFT");
    if (!isHash(pin?.shapeHash) || pin.shapeHash !== shapeHash) {
      errors.push(surfaceId + ":ADAPTER_SHAPE_HASH_DRIFT");
    }
    const recordErrors = [];
    let invalidRecordCount = 0;
    for (const record of surfaceRecords) {
      const policy = buildTypedRecordProofPolicy(record, {
        adapterContractHash: "0".repeat(64),
      });
      if (policy.errors.length > 0) invalidRecordCount += 1;
      policy.errors.forEach((error) => recordErrors.push(record.recordId + ":" + error));
    }
    errors.push(...recordErrors.map((error) => surfaceId + ":" + error));
    summaries.push({
      surfaceId,
      adapterId: adapter.adapterId,
      recordCount: surfaceRecords.length,
      shapeHash,
      requiredPatternHash: sha256Canonical({
        requiredPatterns: adapter.requiredPatterns,
        variants: adapter.variants,
      }),
      validRecordCount: surfaceRecords.length - invalidRecordCount,
    });
  }

  const serializableAdapters = ADAPTER_SPECS.map((adapter) => ({ ...adapter }));
  const contractHash = sha256Canonical({
    schemaVersion: TYPED_RECORD_ADAPTER_SCHEMA_VERSION,
    contractVersion: TYPED_RECORD_ADAPTER_CONTRACT_VERSION,
    adapters: serializableAdapters,
    pins,
  });
  return {
    schemaVersion: TYPED_RECORD_ADAPTER_SCHEMA_VERSION,
    contractVersion: TYPED_RECORD_ADAPTER_CONTRACT_VERSION,
    adapterCount: adapterSurfaceIds.length,
    contractHash,
    surfaceSummaries: summaries,
    errors: [...new Set(errors)].sort(),
  };
}

export function artifactDateMatchesObservedAt(value, observedAt) {
  if (value == null) return true;
  if (!isCanonicalIso(observedAt)) return false;
  if (typeof value !== "string") return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value === observedAt.slice(0, 10);
  return isCanonicalIso(value) && value === observedAt;
}
