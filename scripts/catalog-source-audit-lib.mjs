import fs from "node:fs";
import path from "node:path";

import {
  MAINTENANCE_CLASSES,
  SECTION_PUBLICATIONS,
  SOURCE_COVERAGE_SCHEMA_VERSION,
  SECTION_RULE_KEYS,
  SURFACE_RULE_KEYS,
  TOP_LEVEL_KEYS,
  actualDebtForRows,
  compareDebt,
  compareExactIdSets,
  contractPayloadOwners,
  discoverMirroredPayloads,
  emptyDebt,
  enumerateRows,
  exactKeys,
  isNonBlankString,
  isValidVerificationDate,
  isPlainObject,
  maintenanceClassForSurface,
  publishedSectionsFromPayloads,
  setDifference,
  validateDebt,
  validateEvidenceDescriptor,
  validateSortedUniqueStrings,
} from "./catalog-source-audit-support.mjs";

export {
  MAINTENANCE_CLASSES,
  SECTION_PUBLICATIONS,
  SOURCE_COVERAGE_SCHEMA_VERSION,
  discoverMirroredPayloads,
  maintenanceClassForSurface,
};

function validateSurfaceRules(contract, baseline, sectionRules, errors) {
  const contractSurfaces = Array.isArray(contract?.surfaces) ? contract.surfaces : [];
  const surfaceById = new Map();
  for (const surface of contractSurfaces) {
    if (isNonBlankString(surface?.id)) {
      if (surfaceById.has(surface.id)) errors.push("contract contains duplicate surface " + surface.id);
      surfaceById.set(surface.id, surface);
    }
  }
  const baselineSurfaces = isPlainObject(baseline?.surfaces) ? baseline.surfaces : {};
  if (!isPlainObject(baseline?.surfaces)) errors.push("baseline.surfaces must be an object");
  compareExactIdSets(
    "Surface classification coverage",
    Object.keys(baselineSurfaces),
    [...surfaceById.keys()],
    errors,
  );

  const publishedBySurface = new Map();
  const gatedBySurface = new Map();
  for (const [sectionId, rule] of Object.entries(sectionRules)) {
    if (!isPlainObject(rule) || !isNonBlankString(rule.surfaceId)) continue;
    const destination = rule.publication === "published" ? publishedBySurface : gatedBySurface;
    if (!destination.has(rule.surfaceId)) destination.set(rule.surfaceId, []);
    destination.get(rule.surfaceId).push(sectionId);
  }

  for (const [surfaceId, surface] of surfaceById) {
    const field = "baseline.surfaces." + surfaceId;
    const rule = baselineSurfaces[surfaceId];
    if (!exactKeys(rule, SURFACE_RULE_KEYS, field, errors)) continue;
    const expectedClass = maintenanceClassForSurface(surface);
    if (!MAINTENANCE_CLASSES.includes(rule.maintenanceClass)) {
      errors.push(field + ".maintenanceClass is unsupported: " + String(rule.maintenanceClass));
    } else if (rule.maintenanceClass !== expectedClass) {
      errors.push(
        field + ".maintenanceClass must be " + expectedClass +
        " for contract classification/source policy",
      );
    }
    const published = validateSortedUniqueStrings(
      rule.publishedSections,
      field + ".publishedSections",
      errors,
    );
    const gated = validateSortedUniqueStrings(
      rule.compatibilityGatedSections,
      field + ".compatibilityGatedSections",
      errors,
    );
    compareExactIdSets(
      field + ".publishedSections",
      published,
      publishedBySurface.get(surfaceId) || [],
      errors,
    );
    compareExactIdSets(
      field + ".compatibilityGatedSections",
      gated,
      gatedBySurface.get(surfaceId) || [],
      errors,
    );
  }
  return surfaceById;
}

function validateBaselineHeader(contract, baseline, errors) {
  if (!exactKeys(baseline, TOP_LEVEL_KEYS, "baseline", errors)) return;
  if (baseline.schemaVersion !== SOURCE_COVERAGE_SCHEMA_VERSION) {
    errors.push(
      "baseline.schemaVersion must be " + SOURCE_COVERAGE_SCHEMA_VERSION,
    );
  }
  if (!isNonBlankString(baseline.contractVersion)) {
    errors.push("baseline.contractVersion must be a non-blank string");
  } else if (baseline.contractVersion !== contract?.contractVersion) {
    errors.push(
      "baseline.contractVersion " + baseline.contractVersion +
      " does not match contract " + String(contract?.contractVersion),
    );
  }
  if (!isValidVerificationDate(baseline.establishedAt)) {
    errors.push("baseline.establishedAt must be a valid ISO date");
  }
  if (!isNonBlankString(baseline.policy)) errors.push("baseline.policy must be a non-blank string");
}

function validateMigrationDebtDeclaration(migrationDebt, active, errors) {
  const field = "baseline.migrationDebt";
  if (!exactKeys(migrationDebt, ["mode", "forceRuntimeCurrentnessFalse"], field, errors)) return;
  const expectedMode = active ? "enumerated" : "none";
  if (migrationDebt.mode !== expectedMode) {
    errors.push(field + ".mode must be " + expectedMode);
  }
  if (migrationDebt.forceRuntimeCurrentnessFalse !== active) {
    errors.push(field + ".forceRuntimeCurrentnessFalse must be " + String(active));
  }
}

export function auditCatalogSourceCoverage({
  contract,
  baseline,
  payloads,
  mirrorErrors = [],
}) {
  const errors = [...mirrorErrors];
  const metrics = [];
  validateBaselineHeader(contract, baseline, errors);

  const payloadOwners = contractPayloadOwners(contract, errors);
  const publishedSections = publishedSectionsFromPayloads(payloads || {}, errors);
  const sectionRules = isPlainObject(baseline?.sections) ? baseline.sections : {};
  if (!isPlainObject(baseline?.sections)) errors.push("baseline.sections must be an object");

  compareExactIdSets(
    "Contract payload section coverage",
    Object.keys(sectionRules),
    [...payloadOwners.keys()],
    errors,
  );

  const surfaceById = validateSurfaceRules(contract, baseline, sectionRules, errors);
  const expectedPublishedSectionIds = [];
  let sourceDebtCount = 0;
  let verificationDateDebtCount = 0;

  for (const sectionId of Object.keys(sectionRules).sort((left, right) => left.localeCompare(right))) {
    const field = "baseline.sections." + sectionId;
    const rule = sectionRules[sectionId];
    if (!exactKeys(rule, SECTION_RULE_KEYS, field, errors)) continue;
    if (!isNonBlankString(rule.surfaceId) || !surfaceById.has(rule.surfaceId)) {
      errors.push(field + ".surfaceId must name a contract surface");
    }
    const contractOwner = payloadOwners.get(sectionId);
    if (contractOwner && rule.surfaceId !== contractOwner) {
      errors.push(
        field + ".surfaceId " + String(rule.surfaceId) +
        " does not match contract owner " + contractOwner,
      );
    }
    if (!SECTION_PUBLICATIONS.includes(rule.publication)) {
      errors.push(field + ".publication is unsupported: " + String(rule.publication));
      continue;
    }
    if (!isNonBlankString(rule.payloadFile)) {
      errors.push(field + ".payloadFile must be a non-blank string");
    }

    const baselineDebt = validateDebt(rule.debt, field + ".debt", errors);
    const evidenceExemptRowIds = validateSortedUniqueStrings(
      rule.evidenceExemptRowIds,
      field + ".evidenceExemptRowIds",
      errors,
    );
    const baselineRowIds = validateSortedUniqueStrings(rule.rowIds, field + ".rowIds", errors);

    if (rule.publication === "compatibility-gated") {
      if (publishedSections.has(sectionId)) {
        errors.push(sectionId + " is compatibility-gated and must remain unpublished");
      }
      if (rule.rowAdapter !== null || rule.rowIdField !== null || rule.evidence !== null) {
        errors.push(field + " compatibility-gated rule must not declare row or evidence adapters");
      }
      compareExactIdSets(field + ".evidenceExemptRowIds", evidenceExemptRowIds, [], errors);
      compareExactIdSets(field + ".rowIds", baselineRowIds, [], errors);
      compareDebt(sectionId, emptyDebt(), baselineDebt, errors);
      continue;
    }

    expectedPublishedSectionIds.push(sectionId);
    const published = publishedSections.get(sectionId);
    if (!published) {
      errors.push(sectionId + " is classified as published but is absent");
      continue;
    }
    if (published.payloadFile !== rule.payloadFile) {
      errors.push(
        sectionId + " moved from " + rule.payloadFile + " to " + published.payloadFile,
      );
    }
    if (
      !["object-entries", "array-field", "idle-cash-rate-policy", "rewards-evidence-rows"].includes(rule.rowAdapter)
    ) {
      errors.push(field + ".rowAdapter is unsupported: " + String(rule.rowAdapter));
    }
    if (rule.rowAdapter === "array-field") {
      if (!isNonBlankString(rule.rowIdField)) {
        errors.push(field + ".rowIdField must be a non-blank string for array-field");
      }
    } else if (rule.rowIdField !== null) {
      errors.push(field + ".rowIdField must be null for " + String(rule.rowAdapter));
    }

    const rows = enumerateRows(sectionId, published.value, rule, errors);
    const actualRowIds = rows.map((record) => record.id);
    compareExactIdSets(field + ".rowIds", actualRowIds, baselineRowIds, errors);
    const unknownEvidenceExemptions = setDifference(evidenceExemptRowIds, actualRowIds);
    if (unknownEvidenceExemptions.length > 0) {
      errors.push(
        field + ".evidenceExemptRowIds contains unknown rows " +
        unknownEvidenceExemptions.join(","),
      );
    }

    const maintenanceClass = baseline?.surfaces?.[rule.surfaceId]?.maintenanceClass;
    let actualDebt = emptyDebt();
    if (maintenanceClass === "external-source") {
      if (!exactKeys(rule.evidence, ["source", "verificationDate"], field + ".evidence", errors)) {
        actualDebt = emptyDebt();
      } else {
        validateEvidenceDescriptor(rule.evidence.source, field + ".evidence.source", errors);
        validateEvidenceDescriptor(
          rule.evidence.verificationDate,
          field + ".evidence.verificationDate",
          errors,
        );
        actualDebt = actualDebtForRows(
          rows,
          rule.evidence,
          publishedSections,
          evidenceExemptRowIds,
        );
      }
      sourceDebtCount +=
        actualDebt.missingSourceRowIds.length + actualDebt.invalidSourceRowIds.length;
      verificationDateDebtCount +=
        actualDebt.missingVerificationDateRowIds.length +
        actualDebt.invalidVerificationDateRowIds.length;
    } else {
      if (rule.evidence !== null) {
        errors.push(field + ".evidence must be null for " + String(maintenanceClass));
      }
      if (evidenceExemptRowIds.length > 0) {
        errors.push(field + ".evidenceExemptRowIds must be empty for " + String(maintenanceClass));
      }
    }
    compareDebt(sectionId, actualDebt, baselineDebt, errors);

    metrics.push({
      sectionId,
      surfaceId: rule.surfaceId,
      maintenanceClass,
      rowCount: rows.length,
      sourceDebtCount:
        actualDebt.missingSourceRowIds.length + actualDebt.invalidSourceRowIds.length,
      verificationDateDebtCount:
        actualDebt.missingVerificationDateRowIds.length +
        actualDebt.invalidVerificationDateRowIds.length,
    });
  }

  compareExactIdSets(
    "Published catalog section rule coverage",
    [...publishedSections.keys()],
    expectedPublishedSectionIds,
    errors,
  );

  const migrationDebtActive = sourceDebtCount > 0 || verificationDateDebtCount > 0;
  validateMigrationDebtDeclaration(baseline?.migrationDebt, migrationDebtActive, errors);
  const uniqueErrors = [...new Set(errors)].sort();
  return {
    ok: uniqueErrors.length === 0,
    errors: uniqueErrors,
    surfaceCount: Array.isArray(contract?.surfaces) ? contract.surfaces.length : 0,
    publishedSectionCount: expectedPublishedSectionIds.length,
    compatibilityGatedSectionCount:
      Object.values(sectionRules).filter((rule) => rule?.publication === "compatibility-gated").length,
    migrationDebt: {
      active: migrationDebtActive,
      sourceDebtCount,
      verificationDateDebtCount,
    },
    runtimeCurrentnessEligible: uniqueErrors.length === 0 && !migrationDebtActive,
    metrics,
  };
}

function readJson(root, relative, errors) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
  } catch (error) {
    errors.push(relative + " could not be read: " + error.message);
    return {};
  }
}

export function runCatalogSourceAudit({ root, output = console } = {}) {
  const inputErrors = [];
  const contract = readJson(root, "catalog/surface-contract.json", inputErrors);
  const baseline = readJson(
    root,
    "catalog/evidence/source-coverage-baseline.json",
    inputErrors,
  );
  const mirrored = discoverMirroredPayloads(root);
  const result = auditCatalogSourceCoverage({
    contract,
    baseline,
    payloads: mirrored.payloads,
    mirrorErrors: [...inputErrors, ...mirrored.errors],
  });

  for (const metric of result.metrics) {
    output.log(
      metric.sectionId + ": " + metric.rowCount + " rows; class=" +
      metric.maintenanceClass + "; sourceDebt=" + metric.sourceDebtCount +
      "; verificationDateDebt=" + metric.verificationDateDebtCount,
    );
  }
  if (result.migrationDebt.active) {
    output.warn(
      "Runtime currentness FORCED_FALSE by enumerated migration debt: source=" +
      result.migrationDebt.sourceDebtCount + ", verificationDate=" +
      result.migrationDebt.verificationDateDebtCount + ".",
    );
  }
  if (!result.ok) {
    output.error("\nCatalog source audit failed:");
    for (const error of result.errors) output.error("- " + error);
  } else {
    output.log(
      "\nContract-driven source audit passed for " + result.surfaceCount +
      " surfaces, " + result.publishedSectionCount + " published sections, and " +
      result.compatibilityGatedSectionCount + " compatibility gates.",
    );
  }
  return result;
}
