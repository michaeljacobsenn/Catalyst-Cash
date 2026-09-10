import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.js";

// The ordinary verification entry uses this configuration too. The 689-file
// suite timed out under CPU contention; two workers passed without changing
// any timeout or assertion. Keep process-heavy integration tests bounded.
export default mergeConfig(viteConfig, defineConfig({ test: { maxWorkers: 2 } }));
