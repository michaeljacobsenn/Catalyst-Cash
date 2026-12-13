import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { CATALOG_SIGNATURE_ALGORITHM, canonicalCatalogJson, catalogEnvelopeSignaturePayload } from "../shared/catalogEnvelopeSignature.js";
import { A6_C341_SOURCE_HISTORY, a6FinitePilotProgrammeWindows, isC341FinitePilotWindow } from "../shared/a6FreshnessCapacity.js";
import { a6PilotScope, isExactA6PilotScope } from "../shared/a6PilotScopes.js";
import { deriveRewardsAvailabilityRecords } from "../shared/rewardsRecordIdentity.js";
import { resolveRewardsRecordInventory } from "../shared/rewardsRecordInventory.js";
import { groupCancellationLinks, validateObservationArtifact } from "./catalog-cancellation-link-audit.mjs";
import { exactKeys, isCanonicalIso } from "./catalog-maintenance-adapter-contracts.mjs";
import { readK1PrivateReleaseFile } from "./worker-k1-release-permit.mjs";
import { captureExactInputs } from "./freshness-exact-tuple.mjs";
import { compiledC341IsolatedTarget } from "../shared/c341IsolatedPilotTarget.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const C341_SCOPE = "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY";
export const C341_PURPOSE_FILE = "catalog/k1-supervised-two-card-pilot-purpose.json";
export const C341_STATUS = "Cancellation links unavailable in this pilot. BODi’s direct cancellation link has not been reverified.";
export const C341_HISTORY = "HISTORICAL_CANCELLATION_137_WITHHELD";
export const C341_HISTORICAL_BASIS = Object.freeze({
  ...A6_C341_SOURCE_HISTORY,
  closeoutSha256: "46a6ac41615650a0e19ad7bb5223b9e76c2f4f977519a37326767d34633de279",
});
const CATALOG = "public/data/catalog.json";
const OBSERVATIONS = "catalog/evidence/cancellation-link-observations.json";
const REPOSITORY = "michaeljacobsenn/catalyst-cash";
const TYPE = "catalystcash-c341-k1-pilot-purpose-v1";
const PROGRAMME_ADOPTION = "catalystcash-c341-k1-programme-adoption";
const PROGRAMME_ADOPTION_FILE = "c341-adopted-programme.json";
const testProgrammes = new WeakMap();
const PRODUCTION_KEY_ID = "catalystcash-c341-k1-pilot-purpose-v1";
const ADOPTION_KEY_ID = "catalystcash-c341-k1-programme-adoption-v1";
// Populated only by a separately reviewed exact owner decision.
const PRODUCTION_TRUST = Object.freeze({});
const ADOPTION_TRUST = Object.freeze({});
const CONSUMERS = Object.freeze({
  registration: "scripts/acquisition-prospective-registration.mjs",
  full: "scripts/freshness-anchor-accounting-preload.mjs",
  scoped: "scripts/freshness-scoped-accounting-preload.mjs",
});
const SHA = /^[a-f0-9]{64}$/u;
const OID = /^[a-f0-9]{40}$/u;
const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d\d-\d\d$/u;
const NEW_YORK = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});
const refuse = (code) => { throw new Error("C341_" + code); };
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const canonicalDigest = (value) => digest(canonicalCatalogJson(value));

export function c341PurposeCoreId(core) {
  return canonicalDigest({ type: "catalystcash-c341-k1-purpose-core-v1", core });
}

function timestamp(value) {
  if (!isCanonicalIso(value)) refuse("TIMESTAMP_INVALID");
  return Date.parse(value);
}

function datesInOrder(windows) {
  if (!Array.isArray(windows) || windows.length !== 8) refuse("DATE_CHAIN_INVALID");
  let previousDate = null;
  let previousUntil = 0;
  for (const window of windows) {
    if (!exactKeys(window, ["civilDate", "effectiveFrom", "expiresAt"]) || !DATE.test(window.civilDate)) {
      refuse("DATE_CHAIN_INVALID");
    }
    const from = timestamp(window.effectiveFrom);
    const until = timestamp(window.expiresAt);
    const date = Date.parse(window.civilDate + "T00:00:00.000Z");
    if (until <= from || until - from > DAY_MS || from < previousUntil
      || NEW_YORK.format(from) !== window.civilDate
      || (previousDate !== null && date - previousDate !== DAY_MS)) {
      refuse("DATE_CHAIN_INVALID");
    }
    previousDate = date;
    previousUntil = until;
  }
  return previousUntil;
}

function validateCore(core, now, isolatedTarget) {
  if (!exactKeys(core, ["repository", "base", "scope", "recordIds", "denominator", "catalogSha256",
    "inventorySha256", "sourceGroupsSha256", "cancellationUrlSetSha256", "history", "windows",
    "notBefore", "expiresAt", "recoveryUntil", "publicationAllowed", "cancellationNavigationAllowed",
    ...(isolatedTarget ? ["isolatedTargetDigest"] : [])])
    || (isolatedTarget && core.isolatedTargetDigest !== isolatedTarget.targetDigest)
    || core.repository !== REPOSITORY || !OID.test(core.base)
    || core.scope !== C341_SCOPE || !isExactA6PilotScope(core.scope, core.recordIds) || core.denominator !== 341
    || ![core.catalogSha256, core.inventorySha256, core.sourceGroupsSha256, core.cancellationUrlSetSha256].every(
      (hash) => typeof hash === "string" && SHA.test(hash))
    || core.publicationAllowed !== false || core.cancellationNavigationAllowed !== false
    || canonicalCatalogJson(core.history) !== canonicalCatalogJson(C341_HISTORICAL_BASIS)) {
    refuse("PURPOSE_CORE_INVALID");
  }
  const lastWindowEnd = datesInOrder(core.windows);
  const from = timestamp(core.notBefore);
  const until = timestamp(core.expiresAt);
  const recovery = timestamp(core.recoveryUntil);
  if (until <= from || from > timestamp(core.windows[0].effectiveFrom)
    || until < timestamp(core.windows[0].expiresAt)
    || until > lastWindowEnd || recovery < lastWindowEnd || recovery > lastWindowEnd + DAY_MS
    || !Number.isFinite(now) || now < from || now >= until) {
    refuse("PURPOSE_NOT_CURRENT");
  }
}

function git(root, args) {
  return execFileSync("git", ["--no-replace-objects", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args], {
    cwd: root, env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: os.homedir(), LANG: "C", LC_ALL: "C",
      GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_ATTR_NOSYSTEM: "1", GIT_OPTIONAL_LOCKS: "0", GIT_PAGER: "cat" },
    maxBuffer: 32 * 1024 * 1024, timeout: 15_000, stdio: ["ignore", "pipe", "pipe"],
  });
}

function commitParents(root, oid) {
  if (!OID.test(oid)) refuse("COMMIT_INVALID");
  const description = git(root, ["rev-list", "--parents", "--max-count=1", oid]).toString("ascii").trim().split(" ");
  if (description.shift() !== oid || description.some((parent) => !OID.test(parent))) refuse("COMMIT_INVALID");
  return description;
}

function blob(root, oid, filename) {
  return git(root, ["cat-file", "blob", oid + ":" + filename]);
}

export function c341GitProjection(root, oid) {
  if (!OID.test(oid)) refuse("COMMIT_INVALID");
  const bytes = git(root, ["ls-tree", "-r", "-z", "--full-tree", oid]);
  const entries = [];
  let start = 0;
  for (let end = bytes.indexOf(0); end !== -1; end = bytes.indexOf(0, start)) {
    const entry = bytes.subarray(start, end + 1);
    start = end + 1;
    const separator = entry.indexOf(9);
    if (separator === -1 || !/^100(?:644|755) blob [a-f0-9]{40}$/u.test(entry.subarray(0, separator).toString("ascii"))) {
      refuse("TRACKED_OBJECT_TYPE_REFUSED");
    }
    if (entry.subarray(separator + 1, -1).equals(Buffer.from(C341_PURPOSE_FILE))) {
      if (!entry.subarray(0, 6).equals(Buffer.from("100644"))) refuse("DESCRIPTOR_MODE_INVALID");
      continue;
    }
    entries.push(entry);
  }
  if (start !== bytes.length || !entries.length) refuse("TRACKED_OBJECTS_INVALID");
  return digest(Buffer.concat(entries));
}

function verifyEvent(root, envelope, context, head) {
  const { name, event, ref, sha } = context;
  const [base, reviewedHead, ...others] = commitParents(root, head);
  if (sha !== head || base !== envelope.core.base || !reviewedHead || others.length
    || event.repository?.full_name?.toLowerCase() !== REPOSITORY) refuse("GIT_EVENT_INVALID");
  if (name === "pull_request") {
    const pr = event.pull_request;
    if (event.number !== envelope.pullRequestNumber || ref !== "refs/pull/" + event.number + "/merge"
      || pr?.base?.ref !== "main" || pr.base.sha !== base || pr.head?.sha !== reviewedHead
      || pr.base.repo?.full_name?.toLowerCase() !== REPOSITORY || pr.head.repo?.full_name?.toLowerCase() !== REPOSITORY
      || git(root, ["rev-parse", "--verify", "refs/remotes/origin/main"]).toString("ascii").trim() !== base) {
      refuse("PR_GIT_BINDING_INVALID");
    }
  } else if (name !== "push" || ref !== "refs/heads/main" || event.ref !== ref
    || event.before !== base || event.after !== head || event.forced !== false) {
    refuse("MAIN_GIT_BINDING_INVALID");
  }
  if (c341GitProjection(root, head) !== envelope.gitProjectionSha256
    || c341GitProjection(root, reviewedHead) !== envelope.gitProjectionSha256
    || !blob(root, head, C341_PURPOSE_FILE).equals(blob(root, reviewedHead, C341_PURPOSE_FILE))) {
    refuse("GIT_CONTENT_CHANGED");
  }
}

function checkInventory(root, oid, core, now) {
  const catalogBytes = blob(root, oid, CATALOG);
  const observationBytes = blob(root, oid, OBSERVATIONS);
  if (digest(catalogBytes) !== core.catalogSha256 || digest(observationBytes) !== core.history.artifactSha256) {
    refuse("CATALOG_INPUT_CHANGED");
  }
  const catalog = JSON.parse(catalogBytes);
  const historical = JSON.parse(observationBytes);
  const links = catalog.CANCELLATION_LINKS;
  const groups = groupCancellationLinks(links);
  const { sourceGroups } = JSON.parse(blob(root, oid, a6PilotScope(core.scope).manifestFile));
  const inventory = resolveRewardsRecordInventory(deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG));
  const { freshness } = JSON.parse(blob(root, oid, "catalog/surface-contract.json")).surfaces
    .find((surface) => surface.id === "CANCELLATION_LINKS") ?? {};
  const structural = validateObservationArtifact(historical, links, groups, {
    now: new Date(now), requireComplete: true,
  });
  if (inventory.recordDenominator !== 341 || canonicalDigest(inventory) !== core.inventorySha256
    || canonicalDigest(sourceGroups) !== core.sourceGroupsSha256
    || historical.cancellationLinksHash !== core.cancellationUrlSetSha256
    || freshness?.tightDays !== 7 || structural.errors.length || structural.uniqueUrlCount !== 137
    || structural.observedUniqueUrlCount !== 137 || structural.aliasCount !== 202 || structural.observedAliasCount !== 202
    || historical.observations.some((row) => timestamp(row.observedAt) + freshness.tightDays * DAY_MS >= now)) {
    refuse("INVENTORY_OR_ARCHIVAL_STATE_INVALID");
  }
  const bodi = historical.observations.find((row) => row.aliases.includes("beachbody"));
  if (bodi?.httpStatus !== 429 || bodi.reachability !== "ACCESS_RESTRICTED"
    || bodi.cancellationFlowProof !== "NOT_REVIEWED") refuse("RETAINED_BODI_STOP_INVALID");
}

function validSignature(envelope, pinnedKeys, keyId) {
  if (!exactKeys(envelope.signature, ["algorithm", "keyId", "value"])
    || envelope.signature.algorithm !== CATALOG_SIGNATURE_ALGORITHM || envelope.signature.keyId !== keyId
    || !Object.hasOwn(pinnedKeys, keyId) || typeof envelope.signature.value !== "string"
    || !/^[A-Za-z0-9_-]{86}$/u.test(envelope.signature.value)) return false;
  const key = createPublicKey({ key: Buffer.from(pinnedKeys[keyId], "base64url"), type: "spki", format: "der" });
  const signature = Buffer.from(envelope.signature.value, "base64url");
  return key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1"
    && signature.toString("base64url") === envelope.signature.value
    && verify("sha256", Buffer.from(catalogEnvelopeSignaturePayload(envelope)), { key, dsaEncoding: "ieee-p1363" }, signature);
}

function verifiedPurpose(root, head, now, pinnedKeys, keyId) {
  const bytes = blob(root, head, C341_PURPOSE_FILE);
  if (bytes.length > 32_768) refuse("DESCRIPTOR_TOO_LARGE");
  const descriptor = JSON.parse(bytes);
  if (!exactKeys(descriptor, ["type", "schemaVersion", "core", "purposeCoreId", "gitProjectionSha256",
    "programmeRootSha256", "consumerDigests", "pullRequestNumber", "signature"])
    || descriptor.type !== TYPE || ![1, 2].includes(descriptor.schemaVersion)
    || !Number.isSafeInteger(descriptor.pullRequestNumber) || descriptor.pullRequestNumber < 1
    || ![descriptor.purposeCoreId, descriptor.gitProjectionSha256, descriptor.programmeRootSha256].every(
      (value) => typeof value === "string" && SHA.test(value))
    || !exactKeys(descriptor.consumerDigests, ["registration", "full", "scoped"])
    || !Object.values(descriptor.consumerDigests).every((value) => typeof value === "string" && SHA.test(value))
    || !validSignature(descriptor, pinnedKeys, keyId)) refuse("DESCRIPTOR_INVALID");
  const target = compiledC341IsolatedTarget();
  if ((descriptor.schemaVersion === 2) !== Boolean(target)
    || (target && target.purposeCoreId !== descriptor.purposeCoreId)) refuse("ISOLATED_TARGET_MISMATCH");
  validateCore(descriptor.core, now, target);
  if (c341PurposeCoreId(descriptor.core) !== descriptor.purposeCoreId
    || c341GitProjection(root, head) !== descriptor.gitProjectionSha256) refuse("PURPOSE_OR_TREE_CHANGED");
  checkInventory(root, head, descriptor.core, now);
  return { descriptor, descriptorSha256: canonicalDigest(descriptor) };
}

function verifyProgramme(adoption, verified, asOf) {
  const { descriptor, descriptorSha256 } = verified;
  const { records, verification } = adoption;
  if (adoption.descriptorSha256 !== descriptorSha256 || adoption.purposeCoreId !== descriptor.purposeCoreId
    || !exactKeys(verification, ["event", "verify", "freshnessKernelQualification", "promptEvalSmoke", "publication"])
    || verification.event !== "PROTECTED_MAIN_PUSH" || verification.verify !== "SUCCESS"
    || verification.freshnessKernelQualification !== "SUCCESS" || verification.promptEvalSmoke !== "SUCCESS"
    || verification.publication !== "FAILURE" || !Array.isArray(records) || records.length !== 27) {
    refuse("ADOPTION_BINDING_INVALID");
  }
  const programme = records.slice(19);
  const first = programme[0];
  const dates = programme.map((record, index) => ({
    civilDate: record.programme?.windows[index]?.civilDate, effectiveFrom: record.effectiveFrom, expiresAt: record.expiresAt,
  }));
  if (!isC341FinitePilotWindow(first) || first.sourceBasis?.purposeCoreId !== descriptor.purposeCoreId
    || first.approvalReceiptSha256 !== adoption.sourceAuthoritySha256
    || canonicalDigest(first) !== descriptor.programmeRootSha256
    || canonicalCatalogJson(a6FinitePilotProgrammeWindows(first)) !== canonicalCatalogJson(programme)
    || canonicalCatalogJson(dates) !== canonicalCatalogJson(descriptor.core.windows)
    || asOf < timestamp(first.approvedAt) || asOf > timestamp(first.effectiveFrom)) refuse("ADOPTION_PROGRAMME_CHANGED");
}

function hasProgrammeAdoptionShape(adoption) {
  return exactKeys(adoption, ["type", "schemaVersion", "adoptedAt", "head", "descriptorSha256", "purposeCoreId",
    "sourceAuthoritySha256", "renewalRoot", "verification", "records", "signature"])
    && adoption.type === PROGRAMME_ADOPTION && adoption.schemaVersion === 1
    && OID.test(adoption.head) && SHA.test(adoption.sourceAuthoritySha256)
    && typeof adoption.renewalRoot === "string" && path.isAbsolute(adoption.renewalRoot);
}

function verifyConsumerDigests(root, head, verified) {
  for (const [role, source] of Object.entries(CONSUMERS)) {
    if (digest(blob(root, head, source)) !== verified.descriptor.consumerDigests[role]) {
      refuse("ADOPTION_NATIVE_CONSUMER_CHANGED");
    }
  }
}

/**
 * Fixed owner-only read. Results describe existing authority metadata and cannot issue a grant.
 * Admission and transport must still validate the current recorded window and effects.
 */
export function readC341AdoptedProgramme() {
  if (!Object.hasOwn(PRODUCTION_TRUST, PRODUCTION_KEY_ID) || !Object.hasOwn(ADOPTION_TRUST, ADOPTION_KEY_ID)) return null;
  const file = path.join(os.homedir(), ".config/catalystcash/freshness", PROGRAMME_ADOPTION_FILE);
  const bytes = readK1PrivateReleaseFile(file, 512 * 1024);
  const adoption = JSON.parse(bytes);
  if (!hasProgrammeAdoptionShape(adoption) || !validSignature(adoption, ADOPTION_TRUST, ADOPTION_KEY_ID)) {
    refuse("ADOPTION_SIGNATURE_INVALID");
  }
  const adoptedAt = timestamp(adoption.adoptedAt);
  if (Date.now() < adoptedAt || git(ROOT, ["rev-parse", "--verify", "HEAD"]).toString("ascii").trim() !== adoption.head) {
    refuse("ADOPTED_CHECKOUT_CHANGED");
  }
  const verified = verifiedPurpose(ROOT, adoption.head, adoptedAt, PRODUCTION_TRUST, PRODUCTION_KEY_ID);
  const [base, reviewedHead, ...others] = commitParents(ROOT, adoption.head);
  if (base !== verified.descriptor.core.base || !reviewedHead || others.length
    || c341GitProjection(ROOT, reviewedHead) !== verified.descriptor.gitProjectionSha256
    || !blob(ROOT, adoption.head, C341_PURPOSE_FILE).equals(blob(ROOT, reviewedHead, C341_PURPOSE_FILE))) {
    refuse("ADOPTION_PROTECTED_COMMIT_INVALID");
  }
  verifyConsumerDigests(ROOT, adoption.head, verified);
  verifyProgramme(adoption, verified, adoptedAt);
  if (!readK1PrivateReleaseFile(file, 512 * 1024).equals(bytes)) refuse("ADOPTION_FILE_CHANGED");
  return Object.freeze({ ...verified, head: adoption.head, records: adoption.records, renewalRoot: adoption.renewalRoot,
    sourceAuthoritySha256: adoption.sourceAuthoritySha256, executionAuthority: false });
}

function readEvent(environment) {
  const { GITHUB_EVENT_NAME: name, GITHUB_REF: ref, GITHUB_SHA: sha, GITHUB_EVENT_PATH: eventPath } = environment;
  if (!path.isAbsolute(eventPath ?? "") || fs.lstatSync(eventPath).size > 2 * 1024 * 1024) refuse("EVENT_FILE_INVALID");
  return { name, ref, sha, event: JSON.parse(fs.readFileSync(eventPath)) };
}

export function readC341ProtectedReleasePurpose(head) {
  if (!Object.hasOwn(PRODUCTION_TRUST, PRODUCTION_KEY_ID)) refuse("RELEASE_TRUST_HELD");
  captureExactInputs(ROOT, head);
  const verified = verifiedPurpose(ROOT, head, Date.now(), PRODUCTION_TRUST, PRODUCTION_KEY_ID);
  const [base, reviewedHead, ...others] = commitParents(ROOT, head);
  if (base !== verified.descriptor.core.base || !reviewedHead || others.length
    || c341GitProjection(ROOT, reviewedHead) !== verified.descriptor.gitProjectionSha256
    || !blob(ROOT, head, C341_PURPOSE_FILE).equals(blob(ROOT, reviewedHead, C341_PURPOSE_FILE))) {
    refuse("RELEASE_PROTECTED_COMMIT_INVALID");
  }
  return verified;
}

/** The integration lane can only obtain a proof for the exact hosted candidate. */
export async function inspectC341IntegrationPurpose() {
  if (!Object.hasOwn(PRODUCTION_TRUST, PRODUCTION_KEY_ID) || process.env.GITHUB_ACTIONS !== "true") return null;
  const head = git(ROOT, ["rev-parse", "--verify", "HEAD"]).toString("ascii").trim();
  const now = Date.now();
  const verified = verifiedPurpose(ROOT, head, now, PRODUCTION_TRUST, PRODUCTION_KEY_ID);
  verifyEvent(ROOT, verified.descriptor, readEvent(process.env), head);
  captureExactInputs(ROOT, head);
  if (Date.now() >= timestamp(verified.descriptor.core.expiresAt)) refuse("PURPOSE_NOT_CURRENT");
  return Object.freeze({
    type: C341_HISTORY, descriptorSha256: verified.descriptorSha256, observations: 137, aliases: 202,
    current: 0, withheld: 137, publicationAllowed: false, executionAuthority: false,
  });
}

/** Disposable proofs never supply the production key or the integration return type. */
export async function qualifyC341PurposeInTest({ root, context, now, keyId, publicKey }) {
  if (!process.env.NODE_TEST_CONTEXT || !/^c341-test-[a-z0-9-]+$/u.test(keyId)
    || root === ROOT || root.startsWith(ROOT + path.sep)) refuse("TEST_CONFINEMENT_REQUIRED");
  const head = git(root, ["rev-parse", "--verify", "HEAD"]).toString("ascii").trim();
  const verified = verifiedPurpose(root, head, now, { [keyId]: publicKey }, keyId);
  verifyEvent(root, verified.descriptor, context, head);
  return Object.freeze({ type: "C341_DISPOSABLE_TEST_ONLY", ...verified, executionAuthority: false });
}


function testDirectoryIdentity(root) {
  if (typeof root !== "string" || !root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
    || fs.realpathSync(root) !== root) refuse("TEST_CONFINEMENT_REQUIRED");
  const stat = fs.lstatSync(root, { bigint: true });
  if (!stat.isDirectory() || stat.uid !== BigInt(process.getuid()) || (stat.mode & 0o077n)) {
    refuse("TEST_CONFINEMENT_REQUIRED");
  }
  return [stat.dev, stat.ino, stat.uid, stat.mode].join(":");
}

function testAdoptionWitness(file) {
  const identity = () => {
    const stat = fs.lstatSync(file, { bigint: true });
    return [stat.dev, stat.ino, stat.uid, stat.mode, stat.nlink, stat.mtimeNs, stat.ctimeNs, stat.size].join(":");
  };
  const before = identity();
  const body = readK1PrivateReleaseFile(file, 512 * 1024);
  if (before !== identity()) refuse("TEST_ADOPTION_CHANGED");
  return { body, identity: before };
}

/** A process-local proof for the private TEST preclaim reader. Produces no source authority. */
export async function qualifyC341ProgrammeInTest({ root, context, now, keyId, publicKey, renewalRoot,
  adoptionKeyId, adoptionPublicKey }) {
  const testId = /^c341-test-[a-z0-9-]+$/u;
  if (!process.env.NODE_TEST_CONTEXT || !testId.test(keyId) || !testId.test(adoptionKeyId)
    || keyId === adoptionKeyId || publicKey === adoptionPublicKey || !Number.isSafeInteger(now)) {
    refuse("TEST_CONFINEMENT_REQUIRED");
  }
  const checkoutIdentity = testDirectoryIdentity(root), renewalIdentity = testDirectoryIdentity(renewalRoot);
  const file = path.join(renewalRoot, PROGRAMME_ADOPTION_FILE);
  const stored = testAdoptionWitness(file), adoption = JSON.parse(stored.body);
  if (!hasProgrammeAdoptionShape(adoption) || adoption.head !== context.sha || adoption.renewalRoot !== renewalRoot
    || !validSignature(adoption, { [adoptionKeyId]: adoptionPublicKey }, adoptionKeyId)) refuse("TEST_ADOPTION_SIGNATURE_INVALID");
  const adoptedAt = timestamp(adoption.adoptedAt);
  const verified = await qualifyC341PurposeInTest({ root, context, now: adoptedAt, keyId, publicKey });
  const expiry = timestamp(verified.descriptor.core.recoveryUntil);
  if (adoptedAt > now || now >= expiry) refuse("TEST_ADOPTION_NOT_CURRENT");
  verifyConsumerDigests(root, adoption.head, verified);
  verifyProgramme(adoption, verified, adoptedAt);
  const wall = Date.now(), start = process.hrtime.bigint();
  const verify = () => {
    const elapsed = Number(process.hrtime.bigint() - start) / 1e6, current = testAdoptionWitness(file);
    if (!process.env.NODE_TEST_CONTEXT || now + elapsed >= expiry || Math.abs(Date.now() - wall - elapsed) > 1000
      || current.identity !== stored.identity || !current.body.equals(stored.body)
      || testDirectoryIdentity(root) !== checkoutIdentity || testDirectoryIdentity(renewalRoot) !== renewalIdentity
      || git(root, ["rev-parse", "--verify", "HEAD"]).toString("ascii").trim() !== adoption.head) refuse("TEST_ADOPTION_CHANGED");
  };
  verify();
  const handle = Object.freeze(Object.create(null));
  testProgrammes.set(handle, { verify, renewalRoot, descriptor: verified.descriptor, records: adoption.records,
    descriptorSha256: verified.descriptorSha256, sourceAuthoritySha256: adoption.sourceAuthoritySha256, now });
  return handle;
}

export function inspectC341TestProgrammeOrigin(handle, renewalRoot) {
  const origin = testProgrammes.get(handle);
  if (!origin || origin.renewalRoot !== renewalRoot) refuse("TEST_ADOPTION_ORIGIN_REQUIRED");
  origin.verify();
  return Object.freeze({ renewalRoot, descriptor: structuredClone(origin.descriptor),
    descriptorSha256: origin.descriptorSha256, sourceAuthoritySha256: origin.sourceAuthoritySha256,
    records: structuredClone(origin.records), testInstant: origin.now, executionAuthority: false });
}
