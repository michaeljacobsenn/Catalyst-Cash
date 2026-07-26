import fs from "node:fs";
import path from "node:path";

import {
  COMPETITOR_CLAIMS_SURFACE_ID,
  PRODUCT_CLAIMS_SURFACE_ID,
  exactKeys,
  isNonBlankString,
  isValidIsoDate,
  locateCandidate,
  sha256,
  validateSortedUniqueStrings,
} from "./catalog-published-factual-claims-support.mjs";
import {
  APP_STORE_CLAIM_KEYS,
  BLOCKER_KEYS,
  BLOCKER_REASON_CODES,
  COMPETITOR_CLAIM_KEYS,
  EXEMPTION_KEYS,
  EXEMPTION_REASON_CODES,
  HIGH_RISK_CLASSES,
  PRODUCT_CLAIM_KEYS,
  WATCHER_BINDING_KEYS,
} from "./catalog-published-factual-claims-schema.mjs";
import {
  candidateCoverageKey,
  compareJson,
  isSafeRepoPath,
  isValidPublicHttpsUrl,
  validateCandidateFact,
  validateCanonicalParity,
  validateLifecycle,
  validateRenderedLocator,
  validateSourceRefs,
} from "./catalog-published-factual-claims-evidence.mjs";
import { validateDeliveryBinding } from "./catalog-published-factual-claims-proofs.mjs";

function sortedRows(value, field, idKey, errors) {
  if (!Array.isArray(value)) {
    errors.push(field + " must be an array");
    return [];
  }
  let previous = "";
  const seen = new Set();
  value.forEach((row, index) => {
    const id = row?.[idKey];
    if (!isNonBlankString(id) || id <= previous) {
      errors.push(field + " must have non-blank " + idKey + " values sorted lexicographically");
    }
    previous = typeof id === "string" ? id : previous;
    if (seen.has(id)) errors.push(field + " contains duplicate " + String(id));
    seen.add(id);
  });
  return value;
}

function validateClaimSurface(row, field, expectedSurface, deliveryTarget, errors) {
  if (row.surfaceId !== expectedSurface) {
    errors.push(field + ".surfaceId must be " + expectedSurface);
  }
  if (row.deliveryTarget !== deliveryTarget) {
    errors.push(field + ".deliveryTarget must be " + deliveryTarget);
  }
}

function validateRenderedCandidate(row, field, candidatesByPage, coverage, errors) {
  validateRenderedLocator(row.locator, field + ".locator", errors);
  const candidate = locateCandidate(candidatesByPage.get(row.renderedPath) || [], row.locator);
  const fact = validateCandidateFact(row.candidateFact, field + ".candidateFact", errors);
  if (!candidate) {
    errors.push(field + ".locator does not match current rendered text");
    return null;
  }
  if (fact && !candidate.candidateFacts.some((entry) =>
    entry.candidateClass === fact.candidateClass &&
    entry.valueHash === fact.valueHash &&
    entry.occurrence === fact.occurrence &&
    entry.value === fact.value
  )) {
    errors.push(field + ".candidateFact does not match the exact current rendered occurrence");
  }
  if (fact && row.claimValue !== fact.value) {
    errors.push(field + ".claimValue must equal the atomized candidateFact.value");
  }
  if (fact) {
    const key = candidateCoverageKey(row.renderedPath, row.locator, fact);
    if (coverage.has(key)) errors.push(field + " duplicates coverage for " + key);
    coverage.add(key);
  }
  return { candidate, fact };
}

function validateTruthSurface(row, field, surfaceById, errors) {
  if (!surfaceById.has(row.canonicalTruthSurfaceId) ||
    [PRODUCT_CLAIMS_SURFACE_ID, COMPETITOR_CLAIMS_SURFACE_ID].includes(
      row.canonicalTruthSurfaceId,
    )) {
    errors.push(field + ".canonicalTruthSurfaceId must name another owned contract surface");
  }
}

function validateCurrentRepoClaim(row, field, shared) {
  const { root, surfaceById, errors } = shared;
  validateTruthSurface(row, field, surfaceById, errors);
  if (!isSafeRepoPath(row.sourcePath) || !fs.existsSync(path.join(root, row.sourcePath))) {
    errors.push(field + ".sourcePath must name an existing safe canonical repo source");
  }
  if (!isNonBlankString(row.claimType)) errors.push(field + ".claimType must be non-blank");
  if (!isNonBlankString(row.claimValue) || row.renderedValueHash !== sha256(row.claimValue)) {
    errors.push(field + ".renderedValueHash must hash claimValue");
  }
  const refs = validateSourceRefs(row.primarySourceRefs, field + ".primarySourceRefs", root, errors);
  if (!refs.some((source) => source.kind === "repo" && source.ref === row.sourcePath)) {
    errors.push(field + ".primarySourceRefs must include sourcePath");
  }
  validateCanonicalParity(row, field, root, errors, shared.canonicalCache);
  validateLifecycle({
    effectiveFrom: row.effectiveFrom,
    verifiedAt: row.verifiedAt,
    expiresAt: row.expiresAt,
    status: row.status,
    surfaceId: row.surfaceId,
  }, field, shared.asOf, surfaceById, errors);
}

export function validateProductClaims(shared) {
  const rows = sortedRows(
    shared.manifest.productClaims,
    "manifest.productClaims",
    "claimId",
    shared.errors,
  );
  rows.forEach((row, index) => {
    const field = "manifest.productClaims[" + index + "]";
    if (!exactKeys(row, PRODUCT_CLAIM_KEYS, field, shared.errors)) return;
    validateClaimSurface(
      row,
      field,
      PRODUCT_CLAIMS_SURFACE_ID,
      "pages",
      shared.errors,
    );
    validateCurrentRepoClaim(row, field, shared);
    validateRenderedCandidate(row, field, shared.candidatesByPage, shared.coverage, shared.errors);
    validateDeliveryBinding(
      row,
      field,
      shared.pages.get(row.renderedPath),
      shared.pagesProof,
      shared.errors,
    );
  });
  return rows;
}

function validateWatcherBinding(binding, field, asOf, errors) {
  if (!exactKeys(binding, WATCHER_BINDING_KEYS, field, errors)) return "invalid";
  if (!isNonBlankString(binding.factId)) errors.push(field + ".factId must be stable");
  if (binding.status === "missing-registration") {
    for (const key of ["registryId", "sourceId", "observationId", "observedAt", "expiresAt"]) {
      if (binding[key] !== null) errors.push(field + "." + key + " must be null while registration is missing");
    }
    return "missing-registration";
  }
  if (binding.status !== "current") {
    errors.push(field + ".status must be current or missing-registration");
    return "invalid";
  }
  for (const key of ["registryId", "sourceId", "observationId"]) {
    if (!isNonBlankString(binding[key])) errors.push(field + "." + key + " must be non-blank");
  }
  for (const key of ["observedAt", "expiresAt"]) {
    if (!isValidIsoDate(binding[key])) errors.push(field + "." + key + " must be an ISO date");
  }
  if (isValidIsoDate(binding.observedAt) && binding.observedAt > asOf) {
    errors.push(field + ".observedAt must not be in the future");
  }
  if (isValidIsoDate(binding.expiresAt) && binding.expiresAt < asOf) {
    errors.push(field + ".expiresAt is stale");
  }
  return "current";
}

export function validateCompetitorClaims(shared) {
  const rows = sortedRows(
    shared.manifest.competitorClaims,
    "manifest.competitorClaims",
    "claimId",
    shared.errors,
  );
  rows.forEach((row, index) => {
    const field = "manifest.competitorClaims[" + index + "]";
    if (!exactKeys(row, COMPETITOR_CLAIM_KEYS, field, shared.errors)) return;
    validateClaimSurface(
      row,
      field,
      COMPETITOR_CLAIMS_SURFACE_ID,
      "pages",
      shared.errors,
    );
    if (!isNonBlankString(row.claimType)) shared.errors.push(field + ".claimType must be non-blank");
    if (!isNonBlankString(row.claimValue) || row.claimValueHash !== sha256(row.claimValue)) {
      shared.errors.push(field + ".claimValueHash must hash claimValue");
    }
    if (!isValidPublicHttpsUrl(row.officialSourceUrl)) {
      shared.errors.push(field + ".officialSourceUrl must be a public standard-port HTTPS URL");
    }
    if (!isNonBlankString(row.officialSourceLocator)) {
      shared.errors.push(field + ".officialSourceLocator must be non-blank");
    }
    const refs = validateSourceRefs(
      row.primarySourceRefs,
      field + ".primarySourceRefs",
      shared.root,
      shared.errors,
    );
    if (!refs.some((source) => source.kind === "url" && source.ref === row.officialSourceUrl)) {
      shared.errors.push(field + ".primarySourceRefs must include officialSourceUrl");
    }
    validateRenderedCandidate(row, field, shared.candidatesByPage, shared.coverage, shared.errors);
    validateDeliveryBinding(
      row,
      field,
      shared.pages.get(row.renderedPath),
      shared.pagesProof,
      shared.errors,
    );
    const watcherState = validateWatcherBinding(
      row.watcherBinding,
      field + ".watcherBinding",
      shared.asOf,
      shared.errors,
    );
    if (watcherState === "missing-registration") {
      if (row.status !== "evidence-debt") {
        shared.errors.push(field + ".status must be evidence-debt while watcher registration is missing");
      }
      for (const key of ["observedAt", "effectiveFrom", "expiresAt"]) {
        if (row[key] !== null) {
          shared.errors.push(field + "." + key + " must be null while watcher registration is missing");
        }
      }
    } else if (watcherState === "current") {
      if (row.status !== "current") {
        shared.errors.push(field + ".status must be current when watcher evidence is current");
      }
      if (row.observedAt !== row.watcherBinding.observedAt) {
        shared.errors.push(field + ".observedAt must equal watcherBinding.observedAt");
      }
      if (row.expiresAt !== row.watcherBinding.expiresAt) {
        shared.errors.push(field + ".expiresAt must equal watcherBinding.expiresAt");
      }
      validateLifecycle({
        effectiveFrom: row.effectiveFrom,
        verifiedAt: row.observedAt,
        expiresAt: row.expiresAt,
        status: row.status,
        surfaceId: row.surfaceId,
      }, field, shared.asOf, shared.surfaceById, shared.errors);
    }
  });
  return rows;
}

export function validateAppStoreClaims(shared) {
  const rows = sortedRows(
    shared.manifest.appStoreClaims,
    "manifest.appStoreClaims",
    "claimId",
    shared.errors,
  );
  rows.forEach((row, index) => {
    const field = "manifest.appStoreClaims[" + index + "]";
    if (!exactKeys(row, APP_STORE_CLAIM_KEYS, field, shared.errors)) return;
    validateClaimSurface(
      row,
      field,
      PRODUCT_CLAIMS_SURFACE_ID,
      "app-store-connect",
      shared.errors,
    );
    validateCurrentRepoClaim(
      { ...row, renderedValueHash: sha256(row.claimValue) },
      field,
      shared,
    );
    if (row.storefrontProofPath !== shared.appStoreProofPath) {
      shared.errors.push(field + ".storefrontProofPath must name the canonical receipt");
    }
  });
  return rows;
}

export function validateExemptions(shared) {
  const rows = sortedRows(
    shared.manifest.exemptions,
    "manifest.exemptions",
    "exemptionId",
    shared.errors,
  );
  rows.forEach((row, index) => {
    const field = "manifest.exemptions[" + index + "]";
    if (!exactKeys(row, EXEMPTION_KEYS, field, shared.errors)) return;
    if (![PRODUCT_CLAIMS_SURFACE_ID, COMPETITOR_CLAIMS_SURFACE_ID].includes(row.surfaceId)) {
      shared.errors.push(field + ".surfaceId is unsupported");
    }
    if (!EXEMPTION_REASON_CODES.has(row.reasonCode)) {
      shared.errors.push(field + ".reasonCode is unsupported");
    }
    if (!isNonBlankString(row.rationale) || row.rationale.length < 30) {
      shared.errors.push(field + ".rationale must be specific and at least 30 characters");
    }
    if (!isNonBlankString(row.owner)) shared.errors.push(field + ".owner must be non-blank");
    for (const key of ["approvedAt", "expiresAt"]) {
      if (!isValidIsoDate(row[key])) shared.errors.push(field + "." + key + " must be an ISO date");
    }
    if (isValidIsoDate(row.approvedAt) && row.approvedAt > shared.asOf) {
      shared.errors.push(field + ".approvedAt must not be in the future");
    }
    if (isValidIsoDate(row.expiresAt) && row.expiresAt < shared.asOf) {
      shared.errors.push(field + ".expiresAt is stale");
    }
    const match = validateRenderedCandidate(
      { ...row, claimValue: row.candidateFact?.value },
      field,
      shared.candidatesByPage,
      shared.coverage,
      shared.errors,
    );
    if (match?.fact && HIGH_RISK_CLASSES.has(match.fact.candidateClass)) {
      shared.errors.push(field + " cannot exempt a high-risk candidate class");
    }
    if (match?.fact && !["calendar-date", "competitor"].includes(match.fact.candidateClass)) {
      shared.errors.push(field + " exemptions are limited to competitor or calendar metadata/navigation");
    }
    if (row.reasonCode === "NAVIGATION_LABEL" &&
      !["a", "button", "summary", "h1", "h2", "h3", "h4", "h5", "h6", "th"].includes(row.locator?.tag)) {
      shared.errors.push(field + " navigation exemptions must bind a navigation or heading tag");
    }
    validateDeliveryBinding(
      row,
      field,
      shared.pages.get(row.renderedPath),
      shared.pagesProof,
      shared.errors,
    );
  });
  return rows;
}

export function validateBlockers(manifest, expectedBlockers, asOf, errors) {
  const rows = sortedRows(manifest.blockers, "manifest.blockers", "blockerId", errors);
  rows.forEach((row, index) => {
    const field = "manifest.blockers[" + index + "]";
    if (!exactKeys(row, BLOCKER_KEYS, field, errors)) return;
    if (!BLOCKER_REASON_CODES.has(row.reasonCode)) errors.push(field + ".reasonCode is unsupported");
    if (!isNonBlankString(row.owner)) errors.push(field + ".owner must be non-blank");
    if (!isNonBlankString(row.proofPath) || !isSafeRepoPath(row.proofPath)) {
      errors.push(field + ".proofPath must be a safe repo path");
    }
    validateSortedUniqueStrings(row.claimIds, field + ".claimIds", errors);
    if (row.claimIds.length === 0) errors.push(field + ".claimIds must not be empty");
    if (row.status !== "open") errors.push(field + ".status must be open");
    for (const key of ["detectedAt", "expiresAt"]) {
      if (!isValidIsoDate(row[key])) errors.push(field + "." + key + " must be an ISO date");
    }
    if (isValidIsoDate(row.detectedAt) && row.detectedAt > asOf) {
      errors.push(field + ".detectedAt must not be in the future");
    }
    if (isValidIsoDate(row.expiresAt) && row.expiresAt < asOf) {
      errors.push(field + ".expiresAt is stale");
    }
  });
  compareJson("manifest.blockers", rows, expectedBlockers, errors);
  return rows;
}
