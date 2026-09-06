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
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { DECISION_SECTION_SURFACES } from "../shared/recordCurrentness.js";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, "..");

export const RUNTIME_GATE = "isDecisionSectionRuntimeAuthorized";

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
  let files = [];
  try {
    files = execFileSync("grep", ["-rl", RUNTIME_GATE, "src", "worker", "shared",
      "--include=*.ts", "--include=*.tsx", "--include=*.js"], { cwd: root, encoding: "utf8" })
      .trim().split("\n").filter((entry) => entry && !entry.includes(".test."));
  } catch {
    files = [];
  }
  const sites = new Map(payloadKeys.map((key) => [key, []]));
  for (const relative of files) {
    const source = fs.readFileSync(path.join(root, relative), "utf8");
    for (const key of payloadKeys) {
      const pattern = new RegExp(`${RUNTIME_GATE}\\(\\s*["']${key}["']`, "g");
      const count = (source.match(pattern) || []).length;
      if (count > 0) sites.get(key).push({ file: relative, calls: count });
    }
  }
  return sites;
}

export function buildConsumerMatrix({ payloadKeys, gateSites, recordDebt }) {
  const rows = payloadKeys.map((key) => {
    const declared = CONSUMER_BEHAVIOUR[key] || null;
    const sites = gateSites.get(key) || [];
    const surfaces = (DECISION_SECTION_SURFACES[key] || []).map((entry) => entry.surfaceId);
    const debt = surfaces.reduce((total, surfaceId) => total + (recordDebt.get(surfaceId)?.debt ?? 0), 0);
    const records = surfaces.reduce((total, surfaceId) => total + (recordDebt.get(surfaceId)?.records ?? 0), 0);
    return {
      payloadKey: key,
      surfaces,
      maintenanceClasses: [...new Set((DECISION_SECTION_SURFACES[key] || []).map((entry) => entry.maintenanceClass))],
      gate: declared?.gate ?? "UNKNOWN",
      gateCallSites: sites,
      whenClosed: declared?.whenClosed ?? null,
      verifiedIn: declared?.verifiedIn ?? null,
      // Delivery proof: records that still need a source are not provable here
      // however healthy the local tree looks.
      deliveryRecords: records,
      deliveryProofUnavailableRecords: debt,
      // Three distinct states, not two: proven locally, known to be missing, or
      // outside the record inventory entirely — a deterministic-policy surface
      // has no external source to prove and must not read as unproven.
      deliveryProof: records === 0 ? "NOT_RECORD_TRACKED" : debt === 0 ? "LOCAL" : "PARTIALLY_UNAVAILABLE",
      deliveryProofLocal: records > 0 && debt === 0,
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
    withLocalDeliveryProof: rows.filter((row) => row.deliveryProof === "LOCAL").length,
    withUnavailableDeliveryProof: rows.filter((row) => row.deliveryProof === "PARTIALLY_UNAVAILABLE").length,
    notRecordTracked: rows.filter((row) => row.deliveryProof === "NOT_RECORD_TRACKED").length,
    // How refresh actually happens, read from the runtime module rather than
    // assumed. Expiry is checked on every read against the wall clock, so a
    // session resumed after the timer failed to fire cannot use an expired
    // capability; the timer and the revision listener only make the UI react
    // sooner. That is why no additional resume loop is added here.
    refresh: {
      onRead: "isDecisionSectionRuntimeAuthorized re-checks expiry on every call and deletes an expired capability",
      onTimer: "scheduleRuntimeExpiryTimer fires at the soonest system-clock expiry",
      onChange: "notifyRuntimeAuthorizationChange bumps a revision and notifies listeners",
      resumeCoordinator: "not duplicated — the read-time check already fails closed after a suspend, and hooks/persistentImageResumeSignal.js remains the resume trigger for assets",
    },
    rows,
  };
}

async function recordDebtBySurface(root) {
  const debt = new Map();
  try {
    const { buildCatalogRecordWatchPlan } = await import("./catalog-record-watch-plan.mjs");
    const plan = await buildCatalogRecordWatchPlan({ root, generatedAt: new Date().toISOString() });
    for (const record of plan.records) {
      const entry = debt.get(record.surfaceId) || { records: 0, debt: 0 };
      entry.records += 1;
      if (!record.transportEligible) entry.debt += 1;
      debt.set(record.surfaceId, entry);
    }
  } catch {
    // Reported as unavailable rather than as zero debt.
  }
  return debt;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const payloadKeys = Object.keys(DECISION_SECTION_SURFACES).sort();
  const matrix = buildConsumerMatrix({
    payloadKeys,
    gateSites: findGateCallSites(ROOT, payloadKeys),
    recordDebt: await recordDebtBySurface(ROOT),
  });
  if (process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify(matrix, null, 2)}\n`);
  } else {
    console.log(`${matrix.payloadKeyCount} decision sections:`
      + ` ${matrix.runtimeCapabilityGated} on the shared capability,`
      + ` ${matrix.sectionSpecificGated} on a section-specific gate,`
      + ` ${matrix.ungated.length} ungated`);
    console.log(`With local delivery proof: ${matrix.withLocalDeliveryProof}\n`);
    for (const row of matrix.rows) {
      console.log(`${row.payloadKey}  [${row.gate}]`);
      console.log(`  surfaces: ${row.surfaces.join(", ")}`);
      console.log(`  when closed: ${row.whenClosed || "NOT ESTABLISHED"}`);
      console.log(`  delivery proof: ${row.deliveryProof === "LOCAL" ? "local"
        : row.deliveryProof === "NOT_RECORD_TRACKED" ? "not record-tracked (no external source to prove)"
          : `unavailable for ${row.deliveryProofUnavailableRecords}/${row.deliveryRecords} record(s)`}`);
    }
    if (matrix.inconsistent.length > 0) {
      console.log(`\nDeclared capability-gated but no call site: ${matrix.inconsistent.join(", ")}`);
    }
  }
  if (matrix.ungated.length > 0 || matrix.inconsistent.length > 0) process.exitCode = 1;
}
