import crypto from "node:crypto";

import {
  isPlainObject,
  setDifference,
} from "./catalog-source-audit-support.mjs";

const DEBT_KEYS = Object.freeze([
  "missingSourceRowIds",
  "invalidSourceRowIds",
  "missingVerificationDateRowIds",
  "invalidVerificationDateRowIds",
]);

function stableValue(value) {
  return JSON.stringify(value) ?? "null";
}

function sortedUnique(values) {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

export function canonicalCatalogSourceBaselineJson(value) {
  return JSON.stringify(value, null, 2) + "\n";
}

export function catalogSourceBaselineHash(value) {
  return crypto.createHash("sha256").update(stableValue(value)).digest("hex");
}

export function collectCatalogSourceBaselineChanges(previous, candidate) {
  const changes = [];
  if (previous.contractVersion !== candidate.contractVersion) {
    changes.push({
      kind: "contract-version-change",
      from: previous.contractVersion,
      to: candidate.contractVersion,
    });
  }

  const previousSurfaces = isPlainObject(previous.surfaces) ? previous.surfaces : {};
  const candidateSurfaces = candidate.surfaces;
  const addedSurfaces = setDifference(Object.keys(candidateSurfaces), Object.keys(previousSurfaces));
  const removedSurfaces = setDifference(Object.keys(previousSurfaces), Object.keys(candidateSurfaces));
  if (addedSurfaces.length > 0 || removedSurfaces.length > 0) {
    changes.push({
      kind: "surface-membership-change",
      added: sortedUnique(addedSurfaces),
      removed: sortedUnique(removedSurfaces),
    });
  }
  for (const surfaceId of Object.keys(candidateSurfaces).sort()) {
    if (!previousSurfaces[surfaceId]) continue;
    if (previousSurfaces[surfaceId].maintenanceClass !== candidateSurfaces[surfaceId].maintenanceClass) {
      changes.push({
        kind: "surface-class-change",
        surfaceId,
        from: previousSurfaces[surfaceId].maintenanceClass,
        to: candidateSurfaces[surfaceId].maintenanceClass,
      });
    }
    const previousMap = {
      publishedSections: previousSurfaces[surfaceId].publishedSections,
      compatibilityGatedSections: previousSurfaces[surfaceId].compatibilityGatedSections,
    };
    const candidateMap = {
      publishedSections: candidateSurfaces[surfaceId].publishedSections,
      compatibilityGatedSections: candidateSurfaces[surfaceId].compatibilityGatedSections,
    };
    if (stableValue(previousMap) !== stableValue(candidateMap)) {
      changes.push({
        kind: "surface-section-map-change",
        surfaceId,
        from: previousMap,
        to: candidateMap,
      });
    }
  }

  const previousSections = isPlainObject(previous.sections) ? previous.sections : {};
  const candidateSections = candidate.sections;
  const addedSections = setDifference(Object.keys(candidateSections), Object.keys(previousSections));
  const removedSections = setDifference(Object.keys(previousSections), Object.keys(candidateSections));
  if (addedSections.length > 0 || removedSections.length > 0) {
    changes.push({
      kind: "section-membership-change",
      added: sortedUnique(addedSections),
      removed: sortedUnique(removedSections),
    });
  }

  const bindingKeys = [
    "surfaceId",
    "publication",
    "payloadFile",
    "rowAdapter",
    "rowIdField",
    "evidence",
    "evidenceExemptRowIds",
  ];
  for (const sectionId of Object.keys(candidateSections).sort()) {
    const before = previousSections[sectionId];
    const after = candidateSections[sectionId];
    if (!before) continue;
    const previousBinding = Object.fromEntries(bindingKeys.map((key) => [key, before[key]]));
    const candidateBinding = Object.fromEntries(bindingKeys.map((key) => [key, after[key]]));
    if (stableValue(previousBinding) !== stableValue(candidateBinding)) {
      changes.push({
        kind: "section-binding-change",
        sectionId,
        from: previousBinding,
        to: candidateBinding,
      });
    }

    const addedRows = setDifference(after.rowIds, before.rowIds);
    const removedRows = setDifference(before.rowIds, after.rowIds);
    if (addedRows.length > 0 || removedRows.length > 0) {
      changes.push({
        kind: "row-membership-change",
        sectionId,
        added: sortedUnique(addedRows),
        removed: sortedUnique(removedRows),
      });
    }
    for (const debtKey of DEBT_KEYS) {
      const addedDebt = setDifference(after.debt[debtKey], before.debt[debtKey]);
      const removedDebt = setDifference(before.debt[debtKey], after.debt[debtKey]);
      if (addedDebt.length > 0) {
        changes.push({
          kind: "debt-growth",
          sectionId,
          debtKey,
          rowIds: sortedUnique(addedDebt),
        });
      }
      if (removedDebt.length > 0) {
        changes.push({
          kind: "debt-removal",
          sectionId,
          debtKey,
          rowIds: sortedUnique(removedDebt),
        });
      }
    }
  }

  if (stableValue(previous.migrationDebt) !== stableValue(candidate.migrationDebt)) {
    changes.push({
      kind: "migration-mode-change",
      from: previous.migrationDebt,
      to: candidate.migrationDebt,
    });
  }
  if (previous.policy !== candidate.policy) {
    changes.push({ kind: "policy-change", from: previous.policy, to: candidate.policy });
  }
  return changes.sort((left, right) => stableValue(left).localeCompare(stableValue(right)));
}

export function finalizeCatalogSourceBaselinePlan(previousBaseline, candidate) {
  const changes = collectCatalogSourceBaselineChanges(previousBaseline, candidate);
  const previousBaselineHash = catalogSourceBaselineHash(previousBaseline);
  const candidateBaselineHash = catalogSourceBaselineHash(candidate);
  if (previousBaselineHash !== candidateBaselineHash && changes.length === 0) {
    changes.push({ kind: "baseline-other-change" });
  }
  const requiredApprovals = sortedUnique(changes.map((change) => change.kind));
  const planDigest = catalogSourceBaselineHash({
    schemaVersion: 1,
    previousBaselineHash,
    candidateBaselineHash,
    requiredApprovals,
    changes,
  });
  return {
    changes,
    requiredApprovals,
    planDigest,
    previousBaselineHash,
    candidateBaselineHash,
  };
}

export function validateCatalogSourceBaselineApproval(plan, approval = {}) {
  const errors = [];
  if (!plan?.ok) errors.push("baseline write plan is invalid");
  if (plan?.changes?.length === 0) return { ok: errors.length === 0, errors };
  if (approval.planDigest !== plan.planDigest) {
    errors.push("approval plan digest does not match the current write plan");
  }
  const approved = Array.isArray(approval.approvedChangeKinds)
    ? approval.approvedChangeKinds
    : [];
  const normalized = sortedUnique(approved);
  if (normalized.length !== approved.length) {
    errors.push("approved change kinds must be unique");
  }
  if (stableValue(normalized) !== stableValue(plan.requiredApprovals)) {
    errors.push(
      "approved change kinds must exactly match " + plan.requiredApprovals.join(","),
    );
  }
  return { ok: errors.length === 0, errors };
}
