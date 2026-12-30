// Splits verification work across machines without ever dropping any of it.
//
// Every plan is computed from the complete discovered file list. The recorded
// weights only balance time: a new, renamed or unknown file still lands in
// exactly one shard with a default weight.
import fs from "node:fs";

// The workflow matrices must list exactly these shard numbers; verify-gate.mjs
// also refuses a run whose receipts do not cover all of them.
export const UNIT_SHARD_COUNT = 6;
export const KERNEL_SHARD_COUNT = 2;

export const SHARD_WEIGHTS = Object.freeze(
  JSON.parse(fs.readFileSync(new URL("./verify-shard-weights.json", import.meta.url), "utf8")),
);

const DEFAULT_WEIGHT_SECONDS = 1;

export function assertExactCover(expectedFiles, groups, label) {
  const expected = [...expectedFiles].sort();
  const actual = groups.flat().sort();
  const seen = new Set(actual);
  const wanted = new Set(expected);
  const missing = expected.filter((file) => !seen.has(file));
  const unknown = [...seen].filter((file) => !wanted.has(file));
  const repeated = [...new Set(actual.filter((file, index) => file === actual[index - 1]))];
  if (expected.length === 0) throw new Error(`${label}: no files were discovered`);
  if (wanted.size !== expected.length) throw new Error(`${label}: discovery listed a file twice`);
  if (missing.length || unknown.length || repeated.length) {
    throw new Error(`${label}: every file must run exactly once; ${JSON.stringify({ missing, unknown, repeated })}`);
  }
}

// Vitest selects files by substring, so naming "src/a.test.js" would also run
// "worker/src/a.test.js". Such files travel together instead of running twice.
function filterClusters(files) {
  const clusters = [];
  for (const file of [...files].sort((a, b) => a.length - b.length || (a < b ? -1 : 1))) {
    const lower = file.toLowerCase();
    const home = clusters.find((cluster) => cluster.some((other) => lower.includes(other.toLowerCase())));
    if (home) home.push(file);
    else clusters.push([file]);
  }
  return clusters;
}

export function planShards(files, count, { weights = {}, cost = (_file, seconds) => seconds } = {}) {
  if (!Number.isInteger(count) || count < 1) throw new Error(`Invalid shard count: ${count}`);
  const costOf = (file) => cost(file, weights[file] ?? DEFAULT_WEIGHT_SECONDS);
  const clusters = filterClusters(files)
    .map((members) => ({ members, cost: members.reduce((sum, file) => sum + costOf(file), 0) }))
    .sort((a, b) => b.cost - a.cost || (a.members[0] < b.members[0] ? -1 : 1));
  const shards = Array.from({ length: count }, () => ({ files: [], cost: 0 }));
  for (const cluster of clusters) {
    const lightest = shards.reduce((best, shard) => (shard.cost < best.cost ? shard : best));
    lightest.files.push(...cluster.members);
    lightest.cost += cluster.cost;
  }
  const plan = shards.map((shard) => shard.files.sort());
  assertExactCover(files, plan, "Shard plan");
  if (plan.some((shard) => shard.length === 0)) throw new Error("Shard plan: a shard would run nothing");
  return plan;
}

export function parseShard(value, count) {
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(value ?? "");
  if (!match || Number(match[2]) !== count || Number(match[1]) > count) {
    throw new Error(`Invalid shard ${JSON.stringify(value)}; expected 1/${count} to ${count}/${count}`);
  }
  return Number(match[1]);
}

// A receipt states what one part actually ran. It is bound to the commit and
// workflow run, so the gate cannot accept one from anywhere else.
export function writeReceipt(file, body, env = process.env) {
  fs.writeFileSync(file, JSON.stringify({
    schemaVersion: 1, commit: env.GITHUB_SHA ?? null, runId: env.GITHUB_RUN_ID ?? null, ...body,
  }, null, 2) + "\n", { flag: "wx" });
}
