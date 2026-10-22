// Fixed suffix comparison for one original two-source FULL. No returned execution permission.
// The caller must separately authenticate the private owner/child frame, clocks, SQL and files.
import { validateAcquisitionRecord, accountedStartAttribution } from "./acquisition-grant-ledger.mjs";
import { PILOT_ANCHOR_CAMPAIGN } from "./freshness-pilot-anchor-build.mjs";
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
export function assertK1OriginalFullStartSuffix({ beforeBytes, afterBytes, attemptId, startedAt, completedAt, expectedHosts }) {
  const before = records(beforeBytes), after = records(afterBytes);
  if (typeof attemptId !== "string" || !/^full-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(attemptId)
    || !iso(startedAt) || !iso(completedAt) || completedAt < startedAt
    || !Array.isArray(expectedHosts) || expectedHosts.length !== 2
    || !afterBytes.subarray(0, beforeBytes.length).equals(beforeBytes)) fail();
  const approved = new Set(expectedHosts.map(host)), observed = new Set();
  if (approved.size !== 2) fail();
  const suffix = after.slice(before.length), attribution = attemptId.slice(5).replaceAll("-", "");
  if (suffix.length < 2 || suffix.length > 4) fail();
  suffix.forEach((row, index) => {
    if (Object.keys(row).sort().join() !== "at,campaign,host,transport,type" || row.type !== "START"
      || row.campaign !== PILOT_ANCHOR_CAMPAIGN || row.transport !== accountedStartAttribution(attribution, index + 1)
      || !iso(row.at) || row.at < startedAt || row.at > completedAt
      || index > 0 && row.at < suffix[index - 1].at) fail();
    const actualHost = host(row.host);
    if (!approved.has(actualHost)) fail();
    observed.add(actualHost);
  });
  if ([...approved].some(value => !observed.has(value))) fail();
}
