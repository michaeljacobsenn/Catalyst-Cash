import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildCatalogRecordWatchPlan, validateCatalogRecordWatchPlan } from './catalog-record-watch-plan.mjs';
import { sha256Canonical } from './catalog-maintenance-adapter-contracts.mjs';
import { buildPilotBootstrapRecordRelease } from './freshness-pilot-bootstrap.mjs';
import { reviewedSyntheticRecordBindings } from './disposable-governed-tuple.mjs';
import { historicalPilotInventoryPlan, readHistoricalPilotInventory } from './test-helpers/historical-pilot-inventory.mjs';

const now = '2026-10-07T17:30:00.000Z';
const surfaces = new Set(['REWARDS_CATALOG', 'ROTATING_CATEGORIES']);
const scoped = plan => plan.records.filter(row => surfaces.has(row.surfaceId));
const key = row => row.surfaceId + '\0' + row.recordId;
const original = JSON.parse(fs.readFileSync(new URL('../catalog/option-b-pilot-manifest.json', import.meta.url)));
const manifest = { ...structuredClone(original), selectedRecords: reviewedSyntheticRecordBindings(original,
  { mode: 'LOCAL_SYNTHETIC_PREP', enabled: false, transport: 'SYNTHETIC_ONLY', runtimeAI: 0 }) };
let current, historical;
beforeAll(async () => {
  current = await buildCatalogRecordWatchPlan({ generatedAt: now });
  historical = historicalPilotInventoryPlan(current, validateCatalogRecordWatchPlan);
});
const bootstrap = (appPlan, pilot = manifest) => buildPilotBootstrapRecordRelease({ appPlan, manifest: pilot,
  appSnapshotCommit: 'e'.repeat(40), generatedAt: now, hashJson: sha256Canonical,
  reconciliationVersion: 'catalog-record-denominator-reconciliation-v1' });

describe('explicit predecessor inventory and separate current catalog authority', () => {
  it('retains all current 341 identities and facts while the exact predecessor regression has 339', () => {
    const before = JSON.stringify(current);
    expect(scoped(current)).toHaveLength(341);
    expect(scoped(historical)).toHaveLength(339);
    const fixture = readHistoricalPilotInventory();
    expect(scoped(historical).map(key)).toEqual(fixture.records.map(key));
    const retained = new Set(scoped(historical).map(key));
    expect(scoped(current).filter(row => !retained.has(key(row))).map(row => row.recordId)).toEqual([
      'rotating:chase-freedom-flex:2026-Q4', 'rotating:chase-freedom:2026-Q4',
    ]);
    for (const row of historical.records) expect(row).toEqual(current.records.find(record => key(record) === key(row)));
    expect(JSON.stringify(current)).toBe(before);
    expect(() => validateCatalogRecordWatchPlan(historical)).not.toThrow();
  });
  it('refuses any tampered predecessor fixture bytes', () => {
    const fixture = readHistoricalPilotInventory();
    fixture.sourceCommit = '0'.repeat(40);
    expect(() => readHistoricalPilotInventory(Buffer.from(JSON.stringify(fixture)))).toThrow('HISTORICAL_CATALOG_INVENTORY_REFUSED');
  });
  it('refuses a missing predecessor identity or any third addition even independently of closure validation', () => {
    const missing = { ...current, records: current.records.filter(row => row.recordId !== 'rewards-card:quicksilver-cash-rewards') };
    expect(() => historicalPilotInventoryPlan(missing, () => {})).toThrow('HISTORICAL_CATALOG_INVENTORY_REFUSED');
    const extra = { ...current, records: [...current.records, { ...scoped(current)[0], recordId: 'unreviewed-record' }] };
    expect(() => historicalPilotInventoryPlan(extra, () => {})).toThrow('HISTORICAL_CATALOG_INVENTORY_REFUSED');
    const partial = { ...current, records: current.records.filter(row => row.recordId !== 'rotating:chase-freedom:2026-Q4') };
    expect(() => historicalPilotInventoryPlan(partial, () => {})).toThrow('HISTORICAL_CATALOG_INVENTORY_REFUSED');
  });
  it('refuses current 341 registration under unchanged historical 339 authority', () => {
    expect(() => bootstrap(current)).toThrow(expect.objectContaining({ code: 'PILOT_RECORD_DENOMINATOR_DRIFTED' }));
    expect(original.policy.globalRecordDenominator).toBe(339);
  });
  it('requires an explicit positive integer policy denominator', () => {
    for (const denominator of [undefined, '339', 0, -1, 339.5]) {
      expect(() => bootstrap(historical, { ...manifest, policy: { ...manifest.policy, globalRecordDenominator: denominator } }))
        .toThrow(expect.objectContaining({ code: 'PILOT_RECORD_DENOMINATOR_DRIFTED' }));
    }
  });
  it('builds the explicitly historical 339 release without broadening its manifest authority', () => {
    expect(bootstrap(historical).plan.recordCount).toBe(339);
    expect(scoped(current)).toHaveLength(341);
  });
});
