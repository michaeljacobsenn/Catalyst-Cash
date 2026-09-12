import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

const HASH = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;

function fail(message) {
  throw new TypeError("bounded pilot: " + message);
}

function plain(value, field) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(field + " must be an object");
  return value;
}

export function validateBoundedPilotManifest(manifest, expectedDigest, expectedSnapshot) {
  plain(manifest, "manifest");
  if (!HASH.test(String(expectedDigest || "")) || manifest.manifestDigest !== expectedDigest) {
    fail("manifest digest is stale or does not match the expected pilot");
  }
  const { manifestDigest, ...body } = manifest;
  if (sha256Canonical(body) !== manifestDigest) fail("manifest digest is not self-consistent");
  if (!COMMIT.test(String(expectedSnapshot || "")) || manifest.applicationSnapshotCommit !== expectedSnapshot) {
    fail("application snapshot is not the governed snapshot");
  }
  if (manifest.type !== "option-b-supervised-pilot-package" || manifest.schemaVersion !== 1) fail("manifest type is unsupported");
  const policy = plain(manifest.policy, "manifest policy");
  if (policy.globalRecordDenominator !== 339 || policy.currentEligibleRecordCount !== 0
    || policy.currentUnavailableRecordCount !== 339 || policy.rotatingDemonstration !== "WITHHELD") {
    fail("manifest policy is not the closed 339-record state");
  }
  if (manifest.operationallyReady !== false) fail("pilot must remain inactive");
  if (!Array.isArray(manifest.selectedRecords) || !Array.isArray(manifest.sourceGroups)
    || manifest.selectedRecords.length !== policy.selectedTargetCount
    || manifest.sourceGroups.length !== manifest.selectedRecords.length) {
    fail("selected records and source groups are not closed");
  }
  const ids = new Set();
  const urls = new Set();
  for (const record of manifest.selectedRecords) {
    plain(record, "selected record");
    if (record.surfaceId !== "REWARDS_CATALOG") fail("selected record surface is unsupported");
    if (!/^rewards-card:[a-z0-9][a-z0-9:-]*$/.test(record.recordId)) fail("selected record is not a rewards identity");
    if (ids.has(record.recordId)) fail("duplicate selected record");
    ids.add(record.recordId);
    if (typeof record.sourceUrl !== "string" || !record.sourceUrl.startsWith("https://")
      || record.sourceHost !== new URL(record.sourceUrl).hostname) fail("selected record source identity is invalid");
    urls.add(record.sourceUrl);
  }
  for (const group of manifest.sourceGroups) {
    plain(group, "source group");
    if (!Number.isSafeInteger(group.index) || group.index < 0 || group.index >= manifest.selectedRecords.length
      || !Array.isArray(group.recordIds) || group.recordIds.length !== 1
      || group.recordIds[0] !== manifest.selectedRecords[group.index]?.recordId
      || group.sourceUrl !== manifest.selectedRecords[group.index]?.sourceUrl
      || group.sourceHost !== manifest.selectedRecords[group.index]?.sourceHost
      || group.nominalStarts !== 1 || group.maximumStarts < 1 || group.maximumStarts > 5) {
      fail("source group omits a required dependency or exceeds its bound");
    }
  }
  if (urls.size !== manifest.sourceGroups.length) fail("source URLs are not one-to-one");
  return Object.freeze({ manifest, manifestDigest });
}

export function selectBoundedSources(releaseManifest, pilotManifest, { runKind = "SCOPED" } = {}) {
  if (runKind === "FULL") fail("FULL mode cannot use the bounded selector");
  plain(releaseManifest, "release manifest");
  if (!Array.isArray(releaseManifest.sources)) fail("release sources are missing");
  const selected = [];
  for (const group of pilotManifest.sourceGroups) {
    const matches = releaseManifest.sources.filter((source) => source?.active === true
      && Array.isArray(source.urls)
      && source.urls.some((url) => url?.url === group.sourceUrl
        && Array.isArray(url.allowedHosts)
        && url.allowedHosts.length === 1
        && url.allowedHosts[0] === group.sourceHost));
    if (matches.length !== 1) fail("exact governed source URL is missing or ambiguous");
    const source = matches[0];
    if (!Array.isArray(source.facts) || source.facts.length < 1) fail("required source fact dependency is missing");
    if (source.facts.some((fact) => fact.surfaceId !== "REWARDS_CATALOG")) fail("bounded cohort has an unsupported dependency");
    selected.push(source);
  }
  if (new Set(selected.map((source) => source.sourceId)).size !== selected.length) fail("source selection is not one-to-one");
  return Object.freeze(selected);
}

export function requireAuthenticatedPilotAuthority(context) {
  if (!context || context.available !== true) fail("authenticated watcher authority is unavailable");
  if (!context.signer && !context.signingCredential) fail("authenticated watcher signer is unavailable");
  if (!context.trustStore) fail("authenticated watcher trust store is unavailable");
  return context;
}
