import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  canonicalJson,
  isCanonicalIso,
  isHash,
  isNonBlank,
  sha256Bytes,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import {
  buildCatalogComponentGraph,
  discoverCatalogSignals as discoverSignals,
} from "./catalog-surface-discovery.mjs";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_CONTRACT_PATH = "catalog/surface-contract.json";
const CLASSIFICATIONS = new Set(["external", "derived", "editorial", "business", "future-gated"]);
const RISKS = new Set(["critical", "high", "medium", "low"]);
const INVENTORY_KINDS = new Set(["object", "array", "composite", "embedded", "policy", "derived"]);
const SINGLE_SOURCE_POLICIES = new Set(["not-allowed", "documented-tight-fallback", "not-applicable"]);
const DELIVERY_TARGETS = new Set(["app-bundle", "pages", "worker", "d1", "runtime-config", "derived-runtime", "app-store-metadata"]);
const EXECUTORS = new Set([
  "deterministic-census",
  "deterministic-runtime-parity",
  "ai-external-research",
  "human-approval",
  "future-gated",
]);
const AI_RESEARCH_POLICIES = new Set([
  "forbidden",
  "change-or-frontier-gated",
  "human-approved-only",
]);
const COVERAGE_ROLES = new Set([
  "ASSET",
  "CANONICAL_DETERMINISTIC",
  "CANONICAL_FACT",
  "DERIVED",
  "REPLICA",
]);
const LIFECYCLE_FIELD_PATTERN = /^[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)*$/;
const FACT_TYPES = new Set([
  "boolean",
  "https-url",
  "integer",
  "iso-date",
  "iso-datetime",
  "iso-temporal",
  "number",
  "object",
  "string",
  "string-array",
]);
const FACT_RELATION_ARITY = new Map([
  ["active-window-consistency", [3, 3]],
  ["amount-denomination-pair", [2, 2]],
  ["canonical-truth-reference", [2, 2]],
  ["coverage-unit-reference", [1, 1]],
  ["min-less-than-max", [2, 2]],
  ["nonempty-object", [1, 1]],
  ["nonnegative", [1, Number.POSITIVE_INFINITY]],
  ["ordered-if-present", [2, 2]],
  ["percentage-range", [1, 1]],
  ["positive", [1, Number.POSITIVE_INFINITY]],
  ["public-targeting-consistency", [4, 4]],
  ["spend-window-pair", [2, 2]],
  ["unique-array", [1, 1]],
  ["value-hash-match", [2, 2]],
]);
const FACT_CONSTRAINT_KEYS = new Set(["enum", "hostnamePattern", "itemPattern", "maxItems", "minItems", "pattern"]);
const CRITICAL_CATEGORICAL_PATH_PATTERN = /(?:^identity\.recordId$|status$|\.type$|\.denomination$|\.currency$|^currency\.code$|^filingStatus$|^jurisdiction\.code$|^applicability\.(?:audience|channel|scope|targeting|visibility)$|^cap\.period$|^claim\.(?:canonicalTruthCoverageUnitId|canonicalTruthSurfaceId|deliveryTarget|kind|risk|visibility)$)/;
const PROVENANCE_VALIDATION_MODES = new Map([
  ["business-approval", new Set(["approval-artifact-hash"])],
  ["deterministic-derived", new Set(["coverage-unit-id", "declared-relation"])],
  ["evidence-metadata", new Set(["artifact-observed-at"])],
  ["registry-url", new Set(["registry-url-equality"])],
  ["source-content", new Set(["content-locator-value-hash"])],
]);
const HIGH_RISK_FACT_FIELDS = Object.freeze({
  ISSUER_BOOST_PROGRAMS: [
    "identity.recordId", "issuer.name", "program.name", "reward.multiplier",
    "reward.denomination", "eligibility.summary", "enrollment.required",
    "cap.amount", "cap.period", "startsAt", "expiresAt", "status",
  ],
  PUBLIC_CARD_INCENTIVES: [
    "identity.recordId", "issuer.name", "product.name", "incentive.type",
    "reward.amount", "reward.denomination", "spend.amount", "spend.windowDays",
    "applicability.visibility", "applicability.audience", "applicability.channel",
    "eligibility.summary", "enrollment.required", "cap.amount", "cap.period",
    "fee.amount", "startsAt", "expiresAt", "status",
  ],
  PUBLIC_OFFERS: [
    "identity.recordId", "issuer.name", "product.name", "offer.type",
    "reward.amount", "reward.denomination", "spend.amount", "spend.windowDays",
    "applicability.visibility", "applicability.audience", "applicability.targeting",
    "applicability.channel", "eligibility.summary", "enrollment.required",
    "cap.amount", "cap.period", "fee.amount", "startsAt", "expiresAt", "status",
  ],
  PUBLIC_WELCOME_BONUSES: [
    "identity.recordId", "issuer.name", "product.name", "bonus.type",
    "reward.amount", "reward.denomination", "spend.amount", "spend.windowDays",
    "applicability.visibility", "applicability.audience", "applicability.channel",
    "eligibility.summary", "cap.amount", "cap.period", "fee.amount",
    "startsAt", "expiresAt", "status",
  ],
  REWARDS_CATALOG: [
    "identity.recordId", "issuer.name", "product.name", "category.name",
    "earn.rate", "earn.denomination", "eligibility.summary", "enrollment.required",
    "cap.amount", "cap.period", "startsAt", "expiresAt", "status",
  ],
  ROTATING_CATEGORIES: [
    "identity.recordId", "issuer.name", "product.name", "calendar.year",
    "calendar.quarter", "categories", "earn.rate", "earn.denomination",
    "enrollment.required", "cap.amount", "cap.period", "startsAt", "expiresAt", "status",
  ],
});

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function requireNonBlankString(value, field, errors) {
  if (typeof value !== "string" || value.trim() !== value || value.length === 0) {
    errors.push(`${field} must be a non-blank trimmed string`);
    return false;
  }
  return true;
}

function exactKeys(value, expected) {
  if (!isPlainObject(value)) return false;
  const actual = Object.keys(value).sort();
  const normalized = [...expected].sort();
  return actual.length === normalized.length
    && normalized.every((key, index) => actual[index] === key);
}

function validatePositiveInteger(value, field, errors) {
  if (!Number.isInteger(value) || value < 1) errors.push(`${field} must be a positive integer`);
}

function validateLifecycleFields(value, field, errors) {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${field} must be a non-empty array`);
    return;
  }
  const seen = new Set();
  for (const lifecycleField of value) {
    if (!requireNonBlankString(lifecycleField, `${field}[]`, errors)) continue;
    if (!LIFECYCLE_FIELD_PATTERN.test(lifecycleField)) {
      errors.push(`${field}[] has invalid lifecycle path ${lifecycleField}`);
    }
    if (seen.has(lifecycleField)) errors.push(`${field}[] contains duplicate ${lifecycleField}`);
    seen.add(lifecycleField);
  }
}

function validateProvenancePolicy(definition, field, errors) {
  const modes = PROVENANCE_VALIDATION_MODES.get(definition?.provenance);
  if (!modes) {
    errors.push(`${field}.provenance must be one of ${[...PROVENANCE_VALIDATION_MODES.keys()].join(", ")}`);
  } else if (!modes.has(definition.validationMode)) {
    errors.push(`${field}.validationMode is invalid for ${definition.provenance}`);
  }
}

function validateAnchoredPattern(value, field, errors) {
  if (typeof value !== "string" || value.length < 3 || value.length > 512 || !value.startsWith("^") || !value.endsWith("$")) {
    errors.push(`${field} must be an anchored regular-expression source`);
    return;
  }
  try {
    new RegExp(value);
  } catch {
    errors.push(`${field} must compile as a regular expression`);
  }
}

function validateFactConstraints(surface, definition, field, errors) {
  const constraints = definition.constraints;
  const constrainedCritical = surface.risk === "critical"
    && definition.type === "string"
    && CRITICAL_CATEGORICAL_PATH_PATTERN.test(definition.path || "");
  if (constraints == null) {
    if (constrainedCritical) errors.push(`${field}.constraints is required for a critical categorical fact`);
    return;
  }
  if (!isPlainObject(constraints) || Object.keys(constraints).length === 0) {
    errors.push(`${field}.constraints must be a non-empty object`);
    return;
  }
  for (const key of Object.keys(constraints)) {
    if (!FACT_CONSTRAINT_KEYS.has(key)) errors.push(`${field}.constraints.${key} is unknown`);
  }
  if (constraints.enum != null) {
    if (definition.type !== "string"
      || !Array.isArray(constraints.enum)
      || constraints.enum.length < 1
      || constraints.enum.some((value) => typeof value !== "string" || value.trim() !== value || !value)
      || new Set(constraints.enum).size !== constraints.enum.length
      || constraints.enum.some((value, index) => value !== [...constraints.enum].sort()[index])) {
      errors.push(`${field}.constraints.enum must be a sorted unique non-empty string domain for a string fact`);
    }
  }
  if (constraints.pattern != null) {
    if (definition.type !== "string") errors.push(`${field}.constraints.pattern is only valid for string facts`);
    validateAnchoredPattern(constraints.pattern, `${field}.constraints.pattern`, errors);
  }
  if (constraints.hostnamePattern != null) {
    if (definition.type !== "https-url") errors.push(`${field}.constraints.hostnamePattern is only valid for https-url facts`);
    validateAnchoredPattern(constraints.hostnamePattern, `${field}.constraints.hostnamePattern`, errors);
  }
  const arrayConstraintPresent = ["itemPattern", "minItems", "maxItems"].some((key) => constraints[key] != null);
  if (arrayConstraintPresent) {
    if (definition.type !== "string-array") errors.push(`${field}.constraints array constraints require string-array facts`);
    if (!Number.isInteger(constraints.minItems) || constraints.minItems < 1) {
      errors.push(`${field}.constraints.minItems must be a positive integer`);
    }
    if (!Number.isInteger(constraints.maxItems) || constraints.maxItems < constraints.minItems) {
      errors.push(`${field}.constraints.maxItems must be an integer at least minItems`);
    }
    validateAnchoredPattern(constraints.itemPattern, `${field}.constraints.itemPattern`, errors);
  }
}

function validateLifecycleSchema(surface, field, errors) {
  if (!Array.isArray(surface.lifecycleSchema) || surface.lifecycleSchema.length === 0) {
    errors.push(`${field}.lifecycleSchema must be a non-empty array`);
    return;
  }
  const definitions = new Map();
  for (const [index, definition] of surface.lifecycleSchema.entries()) {
    const policyField = `${field}.lifecycleSchema[${index}]`;
    if (!exactKeys(definition, ["path", "provenance", "type", "validationMode"])) {
      errors.push(`${policyField} must contain exactly path, provenance, type, validationMode`);
      continue;
    }
    if (!requireNonBlankString(definition.path, `${policyField}.path`, errors)
      || !LIFECYCLE_FIELD_PATTERN.test(definition.path)) {
      errors.push(`${policyField}.path must be a dotted lifecycle path`);
    }
    if (definitions.has(definition.path)) errors.push(`${policyField}.path duplicates ${definition.path}`);
    definitions.set(definition.path, definition);
    if (!FACT_TYPES.has(definition.type)) {
      errors.push(`${policyField}.type must be one of ${[...FACT_TYPES].join(", ")}`);
    }
    validateProvenancePolicy(definition, policyField, errors);
  }
  const declared = [...new Set(surface.lifecycleFields)].sort();
  const typed = [...definitions.keys()].sort();
  if (JSON.stringify(declared) !== JSON.stringify(typed)) {
    errors.push(`${field}.lifecycleSchema must type exactly every lifecycleFields path`);
  }
}

function validateFactSchema(surface, field, errors) {
  const schema = surface.factSchema;
  if (surface.classification === "external" && !isPlainObject(schema)) {
    errors.push(`${field}.factSchema is required for every external surface`);
    return;
  }
  if (schema == null) return;
  if (!exactKeys(schema, ["schemaVersion", "requiredFactFields", "relations"])) {
    errors.push(`${field}.factSchema must contain exactly schemaVersion, requiredFactFields, relations`);
    return;
  }
  if (schema.schemaVersion !== 1) errors.push(`${field}.factSchema.schemaVersion must be 1`);
  if (!Array.isArray(schema.requiredFactFields) || schema.requiredFactFields.length === 0) {
    errors.push(`${field}.factSchema.requiredFactFields must be a non-empty array`);
    return;
  }
  const paths = new Set();
  for (const [index, definition] of schema.requiredFactFields.entries()) {
    const factField = `${field}.factSchema.requiredFactFields[${index}]`;
    const definitionKeys = ["allowNotApplicable", "path", "provenance", "type", "validationMode", ...(definition?.constraints == null ? [] : ["constraints"])];
    if (!exactKeys(definition, definitionKeys)) {
      errors.push(`${factField} must contain exactly ${definitionKeys.join(", ")}`);
      continue;
    }
    if (!requireNonBlankString(definition.path, `${factField}.path`, errors)
      || !LIFECYCLE_FIELD_PATTERN.test(definition.path)) {
      errors.push(`${factField}.path must be a dotted fact path`);
    }
    if (paths.has(definition.path)) errors.push(`${factField}.path duplicates ${definition.path}`);
    paths.add(definition.path);
    if (!FACT_TYPES.has(definition.type)) {
      errors.push(`${factField}.type must be one of ${[...FACT_TYPES].join(", ")}`);
    }
    if (typeof definition.allowNotApplicable !== "boolean") {
      errors.push(`${factField}.allowNotApplicable must be boolean`);
    }
    validateProvenancePolicy(definition, factField, errors);
    validateFactConstraints(surface, definition, factField, errors);
  }
  if (!Array.isArray(schema.relations) || schema.relations.length === 0) {
    errors.push(`${field}.factSchema.relations must be a non-empty array`);
    return;
  }
  const relationIds = new Set();
  for (const [index, relation] of schema.relations.entries()) {
    const relationField = `${field}.factSchema.relations[${index}]`;
    if (!exactKeys(relation, ["fields", "id", "operator"])) {
      errors.push(`${relationField} must contain exactly fields, id, operator`);
      continue;
    }
    if (!requireNonBlankString(relation.id, `${relationField}.id`, errors)
      || !/^[a-z][a-z0-9-]*$/.test(relation.id)) {
      errors.push(`${relationField}.id must use lower-kebab-case`);
    }
    if (relationIds.has(relation.id)) errors.push(`${relationField}.id duplicates ${relation.id}`);
    relationIds.add(relation.id);
    const arity = FACT_RELATION_ARITY.get(relation.operator);
    if (!arity) {
      errors.push(`${relationField}.operator must be one of ${[...FACT_RELATION_ARITY.keys()].join(", ")}`);
      continue;
    }
    if (!Array.isArray(relation.fields)
      || relation.fields.length < arity[0]
      || relation.fields.length > arity[1]) {
      errors.push(`${relationField}.fields has invalid arity for ${relation.operator}`);
      continue;
    }
    if (new Set(relation.fields).size !== relation.fields.length) {
      errors.push(`${relationField}.fields contains duplicates`);
    }
    for (const path of relation.fields) {
      if (!paths.has(path)) errors.push(`${relationField}.fields references unknown path ${path}`);
    }
  }
  const mandatory = HIGH_RISK_FACT_FIELDS[surface.id] || [];
  for (const path of mandatory) {
    if (!paths.has(path)) errors.push(`${field}.factSchema omits high-risk field ${path}`);
  }
  if (surface.id === "PUBLIC_OFFERS") {
    const relation = schema.relations.find((candidate) => candidate.operator === "public-targeting-consistency");
    if (!relation) errors.push(`${field}.factSchema must enforce public-targeting-consistency`);
  }
}

function validateSources(surface, field, errors) {
  if (!isPlainObject(surface.sources)) {
    errors.push(`${field}.sources must be an object`);
    return;
  }
  const minimum = surface.sources.minimumPrimarySources;
  if (!Number.isInteger(minimum) || minimum < 0 || minimum > 2) {
    errors.push(`${field}.sources.minimumPrimarySources must be 0, 1, or 2`);
  }
  if (typeof surface.sources.officialOnly !== "boolean") {
    errors.push(`${field}.sources.officialOnly must be boolean`);
  }
  if (!SINGLE_SOURCE_POLICIES.has(surface.sources.singleSourcePolicy)) {
    errors.push(`${field}.sources.singleSourcePolicy must be one of ${[...SINGLE_SOURCE_POLICIES].join(", ")}`);
  }
  if (surface.classification === "external" && minimum < 1) {
    errors.push(`${field} is external and must require at least one primary source`);
  }
  if (minimum === 2 && surface.sources.singleSourcePolicy !== "not-allowed") {
    errors.push(`${field} requiring two sources must use singleSourcePolicy not-allowed`);
  }
  if (minimum === 0 && surface.sources.singleSourcePolicy !== "not-applicable") {
    errors.push(`${field} with no source requirement must use singleSourcePolicy not-applicable`);
  }
  const hasRoleRequirements = surface.sources.roleRequirements !== undefined;
  const hasDistinctnessPolicy = surface.sources.documentDistinctness !== undefined;
  if (hasRoleRequirements !== hasDistinctnessPolicy) {
    errors.push(`${field}.sources must declare roleRequirements and documentDistinctness together`);
  }
  if (!hasRoleRequirements) return;
  if (!requireNonBlankString(surface.sources.documentDistinctness, `${field}.sources.documentDistinctness`, errors)) {
    errors.push(`${field}.sources.documentDistinctness must explain when one document may satisfy multiple roles`);
  }
  if (!Array.isArray(surface.sources.roleRequirements) || surface.sources.roleRequirements.length < 1) {
    errors.push(`${field}.sources.roleRequirements must be a non-empty array`);
    return;
  }
  const declaredEvidencePaths = new Set([
    ...(surface.factSchema?.requiredFactFields || []).map((definition) => "facts." + definition.path),
    ...(surface.lifecycleSchema || []).map((definition) => "lifecycle." + definition.path),
  ]);
  const roles = new Set();
  surface.sources.roleRequirements.forEach((requirement, index) => {
    const requirementField = `${field}.sources.roleRequirements[${index}]`;
    if (!isPlainObject(requirement)) {
      errors.push(`${requirementField} must be an object`);
      return;
    }
    const unconditional = Object.hasOwn(requirement, "requiredFor");
    const humanKey = unconditional ? "requiredFor" : "requiredWhenModeled";
    const machineKey = unconditional ? "requiredPaths" : "requiredWhenModeledPaths";
    if (!exactKeys(requirement, ["role", humanKey, machineKey])) {
      errors.push(`${requirementField} must contain exactly role, ${humanKey}, ${machineKey}`);
      return;
    }
    if (!/^[A-Z][A-Z0-9_]*$/.test(requirement.role || "") || roles.has(requirement.role)) {
      errors.push(`${requirementField}.role must be a unique uppercase role identifier`);
    }
    roles.add(requirement.role);
    if (!Array.isArray(requirement[humanKey]) || requirement[humanKey].length < 1
      || requirement[humanKey].some((value) => !requireNonBlankString(value, `${requirementField}.${humanKey}`, errors))) {
      errors.push(`${requirementField}.${humanKey} must be a non-empty string array`);
    }
    const paths = requirement[machineKey];
    if (!Array.isArray(paths)
      || (unconditional && paths.length < 1)
      || new Set(paths).size !== paths.length
      || paths.some((path, pathIndex) => path !== [...paths].sort()[pathIndex])
      || paths.some((path) => !declaredEvidencePaths.has(path))) {
      errors.push(`${requirementField}.${machineKey} must be a sorted unique array of declared typed evidence paths`);
    }
  });
}

function validateExecution(surface, field, errors) {
  const execution = surface.execution;
  if (!isPlainObject(execution)) {
    errors.push(`${field}.execution must be an object`);
    return;
  }
  const expectedKeys = [
    "activationPolicy",
    "aiResearchPolicy",
    "closurePolicy",
    "expansionExecutor",
    "upkeepExecutor",
  ];
  const actualKeys = Object.keys(execution).sort();
  if (
    actualKeys.length !== expectedKeys.length
    || expectedKeys.some((key, index) => actualKeys[index] !== key)
  ) errors.push(`${field}.execution must contain exactly ${expectedKeys.join(", ") }`);
  if (!EXECUTORS.has(execution.upkeepExecutor)) {
    errors.push(`${field}.execution.upkeepExecutor must be one of ${[...EXECUTORS].join(", ") }`);
  }
  if (!EXECUTORS.has(execution.expansionExecutor)) {
    errors.push(`${field}.execution.expansionExecutor must be one of ${[...EXECUTORS].join(", ") }`);
  }
  if (!AI_RESEARCH_POLICIES.has(execution.aiResearchPolicy)) {
    errors.push(`${field}.execution.aiResearchPolicy must be one of ${[...AI_RESEARCH_POLICIES].join(", ") }`);
  }
  if (execution.closurePolicy !== "proof-or-debt-required") {
    errors.push(`${field}.execution.closurePolicy must be proof-or-debt-required`);
  }
  const expectedActivation = surface.classification === "future-gated"
    ? "typed-inactive-until-activated"
    : "active";
  if (execution.activationPolicy !== expectedActivation) {
    errors.push(`${field}.execution.activationPolicy must be ${expectedActivation}`);
  }
  const aiExecutorUsed = [execution.upkeepExecutor, execution.expansionExecutor]
    .includes("ai-external-research");
  const researchEligible = ["external", "editorial"].includes(surface.classification);
  if (aiExecutorUsed && !researchEligible) {
    errors.push(`${field} non-external/non-editorial surfaces cannot use ai-external-research`);
  }
  if (!researchEligible && execution.aiResearchPolicy !== "forbidden") {
    errors.push(`${field} non-external/non-editorial surfaces must forbid AI research`);
  }
  if (surface.classification === "external") {
    if (
      execution.upkeepExecutor !== "ai-external-research"
      || execution.expansionExecutor !== "ai-external-research"
      || execution.aiResearchPolicy !== "change-or-frontier-gated"
    ) errors.push(`${field} external surfaces require gated AI source upkeep and expansion`);
  }
  if (surface.classification === "editorial" && execution.aiResearchPolicy !== "human-approved-only") {
    errors.push(`${field} editorial surfaces require human-approved-only AI research`);
  }
  if (surface.classification === "future-gated" && (
    execution.upkeepExecutor !== "future-gated"
    || execution.expansionExecutor !== "future-gated"
  )) errors.push(`${field} future-gated surfaces require future-gated executors`);
}

function validateSignalRoles(surface, field, errors) {
  if (!isPlainObject(surface.signalRoles)) {
    errors.push(`${field}.signalRoles must be an object`);
    return;
  }
  const signals = Array.isArray(surface.signals) ? surface.signals : [];
  const expected = [...signals].sort();
  const actual = Object.keys(surface.signalRoles).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    errors.push(`${field}.signalRoles must exactly classify every declared signal`);
  }
  for (const signal of actual) {
    const spec = surface.signalRoles[signal];
    const roleField = `${field}.signalRoles[${JSON.stringify(signal)}]`;
    if (!isPlainObject(spec)) {
      errors.push(`${roleField} must be an object`);
      continue;
    }
    const expectedKeys = spec.role === "REPLICA" ? ["canonicalSignal", "role"] : ["role"];
    if (!exactKeys(spec, expectedKeys)) {
      errors.push(`${roleField} must contain exactly ${expectedKeys.join(", ")}`);
      continue;
    }
    if (!COVERAGE_ROLES.has(spec.role)) {
      errors.push(`${roleField}.role must be one of ${[...COVERAGE_ROLES].join(", ")}`);
      continue;
    }
    if (signal.startsWith("asset-group:") && spec.role !== "ASSET") {
      errors.push(`${roleField}.role must be ASSET for non-AST asset groups`);
    }
    if (!signal.startsWith("asset-group:") && spec.role === "ASSET") {
      errors.push(`${roleField}.role ASSET is restricted to non-AST asset groups`);
    }
    if (spec.role === "REPLICA") {
      const replica = /^table:(.+#.+)$/.exec(signal);
      const canonical = /^collection:(.+#.+)$/.exec(spec.canonicalSignal || "");
      if (!replica || !canonical || replica[1] !== canonical[1] || spec.canonicalSignal === signal) {
        errors.push(`${roleField}.canonicalSignal must name the exact same-binding collection signal`);
      }
    }
  }
}

function validateSurface(surface, index, errors, owners) {
  const field = `surfaces[${index}]`;
  if (!isPlainObject(surface)) {
    errors.push(`${field} must be an object`);
    return;
  }
  const requiredFields = [
    "id", "name", "classification", "risk", "owner", "maintenanceAdapter", "evidenceClass",
    "inventory", "sources", "freshness", "expansion", "execution", "delivery", "lifecycleFields", "lifecycleSchema", "signals", "signalRoles",
  ];
  const allowedFields = new Set([...requiredFields, "factSchema"]);
  for (const key of Object.keys(surface)) {
    if (!allowedFields.has(key)) errors.push(`${field}.${key} is unknown`);
  }
  for (const key of requiredFields) {
    if (!Object.hasOwn(surface, key)) errors.push(`${field} is missing ${key}`);
  }

  if (requireNonBlankString(surface.id, `${field}.id`, errors) && !/^[A-Z][A-Z0-9_]*$/.test(surface.id)) {
    errors.push(`${field}.id must use SCREAMING_SNAKE_CASE`);
  }
  for (const key of ["name", "owner", "maintenanceAdapter", "evidenceClass"]) {
    requireNonBlankString(surface[key], `${field}.${key}`, errors);
  }
  if (!CLASSIFICATIONS.has(surface.classification)) {
    errors.push(`${field}.classification must be one of ${[...CLASSIFICATIONS].join(", ")}`);
  }
  if (!RISKS.has(surface.risk)) errors.push(`${field}.risk must be one of ${[...RISKS].join(", ")}`);

  if (!isPlainObject(surface.inventory)) errors.push(`${field}.inventory must be an object`);
  else {
    if (!INVENTORY_KINDS.has(surface.inventory.kind)) {
      errors.push(`${field}.inventory.kind must be one of ${[...INVENTORY_KINDS].join(", ")}`);
    }
    requireNonBlankString(surface.inventory.enumerator, `${field}.inventory.enumerator`, errors);
  }
  validateSources(surface, field, errors);
  validateExecution(surface, field, errors);
  validateFactSchema(surface, field, errors);

  if (!isPlainObject(surface.freshness)) errors.push(`${field}.freshness must be an object`);
  else {
    validatePositiveInteger(surface.freshness.tightDays, `${field}.freshness.tightDays`, errors);
    validatePositiveInteger(surface.freshness.slowDays, `${field}.freshness.slowDays`, errors);
    if (Number.isInteger(surface.freshness.tightDays) && Number.isInteger(surface.freshness.slowDays)
      && surface.freshness.tightDays > surface.freshness.slowDays) {
      errors.push(`${field}.freshness.tightDays cannot exceed slowDays`);
    }
  }

  if (!isPlainObject(surface.expansion)) errors.push(`${field}.expansion must be an object`);
  else {
    validatePositiveInteger(surface.expansion.cadenceDays, `${field}.expansion.cadenceDays`, errors);
    requireNonBlankString(surface.expansion.frontier, `${field}.expansion.frontier`, errors);
    if (surface.risk === "critical"
      && surface.execution?.activationPolicy === "active"
      && Number.isInteger(surface.expansion.cadenceDays)
      && Number.isInteger(surface.freshness?.tightDays)
      && surface.expansion.cadenceDays > surface.freshness.tightDays) {
      errors.push(`${field}.expansion.cadenceDays cannot exceed critical tightDays without a typed reviewed exception`);
    }
  }

  if (!Array.isArray(surface.delivery) || surface.delivery.length === 0) {
    errors.push(`${field}.delivery must be a non-empty array`);
  } else {
    for (const target of surface.delivery) {
      if (!DELIVERY_TARGETS.has(target)) errors.push(`${field}.delivery has unsupported target ${String(target)}`);
    }
  }
  validateLifecycleFields(surface.lifecycleFields, `${field}.lifecycleFields`, errors);
  validateLifecycleSchema(surface, field, errors);

  validateSignalRoles(surface, field, errors);

  if (!Array.isArray(surface.signals) || surface.signals.length === 0) {
    errors.push(`${field}.signals must be a non-empty array`);
  } else {
    for (const signal of surface.signals) {
      if (!requireNonBlankString(signal, `${field}.signals[]`, errors)) continue;
      const priorOwner = owners.get(signal);
      if (priorOwner) errors.push(`Signal ${signal} is assigned to both ${priorOwner} and ${surface.id}`);
      else owners.set(signal, surface.id);
    }
  }
}
export function discoverCatalogSignals(root = DEFAULT_ROOT) {
  return discoverSignals(root);
}

export { buildCatalogComponentGraph };

export function validateSurfaceContract(contract, discovery) {
  const errors = [...(discovery?.errors || [])];
  if (!isPlainObject(contract)) return [...errors, "surface contract must be a JSON object"];
  if (contract.schemaVersion !== 4) errors.push("surface contract schemaVersion must be 4");
  if (!exactKeys(contract, ["candidateRule", "contractVersion", "discoveryRules", "policy", "schemaVersion", "surfaces"])) {
    errors.push("surface contract contains unknown or missing root keys");
  }
  requireNonBlankString(contract.contractVersion, "contractVersion", errors);
  if (!Array.isArray(contract.surfaces) || contract.surfaces.length === 0) {
    errors.push("surface contract must define a non-empty surfaces array");
    return errors;
  }

  const ids = new Set();
  const owners = new Map();
  contract.surfaces.forEach((surface, index) => {
    validateSurface(surface, index, errors, owners);
    if (typeof surface?.id === "string") {
      if (ids.has(surface.id)) errors.push(`Duplicate surface id ${surface.id}`);
      ids.add(surface.id);
    }
  });

  for (const table of discovery?.semanticTables || []) {
    if (table.disposition !== "owned") continue;
    if (!ids.has(table.surface)) {
      errors.push(`SEMANTIC_TABLE_SURFACE_UNKNOWN ${table.signal} registry=${table.surface}`);
      continue;
    }
    const explicitOwner = owners.get(table.signal);
    if (explicitOwner && explicitOwner !== table.surface) {
      errors.push(`SEMANTIC_TABLE_OWNER_MISMATCH ${table.signal} registry=${table.surface} contract=${explicitOwner}`);
    } else if (!explicitOwner) {
      owners.set(table.signal, table.surface);
    }
  }

  for (const surface of contract.surfaces) {
    if (surface.classification !== "external") continue;
    const contractHasFact = Object.values(surface.signalRoles || {})
      .some((spec) => spec?.role === "CANONICAL_FACT");
    const semanticHasFact = (discovery?.semanticTables || []).some((table) =>
      table.disposition === "owned"
      && table.surface === surface.id
      && table.coverageRole === "CANONICAL_FACT");
    if (!contractHasFact && !semanticHasFact) {
      errors.push(`EXTERNAL_SURFACE_WITHOUT_CANONICAL_FACT ${surface.id}`);
    }
  }

  for (const group of discovery?.nonAstAssetGroups || []) {
    if (!ids.has(group.surfaceId)) {
      errors.push(`NON_AST_ASSET_SURFACE_UNKNOWN ${group.signal} registry=${group.surfaceId}`);
      continue;
    }
    const explicitOwner = owners.get(group.signal);
    if (explicitOwner && explicitOwner !== group.surfaceId) {
      errors.push(`NON_AST_ASSET_OWNER_MISMATCH ${group.signal} registry=${group.surfaceId} contract=${explicitOwner}`);
    }
  }

  const discoveredSignals = discovery?.signals instanceof Map
    ? new Set(discovery.signals.keys())
    : new Set(discovery?.signals || []);
  for (const signal of discoveredSignals) {
    if (!owners.has(signal)) {
      const origins = discovery?.signals instanceof Map
        ? [...(discovery.signals.get(signal) || [])].join(", ")
        : "unknown origin";
      errors.push(`UNOWNED_SURFACE ${signal} discovered at ${origins}`);
    }
  }
  for (const [signal, owner] of owners) {
    if (!discoveredSignals.has(signal)) errors.push(`STALE_SURFACE_SIGNAL ${signal} declared by ${owner} was not discovered`);
  }

  const explicitDeclarations = new Map();
  for (const surface of contract.surfaces) {
    for (const signal of surface.signals) {
      const match = /^(?:claim|collection|table):(.+#.+)$/.exec(signal);
      if (match) explicitDeclarations.set(match[1], { signal, surfaceId: surface.id });
    }
  }
  for (const table of discovery?.semanticTables || []) {
    const declarationOwner = explicitDeclarations.get(table.path + "#" + table.binding);
    if (table.disposition === "exempt" && declarationOwner) {
      errors.push(
        `EXEMPT_DECLARATION_CONTRACT_SIGNAL ${table.path}#${table.binding} `
        + `contract=${declarationOwner.surfaceId} signal=${declarationOwner.signal}`,
      );
    }
  }

  for (const table of discovery?.semanticTables || []) {
    const actualOwner = owners.get(table.signal);
    if (table.disposition === "owned" && table.surface !== actualOwner) {
      errors.push(
        `SEMANTIC_TABLE_OWNER_MISMATCH ${table.signal} registry=${table.surface} contract=${actualOwner || "UNOWNED"}`,
      );
    }
    if (table.disposition === "exempt" && actualOwner) {
      errors.push(`EXEMPT_SEMANTIC_TABLE_OWNED ${table.signal} contract=${actualOwner}`);
    }
  }
  return errors;
}

export function buildCatalogSurfaceCensus({ root = DEFAULT_ROOT, contractPath = DEFAULT_CONTRACT_PATH } = {}) {
  const discovery = discoverCatalogSignals(root);
  const absoluteContractPath = path.isAbsolute(contractPath) ? contractPath : path.join(root, contractPath);
  let contract = null;
  try {
    contract = readJson(absoluteContractPath);
  } catch (error) {
    discovery.errors.push(`${path.relative(root, absoluteContractPath)} is not valid JSON: ${error.message}`);
  }
  const errors = validateSurfaceContract(contract, discovery);
  const graph = errors.length === 0
    ? buildCatalogComponentGraph(root, contract, discovery)
    : { errors: [], signals: [], components: [], imports: [] };
  errors.push(...graph.errors);
  return { contract, discovery, graph, errors };
}

export const CATALOG_CONTROL_CENSUS_PROJECTION_SCHEMA_VERSION = 2;
export const CATALOG_CONTROL_CENSUS_RECEIPT_SCHEMA_VERSION = 2;

const CONTROL_PROJECTION_KEYS = [
  "schemaVersion", "type", "censusSchemaVersion", "contractVersion",
  "fullCensusCanonicalHash", "fullCensusBytesHash", "inventoryMetricVersion",
  "inventoryHash", "coverageUnitCount", "coverageUnitHash",
  "factUnitCount", "factUnitHash", "deterministicUnitCount", "deterministicUnitHash",
  "derivedUnitCount", "derivedUnitHash", "replicaUnitCount", "replicaUnitHash",
  "roleCounts", "roleBindingHash", "assetUnitCount", "assetUnitHash",
  "identityCollisionCount", "identityCollisionHash", "reachabilityHash",
  "surfaceCount", "appSnapshotCommit", "promotedManifestBytesHash", "releaseId",
  "surfaces", "projectionCanonicalHash",
];
const CONTROL_SURFACE_KEYS = [
  "id", "classification", "risk", "signalCount", "coverageUnitCount",
  "coverageUnitHash", "coverageUnitIds", "factUnitCount", "factUnitHash",
  "factUnitIds", "deterministicUnitCount", "deterministicUnitHash", "deterministicUnitIds",
  "derivedUnitCount", "derivedUnitHash", "derivedUnitIds",
  "replicaUnitCount", "replicaUnitHash", "replicaUnitIds",
  "roleCounts", "roleBindingHash", "assetUnitCount", "assetUnitHash", "assetUnitIds", "inventoryMetric",
];
const CONTROL_INVENTORY_KEYS = [
  "metricVersion", "entityCount", "entityHash", "identityCollisionCount",
  "identityCollisionHash", "coverageUnitCount", "coverageUnitHash", "valueHash",
  "factUnitCount", "factUnitHash", "deterministicUnitCount", "deterministicUnitHash",
  "derivedUnitCount", "derivedUnitHash", "replicaUnitCount", "replicaUnitHash",
  "roleCounts", "roleBindingHash", "assetUnitCount", "assetUnitHash", "signalCount",
];
const CONTROL_RECEIPT_KEYS = [
  "schemaVersion", "type", "projectionCanonicalHash", "projectionBytesHash",
  "fullCensusCanonicalHash", "fullCensusBytesHash", "contractVersion",
  "inventoryHash", "coverageUnitCount", "coverageUnitHash",
  "factUnitCount", "factUnitHash", "deterministicUnitCount", "deterministicUnitHash",
  "derivedUnitCount", "derivedUnitHash", "replicaUnitCount", "replicaUnitHash",
  "roleCounts", "roleBindingHash", "assetUnitCount", "assetUnitHash",
  "identityCollisionCount", "identityCollisionHash", "reachabilityHash",
  "surfaceCount", "appSnapshotCommit", "promotedManifestBytesHash", "releaseId",
  "checkedAt", "status", "receiptCanonicalHash",
];

function jsonBytesBinding(document, rawBytes, field) {
  const bytes = Buffer.isBuffer(rawBytes) || rawBytes instanceof Uint8Array
    ? Buffer.from(rawBytes)
    : typeof rawBytes === "string"
      ? Buffer.from(rawBytes, "utf8")
      : null;
  if (!bytes) throw new TypeError(`${field} bytes are required`);
  let parsed;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new TypeError(`${field} bytes must be valid JSON`);
  }
  if (canonicalJson(parsed) !== canonicalJson(document)) {
    throw new TypeError(`${field} bytes do not represent the supplied document`);
  }
  return {
    canonicalHash: sha256Canonical(document),
    bytesHash: sha256Bytes(bytes),
  };
}

function withoutHash(value, field) {
  const copy = { ...value };
  delete copy[field];
  return copy;
}

function makeControlProjection(summary, fullCensusBytes, releaseBinding) {
  if (!exactKeys(releaseBinding, ["appSnapshotCommit", "promotedManifestBytesHash", "releaseId"])) {
    throw new TypeError("releaseBinding must contain exactly appSnapshotCommit, promotedManifestBytesHash, releaseId");
  }
  if (!/^[a-f0-9]{40}$/.test(releaseBinding.appSnapshotCommit || "")
    || !isHash(releaseBinding.promotedManifestBytesHash)
    || !isNonBlank(releaseBinding.releaseId, 128)) {
    throw new TypeError("releaseBinding is invalid");
  }
  const full = jsonBytesBinding(summary, fullCensusBytes, "full census");
  const surfaces = [...(summary?.surfaces || [])]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((surface) => ({
      id: surface.id,
      classification: surface.classification,
      risk: surface.risk,
      signalCount: surface.inventoryMetric.signalCount,
      coverageUnitCount: surface.coverageUnitCount,
      coverageUnitHash: surface.coverageUnitHash,
      coverageUnitIds: [...surface.coverageUnitIds],
      factUnitCount: surface.factUnitCount,
      factUnitHash: surface.factUnitHash,
      factUnitIds: [...surface.factUnitIds],
      deterministicUnitCount: surface.deterministicUnitCount,
      deterministicUnitHash: surface.deterministicUnitHash,
      deterministicUnitIds: [...surface.deterministicUnitIds],
      derivedUnitCount: surface.derivedUnitCount,
      derivedUnitHash: surface.derivedUnitHash,
      derivedUnitIds: [...surface.derivedUnitIds],
      replicaUnitCount: surface.replicaUnitCount,
      replicaUnitHash: surface.replicaUnitHash,
      replicaUnitIds: [...surface.replicaUnitIds],
      roleCounts: { ...surface.roleCounts },
      roleBindingHash: surface.roleBindingHash,
      assetUnitCount: surface.assetUnitCount,
      assetUnitHash: surface.assetUnitHash,
      assetUnitIds: [...surface.assetUnitIds],
      inventoryMetric: {
        metricVersion: surface.inventoryMetric.metricVersion,
        entityCount: surface.inventoryMetric.entityCount,
        entityHash: surface.inventoryMetric.entityHash,
        identityCollisionCount: surface.inventoryMetric.identityCollisionCount,
        identityCollisionHash: surface.inventoryMetric.identityCollisionHash,
        coverageUnitCount: surface.inventoryMetric.coverageUnitCount,
        coverageUnitHash: surface.inventoryMetric.coverageUnitHash,
        factUnitCount: surface.inventoryMetric.factUnitCount,
        factUnitHash: surface.inventoryMetric.factUnitHash,
        deterministicUnitCount: surface.inventoryMetric.deterministicUnitCount,
        deterministicUnitHash: surface.inventoryMetric.deterministicUnitHash,
        derivedUnitCount: surface.inventoryMetric.derivedUnitCount,
        derivedUnitHash: surface.inventoryMetric.derivedUnitHash,
        replicaUnitCount: surface.inventoryMetric.replicaUnitCount,
        replicaUnitHash: surface.inventoryMetric.replicaUnitHash,
        roleCounts: { ...surface.inventoryMetric.roleCounts },
        roleBindingHash: surface.inventoryMetric.roleBindingHash,
        assetUnitCount: surface.inventoryMetric.assetUnitCount,
        assetUnitHash: surface.inventoryMetric.assetUnitHash,
        valueHash: surface.inventoryMetric.valueHash,
        signalCount: surface.inventoryMetric.signalCount,
      },
    }));
  const projection = {
    schemaVersion: CATALOG_CONTROL_CENSUS_PROJECTION_SCHEMA_VERSION,
    type: "catalog-control-census-projection",
    censusSchemaVersion: summary.censusSchemaVersion,
    contractVersion: summary.contractVersion,
    fullCensusCanonicalHash: full.canonicalHash,
    fullCensusBytesHash: full.bytesHash,
    inventoryMetricVersion: summary.inventoryMetricVersion,
    inventoryHash: summary.inventoryHash,
    coverageUnitCount: summary.coverageUnitCount,
    coverageUnitHash: summary.coverageUnitHash,
    factUnitCount: summary.factUnitCount,
    factUnitHash: summary.factUnitHash,
    deterministicUnitCount: summary.deterministicUnitCount,
    deterministicUnitHash: summary.deterministicUnitHash,
    derivedUnitCount: summary.derivedUnitCount,
    derivedUnitHash: summary.derivedUnitHash,
    replicaUnitCount: summary.replicaUnitCount,
    replicaUnitHash: summary.replicaUnitHash,
    roleCounts: { ...summary.roleCounts },
    roleBindingHash: summary.roleBindingHash,
    assetUnitCount: summary.assetUnitCount,
    assetUnitHash: summary.assetUnitHash,
    identityCollisionCount: summary.identityCollisionCount,
    identityCollisionHash: summary.identityCollisionHash,
    reachabilityHash: summary.reachabilityHash,
    surfaceCount: summary.surfaceCount,
    appSnapshotCommit: releaseBinding.appSnapshotCommit,
    promotedManifestBytesHash: releaseBinding.promotedManifestBytesHash,
    releaseId: releaseBinding.releaseId,
    surfaces,
    projectionCanonicalHash: "",
  };
  projection.projectionCanonicalHash = sha256Canonical(withoutHash(projection, "projectionCanonicalHash"));
  return projection;
}

export function buildCatalogControlCensusProjection({
  summary,
  fullCensusBytes,
  releaseBinding,
}) {
  const projection = makeControlProjection(summary, fullCensusBytes, releaseBinding);
  const errors = validateCatalogControlCensusProjection({ summary, fullCensusBytes, projection });
  if (errors.length > 0) throw new TypeError("Catalog control census projection invalid: " + errors.join("; "));
  return projection;
}

export function validateCatalogControlCensusProjection({
  summary,
  fullCensusBytes,
  projection,
}) {
  const errors = [];
  if (!exactKeys(projection, CONTROL_PROJECTION_KEYS)) {
    return ["projection:EXACT_KEYS_REQUIRED"];
  }
  for (const [index, surface] of (projection.surfaces || []).entries()) {
    if (!exactKeys(surface, CONTROL_SURFACE_KEYS)) errors.push(`projection.surfaces[${index}]:EXACT_KEYS_REQUIRED`);
    if (!exactKeys(surface?.inventoryMetric, CONTROL_INVENTORY_KEYS)) {
      errors.push(`projection.surfaces[${index}].inventoryMetric:EXACT_KEYS_REQUIRED`);
    }
  }
  let expected;
  try {
    expected = makeControlProjection(summary, fullCensusBytes, {
      appSnapshotCommit: projection.appSnapshotCommit,
      promotedManifestBytesHash: projection.promotedManifestBytesHash,
      releaseId: projection.releaseId,
    });
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }
  if (expected && canonicalJson(expected) !== canonicalJson(projection)) {
    errors.push("projection:FULL_CENSUS_DERIVATION_MISMATCH");
  }
  return [...new Set(errors)].sort();
}

export function serializeCatalogControlCensusProjection(projection) {
  if (!exactKeys(projection, CONTROL_PROJECTION_KEYS)) {
    throw new TypeError("catalog control census projection required");
  }
  return canonicalJson(projection) + "\n";
}

export function buildCatalogControlCensusReceipt({
  projection,
  projectionBytes,
  checkedAt,
  trustedNow,
}) {
  if (!exactKeys(projection, CONTROL_PROJECTION_KEYS)) {
    throw new TypeError("catalog control census projection required");
  }
  const binding = jsonBytesBinding(projection, projectionBytes, "control census projection");
  if (projection.projectionCanonicalHash !== sha256Canonical(withoutHash(projection, "projectionCanonicalHash"))) {
    throw new TypeError("control census projection canonical hash mismatch");
  }
  if (!isCanonicalIso(checkedAt) || !isCanonicalIso(trustedNow)
    || Date.parse(checkedAt) > Date.parse(trustedNow) + 5 * 60_000) {
    throw new TypeError("checkedAt and trustedNow must be canonical non-future timestamps");
  }
  const receipt = {
    schemaVersion: CATALOG_CONTROL_CENSUS_RECEIPT_SCHEMA_VERSION,
    type: "catalog-control-census-receipt",
    projectionCanonicalHash: binding.canonicalHash,
    projectionBytesHash: binding.bytesHash,
    fullCensusCanonicalHash: projection.fullCensusCanonicalHash,
    fullCensusBytesHash: projection.fullCensusBytesHash,
    contractVersion: projection.contractVersion,
    inventoryHash: projection.inventoryHash,
    coverageUnitCount: projection.coverageUnitCount,
    coverageUnitHash: projection.coverageUnitHash,
    factUnitCount: projection.factUnitCount,
    factUnitHash: projection.factUnitHash,
    deterministicUnitCount: projection.deterministicUnitCount,
    deterministicUnitHash: projection.deterministicUnitHash,
    derivedUnitCount: projection.derivedUnitCount,
    derivedUnitHash: projection.derivedUnitHash,
    replicaUnitCount: projection.replicaUnitCount,
    replicaUnitHash: projection.replicaUnitHash,
    roleCounts: { ...projection.roleCounts },
    roleBindingHash: projection.roleBindingHash,
    assetUnitCount: projection.assetUnitCount,
    assetUnitHash: projection.assetUnitHash,
    identityCollisionCount: projection.identityCollisionCount,
    identityCollisionHash: projection.identityCollisionHash,
    reachabilityHash: projection.reachabilityHash,
    surfaceCount: projection.surfaceCount,
    appSnapshotCommit: projection.appSnapshotCommit,
    promotedManifestBytesHash: projection.promotedManifestBytesHash,
    releaseId: projection.releaseId,
    checkedAt,
    status: projection.identityCollisionCount === 0 ? "CURRENT" : "BLOCKED",
    receiptCanonicalHash: "",
  };
  receipt.receiptCanonicalHash = sha256Canonical(withoutHash(receipt, "receiptCanonicalHash"));
  if (!exactKeys(receipt, CONTROL_RECEIPT_KEYS)) {
    throw new TypeError("catalog control census receipt schema mismatch");
  }
  return receipt;
}

export function serializeCatalogControlCensusReceipt(receipt) {
  if (!exactKeys(receipt, CONTROL_RECEIPT_KEYS)
    || receipt.receiptCanonicalHash !== sha256Canonical(withoutHash(receipt, "receiptCanonicalHash"))) {
    throw new TypeError("catalog control census receipt required");
  }
  return canonicalJson(receipt) + "\n";
}

export function summarizeCatalogSurfaceCensus(contract, discovery, graph) {
  const classifications = {};
  for (const classification of [...CLASSIFICATIONS].sort()) {
    const count = contract.surfaces.filter((surface) => surface.classification === classification).length;
    if (count > 0) classifications[classification] = count;
  }
  if (!graph.inventory || graph.inventory.errors.length > 0) {
    throw new Error("Cannot summarize catalog surfaces without valid inventory metrics");
  }
  const inventoryBySurface = new Map(
    graph.inventory.surfaces.map((metric) => [metric.id, metric]),
  );
  const surfaces = [...contract.surfaces]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((surface) => {
      const metric = inventoryBySurface.get(surface.id);
      if (!metric) throw new Error(`Missing inventory metric for ${surface.id}`);
      return {
        id: surface.id,
        classification: surface.classification,
        risk: surface.risk,
        owner: surface.owner,
        execution: { ...surface.execution },
        lifecycleFields: [...surface.lifecycleFields].sort(),
        lifecycleSchema: [...surface.lifecycleSchema].sort((left, right) => left.path.localeCompare(right.path)),
        ...(surface.factSchema ? { factSchema: surface.factSchema } : {}),
        signals: metric.signals.map((record) => record.signal).sort(),
        inventoryCount: metric.inventoryCount,
        coverageUnitCount: metric.coverageUnitCount,
        coverageUnitHash: metric.coverageUnitHash,
        coverageUnitIds: metric.coverageUnitIds,
        factUnitCount: metric.factUnitCount,
        factUnitHash: metric.factUnitHash,
        factUnitIds: metric.factUnitIds,
        deterministicUnitCount: metric.deterministicUnitCount,
        deterministicUnitHash: metric.deterministicUnitHash,
        deterministicUnitIds: metric.deterministicUnitIds,
        derivedUnitCount: metric.derivedUnitCount,
        derivedUnitHash: metric.derivedUnitHash,
        derivedUnitIds: metric.derivedUnitIds,
        replicaUnitCount: metric.replicaUnitCount,
        replicaUnitHash: metric.replicaUnitHash,
        replicaUnitIds: metric.replicaUnitIds,
        roleCounts: metric.roleCounts,
        roleBindingHash: metric.roleBindingHash,
        assetUnitCount: metric.assetUnitCount,
        assetUnitHash: metric.assetUnitHash,
        assetUnitIds: metric.assetUnitIds,
        inventoryMetric: {
          metricVersion: graph.inventory.metricVersion,
          entityCount: metric.entityCount,
          entityHash: metric.entityHash,
          identityCollisionCount: metric.identityCollisionCount,
          identityCollisionHash: metric.identityCollisionHash,
          coverageUnitCount: metric.coverageUnitCount,
          coverageUnitHash: metric.coverageUnitHash,
          coverageUnitIds: metric.coverageUnitIds,
          coverageUnits: metric.coverageUnits,
          factUnitCount: metric.factUnitCount,
          factUnitHash: metric.factUnitHash,
          factUnitIds: metric.factUnitIds,
          deterministicUnitCount: metric.deterministicUnitCount,
          deterministicUnitHash: metric.deterministicUnitHash,
          deterministicUnitIds: metric.deterministicUnitIds,
          derivedUnitCount: metric.derivedUnitCount,
          derivedUnitHash: metric.derivedUnitHash,
          derivedUnitIds: metric.derivedUnitIds,
          replicaUnitCount: metric.replicaUnitCount,
          replicaUnitHash: metric.replicaUnitHash,
          replicaUnitIds: metric.replicaUnitIds,
          roleCounts: metric.roleCounts,
          roleBindingHash: metric.roleBindingHash,
          assetUnitCount: metric.assetUnitCount,
          assetUnitHash: metric.assetUnitHash,
          assetUnitIds: metric.assetUnitIds,
          valueHash: metric.valueHash,
          signalCount: metric.signalCount,
          componentCount: metric.componentCount,
          componentPaths: metric.componentPaths,
          signals: metric.signals,
        },
      };
    });
  return {
    censusSchemaVersion: 11,
    inventoryMetricVersion: graph.inventory.metricVersion,
    inventoryFormula: graph.inventory.formula,
    inventoryHash: graph.inventory.inventoryHash,
    coverageUnitCount: graph.inventory.coverageUnitCount,
    coverageUnitHash: graph.inventory.coverageUnitHash,
    factUnitCount: graph.inventory.factUnitCount,
    factUnitHash: graph.inventory.factUnitHash,
    deterministicUnitCount: graph.inventory.deterministicUnitCount,
    deterministicUnitHash: graph.inventory.deterministicUnitHash,
    derivedUnitCount: graph.inventory.derivedUnitCount,
    derivedUnitHash: graph.inventory.derivedUnitHash,
    replicaUnitCount: graph.inventory.replicaUnitCount,
    replicaUnitHash: graph.inventory.replicaUnitHash,
    roleCounts: graph.inventory.roleCounts,
    roleBindingHash: graph.inventory.roleBindingHash,
    assetUnitCount: graph.inventory.assetUnitCount,
    assetUnitHash: graph.inventory.assetUnitHash,
    identityCollisionCount: graph.inventory.identityCollisionCount,
    identityCollisionHash: graph.inventory.identityCollisionHash,
    reachabilityHash: graph.inventory.reachabilityHash,
    contractVersion: contract.contractVersion,
    surfaceCount: contract.surfaces.length,
    discoveredSignalCount: discovery.signals.size,
    semanticTableCount: discovery.semanticTables.length,
    semanticClaimCount: discovery.semanticTables.filter((table) => table.kind === "claim").length,
    ownedSemanticTableCount: discovery.semanticTables.filter((table) => table.disposition === "owned").length,
    exemptSemanticTableCount: discovery.semanticTables.filter((table) => table.disposition === "exempt").length,
    exemptionDebtCount: (discovery.exemptionDebts || []).length,
    currentnessBlockingExemptionCount: (discovery.exemptionDebts || [])
      .filter((debt) => debt.currentnessImpact?.blocksCurrentness).length,
    exemptionDebts: discovery.exemptionDebts || [],
    componentCount: graph.components.length,
    importEdgeCount: graph.imports.length,
    classifications,
    surfaces,
    inventoryComponents: graph.inventory.components,
    semanticTables: discovery.semanticTables,
    signals: graph.signals,
    components: graph.components,
    imports: graph.imports,
  };
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  const args = new Set(process.argv.slice(2));
  const result = buildCatalogSurfaceCensus();
  if (args.has("--print-signals")) {
    for (const [signal, origins] of result.discovery.signals) console.log(`${signal}\t${[...origins].sort().join(",")}`);
  }
  if (result.errors.length > 0) {
    console.error("Catalog surface census failed closed:");
    for (const error of result.errors) console.error(`- ${error}`);
    process.exitCode = 1;
  } else if (!args.has("--print-signals")) {
    const summary = summarizeCatalogSurfaceCensus(result.contract, result.discovery, result.graph);
    if (args.has("--control-json")) {
      const releaseIdArg = process.argv.find((arg) => arg.startsWith("--release-id="));
      const appCommitArg = process.argv.find((arg) => arg.startsWith("--app-snapshot-commit="));
      const manifestHashArg = process.argv.find((arg) => arg.startsWith("--promoted-manifest-bytes-hash="));
      const fullCensusBytes = Buffer.from(JSON.stringify(summary, null, 2) + "\n", "utf8");
      const projection = buildCatalogControlCensusProjection({
        summary,
        fullCensusBytes,
        releaseBinding: {
          appSnapshotCommit: appCommitArg?.slice("--app-snapshot-commit=".length),
          promotedManifestBytesHash: manifestHashArg?.slice("--promoted-manifest-bytes-hash=".length),
          releaseId: releaseIdArg?.slice("--release-id=".length),
        },
      });
      console.log(JSON.stringify(projection, null, 2));
    } else if (args.has("--json")) console.log(JSON.stringify(summary, null, 2));
    else {
      const groups = Object.entries(summary.classifications)
        .map(([classification, count]) => `${classification}=${count}`)
        .join(", ");
      console.log(
        `Catalog surface census passed: ${summary.discoveredSignalCount} signals, `
        + `${summary.componentCount} components, ${summary.importEdgeCount} imports -> `
        + `${summary.surfaceCount} owned surfaces (${groups}).`,
      );
    }
  }
}
