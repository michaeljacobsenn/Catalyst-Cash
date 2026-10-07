// Historical identity inventory only. Current facts use the reviewed synthetic rebase;
// this roster confers no current catalog, acquisition, or publication authority.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { sha256Canonical } from '../catalog-maintenance-adapter-contracts.mjs';

const FIXTURE_SHA256 = '2ae509327820e7456ff9c349c311efd4382625d1e9a62d847571729e7ecf13ec';
const CURRENT_ADDITIONS = Object.freeze([
  'ROTATING_CATEGORIES\0rotating:chase-freedom-flex:2026-Q4',
  'ROTATING_CATEGORIES\0rotating:chase-freedom:2026-Q4',
]);
const SURFACES = new Set(['REWARDS_CATALOG', 'ROTATING_CATEGORIES']);
const key = row => row.surfaceId + '\0' + row.recordId;
const ordered = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const refuse = () => { throw new Error('HISTORICAL_CATALOG_INVENTORY_REFUSED'); };

export function readHistoricalPilotInventory(bytes = fs.readFileSync(new URL('../test-fixtures/historical-pilot-inventory-546d6b00.json', import.meta.url))) {
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== FIXTURE_SHA256) refuse();
  const fixture = JSON.parse(bytes);
  if (fixture.sourceCommit !== '546d6b009ebd066a9d4088788aa89e9f43c6a9d7'
    || fixture.recordCount !== 339 || fixture.records.length !== 339) refuse();
  return fixture;
}

function counts(rows) {
  const assertions = rows.flatMap(row => row.requiredAssertions);
  return {
    watchableRecordCount: rows.filter(row => row.transportEligible).length,
    sourceDiscoveryDebtCount: rows.filter(row => row.watchState === 'SOURCE_DISCOVERY_REQUIRED').length,
    evidenceDebtRecordCount: rows.filter(row => row.evidenceDebtReasonCodes.length > 0).length,
    tombstoneCount: rows.filter(row => row.tombstone).length,
    requiredAssertionCount: assertions.length,
    monetaryAssertionCount: assertions.filter(assertion => assertion.role === 'MONETARY_FACT').length,
    lifecycleAssertionCount: assertions.filter(assertion => assertion.role === 'LIFECYCLE_SOURCE').length,
    sourceCandidateCount: rows.flatMap(row => row.sourceCandidates).length,
    uniqueSourceUrlCount: new Set(rows.flatMap(row => row.sourceCandidates.map(source => source.url))).size,
  };
}

export function historicalPilotInventoryPlan(current, validatePlan) {
  validatePlan(current);
  const fixture = readHistoricalPilotInventory();
  const roster = new Set(fixture.records.map(key));
  const scoped = current.records.filter(row => SURFACES.has(row.surfaceId));
  const currentKeys = new Set(scoped.map(key));
  const additions = scoped.filter(row => !roster.has(key(row))).map(key).sort(ordered);
  const expectedAdditions = scoped.length === 339 ? [] : [...CURRENT_ADDITIONS].sort(ordered);
  if (![339, 341].includes(scoped.length) || [...roster].some(identity => !currentKeys.has(identity))
    || JSON.stringify(additions) !== JSON.stringify(expectedAdditions)) refuse();
  // The two real current rows remain in `current`. Only this explicit predecessor
  // regression projection excludes them, with an exact roster and no wildcard.
  const records = current.records.filter(row => !SURFACES.has(row.surfaceId) || roster.has(key(row)));
  const surfaceSummaries = current.surfaceSummaries.map(summary => {
    const rows = records.filter(row => row.surfaceId === summary.surfaceId), total = counts(rows);
    return { ...summary, recordDenominator: rows.length, watchableRecords: total.watchableRecordCount,
      sourceDiscoveryDebt: total.sourceDiscoveryDebtCount, evidenceDebtRecords: total.evidenceDebtRecordCount,
      requiredAssertionCount: total.requiredAssertionCount, monetaryAssertionCount: total.monetaryAssertionCount,
      lifecycleAssertionCount: total.lifecycleAssertionCount, sourceCandidateCount: total.sourceCandidateCount,
      emptyActiveFrontier: rows.length === 0 };
  });
  const { planCanonicalHash: _oldHash, ...oldBody } = current;
  const body = { ...oldBody, recordCount: records.length, counts: counts(records), surfaceSummaries, records,
    recordSetHash: sha256Canonical(records),
    sourceUrlSetHash: sha256Canonical([...new Set(records.flatMap(row => row.sourceCandidates.map(source => source.url)))].sort(ordered)) };
  const plan = { ...body, planCanonicalHash: sha256Canonical(body) };
  validatePlan(plan);
  return plan;
}
