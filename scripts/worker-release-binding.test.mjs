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

describe("Controller-owned Worker release binding", () => {
  it("binds the exact no-vars configuration to Wrangler keep-vars consumption", () => {
    const argv = workerPublishArgv({ mode: "publish" });
    expect(validateWorkerReleaseBinding({ configToml: config, argv })).toMatchObject({ ok: true, problems: [] });
    expect(config).not.toMatch(/^\s*\[vars\]\s*$/m);
    expect(argv.filter((value) => value === WORKER_KEEP_VARS_FLAG)).toHaveLength(1);
    expect(RELEASE_DESTINATIONS.worker.configPath).toBe(WORKER_RELEASE_CONFIG_PATH);
    expect(RELEASE_DESTINATIONS.worker.command).toContain(WORKER_KEEP_VARS_FLAG);
    expect(RELEASE_DESTINATIONS.worker.publishedPaths).toContain(WORKER_RELEASE_CONFIG_PATH);
  });

  it("pins the authenticated active identity and retained binding inventory without values", () => {
    expect(PRODUCTION_WORKER_BASELINE.worker).toMatchObject({
      versionId: "5734ee19-7784-4b29-b3ea-2450aca55561",
      etag: "3f096acd81b3d9627bba57bad47b5e2d40085eb9914bbd8197a3b5f3b42a5cd6",
    });
    expect(PRODUCTION_WORKER_BASELINE.bindings).toMatchObject({
      plainTextNameCount: 51, secretNameCount: 25, forbiddenNameCount: 0,
      d1: { binding: "DB", databaseName: "catalyst-cash-db", databaseId: "624abdaa-25bd-432a-a12b-39e2dbd7530e" },
      durableObject: { binding: "RATE_LIMITER", className: "RateLimiter" },
    });
    expect(PRODUCTION_WORKER_BASELINE.routing).toMatchObject({
      customDomain: "api.catalystcash.app", workersDev: true, previewUrls: true,
      crons: ["0 4 * * *", "17 * * * *"],
    });
    expect(releaseBindingFingerprint()).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(PRODUCTION_WORKER_BASELINE)).not.toMatch(/(?:secret[_-]?value|api[_-]?key|token[_-]?value)/i);
  });

  it("fails closed if vars, keep-vars, the pinned inventory, or a preserved resource drifts", () => {
    const cases = [
      { configToml: `${config}\n[vars]\nUNSAFE = "no"\n`, argv: workerPublishArgv({ mode: "publish" }) },
      { configToml: config, argv: workerPublishArgv({ mode: "publish" }).filter((value) => value !== WORKER_KEEP_VARS_FLAG) },
      { configToml: config.replace('database_id = "624abdaa-25bd-432a-a12b-39e2dbd7530e"', 'database_id = "different"'), argv: workerPublishArgv({ mode: "publish" }) },
      { configToml: config, argv: workerPublishArgv({ mode: "publish" }), baseline: { ...PRODUCTION_WORKER_BASELINE,
        bindings: { ...PRODUCTION_WORKER_BASELINE.bindings, plainTextNameCount: 50 } } },
    ];
    for (const value of cases) expect(validateWorkerReleaseBinding(value).ok).toBe(false);
  });

  it("requires focused coverage for every changed and added source section", () => {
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
  });
});
