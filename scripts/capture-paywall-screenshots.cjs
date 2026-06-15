#!/usr/bin/env node

const http = require("node:http");
const { spawn, spawnSync } = require("node:child_process");

const port = process.env.PW_TEST_PORT || "5173";
const baseUrl = `http://127.0.0.1:${port}`;
const env = {
  ...process.env,
  PAYWALL_SCREENSHOT_DIR: process.env.PAYWALL_SCREENSHOT_DIR || "test-results/app-review-paywall",
  PW_REUSE_SERVER: "1",
  PW_TEST_PORT: port,
};

function waitForServer(url, server, timeoutMs = 30000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    server.once("exit", (code, signal) => {
      fail(new Error(`Vite server exited before ${url} was reachable (code ${code ?? "null"}, signal ${signal ?? "null"}).`));
    });
    const poll = () => {
      if (settled) return;
      const request = http.get(url, (response) => {
        response.resume();
        if (settled) return;
        settled = true;
        resolve();
      });
      request.on("error", () => {
        if (Date.now() - started > timeoutMs) {
          fail(new Error(`Timed out waiting for ${url}`));
          return;
        }
        setTimeout(poll, 250);
      });
    };
    poll();
  });
}

async function main() {
  const server = spawn(
    process.execPath,
    ["./node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", port],
    {
      cwd: process.cwd(),
      env,
      stdio: ["ignore", "pipe", "pipe"],
    }
  );

  server.stdout.on("data", (chunk) => process.stdout.write(chunk));
  server.stderr.on("data", (chunk) => process.stderr.write(chunk));

  try {
    await waitForServer(baseUrl, server);
    const result = spawnSync(
      process.execPath,
      ["scripts/run-e2e.cjs", "tests/e2e/paywall-screenshots.spec.ts"],
      {
        cwd: process.cwd(),
        env,
        stdio: "inherit",
      }
    );

    if (result.error) {
      console.error(result.error);
      process.exitCode = 1;
      return;
    }

    process.exitCode = result.status ?? 1;
  } finally {
    server.kill("SIGTERM");
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
