import crypto from "node:crypto";

import {
  accountedDryRuns,
  assertRealAuditOperationsForAccountedRun,
  preflightAccountedRewardsAcquisition,
  runAccountedRewardsAcquisition,
} from "./rewards-evidence-accounted-acquisition.mjs";
import {
  isValidReconciliationPolicy,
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
  const accounted = options.accountedAcquisition ?? null;
  const acceptTestAcquisition = options.acceptTestAcquisition === true || Boolean(accounted?.test);
  if (accounted !== null && mode !== "write") throw new TypeError("accounted acquisition runs only in write mode");
  if (accounted !== null) assertRealAuditOperationsForAccountedRun(operations);
  if (mode === "status" || mode === "check") {
    const result = operations.validateArtifact(existing, catalog, {
      freshnessSlaDays,
      acquisitionLedger: options.acquisitionLedger || null,
      acceptTestAcquisition,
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
      acceptTestAcquisition,
    });
    if (!parentHistory.valid) {
      throw new TypeError(`${mode} reconciliation parent history is ineligible: ${parentHistory.errors.join("; ")}`);
    }
  }
  // One reconciliation, artifact and provisional validation; used by the run and by its dry runs.
  function reconcileAndBuild({ newObservations, promotionAuthority, validation }) {
    const reconciliation = reconcileRewardsEvidenceHistory({
      ...reconciliationInput,
      targets,
      asOf: options.generatedAt,
      newObservations,
      promotionAuthority,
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
      ...validation,
      ...historyValidationOptions(reconciliationInput, targets),
    });
    return { artifact, provisional, reconciliation };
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
  let promotionAuthority = null;
  let accountedRun = null;
  // D-C7-1b is undecided: a promoted (accounted) current observation is never replaced by a later
  // run. A replay leaves it as it is; a fetching run refuses before it spends anything.
  const promotedParents = new Set((reconciliationInput.parentArtifact.observations || [])
    .filter((observation) => observation && Object.hasOwn(observation, "acquisition"))
    .map((observation) => observation.cardName));
  const excludedPromotedCurrent = [];
  if (mode === "replay") {
    for (const target of targets) {
      const observation = existingByName.get(target.cardName);
      if (promotedParents.has(target.cardName)) {
        excludedPromotedCurrent.push(target.cardName);
        continue;
      }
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
  } else if (accounted !== null) {
    const selected = accounted.cards.map((cardName) => {
      const target = currentTargetByName.get(cardName);
      if (!target || !target.sourceUrl || target.urlPolicyStatus !== "ALLOWED") {
        throw new TypeError(`accounted acquisition card is not an allowed target: ${cardName}`);
      }
      return target;
    });
    const parentsByName = new Map(reconciliationInput.parentArtifact.observations.map((observation) => [observation.cardName, observation]));
    const inheritedDebt = new Set((reconciliationInput.parentArtifact.policyDebt || []).map((entry) => entry?.observation?.cardName));
    for (const target of selected) {
      if (inheritedDebt.has(target.cardName)) throw new TypeError(`accounted acquisition card already carries policy debt: ${target.cardName}`);
    }
    if (!isValidReconciliationPolicy(reconciliationInput.policy)) {
      throw new TypeError("accounted acquisition needs a valid reconciliation policy for the evaluator running now; nothing could promote");
    }
    const preflight = preflightAccountedRewardsAcquisition({ selected, parentsByName, maxStarts: accounted.maxStarts,
      timeoutMs: options.timeoutMs, test: accounted.test ?? null });
    // Both outcomes are reconciled and validated before the first START: every card failing, and
    // every card promoting. Neither is written; a failure refuses with nothing spent.
    for (const { outcome, observations: synthetic, authority } of accountedDryRuns(selected, { timeoutMs: options.timeoutMs })) {
      // The dry run's own blocks are TEST blocks; they are accepted here only, never written.
      const dryRun = reconcileAndBuild({ newObservations: synthetic, promotionAuthority: authority,
        validation: { acceptTestAcquisition: true } });
      const unpromoted = outcome === "PROMOTED"
        ? dryRun.reconciliation.promotionDecisions.filter((decision) => decision.decision !== "PROMOTED") : [];
      if (dryRun.provisional.structuralErrors.length > 0 || unpromoted.length > 0) {
        throw new TypeError(`accounted acquisition dry run (${outcome}) failed before any request: `
          + [...dryRun.provisional.structuralErrors, ...unpromoted.map((decision) => decision.cardName + " " + decision.reason)].join("; "));
      }
    }
    accountedRun = await runAccountedRewardsAcquisition({ preflight, selected,
      maxStarts: accounted.maxStarts, timeoutMs: options.timeoutMs, freshnessSlaDays });
    fetched = accountedRun.fetched;
    promotionAuthority = accountedRun.authority;
  } else {
    for (const observation of existingByName.values()) {
      const target = currentTargetByName.get(observation.cardName);
      if (operations.observationMatchesTarget(observation, target)) previous.set(observation.cardName, observation);
    }
    const selected = operations.selectCandidates(targets, previous, {
      ...options, freshnessSlaDays, now: new Date(options.generatedAt),
    });
    if (selected.length === 0) throw new Error("No fetchable rewards evidence targets matched this bounded run");
    const promotedSelected = selected.filter((target) => promotedParents.has(target.cardName)).map((target) => target.cardName);
    if (promotedSelected.length > 0) {
      throw new TypeError("refusing to fetch over promoted current evidence (decision D-C7-1b is undecided): "
        + promotedSelected.join(", "));
    }
    fetched = await operations.mapWithConcurrency(selected, options.concurrency, (target) =>
      operations.fetchObservation(target, options.timeoutMs, {
        previousObservation: previous.get(target.cardName) || null,
      }));
    for (const observation of fetched) previous.set(observation.cardName, observation);
  }

  const newObservations = mode === "prepare"
    ? options.reconciliation.newObservations || []
    : [...fetched, ...replayed];
  const { artifact, provisional, reconciliation } = reconcileAndBuild({ newObservations, promotionAuthority,
    validation: accounted !== null
      ? { acquisitionLedger: { path: accountedRun.ledgerPath }, requireAcquisitionLedgerVerification: true, acceptTestAcquisition }
      : { acquisitionLedger: options.acquisitionLedger || null, acceptTestAcquisition } });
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
    ...(excludedPromotedCurrent.length > 0 ? { excludedPromotedCurrent } : {}),
    ...(accountedRun ? { accountedAcquisition: { campaign: accountedRun.campaign, startsSpent: accountedRun.spent,
      notAttempted: accountedRun.notAttempted, promotionDecisions: reconciliation.promotionDecisions,
      acquisitionLedgerVerified: provisional.acquisitionLedgerVerified, test: Boolean(accounted.test) } } : {}),
    fetchStatuses: Object.fromEntries(
      [...new Set(fetched.map((entry) => entry.fetchStatus))]
        .sort()
        .map((status) => [status, fetched.filter((entry) => entry.fetchStatus === status).length])),
    ...artifact.summary,
  }, null, 2));
  return mode === "prepare" ? { ...provisional, artifact } : provisional;
}
