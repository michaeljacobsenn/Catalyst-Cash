import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.js";

// Bound CPU contention in the ordinary verification entry too.
export default mergeConfig(viteConfig, defineConfig({ test: {
  maxWorkers: 2,
  // Hosted Linux exceeded five seconds in two process-heavy release checks.
  // Keep a finite ceiling; explicit per-test limits and assertions are unchanged.
  testTimeout: process.platform === "linux" ? 15_000 : 5_000,
} }));
