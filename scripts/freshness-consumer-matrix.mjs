#!/usr/bin/env node
// F7's consumer and delivery matrix: what actually reads freshness state, how
// it is refreshed, what it does when the state expires, and which delivery
// proof exists locally.
//
// Derived from the code wherever that is possible — the decision-section map,
// the gate call sites, the record-level watch plan — because a hand-written
// matrix is out of date the moment someone moves a call. The one thing that
// cannot be derived is what a consumer *does* when its gate closes; those rows
// are declared here with the file and function that were read, so the claim is
// checkable rather than asserted.
//
// Read-only and offline.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { DECISION_SECTION_SURFACES } from "../shared/recordCurrentness.js";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, "..");

export const RUNTIME_GATE = "isDecisionSectionRuntimeAuthorized";

function sourceFiles(root) {
  const files = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })
      .sort((left, right) => left.name.localeCompare(right.name))) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (/\.(?:js|ts|tsx)$/.test(entry.name) && !entry.name.includes(".test.")) {
        files.push(path.relative(root, absolute));
      }
    }
  };
  for (const directory of ["src", "worker", "shared"]) {
    const absolute = path.join(root, directory);
    if (fs.existsSync(absolute)) visit(absolute);
  }
  return files;
}

/**
 * How each payload key behaves when its gate closes.
 *
 * Verified by reading the named function, not inferred. `gate` names the
 * mechanism: RUNTIME_CAPABILITY is the shared expiring capability;
 * SECTION_SPECIFIC is a different mechanism this section uses instead, which is
 * a real gate but not the same one and does not expire with the capability.
 */
export const CONSUMER_BEHAVIOUR = Object.freeze({
  CANCELLATION_LINKS: { gate: "RUNTIME_CAPABILITY", whenClosed: "renewal helpers stop offering the stored cancellation destination", verifiedIn: "src/modules/tabs/renewals/helpers.ts" },
  FINANCIAL_POLICY_CATALOG: { gate: "RUNTIME_CAPABILITY", whenClosed: "policy lookup resolves to null, so no tax or benefit figure is quoted", verifiedIn: "shared/financialPolicy.js" },
  FINANCIAL_SAFETY_SUPPORT_RESOURCES: { gate: "RUNTIME_CAPABILITY", whenClosed: "generic US safety copy replaces the verified resource copy, per property", verifiedIn: "shared/financialSafetySupportResources.js" },
  IDLE_CASH_RATE_POLICY: { gate: "RUNTIME_CAPABILITY", whenClosed: "the policy stops being decision-ready; rate-based guidance is withheld", verifiedIn: "src/modules/idleCashRatePolicy.js" },
  LOYALTY_PROGRAMS: { gate: "RUNTIME_CAPABILITY", whenClosed: "programs are returned with recordBound false rather than withheld", verifiedIn: "src/modules/loyaltyProgramCatalog.js" },
  MERCHANT_DATABASE: { gate: "RUNTIME_CAPABILITY", whenClosed: "the database stops being decision-ready; descriptive rows remain", verifiedIn: "src/modules/merchantDatabase.js" },
  MERCHANT_IDENTITY_RULES: { gate: "RUNTIME_CAPABILITY", whenClosed: "runtime identity rules are not applied", verifiedIn: "shared/merchantIdentityRules.js" },
  NEGOTIATION_TEMPLATES: { gate: "RUNTIME_CAPABILITY", whenClosed: "the negotiable-merchant list is empty", verifiedIn: "src/modules/negotiation.js" },
  REWARDS_CATALOG: { gate: "RUNTIME_CAPABILITY", whenClosed: "evidence eligibility returns record_currentness_not_authorized", verifiedIn: "src/modules/rewardsEvidenceRuntime.js" },
  VALUATIONS: { gate: "RUNTIME_CAPABILITY", whenClosed: "getVerifiedCardMultiplier returns null, so no verified multiplier is used", verifiedIn: "src/modules/rewardsCatalog.js" },
  PUBLIC_CARD_INCENTIVES: {
    gate: "SECTION_SPECIFIC",
    whenClosed: "hasContentBoundPublicCardIncentiveEvidence returns false unconditionally, so the decision-eligible list is always empty — closed harder than the capability gate, and independent of it",
    verifiedIn: "src/modules/publicCardIncentiveCatalog.js",
  },
  PUBLIC_OFFERS: {
    gate: "SECTION_SPECIFIC",
    whenClosed: "per-row evidenceStatus admits only VERIFIED rows to decisions; the current builder assigns EVIDENCE_DEBT",
    verifiedIn: "src/modules/publicOffersCatalog.js",
  },
  PUBLIC_WELCOME_BONUSES: {
    gate: "SECTION_SPECIFIC",
    whenClosed: "isPublicWelcomeBonusFresh enforces a one-day review SLA for browse references; its own comment states a review date is not content-bound terms evidence",
    verifiedIn: "src/modules/publicWelcomeBonusCatalog.js",
  },
});

/** Call sites of the shared capability gate, matched across line breaks. */
export function findGateCallSites(root, payloadKeys) {
  const sites = new Map(payloadKeys.map((key) => [key, []]));
  for (const relative of sourceFiles(root)) {
    const source = fs.readFileSync(path.join(root, relative), "utf8");
    for (const key of payloadKeys) {
      const pattern = new RegExp(`${RUNTIME_GATE}\\(\\s*["']${key}["']`, "g");
      const count = (source.match(pattern) || []).length;
      if (count > 0) sites.get(key).push({ file: relative, calls: count });
    }
  }
  return sites;
}

export function buildConsumerMatrix({ payloadKeys, gateSites, recordInventory }) {
  const rows = payloadKeys.map((key) => {
    const declared = CONSUMER_BEHAVIOUR[key] || null;
    const sites = gateSites.get(key) || [];
    const surfaces = (DECISION_SECTION_SURFACES[key] || []).map((entry) => entry.surfaceId);
    const inventoryKnown = recordInventory.available === true && recordInventory.bySurface.size > 0;
    const debt = surfaces.reduce((total, surfaceId) => total + (recordInventory.bySurface.get(surfaceId)?.debt ?? 0), 0);
    const records = surfaces.reduce((total, surfaceId) => total + (recordInventory.bySurface.get(surfaceId)?.records ?? 0), 0);
    return {
      payloadKey: key,
      surfaces,
      maintenanceClasses: [...new Set((DECISION_SECTION_SURFACES[key] || []).map((entry) => entry.maintenanceClass))],
      gate: declared?.gate ?? "UNKNOWN",
      // Candidate guards. A source search finds where the gate is *called*; it
      // does not establish that every consumer of this section passes through
      // one. Proving that needs the consumer paths, not a grep.
      candidateGuardCallSites: sites,
      whenClosed: declared?.whenClosed ?? null,
      verifiedIn: declared?.verifiedIn ?? null,
      // Source readiness, which is what the watch plan's transportEligible
      // actually measures: whether a record has a usable source strategy. It is
      // not evidence that the source was fetched, extracted, approved or
      // current, and it is not delivery.
      recordCount: inventoryKnown ? records : null,
      sourceDiscoveryDebtRecords: inventoryKnown ? debt : null,
      sourceReadiness: !inventoryKnown
        ? "UNKNOWN"
        : records === 0
          ? "NOT_IN_RECORD_INVENTORY"
          : debt === 0 ? "ALL_RECORDS_HAVE_A_SOURCE_STRATEGY" : "SOURCE_DISCOVERY_OUTSTANDING",
      // Delivery is a separate fact and this matrix establishes none of it.
      // Nothing here observes what a deployed client received, and the
      // maintenance producers currently issue zero delivery receipts.
      deliveryProof: "NOT_ESTABLISHED_LOCALLY",
      deliveryProofReason: "no local observation of a deployed destination; delivery parity for"
        + " app-bundle and worker has no committed artifact to inspect",
      // The state a reviewer should look at: a section claiming the shared
      // capability gate with no call site is not gated by it at all.
      inconsistent: declared?.gate === "RUNTIME_CAPABILITY" && sites.length === 0,
    };
  });
  return {
    schemaVersion: 1,
    type: "freshness-consumer-delivery-matrix",
    payloadKeyCount: rows.length,
    runtimeCapabilityGated: rows.filter((row) => row.gate === "RUNTIME_CAPABILITY").length,
    sectionSpecificGated: rows.filter((row) => row.gate === "SECTION_SPECIFIC").length,
    ungated: rows.filter((row) => row.gate === "UNKNOWN").map((row) => row.payloadKey),
    inconsistent: rows.filter((row) => row.inconsistent).map((row) => row.payloadKey),
    // Counted on the source-readiness axis only. There is deliberately no
    // "sections with delivery proof" number, because that number would be zero
    // and reporting it as a category invites reading readiness as delivery.
    sourceReadinessUnknown: rows.filter((row) => row.sourceReadiness === "UNKNOWN").length,
    allRecordsHaveASourceStrategy: rows.filter((row) => row.sourceReadiness === "ALL_RECORDS_HAVE_A_SOURCE_STRATEGY").length,
    sourceDiscoveryOutstanding: rows.filter((row) => row.sourceReadiness === "SOURCE_DISCOVERY_OUTSTANDING").length,
    notInRecordInventory: rows.filter((row) => row.sourceReadiness === "NOT_IN_RECORD_INVENTORY").length,
    recordInventoryAvailable: recordInventory.available === true,
    recordInventoryUnavailableReason: recordInventory.available === true ? null : recordInventory.reason,
    // How refresh actually happens, read from the runtime module rather than
    // assumed. Expiry is checked on every read against the wall clock, so a
    // session resumed after the timer failed to fire cannot use an expired
    // capability; the timer and the revision listener only make the UI react
    // sooner. That is why no additional resume loop is added here.
    // Two different facts that a single "refresh" heading previously ran
    // together. Enforcing an expiry is not the same as obtaining a newer
    // release, and an app that reliably does the first can still never do the
    // second.
    expiryEnforcement: {
      onRead: "isDecisionSectionRuntimeAuthorized re-checks expiry on every call and deletes an expired capability",
      onTimer: "scheduleRuntimeExpiryTimer fires at the soonest system-clock expiry",
      onChange: "notifyRuntimeAuthorizationChange bumps a revision and notifies listeners",
      afterSuspend: "the read-time check fails closed, so a resumed session cannot use an expired capability",
    },
    releaseAcquisition: {
      established: false,
      note: "this matrix does not establish that an already-open client obtains or accepts a newer"
        + " signed release. Ordering against the last accepted OTA, prevalidation, partial-application"
        + " behaviour and a refresh coordinator are separate work and are not evidenced here.",
    },
    rows,
  };
}

/**
 * Source readiness per surface, from the record-level watch plan.
 *
 * An inventory that fails to load, or loads empty, is reported unavailable. It
 * must not collapse into "this surface has no records", which reads as a
 * finished state and would quietly turn a broken inventory into a clean matrix.
 */
async function loadRecordInventory(root) {
  const bySurface = new Map();
  try {
    const { buildCatalogRecordWatchPlan } = await import("./catalog-record-watch-plan.mjs");
    const plan = await buildCatalogRecordWatchPlan({ root, generatedAt: new Date().toISOString() });
    for (const record of plan.records) {
      const entry = bySurface.get(record.surfaceId) || { records: 0, debt: 0 };
      entry.records += 1;
      // transportEligible means a usable source strategy exists. Not fetched,
      // not extracted, not approved, not current, and not delivered.
      if (!record.transportEligible) entry.debt += 1;
      bySurface.set(record.surfaceId, entry);
    }
    if (bySurface.size === 0) {
      return { available: false, reason: "the record watch plan produced no surfaces", bySurface };
    }
    return { available: true, reason: null, bySurface };
  } catch (error) {
    return { available: false, reason: String(error?.message || error), bySurface };
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const payloadKeys = Object.keys(DECISION_SECTION_SURFACES).sort();
  const matrix = buildConsumerMatrix({
    payloadKeys,
    gateSites: findGateCallSites(ROOT, payloadKeys),
    recordInventory: await loadRecordInventory(ROOT),
  });
  if (process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify(matrix, null, 2)}\n`);
  } else {
    console.log(`${matrix.payloadKeyCount} decision sections:`
      + ` ${matrix.runtimeCapabilityGated} on the shared capability,`
      + ` ${matrix.sectionSpecificGated} on a section-specific gate,`
      + ` ${matrix.ungated.length} ungated`);
    console.log(`Source readiness: ${matrix.allRecordsHaveASourceStrategy} with a strategy for every record,`
      + ` ${matrix.sourceDiscoveryOutstanding} outstanding, ${matrix.notInRecordInventory} not in the record inventory,`
      + ` ${matrix.sourceReadinessUnknown} unknown`);
    console.log("Delivery proof: none established locally for any section.\n");
    for (const row of matrix.rows) {
      console.log(`${row.payloadKey}  [${row.gate}]`);
      console.log(`  surfaces: ${row.surfaces.join(", ")}`);
      console.log(`  when closed: ${row.whenClosed || "NOT ESTABLISHED"}`);
      console.log(`  source readiness: ${row.sourceReadiness}`
        + (row.recordCount === null ? "" : ` (${row.sourceDiscoveryDebtRecords}/${row.recordCount} record(s) still need a source)`));
      console.log("  delivery proof: not established locally");
    }
    if (matrix.inconsistent.length > 0) {
      console.log(`\nDeclared capability-gated but no call site: ${matrix.inconsistent.join(", ")}`);
    }
  }
  if (!matrix.recordInventoryAvailable) {
    console.error(`\nRecord inventory unavailable: ${matrix.recordInventoryUnavailableReason}`);
  }
  // An unknown inventory fails the command. Emitting a matrix whose readiness
  // column is entirely unknown, with a zero exit, would read as a pass.
  if (matrix.ungated.length > 0 || matrix.inconsistent.length > 0 || !matrix.recordInventoryAvailable) {
    process.exitCode = 1;
  }
}
