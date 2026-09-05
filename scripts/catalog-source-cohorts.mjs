#!/usr/bin/env node
// Offline planning for F5 source acquisition.
//
// The expensive way to close source debt is one browse per row. The cheap way
// is to notice that most rows lacking a source belong to a handful of issuers,
// and that one authoritative capture per issuer can bind many of them. This
// works out which those are, entirely from what the repository already knows.
//
// It acquires nothing. No network, no writes: it reads the catalog and the
// coverage baseline and reports what a batch would cost and cover. Deciding to
// fetch anything is a separate grant.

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
        reason: `the section is audited for source evidence but declares`
          + ` evidence.source.mode ${JSON.stringify(mode)}, so every row is in debt by`
          + " construction; declaring the field is a contract change, not a capture",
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
    // How much of the debt the ten best captures would reach, which is what
    // sizes a first batch.
    rowsInTopTenCaptures: attributed.slice(0, 10).reduce((total, cohort) => total + cohort.sharedCaptureRows, 0),
    structuralDebt: structural,
    cohorts: planned,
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
  return planSourceCohorts({ sections, issuerIndex: buildIssuerIndex(picker) });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const plan = loadPlan();
  if (process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
  } else {
    console.log(`Source debt: ${plan.debtRowCount} row(s) across ${plan.cohortCount} cohort(s)`);
    console.log(`Attributable to an issuer: ${plan.attributedRows} row(s) in ${plan.attributedCohorts} cohort(s)`);
    console.log(`Needing per-row research: ${plan.unattributedRows} row(s)`);
    console.log(`Ten best captures would reach: ${plan.rowsInTopTenCaptures} row(s)\n`);
    for (const cohort of plan.cohorts.filter((entry) => entry.issuer).slice(0, 15)) {
      const hosts = cohort.knownHosts.slice(0, 2).map((entry) => `${entry.host} (${entry.rows})`).join(", ");
      console.log(`  tier ${cohort.tier}  ${cohort.sectionId}  ${cohort.issuer}: ${cohort.sharedCaptureRows} row(s)`
        + `, ${cohort.alreadyCovered} already sourced${hosts ? ` via ${hosts}` : ""}`);
    }
    for (const entry of plan.structuralDebt) {
      console.log(`\n  STRUCTURAL  ${entry.sectionId}: ${entry.rowCount} row(s) — ${entry.reason}`);
    }
  }
}

export { loadPlan };
