// Copy only verified, referenced ancestors into a disposable test store.
// Intentionally empty/corrupt stores in negative tests never call this helper.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE, rewardsEvidenceHistoryClosure,
  importRewardsEvidenceHistory, resolveRewardsEvidenceHistoryBytes } from '../rewards-evidence-history-store.mjs';

export function seedRewardsHistoryFixture(artifactBytes, storePath) {
  const closure = rewardsEvidenceHistoryClosure({ artifactBytes,
    historyStorePaths: [DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE] });
  if (closure.error) throw new Error('TEST_HISTORY_SOURCE_REFUSED: ' + closure.error);
  for (const file of closure.files) {
    const target = path.join(storePath, file.name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(file.storePath, file.name), target);
  }
  const imported = importRewardsEvidenceHistory({ artifactBytes, storePath });
  if (JSON.stringify(imported) !== JSON.stringify(closure.ancestors)) {
    throw new Error('TEST_HISTORY_COPY_REFUSED');
  }
  return closure.ancestors;
}

// Authentic retained parent before accounted promotion, never derived by stripping v6 proof.
export function historicalV5PromotionFixture() {
  const parent = resolveRewardsEvidenceHistoryBytes({
    hash: '0d2f74651fe7fde260a9b40e7300284bc3ba2402f19e048a5f2e0d5394a2b909',
    byteLength: 3239448,
  }, { historyStorePaths: [DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE] });
  if (parent.error) throw new Error('TEST_V5_PARENT_REFUSED: ' + parent.error);
  const catalogBytes = execFileSync('git', ['cat-file', 'blob', '260e7cd22286ae48fea78b66d9cad1fc481cb68c'],
    { cwd: path.resolve(DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE, '../../..') });
  if (createHash('sha256').update(catalogBytes).digest('hex') !== '909f86ea519392f423adff9f5826c0ef00a6753aff1f8c863939e70ba7d026e5'
    || JSON.parse(parent.bytes).algorithmVersion !== 'rewards-semantic-evidence-v5') {
    throw new Error('TEST_V5_PARENT_REFUSED');
  }
  return { parentBytes: parent.bytes, catalogBytes };
}
