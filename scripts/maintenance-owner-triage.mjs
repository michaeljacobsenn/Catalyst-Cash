#!/usr/bin/env node
// Who is accountable for each maintenance assertion that has no proof, and what
// exactly is missing.
//
// The coverage producer already answers "how many" — 15 produced, 11 failed, 46
// blocked across 22 surfaces. What it does not answer is what a person is
// supposed to do next. Its blocked rows carry an owner and a missing input; its
// failed rows carry neither, so eleven obligations arrived as prose with nobody
// named against them, and a summary that grouped them as "unowned" said nothing
// about why.
//
// This reads a coverage artifact and triages it. Three rules keep it honest.
//
//   It derives, never re-derives. Nothing here runs a producer, reads an input
//   file or forms an opinion about whether an assertion holds. Every status
//   comes from the artifact it was given, so triage cannot change a count.
//
//   Attribution is not authority. Naming a role against an obligation says who
//   would carry it, not that they have approved anything, and every attribution
//   records where it came from. A row the producer did not attribute stays
//   marked as attributed here rather than there.
//
//   The arithmetic is checked, not narrated. Produced plus failed plus blocked
//   must equal the assertion count, and the per-role totals must equal the
//   unproduced count. A summary that does not add up is a refusal.
//
// It invents no approval, no delivery observation and no receipt. The issuable
// receipt count is copied from the artifact and stated as unchanged.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const TRIAGE_SCHEMA_VERSION = 1;

export const DISPOSITION = Object.freeze({
  LOCAL_WORK_AVAILABLE: "LOCAL_WORK_AVAILABLE",
  AWAITING_APPROVED_BASELINE: "AWAITING_APPROVED_BASELINE",
  AWAITING_DELIVERY_OBSERVATION: "AWAITING_DELIVERY_OBSERVATION",
  AWAITING_HUMAN_APPROVAL: "AWAITING_HUMAN_APPROVAL",
  AWAITING_STANDING_POLICY_ADOPTION: "AWAITING_STANDING_POLICY_ADOPTION",
  AWAITING_CONTRACT_DECISION: "AWAITING_CONTRACT_DECISION",
  UNCLASSIFIED: "UNCLASSIFIED",
});

/**
 * The roles this repository's producers actually name, and what each one can
 * settle here.
 *
 * `settleableLocally` is the only judgement in this file, and it is a judgement
 * about the work, not about the person: whether the missing proof is something
 * that can be produced in this checkout at all, or whether it needs an act
 * outside it. It does not say the role has approved anything.
 */
export const ROLES = Object.freeze({
  "standing-policy-owner": {
    carries: "adopting or renewing an exact versioned mandate through protected release authority",
    settleableLocally: false,
  },
  "release-and-deployment-owner": {
    carries: "moving reviewed bytes into the release baseline, and observing what each destination actually serves",
    settleableLocally: false,
  },
  "named-editorial-approver": {
    carries: "recording a real review or approval event against an artifact, with an identity and a time",
    settleableLocally: false,
  },
  "baseline-approval-authority": {
    carries: "a validated approval capability scoped to a baseline commit; a local file is a candidate, not provenance",
    settleableLocally: false,
  },
  "catalog-asset-approver": {
    carries: "approving an asset's source and its rendered result",
    settleableLocally: false,
  },
  "catalog-asset-integrity": {
    carries: "binding roster units to files and measuring the bytes that result",
    settleableLocally: true,
  },
  "catalog-contract-owner": {
    carries: "reconciling a surface's declared maintenance class with what the census reports",
    settleableLocally: true,
  },
});

const sorted = (values) => [...values].sort();

/**
 * Attribute one unproduced assertion.
 *
 * A blocked row already names its owner; that attribution is the producer's and
 * is passed through unchanged. A failed row does not, and the only failures this
 * artifact produces are inputs that are not in the approved baseline — which is
 * a baseline question, and the producer attributes baseline questions to the
 * release-and-deployment owner when it cannot resolve one at all. Reusing that
 * attribution here follows the module's own rule rather than inventing a role.
 * Anything else stays unattributed and says so.
 */
function attribute(row) {
  if (row.owner) {
    return { role: row.owner, attributionBasis: "PRODUCER", producerAttributed: true };
  }
  if (row.unmetInputs?.kind === "ABSENT_FROM_APPROVED_BASELINE"
    || row.unmetInputs?.kind === "DIFFERS_FROM_APPROVED_BASELINE") {
    return {
      role: "release-and-deployment-owner",
      attributionBasis: "TRIAGE_FROM_BASELINE_FAILURE",
      producerAttributed: false,
    };
  }
  return { role: null, attributionBasis: "NONE", producerAttributed: false };
}

/** What the obligation is waiting on, read off the missing input rather than guessed. */
function disposition(row, role) {
  if (role === "standing-policy-owner") return DISPOSITION.AWAITING_STANDING_POLICY_ADOPTION;
  if (row.unmetInputs?.kind === "ABSENT_FROM_APPROVED_BASELINE"
    || row.unmetInputs?.kind === "DIFFERS_FROM_APPROVED_BASELINE") {
    return DISPOSITION.AWAITING_APPROVED_BASELINE;
  }
  const missing = row.missingInput || "";
  if (/^Observed delivery state/.test(missing)) return DISPOSITION.AWAITING_DELIVERY_OBSERVATION;
  if (/approval|review/i.test(missing)) return DISPOSITION.AWAITING_HUMAN_APPROVAL;
  if (/census|maintenance class/i.test(missing)) return DISPOSITION.AWAITING_CONTRACT_DECISION;
  if (role && ROLES[role]?.settleableLocally) return DISPOSITION.LOCAL_WORK_AVAILABLE;
  return DISPOSITION.UNCLASSIFIED;
}

/** The concrete thing that is missing, in the terms the producer recorded it. */
function missingProof(row) {
  if (row.unmetInputs?.paths) {
    return `${row.unmetInputs.paths.length} input file(s) not present as approved in`
      + ` ${row.unmetInputs.baselineRef} (${String(row.unmetInputs.baselineCommit).slice(0, 12)})`;
  }
  return row.missingInput || row.summary || "no missing input recorded";
}

function invariantProblems(coverage, rows, byRole) {
  const problems = [];
  const stated = coverage.producedAssertions + coverage.failedAssertions + coverage.blockedAssertions;
  if (stated !== coverage.assertionCount) {
    problems.push(`produced ${coverage.producedAssertions} + failed ${coverage.failedAssertions}`
      + ` + blocked ${coverage.blockedAssertions} is ${stated}, not the stated ${coverage.assertionCount}`);
  }
  const unproduced = coverage.assertionCount - coverage.producedAssertions;
  if (rows.length !== unproduced) {
    problems.push(`triaged ${rows.length} obligations for ${unproduced} unproduced assertions`);
  }
  const attributed = Object.values(byRole).reduce((sum, entry) => sum + entry.assertionCount, 0);
  if (attributed !== rows.length) {
    problems.push(`role totals sum to ${attributed}, not the ${rows.length} triaged obligations`);
  }
  return problems;
}

/**
 * Triage a coverage artifact.
 *
 * Refuses rather than reporting a total that does not add up: the arithmetic
 * being wrong is exactly the failure this is meant to make impossible.
 */
export function triageMaintenanceOwnership({ coverage } = {}) {
  if (coverage?.type !== "catalog-maintenance-proof-coverage") {
    throw new Error("INVALID_COVERAGE: a catalog-maintenance-proof-coverage artifact is required");
  }
  const rows = (coverage.assertions || [])
    .filter((row) => row.status !== "PRODUCED")
    .map((row) => {
      const { role, attributionBasis, producerAttributed } = attribute(row);
      return {
        surfaceId: row.surfaceId,
        assertion: row.assertion,
        maintenanceClass: row.maintenanceClass,
        status: row.status,
        accountableRole: role,
        attributionBasis,
        producerAttributed,
        settleableLocally: role ? ROLES[role]?.settleableLocally ?? null : null,
        disposition: disposition(row, role),
        missingProof: missingProof(row),
        // The whole set, not the summary's first five.
        unmetInputPaths: row.unmetInputs?.paths ?? null,
      };
    })
    .sort((a, b) => a.surfaceId.localeCompare(b.surfaceId) || a.assertion.localeCompare(b.assertion));

  const byRole = {};
  for (const row of rows) {
    const key = row.accountableRole ?? "UNATTRIBUTED";
    byRole[key] ??= {
      assertionCount: 0,
      surfaces: new Set(),
      dispositions: {},
      carries: ROLES[key]?.carries ?? null,
      settleableLocally: ROLES[key]?.settleableLocally ?? null,
    };
    byRole[key].assertionCount += 1;
    byRole[key].surfaces.add(row.surfaceId);
    byRole[key].dispositions[row.disposition] = (byRole[key].dispositions[row.disposition] || 0) + 1;
  }
  const problems = invariantProblems(coverage, rows, byRole);
  if (problems.length > 0) {
    throw new Error(`TRIAGE_ARITHMETIC_INCONSISTENT: ${problems.join("; ")}`);
  }

  // The single obligation behind every baseline failure, stated once rather than
  // eleven times: one branch that has not reached the approved baseline.
  const baselinePaths = new Set();
  let baselineRef = null;
  for (const row of coverage.assertions || []) {
    if (!row.unmetInputs?.paths) continue;
    baselineRef = `${row.unmetInputs.baselineRef} (${String(row.unmetInputs.baselineCommit).slice(0, 12)})`;
    for (const relativePath of row.unmetInputs.paths) baselinePaths.add(relativePath);
  }

  return {
    schemaVersion: TRIAGE_SCHEMA_VERSION,
    type: "catalog-maintenance-owner-triage",
    targetSetHash: coverage.targetSetHash,
    policyContractHash: coverage.policyContractHash,
    surfaceCount: coverage.surfaceCount,
    assertionCount: coverage.assertionCount,
    producedAssertions: coverage.producedAssertions,
    // Named as one number, checked against the parts, because reporting it as
    // "failed plus blocked" in prose is how it was last stated wrongly.
    unproducedAssertions: rows.length,
    unproducedBreakdown: { failed: coverage.failedAssertions, blocked: coverage.blockedAssertions },
    byRole: Object.fromEntries(Object.entries(byRole)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([role, entry]) => [role, {
        ...entry,
        surfaces: sorted([...entry.surfaces]),
        surfaceCount: entry.surfaces.size,
      }])),
    byDisposition: Object.fromEntries(sorted([...new Set(rows.map((row) => row.disposition))])
      .map((value) => [value, rows.filter((row) => row.disposition === value).length])),
    // Attributed here rather than by the producer. Kept visible: these are the
    // rows an earlier summary counted as unowned.
    triageAttributedAssertions: rows.filter((row) => !row.producerAttributed && row.accountableRole).length,
    unattributedAssertions: rows.filter((row) => !row.accountableRole).length,
    approvedBaselineObligation: baselineRef === null ? null : {
      baseline: baselineRef,
      pathCount: baselinePaths.size,
      paths: sorted([...baselinePaths]),
      note: "one obligation, not one per assertion: these inputs are not in the approved baseline,"
        + " so every assertion bound to them fails for the same reason",
    },
    obligations: rows,
    // Triage moves nothing. Copied from the artifact so a reader cannot mistake
    // an attributed obligation for a settled one.
    receiptsUnchanged: {
      receiptIssuableSurfaces: coverage.receiptIssuableSurfaces,
      bundleIssuable: coverage.bundleIssuable,
      note: "attribution confers no approval authority and produces no receipt; these counts are"
        + " the artifact's own and are not changed by triage",
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [source] = process.argv.slice(2);
  if (!source) {
    console.error("Usage: maintenance-owner-triage.mjs <coverage-artifact.json>");
    console.error("Produce the artifact with `npm run maintenance:coverage`; this never re-derives it.");
    process.exit(2);
  }
  const triage = triageMaintenanceOwnership({ coverage: JSON.parse(fs.readFileSync(source, "utf8")) });
  process.stdout.write(`${JSON.stringify(triage, null, 2)}\n`);
  // Unfinished obligations are the normal state here, so this exits zero: the
  // artifact is the deliverable, not a pass/fail gate.
}
