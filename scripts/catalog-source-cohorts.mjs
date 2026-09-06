#!/usr/bin/env node
// Offline prioritisation for F5 source acquisition.
//
// The expensive way to close source debt is one browse per row. Grouping rows
// by issuer shows where one capture *might* serve several, which is useful for
// ordering the work. It is not evidence that it will: a common issuer does not
// imply a common qualifying page, and nothing here has looked at a page.
//
// Two denominators matter and must not be confused. This tool reads the
// section-level source audit, which covers a narrow slice of the catalog. The
// planning baseline is the record-level watch plan — 2,024 records and their
// source-discovery debt — and the section subset must never be reported as
// though it were that whole.
//
// It acquires nothing. No network, no writes. Deciding to fetch anything is a
// separate grant.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, "..");

// The plan's acquisition ordering. Tier 1 is money and imminent lifecycle,
// tier 2 high-sharing inventories, tier 3 the remainder.
export const COHORT_TIERS = Object.freeze({
  REWARDS_CATALOG: 1,
  PUBLIC_OFFERS: 1,
  PUBLIC_WELCOME_BONUSES: 1,
  IDLE_CASH_RATE_POLICY: 1,
  LOYALTY_PROGRAMS: 3,
  CANCELLATION_LINKS: 3,
  CARD_ART: 3,
});

export function isUsableSource(value) {
  return typeof value === "string" && /^https:\/\/\S+$/.test(value);
}

export function hostOf(source) {
  try {
    return new URL(source).host.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Rows of one section, normalised to `{ id, source }` by its adapter. */
export function sectionRows(payload, rule) {
  const container = payload?.[rule.sectionId];
  if (!container) return [];
  const sourceField = rule.evidence?.source?.mode === "row-field" ? rule.evidence.source.field : null;
  if (rule.rowAdapter === "object-entries") {
    return Object.entries(container).map(([id, row]) => ({ id, source: sourceField ? row?.[sourceField] : undefined }));
  }
  if (rule.rowAdapter === "array-field" && Array.isArray(container)) {
    return container.map((row) => ({
      id: row?.[rule.rowIdField],
      source: sourceField ? row?.[sourceField] : undefined,
    }));
  }
  return [];
}

/** Card name to issuing institution, from the issuer picker payload. */
export function buildIssuerIndex(pickerPayload) {
  const index = new Map();
  for (const [issuer, groups] of Object.entries(pickerPayload?.issuers || {})) {
    // personal / business / discontinued. A discontinued card still has an
    // issuer, and its row still needs a source.
    for (const cards of Object.values(groups || {})) {
      for (const card of Array.isArray(cards) ? cards : []) {
        if (typeof card === "string") index.set(card, issuer);
      }
    }
  }
  return index;
}

/**
 * Group the rows that lack a usable source by the capture that could prove
 * them, and measure what each capture would be worth.
 *
 * `sharedCaptureRows` is the payoff: how many debt rows one issuer capture
 * would bind. `knownHosts` are the hosts sibling rows in the same cohort
 * already cite, which is where that capture would most likely come from —
 * evidence that a source exists, not a decision to fetch it.
 */
export function planSourceCohorts({ sections, issuerIndex }) {
  const cohorts = new Map();
  const structural = [];
  for (const section of sections) {
    const mode = section.rule.evidence?.source?.mode ?? null;
    // mode null means the section's maintenance class does not carry source
    // evidence at all, so it has no source debt and does not belong in an
    // acquisition plan.
    if (mode === null) continue;
    if (mode !== "row-field") {
      // The section declares no source field at all, so every row is in debt by
      // construction. That is a contract change, not an acquisition batch, and
      // grouping it by issuer would misrepresent the work.
      structural.push({
        sectionId: section.rule.sectionId,
        rowCount: section.rows.length,
        reason: `the section-level audit declares evidence.source.mode ${JSON.stringify(mode)},`
          + " so every row reads as debt here regardless of its real evidence state."
          + " This is a gap in this audit's wiring, not an absence of obligation:"
          + " check the canonical surface contract for what the surface actually owes",
      });
      continue;
    }
    for (const row of section.rows) {
      const issuer = issuerIndex.get(row.id) || null;
      const key = `${section.rule.sectionId}::${issuer ?? "UNATTRIBUTED"}`;
      if (!cohorts.has(key)) {
        cohorts.set(key, {
          sectionId: section.rule.sectionId,
          tier: COHORT_TIERS[section.rule.sectionId] ?? 3,
          issuer,
          debtRows: [],
          coveredRows: 0,
          hosts: new Map(),
        });
      }
      const cohort = cohorts.get(key);
      if (isUsableSource(row.source)) {
        cohort.coveredRows += 1;
        const host = hostOf(row.source);
        if (host) cohort.hosts.set(host, (cohort.hosts.get(host) || 0) + 1);
      } else {
        cohort.debtRows.push(row.id);
      }
    }
  }

  const planned = [...cohorts.values()]
    .filter((cohort) => cohort.debtRows.length > 0)
    .map((cohort) => ({
      sectionId: cohort.sectionId,
      tier: cohort.tier,
      issuer: cohort.issuer,
      sharedCaptureRows: cohort.debtRows.length,
      alreadyCovered: cohort.coveredRows,
      knownHosts: [...cohort.hosts.entries()]
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .map(([host, count]) => ({ host, rows: count })),
      debtRows: [...cohort.debtRows].sort(),
    }))
    .sort((left, right) =>
      left.tier - right.tier
      || right.sharedCaptureRows - left.sharedCaptureRows
      || String(left.issuer).localeCompare(String(right.issuer)));

  const debtRowCount = planned.reduce((total, cohort) => total + cohort.sharedCaptureRows, 0);
  const attributed = planned.filter((cohort) => cohort.issuer !== null);
  const unattributed = planned.filter((cohort) => cohort.issuer === null);
  return {
    schemaVersion: 1,
    type: "catalog-source-cohort-plan",
    debtRowCount,
    cohortCount: planned.length,
    attributedCohorts: attributed.length,
    attributedRows: attributed.reduce((total, cohort) => total + cohort.sharedCaptureRows, 0),
    // Rows no issuer index claims. They need per-row research, so they are the
    // expensive tail and are reported apart from the batchable work.
    unattributedRows: unattributed.reduce((total, cohort) => total + cohort.sharedCaptureRows, 0),
    // Rows the ten largest issuer cohorts contain. This is **potential research
    // coverage** — where to look first — not a claim that ten captures can
    // evidence those fields. Establishing that needs exact candidate sources,
    // per-field coverage and an extraction recipe for each.
    potentialResearchCoverageRows: attributed.slice(0, 10).reduce((total, cohort) => total + cohort.sharedCaptureRows, 0),
    coverageClaim: "POTENTIAL_RESEARCH_ORDERING_ONLY",
    structuralDebt: structural,
    cohorts: planned,
  };
}

/**
 * What the canonical surface contract says a surface owes, regardless of what
 * the section-level audit can express. Absence of a source field in that audit
 * is not permission to treat a surface as having no evidence obligation.
 */
export function contractObligation(contract, surfaceId) {
  const surface = (contract?.surfaces || []).find((entry) => entry.id === surfaceId);
  if (!surface) return null;
  return {
    surfaceId,
    classification: surface.classification ?? null,
    risk: surface.risk ?? null,
    evidenceClass: surface.evidenceClass ?? null,
    minimumPrimarySources: surface.sources?.minimumPrimarySources ?? null,
    officialOnly: surface.sources?.officialOnly ?? null,
    requiredRoles: (surface.sources?.roleRequirements || []).map((entry) => entry.role),
  };
}

function loadPlan(root = ROOT) {
  const baseline = JSON.parse(fs.readFileSync(path.join(root, "catalog/evidence/source-coverage-baseline.json"), "utf8"));
  const catalog = JSON.parse(fs.readFileSync(path.join(root, "public/data/catalog.json"), "utf8"));
  const picker = JSON.parse(fs.readFileSync(path.join(root, "catalog/sections/issuer-card-picker.json"), "utf8"));
  const sections = Object.entries(baseline.sections || {})
    .map(([sectionId, rule]) => ({ sectionId, ...rule }))
    .filter((rule) => rule.payloadFile === "catalog.json")
    .map((rule) => ({ rule, rows: sectionRows(catalog, rule) }));
  const contract = JSON.parse(fs.readFileSync(path.join(root, "catalog/surface-contract.json"), "utf8"));
  const plan = planSourceCohorts({ sections, issuerIndex: buildIssuerIndex(picker) });
  return {
    ...plan,
    structuralDebt: plan.structuralDebt.map((entry) => ({
      ...entry,
      contractObligation: contractObligation(contract, entry.sectionId),
    })),
  };
}

/**
 * The planning denominator, from the record-level watch plan. The section-level
 * subset this tool groups is a slice of it, and reporting the slice alone would
 * make the debt look a quarter of its real size.
 */
async function recordBaseline(root = ROOT) {
  try {
    const { buildCatalogRecordWatchPlan } = await import("./catalog-record-watch-plan.mjs");
    const plan = await buildCatalogRecordWatchPlan({ root, generatedAt: new Date().toISOString() });
    const bySurface = new Map();
    for (const record of plan.records) {
      const entry = bySurface.get(record.surfaceId) || { records: 0, debt: 0 };
      entry.records += 1;
      if (!record.transportEligible) entry.debt += 1;
      bySurface.set(record.surfaceId, entry);
    }
    return {
      recordCount: plan.records.length,
      sourceDiscoveryDebtCount: plan.counts.sourceDiscoveryDebtCount,
      watchableRecordCount: plan.counts.watchableRecordCount,
      bySurface: [...bySurface.entries()]
        .map(([surfaceId, entry]) => ({ surfaceId, ...entry }))
        .filter((entry) => entry.debt > 0)
        .sort((left, right) => right.debt - left.debt),
    };
  } catch (error) {
    return { unavailable: String(error?.message || error) };
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const plan = loadPlan();
  const baseline = await recordBaseline();
  const covered = plan.debtRowCount;
  const reconciliation = baseline.unavailable ? baseline : {
    planningBaselineRecords: baseline.recordCount,
    planningBaselineSourceDebt: baseline.sourceDiscoveryDebtCount,
    sectionAuditSubsetRows: covered,
    // The share of the real debt these issuer cohorts touch at all.
    subsetShareOfBaseline: Number((covered / baseline.sourceDiscoveryDebtCount).toFixed(3)),
    notAddressedByIssuerGrouping: baseline.bySurface.filter((entry) =>
      !["REWARDS_CATALOG", "PUBLIC_OFFERS"].includes(entry.surfaceId)),
  };

  if (process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify({ ...plan, reconciliation }, null, 2)}\n`);
  } else {
    console.log(`Section-audit source debt: ${plan.debtRowCount} row(s) across ${plan.cohortCount} cohort(s)`);
    console.log(`Attributable to an issuer: ${plan.attributedRows} row(s) in ${plan.attributedCohorts} cohort(s)`);
    console.log(`Needing per-row research: ${plan.unattributedRows} row(s)`);
    console.log(`Ten largest cohorts contain: ${plan.potentialResearchCoverageRows} row(s)`
      + " — potential research ordering only, not proof that ten captures can evidence them\n");
    for (const cohort of plan.cohorts.filter((entry) => entry.issuer).slice(0, 10)) {
      const hosts = cohort.knownHosts.slice(0, 2).map((entry) => `${entry.host} (${entry.rows})`).join(", ");
      console.log(`  tier ${cohort.tier}  ${cohort.sectionId}  ${cohort.issuer}: ${cohort.sharedCaptureRows} row(s)`
        + `, ${cohort.alreadyCovered} already sourced${hosts ? ` via ${hosts}` : ""}`);
    }
    for (const entry of plan.structuralDebt) {
      console.log(`\n  AUDIT-WIRING  ${entry.sectionId}: ${entry.rowCount} row(s) — ${entry.reason}`);
      if (entry.contractObligation) {
        const obligation = entry.contractObligation;
        console.log(`                the contract classifies it ${obligation.classification}/${obligation.risk},`
          + ` ${obligation.minimumPrimarySources} primary source(s)${obligation.officialOnly ? ", official only" : ""},`
          + ` roles ${obligation.requiredRoles.join("/")}. The obligation stands.`);
      }
    }
    if (reconciliation.unavailable) {
      console.log(`\nRecord-level baseline unavailable: ${reconciliation.unavailable}`);
    } else {
      console.log(`\nPlanning baseline: ${reconciliation.planningBaselineSourceDebt} source-discovery debts`
        + ` across ${reconciliation.planningBaselineRecords} records.`);
      console.log(`This tool's subset covers ${reconciliation.sectionAuditSubsetRows}`
        + ` (${Math.round(reconciliation.subsetShareOfBaseline * 100)}%). Issuer grouping does not reach:`);
      for (const entry of reconciliation.notAddressedByIssuerGrouping.slice(0, 8)) {
        console.log(`  ${entry.surfaceId}: ${entry.debt} of ${entry.records} record(s)`);
      }
    }
  }
}

export { loadPlan, recordBaseline };
