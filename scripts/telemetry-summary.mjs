#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import { buildSeededDemoCategorizationBaseline } from "./categorization-baseline.mjs";

const defaultApiUrl = process.env.CATALYST_API_URL || "https://api.catalystcash.app";
const adminToken = process.env.ADMIN_TOKEN || "";
const daysArg = process.argv.find((arg) => arg.startsWith("--days="));
const outArg = process.argv.find((arg) => arg.startsWith("--out="));
const saveFlag = process.argv.includes("--save");
const days = Math.min(Math.max(Number(daysArg ? daysArg.slice(7) : process.argv[2] || 14) || 14, 1), 90);
const outputPath = outArg ? path.resolve(outArg.slice(6)) : path.resolve("docs/metrics/telemetry-summary-latest.md");

const endpoint = `${defaultApiUrl.replace(/\/$/, "")}/api/admin/telemetry-summary?days=${days}`;
const categorization = buildSeededDemoCategorizationBaseline();

function formatRate(value) {
  return value == null ? "n/a" : `${(Number(value) * 100).toFixed(1)}%`;
}

function getProgressionPaths(payload = {}) {
  if (Array.isArray(payload.progressionPaths) && payload.progressionPaths.length > 0) {
    return payload.progressionPaths;
  }
  if (Array.isArray(payload.progression) && payload.progression.length > 0) {
    return [{ id: "activation", label: "Activation", stages: payload.progression }];
  }
  return [];
}

function toMarkdown(payload = {}) {
  const lines = [
    `# Telemetry Summary`,
    ``,
    `Window: last ${payload.days} day(s)`,
    `Generated at: ${payload.generatedAt}`,
    `Status: ${payload.status || "ok"}`,
    ``,
    `## Totals`,
    ``,
    `- Funnel events: ${payload.totals?.funnelEvents ?? 0}`,
    `- Support-risk events: ${payload.totals?.supportEvents ?? 0}`,
    `- Unique devices: ${payload.totals?.uniqueDevices ?? 0}`,
    ``,
    `## Insights`,
    ``,
    ...(payload.insights?.recommendations?.length
      ? payload.insights.recommendations.map((line) => `- ${line}`)
      : [`- No insights available.`]),
    ``,
    `## Categorization Quality`,
    ``,
    `- Source: ${categorization.source}`,
    `- Hit rate: ${formatRate(categorization.hitRate)}`,
    `- Kept: ${categorization.counts.kept}`,
    `- Corrected: ${categorization.counts.corrected}`,
    `- Unassigned: ${categorization.counts.unassigned}`,
    `- Total: ${categorization.total}`,
  ];

  for (const pathSummary of getProgressionPaths(payload)) {
    lines.push(
      "",
      `## ${pathSummary.label || pathSummary.id || "Funnel"} Progression`,
      "",
      "| Stage | Unique Devices | Retained From Previous | Rate From Previous | Rate From Start |",
      "| --- | ---: | ---: | ---: | ---: |"
    );
    for (const row of pathSummary.stages || []) {
      lines.push(
        `| ${row.event} | ${row.uniqueDevices} | ${row.retainedFromPrevious ?? "n/a"} | ${formatRate(row.rateFromPrevious)} | ${formatRate(row.rateFromStart)} |`
      );
    }
  }

  if (Array.isArray(payload.support) && payload.support.length > 0) {
    lines.push("", "## Support Risks", "", "| Event | Unique Devices | Total Events |", "| --- | ---: | ---: |");
    for (const row of payload.support) {
      lines.push(`| ${row.event} | ${row.uniqueDevices} | ${row.totalEvents} |`);
    }
  }

  return `${lines.join("\n")}\n`;
}

function printCategorizationBaseline() {
  console.log("\nCategorization quality (seeded demo ledger)");
  console.table([{
    hitRate: formatRate(categorization.hitRate),
    kept: categorization.counts.kept,
    corrected: categorization.counts.corrected,
    unassigned: categorization.counts.unassigned,
    total: categorization.total,
  }]);
}

async function saveMarkdown(payload = {}) {
  if (!saveFlag && !outArg) return;
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, toMarkdown(payload), "utf8");
  console.log(`\nSaved markdown summary to ${outputPath}`);
}

if (!adminToken) {
  console.log("Local telemetry summary (ADMIN_TOKEN not set; remote funnel totals skipped)");
  printCategorizationBaseline();
  await saveMarkdown({
    days,
    generatedAt: new Date().toISOString(),
    status: "local-only",
    totals: {},
    insights: { recommendations: ["Remote funnel totals unavailable without ADMIN_TOKEN."] },
  });
  process.exit(0);
}

try {
  const response = await fetch(endpoint, {
    headers: {
      Authorization: `Bearer ${adminToken}`,
    },
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || `HTTP ${response.status}`);
  }

  console.log(`Telemetry summary for the last ${payload.days} day(s)`);
  console.log(`Generated at: ${payload.generatedAt}`);
  console.log(`Status: ${payload.status || "ok"}`);
  console.log("");
  console.table([payload.totals]);

  if (payload.insights?.recommendations?.length) {
    console.log("\nInsights");
    for (const line of payload.insights.recommendations) {
      console.log(`- ${line}`);
    }
  }

  for (const pathSummary of getProgressionPaths(payload)) {
    console.log(`\n${pathSummary.label || pathSummary.id || "Funnel"} progression`);
    console.table(
      (pathSummary.stages || []).map((row) => ({
        stage: row.event,
        uniqueDevices: row.uniqueDevices,
        retainedFromPrevious: row.retainedFromPrevious ?? "n/a",
        rateFromPrevious: formatRate(row.rateFromPrevious),
        rateFromStart: formatRate(row.rateFromStart),
      }))
    );
  }

  if (Array.isArray(payload.funnel) && payload.funnel.length > 0) {
    console.log("\nTop funnel events");
    console.table(payload.funnel);
  }

  if (Array.isArray(payload.support) && payload.support.length > 0) {
    console.log("\nSupport-risk events");
    console.table(payload.support);
  }

  printCategorizationBaseline();

  await saveMarkdown(payload);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
