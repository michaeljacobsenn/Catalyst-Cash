import crypto from "node:crypto";

import {
  accountedDryRuns,
  assertRealAuditOperationsForAccountedRun,
  preflightAccountedRewardsAcquisition,
  runAccountedRewardsAcquisition,
} from "./rewards-evidence-accounted-acquisition.mjs";
import {
  accountedEligibility,
  evaluatorSourceChange,
  isValidReconciliationPolicy,
  reconcileRewardsEvidenceHistory,
  retryPredecessorFor,
  validateRewardsEvidenceReconciliationInput,
} from "./rewards-evidence-reconciliation.mjs";
import { isCommittedHeadCatalog, targetContextFor } from "./rewards-evidence-target-context.mjs";
import { classifyRewardsEvidenceArtifact } from "./rewards-evidence-reconciliation-classification.mjs";
import { validateReconciledRewardsEvidenceHistory } from "./rewards-evidence-reconciliation-validation.mjs";
import { DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE, putRewardsEvidenceHistoryGeneration } from "./rewards-evidence-history-store.mjs";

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
  // S3g: the exact catalog bytes behind `catalog` (today's catalog), and any earlier catalogs a caller
  // can supply. Both are only ever used content-addressed (sha256-checked on resolution).
  const catalogBytes = options.catalogBytes == null ? null
    : Buffer.isBuffer(options.catalogBytes) ? options.catalogBytes : Buffer.from(options.catalogBytes);
  if (catalogBytes !== null && operations.stableHash(JSON.parse(catalogBytes.toString("utf8"))) !== operations.stableHash(catalog)) {
    throw new TypeError("the catalog bytes are not the catalog this run uses");
  }
  const contextSources = { currentCatalogBytes: catalogBytes, catalogBytesBySha256: options.catalogBytesBySha256 ?? null };
  // S3h: where earlier generations are read from, and (write and replay) the store this run publishes
  // its parent to before the child exists.
  const historyStore = options.historyStore ?? null;
  const historyStorePaths = options.historyStorePaths ?? (historyStore ? [historyStore] : [DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE]);
  if (options.historyBytesBySha256 != null && !(options.historyBytesBySha256 instanceof Map)) {
    throw new TypeError("historyBytesBySha256 must be a Map");
  }
  // A writing run resolves earlier generations from the store alone (review L-4): its provisional
  // validation then proves the parent it names is published there.
  if (options.historyBytesBySha256 != null && mode !== "prepare" && mode !== "status" && mode !== "check") {
    throw new TypeError("historyBytesBySha256 is accepted only by non-writing modes");
  }
  let historySources = { historyStorePaths, historyBytesBySha256: options.historyBytesBySha256 ?? null };
  const targetContext = catalogBytes === null ? null : targetContextFor(catalogBytes);
  // An accounted write records its catalog, and a production one records only a committed catalog,
  // so every later validator can resolve it from git. Checked before anything else is read.
  if (accounted !== null) {
    if (catalogBytes === null) throw new TypeError("an accounted run records the exact catalog bytes it uses");
    if (!accounted.test && !isCommittedHeadCatalog(catalogBytes)) {
      throw Object.assign(new TypeError("ACQUISITION_CATALOG_UNCOMMITTED: a production accounted run uses the committed HEAD catalog"),
        { code: "ACQUISITION_CATALOG_UNCOMMITTED" });
    }
  }
  if (mode === "status" || mode === "check") {
    const result = operations.validateArtifact(existing, catalog, {
      ...contextSources,
      ...historySources,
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
  if (mode === "prepare") {
    // Prepare writes nothing: the parent is resolved from memory.
    historySources = { ...historySources, historyBytesBySha256: new Map([...(historySources.historyBytesBySha256 || new Map()),
      [reconciliationInput.parentArtifactHash, Buffer.from(reconciliationInput.parentArtifactBytes)]]) };
  } else {
    if (!historyStore) throw new TypeError(`${mode} mode requires the history store its parent is published to`);
    if (!historyStorePaths.includes(historyStore)) throw new TypeError("the history store this run publishes to must be one it reads");
  }
  if (classifyRewardsEvidenceArtifact(reconciliationInput.parentArtifact).kind === "RECONCILED") {
    // Diagnosed separately, never blessed: a lineage produced under other evaluator sources.
    const sourceChange = evaluatorSourceChange(reconciliationInput.parentArtifact);
    if (accounted !== null && sourceChange !== null) {
      throw Object.assign(new TypeError("ACQUISITION_EVALUATOR_SOURCE_CHANGED: this lineage was produced under other evaluator "
        + "sources (" + sourceChange.join(", ") + "); it cannot be extended by this evaluator"), { code: "ACQUISITION_EVALUATOR_SOURCE_CHANGED" });
    }
    const parentHistory = validateReconciledRewardsEvidenceHistory({
      artifact: reconciliationInput.parentArtifact,
      targets,
      acceptTestAcquisition,
      ...contextSources,
      ...historySources,
    });
    if (!parentHistory.valid) {
      throw new TypeError(`${mode} reconciliation parent history is ineligible: ${parentHistory.errors.join("; ")}`
        + (sourceChange ? `; EVALUATOR_SOURCE_CHANGED: ${sourceChange.join(", ")}` : ""));
    }
  }
  // Published (entries, then manifest; each atomic and read back) once, just before the first child
  // is built (after every refusal that needs no child, and before any START); every provisional
  // validation resolves it from the store alone, so a child can only be written once the parent it
  // names is durable there. An interruption after this leaves the previous canonical generation valid
  // and, at most, an extra correct file in the store. Prepare writes nothing.
  let parentPublished = mode === "prepare";
  // One reconciliation, artifact and provisional validation; used by the run and by its dry runs.
  function reconcileAndBuild({ newObservations, promotionAuthority, validation }) {
    if (!parentPublished) {
      putRewardsEvidenceHistoryGeneration(historyStore, Buffer.from(reconciliationInput.parentArtifactBytes));
      parentPublished = true;
    }
    const reconciliation = reconcileRewardsEvidenceHistory({
      ...reconciliationInput,
      targets,
      asOf: options.generatedAt,
      newObservations,
      promotionAuthority,
      targetContext,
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
      ...(reconciliation.targetContext ? { targetContext: reconciliation.targetContext } : {}),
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
      predecessorReference: reconciliation.predecessorReference,
      retainedHistory: reconciliation.retainedHistory,
      retainedHistoryHash: reconciliation.retainedHistoryHash,
      policyDebt: reconciliation.policyDebt,
      policyDebtHash: reconciliation.policyDebtHash,
      ...(reconciliation.retainedResolutions ? { retainedResolutions: reconciliation.retainedResolutions,
        retainedResolutionsHash: reconciliation.retainedResolutionsHash } : {}),
      ...(reconciliation.acquisitionAttempts ? { acquisitionAttempts: reconciliation.acquisitionAttempts,
        acquisitionAttemptsHash: reconciliation.acquisitionAttemptsHash } : {}),
      accounting: reconciliation.accounting,
      dispositions: reconciliation.dispositions,
    };
    const provisional = operations.validateArtifact(artifact, catalog, {
      ...contextSources,
      ...historySources,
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
  // Whether the parent lineage already carries accounted acquisitions (checked against the run's ledger).
  const parent = reconciliationInput.parentArtifact;
  const accountedLineage = (parent.retainedResolutions || []).length > 0 || (parent.acquisitionAttempts || []).length > 0
    || [...(parent.observations || []), ...(parent.retainedHistory || []).map((entry) => entry?.observation),
      ...(parent.policyDebt || []).map((entry) => entry?.observation)].some((observation) => observation && Object.hasOwn(observation, "acquisition"));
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
    const eligibility = new Map(selected.map((target) => [target.cardName,
      accountedEligibility({ parentArtifact: reconciliationInput.parentArtifact, target })]));
    if (!isValidReconciliationPolicy(reconciliationInput.policy)) {
      throw new TypeError("accounted acquisition needs a valid reconciliation policy for the evaluator running now; nothing could promote");
    }
    const preflight = preflightAccountedRewardsAcquisition({ selected, eligibility, maxStarts: accounted.maxStarts,
      timeoutMs: options.timeoutMs, test: accounted.test ?? null });
    // Every block the lineage already carries must verify against this run's ledger before anything
    // is spent: the write would otherwise fail on it after its STARTs (S3f review M1).
    if (accountedLineage) {
      const lineage = validateReconciledRewardsEvidenceHistory({ artifact: parent, targets, acceptTestAcquisition,
        acquisitionLedger: { path: preflight.ledgerPath }, ...contextSources, ...historySources });
      if (!lineage.valid) {
        throw Object.assign(new TypeError("ACQUISITION_LINEAGE_UNVERIFIED: the parent's acquisitions do not verify against this run's "
          + "ledger: " + lineage.errors.join("; ")), { code: "ACQUISITION_LINEAGE_UNVERIFIED" });
      }
    }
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
      throw new TypeError("refusing to fetch over promoted current evidence; only an accounted run refreshes it: "
        + promotedSelected.join(", "));
    }
    // A card awaiting retry from its retained history is the accounted runs' to fetch: a plain
    // write would turn it into policy debt and make it ineligible for good.
    const retryEligible = selected.filter((target) => !existingByName.has(target.cardName)
      && retryPredecessorFor({ retainedHistory: reconciliationInput.parentArtifact.retainedHistory || [],
        retainedResolutions: reconciliationInput.parentArtifact.retainedResolutions || [], cardName: target.cardName, target }).entry)
      .map((target) => target.cardName);
    if (retryEligible.length > 0) {
      throw new TypeError("refusing to fetch cards awaiting an accounted retry: " + retryEligible.join(", "));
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
