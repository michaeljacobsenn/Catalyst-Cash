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
  bindingInventoryFingerprint,
  releaseBindingFingerprint,
  validateWorkerReleaseBinding,
} from "./worker-release-binding.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const config = fs.readFileSync(path.join(ROOT, WORKER_RELEASE_CONFIG_PATH), "utf8");
const publishArgv = workerPublishArgv({ mode: "publish" });
const STALE_FINGERPRINT = "0".repeat(64);
const UNRESOLVED_PROBLEMS = [
  "BASELINE_ACTIVE_SOURCE_PROVENANCE_UNRESOLVED",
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

function bindingMutation(mutator) {
  const bindings = {
    ...PRODUCTION_WORKER_BASELINE.bindings,
    plainTextNames: [...PRODUCTION_WORKER_BASELINE.bindings.plainTextNames],
    secretNames: [...PRODUCTION_WORKER_BASELINE.bindings.secretNames],
    versionMetadataNames: [...PRODUCTION_WORKER_BASELINE.bindings.versionMetadataNames],
    d1: { ...PRODUCTION_WORKER_BASELINE.bindings.d1 },
    durableObject: { ...PRODUCTION_WORKER_BASELINE.bindings.durableObject },
  };
  mutator(bindings);
  return bindings;
}

describe("Controller-owned Worker release binding", () => {
  it("keeps the no-vars configuration and Wrangler keep-vars consumption checks active while source and module provenance refuse", () => {
    // The September 15 record is rejected history: refused by identity, its findings kept.
    const result = validateWorkerReleaseBinding({ configToml: config, argv: publishArgv, baseline: PRODUCTION_WORKER_BASELINE });
    expect(result).toMatchObject({ ok: false });
    expect(result.problems).toEqual(["BASELINE_HISTORICAL_REJECTED", ...UNRESOLVED_PROBLEMS]);
    expect(result.problems).not.toContain("BASELINE_EXACT_BINDING_INVENTORY_UNRESOLVED");
    expect(config).not.toMatch(/^\s*\[vars\]\s*$/m);
    expect(publishArgv.filter((value) => value === WORKER_KEEP_VARS_FLAG)).toHaveLength(1);
    expect(RELEASE_DESTINATIONS.worker.configPath).toBe(WORKER_RELEASE_CONFIG_PATH);
    expect(RELEASE_DESTINATIONS.worker.command).toContain(WORKER_KEEP_VARS_FLAG);
    expect(RELEASE_DESTINATIONS.worker.publishedPaths).toContain(WORKER_RELEASE_CONFIG_PATH);
  });

  it("records authenticated name/type attribution without presenting it as cryptographic source proof", () => {
    expect(PRODUCTION_WORKER_BASELINE.worker).toMatchObject({
      deploymentId: "873fcf49-3ce5-467c-a9ac-ec83c6858759",
      versionId: "5734ee19-7784-4b29-b3ea-2450aca55561",
      etag: "3f096acd81b3d9627bba57bad47b5e2d40085eb9914bbd8197a3b5f3b42a5cd6",
    });
    expect(PRODUCTION_WORKER_BASELINE.bindings).toMatchObject({
      plainTextNameCount: 51, secretNameCount: 25, versionMetadataNameCount: 1, forbiddenNameCount: 0,
      d1: { binding: "DB", type: "d1", databaseName: "catalyst-cash-db", databaseId: "624abdaa-25bd-432a-a12b-39e2dbd7530e" },
      durableObject: { binding: "RATE_LIMITER", type: "durable_object_namespace", className: "RateLimiter" },
      versionMetadataNames: ["CF_VERSION_METADATA"],
    });
    expect(PRODUCTION_WORKER_BASELINE.bindings.plainTextNames).toHaveLength(51);
    expect(PRODUCTION_WORKER_BASELINE.bindings.secretNames).toHaveLength(25);
    expect(PRODUCTION_WORKER_BASELINE.bindings.plainTextNames).toEqual(
      [...PRODUCTION_WORKER_BASELINE.bindings.plainTextNames].sort()
    );
    expect(PRODUCTION_WORKER_BASELINE.bindings.secretNames).toEqual(
      [...PRODUCTION_WORKER_BASELINE.bindings.secretNames].sort()
    );
    expect(bindingInventoryFingerprint(PRODUCTION_WORKER_BASELINE.bindings))
      .toBe(PRODUCTION_WORKER_BASELINE.bindings.exactNameTypeFingerprint);
    expect(PRODUCTION_WORKER_BASELINE.bindings.observation).toMatchObject({
      provenance: "authenticated-read-only-wrangler-versions-view",
      beforeAndAfterReads: 2,
      versionCoveragePercent: 100,
    });
    expect(PRODUCTION_WORKER_BASELINE.bindings.observation.limitation).toMatch(/not cryptographic active-source proof/);
    expect(PRODUCTION_WORKER_BASELINE.unresolvedEvidence).toEqual({
      activeVersionSource: "UNRESOLVED",
      exactBindingNameInventory: "RESOLVED",
      exactModuleIdentityInventory: "UNRESOLVED",
    });
    expect(PRODUCTION_WORKER_BASELINE.routing).toMatchObject({
      customDomain: "api.catalystcash.app", workersDev: true, previewUrls: true,
      crons: ["0 4 * * *", "17 * * * *"],
    });
    expect(releaseBindingFingerprint()).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(PRODUCTION_WORKER_BASELINE)).not.toMatch(/(?:secret[_-]?value|token[_-]?value)/i);
  });

  it("freezes nested binding evidence so attempted mutations cannot change its fingerprints", () => {
    const { bindings } = PRODUCTION_WORKER_BASELINE;
    const inventoryFingerprint = bindingInventoryFingerprint(bindings);
    const baselineFingerprint = releaseBindingFingerprint();
    const inventory = {
      plainTextNames: [...bindings.plainTextNames],
      secretNames: [...bindings.secretNames],
      versionMetadataNames: [...bindings.versionMetadataNames],
      d1: { ...bindings.d1 },
      durableObject: { ...bindings.durableObject },
    };
    const mutations = [
      () => bindings.plainTextNames.push("UNEXPECTED_BINDING"),
      () => { bindings.secretNames[0] = "REPLACED_SECRET"; },
      () => bindings.versionMetadataNames.pop(),
      () => { bindings.d1.type = "durable_object_namespace"; },
      () => { bindings.durableObject.className = "ReplacedLimiter"; },
    ];

    for (const value of [
      bindings.plainTextNames, bindings.secretNames, bindings.versionMetadataNames,
      bindings.d1, bindings.durableObject,
    ]) expect(Object.isFrozen(value)).toBe(true);
    for (const mutate of mutations) expect(mutate).toThrow(TypeError);
    expect(bindings.plainTextNames).toEqual(inventory.plainTextNames);
    expect(bindings.secretNames).toEqual(inventory.secretNames);
    expect(bindings.versionMetadataNames).toEqual(inventory.versionMetadataNames);
    expect(bindings.d1).toEqual(inventory.d1);
    expect(bindings.durableObject).toEqual(inventory.durableObject);
    expect(bindingInventoryFingerprint(bindings)).toBe(inventoryFingerprint);
    expect(releaseBindingFingerprint()).toBe(baselineFingerprint);
  });

  it("rejects every exact name/type inventory mutation even when aggregate counts could be preserved", () => {
    const expectedFingerprint = PRODUCTION_WORKER_BASELINE.bindings.exactNameTypeFingerprint;
    const mutations = [
      ["same-count substitution", (bindings) => {
        bindings.plainTextNames.splice(bindings.plainTextNames.indexOf("GATING_MODE"), 1, "GATING_MODE_REPLACED");
      }],
      ["deletion", (bindings) => {
        bindings.secretNames.splice(bindings.secretNames.indexOf("OPENAI_API_KEY"), 1);
        bindings.secretNameCount -= 1;
      }],
      ["addition", (bindings) => {
        bindings.plainTextNames.push("UNEXPECTED_BINDING");
        bindings.plainTextNameCount += 1;
      }],
      ["rename", (bindings) => {
        bindings.versionMetadataNames.splice(0, 1, "CF_VERSION_METADATA_RENAMED");
      }],
      ["type swap", (bindings) => {
        bindings.durableObject.type = "d1";
      }],
    ];

    for (const [label, mutate] of mutations) {
      const bindings = bindingMutation(mutate);
      expect(bindingInventoryFingerprint(bindings), label).not.toBe(expectedFingerprint);
      const result = validateWorkerReleaseBinding({
        configToml: config,
        argv: publishArgv,
        baseline: historicalBaselineClone({ bindings }),
      });
      expect(result.ok, label).toBe(false);
      expect(result.problems, label).toContain("BASELINE_BINDING_INVENTORY_DRIFT");
      expect(result.problems, label).toContain("BASELINE_NOT_AUTHENTICATED_PRODUCTION_RECORD");
    }
  });

  it("does not let caller flags, hashes, stale fingerprints, or claimed resolved evidence bypass hard stops", () => {
    const candidates = [
      historicalBaselineClone({
        unresolvedEvidence: {
          activeVersionSource: "RESOLVED",
          exactBindingNameInventory: "RESOLVED",
          exactModuleIdentityInventory: "RESOLVED",
        },
      }),
      historicalBaselineClone({
        bindings: bindingMutation((bindings) => {
          bindings.plainTextNames.splice(bindings.plainTextNames.indexOf("GATING_MODE"), 1, "GATING_MODE_REPLACED");
        }),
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
    const flags = { verified: true, baselineFingerprint: STALE_FINGERPRINT, moduleIdentityHash: "a".repeat(64) };
    const historical = validateWorkerReleaseBinding({ configToml: config, argv: publishArgv, baseline: PRODUCTION_WORKER_BASELINE, ...flags });
    expect(historical.ok).toBe(false);
    expect(historical.problems).toEqual(["BASELINE_HISTORICAL_REJECTED", ...UNRESOLVED_PROBLEMS]);
    // The accepted successor's result does not move with caller flags either.
    expect(validateWorkerReleaseBinding({ configToml: config, argv: publishArgv, ...flags }))
      .toEqual(validateWorkerReleaseBinding({ configToml: config, argv: publishArgv }));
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
          bindings: bindingMutation((bindings) => {
            bindings.plainTextNames.pop();
            bindings.plainTextNameCount -= 1;
          }),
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
