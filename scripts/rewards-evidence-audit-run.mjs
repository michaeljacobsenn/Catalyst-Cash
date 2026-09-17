import crypto from "node:crypto";

import {
  reconcileRewardsEvidenceHistory,
  validateRewardsEvidenceReconciliationInput,
} from "./rewards-evidence-reconciliation.mjs";
import { classifyRewardsEvidenceArtifact } from "./rewards-evidence-reconciliation-classification.mjs";
import { validateReconciledRewardsEvidenceHistory } from "./rewards-evidence-reconciliation-validation.mjs";

function historyValidationOptions(reconciliation, targets) {
  if (!reconciliation) return {};
  return {
    historyParentArtifact: reconciliation.parentArtifact,
    historyParentArtifactHash: reconciliation.parentArtifactHash,
    historyTargets: targets,
  };
}

function parentReconciliationInput({ options, existing, operations }) {
  const explicit = options.reconciliation || {};
  const parentArtifactBytes = explicit.parentArtifactBytes || operations.parentArtifactBytes?.(existing);
  const parentArtifactHash = explicit.parentArtifactHash || (parentArtifactBytes
    ? crypto.createHash("sha256").update(parentArtifactBytes).digest("hex")
    : null);
  if (!existing || !parentArtifactBytes || !parentArtifactHash) return null;
  return {
    parentArtifact: existing,
    parentArtifactBytes,
    parentArtifactHash,
    policy: explicit.policy || null,
  };
}

/**
 * Shared construction for the audit orchestrator. All network, lock, and file
 * operations are supplied by the caller; prepare mode never writes an artifact.
 */
export async function runRewardsEvidenceAuditConstruction({
  options,
  catalog,
  freshnessSlaDays,
  targets,
  existing,
  operations,
}) {
  const { mode } = options;
  if (mode === "status" || mode === "check") {
    const result = operations.validateArtifact(existing, catalog, {
      freshnessSlaDays,
      enforcePromotedGate: mode === "check",
      requiredPromotedCardNames: mode === "check"
        ? Object.keys(catalog.REWARDS_EVIDENCE?.rows || {}).sort()
        : null,
    });
    for (const error of mode === "check" ? result.errors : result.structuralErrors) {
      operations.logError("- " + error);
    }
    operations.log(JSON.stringify(result, null, 2));
    if (mode === "check" && result.errors.length > 0) operations.setExitCode(1);
    return result;
  }

  const reconciliationInput = parentReconciliationInput({ options, existing, operations });
  if (!reconciliationInput) {
    throw new TypeError(`${mode} mode requires a byte-identified parent artifact for reconciliation`);
  }
  validateRewardsEvidenceReconciliationInput({
    ...reconciliationInput, targets, asOf: options.generatedAt,
  });
  if (classifyRewardsEvidenceArtifact(reconciliationInput.parentArtifact).kind === "RECONCILED") {
    const parentHistory = validateReconciledRewardsEvidenceHistory({
      artifact: reconciliationInput.parentArtifact,
      targets,
    });
    if (!parentHistory.valid) {
      throw new TypeError(`${mode} reconciliation parent history is ineligible: ${parentHistory.errors.join("; ")}`);
    }
  }
  const currentTargetByName = new Map(targets.map((target) => [target.cardName, target]));
  const existingByName = new Map();
  for (const observation of existing?.observations || []) {
    if (!currentTargetByName.has(observation?.cardName) || existingByName.has(observation.cardName)) continue;
    existingByName.set(observation.cardName, observation);
  }
  const previous = new Map();
  const replayed = [];
  let fetched = [];
  if (mode === "replay") {
    for (const target of targets) {
      const observation = existingByName.get(target.cardName);
      if (!observation || !operations.observationFactSourceMatchesTarget(observation, target)) continue;
      const replay = operations.replayObservation(target, observation);
      previous.set(target.cardName, replay);
      replayed.push(replay);
    }
    if (replayed.length === 0) {
      throw new Error("No contract-matching rewards evidence captures were available for replay");
    }
  } else if (mode === "prepare") {
    for (const observation of options.reconciliation?.newObservations || []) {
      previous.set(observation.cardName, observation);
    }
  } else {
    for (const observation of existingByName.values()) {
      const target = currentTargetByName.get(observation.cardName);
      if (operations.observationMatchesTarget(observation, target)) previous.set(observation.cardName, observation);
    }
    const selected = operations.selectCandidates(targets, previous, {
      ...options, freshnessSlaDays, now: new Date(options.generatedAt),
    });
    if (selected.length === 0) throw new Error("No fetchable rewards evidence targets matched this bounded run");
    fetched = await operations.mapWithConcurrency(selected, options.concurrency, (target) =>
      operations.fetchObservation(target, options.timeoutMs, {
        previousObservation: previous.get(target.cardName) || null,
      }));
    for (const observation of fetched) previous.set(observation.cardName, observation);
  }

  const newObservations = mode === "prepare"
    ? options.reconciliation.newObservations || []
    : [...fetched, ...replayed];
  const reconciliation = reconcileRewardsEvidenceHistory({
    ...reconciliationInput,
    targets,
    asOf: options.generatedAt,
    newObservations,
  });
  const observations = reconciliation.observations;
  const observationByName = new Map(observations.map((observation) => [observation.cardName, observation]));
  const catalogDebt = operations.buildCatalogDebt(targets, observationByName);
  const artifact = {
    schemaVersion: 2,
    algorithmVersion: operations.algorithmVersion,
    catalogVersion: String(catalog.version || "unknown"),
    generatedAt: options.generatedAt,
    rewardsCatalogHash: operations.stableHash(catalog.REWARDS_CATALOG),
    surfaceContractHash: operations.surfaceContractHash(),
    sourceRegistryHash: operations.stableHash(targets.map((target) => ({
      cardName: target.cardName,
      sourcePolicyHash: target.sourcePolicyHash,
    }))),
    policy: {
      sourceDiscovery: "PUBLIC_WELCOME_BONUSES exact raw-name equality only; no normalization or fuzzy matching",
      allowedHosts: operations.allowedHosts,
      hostAttestationOwners: operations.hostAttestationOwners,
      hostPolicy: "Redirects are limited to the source-specific reviewed issuer host group",
      defaultBatchLimit: operations.defaultLimit,
      concurrency: options.concurrency,
      timeoutMs: options.timeoutMs,
      maxRedirects: operations.maxRedirects,
      maxResponseBytes: operations.maxResponseBytes,
      maxResponseHeaderBytes: operations.maxResponseHeaderBytes,
      dnsPolicy: "Resolve and review every HTTPS hop, then pin the request to reviewed public addresses",
      semanticPolicy: "Every modeled reward rate, category, merchant, program, temporal category, and cap must have nearby official text",
      promotionPolicy: "Candidate evidence remains explicit debt until a separate governed catalog change",
      freshnessSlaDays,
    },
    catalogDebt,
    catalogDebtHash: operations.stableHash(catalogDebt),
    retainedCatalogDebt: reconciliation.retainedCatalogDebt,
    retainedCatalogDebtHash: reconciliation.retainedCatalogDebtHash,
    observations,
    observationsHash: operations.stableHash(observations),
    reconciliationPolicy: reconciliation.reconciliationPolicy,
    predecessorEnvelope: reconciliation.predecessorEnvelope,
    retainedHistory: reconciliation.retainedHistory,
    retainedHistoryHash: reconciliation.retainedHistoryHash,
    policyDebt: reconciliation.policyDebt,
    policyDebtHash: reconciliation.policyDebtHash,
    accounting: reconciliation.accounting,
    dispositions: reconciliation.dispositions,
  };
  const provisional = operations.validateArtifact(artifact, catalog, {
    freshnessSlaDays,
    enforcePromotedGate: false,
    ...historyValidationOptions(reconciliationInput, targets),
  });
  artifact.summary = {
    totalRowCount: provisional.totalRowCount,
    promotedRowCount: provisional.promotedRowCount,
    verifiedPromotedCount: provisional.verifiedPromotedCount,
    promotedDebtCount: provisional.promotedDebtCount,
    exactCandidateDebtCount: provisional.exactCandidateDebtCount,
    semanticallyVerifiedCandidateDebtCount: provisional.semanticallyVerifiedCandidateDebtCount,
    unmatchedDebtCount: provisional.unmatchedDebtCount,
    observedRowCount: provisional.observedRowCount,
    fetchedThisRun: fetched.length,
    replayedThisRun: replayed.length,
  };
  if (provisional.structuralErrors.length > 0) {
    throw new Error("reconciled rewards evidence artifact is invalid: " + provisional.structuralErrors.join("; "));
  }
  if (mode !== "prepare") operations.writeArtifact(artifact);
  operations.log(JSON.stringify({
    attempted: fetched.length,
    replayed: replayed.length,
    fetchStatuses: Object.fromEntries(
      [...new Set(fetched.map((entry) => entry.fetchStatus))]
        .sort()
        .map((status) => [status, fetched.filter((entry) => entry.fetchStatus === status).length])),
    ...artifact.summary,
  }, null, 2));
  return mode === "prepare" ? { ...provisional, artifact } : provisional;
}
