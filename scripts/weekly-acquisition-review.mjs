#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import {
  AMPLITUDE_DATE_FLOOR,
  DEFAULT_EXPERIMENT_START,
  addDays,
  available,
  evaluateKillCriteria,
  formatMetric,
  isAvailable,
  markdownSafe,
  parseIsoDate,
  recommendOneChange,
  toIsoDate,
  trailingCompletedWeek,
  unavailable,
  weekFromEnding,
} from "./lib/weekly-acquisition-core.mjs";

const execFile = promisify(execFileCallback);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEMAND_LOG_PATH = path.join(ROOT, "docs/metrics/demand-log.md");
const AMPLITUDE_PROJECT_ID = "824118";
const AMPLITUDE_EVENTS = [
  "app_opened",
  "setup_started",
  "setup_completed",
  "first_audit_completed",
  "first_qualifying_proof",
  "paywall_viewed",
  "trial_started",
  "pro_unlocked",
  "bank_connected",
];

const HELP = `Usage: npm run acq:review -- [options]

The default window is the last completed Monday-Sunday week in America/New_York.

Options:
  --as-of=YYYY-MM-DD                 Override today's date for week math/report name
  --week-ending=YYYY-MM-DD           Review the week ending on this Sunday
  --experiment-start=YYYY-MM-DD      Default: ${DEFAULT_EXPERIMENT_START}
  --asa-spend=NUMBER                 Manual Apple Search Ads spend in USD
  --asa-installs=INTEGER             Manual attributed ASA installs
  --attributable-installs=INTEGER    Manual all-channel attributable installs
  --clean-installs=INTEGER           Manual clean installs for Day 60/90
  --repeatable-growth=true|false     Manual week-over-week channel-growth verdict
  --growth-channel=NAME              Channel supporting repeatable-growth=true
  --organic-paid-conversions=INTEGER Manual organic paid conversions for Day 90
  --dry-run                          Read sources and print, but do not write docs
  --help

Equivalent environment variables:
  ACQ_AS_OF, ACQ_WEEK_ENDING, ACQ_EXPERIMENT_START_DATE, ASA_SPEND,
  ASA_INSTALLS, ACQ_ATTRIBUTABLE_INSTALLS, ACQ_CLEAN_INSTALLS,
  ACQ_REPEATABLE_GROWTH, ACQ_GROWTH_CHANNEL, ACQ_ORGANIC_PAID_CONVERSIONS.

Read-only API credentials:
  REVENUECAT_SECRET_KEY              RevenueCat v2 read-only key
  REVENUECAT_PROJECT_ID              Optional when the key can resolve one project
  AMPLITUDE_API_KEY                  Dashboard API key for project ${AMPLITUDE_PROJECT_ID}
  AMPLITUDE_SECRET_KEY               Dashboard API secret for project ${AMPLITUDE_PROJECT_ID}
  CLOUDFLARE_API_TOKEN               Token scoped to Account / D1 Read
`;

function easternToday() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function parseArgs(argv) {
  const options = {};
  const valueFlags = new Set([
    "as-of",
    "week-ending",
    "experiment-start",
    "asa-spend",
    "asa-installs",
    "attributable-installs",
    "clean-installs",
    "repeatable-growth",
    "growth-channel",
    "organic-paid-conversions",
  ]);

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--dry-run") {
      options.dryRun = true;
      continue;
    }
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);

    const separator = arg.indexOf("=");
    const name = arg.slice(2, separator === -1 ? undefined : separator);
    if (!valueFlags.has(name)) throw new Error(`Unknown option: --${name}`);
    const value = separator === -1 ? argv[++index] : arg.slice(separator + 1);
    if (value == null || value === "") throw new Error(`--${name} requires a value`);
    options[name] = value;
  }
  return options;
}

function readOption(options, flag, envName, fallback = "") {
  const value = options[flag] ?? process.env[envName];
  return value == null || value === "" ? fallback : value;
}

function nonnegativeNumber(value, label, { integer = false } = {}) {
  if (value === "" || value == null) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || (integer && !Number.isInteger(parsed))) {
    throw new Error(`${label} must be a nonnegative ${integer ? "integer" : "number"}`);
  }
  return parsed;
}

function optionalBoolean(value, label) {
  if (value === "" || value == null) return null;
  if (String(value).toLowerCase() === "true") return true;
  if (String(value).toLowerCase() === "false") return false;
  throw new Error(`${label} must be true or false`);
}

function manualMetric(value, label) {
  return value == null ? unavailable(`${label} was not supplied`, "manual input") : available(value, "manual input", "manual");
}

function unavailableSet(reason, source, keys) {
  return Object.fromEntries(keys.map((key) => [key, unavailable(reason, source)]));
}

function compactError(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 240);
}

async function fetchJson(url, options, label) {
  const response = await fetch(url, options);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = payload?.message || payload?.error?.message || payload?.error || `HTTP ${response.status}`;
    throw new Error(`${label}: ${detail}`);
  }
  return payload;
}

function flattenNumbers(value, prefix = "", output = []) {
  if (typeof value === "number" && Number.isFinite(value)) {
    output.push({ path: prefix.toLowerCase(), value });
    return output;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => flattenNumbers(item, `${prefix}.${index}`, output));
    return output;
  }
  if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      flattenNumbers(item, prefix ? `${prefix}.${key}` : key, output);
    }
  }
  return output;
}

export function chartTotal(payload, terms, label) {
  const numbers = flattenNumbers(payload?.summary);
  const totalNumbers = numbers.filter((item) => item.path.includes("total"));
  const pool = totalNumbers.length ? totalNumbers : numbers;
  const matches = pool.filter((item) => terms.some((term) => item.path.includes(term)));
  const candidates = matches.length ? matches : pool;
  const uniqueValues = [...new Set(candidates.map((item) => item.value))];
  if (uniqueValues.length !== 1) {
    throw new Error(`${label}: RevenueCat returned an unrecognized aggregate shape`);
  }
  return uniqueValues[0];
}

async function resolveRevenueCatProject(secretKey) {
  if (process.env.REVENUECAT_PROJECT_ID) return process.env.REVENUECAT_PROJECT_ID;
  const payload = await fetchJson(
    "https://api.revenuecat.com/v2/projects?limit=100",
    { headers: { Authorization: `Bearer ${secretKey}` } },
    "RevenueCat projects"
  );
  const projects = Array.isArray(payload?.items) ? payload.items : [];
  if (projects.length === 1) return projects[0].id;
  const matches = projects.filter((project) => /catalyst\s*cash/i.test(String(project?.name || "")));
  if (matches.length === 1) return matches[0].id;
  throw new Error("set REVENUECAT_PROJECT_ID because the API key does not resolve exactly one Catalyst Cash project");
}

async function revenueCatChart(secretKey, projectId, chartName, week, terms, label) {
  const url = new URL(`https://api.revenuecat.com/v2/projects/${encodeURIComponent(projectId)}/charts/${chartName}`);
  url.searchParams.set("start_date", week.start);
  url.searchParams.set("end_date", week.end);
  url.searchParams.set("aggregate", "total");
  url.searchParams.set("currency", "USD");
  url.searchParams.set("expand_periods", "false");
  const payload = await fetchJson(
    url,
    { headers: { Authorization: `Bearer ${secretKey}` } },
    label
  );
  return chartTotal(payload, terms, label);
}

export async function fetchRevenueCat(week) {
  const keys = ["activeDelta", "newCustomers", "transactions", "revenue"];
  const secretKey = process.env.REVENUECAT_SECRET_KEY;
  if (!secretKey) return unavailableSet("REVENUECAT_SECRET_KEY is missing", "RevenueCat API v2", keys);

  let projectId;
  try {
    projectId = await resolveRevenueCatProject(secretKey);
  } catch (error) {
    return unavailableSet(compactError(error), "RevenueCat API v2", keys);
  }

  const source = `RevenueCat API v2 project ${projectId}, ${week.start}..${week.end}`;
  const result = {};
  const reads = [
    ["activeDelta", () => revenueCatChart(secretKey, projectId, "actives_movement", week, ["delta", "movement", "active"], "RevenueCat active-sub delta")],
    ["newCustomers", () => revenueCatChart(secretKey, projectId, "customers_new", week, ["customer", "new"], "RevenueCat new customers")],
    ["transactions", () => revenueCatChart(secretKey, projectId, "revenue", week, ["transaction"], "RevenueCat transactions")],
  ];

  for (const [key, read] of reads) {
    try {
      result[key] = available(await read(), source);
    } catch (error) {
      result[key] = unavailable(compactError(error), source);
    }
  }

  try {
    const url = new URL(`https://api.revenuecat.com/v2/projects/${encodeURIComponent(projectId)}/metrics/revenue`);
    url.searchParams.set("start_date", week.start);
    url.searchParams.set("end_date", week.end);
    url.searchParams.set("currency", "USD");
    url.searchParams.set("revenue_type", "revenue");
    const payload = await fetchJson(
      url,
      { headers: { Authorization: `Bearer ${secretKey}` } },
      "RevenueCat revenue"
    );
    if (!Number.isFinite(Number(payload?.value))) throw new Error("RevenueCat revenue: value missing");
    result.revenue = available(Number(payload.value), source);
  } catch (error) {
    result.revenue = unavailable(compactError(error), source);
  }

  return result;
}

export function amplitudeCollapsedValue(payload, event) {
  const values = [];
  const visit = (value) => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (value && typeof value === "object") {
      if (Number.isFinite(Number(value.value))) values.push(Number(value.value));
      else Object.values(value).forEach(visit);
    }
  };
  visit(payload?.data?.seriesCollapsed);
  const unique = [...new Set(values)];
  if (unique.length !== 1) throw new Error(`${event}: Amplitude returned an unrecognized uniques shape`);
  return unique[0];
}

export async function fetchAmplitude(week) {
  const apiKey = process.env.AMPLITUDE_API_KEY;
  const secretKey = process.env.AMPLITUDE_SECRET_KEY;
  if (!apiKey || !secretKey) {
    return unavailableSet(
      `${!apiKey ? "AMPLITUDE_API_KEY" : "AMPLITUDE_SECRET_KEY"} is missing`,
      `Amplitude Dashboard API project ${AMPLITUDE_PROJECT_ID}`,
      AMPLITUDE_EVENTS
    );
  }

  const queryStart = week.start < AMPLITUDE_DATE_FLOOR ? AMPLITUDE_DATE_FLOOR : week.start;
  if (week.end < AMPLITUDE_DATE_FLOOR) {
    return unavailableSet(
      `week ends before the ${AMPLITUDE_DATE_FLOOR} clean-data floor`,
      `Amplitude Dashboard API project ${AMPLITUDE_PROJECT_ID}`,
      AMPLITUDE_EVENTS
    );
  }

  const auth = Buffer.from(`${apiKey}:${secretKey}`).toString("base64");
  const source = `Amplitude Dashboard API project ${AMPLITUDE_PROJECT_ID}, uniques, ${queryStart}..${week.end}`;
  const result = {};
  for (const event of AMPLITUDE_EVENTS) {
    try {
      const url = new URL("https://amplitude.com/api/2/events/segmentation");
      url.searchParams.set("e", JSON.stringify({ event_type: event }));
      url.searchParams.set("start", queryStart.replaceAll("-", ""));
      url.searchParams.set("end", week.end.replaceAll("-", ""));
      url.searchParams.set("m", "uniques");
      url.searchParams.set("i", "7");
      const payload = await fetchJson(
        url,
        { headers: { Authorization: `Basic ${auth}` } },
        `Amplitude ${event}`
      );
      result[event] = available(amplitudeCollapsedValue(payload, event), source);
    } catch (error) {
      result[event] = unavailable(compactError(error), source);
    }
  }
  return result;
}

function assertReadOnlySql(sql) {
  const normalized = sql.trim();
  if (!/^(SELECT|WITH)\b/i.test(normalized) || /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|PRAGMA|ATTACH)\b/i.test(normalized)) {
    throw new Error("refusing to execute non-read-only D1 SQL");
  }
}

function d1Rows(payload) {
  const statements = Array.isArray(payload) ? payload : [payload];
  return statements.flatMap((statement) => Array.isArray(statement?.results) ? statement.results : []);
}

async function fetchReferralD1(week) {
  const endExclusive = toIsoDate(addDays(week.end, 1));
  const sql = `
    SELECT 'offer_codes' AS category, plan AS dimension, status, COUNT(*) AS count
      FROM referral_offer_codes GROUP BY plan, status
    UNION ALL
    SELECT 'redemptions_all', '', status, COUNT(*) FROM referral_redemptions GROUP BY status
    UNION ALL
    SELECT 'redemptions_week', '', status, COUNT(*) FROM referral_redemptions
      WHERE redeemed_at >= '${week.start}' AND redeemed_at < '${endExclusive}' GROUP BY status
    UNION ALL
    SELECT 'rewards_all', beneficiary_role, status, COUNT(*) FROM referral_rewards GROUP BY beneficiary_role, status
    UNION ALL
    SELECT 'rewards_week', beneficiary_role, status, COUNT(*) FROM referral_rewards
      WHERE created_at >= '${week.start}' AND created_at < '${endExclusive}' GROUP BY beneficiary_role, status
  `;
  assertReadOnlySql(sql);
  const source = `Cloudflare D1 catalyst-cash-db remote aggregate SELECT, ${week.start}..${week.end}`;

  try {
    const { stdout } = await execFile(
      "npx",
      [
        "--no-install",
        "wrangler",
        "d1",
        "execute",
        "catalyst-cash-db",
        "--remote",
        "--config",
        "worker/wrangler.toml",
        "--command",
        sql,
        "--json",
      ],
      { cwd: ROOT, env: process.env, maxBuffer: 10 * 1024 * 1024 }
    );
    const rows = d1Rows(JSON.parse(stdout));
    const selected = (category) => rows
      .filter((row) => row.category === category)
      .map((row) => ({
        dimension: String(row.dimension || ""),
        status: String(row.status || ""),
        count: Number(row.count || 0),
      }))
      .sort((a, b) => `${a.dimension}:${a.status}`.localeCompare(`${b.dimension}:${b.status}`));
    const redemptionsWeek = selected("redemptions_week");
    const rewardsWeek = selected("rewards_week");
    return {
      status: "available",
      source,
      offerCodes: selected("offer_codes"),
      redemptionsAll: selected("redemptions_all"),
      redemptionsWeek,
      rewardsAll: selected("rewards_all"),
      rewardsWeek,
      redemptionCount: redemptionsWeek.reduce((sum, row) => sum + row.count, 0),
      rewardCount: rewardsWeek.reduce((sum, row) => sum + row.count, 0),
    };
  } catch (error) {
    return { status: "unavailable", reason: compactError(error), source };
  }
}

function formatBreakdown(rows) {
  if (!rows?.length) return "none (0)";
  return rows.map((row) => `${row.dimension ? `${row.dimension}/` : ""}${row.status}=${row.count}`).join(", ");
}

function sourceLine(metric) {
  return isAvailable(metric) ? metric.source : `${metric.source}: UNAVAILABLE (${metric.reason})`;
}

function reportMarkdown({ reportDate, week, experimentStart, amplitude, revenueCat, referral, manual, evaluation, recommendation }) {
  const checkpoint = evaluation.checkpoint.day == null ? "pre-Day-30" : `Day ${evaluation.checkpoint.day}`;
  const amplitudeWindowStart = week.start < AMPLITUDE_DATE_FLOOR ? AMPLITUDE_DATE_FLOOR : week.start;
  const lines = [
    `# Weekly acquisition review — ${reportDate}`,
    "",
    `Reviewed week: **${week.start} → ${week.end} (Mon–Sun)**`,
    `Experiment start: **${experimentStart}** (${evaluation.checkpoint.elapsedDays < 0 ? `${Math.abs(evaluation.checkpoint.elapsedDays)} day(s) before start` : `Day ${evaluation.checkpoint.elapsedDays}`})`,
    `Active checkpoint: **${checkpoint} — ${evaluation.active.status}**`,
    "",
    "## Standing funnel (unique users)",
    "",
    `Amplitude project ${AMPLITUDE_PROJECT_ID}; clean-data window ${amplitudeWindowStart} → ${week.end}; floor ${AMPLITUDE_DATE_FLOOR}.`,
    "",
    "| Event | Unique users | Source |",
    "|---|---:|---|",
  ];
  for (const event of AMPLITUDE_EVENTS) {
    lines.push(`| ${event} | ${markdownSafe(formatMetric(amplitude[event]))} | ${markdownSafe(sourceLine(amplitude[event]))} |`);
  }

  lines.push(
    "",
    "## RevenueCat",
    "",
    "| Metric | Value | Source |",
    "|---|---:|---|",
    `| Active subscriptions delta | ${markdownSafe(formatMetric(revenueCat.activeDelta))} | ${markdownSafe(sourceLine(revenueCat.activeDelta))} |`,
    `| New customers | ${markdownSafe(formatMetric(revenueCat.newCustomers))} | ${markdownSafe(sourceLine(revenueCat.newCustomers))} |`,
    `| Transactions | ${markdownSafe(formatMetric(revenueCat.transactions))} | ${markdownSafe(sourceLine(revenueCat.transactions))} |`,
    `| Gross revenue (USD) | ${markdownSafe(formatMetric(revenueCat.revenue, (value) => `$${Number(value).toFixed(2)}`))} | ${markdownSafe(sourceLine(revenueCat.revenue))} |`,
    "",
    "## Referral D1 aggregates",
    ""
  );

  if (referral.status === "available") {
    lines.push(
      `- Offer-code pool by plan/status: ${formatBreakdown(referral.offerCodes)}.`,
      `- Redemptions this week: ${referral.redemptionCount}; all-time by status: ${formatBreakdown(referral.redemptionsAll)}.`,
      `- Rewards created this week: ${referral.rewardCount}; all-time by role/status: ${formatBreakdown(referral.rewardsAll)}.`,
      `- Source: ${referral.source}.`
    );
  } else {
    lines.push(`- UNAVAILABLE (${referral.reason}). Source attempted: ${referral.source}.`);
  }

  lines.push(
    "",
    "## Manual acquisition inputs",
    "",
    "| Input | Value |",
    "|---|---:|",
    `| ASA spend (USD) | ${markdownSafe(formatMetric(manual.asaSpend, (value) => `$${Number(value).toFixed(2)} (manual)`))} |`,
    `| ASA installs | ${markdownSafe(formatMetric(manual.asaInstalls, (value) => `${value} (manual)`))} |`,
    `| All-channel attributable installs | ${markdownSafe(formatMetric(manual.attributableInstalls, (value) => `${value} (manual)`))} |`,
    `| Clean installs | ${markdownSafe(formatMetric(manual.cleanInstalls, (value) => `${value} (manual)`))} |`,
    `| Repeatable channel growth | ${markdownSafe(formatMetric(manual.repeatableGrowth, (value) => `${value} (manual)`))} |`,
    `| Organic paid conversions | ${markdownSafe(formatMetric(manual.organicPaidConversions, (value) => `${value} (manual)`))} |`,
    "",
    "## Kill-criteria evaluation",
    "",
    "| Checkpoint | Status | Exact criterion evidence |",
    "|---|---|---|",
    ...evaluation.criteria.map((item) => `| Day ${item.day} | ${item.status} | ${markdownSafe(item.evidence)} |`),
    "",
    `**Verdict: ${evaluation.active.status}.** ${evaluation.active.evidence}`,
    "",
    `**ONE recommended change for next week:** ${recommendation}`,
    "",
    "## Read-only/source contract",
    "",
    "- RevenueCat: API v2 GET-only charts/metrics endpoints.",
    "- Amplitude: Dashboard REST API event-segmentation GETs, uniques only.",
    "- Cloudflare: `wrangler d1 execute --remote` with one aggregate SELECT/UNION query; no row-level data.",
    "- ASA and attribution-only values are accepted as explicitly tagged manual inputs.",
    "- No product, spend, secret, configuration, or external-account state was changed.",
    ""
  );
  return lines.join("\n");
}

function demandRow({ week, amplitude, revenueCat, referral, manual, evaluation }) {
  const weekLabel = `${week.start} → ${week.end.slice(5)}`;
  const eventCells = AMPLITUDE_EVENTS.map((event) => markdownSafe(formatMetric(amplitude[event])));
  const rcCell = isAvailable(revenueCat.activeDelta)
    ? `Δ${revenueCat.activeDelta.value}`
    : formatMetric(revenueCat.activeDelta);
  const referralCell = referral.status === "available"
    ? `${referral.redemptionCount} (D1; weekly statuses: ${formatBreakdown(referral.redemptionsWeek)})`
    : `UNAVAILABLE (${referral.reason})`;
  const notes = [
    `Amplitude project ${AMPLITUDE_PROJECT_ID} uniques; query starts ${week.start < AMPLITUDE_DATE_FLOOR ? AMPLITUDE_DATE_FLOOR : week.start} (floor ${AMPLITUDE_DATE_FLOOR}).`,
    `RC new customers ${formatMetric(revenueCat.newCustomers)}, transactions ${formatMetric(revenueCat.transactions)}, gross revenue ${formatMetric(revenueCat.revenue, (value) => `$${Number(value).toFixed(2)}`)}.`,
    referral.status === "available"
      ? `D1 offer pool: ${formatBreakdown(referral.offerCodes)}; rewards this week: ${referral.rewardCount}.`
      : `D1 UNAVAILABLE (${referral.reason}).`,
    `ASA spend ${formatMetric(manual.asaSpend, (value) => `$${Number(value).toFixed(2)} manual`)}, installs ${formatMetric(manual.asaInstalls, (value) => `${value} manual`)}.`,
    `Checkpoint ${evaluation.checkpoint.day ? `Day ${evaluation.checkpoint.day}` : "pre-Day-30"}: ${evaluation.active.status}.`,
  ].join(" ");

  return `| ${weekLabel} | ${eventCells.join(" | ")} | ${markdownSafe(rcCell)} | ${markdownSafe(referralCell)} | ${markdownSafe(notes)} |`;
}

const DEMAND_LOG_FRAGMENT_HEADER = [
  "# Demand log fragment — generated where docs/metrics/demand-log.md was absent (CI checkouts exclude gitignored docs/). Merge rows into the real log.",
  "",
  "| Week (Mon–Sun) | opened | setup_started | setup_done | first_audit | first_proof | paywall_viewed | trial_started | pro_unlocked | bank_connected | RC active subs (Δ) | Referral redemptions | Notes |",
  "|---|---|---|---|---|---|---|---|---|---|---|---|---|",
].join("\n");

export async function upsertDemandLog(row, week, logPath = DEMAND_LOG_PATH) {
  let current;
  try {
    current = await fs.readFile(logPath, "utf8");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    await fs.mkdir(path.dirname(logPath), { recursive: true });
    current = DEMAND_LOG_FRAGMENT_HEADER;
  }
  const lines = current.trimEnd().split("\n");
  const prefix = `| ${week.start} → ${week.end.slice(5)} |`;
  const existing = lines.findIndex((line) => line.startsWith(prefix));
  if (existing >= 0) lines[existing] = row;
  else lines.push(row);
  await fs.writeFile(logPath, `${lines.join("\n")}\n`, "utf8");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }

  const reportDate = readOption(options, "as-of", "ACQ_AS_OF", easternToday());
  parseIsoDate(reportDate, "as-of date");
  const weekEnding = readOption(options, "week-ending", "ACQ_WEEK_ENDING");
  const week = weekEnding ? weekFromEnding(weekEnding) : trailingCompletedWeek(reportDate);
  const experimentStart = readOption(
    options,
    "experiment-start",
    "ACQ_EXPERIMENT_START_DATE",
    DEFAULT_EXPERIMENT_START
  );
  parseIsoDate(experimentStart, "experiment start");

  const asaSpend = nonnegativeNumber(readOption(options, "asa-spend", "ASA_SPEND"), "ASA spend");
  const asaInstalls = nonnegativeNumber(readOption(options, "asa-installs", "ASA_INSTALLS"), "ASA installs", { integer: true });
  const explicitAttributable = nonnegativeNumber(
    readOption(options, "attributable-installs", "ACQ_ATTRIBUTABLE_INSTALLS"),
    "attributable installs",
    { integer: true }
  );
  const cleanInstalls = nonnegativeNumber(
    readOption(options, "clean-installs", "ACQ_CLEAN_INSTALLS"),
    "clean installs",
    { integer: true }
  );
  const repeatableGrowth = optionalBoolean(
    readOption(options, "repeatable-growth", "ACQ_REPEATABLE_GROWTH"),
    "repeatable growth"
  );
  const growthChannel = readOption(options, "growth-channel", "ACQ_GROWTH_CHANNEL");
  const organicPaidConversions = nonnegativeNumber(
    readOption(options, "organic-paid-conversions", "ACQ_ORGANIC_PAID_CONVERSIONS"),
    "organic paid conversions",
    { integer: true }
  );

  const manual = {
    asaSpend: manualMetric(asaSpend, "ASA spend"),
    asaInstalls: manualMetric(asaInstalls, "ASA installs"),
    attributableInstalls: explicitAttributable != null
      ? manualMetric(explicitAttributable, "attributable installs")
      : asaInstalls != null
        ? available(asaInstalls, "manual ASA installs (one attributable channel)", "manual")
        : unavailable("all-channel attributable installs and ASA installs were not supplied", "manual input"),
    cleanInstalls: manualMetric(cleanInstalls, "clean installs"),
    repeatableGrowth: manualMetric(repeatableGrowth, "repeatable channel growth"),
    organicPaidConversions: manualMetric(organicPaidConversions, "organic paid conversions"),
    growthChannel,
  };

  console.log(`Reviewing ${week.start} through ${week.end} (Mon-Sun)`);
  const [amplitude, revenueCat, referral] = await Promise.all([
    fetchAmplitude(week),
    fetchRevenueCat(week),
    fetchReferralD1(week),
  ]);

  const evaluation = evaluateKillCriteria({
    experimentStart,
    weekEnd: week.end,
    attributableInstalls: manual.attributableInstalls,
    cleanInstalls: manual.cleanInstalls,
    repeatableGrowth: manual.repeatableGrowth,
    growthChannel,
    firstAudits: amplitude.first_audit_completed,
    organicPaidConversions: manual.organicPaidConversions,
  });
  const recommendation = recommendOneChange(evaluation, {
    attributableInstalls: manual.attributableInstalls,
    firstAudits: amplitude.first_audit_completed,
    cleanInstalls: manual.cleanInstalls,
    organicPaidConversions: manual.organicPaidConversions,
  });
  const report = reportMarkdown({
    reportDate,
    week,
    experimentStart,
    amplitude,
    revenueCat,
    referral,
    manual,
    evaluation,
    recommendation,
  });
  const row = demandRow({ week, amplitude, revenueCat, referral, manual, evaluation });
  const reportPath = path.join(ROOT, `docs/metrics/${reportDate}-acquisition-review.md`);

  console.log("");
  console.log(`${evaluation.checkpoint.day ? `Day ${evaluation.checkpoint.day}` : "Pre-Day-30"}: ${evaluation.active.status}`);
  console.log(evaluation.active.evidence);
  console.log(`ONE change: ${recommendation}`);

  if (options.dryRun) {
    console.log("\nDry run: no files written.");
    console.log(`Demand-log row:\n${row}`);
    return;
  }

  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await upsertDemandLog(row, week);
  await fs.writeFile(reportPath, report, "utf8");
  console.log(`Wrote ${path.relative(ROOT, reportPath)}`);
  console.log(`Updated ${path.relative(ROOT, DEMAND_LOG_PATH)}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((error) => {
    console.error(compactError(error));
    process.exitCode = 1;
  });
}
