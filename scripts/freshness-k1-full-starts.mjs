// Fixed suffix comparison for one original two-source FULL. No returned execution permission.
// The caller must separately authenticate the private owner/child frame, clocks, SQL and files.
import { validateAcquisitionRecord, accountedStartAttribution } from "./acquisition-grant-ledger.mjs";
import { PILOT_ANCHOR_CAMPAIGN } from "./freshness-pilot-anchor-build.mjs";
import { validateProspectiveWindowTransportHop } from "./acquisition-prospective-transport-policy.mjs";
const fail = () => { throw Object.assign(new Error("K1_FULL_START_SUFFIX_REFUSED"), { code: "K1_FULL_START_SUFFIX_REFUSED" }); };
const iso = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
function records(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 16 * 1024 * 1024) fail();
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes) || text && !text.endsWith("\n")) fail();
  return text === "" ? [] : text.slice(0, -1).split("\n").map(line => {
    let row;
    try { row = JSON.parse(line); } catch { fail(); }
    if (validateAcquisitionRecord(row) === null) fail();
    return row;
  });
}
function host(value) {
  if (typeof value !== "string") fail();
  const normalized = value.trim().toLowerCase().replace(/^www\./u, "");
  if (!normalized || normalized.length > 253 || normalized.split(".").some(label =>
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) fail();
  return normalized;
}
function fullSuffix({ beforeBytes, afterBytes, attemptId, startedAt, completedAt, expectedHosts }) {
  const before = records(beforeBytes), after = records(afterBytes);
  if (typeof attemptId !== "string" || !/^full-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(attemptId)
    || !iso(startedAt) || !iso(completedAt) || completedAt < startedAt
    || !Array.isArray(expectedHosts) || expectedHosts.length !== 2
    || !afterBytes.subarray(0, beforeBytes.length).equals(beforeBytes)) fail();
  const approved = new Set(expectedHosts.map(host)), observed = new Set();
  if (approved.size !== 2) fail();
  const suffix = after.slice(before.length);
  if (suffix.length < 2 || suffix.length > 4) fail();
  suffix.forEach((row, index) => {
    if (row.type !== "START" || row.campaign !== PILOT_ANCHOR_CAMPAIGN
      || !iso(row.at) || row.at < startedAt || row.at > completedAt
      || index > 0 && row.at < suffix[index - 1].at) fail();
    const actualHost = host(row.host);
    if (!approved.has(actualHost)) fail();
    observed.add(actualHost);
  });
  if ([...approved].some(value => !observed.has(value))) fail();
  return suffix;
}
export function assertK1OriginalFullStartSuffix(input) {
  const suffix = fullSuffix(input), attribution = input.attemptId.slice(5).replaceAll("-", "");
  for (const [index, row] of suffix.entries()) {
    if (Object.keys(row).sort().join() !== "at,campaign,host,transport,type"
      || row.transport !== accountedStartAttribution(attribution, index + 1)) fail();
  }
}

/** Complements the authenticated observer's journal comparison. A START alone does not identify a native attempt. */
export function assertK1OriginalFiniteStart(row, { recordedWindow, phase, initialUrl }) {
  const { window, recordSha256, status } = recordedWindow ?? {}, meta = row?.acquisition;
  if (status !== "RECORDED_WINDOW_BOUND_METADATA" || window?.schemaVersion !== 15
    || typeof recordSha256 !== "string" || !/^[a-f0-9]{64}$/.test(recordSha256)
    || !iso(window.effectiveFrom) || !iso(window.expiresAt)
    || validateAcquisitionRecord(row) === null
    || Object.keys(row).sort().join() !== "acquisition,at,campaign,host,transport,type"
    || !meta || meta.phase !== phase || meta.windowId !== window.windowId || meta.recordSha256 !== recordSha256
    || meta.initialUrl !== initialUrl || row.at < window.effectiveFrom || row.at >= window.expiresAt) fail();
  try {
    const hop = validateProspectiveWindowTransportHop(window, { phase, initialUrl, url: meta.url, method: meta.method, ordinal: meta.ordinal });
    if (hop.policySha256 !== meta.policySha256 || row.host !== new URL(meta.url).hostname) fail();
  } catch { fail(); }
  return meta;
}

export function assertK1OriginalFiniteFullStartSuffix(input) {
  const suffix = fullSuffix(input), limit = input.recordedWindow?.window?.phaseMaxima?.anchor;
  if (!Number.isSafeInteger(limit) || suffix.length > limit) fail();
  const sources = input.expectedSources;
  if (!Array.isArray(sources) || sources.length !== 2
    || new Set(sources.map(source => source?.sourceId)).size !== 2
    || new Set(sources.map(source => source?.url)).size !== 2
    || sources.some(source => typeof source?.sourceId !== "string" || !source.sourceId || typeof source.url !== "string"))
    fail();
  const attempts = new Map(), used = new Set();
  for (const row of suffix) {
    const source = sources.find(source => source.url === row.acquisition?.initialUrl);
    if (!source) fail();
    const meta = assertK1OriginalFiniteStart(row, { recordedWindow: input.recordedWindow, phase: "anchor", initialUrl: source.url });
    if (row.transport !== accountedStartAttribution(meta.attemptId, meta.ordinal)) fail();
    const prior = attempts.get(meta.initialUrl);
    if (prior ? prior.attemptId !== meta.attemptId || prior.ordinal + 1 !== meta.ordinal
      : meta.ordinal !== 1 || used.has(meta.attemptId)) fail();
    attempts.set(meta.initialUrl, meta);
    used.add(meta.attemptId);
  }
  if (attempts.size !== 2) fail();
  return suffix;
}
