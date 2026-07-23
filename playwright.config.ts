import { defineConfig, devices } from "@playwright/test";

const host = "127.0.0.1";
const port = Number.parseInt(process.env.PW_TEST_PORT || "4273", 10);
const baseURL = `http://${host}:${port}`;
const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: isCI ? 2 : 0,
  reporter: isCI
    ? [["list"], ["html", { open: "never" }], ["json", { outputFile: "test-results/results.json" }]]
    : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
    launchOptions: {
      args: [
        // Hard isolation: production backend hostnames resolve to a dead local
        // port, so no E2E request can ever reach the production worker even if
        // a route stub is missing. Stubs in tests/e2e/helpers/appHarness.ts
        // intercept before this layer; anything unstubbed fails fast here.
        "--host-resolver-rules=MAP api.catalystcash.app 127.0.0.1:9, MAP catalystcash-api.portfoliopro-app.workers.dev 127.0.0.1:9",
      ],
    },
  },
  webServer: {
    command: `node ./node_modules/vite/bin/vite.js preview --host ${host} --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: process.env.PW_REUSE_SERVER === "1",
    timeout: 120000,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
