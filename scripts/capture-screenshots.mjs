#!/usr/bin/env node

import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const cwd = process.cwd();
const scriptDir = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const args = {
    baseUrl: "http://localhost:5173",
    headless: true,
    pr: "",
    captureFile: "",
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--pr") {
      args.pr = argv[++i] || "";
    } else if (arg === "--capture-file") {
      args.captureFile = argv[++i] || "";
    } else if (arg === "--base-url") {
      args.baseUrl = argv[++i] || args.baseUrl;
    } else if (arg === "--headless") {
      const next = argv[i + 1];
      if (next === "false" || next === "0") {
        args.headless = false;
        i += 1;
      } else {
        args.headless = true;
      }
    } else if (arg === "--headed") {
      args.headless = false;
    } else if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return args;
}

function usage() {
  return [
    "Usage: npm run capture -- --pr <name> [--capture-file <path>] [--base-url <url>] [--headed]",
    "",
    "Example:",
    "  npm run capture -- --pr pr2-demo-transactions",
  ].join("\n");
}

function resolveCaptureFile(pr, captureFile) {
  if (captureFile) return path.resolve(cwd, captureFile);
  if (!pr) throw new Error("--pr is required when --capture-file is not provided");
  const defaultPath = path.join(scriptDir, "captures", `${pr}.json`);
  if (!existsSync(defaultPath)) {
    throw new Error(`No capture file found at ${defaultPath}. Pass --capture-file explicitly.`);
  }
  return defaultPath;
}

function toAbsoluteUrl(baseUrl, url = "/") {
  return new URL(url, baseUrl).toString();
}

async function waitForServer(baseUrl, timeoutMs = 30_000) {
  const startedAt = Date.now();
  let lastError = "";

  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(baseUrl, { method: "GET" });
      if (response.ok || response.status < 500) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`Timed out waiting for dev server at ${baseUrl}: ${lastError || "no response"}`);
}

async function settle(page) {
  await page.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.waitForTimeout(200);
}

function normalizeDispatchDetail(action) {
  if (
    action.name === "switch-portfolio-view" &&
    action.detail &&
    typeof action.detail === "object" &&
    typeof action.detail.view === "string"
  ) {
    return action.detail.view;
  }
  return action.detail;
}

async function runAction(page, action, baseUrl) {
  const timeout = Number(action.timeout || 10_000);
  try {
    if (action.type === "navigate") {
      if (!action.url) throw new Error("navigate action requires url");
      await page.goto(toAbsoluteUrl(baseUrl, action.url), { waitUntil: "domcontentloaded" });
      await settle(page);
      return;
    }

    if (action.type === "click") {
      if (!action.selector) throw new Error("click action requires selector");
      const locator = page.locator(action.selector).first();
      await locator.waitFor({ state: "visible", timeout });
      await locator.click({ timeout });
      await settle(page);
      return;
    }

    if (action.type === "select") {
      if (!action.selector) throw new Error("select action requires selector");
      if (typeof action.value !== "string") throw new Error("select action requires string value");
      const locator = page.locator(action.selector).first();
      await locator.waitFor({ state: "visible", timeout });
      await locator.selectOption(action.value, { timeout });
      await settle(page);
      return;
    }

    if (action.type === "setTheme") {
      if (action.theme !== "light" && action.theme !== "dark") {
        throw new Error('setTheme action requires theme "light" or "dark"');
      }
      await page.evaluate((theme) => {
        window.localStorage.setItem("theme-mode", JSON.stringify(theme));
        window.localStorage.setItem("CapacitorStorage.theme-mode", JSON.stringify(theme));
      }, action.theme);
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector(`html[data-theme="${action.theme}"]`, { timeout });
      await settle(page);
      return;
    }

    if (action.type === "dispatchEvent") {
      if (!action.name) throw new Error("dispatchEvent action requires name");
      const detail = normalizeDispatchDetail(action);
      await page.evaluate(
        ({ name, eventDetail }) => {
          window.dispatchEvent(new CustomEvent(name, { detail: eventDetail }));
        },
        { name: action.name, eventDetail: detail },
      );
      await settle(page);
      return;
    }

    if (action.type === "wait") {
      await page.waitForTimeout(Number(action.ms || 0));
      return;
    }

    if (action.type === "waitForSelector") {
      if (!action.selector) throw new Error("waitForSelector action requires selector");
      await page.waitForSelector(action.selector, { timeout });
      await settle(page);
      return;
    }

    throw new Error(`Unsupported preAction type: ${action.type}`);
  } catch (error) {
    if (action.optional) return;
    throw error;
  }
}

async function runCapture(page, capture, baseUrl, outputDir) {
  if (!capture.name) throw new Error("Capture entry is missing name");
  if (capture.viewport) {
    await page.setViewportSize(capture.viewport);
  }
  await page.goto(toAbsoluteUrl(baseUrl, capture.url || "/"), { waitUntil: "domcontentloaded" });
  await settle(page);

  for (const action of capture.preActions || []) {
    await runAction(page, action, baseUrl);
  }

  if (capture.waitForSelector) {
    await page.waitForSelector(capture.waitForSelector, { timeout: Number(capture.timeout || 15_000) });
  }
  await settle(page);

  const outputPath = path.join(outputDir, `${capture.name}.png`);
  await page.screenshot({ path: outputPath, fullPage: Boolean(capture.fullPage) });
  return outputPath;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(usage());
    return;
  }

  const captureFile = resolveCaptureFile(args.pr, args.captureFile);
  const config = JSON.parse(await readFile(captureFile, "utf8"));
  if (!Array.isArray(config.captures)) {
    throw new Error(`Capture file ${captureFile} must contain a captures array`);
  }

  const prName = args.pr || path.basename(captureFile, path.extname(captureFile));
  const outputDir = path.join(cwd, "screenshots", prName);
  await mkdir(outputDir, { recursive: true });

  console.log(`Waiting for ${args.baseUrl}...`);
  await waitForServer(args.baseUrl);

  const browser = await chromium.launch({ headless: args.headless });
  const context = await browser.newContext({ baseURL: args.baseUrl });
  await context.addInitScript(() => {
    if (!window.localStorage.getItem("onboarding-complete")) {
      window.localStorage.setItem("onboarding-complete", JSON.stringify(true));
    }
    if (!window.localStorage.getItem("CapacitorStorage.onboarding-complete")) {
      window.localStorage.setItem("CapacitorStorage.onboarding-complete", JSON.stringify(true));
    }
    if (!window.localStorage.getItem("ai-consent-accepted")) {
      window.localStorage.setItem("ai-consent-accepted", JSON.stringify(true));
    }
    if (!window.localStorage.getItem("CapacitorStorage.ai-consent-accepted")) {
      window.localStorage.setItem("CapacitorStorage.ai-consent-accepted", JSON.stringify(true));
    }
  });
  const page = await context.newPage();
  const failures = [];

  try {
    for (const capture of config.captures) {
      try {
        const outputPath = await runCapture(page, capture, args.baseUrl, outputDir);
        console.log(`✓ ${capture.name} -> ${path.relative(cwd, outputPath)}`);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        failures.push({ name: capture.name || "(unnamed)", reason });
        console.error(`✗ ${capture.name || "(unnamed)"} — ${reason}`);
      }
    }
  } finally {
    await context.close();
    await browser.close();
  }

  if (failures.length > 0) {
    console.error(`\n${failures.length} capture${failures.length === 1 ? "" : "s"} failed:`);
    for (const failure of failures) {
      console.error(`- ${failure.name}: ${failure.reason}`);
    }
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
