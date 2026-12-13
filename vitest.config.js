import { configDefaults, defineConfig, mergeConfig } from "vitest/config";
import process from "node:process";
import { URL, fileURLToPath } from "node:url";
import viteConfig from "./vite.config.js";

const workerPurposeFile = fileURLToPath(new URL("./worker/src/routes/catalogControlK1PilotPurpose.js", import.meta.url));

// Keep ordinary Worker unit fixtures on their unmarked profile. The raw Worker
// probes compile outside Vitest and the release build uses vite.config.js.
const ordinaryWorkerUnitProfile = {
  name: "c341-ordinary-worker-unit-profile",
  enforce: "pre",
  transform(source, id) {
    if (id !== workerPurposeFile) return;
    const declaration = /^export const C341_WORKER_PURPOSE_CORE_ID = (?:null|"[a-f0-9]{64}");$/gmu;
    if ([...source.matchAll(declaration)].length !== 1) throw new Error("Unexpected C341 Worker purpose declaration");
    return source.replace(declaration, "export const C341_WORKER_PURPOSE_CORE_ID = null;");
  },
};

// Bound CPU contention in the ordinary verification entry too.
export default mergeConfig(viteConfig, defineConfig({ plugins: [ordinaryWorkerUnitProfile], test: {
  maxWorkers: 2,
  // These bounded candidate regressions use node:test and run through their
  // governed candidate lane; Vitest must not treat their module-only imports
  // as empty suites in the general application lane.
  exclude: [...configDefaults.exclude,
    "scripts/bounded-entry.test.mjs", "scripts/bounded-executable.test.mjs",
    "scripts/bounded-native-intake.test.mjs", "scripts/bounded-offline-role.test.mjs", "scripts/bounded-selection.test.mjs",
    "scripts/bounded-scoped-compiler.test.mjs", "scripts/bounded-scoped-provenance.test.mjs",
    // These retained-history proofs require the real macOS network sandbox.
    // The supported-host CI qualification runs both; Linux must not fake it.
    ...(process.platform !== "darwin" ? [
      "scripts/rewards-semantic-evidence-v6-completion.test.mjs",
      "scripts/rewards-semantic-evidence-v6-derivation.test.mjs",
    ] : [])],
  // Hosted Linux exceeded five seconds in two process-heavy release checks.
  // Keep a finite ceiling; explicit per-test limits and assertions are unchanged.
  testTimeout: process.platform === "linux" ? 15_000 : 5_000,
  // The native Option B fixture setup takes ~28s under the full Linux lane;
  // retain a finite ceiling for hooks without changing test assertions.
  hookTimeout: process.platform === "linux" ? 60_000 : 10_000,
} }));
