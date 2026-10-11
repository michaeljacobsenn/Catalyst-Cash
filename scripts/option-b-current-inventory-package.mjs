#!/usr/bin/env node
// Deterministic CURRENT341 preparation. No transport, signing, selection or ledger writes.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { sha256Bytes, sha256Canonical, isCanonicalIso, exactKeys } from "./catalog-maintenance-adapter-contracts.mjs";
import { buildCatalogRecordWatchPlan, validateCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { buildRewardsEvidenceTargets } from "./catalog-rewards-evidence-audit.mjs";
import { buildTypedRecordAdapterAudit } from "./catalog-typed-record-adapters.mjs";
import { extractCatalogRecordSelectors, validateCatalogRecordResults } from "./catalog-record-census.mjs";
import { EXECUTABLE_INPUTS, executableInputSourceBytes } from "./disposable-governed-tuple.mjs";
import { loadAcceptedNativeRewardsExtractor } from "./rewards-native-extract-preparation.mjs";
import { decodeEvidenceBody } from "./catalog-rewards-evidence-security.mjs";
import { acquisitionState } from "./acquisition-grant-ledger.mjs";
import { deriveRewardsAvailabilityRecords } from "../shared/rewardsRecordIdentity.js";
import { resolveRewardsRecordInventory } from "../shared/rewardsRecordInventory.js";
import { A6_FRESHNESS_CAPACITY, validateA6FreshnessCapacity } from "../shared/a6FreshnessCapacity.js";
import { isExactA6PilotScope } from "../shared/a6PilotScopes.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = "scripts/option-b-current-inventory-package.mjs";
export const CURRENT_INVENTORY_BUILDER_ID = "option-b-current-inventory-package/v2";
export const CURRENT341_BASIS = Object.freeze({
  commit: "9dd0a98a1eddead5f7635823a1b71839d5a45efa",
  file: "catalog/option-b-pilot-manifest-two-record.json",
  sha256: "e66272fc4fa6371590c9558c5bfda853c6ae5c0d1f607199df2dbeb32f19b5c4",
});
export const CURRENT341_LEDGER = Object.freeze({
  path: A6_FRESHNESS_CAPACITY.ledgerPath,
  starts: 884,
  bytes: 141259,
  sha256: "05f66c364c09f01a2979220118b5c70ab20e0db82c65b569dbc87fd40f43aecd",
});
const SCOPE = "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY";
const HASH_CHANGES = Object.freeze(["proofTargetHash", "adapterContractHash"]);
const IDENTITY_FIELDS = Object.freeze(["cardName", "surfaceId", "recordId", "recordValueHash",
  "proofTargetHash", "adapterId", "adapterContractHash", "sourceAuthority", "freshnessSlaDays",
  "sourceUrl", "sourceHost", "allowedHosts", "claimSetHash", "rowFactHash", "sourcePolicyHash", "requiredAssertions"]);
const fail = (code, detail = "") => { throw Object.assign(new TypeError(code + (detail ? ": " + detail : "")), { code }); };
const serialize = value => JSON.stringify(value, null, 2) + "\n";
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const read = (root, name) => fs.readFileSync(path.join(root, name));
const json = (root, name) => JSON.parse(read(root, name));
const git = (root, ...args) => execFileSync("git", args, { cwd: root, maxBuffer: 64 * 1024 * 1024 });
const key = row => row.surfaceId + "\0" + row.recordId;

/** Fixed git bytes, not a caller-supplied basis or adjacent manifest. */
export function readCurrent341Basis({ root = ROOT } = {}) {
  const bytes = git(root, "show", CURRENT341_BASIS.commit + ":" + CURRENT341_BASIS.file);
  if (sha256Bytes(bytes) !== CURRENT341_BASIS.sha256) fail("CURRENT341_BASIS_BYTES_CHANGED");
  const basis = JSON.parse(bytes);
  const { manifestDigest, ...body } = basis;
  if (manifestDigest !== sha256Canonical(body) || basis.schemaVersion !== 1
    || basis.type !== "option-b-supervised-pilot-package"
    || !isExactA6PilotScope(SCOPE, basis.selectedRecords.map(row => row.recordId))
    || basis.operationallyReady !== false || basis.evidenceAuthority !== "RETAINED_V5_BASIS") fail("CURRENT341_BASIS_INVALID");
  return basis;
}

/** Byte verification is separate from the resolver's current usage, and grants nothing. */
export function verifyCurrent341LedgerBytes(bytes, state) {
  const capacity = validateA6FreshnessCapacity(A6_FRESHNESS_CAPACITY);
  if (Date.now() <= Date.parse(capacity.expiresAt)) fail("CURRENT341_CAPACITY_NOT_EXPIRED");
  if (!Buffer.isBuffer(bytes) || bytes.at(-1) !== 10) fail("CURRENT341_LEDGER_TORN");
  const lines = bytes.toString("utf8").split("\n");
  lines.pop();
  if (lines.length !== CURRENT341_LEDGER.starts || bytes.length !== CURRENT341_LEDGER.bytes
    || sha256Bytes(bytes) !== CURRENT341_LEDGER.sha256) fail("CURRENT341_LEDGER_BYTES_CHANGED");
  const prefix = Buffer.from(lines.slice(0, capacity.baselineLines).join("\n") + "\n");
  if (sha256Bytes(prefix) !== capacity.baselineSha256) fail("CURRENT341_LEDGER_PREFIX_CHANGED");
  if (!state || state.ledgerPath !== CURRENT341_LEDGER.path || !state.accountingKnown
    || state.malformedLines !== 0 || state.starts !== CURRENT341_LEDGER.starts
    || state.ceilings?.requestStarts !== 600 || state.remainingStarts !== 0
    || state.reportedBrowserSeconds !== 0) fail("CURRENT341_LEDGER_USAGE_MISMATCH");
  return {
    ledgerPath: CURRENT341_LEDGER.path,
    baselineStarts: CURRENT341_LEDGER.starts,
    baselineLedgerHash: CURRENT341_LEDGER.sha256,
    baselineLedgerBytes: CURRENT341_LEDGER.bytes,
    immutablePrefix: { lines: capacity.baselineLines, starts: capacity.baselineStarts, sha256: capacity.baselineSha256 },
    capacityBinding: structuredClone(capacity),
    capacityStatus: "EXPIRED",
    currentResolverCeiling: state.ceilings.requestStarts,
    currentRemainingStarts: state.remainingStarts,
    envelopeBasis: "EXPIRED_RECORDED_CAPACITY_NOT_CURRENT_ALLOWANCE",
    cumulativeCeiling: capacity.globalCeiling,
    remainingAtBaseline: capacity.globalCeiling - CURRENT341_LEDGER.starts,
    remainingAfterMaximum: capacity.globalCeiling - CURRENT341_LEDGER.starts - 10,
    grantedStarts: 0, nominalPilotStarts: 2, maximumPilotStarts: 10, discoveryStarts: 0,
  };
}

/** Require a complete clean commit; executing imports must equal the declared source. */
export function verifyCurrentInventorySnapshot(root, commit) {
  if (!/^[a-f0-9]{40}$/u.test(commit || "") || git(root, "rev-parse", "HEAD").toString().trim() !== commit) {
    fail("CURRENT341_SNAPSHOT_REQUIRED");
  }
  if (git(root, "status", "--porcelain", "--untracked-files=all").length) fail("CURRENT341_SOURCE_NOT_CLEAN");
  try { git(root, "merge-base", "--is-ancestor", CURRENT341_BASIS.commit, commit); }
  catch { fail("CURRENT341_SNAPSHOT_NOT_DESCENDANT"); }
  const committedNames = new Set(git(root, "ls-files", "-z", "scripts", "shared").toString().split("\0").filter(Boolean));
  const names = git(ROOT, "ls-files", "-z", "scripts", "shared").toString().split("\0").filter(Boolean);
  if (!names.includes(FILE)) names.push(FILE);
  for (const name of names) {
    if (!committedNames.has(name) || !read(root, name).equals(read(ROOT, name))) fail("CURRENT341_EXECUTING_SOURCE_CHANGED", name);
  }
  return { baseCommit: commit, sourceTree: git(root, "rev-parse", commit + "^{tree}").toString().trim(),
    builderSha256: sha256Bytes(read(root, FILE)), qualification: "CLEAN_COMMITTED_SOURCE" };
}

async function replayPreparation(record, root) {
  const retained = record.retainedPreparation;
  if (!/^capture-\d+\.json$/u.test(retained.retainedPackageFile || "")
    || retained.prepared !== true || retained.operationalAuthorization !== false
    || retained.currentOperationalProof !== false || record.currentSemanticEvidence.test !== false) fail("CURRENT341_RETAINED_DOMAIN_INVALID");
  const bytes = fs.readFileSync(path.join(path.dirname(CURRENT341_LEDGER.path),
    "release-evidence-package", retained.retainedPackageFile));
  if (sha256Bytes(bytes) !== retained.retainedPackageBytesHash) fail("CURRENT341_RETAINED_BYTES_CHANGED");
  const capture = JSON.parse(bytes).captures.at(-1);
  const wire = Buffer.from(capture.bodyBase64, "base64");
  const html = decodeEvidenceBody(wire, String(capture.headers["content-encoding"] || "identity").toLowerCase(), 8 * 1024 * 1024);
  const extractor = await loadAcceptedNativeRewardsExtractor({ archiveBytes: read(root, "scripts/runtime-patches/base-runtime.json.gz") });
  const extract = extractor.derive({ captureBytes: html, recipe: extractor.recipe });
  if (sha256Bytes(wire) !== retained.wireResponseHash || sha256Bytes(html) !== retained.decodedHtmlCaptureHash
    || sha256Bytes(extract) !== retained.nativeExtractHash || extract.length !== retained.nativeExtractBytes
    || extractor.parserArchiveHash !== retained.parserArchiveHash || extractor.parserBytesHash !== retained.parserBytesHash
    || extractor.dependencyBytesHash !== retained.dependencyBytesHash || !same(extractor.recipe, retained.recipe)) {
    fail("CURRENT341_RETAINED_PARSER_CHANGED");
  }
}

/** The current watch plan is the authority for record policy and assertions, not an old census. */
export function bindCurrentInventoryRecords({ catalog, appPlan, basis, adapterContractHash }) {
  if (sha256Bytes(Buffer.from(serialize(basis))) !== CURRENT341_BASIS.sha256) fail("CURRENT341_BASIS_BYTES_CHANGED");
  validateCatalogRecordWatchPlan(appPlan);
  const catalogRecords = deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG);
  const inventory = resolveRewardsRecordInventory(catalogRecords);
  if (inventory.recordDenominator !== 341) fail("CURRENT341_INVENTORY_REQUIRED");
  const planRecords = appPlan.records.filter(row => ["REWARDS_CATALOG", "ROTATING_CATEGORIES"].includes(row.surfaceId));
  if (!same(resolveRewardsRecordInventory(planRecords), inventory)
    || !same(planRecords.map(row => [key(row), row.recordValueHash]).sort(),
      catalogRecords.map(row => [key(row), row.recordValueHash]).sort())) fail("CURRENT341_WATCH_PLAN_INVENTORY_MISMATCH");
  if (appPlan.typedAdapterContractHash !== adapterContractHash) fail("CURRENT341_ADAPTER_AUTHORITY_CHANGED");
  const targets = buildRewardsEvidenceTargets(catalog);
  const selectedRecords = basis.selectedRecords.map(prior => {
    const row = planRecords.find(candidate => candidate.recordId === prior.recordId && candidate.surfaceId === prior.surfaceId);
    const target = targets.find(candidate => candidate.cardName === prior.cardName);
    if (!row || !target || target.urlPolicyStatus !== "ALLOWED" || !row.transportEligible || row.tombstone
      || row.minimumAuthoritativeSources !== 1
      || row.additionalSourceRule !== "only-when-one-source-does-not-cover-all-required-fields"
      || !same(row.sourceCandidates, [{ url: target.sourceUrl, hostname: new URL(target.sourceUrl).hostname }])) {
      fail("CURRENT341_SELECTED_SOURCE_CHANGED", prior.cardName);
    }
    const derived = { cardName: prior.cardName, surfaceId: row.surfaceId, recordId: row.recordId,
      recordValueHash: row.recordValueHash, proofTargetHash: row.proofTargetHash, adapterId: row.adapterId,
      adapterContractHash: row.adapterContractHash, sourceAuthority: row.sourceAuthority, freshnessSlaDays: row.freshnessSlaDays,
      sourceUrl: target.sourceUrl, sourceHost: new URL(target.sourceUrl).hostname, allowedHosts: target.allowedHosts,
      claimSetHash: target.claimSetHash, rowFactHash: target.rowFactHash, sourcePolicyHash: target.sourcePolicyHash,
      requiredAssertions: row.requiredAssertions };
    const changed = IDENTITY_FIELDS.filter(field => !same(derived[field], prior[field]));
    if (!same(changed.sort(), [...HASH_CHANGES].sort())) fail("CURRENT341_UNDECLARED_RECORD_CHANGE", prior.cardName + " " + changed.join(","));
    return { ...derived, retainedPreparation: structuredClone(prior.retainedPreparation),
      currentSemanticEvidence: structuredClone(prior.currentSemanticEvidence) };
  });
  if (!isExactA6PilotScope(SCOPE, selectedRecords.map(row => row.recordId))) fail("CURRENT341_SCOPE_CHANGED");
  return { inventory, selectedRecords };
}

export async function buildCurrentInventoryManifestBody(options) {
  if (!exactKeys(options, ["applicationSnapshotCommit", "preparedAt", "root"])
    && !exactKeys(options, ["applicationSnapshotCommit", "preparedAt"])) fail("CURRENT341_OPTIONS_INVALID");
  const { applicationSnapshotCommit, preparedAt, root = ROOT } = options;
  if (!isCanonicalIso(preparedAt) || Date.parse(preparedAt) <= Date.parse(A6_FRESHNESS_CAPACITY.expiresAt)) {
    fail("CURRENT341_PREPARED_AT_REQUIRED");
  }
  const applicationSnapshot = verifyCurrentInventorySnapshot(root, applicationSnapshotCommit);
  const basis = readCurrent341Basis({ root });
  const ledgerBytes = fs.readFileSync(CURRENT341_LEDGER.path);
  const accounting = verifyCurrent341LedgerBytes(ledgerBytes, acquisitionState(CURRENT341_LEDGER.path));
  const catalogBytes = read(root, "public/data/catalog.json");
  const catalog = JSON.parse(catalogBytes);
  const appPlan = await buildCatalogRecordWatchPlan({ root, generatedAt: preparedAt });
  const extraction = await extractCatalogRecordSelectors({ root });
  const registry = extraction.registry;
  const validation = validateCatalogRecordResults({ root, registry,
    contract: json(root, registry.surfaceContractPath), selectorResults: extraction.selectorResults });
  const adapterAudit = buildTypedRecordAdapterAudit({ records: validation.rows,
    pins: json(root, registry.typedRecordAdapterPinsPath),
    externalSurfaceIds: registry.surfaces.filter(row => row.maintenanceClass === "EXTERNAL_RECORD").map(row => row.surfaceId) });
  if (extraction.errors.length || validation.errors.length || adapterAudit.errors.length) fail("CURRENT341_TYPED_ADAPTER_AUDIT_FAILED");
  const adapterContractHash = adapterAudit.contractHash;
  const { inventory, selectedRecords } = bindCurrentInventoryRecords({ catalog, appPlan, basis, adapterContractHash });
  // This reviewed current inventory includes precisely the catalog already adopted at the fixed basis commit.
  if (!catalogBytes.equals(git(root, "show", CURRENT341_BASIS.commit + ":public/data/catalog.json"))) fail("CURRENT341_CATALOG_CHANGED");
  for (const record of selectedRecords) await replayPreparation(record, root);
  verifyCurrentInventorySnapshot(root, applicationSnapshotCommit);
  if (!ledgerBytes.equals(fs.readFileSync(CURRENT341_LEDGER.path))) fail("CURRENT341_LEDGER_CHANGED_DURING_BUILD");
  const overlayFiles = Object.fromEntries(Object.keys(basis.applicationSnapshot.overlayFiles).sort()
    .map(name => [name, sha256Bytes(read(root, name))]));
  return {
    schemaVersion: 2, type: basis.type, preparedAt, applicationSnapshotCommit,
    applicationSnapshot: { ...applicationSnapshot, overlayFiles,
      overlayDigest: sha256Canonical({ baseCommit: applicationSnapshotCommit, overlayFiles }) },
    deliveryTarget: "LOCAL_SUPERVISED_PILOT_PREPARATION",
    excludedDeliveryTargets: structuredClone(basis.excludedDeliveryTargets),
    evidenceAuthority: basis.evidenceAuthority, authorityStatus: "INACTIVE_NO_EXECUTION_AUTHORITY",
    recordInventory: structuredClone(inventory),
    policy: { ...basis.policy, globalRecordDenominator: inventory.recordDenominator,
      currentEligibleRecordCount: 0, currentUnavailableRecordCount: inventory.recordDenominator },
    operationallyReady: false,
    preparationQualification: {
      builder: CURRENT_INVENTORY_BUILDER_ID, pilotScope: SCOPE,
      basisCommit: CURRENT341_BASIS.commit, basisManifestFile: CURRENT341_BASIS.file,
      basisManifestSha256: CURRENT341_BASIS.sha256, basisManifestDigest: basis.manifestDigest,
      recordDeltas: selectedRecords.map((row, index) => ({ recordId: row.recordId, changedFields: [...HASH_CHANGES],
        basis: Object.fromEntries(HASH_CHANGES.map(field => [field, basis.selectedRecords[index][field]])),
        current: Object.fromEntries(HASH_CHANGES.map(field => [field, row[field]])) })),
      currentSelectedRecordsHash: sha256Canonical(selectedRecords),
      sourceGroupsHash: sha256Canonical(basis.sourceGroups),
      nativeByteReplay: "EXACT_RETAINED_BYTES_HISTORICAL_PREPARATION_ONLY",
      retainedEvidenceDomain: "AUTHENTIC_NON_TEST_OPERATIONAL_PREPARATION_NOT_CURRENT_PROOF",
      currentSemanticEvidence: "EVIDENCE_DEBT", freshRecordBoundProofRequired: true,
    },
    admissionGate: structuredClone(basis.admissionGate), selectedRecords,
    omittedStartingTargets: structuredClone(basis.omittedStartingTargets),
    sourceGroups: structuredClone(basis.sourceGroups), accounting,
    inputs: {
      catalogSha256: sha256Bytes(catalogBytes),
      observationsSha256: sha256Bytes(read(root, "catalog/evidence/rewards-evidence-observations.json")),
      maintenanceRegistrySha256: sha256Bytes(read(root, "catalog/maintenance-surface-registry.json")),
      surfaceContractSha256: sha256Bytes(read(root, registry.surfaceContractPath)),
      typedAdapterPinsPath: registry.typedRecordAdapterPinsPath,
      typedAdapterPinsSha256: sha256Bytes(read(root, registry.typedRecordAdapterPinsPath)),
      pilotToolSha256: sha256Bytes(read(root, FILE)),
      historicalToolSha256: sha256Bytes(read(root, "scripts/option-b-pilot-package.mjs")),
      sourceGroupEvidenceSha256: sha256Bytes(read(root, "scripts/source-group-evidence.mjs")),
      boundedWatcherPatchSha256: sha256Bytes(read(root, "scripts/runtime-patches/bounded-pilot.patch")),
      boundedWatcherBuilderSha256: sha256Bytes(read(root, "scripts/prepare-freshness-runtime.mjs")),
      executableWatcherPatchSha256: sha256Bytes(read(root, "scripts/runtime-patches/bounded-executable.patch")),
      executableWatcherInputs: Object.fromEntries(Object.entries(EXECUTABLE_INPUTS).map(([runtimeFile, sourceFile]) =>
        [sourceFile, sha256Bytes(executableInputSourceBytes(runtimeFile, read(root, sourceFile)))])),
      watchPlanCanonicalHash: appPlan.planCanonicalHash, watchPlanRecordContractHash: appPlan.recordContractHash,
      watchPlanTypedAdapterContractHash: adapterContractHash,
    },
    authority: structuredClone(basis.authority),
    regenerationRules: [...basis.regenerationRules,
      "CURRENT341 preparation grants zero starts; the expired 103-start reservation is historical accounting only.",
      "Schema-2 admission requires current record-bound native proof and every distinct operational authority."],
  };
}

export function currentInventoryManifestBytes(body) {
  return Buffer.from(serialize({ ...body, manifestDigest: sha256Canonical(body) }));
}

/** Independent reconstruction from trusted code and fixed authorities; no manifest field is carried through. */
export async function validateCurrentInventoryManifestBytes(bytes, { root = ROOT } = {}) {
  if (!Buffer.isBuffer(bytes)) fail("CURRENT341_MANIFEST_BYTES_REQUIRED");
  const manifest = JSON.parse(bytes);
  const { manifestDigest, ...body } = manifest;
  if (body.preparationQualification?.builder !== CURRENT_INVENTORY_BUILDER_ID
    || manifestDigest !== sha256Canonical(body)) fail("CURRENT341_MANIFEST_DIGEST_MISMATCH");
  const rebuilt = await buildCurrentInventoryManifestBody({
    root, applicationSnapshotCommit: body.applicationSnapshotCommit, preparedAt: body.preparedAt,
  });
  if (!bytes.equals(currentInventoryManifestBytes(rebuilt))) fail("CURRENT341_MANIFEST_REBUILD_MISMATCH");
  return { manifestDigest, inventory: rebuilt.recordInventory, authorizedStarts: 0, operationallyReady: false };
}

function externalManifestPath(input) {
  if (!input || !path.isAbsolute(input)) fail("CURRENT341_EXTERNAL_MANIFEST_REQUIRED");
  const destination = path.resolve(input);
  const roots = [ROOT, fs.realpathSync(ROOT)];
  const insideSource = candidate => roots.some(root => candidate === root || candidate.startsWith(root + path.sep));
  if (insideSource(destination)) fail("CURRENT341_EXTERNAL_MANIFEST_REQUIRED");
  try {
    const parent = fs.realpathSync(path.dirname(destination));
    if (parent !== path.dirname(destination) || insideSource(parent) || !fs.lstatSync(parent).isDirectory()) {
      fail("CURRENT341_EXTERNAL_MANIFEST_REQUIRED");
    }
    const entry = fs.lstatSync(destination, { throwIfNoEntry: false });
    if (entry && !entry.isFile()) fail("CURRENT341_EXTERNAL_MANIFEST_REQUIRED");
  } catch { fail("CURRENT341_EXTERNAL_MANIFEST_REQUIRED"); }
  return destination;
}

export async function runCurrentInventoryPackage(args = process.argv.slice(2)) {
  const prepare = args.includes("--prepare");
  const check = args.includes("--check");
  const allowed = prepare ? ["--manifest=", "--application-snapshot=", "--prepared-at="] : ["--manifest="];
  if (prepare === check || args.some(arg => !["--prepare", "--check"].includes(arg)
    && !allowed.some(prefix => arg.startsWith(prefix))) || new Set(args.map(arg => arg.split("=")[0])).size !== args.length) {
    fail("CURRENT341_USAGE");
  }
  const option = name => args.find(arg => arg.startsWith("--" + name + "="))?.slice(name.length + 3);
  const destination = externalManifestPath(option("manifest"));
  if (check) {
    process.stdout.write(serialize(await validateCurrentInventoryManifestBytes(fs.readFileSync(destination))));
    return;
  }
  const body = await buildCurrentInventoryManifestBody({
    applicationSnapshotCommit: option("application-snapshot"), preparedAt: option("prepared-at"),
  });
  const bytes = currentInventoryManifestBytes(body);
  // Construct and rebuild before a new local artifact can be written; never replace an existing package.
  await validateCurrentInventoryManifestBytes(bytes);
  const descriptor = fs.openSync(externalManifestPath(destination), "wx", 0o600);
  try { fs.writeFileSync(descriptor, bytes); fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
  process.stdout.write(serialize({ manifestPath: destination, manifestSha256: sha256Bytes(bytes), authorizedStarts: 0 }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runCurrentInventoryPackage();
