import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { workerPublishArgv } from "./release-artifact.mjs";
import { RELEASE_DESTINATIONS } from "./release-destinations.mjs";
import {
  PRODUCTION_WORKER_BASELINE,
  RELEASE_COMPATIBILITY_SURFACES,
  WORKER_KEEP_VARS_FLAG,
  WORKER_RELEASE_CONFIG_PATH,
  releaseBindingFingerprint,
  validateWorkerReleaseBinding,
} from "./worker-release-binding.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const config = fs.readFileSync(path.join(ROOT, WORKER_RELEASE_CONFIG_PATH), "utf8");
const publishArgv = workerPublishArgv({ mode: "publish" });
const STALE_FINGERPRINT = "0".repeat(64);
const UNRESOLVED_PROBLEMS = [
  "BASELINE_ACTIVE_SOURCE_PROVENANCE_UNRESOLVED",
  "BASELINE_EXACT_BINDING_INVENTORY_UNRESOLVED",
  "BASELINE_EXACT_MODULE_INVENTORY_UNRESOLVED",
];

function historicalBaselineClone(overrides = {}) {
  return {
    ...PRODUCTION_WORKER_BASELINE,
    ...overrides,
    worker: { ...PRODUCTION_WORKER_BASELINE.worker, ...overrides.worker },
    bindings: { ...PRODUCTION_WORKER_BASELINE.bindings, ...overrides.bindings },
    sourceSectionComparison: {
      ...PRODUCTION_WORKER_BASELINE.sourceSectionComparison,
      ...overrides.sourceSectionComparison,
    },
    unresolvedEvidence: {
      ...PRODUCTION_WORKER_BASELINE.unresolvedEvidence,
      ...overrides.unresolvedEvidence,
    },
  };
}

describe("Controller-owned Worker release binding", () => {
  it("keeps the no-vars configuration and Wrangler keep-vars consumption checks active while historical provenance refuses", () => {
    const result = validateWorkerReleaseBinding({ configToml: config, argv: publishArgv });
    expect(result).toMatchObject({ ok: false });
    expect(result.problems).toEqual(expect.arrayContaining(UNRESOLVED_PROBLEMS));
    expect(config).not.toMatch(/^\s*\[vars\]\s*$/m);
    expect(publishArgv.filter((value) => value === WORKER_KEEP_VARS_FLAG)).toHaveLength(1);
    expect(RELEASE_DESTINATIONS.worker.configPath).toBe(WORKER_RELEASE_CONFIG_PATH);
    expect(RELEASE_DESTINATIONS.worker.command).toContain(WORKER_KEEP_VARS_FLAG);
    expect(RELEASE_DESTINATIONS.worker.publishedPaths).toContain(WORKER_RELEASE_CONFIG_PATH);
  });

  it("retains historical identity and aggregate counts without presenting them as exact authenticated inventories", () => {
    expect(PRODUCTION_WORKER_BASELINE.worker).toMatchObject({
      versionId: "5734ee19-7784-4b29-b3ea-2450aca55561",
      etag: "3f096acd81b3d9627bba57bad47b5e2d40085eb9914bbd8197a3b5f3b42a5cd6",
    });
    expect(PRODUCTION_WORKER_BASELINE.bindings).toMatchObject({
      plainTextNameCount: 51, secretNameCount: 25, forbiddenNameCount: 0,
      d1: { binding: "DB", databaseName: "catalyst-cash-db", databaseId: "624abdaa-25bd-432a-a12b-39e2dbd7530e" },
      durableObject: { binding: "RATE_LIMITER", className: "RateLimiter" },
    });
    expect(PRODUCTION_WORKER_BASELINE.unresolvedEvidence).toEqual({
      activeVersionSource: "UNRESOLVED",
      exactBindingNameInventory: "UNRESOLVED",
      exactModuleIdentityInventory: "UNRESOLVED",
    });
    expect(PRODUCTION_WORKER_BASELINE.routing).toMatchObject({
      customDomain: "api.catalystcash.app", workersDev: true, previewUrls: true,
      crons: ["0 4 * * *", "17 * * * *"],
    });
    expect(releaseBindingFingerprint()).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(PRODUCTION_WORKER_BASELINE)).not.toMatch(/(?:secret[_-]?value|api[_-]?key|token[_-]?value)/i);
  });

  it("does not let same-count substitutions, claimed module identity, caller flags, hashes, or stale fingerprints bypass unresolved evidence", () => {
    const candidates = [
      historicalBaselineClone({
        bindings: { plainTextNameCount: 51, secretNameCount: 25, forbiddenNameCount: 0 },
      }),
      historicalBaselineClone({
        unresolvedEvidence: {
          activeVersionSource: "RESOLVED",
          exactBindingNameInventory: "RESOLVED",
          exactModuleIdentityInventory: "RESOLVED",
        },
      }),
    ];

    for (const baseline of candidates) {
      const result = validateWorkerReleaseBinding({
        configToml: config,
        argv: publishArgv,
        baseline,
        verified: true,
        baselineFingerprint: STALE_FINGERPRINT,
        moduleIdentityHash: "a".repeat(64),
      });
      expect(result.ok).toBe(false);
      expect(result.problems).toContain("BASELINE_NOT_AUTHENTICATED_PRODUCTION_RECORD");
    }
    const result = validateWorkerReleaseBinding({
      configToml: config,
      argv: publishArgv,
      verified: true,
      baselineFingerprint: STALE_FINGERPRINT,
      moduleIdentityHash: "a".repeat(64),
    });
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual(expect.arrayContaining(UNRESOLVED_PROBLEMS));
  });

  it("reports the specific vars, invocation, resource, provenance-hash, and inventory diagnostics", () => {
    const cases = [
      {
        input: { configToml: `${config}\n[vars]\nUNSAFE = "no"\n`, argv: publishArgv },
        problem: "DEPLOYMENT_CONFIG_DECLARES_VARS",
      },
      {
        input: { configToml: config, argv: publishArgv.filter((value) => value !== WORKER_KEEP_VARS_FLAG) },
        problem: "KEEP_VARS_REQUIRED_EXACTLY_ONCE",
      },
      {
        input: { configToml: config.replace('database_id = "624abdaa-25bd-432a-a12b-39e2dbd7530e"', 'database_id = "different"'), argv: publishArgv },
        problem: 'CONFIG_MISSING:database_id = "624abdaa-25bd-432a-a12b-39e2dbd7530e"',
      },
      {
        input: { configToml: config, argv: publishArgv, baseline: historicalBaselineClone({
          worker: { activeEntrypointSha256: "not-a-hash" },
        }) },
        problem: "BASELINE_PROVENANCE_HASH_INVALID",
      },
      {
        input: { configToml: config, argv: publishArgv, baseline: historicalBaselineClone({
          bindings: { plainTextNameCount: 50 },
        }) },
        problem: "BASELINE_BINDING_INVENTORY_DRIFT",
      },
    ];
    for (const { input, problem } of cases) {
      const result = validateWorkerReleaseBinding(input);
      expect(result.ok).toBe(false);
      expect(result.problems).toContain(problem);
    }
  });

  it("records the historical section-count claim as unresolved module provenance", () => {
    expect(RELEASE_COMPATIBILITY_SURFACES.retained).toHaveLength(25);
    expect(RELEASE_COMPATIBILITY_SURFACES.added).toHaveLength(12);
    expect(RELEASE_COMPATIBILITY_SURFACES.retained).toEqual(expect.arrayContaining([
      "health", "catalog-control-heartbeat", "catalog-control-status", "catalog-control-readiness",
      "catalog-control-scheduled", "catalog-route", "runtime-config",
    ]));
    expect(RELEASE_COMPATIBILITY_SURFACES.added).toEqual(expect.arrayContaining([
      "a6-authority", "a6-authority-control", "a6-authority-readiness", "a6-authority-status",
    ]));
    expect(PRODUCTION_WORKER_BASELINE.sourceSectionComparison).toEqual({
      active: 97, retained: 97, byteIdentical: 72, changed: 25, added: 12, removed: 0,
    });
    expect(PRODUCTION_WORKER_BASELINE.unresolvedEvidence.exactModuleIdentityInventory).toBe("UNRESOLVED");
  });
});
