// One authoritative, read-only freshness baseline.
//
// This builder joins the existing validators — it defines no competing
// contract and owns no truth of its own. Every number it reports is either
// produced by a validator or derived deterministically from one.
//
// Three rules hold the report honest:
//
//  1. Structural validity and currentness are never merged. "Policy covers
//     100% of records" and "0 records are current" are both true right now,
//     and the report must be unable to state either one alone.
//  2. No row can vanish. Rows are enumerated from the surface contract, so a
//     surface cannot disappear by having zero records, a human owner, or a
//     replica classification. An empty active frontier is reported as a
//     required disposition, not as nothing to do.
//  3. Every row carries an executable next action or a named blocker with the
//     party who can clear it. The builder throws rather than emit a row with
//     neither.
//
// It performs no writes, no network access, and no acknowledgement of retained
// state. Only the CLI writes, and only to the directory it is given.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildCatalogRecordEvidence } from "./catalog-record-evidence.mjs";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { discoverNonAstMaintainedAssets } from "./catalog-non-ast-inventory.mjs";
import {
  buildOperationsInventory,
  defaultHostPaths,
  reconcileRetainedSources,
} from "./freshness-status-operations.mjs";
import { getCatalogArtCoverageKeys } from "./card-art/coverageModel.mjs";

export const FRESHNESS_STATUS_SCHEMA_VERSION = 1;
export const FRESHNESS_STATUS_TYPE = "catalyst-freshness-status";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readJson(root, relativePath) {
  return JSON.parse(fs.readFileSync(path.join(root, relativePath), "utf8"));
}

// Owners in the contract are team names, not people. The blocker table maps a
// maintenance class to the authority that must act, because "who can clear
// this" is the only field that makes a backlog actionable.
const CLASS_BLOCKERS = Object.freeze({
  EXTERNAL_RECORD: {
    authority: "source-capture-authority",
    blocker: "Fresh official evidence capture is not authorized in this session.",
  },
  EDITORIAL_OR_BUSINESS: {
    authority: "named-editorial-approver",
    blocker: "Requires a real business or editorial approval; unchanged bytes cannot infer one.",
  },
  DETERMINISTIC_POLICY: { authority: null, blocker: null },
  DERIVED_DELIVERY: { authority: null, blocker: null },
  REPLICA: { authority: null, blocker: null },
  ASSET: {
    authority: "asset-source-approver",
    blocker: "Asset identity and source approval cannot be derived from file presence alone.",
  },
  INACTIVE_FUTURE: { authority: null, blocker: null },
});

function externalNextAction(surfaceId, external, watch) {
  const debt = watch?.sourceDiscoveryDebt ?? 0;
  const watchable = watch?.watchableRecords ?? 0;
  const denominator = external.denominator;
  if (denominator === 0) {
    return {
      kind: "FRONTIER_DISPOSITION_REQUIRED",
      // A zero-record surface is the easiest row to lose. It stays, and it
      // stays with work attached: either discovery finds records or someone
      // records why the frontier is legitimately empty.
      action: `Produce a bounded discovery result for ${surfaceId} or record an explicit`
        + " inactive/blocked disposition under the existing policy.",
      command: null,
      authority: null,
      blocker: null,
    };
  }
  if (debt > 0 && watchable === 0) {
    return {
      kind: "SOURCE_DISCOVERY_REQUIRED",
      action: `Find an authoritative source strategy for all ${debt} records of ${surfaceId}.`
        + " Prefer one structured dataset that binds many records to one capture.",
      command: null,
      authority: "source-research",
      blocker: null,
    };
  }
  if (debt > 0) {
    return {
      kind: "PARTIAL_SOURCE_DISCOVERY_REQUIRED",
      action: `Capture evidence for the ${watchable} watchable records of ${surfaceId} and find`
        + ` sources for the remaining ${debt}.`,
      command: null,
      authority: CLASS_BLOCKERS.EXTERNAL_RECORD.authority,
      blocker: CLASS_BLOCKERS.EXTERNAL_RECORD.blocker,
    };
  }
  return {
    kind: "EVIDENCE_CAPTURE_REQUIRED",
    action: `All ${watchable} records of ${surfaceId} have a source strategy. Capture, bind and`
      + " approve evidence per record; a successful fetch alone proves only transport.",
    command: null,
    authority: CLASS_BLOCKERS.EXTERNAL_RECORD.authority,
    blocker: CLASS_BLOCKERS.EXTERNAL_RECORD.blocker,
  };
}

function maintenanceNextAction(surfaceId, maintenance) {
  const classBlocker = CLASS_BLOCKERS[maintenance.maintenanceClass] || { authority: null, blocker: null };
  if (maintenance.current) {
    return {
      kind: "RECEIPT_RENEWAL_SCHEDULED",
      action: `Receipt is current until ${maintenance.expiresAt}. Renew before expiry.`,
      command: null,
      authority: classBlocker.authority,
      blocker: null,
    };
  }
  const missing = maintenance.errors.includes("MAINTENANCE_RECEIPT_MISSING");
  return {
    kind: missing ? "MAINTENANCE_RECEIPT_MISSING" : "MAINTENANCE_RECEIPT_INVALID",
    action: missing
      ? `Produce a ${maintenance.policyId} receipt for ${surfaceId} covering its required`
        + " assertions, bound to the exact canonical inputs, contract, release and delivery."
      : `Repair the ${surfaceId} receipt: ${maintenance.errors.join(", ")}.`,
    command: null,
    authority: classBlocker.authority,
    blocker: classBlocker.blocker,
  };
}

function surfaceRow({ contractSurface, registrySurface, external, watch, maintenance, assetGroups }) {
  const surfaceId = contractSurface.id;
  const maintenanceClass = registrySurface?.maintenanceClass || null;
  const isExternal = maintenanceClass === "EXTERNAL_RECORD";
  const nextAction = isExternal
    ? externalNextAction(surfaceId, external, watch)
    : maintenance
      ? maintenanceNextAction(surfaceId, maintenance)
      : {
        kind: "SURFACE_UNCLASSIFIED",
        action: `${surfaceId} has no maintenance policy row. Classify it before any freshness`
          + " claim can include it.",
        command: null,
        authority: "catalog-contract-owner",
        blocker: "Surface is enumerated by the contract but absent from the maintenance policy.",
      };
  return {
    surfaceId,
    name: contractSurface.name,
    classification: contractSurface.classification,
    maintenanceClass,
    risk: contractSurface.risk,
    owner: contractSurface.owner,
    adapter: contractSurface.maintenanceAdapter,
    freshness: contractSurface.freshness,
    expansion: contractSurface.expansion,
    delivery: contractSurface.delivery,
    execution: contractSurface.execution,
    // Structural validity: the surface is described, classified and wired.
    // None of this says any stored value is currently true.
    structure: {
      contractPresent: true,
      registryClassified: Boolean(maintenanceClass),
      policyConfigured: isExternal ? null : Boolean(maintenance?.policyConfigured),
      adapterDeclared: Boolean(contractSurface.maintenanceAdapter),
      sourceStrategyKnownRecords: isExternal ? (watch?.watchableRecords ?? 0) : null,
      maintainedAssetFileCount: assetGroups.get(surfaceId) ?? 0,
    },
    // Currentness: whether anything is actually proven right now.
    currentness: {
      state: isExternal
        ? (external.fullyCurrent ? "CURRENT" : "EVIDENCE_DEBT")
        : (maintenance?.state || "UNCLASSIFIED"),
      current: isExternal ? external.fullyCurrent : Boolean(maintenance?.current),
      expiresAt: isExternal ? null : (maintenance?.expiresAt ?? null),
      debtReasons: isExternal
        ? (external.denominator === 0
          ? ["EMPTY_ACTIVE_FRONTIER"]
          : external.verified === external.denominator ? [] : ["RECORD_EVIDENCE_DEBT"])
        : (maintenance?.errors ?? ["MAINTENANCE_POLICY_ROW_ABSENT"]),
    },
    records: isExternal
      ? {
        denominator: external.denominator,
        verified: external.verified,
        evidenceDebt: external.evidenceDebt,
        inaccessible: external.inaccessible,
        rawBreadthPercent: external.rawBreadthPercent,
        emptyActiveFrontier: external.emptyActiveFrontier,
        watchableRecords: watch?.watchableRecords ?? 0,
        sourceDiscoveryDebt: watch?.sourceDiscoveryDebt ?? 0,
        requiredAssertionCount: watch?.requiredAssertionCount ?? 0,
        monetaryAssertionCount: watch?.monetaryAssertionCount ?? 0,
        lifecycleAssertionCount: watch?.lifecycleAssertionCount ?? 0,
        sourceCandidateCount: watch?.sourceCandidateCount ?? 0,
        sourceAuthority: external.sourceAuthority,
      }
      : null,
    maintenance: isExternal ? null : (maintenance
      ? {
        policyId: maintenance.policyId,
        reviewCadenceDays: maintenance.reviewCadenceDays,
        canonicalSurfaceIds: maintenance.canonicalSurfaceIds,
        receiptHash: maintenance.receiptHash,
        maintainedValueHash: maintenance.maintainedValueHash,
      }
      : null),
    nextAction,
  };
}

// Impact ranking. Deadline pressure and money reachability dominate, then the
// number of records at stake. Blocked rows are ranked too: a blocked row is
// still the highest-value thing to unblock, so it never sorts to the bottom
// merely because this session cannot finish it.
function impactScore(row) {
  const tight = row.freshness?.tightDays ?? 90;
  const deadlinePressure = 100 / Math.max(1, tight);
  const monetary = row.records?.monetaryAssertionCount ?? 0;
  const lifecycle = row.records?.lifecycleAssertionCount ?? 0;
  const denominator = row.records?.denominator ?? 0;
  const riskWeight = { critical: 3, high: 2, medium: 1.25, low: 1 }[row.risk] ?? 1;
  const reachesMoney = monetary > 0 ? 1.75 : 1;
  const breadth = Math.log10(1 + denominator + monetary + lifecycle);
  return Number((deadlinePressure * riskWeight * reachesMoney * (1 + breadth)).toFixed(3));
}

function buildBacklog(rows) {
  return rows
    .filter((row) => !row.currentness.current)
    .map((row) => ({
      surfaceId: row.surfaceId,
      owner: row.owner,
      maintenanceClass: row.maintenanceClass,
      tightDays: row.freshness?.tightDays ?? null,
      recordDenominator: row.records?.denominator ?? 0,
      sourceDiscoveryDebt: row.records?.sourceDiscoveryDebt ?? 0,
      impactScore: impactScore(row),
      actionKind: row.nextAction.kind,
      action: row.nextAction.action,
      authority: row.nextAction.authority,
      blocker: row.nextAction.blocker,
      actionable: row.nextAction.blocker == null,
    }))
    .sort((left, right) =>
      right.impactScore - left.impactScore
      || (left.surfaceId < right.surfaceId ? -1 : left.surfaceId > right.surfaceId ? 1 : 0))
    .map((entry, index) => ({ rank: index + 1, ...entry }));
}

function cardArtCoverage(root) {
  // Read the published catalog directly rather than shelling out, so the report
  // stays a pure read with no child process. These are manifest counts: a
  // retina path in the manifest does not prove resolution, identity, or that
  // the bytes reached any delivery destination.
  try {
    const catalog = readJson(root, "public/data/catalog.json");
    const cardArt = catalog.CARD_ART || {};
    const rewards = catalog.REWARDS_CATALOG || {};
    const eligibleKeys = getCatalogArtCoverageKeys(rewards);
    const artKeys = Object.keys(cardArt);
    const covered = eligibleKeys.filter((key) => cardArt[key]);
    const entries = Object.values(cardArt);
    return {
      available: true,
      manifestEntryCount: artKeys.length,
      eligibleCardCount: eligibleKeys.length,
      coveredEligibleCardCount: covered.length,
      missingEligibleCardCount: eligibleKeys.length - covered.length,
      danglingManifestKeyCount: artKeys.filter((key) => !rewards[key]).length,
      entriesWithRetinaPath: entries.filter((entry) =>
        typeof entry?.src2x === "string"
        || typeof entry?.retinaPath === "string"
        || typeof entry?.path2x === "string").length,
      note: "Manifest counts only. Retina path presence does not prove resolution,"
        + " correct product identity, or presence at a delivery destination.",
    };
  } catch (error) {
    return {
      available: false,
      reason: "CARD_ART_MANIFEST_UNREADABLE",
      detail: String(error?.message || error).slice(0, 200),
    };
  }
}

// Private operational data is deliberately outside the public watcher. It is
// recorded here so it cannot be quietly forgotten, and so nobody mistakes its
// absence from the catalog metrics for an absence of refresh obligations.
const PRIVATE_DATA_BOUNDARY = Object.freeze([
  {
    domain: "account-balances-and-transactions",
    refreshOwner: "Plaid item sync in the app and Worker",
    ageSignal: "per-item cursor and last successful sync time",
    failureBehavior: "stale balances surface a reconnect path; no catalog proof is implied",
    rule: "Never add personal records to the public watcher and never trigger blanket paid refreshes.",
  },
  {
    domain: "market-prices",
    refreshOwner: "market data fetch path",
    ageSignal: "quote timestamp",
    failureBehavior: "last known price with its own age, not a catalog currentness claim",
    rule: "Priced holdings are user state, not a public catalog record.",
  },
  {
    domain: "user-recurring-and-expense-state",
    refreshOwner: "the user and local detection",
    ageSignal: "next due date and last observed charge",
    failureBehavior: "due-date rollover is evaluated at consumption and wake/resume, not at publication",
    rule: "An expired public catalog proof must never blank the user's own stored expenses or balances.",
  },
]);

export async function buildFreshnessStatus({
  root = DEFAULT_ROOT,
  asOf = new Date().toISOString(),
  host = defaultHostPaths(),
  includeRetainedRuntime = true,
} = {}) {
  const contract = readJson(root, "catalog/surface-contract.json");
  const registry = readJson(root, "catalog/maintenance-surface-registry.json");
  const evidence = await buildCatalogRecordEvidence({ root, asOf });
  const watchPlan = evidence.errors.length === 0
    ? await buildCatalogRecordWatchPlan({ root, generatedAt: asOf })
    : null;

  const registryById = new Map(registry.surfaces.map((surface) => [surface.surfaceId, surface]));
  const externalById = new Map(evidence.surfaceSummaries.map((summary) => [summary.surfaceId, summary]));
  const watchById = new Map((watchPlan?.surfaceSummaries || []).map((summary) => [summary.surfaceId, summary]));
  const maintenanceById = new Map(
    evidence.nonExternalMaintenance.surfaces.map((surface) => [surface.surfaceId, surface]),
  );

  const nonAst = discoverNonAstMaintainedAssets(root);
  const assetGroups = new Map();
  for (const group of nonAst.groups || []) {
    const count = group.files?.length ?? 0;
    assetGroups.set(group.surfaceId, (assetGroups.get(group.surfaceId) ?? 0) + count);
  }

  const rows = contract.surfaces.map((contractSurface) => surfaceRow({
    contractSurface,
    registrySurface: registryById.get(contractSurface.id),
    external: externalById.get(contractSurface.id) || {
      denominator: 0,
      verified: 0,
      evidenceDebt: 0,
      inaccessible: 0,
      rawBreadthPercent: 0,
      emptyActiveFrontier: true,
      fullyCurrent: false,
      sourceAuthority: null,
    },
    watch: watchById.get(contractSurface.id),
    maintenance: maintenanceById.get(contractSurface.id),
    assetGroups,
  }));

  // Fail closed. A report that silently dropped a surface, or emitted a row
  // with no next action, would be worse than no report: it would look complete.
  if (rows.length !== contract.surfaces.length) {
    throw new Error("freshness status lost a contract surface");
  }
  const missingAction = rows.filter((row) => !row.nextAction?.action);
  if (missingAction.length > 0) {
    throw new Error("freshness status rows without a next action: "
      + missingAction.map((row) => row.surfaceId).join(", "));
  }
  const unclassified = rows.filter((row) => !row.maintenanceClass);
  const externalRows = rows.filter((row) => row.maintenanceClass === "EXTERNAL_RECORD");
  if (externalRows.length !== evidence.externalRecordSurfaceCount) {
    throw new Error("freshness status external surface count disagrees with the record evidence contract");
  }

  const operations = buildOperationsInventory({ root, host, includeRetainedRuntime });
  const retainedReconciliation = reconcileRetainedSources(
    operations.retainedRuntime,
    (watchPlan?.records || []).flatMap((record) =>
      record.sourceCandidates.map((candidate) => candidate.url)),
  );

  const recordDenominator = evidence.externalRecordDenominator;
  return {
    schemaVersion: FRESHNESS_STATUS_SCHEMA_VERSION,
    type: FRESHNESS_STATUS_TYPE,
    generatedAt: asOf,
    scope: "Local read-only evaluation. Nothing here is production proof, a live audit,"
      + " or evidence that any deployed surface behaves the same way.",
    provenance: {
      contractVersion: contract.contractVersion,
      registryVersion: registry.registryVersion,
      recordMetricVersion: evidence.recordMetricVersion,
      recordContractHash: evidence.recordContractHash,
      evidenceRowsHash: evidence.evidenceRowsHash,
      nonExternalMaintenanceContractHash: evidence.nonExternalMaintenanceContractHash,
      watchPlanCanonicalHash: watchPlan?.planCanonicalHash ?? null,
      recordDenominator,
    },
    // Structural and current metrics live in separate objects on purpose. Any
    // consumer that wants a single headline number has to choose one and say
    // which it chose.
    metrics: {
      structural: {
        surfaceCount: rows.length,
        registryClassifiedSurfaceCount: rows.length - unclassified.length,
        unclassifiedSurfaceCount: unclassified.length,
        maintenancePolicyConfiguredSurfaceCount:
          evidence.nonExternalMaintenance.surfaces.filter((surface) => surface.policyConfigured).length,
        maintenanceSurfaceCount: evidence.nonExternalMaintenance.surfaceCount,
        externalSurfaceCount: externalRows.length,
        recordDenominator,
        recordsWithKnownSourceStrategy: watchPlan?.counts.watchableRecordCount ?? null,
        sourceDiscoveryDebtRecords: watchPlan?.counts.sourceDiscoveryDebtCount ?? null,
        uniqueSourceUrlCount: retainedReconciliation.currentUniqueUrlCount ?? null,
        requiredAssertionCount: watchPlan?.counts.requiredAssertionCount ?? null,
        maintainedAssetFileCount: (nonAst.groups || [])
          .reduce((total, group) => total + (group.files?.length ?? 0), 0),
        note: "Structural validity only. Being enumerated, classified, policy-covered or"
          + " watchable does not make any stored value current.",
      },
      currentness: {
        currentSurfaceCount: evidence.evidenceCurrentness.currentSurfaceCount,
        surfaceDenominator: evidence.evidenceCurrentness.surfaceDenominator,
        verifiedRecords: evidence.rawEvidence.numerator,
        recordDenominator,
        rawBreadthPercent: evidence.rawEvidence.percent,
        currentMaintenanceSurfaceCount: evidence.nonExternalMaintenance.currentSurfaceCount,
        maintenanceSurfaceDenominator: evidence.nonExternalMaintenance.surfaceCount,
        fullCurrent: evidence.evidenceCurrentness.fullCurrent,
        note: "Currentness only. 100% policy coverage can mean every row is correctly withheld.",
      },
      serving: {
        ...evidence.serving,
        note: "safeServingNumerator stays at the verified count while releaseBound is false;"
          + " policy coverage is not safe serving.",
      },
      monetary: evidence.automaticMonetaryGuidance,
    },
    surfaces: rows,
    backlog: buildBacklog(rows),
    assets: {
      nonAstGroups: (nonAst.groups || []).map((group) => ({
        groupId: group.groupId ?? group.id ?? null,
        surfaceId: group.surfaceId,
        fileCount: group.files?.length ?? 0,
      })),
      nonAstErrors: nonAst.errors || [],
      cardArt: cardArtCoverage(root),
    },
    operations,
    retainedSourceReconciliation: retainedReconciliation,
    privateDataBoundary: PRIVATE_DATA_BOUNDARY,
    validatorErrors: evidence.errors,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const outDirArg = args.find((arg) => arg.startsWith("--out-dir="));
  const status = await buildFreshnessStatus({
    includeRetainedRuntime: !args.includes("--no-retained-runtime"),
  });
  const { renderFreshnessReport } = await import("./freshness-status-render.mjs");
  if (!outDirArg) {
    process.stdout.write(JSON.stringify(status, null, 2) + "\n");
  } else {
    const outDir = outDirArg.slice("--out-dir=".length);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, "freshness-status.json"), JSON.stringify(status, null, 2) + "\n");
    fs.writeFileSync(path.join(outDir, "freshness-status.md"), renderFreshnessReport(status));
    process.stdout.write(`Wrote freshness-status.json and freshness-status.md to ${outDir}\n`);
  }
  if (status.validatorErrors.length > 0) process.exitCode = 1;
}
