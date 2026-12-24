import { auditCatalogSourceCoverage } from "./catalog-source-audit-lib.mjs";
import {
  SECTION_PUBLICATIONS,
  SECTION_RULE_KEYS,
  SOURCE_COVERAGE_SCHEMA_VERSION,
  actualDebtForRows,
  compareExactIdSets,
  contractPayloadOwners,
  emptyDebt,
  enumerateRows,
  exactKeys,
  isNonBlankString,
  isPlainObject,
  isValidVerificationDate,
  maintenanceClassForSurface,
  publishedSectionsFromPayloads,
  setDifference,
  validateDebt,
  validateEvidenceDescriptor,
  validateSortedUniqueStrings,
} from "./catalog-source-audit-support.mjs";
import {
  catalogSourceBaselineHash,
  finalizeCatalogSourceBaselinePlan,
} from "./catalog-source-baseline-changes.mjs";

const ROW_ADAPTERS = new Set([
  "object-entries",
  "array-field",
  "idle-cash-rate-policy",
  "rewards-evidence-rows",
]);
const BASELINE_POLICY =
  "Every contract surface and payload section has an explicit upkeep class. " +
  "Published row identities and missing or invalid source and verification-date debt are exact " +
  "review-gated snapshots. Enumerated migration debt may pass this audit only while forcing " +
  "runtime currentness false.";

const NEW_SECTION_TEMPLATES = Object.freeze({
  FINANCIAL_POLICY_CATALOG: Object.freeze({
    surfaceId: "FINANCIAL_GUIDANCE_POLICY",
    publication: "compatibility-gated",
    payloadFile: "catalog.json",
    rowAdapter: null,
    rowIdField: null,
    evidence: null,
    evidenceExemptRowIds: Object.freeze([]),
    rowIds: Object.freeze([]),
    debt: Object.freeze({
      missingSourceRowIds: Object.freeze([]),
      invalidSourceRowIds: Object.freeze([]),
      missingVerificationDateRowIds: Object.freeze([]),
      invalidVerificationDateRowIds: Object.freeze([]),
    }),
  }),
  FINANCIAL_SAFETY_SUPPORT_RESOURCES: Object.freeze({
    surfaceId: "FINANCIAL_SAFETY_SUPPORT_RESOURCES",
    publication: "compatibility-gated",
    payloadFile: "catalog.json",
    rowAdapter: null,
    rowIdField: null,
    evidence: null,
    evidenceExemptRowIds: Object.freeze([]),
    rowIds: Object.freeze([]),
    debt: Object.freeze({
      missingSourceRowIds: Object.freeze([]),
      invalidSourceRowIds: Object.freeze([]),
      missingVerificationDateRowIds: Object.freeze([]),
      invalidVerificationDateRowIds: Object.freeze([]),
    }),
  }),
  RECORD_CURRENTNESS: Object.freeze({
    surfaceId: "CATALOG_SOURCE_COVERAGE_BASELINE",
    publication: "compatibility-gated",
    payloadFile: "catalog.json",
    rowAdapter: null,
    rowIdField: null,
    evidence: null,
    evidenceExemptRowIds: Object.freeze([]),
    rowIds: Object.freeze([]),
    debt: Object.freeze({
      missingSourceRowIds: Object.freeze([]),
      invalidSourceRowIds: Object.freeze([]),
      missingVerificationDateRowIds: Object.freeze([]),
      invalidVerificationDateRowIds: Object.freeze([]),
    }),
  }),
  ROW_FRESHNESS: Object.freeze({
    surfaceId: "CATALOG_SOURCE_COVERAGE_BASELINE",
    publication: "compatibility-gated",
    payloadFile: "catalog.json",
    rowAdapter: null,
    rowIdField: null,
    evidence: null,
    evidenceExemptRowIds: Object.freeze([]),
    rowIds: Object.freeze([]),
    debt: Object.freeze({
      missingSourceRowIds: Object.freeze([]),
      invalidSourceRowIds: Object.freeze([]),
      missingVerificationDateRowIds: Object.freeze([]),
      invalidVerificationDateRowIds: Object.freeze([]),
    }),
  }),
  REWARDS_EVIDENCE: Object.freeze({
    surfaceId: "REWARDS_CATALOG",
    publication: "published",
    payloadFile: "catalog.json",
    rowAdapter: "rewards-evidence-rows",
    rowIdField: null,
    evidence: Object.freeze({
      source: Object.freeze({ mode: "row-field", field: "sourceUrl" }),
      verificationDate: Object.freeze({ mode: "row-field", field: "observedAt" }),
    }),
    evidenceExemptRowIds: Object.freeze([]),
    rowIds: Object.freeze([]),
    debt: Object.freeze({
      missingSourceRowIds: Object.freeze([]),
      invalidSourceRowIds: Object.freeze([]),
      missingVerificationDateRowIds: Object.freeze([]),
      invalidVerificationDateRowIds: Object.freeze([]),
    }),
  }),
});

function sortedUnique(values) {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function buildSurfaceIndex(contract, errors) {
  const surfaces = Array.isArray(contract?.surfaces) ? contract.surfaces : [];
  const byId = new Map();
  for (const [index, surface] of surfaces.entries()) {
    if (!isNonBlankString(surface?.id)) {
      errors.push("contract.surfaces[" + index + "].id must be a non-blank string");
      continue;
    }
    if (byId.has(surface.id)) {
      errors.push("contract contains duplicate surface " + surface.id);
      continue;
    }
    byId.set(surface.id, surface);
  }
  return byId;
}

function debtCount(debt) {
  return Object.values(debt).reduce((total, rowIds) => total + rowIds.length, 0);
}

function derivePublishedSection({
  sectionId,
  owner,
  previousRule,
  previousClass,
  maintenanceClass,
  published,
  publishedSections,
  errors,
}) {
  const field = "baseline.sections." + sectionId;
  if (!published) {
    errors.push(sectionId + " is classified as published but is absent");
    return null;
  }
  if (!ROW_ADAPTERS.has(previousRule.rowAdapter)) {
    errors.push(field + ".rowAdapter is unsupported: " + String(previousRule.rowAdapter));
    return null;
  }
  if (previousRule.rowAdapter === "array-field") {
    if (!isNonBlankString(previousRule.rowIdField)) {
      errors.push(field + ".rowIdField must be a non-blank string for array-field");
    }
  } else if (previousRule.rowIdField !== null) {
    errors.push(field + ".rowIdField must be null for " + previousRule.rowAdapter);
  }

  const rows = enumerateRows(sectionId, published.value, previousRule, errors);
  const rowIds = rows.map((record) => record.id);
  let evidence = null;
  let evidenceExemptRowIds = [];
  let debt = emptyDebt();

  if (maintenanceClass === "external-source") {
    if (
      !isPlainObject(previousRule.evidence) ||
      !exactKeys(previousRule.evidence, ["source", "verificationDate"], field + ".evidence", errors)
    ) {
      errors.push(
        field + " requires a manually reviewed evidence descriptor before it can become external-source",
      );
    } else {
      const sourceValid = validateEvidenceDescriptor(
        previousRule.evidence.source,
        field + ".evidence.source",
        errors,
      );
      const dateValid = validateEvidenceDescriptor(
        previousRule.evidence.verificationDate,
        field + ".evidence.verificationDate",
        errors,
      );
      evidence = {
        source: { ...previousRule.evidence.source },
        verificationDate: { ...previousRule.evidence.verificationDate },
      };
      evidenceExemptRowIds = [...previousRule.evidenceExemptRowIds];
      const unknownExemptions = setDifference(evidenceExemptRowIds, rowIds);
      if (unknownExemptions.length > 0) {
        errors.push(
          field + ".evidenceExemptRowIds contains unknown rows " + unknownExemptions.join(","),
        );
      }
      if (sourceValid && dateValid) {
        debt = actualDebtForRows(
          rows,
          evidence,
          publishedSections,
          evidenceExemptRowIds,
        );
      }
    }
  } else {
    const classChangedFromExternal = previousClass === "external-source";
    if (
      !classChangedFromExternal &&
      (previousRule.evidence !== null || previousRule.evidenceExemptRowIds.length > 0)
    ) {
      errors.push(field + " has evidence configuration for non-external class " + maintenanceClass);
    }
  }

  return {
    surfaceId: owner,
    publication: "published",
    payloadFile: published.payloadFile,
    rowAdapter: previousRule.rowAdapter,
    rowIdField: previousRule.rowIdField,
    evidence,
    evidenceExemptRowIds,
    rowIds,
    debt,
  };
}

function deriveCompatibilitySection(sectionId, owner, previousRule, published, errors) {
  const field = "baseline.sections." + sectionId;
  if (published) {
    errors.push(sectionId + " is compatibility-gated and must remain unpublished");
  }
  if (
    previousRule.rowAdapter !== null ||
    previousRule.rowIdField !== null ||
    previousRule.evidence !== null ||
    previousRule.evidenceExemptRowIds.length > 0 ||
    previousRule.rowIds.length > 0 ||
    debtCount(previousRule.debt) > 0
  ) {
    errors.push(field + " compatibility-gated configuration must remain empty");
  }
  return {
    surfaceId: owner,
    publication: "compatibility-gated",
    payloadFile: previousRule.payloadFile,
    rowAdapter: null,
    rowIdField: null,
    evidence: null,
    evidenceExemptRowIds: [],
    rowIds: [],
    debt: emptyDebt(),
  };
}

function invalidPlan(errors, previousBaseline) {
  return {
    ok: false,
    errors: sortedUnique(errors),
    candidate: null,
    changes: [],
    requiredApprovals: [],
    planDigest: null,
    previousBaselineHash: catalogSourceBaselineHash(previousBaseline),
    candidateBaselineHash: null,
  };
}

export function buildCatalogSourceBaselinePlan({
  contract,
  previousBaseline,
  payloads,
  mirrorErrors = [],
}) {
  const errors = [...mirrorErrors];
  if (!isPlainObject(previousBaseline)) errors.push("previousBaseline must be an object");
  if (!isNonBlankString(contract?.contractVersion)) {
    errors.push("contract.contractVersion must be a non-blank string");
  }
  if (!isValidVerificationDate(previousBaseline?.establishedAt)) {
    errors.push("previousBaseline.establishedAt must be a valid ISO date");
  }
  const surfaceById = buildSurfaceIndex(contract, errors);
  const payloadOwners = contractPayloadOwners(contract, errors);
  const publishedSections = publishedSectionsFromPayloads(payloads || {}, errors);
  const previousSections = isPlainObject(previousBaseline?.sections)
    ? previousBaseline.sections
    : {};
  if (!isPlainObject(previousBaseline?.sections)) {
    errors.push("previousBaseline.sections must be an object");
  }
  compareExactIdSets(
    "Baseline writer contract payload coverage",
    [
      ...Object.keys(previousSections),
      ...Object.keys(NEW_SECTION_TEMPLATES).filter((sectionId) => payloadOwners.has(sectionId)),
    ],
    [...payloadOwners.keys()],
    errors,
  );
  for (const sectionId of Object.keys(NEW_SECTION_TEMPLATES)) {
    if (!payloadOwners.has(sectionId) && !Object.hasOwn(previousSections, sectionId)) {
      errors.push("New section template is stale and not contract-owned: " + sectionId);
    }
  }

  const candidateSections = {};
  const publishedBySurface = new Map();
  const gatedBySurface = new Map();
  for (const sectionId of [...payloadOwners.keys()].sort()) {
    const owner = payloadOwners.get(sectionId);
    const rawPreviousRule = previousSections[sectionId] || NEW_SECTION_TEMPLATES[sectionId];
    const field = "baseline.sections." + sectionId;
    if (!exactKeys(rawPreviousRule, SECTION_RULE_KEYS, field, errors)) continue;
    const previousRule = {
      ...rawPreviousRule,
      evidenceExemptRowIds: validateSortedUniqueStrings(
        rawPreviousRule.evidenceExemptRowIds,
        field + ".evidenceExemptRowIds",
        errors,
      ),
      rowIds: validateSortedUniqueStrings(
        rawPreviousRule.rowIds,
        field + ".rowIds",
        errors,
      ),
      debt: validateDebt(rawPreviousRule.debt, field + ".debt", errors),
    };
    if (!surfaceById.has(owner)) {
      errors.push(field + ".surfaceId must name a contract surface");
      continue;
    }
    if (previousRule.surfaceId !== owner) {
      errors.push(field + ".surfaceId does not match contract owner " + owner);
    }
    if (!SECTION_PUBLICATIONS.includes(previousRule.publication)) {
      errors.push(field + ".publication is unsupported: " + String(previousRule.publication));
      continue;
    }
    if (!isNonBlankString(previousRule.payloadFile)) {
      errors.push(field + ".payloadFile must be a non-blank string");
    }

    const destination = previousRule.publication === "published"
      ? publishedBySurface
      : gatedBySurface;
    if (!destination.has(owner)) destination.set(owner, []);
    destination.get(owner).push(sectionId);

    const maintenanceClass = maintenanceClassForSurface(surfaceById.get(owner));
    const previousClass = previousBaseline?.surfaces?.[owner]?.maintenanceClass;
    const published = publishedSections.get(sectionId);
    candidateSections[sectionId] = previousRule.publication === "published"
      ? derivePublishedSection({
          sectionId,
          owner,
          previousRule,
          previousClass,
          maintenanceClass,
          published,
          publishedSections,
          errors,
        })
      : deriveCompatibilitySection(sectionId, owner, previousRule, published, errors);
  }

  const candidateSurfaces = {};
  for (const surfaceId of [...surfaceById.keys()].sort()) {
    candidateSurfaces[surfaceId] = {
      maintenanceClass: maintenanceClassForSurface(surfaceById.get(surfaceId)),
      publishedSections: sortedUnique(publishedBySurface.get(surfaceId) || []),
      compatibilityGatedSections: sortedUnique(gatedBySurface.get(surfaceId) || []),
    };
  }

  const rules = Object.values(candidateSections).filter(Boolean);
  const sourceDebtCount = rules.reduce(
    (total, rule) =>
      total + rule.debt.missingSourceRowIds.length + rule.debt.invalidSourceRowIds.length,
    0,
  );
  const verificationDateDebtCount = rules.reduce(
    (total, rule) =>
      total + rule.debt.missingVerificationDateRowIds.length +
        rule.debt.invalidVerificationDateRowIds.length,
    0,
  );
  const migrationDebtActive = sourceDebtCount > 0 || verificationDateDebtCount > 0;
  const candidate = {
    schemaVersion: SOURCE_COVERAGE_SCHEMA_VERSION,
    contractVersion: contract?.contractVersion,
    establishedAt: previousBaseline?.establishedAt,
    policy: BASELINE_POLICY,
    migrationDebt: {
      mode: migrationDebtActive ? "enumerated" : "none",
      forceRuntimeCurrentnessFalse: migrationDebtActive,
    },
    surfaces: candidateSurfaces,
    sections: candidateSections,
  };

  if (errors.length > 0) return invalidPlan(errors, previousBaseline);
  const audit = auditCatalogSourceCoverage({
    contract,
    baseline: candidate,
    payloads,
  });
  if (audit.errors.length > 0) return invalidPlan(audit.errors, previousBaseline);
  return {
    ok: true,
    errors: [],
    candidate,
    ...finalizeCatalogSourceBaselinePlan(previousBaseline, candidate),
  };
}
