#!/usr/bin/env node

import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isAcquisitionAccountingError } from "./acquisition-grant-ledger.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG_PATH = path.join(ROOT, "public/data/catalog.json");
const OBSERVATIONS_PATH = path.join(ROOT, "catalog/evidence/cancellation-link-observations.json");
const USER_AGENT = "CatalystCash-CancellationLinkAudit/1.0 (+https://catalystcash.app)";
const MAX_LIMIT = 250;
const MAX_CONCURRENCY = 8;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;
const MAX_RESPONSE_HEADER_BYTES = 64 * 1024;
const REACHABILITY_VALUES = new Set([
  "REACHABLE",
  "ACCESS_RESTRICTED",
  "BROKEN",
  "REMOTE_ERROR",
  "UNEXPECTED_STATUS",
  "TIMEOUT",
  "NETWORK_ERROR",
  "SECURITY_BLOCKED",
  "REDIRECT_LIMIT",
]);
const CURRENT_REACHABILITY_VALUES = new Set([
  "REACHABLE",
  "ACCESS_RESTRICTED",
]);

function usageError(message) {
  throw new Error(`${message}\nUsage: node scripts/catalog-cancellation-link-audit.mjs [--check | --status | --write] [--limit N] [--only TEXT] [--concurrency N] [--timeout-ms N]`);
}

export function parseCancellationLinkAuditArgs(args) {
  const options = {
    mode: "check",
    limit: 25,
    only: null,
    concurrency: 4,
    timeoutMs: 8_000,
  };
  const seen = new Set();
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (seen.has(flag)) usageError(`${flag} may only be provided once`);
    seen.add(flag);
    if (flag === "--check" || flag === "--status" || flag === "--write") {
      if (
        (flag !== "--check" && seen.has("--check")) ||
        (flag !== "--status" && seen.has("--status")) ||
        (flag !== "--write" && seen.has("--write"))
      ) usageError("--check, --status, and --write are mutually exclusive");
      options.mode = flag.slice(2);
      continue;
    }
    const value = args[index + 1];
    if (value == null || value.startsWith("--")) usageError(`${flag} requires a value`);
    index += 1;
    if (flag === "--limit") options.limit = Number(value);
    else if (flag === "--only") options.only = value.trim().toLowerCase();
    else if (flag === "--concurrency") options.concurrency = Number(value);
    else if (flag === "--timeout-ms") options.timeoutMs = Number(value);
    else usageError(`Unknown argument: ${flag}`);
  }
  if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > MAX_LIMIT) {
    usageError(`--limit must be an integer from 1 to ${MAX_LIMIT}`);
  }
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > MAX_CONCURRENCY) {
    usageError(`--concurrency must be an integer from 1 to ${MAX_CONCURRENCY}`);
  }
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs < MIN_TIMEOUT_MS || options.timeoutMs > MAX_TIMEOUT_MS) {
    usageError(`--timeout-ms must be an integer from ${MIN_TIMEOUT_MS} to ${MAX_TIMEOUT_MS}`);
  }
  if (options.only === "") usageError("--only must not be blank");
  return options;
}

function canonicalCancellationLinks(links) {
  return JSON.stringify(Object.fromEntries(Object.entries(links).sort(([left], [right]) => left.localeCompare(right))));
}

export function cancellationLinksHash(links) {
  return crypto.createHash("sha256").update(canonicalCancellationLinks(links)).digest("hex");
}

export function groupCancellationLinks(links) {
  const groups = new Map();
  for (const [alias, url] of Object.entries(links).sort(([left], [right]) => left.localeCompare(right))) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error(`CANCELLATION_LINKS.${alias} is not a URL`);
    }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      throw new Error(`CANCELLATION_LINKS.${alias} must be a credential-free https URL`);
    }
    const canonicalUrl = parsed.toString();
    const group = groups.get(canonicalUrl) || { url: canonicalUrl, aliases: [] };
    group.aliases.push(alias);
    groups.set(canonicalUrl, group);
  }
  return [...groups.values()].sort((left, right) => left.url.localeCompare(right.url));
}

export function isPublicNetworkAddress(address) {
  const kind = net.isIP(address);
  if (kind === 4) {
    const octets = address.split(".").map(Number);
    const [a, b] = octets;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && [0, 2, 168].includes(b)) ||
      (a === 198 && [18, 19, 51].includes(b)) ||
      (a === 203 && b === 0) ||
      a >= 224
    ) return false;
    return true;
  }
  if (kind === 6) {
    const normalized = address.toLowerCase().split("%")[0];
    if (
      normalized === "::" ||
      normalized === "::1" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      /^fe[89ab]/.test(normalized) ||
      normalized.startsWith("2001:db8:")
    ) return false;
    const mapped = normalized.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? isPublicNetworkAddress(mapped[1]) : true;
  }
  return false;
}

function assertSafeHttpsUrl(value) {
  const url = value instanceof URL ? value : new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("SECURITY_BLOCKED: URL must be credential-free https");
  }
  const hostname = url.hostname.toLowerCase();
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    (net.isIP(hostname) && !isPublicNetworkAddress(hostname))
  ) {
    throw new Error(`SECURITY_BLOCKED: private or local host ${hostname}`);
  }
  return url;
}

async function assertPublicResolution(url, resolver = dns.lookup) {
  const safeUrl = assertSafeHttpsUrl(url);
  const literalFamily = net.isIP(safeUrl.hostname);
  const addresses = literalFamily
    ? [{ address: safeUrl.hostname, family: literalFamily }]
    : await resolver(safeUrl.hostname, { all: true, verbatim: true });
  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new Error(`SECURITY_BLOCKED: no DNS result for ${safeUrl.hostname}`);
  }
  const unsafe = addresses.find(({ address }) => !isPublicNetworkAddress(address));
  if (unsafe) throw new Error(`SECURITY_BLOCKED: ${safeUrl.hostname} resolved to a non-public address`);
  return {
    url: safeUrl,
    addresses: addresses.map(({ address, family }) => ({
      address,
      family: Number(family) || net.isIP(address),
    })),
  };
}

export function createPinnedLookup(addresses) {
  const reviewed = (Array.isArray(addresses) ? addresses : [])
    .map(({ address, family }) => ({ address, family: Number(family) || net.isIP(address) }))
    .filter(({ address, family }) => (family === 4 || family === 6) && isPublicNetworkAddress(address));
  if (reviewed.length === 0) throw new Error("SECURITY_BLOCKED: no reviewed public address to pin");
  return (_hostname, options, callback) => {
    const requestedFamily = typeof options === "number" ? options : Number(options?.family) || 0;
    const candidates = requestedFamily ? reviewed.filter(({ family }) => family === requestedFamily) : reviewed;
    if (candidates.length === 0) {
      callback(Object.assign(new Error("SECURITY_BLOCKED: reviewed DNS results do not match requested address family"), {
        code: "EAI_ADDRFAMILY",
      }));
      return;
    }
    if (typeof options === "object" && options?.all === true) {
      callback(null, candidates);
      return;
    }
    callback(null, candidates[0].address, candidates[0].family);
  };
}

function requestPinnedHttps(resolution, method, options = {}) {
  return new Promise((resolve, reject) => {
    const request = https.request(options.prospective ? resolution.url.toString() : resolution.url, {
      method,
      ...(options.prospective ? { agent: false, rejectUnauthorized: true } : {}),
      signal: options.signal,
      autoSelectFamily: false,
      maxHeaderSize: MAX_RESPONSE_HEADER_BYTES,
      lookup: options.pinnedLookup || createPinnedLookup(resolution.addresses),
      headers: {
        accept: "text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.1",
        "user-agent": USER_AGENT,
        ...(method === "GET" ? { range: "bytes=0-4095" } : {}),
      },
    }, (response) => {
      resolve({
        status: Number(response.statusCode) || 0,
        headers: {
          get(name) {
            const value = response.headers[String(name || "").toLowerCase()];
            return Array.isArray(value) ? value[0] || null : value == null ? null : String(value);
          },
        },
        body: {
          async cancel() {
            response.destroy();
          },
        },
      });
    });
    request.once("error", reject);
    request.end();
  });
}

// Called only inside an already-accounted prospective hop. DNS cannot precede its START.
// The actual HTTPS response is returned to the private issuer, never accepted from a caller.
export async function requestProspectiveCancellationHop(url, method, signal, beforeDispatch) {
  const resolution = await assertPublicResolution(url);
  const pinnedLookup = createPinnedLookup(resolution.addresses);
  beforeDispatch(pinnedLookup);
  return requestPinnedHttps(resolution, method, { signal, prospective: true, pinnedLookup });
}

/** A separate bounded entry; the legacy audit CLI and its historical fallback are unchanged. */
export async function fetchProspectiveCancellationObservation(initialUrl) {
  const { createProspectiveIntegrationCapture } = await import("./acquisition-grant-ledger.mjs");
  return (await createProspectiveIntegrationCapture({ initialUrl })).run();
}

export function classifyHttpStatus(status) {
  if (status >= 200 && status < 300) return "REACHABLE";
  if ([401, 403, 405, 407, 409, 423, 429, 451].includes(status)) return "ACCESS_RESTRICTED";
  if (status === 404 || status === 410) return "BROKEN";
  if (status >= 500) return "REMOTE_ERROR";
  return "UNEXPECTED_STATUS";
}

export function redactCancellationObservationUrl(value) {
  const url = new URL(value);
  url.search = "";
  url.hash = "";
  return url.toString();
}

async function requestWithReviewedRedirects(initialUrl, method, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const resolver = options.resolver || dns.lookup;
  const redirectHosts = [];
  let current = await assertPublicResolution(initialUrl, resolver);
  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
    redirectHosts.push(current.url.hostname);
    const response = options.fetchImpl
      ? await fetchImpl(current.url, {
          method,
          redirect: "manual",
          signal: options.signal,
          headers: {
            accept: "text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.1",
            "user-agent": USER_AGENT,
            ...(method === "GET" ? { range: "bytes=0-4095" } : {}),
          },
        })
      : await requestPinnedHttps(current, method, { signal: options.signal });
    if (response.status < 300 || response.status >= 400) {
      return { response, finalUrl: current.url.toString(), redirectCount, redirectHosts };
    }
    const location = response.headers.get("location");
    if (response.body) await response.body.cancel();
    if (!location) return { response, finalUrl: current.url.toString(), redirectCount, redirectHosts };
    if (redirectCount === MAX_REDIRECTS) throw new Error(`REDIRECT_LIMIT: more than ${MAX_REDIRECTS} redirects`);
    current = await assertPublicResolution(new URL(location, current.url), resolver);
  }
  throw new Error("REDIRECT_LIMIT: redirect bound exceeded");
}

// A retained result selects a request method only; every new request still resolves and accounts independently.
function hasSuccessfulPriorGet(group, prior, observedAt) {
  if (!prior || prior.url !== group.url || prior.method !== "GET"
    || !Number.isInteger(prior.httpStatus) || prior.httpStatus < 200 || prior.httpStatus >= 300
    || prior.reachability !== "REACHABLE" || prior.cancellationFlowProof !== "NOT_REVIEWED"
    || typeof prior.observedAt !== "string"
    || !Array.isArray(prior.aliases) || prior.aliases.some(alias => typeof alias !== "string" || !alias)
    || JSON.stringify([...prior.aliases].sort()) !== JSON.stringify([...group.aliases].sort())) return false;
  const retainedAt = Date.parse(prior.observedAt);
  if (!Number.isFinite(retainedAt)
    || new Date(retainedAt).toISOString() !== prior.observedAt || retainedAt > Date.parse(observedAt)
    || !Number.isInteger(prior.redirectCount) || prior.redirectCount < 0 || prior.redirectCount > MAX_REDIRECTS
    || !Array.isArray(prior.redirectHosts) || prior.redirectHosts.length !== prior.redirectCount + 1) return false;
  try {
    const initial = assertSafeHttpsUrl(group.url), final = assertSafeHttpsUrl(prior.finalUrl);
    return prior.finalUrl === redactCancellationObservationUrl(prior.finalUrl)
      && prior.finalHost === final.hostname && prior.redirectHosts[0] === initial.hostname
      && prior.redirectHosts.at(-1) === final.hostname
      && prior.redirectHosts.every(host => typeof host === "string"
        && assertSafeHttpsUrl("https://" + host + "/").hostname === host);
  } catch { return false; }
}

export async function fetchCancellationLinkObservation(group, timeoutMs, options = {}) {
  const now = options.now || (() => new Date());
  const observedAt = now().toISOString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const request = async (method) => {
    const result = await requestWithReviewedRedirects(group.url, method, {
      fetchImpl: options.fetchImpl,
      resolver: options.resolver,
      signal: controller.signal,
    });
    if (result.response.body) await result.response.body.cancel();
    return result;
  };
  let method = hasSuccessfulPriorGet(group, options.priorObservation, observedAt) ? "GET" : "HEAD";
  try {
    let result = await request(method);
    if (method === "HEAD" && [404, 405, 410, 501].includes(result.response.status)) {
      method = "GET";
      result = await request(method);
    }
    return {
      url: group.url,
      aliases: [...group.aliases],
      observedAt,
      method,
      reachability: classifyHttpStatus(result.response.status),
      cancellationFlowProof: "NOT_REVIEWED",
      httpStatus: result.response.status,
      finalUrl: redactCancellationObservationUrl(result.finalUrl),
      finalHost: new URL(result.finalUrl).hostname,
      redirectCount: result.redirectCount,
      redirectHosts: result.redirectHosts,
    };
  } catch (error) {
    if (isAcquisitionAccountingError(error)) throw error;
    const securityBlocked = String(error?.message || "").startsWith("SECURITY_BLOCKED:");
    const redirectLimit = String(error?.message || "").startsWith("REDIRECT_LIMIT:");
    return {
      url: group.url,
      aliases: [...group.aliases],
      observedAt,
      method,
      reachability: securityBlocked
        ? "SECURITY_BLOCKED"
        : redirectLimit
          ? "REDIRECT_LIMIT"
          : error?.name === "AbortError"
            ? "TIMEOUT"
            : "NETWORK_ERROR",
      cancellationFlowProof: "NOT_REVIEWED",
      httpStatus: null,
      finalUrl: null,
      finalHost: null,
      errorClass: String(error?.name || "Error").slice(0, 80),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function mapWithConcurrency(values, concurrency, callback) {
  const results = new Array(values.length);
  let cursor = 0;
  async function worker() {
    while (cursor < values.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await callback(values[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, worker));
  return results;
}

export function selectCancellationLinkAuditCandidates(groups, previous, options) {
  return groups
    .filter((group) => !options.only || group.url.toLowerCase().includes(options.only) || group.aliases.some((alias) => alias.toLowerCase().includes(options.only)))
    .sort((left, right) => {
      const leftObservation = previous.get(left.url);
      const rightObservation = previous.get(right.url);
      if (!leftObservation && rightObservation) return -1;
      if (leftObservation && !rightObservation) return 1;
      if (leftObservation && rightObservation) {
        const ageOrder = String(leftObservation.observedAt).localeCompare(String(rightObservation.observedAt));
        if (ageOrder !== 0) return ageOrder;
      }
      return left.url.localeCompare(right.url);
    })
    .slice(0, options.limit);
}

function sanitizeCancellationObservationForStorage(observation) {
  const finalUrl = observation?.finalUrl;
  return {
    ...observation,
    ...(typeof finalUrl === "string" && finalUrl.length > 0
      ? { finalUrl: redactCancellationObservationUrl(finalUrl) }
      : {}),
  };
}

export function writeCancellationObservationArtifactAtomically(filePath, artifact) {
  const target = path.resolve(filePath);
  const parent = path.dirname(target);
  const parentStat = fs.lstatSync(parent);
  if (!parentStat.isDirectory() || parentStat.isSymbolicLink()) {
    throw new Error("Cancellation-link observation directory must be a regular directory");
  }
  let mode = 0o644;
  if (fs.existsSync(target)) {
    const currentStat = fs.lstatSync(target);
    if (!currentStat.isFile() || currentStat.isSymbolicLink()) {
      throw new Error("Refusing to replace a symlinked cancellation-link observation artifact");
    }
    mode = currentStat.mode & 0o777;
  }
  const temporaryPath = path.join(
    parent,
    "." + path.basename(target) + "." + process.pid + "." + crypto.randomUUID() + ".tmp",
  );
  const bytes = Buffer.from(JSON.stringify(artifact, null, 2) + "\n", "utf8");
  let descriptor = null;
  try {
    descriptor = fs.openSync(temporaryPath, "wx", mode);
    fs.writeFileSync(descriptor, bytes);
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = null;
    fs.renameSync(temporaryPath, target);
    const directoryDescriptor = fs.openSync(parent, "r");
    try {
      fs.fsyncSync(directoryDescriptor);
    } finally {
      fs.closeSync(directoryDescriptor);
    }
  } catch (error) {
    if (descriptor !== null) fs.closeSync(descriptor);
    if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    throw error;
  }
}

function readCatalog() {
  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
  const links = catalog.CANCELLATION_LINKS;
  if (!links || typeof links !== "object" || Array.isArray(links) || Object.keys(links).length === 0) {
    throw new Error("public/data/catalog.json must publish a non-empty CANCELLATION_LINKS object");
  }
  return { catalog, links };
}

function readExistingObservations() {
  if (!fs.existsSync(OBSERVATIONS_PATH)) return null;
  const stat = fs.lstatSync(OBSERVATIONS_PATH);
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new Error("Cancellation-link observation artifact must be a regular non-symlink file");
  }
  return JSON.parse(fs.readFileSync(OBSERVATIONS_PATH, "utf8"));
}

export function validateObservationArtifact(artifact, links, groups, options = {}) {
  const errors = [];
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const freshnessSlaDays = Number(options.freshnessSlaDays);
  const staleUrls = [];
  if (artifact?.schemaVersion !== 1) errors.push("schemaVersion must be 1");
  if (artifact?.cancellationLinksHash !== cancellationLinksHash(links)) {
    errors.push("cancellationLinksHash does not match the current catalog");
  }
  if (!Array.isArray(artifact?.observations)) errors.push("observations must be an array");
  const expectedByUrl = new Map(groups.map((group) => [group.url, group]));
  const actualByUrl = new Map();
  const healthDebtByReachability = new Map();
  for (const observation of Array.isArray(artifact?.observations) ? artifact.observations : []) {
    if (!expectedByUrl.has(observation?.url)) errors.push(`observation URL is not in the current catalog: ${observation?.url}`);
    if (actualByUrl.has(observation?.url)) errors.push(`duplicate observation URL: ${observation?.url}`);
    actualByUrl.set(observation?.url, observation);
    const expectedAliases = expectedByUrl.get(observation?.url)?.aliases || [];
    if (JSON.stringify(observation?.aliases) !== JSON.stringify(expectedAliases)) {
      errors.push(`alias drift for ${observation?.url}`);
    }
    if (!Number.isFinite(new Date(observation?.observedAt).getTime())) {
      errors.push(`invalid observedAt for ${observation?.url}`);
    } else if (
      options.enforceFreshness === true &&
      Number.isFinite(freshnessSlaDays) &&
      now.getTime() - new Date(observation.observedAt).getTime() > freshnessSlaDays * 24 * 60 * 60 * 1000
    ) {
      staleUrls.push(observation.url);
    }
    if (!REACHABILITY_VALUES.has(observation?.reachability)) {
      errors.push(`invalid reachability for ${observation?.url}`);
    } else if (!CURRENT_REACHABILITY_VALUES.has(observation.reachability)) {
      const urls = healthDebtByReachability.get(observation.reachability) || [];
      urls.push(observation.url);
      healthDebtByReachability.set(observation.reachability, urls);
    }
    if (observation?.cancellationFlowProof !== "NOT_REVIEWED") {
      errors.push(`cancellationFlowProof must remain NOT_REVIEWED for automated HTTP observations: ${observation?.url}`);
    }
    if (observation?.finalUrl != null) {
      try {
        if (redactCancellationObservationUrl(observation.finalUrl) !== observation.finalUrl) {
          errors.push(`finalUrl must omit query strings and fragments: ${observation?.url}`);
        }
      } catch {
        errors.push(`invalid finalUrl for ${observation?.url}`);
      }
    }
  }
  const coveredAliases = new Set(
    [...actualByUrl.values()].flatMap((observation) => Array.isArray(observation.aliases) ? observation.aliases : []),
  );
  const result = {
    errors,
    uniqueUrlCount: groups.length,
    observedUniqueUrlCount: actualByUrl.size,
    aliasCount: Object.keys(links).length,
    observedAliasCount: coveredAliases.size,
    remainingUniqueUrlCount: groups.length - actualByUrl.size,
    remainingAliasCount: Object.keys(links).length - coveredAliases.size,
    staleUniqueUrlCount: staleUrls.length,
    freshnessSlaDays: Number.isFinite(freshnessSlaDays) ? freshnessSlaDays : null,
    healthDebtUniqueUrlCount: [...healthDebtByReachability.values()].reduce((total, urls) => total + urls.length, 0),
    healthDebtByReachability: Object.fromEntries(
      [...healthDebtByReachability.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([reachability, urls]) => [
          reachability,
          {
            count: urls.length,
            urls: [...urls].sort(),
          },
        ]),
    ),
  };
  if (options.requireComplete === true && result.remainingUniqueUrlCount > 0) {
    errors.push(
      `observation coverage incomplete: ${result.remainingUniqueUrlCount} unique URLs and ${result.remainingAliasCount} aliases remain`,
    );
  }
  if (options.enforceFreshness === true && staleUrls.length > 0) {
    errors.push(`observation freshness exceeded for ${staleUrls.length} unique URLs`);
  }
  if (options.enforceHealth === true && result.healthDebtUniqueUrlCount > 0) {
    for (const [reachability, debt] of Object.entries(result.healthDebtByReachability)) {
      errors.push(`unhealthy ${reachability} observations (${debt.count}): ${debt.urls.join(", ")}`);
    }
  }
  return result;
}

export async function runCancellationLinkAudit(options) {
  const { catalog, links } = readCatalog();
  const groups = groupCancellationLinks(links);
  const contract = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/surface-contract.json"), "utf8"));
  const surface = contract.surfaces?.find((candidate) => candidate.id === "CANCELLATION_LINKS");
  const freshnessSlaDays = Number(surface?.freshness?.tightDays);
  if (!Number.isFinite(freshnessSlaDays) || freshnessSlaDays <= 0) {
    throw new Error("CANCELLATION_LINKS contract must declare a positive tight freshness SLA");
  }
  if (options.mode === "check" || options.mode === "status") {
    const artifact = readExistingObservations();
    if (!artifact) throw new Error("No cancellation-link observation artifact exists; run with --write first");
    const result = validateObservationArtifact(artifact, links, groups, {
      freshnessSlaDays,
      requireComplete: options.mode === "check",
      enforceFreshness: options.mode === "check",
      enforceHealth: options.mode === "check",
    });
    for (const error of result.errors) console.error(`- ${error}`);
    console.log(JSON.stringify(result, null, 2));
    if (options.mode === "check" && result.errors.length > 0) process.exitCode = 1;
    return result;
  }

  const existing = readExistingObservations();
  const previous = new Map(
    Array.isArray(existing?.observations) ? existing.observations.map((observation) => [observation.url, observation]) : [],
  );
  const candidates = selectCancellationLinkAuditCandidates(groups, previous, options);
  if (candidates.length === 0) throw new Error("No cancellation links matched this bounded run");
  const observations = await mapWithConcurrency(
    candidates,
    options.concurrency,
    (group) => fetchCancellationLinkObservation(group, options.timeoutMs, { priorObservation: previous.get(group.url) }),
  );
  for (const observation of observations) previous.set(observation.url, observation);
  const ordered = groups.flatMap((group) => {
    const observation = previous.get(group.url);
    return observation
      ? [{ ...sanitizeCancellationObservationForStorage(observation), aliases: [...group.aliases] }]
      : [];
  });
  const reachabilitySummary = Object.fromEntries(
    [...new Set(ordered.map((observation) => observation.reachability))].sort().map((reachability) => [
      reachability,
      ordered.filter((observation) => observation.reachability === reachability).length,
    ]),
  );
  const artifact = {
    schemaVersion: 1,
    catalogVersion: String(catalog.version || catalog.catalogVersion || "unknown"),
    cancellationLinksHash: cancellationLinksHash(links),
    generatedAt: new Date().toISOString(),
    policy: {
      defaultBatchLimit: 25,
      timeoutMs: options.timeoutMs,
      concurrency: options.concurrency,
      observationUnit: "unique-url",
      freshnessSlaDays,
      successPolicy: "HTTP status is recorded, not assumed to prove an authenticated cancellation flow",
    },
    summary: {
      reachability: reachabilitySummary,
      cancellationFlowProof: {
        NOT_REVIEWED: ordered.length,
      },
    },
    observations: ordered,
  };
  writeCancellationObservationArtifactAtomically(OBSERVATIONS_PATH, artifact);
  const result = validateObservationArtifact(artifact, links, groups, { freshnessSlaDays });
  console.log(JSON.stringify({ attempted: candidates.length, ...result, reachability: reachabilitySummary }, null, 2));
  return result;
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  try {
    await runCancellationLinkAudit(parseCancellationLinkAuditArgs(process.argv.slice(2)));
  } catch (error) {
    console.error(error?.stack || error);
    process.exitCode = 1;
  }
}
