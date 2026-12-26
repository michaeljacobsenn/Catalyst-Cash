import { configDefaults, defineConfig, mergeConfig } from "vitest/config";
import process from "node:process";
import viteConfig from "./vite.config.js";

// Bound CPU contention in the ordinary verification entry too.
export default mergeConfig(viteConfig, defineConfig({ test: {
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
  // Hosted macOS did the same in December 2026: every step of two runs, npm ci
  // included, was slower than in November, and seven such proofs reached 4.7-5.6s.
  // Keep a finite ceiling; explicit per-test limits and assertions are unchanged.
  testTimeout: process.platform === "linux" ? 15_000 : 10_000,
  // The native Option B fixture setup takes ~28s under the full Linux lane;
  // retain a finite ceiling for hooks without changing test assertions.
  hookTimeout: process.platform === "linux" ? 60_000 : 10_000,
} }));
