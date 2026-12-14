// Reconstructed current341 basis only. No source acquisition, signing, selection or live authority.
import fs from "node:fs";
import os from "node:os";
import { A6_C237_CAPACITY, a6C265RenewedFiniteCapacity, a6C341FiniteCapacity, a6FinitePilotProgrammeWindows } from "../shared/a6FreshnessCapacity.js";
import { types } from "node:util";
import { validateA6PilotAllocation } from "../shared/a6PilotAllocation.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID, PINNED_CATALOG_PUBLIC_KEYS } from "../shared/catalogSigningKeys.js";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sha256Bytes, sha256Canonical, exactKeys, isCanonicalIso } from "./catalog-maintenance-adapter-contracts.mjs";
import { buildCatalogRecordWatchPlan, validateCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { buildRewardsEvidenceTargets } from "./catalog-rewards-evidence-audit.mjs";
import { deriveRewardsAvailabilityRecords } from "../shared/rewardsRecordIdentity.js";
import { resolveRewardsRecordInventory } from "../shared/rewardsRecordInventory.js";
import { pilotInventoryContract } from "../shared/a6PilotInventory.js";
import { isExactA6PilotScope } from "../shared/a6PilotScopes.js";
import { createExactTuple, exactTupleReference, verifyExactTuple } from "./freshness-exact-tuple.mjs";
import { C341_ISOLATED_RUNTIME_SOURCE, EXECUTABLE_INPUTS, c341IsolatedRuntimeTrust,
  executableInputSourceBytes, productionExecutableInputSourceBytes } from "./executable-runtime-inputs.mjs";
import { C341_HISTORY, C341_STATUS, inspectC341TestProgrammeOrigin, readC341AdoptedProgramme } from "./freshness-k1-pilot-purpose.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CURRENT341_OPERATIONAL_BASIS_BUILDER = "option-b-current-inventory-operational-basis/v2";
const SCOPE = "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY";
const FIELDS = ["cardName", "surfaceId", "recordId", "recordValueHash", "proofTargetHash", "adapterId",
  "adapterContractHash", "sourceAuthority", "freshnessSlaDays", "sourceUrl", "sourceHost", "allowedHosts",
  "claimSetHash", "rowFactHash", "sourcePolicyHash", "requiredAssertions"];
const fail = code => { throw new TypeError("current341 operational basis: " + code); };
const same = (left, right) => sha256Canonical(left) === sha256Canonical(right);
const key = row => row.surfaceId + "\0" + row.recordId;
const read = name => fs.readFileSync(path.join(ROOT, name));
const serialize = body => Buffer.from(JSON.stringify({ ...body, manifestDigest: sha256Canonical(body) }, null, 2) + "\n");

/** Pure reconciliation is not an authenticated receipt; only the complete builder authenticates its foundation. */
export function reconcileCurrent341Records({ catalog, plan, foundation }) {
  validateCatalogRecordWatchPlan(plan);
  const inventory = resolveRewardsRecordInventory(deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG));
  if (inventory.recordDenominator !== 341 || !same(inventory, foundation.recordInventory)
    || pilotInventoryContract(foundation).recordDenominator !== 341) fail("INVENTORY_MISMATCH");
  const records = plan.records.filter(row => ["REWARDS_CATALOG", "ROTATING_CATEGORIES"].includes(row.surfaceId));
  const catalogRecords = deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG);
  if (!same(resolveRewardsRecordInventory(records), inventory)
    || !same(records.map(row => [key(row), row.recordValueHash]).sort(),
      catalogRecords.map(row => [key(row), row.recordValueHash]).sort())) fail("WATCH_PLAN_ROSTER_MISMATCH");
  const targets = buildRewardsEvidenceTargets(catalog);
  const selectedRecords = foundation.selectedRecords.map(prior => {
    const row = records.find(candidate => key(candidate) === key(prior));
    const target = targets.find(candidate => candidate.cardName === prior.cardName);
    if (!row || !target || target.urlPolicyStatus !== "ALLOWED" || row.tombstone || !row.transportEligible
      || row.minimumAuthoritativeSources !== 1
      || row.additionalSourceRule !== "only-when-one-source-does-not-cover-all-required-fields"
      || !same(row.sourceCandidates, [{ url: target.sourceUrl, hostname: new URL(target.sourceUrl).hostname }])
      || prior.currentSemanticEvidence?.test !== false
      || prior.retainedPreparation?.currentOperationalProof !== false
      || prior.retainedPreparation?.operationalAuthorization !== false) fail("SELECTED_SOURCE_OR_DOMAIN_CHANGED");
    const derived = { cardName: target.cardName, surfaceId: row.surfaceId, recordId: row.recordId,
      recordValueHash: row.recordValueHash, proofTargetHash: row.proofTargetHash, adapterId: row.adapterId,
      adapterContractHash: row.adapterContractHash, sourceAuthority: row.sourceAuthority,
      freshnessSlaDays: row.freshnessSlaDays, sourceUrl: target.sourceUrl,
      sourceHost: new URL(target.sourceUrl).hostname, allowedHosts: target.allowedHosts,
      claimSetHash: target.claimSetHash, rowFactHash: target.rowFactHash, sourcePolicyHash: target.sourcePolicyHash,
      requiredAssertions: row.requiredAssertions };
    if (FIELDS.some(field => !same(derived[field], prior[field]))
      || row.adapterContractHash !== plan.typedAdapterContractHash) fail("CURRENT_CLAIM_BINDING_DRIFT");
    return { ...structuredClone(prior), ...derived };
  });
  if (!isExactA6PilotScope(SCOPE, selectedRecords.map(row => row.recordId))) fail("SCOPE_CHANGED");
  const sourceGroups = selectedRecords.map((row, index) => ({ index, sourceUrl: row.sourceUrl,
    sourceHost: row.sourceHost, recordIds: [row.recordId], nominalStarts: 1, maximumStarts: 5 }));
  if (!same(sourceGroups, foundation.sourceGroups)) fail("SOURCE_GROUP_BINDING_DRIFT");
  return { recordInventory: inventory, selectedRecords, sourceGroups };
}

export async function buildCurrent341OperationalBasis(options) {
  if (!exactKeys(options, ["frozenRoot", "manifestPath", "sourceCommit", "reconciledAt"])) fail("EXACT_OPTIONS_REQUIRED");
  const { frozenRoot, manifestPath, sourceCommit, reconciledAt } = options;
  if (!isCanonicalIso(reconciledAt) || Date.parse(reconciledAt) > Date.now()) fail("RECONCILIATION_TIME_INVALID");
  // Selector preflight owns consumer evaluation; compatibility-only imports must not load it.
  const { verifyHistoricalCurrent341Basis } = await import("./freshness-current341-historical-basis.mjs");
  const { FROZEN_CURRENT341_PREPARATION: pins } = await import("./freshness-current341-preparation-consumption.mjs");
  const basis = verifyHistoricalCurrent341Basis({ frozenRoot, manifestPath, sourceCommit });
  const foundationBytes = fs.readFileSync(manifestPath);
  if (sha256Bytes(foundationBytes) !== pins.manifestSha256) fail("FOUNDATION_CHANGED");
  const foundation = JSON.parse(foundationBytes), catalogBytes = read("public/data/catalog.json");
  if (Date.parse(reconciledAt) < Date.parse(foundation.preparedAt)
    || sha256Bytes(catalogBytes) !== foundation.inputs.catalogSha256) fail("FOUNDATION_CATALOG_OR_TIME_CHANGED");
  const tuple = createExactTuple({ applicationRoot: ROOT, implementationRoot: ROOT,
    applicationCommit: sourceCommit, implementationCommit: sourceCommit });
  const plan = await buildCatalogRecordWatchPlan({ root: ROOT, generatedAt: reconciledAt });
  const reconciled = reconcileCurrent341Records({ catalog: JSON.parse(catalogBytes), plan, foundation });
  const runtimeInputs = Object.fromEntries(Object.entries(EXECUTABLE_INPUTS).map(([runtimeFile, sourceFile]) =>
    [sourceFile, sha256Bytes(executableInputSourceBytes(runtimeFile, read(sourceFile)))]));
  verifyExactTuple({ tuple, applicationRoot: ROOT, implementationRoot: ROOT });
  if (sha256Bytes(fs.readFileSync(basis.fullCurrentUsage.ledgerPath)) !== basis.fullCurrentUsage.sha256
    || !fs.readFileSync(manifestPath).equals(foundationBytes)) fail("INPUT_CHANGED_DURING_RECONCILIATION");
  const body = {
    schemaVersion: 2, type: "option-b-supervised-pilot-package", preparedAt: reconciledAt,
    applicationSnapshotCommit: sourceCommit,
    applicationSnapshot: { baseCommit: sourceCommit, sourceTree: tuple.application.tree,
      qualification: "CLEAN_COMMITTED_SOURCE", sourceDigest: tuple.application.digest },
    deliveryTarget: "OFFLINE_QUALIFICATION_ONLY",
    evidenceAuthority: foundation.evidenceAuthority, authorityStatus: "INACTIVE_NO_EXECUTION_AUTHORITY",
    operationallyReady: false, recordInventory: reconciled.recordInventory,
    policy: structuredClone(foundation.policy),
    preparationQualification: { builder: CURRENT341_OPERATIONAL_BASIS_BUILDER, pilotScope: SCOPE,
      currentSemanticEvidence: "EVIDENCE_DEBT", currentSemanticClaimBindingDrift: [],
      freshRecordBoundProofRequired: true, authorizedStarts: 0, localReconciliationIsSourceObservation: false,
      retainedEvidenceDomain: "HISTORICAL_NOT_CURRENT_OPERATIONAL_PROOF",
      currentSelectedRecordsHash: sha256Canonical(reconciled.selectedRecords),
      sourceGroupsHash: sha256Canonical(reconciled.sourceGroups) },
    foundation: { sourceCommit: basis.sourceCommit, sourceTree: basis.sourceTree,
      sourceDigest: basis.sourceDigest, builderSha256: basis.builderSha256,
      manifestDigest: basis.manifestDigest, manifestSha256: basis.manifestSha256,
      historicalLedger: structuredClone(basis.historicalLedger),
      actualGrantLapseSha256: basis.actualGrantLapseSha256, reconstruction: basis.reconstruction },
    selectedRecords: reconciled.selectedRecords, sourceGroups: reconciled.sourceGroups,
    admissionGate: structuredClone(foundation.admissionGate),
    accounting: { ledgerPath: basis.fullCurrentUsage.ledgerPath, baselineStarts: basis.fullCurrentUsage.starts,
      baselineLedgerHash: basis.fullCurrentUsage.sha256, baselineLedgerBytes: basis.fullCurrentUsage.bytes,
      immutablePrefix: structuredClone(foundation.accounting.immutablePrefix),
      fullCurrentUsage: structuredClone(basis.fullCurrentUsage),
      capacityBinding: structuredClone(foundation.accounting.capacityBinding), capacityStatus: "EXPIRED",
      cumulativeCeiling: foundation.accounting.cumulativeCeiling, grantedStarts: 0,
      reservationStatus: "HISTORICAL_NOT_ACTIVE_PERMISSION", nominalPilotStarts: 2, maximumPilotStarts: 10,
      discoveryStarts: 0 },
    localMaintenanceTuple: exactTupleReference(tuple),
    inputs: { catalogSha256: sha256Bytes(catalogBytes), watchPlanCanonicalHash: plan.planCanonicalHash,
      watchPlanRecordContractHash: plan.recordContractHash, typedAdapterContractHash: plan.typedAdapterContractHash,
      executableWatcherInputs: runtimeInputs, builderSha256: sha256Bytes(read("scripts/option-b-current-inventory-operational.mjs")) },
    authority: structuredClone(foundation.authority),
    excludedDeliveryTargets: structuredClone(foundation.excludedDeliveryTargets),
  };
  return { bytes: serialize(body), tuple };
}

/** Entire reconstruction from fixed foundation/current source; no supplied body field becomes authority. */
export async function validateCurrent341OperationalBasis(bytes, { frozenRoot, manifestPath }) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 256 * 1024) fail("BASIS_BYTES_REQUIRED");
  const manifest = JSON.parse(bytes), { manifestDigest, ...body } = manifest;
  if (body.preparationQualification?.builder !== CURRENT341_OPERATIONAL_BASIS_BUILDER
    || manifestDigest !== sha256Canonical(body)) fail("BASIS_DIGEST_MISMATCH");
  if (body.deliveryTarget !== "OFFLINE_QUALIFICATION_ONLY" || body.authorityStatus !== "INACTIVE_NO_EXECUTION_AUTHORITY"
    || body.operationallyReady !== false || body.accounting?.grantedStarts !== 0
    || body.preparationQualification.currentSemanticEvidence !== "EVIDENCE_DEBT"
    || body.preparationQualification.freshRecordBoundProofRequired !== true) fail("INACTIVE_BASIS_REQUIRED");
  const rebuilt = await buildCurrent341OperationalBasis({ frozenRoot, manifestPath,
    sourceCommit: body.applicationSnapshotCommit, reconciledAt: body.preparedAt });
  if (!rebuilt.bytes.equals(bytes)) fail("BASIS_RECONSTRUCTION_MISMATCH");
  return Object.freeze({ type: "verified-inactive-current341-operational-basis",
    manifestDigest, recordInventory: pilotInventoryContract(manifest), authorizedStarts: 0,
    operationallyReady: false, operationalAuthorization: false, domain: "OFFLINE_QUALIFICATION_ONLY" });
}


// The accepted reconciliation stays an inactive historical basis. Current admission
// preparation binds it to today's exact source/package and actual ledger prefix;
// it issues no grant, source proof, signature, selection, claim or activation.
export const CURRENT341_ADMISSION_PREPARATION_BUILDER = "option-b-current-inventory-admission-preparation/v2";
export const CURRENT341_C265_ADMISSION_BUILDER = "option-b-current-inventory-admission-preparation/v3";
export const CURRENT341_C341_ADMISSION_BUILDER = "option-b-current-inventory-admission-preparation/c341-v1";

export function isCurrent341AdmissionBuilder(builder) {
  return builder === CURRENT341_ADMISSION_PREPARATION_BUILDER || isCurrent341FiniteAdmissionBuilder(builder);
}

export function isCurrent341FiniteAdmissionBuilder(builder) {
  return builder === CURRENT341_C265_ADMISSION_BUILDER || builder === CURRENT341_C341_ADMISSION_BUILDER;
}

// Factual closeout binding only. Never a source/adoption registry or an active capacity grant.
const ACCEPTED_C237_SOURCE_CLOSEOUT = Object.freeze({
  file: "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/automated-freshness-resume-20261011/C238-ACTUAL-ONEGET-OUTCOME-RECONCILIATION.json",
  sha256: "c0e1c5b1b303af5defdf2d30cef7c92d77dc30701d70bd7a192ebdb48babd902",
  adoptionFile: "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/automated-freshness-resume-20261011/C238-POPULATED-ONEGET-ADOPTION.json",
  adoptionSha256: "f380fe22037cacbf7a2a294e9353b75a1a008b55b3cb3005fd94a5a5af684aa6",
  sourceRecordSha256: "f3d42382e4342b9eab0bffa94452cf17635253ea5b480d63750a6815d05fb507",
});
const ACCEPTED_C265_SOURCE_CLOSEOUT = Object.freeze({
  "file": "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/automated-freshness-resume-20261011/C265-EXACT-SOURCE-POSTRUN-RECONCILIATION.json",
  "sha256": "52875b56e0511aea07057ab2a9d8fe0ee3ba4556a107ad951972c25ef6491ac1",
  "adoptionFile": "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/automated-freshness-resume-20261011/C265-EXACT-POPULATED-SOURCE-ADOPTION.json",
  "adoptionSha256": "84cdef2c4d80ed786fa6047d4415fe2b803da302716f08599d8b9114d9245f58",
  "sourceRecordSha256": "886b4218b64b474421d0f99bb00706175ca4bf692140af60f895ea5d93f44ebc"
});
// Only an independently accepted exact live closeout can populate this pin.
const ACCEPTED_C265_RENEWAL_CLOSEOUT = Object.freeze({
  "file": "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/automated-freshness-resume-20261011/C328-EXACT-SOURCE-POSTRUN-RECONCILIATION.json",
  "sha256": "46a6ac41615650a0e19ad7bb5223b9e76c2f4f977519a37326767d34633de279",
  "adoptionFile": "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/automated-freshness-resume-20261011/C328-EXACT-POPULATED-SOURCE-ADOPTION.json",
  "adoptionSha256": "b4191f4a580f178e96140043e6f58f99c78767c142ce09c8cec60c5cfb5a2501",
  "sourceRecordSha256": "219032398e2b27c6de58b73fa0a15fa78ad3e3eda896f2c777a7a38d4018f119",
  "priorPublicObservationFile": "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/automated-freshness-resume-20261011/C328-PRIOR-PUBLIC-C265-OBSERVATIONS.json"
});
const ACCEPTED_CURRENT341_BASIS = Object.freeze({
  commit: "0b15faef8fe9005d46d1fe034dc7ddc481ba1d17",
  manifestSha256: "bdd8e43dc98a114d6bbb0e7ebbef02ce17430a47c430c9158e5d314ba13c00fd",
  manifestDigest: "e85dc61c705f9611f443b6a9fd571062488254c8004f7db7503e7c632113be39",
});
function admissionParameters(input, fields) {
  if (!input || typeof input !== "object" || types.isProxy(input)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) fail("ADMISSION_OWN_DATA_REQUIRED");
  const descriptors = Object.getOwnPropertyDescriptors(input), names = Reflect.ownKeys(descriptors);
  if (names.some(name => typeof name !== "string") || names.sort().join() !== [...fields].sort().join()
    || names.some(name => !descriptors[name].enumerable || !Object.hasOwn(descriptors[name], "value")))
    fail("ADMISSION_OWN_DATA_REQUIRED");
  return Object.fromEntries(names.map(name => [name, descriptors[name].value]));
}
function admissionBytes(file, maximum = 4 * 1024 * 1024) {
  if (typeof file !== "string" || !path.isAbsolute(file) || path.resolve(file) !== file
    || fs.realpathSync(file) !== file) fail("ADMISSION_PATH_REFUSED");
  const before = fs.lstatSync(file, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n
    || before.uid !== BigInt(process.getuid()) || before.mode & 0o022n || before.size > BigInt(maximum))
    fail("ADMISSION_FILE_REFUSED");
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const opened = fs.fstatSync(fd, { bigint: true }), value = fs.readFileSync(fd), after = fs.lstatSync(file, { bigint: true });
    for (const key of ["dev", "ino", "uid", "mode", "nlink", "size", "mtimeNs", "ctimeNs"])
      if (opened[key] !== before[key] || after[key] !== before[key]) fail("ADMISSION_FILE_CHANGED");
    if (BigInt(value.length) !== before.size) fail("ADMISSION_FILE_CHANGED");
    return value;
  } finally { fs.closeSync(fd); }
}
function admissionPrefix(bytes, starts) {
  if (!Number.isSafeInteger(starts) || starts < 884) fail("ADMISSION_BASELINE_REFUSED");
  let end = 0;
  for (let index = 0; index < starts; index++) {
    const next = bytes.indexOf(10, end);
    if (next < 0) fail("ADMISSION_BASELINE_REFUSED");
    end = next + 1;
  }
  return bytes.subarray(0, end);
}
const productionAdmissionReceipts = new WeakMap();
function assertAdmissionProductCompatibility(tuple, builder) {
  const isProduct = name => /^(src|shared|worker)\//u.test(name)
    || ["public/data/catalog.json", "catalog/maintenance-surface-registry.json",
      "catalog/surface-contract.json", "catalog/typed-record-adapter-pins.json"].includes(name);
  const app = Object.fromEntries(Object.entries(tuple.application.files).filter(([name]) => isProduct(name)));
  const implementation = Object.fromEntries(Object.entries(tuple.implementation.files).filter(([name]) => isProduct(name)));
  const pairs = {
    "shared/a6FreshnessCapacity.js": ["72edf9f1dfc55eff541146bcf76aeff6e065210a9007d7598eba90b997da873f",
      "944faebe60222ea0f7fa3b97eae519a3e70b4a45cb55954a570c1e1c4893a0f2"],
    "shared/a6PilotAllocation.js": ["3c0a2d1a4750e073d2be5efd1d2f9c3f5d4c9452c9a47c46e6add898c5c9aba9",
      "05d8ec419088ec8bf12387d347816690a8bca4897ab86679d34d591a85ea9520"],
    "worker/src/routes/catalogControlA6FiniteProgramme.test.js": ["d7da195c8741271d352e1d60c749892ac18ed985db0f8250e75123e6a0e7ac8e",
      "498a2e9c3b19bf4461f9a36a3adf73044e7819e744753194e292a04e121717a0"],
    "shared/a6ScopedCaptureLiveness.js": ["d916afeb1c0762e3cbdc59929b3cd1338205a2714847c769f94b16bbb96c9be9",
      "1b80142f957eaf41fe3b048030791f382161c8bffe34bb19fcc217c1ef777054"],
    "worker/src/routes/catalogControlA6Authority.js": ["b5d34496b962b24a4cd8eb209f8bc8a61415c8be9238d030acb8fbb9a54880af",
      "9dcd3a36e5a22d0c5f51aa338b078e3368af28ce7a5ac483c1772135860d3cae"],
    "worker/src/routes/catalogControlA6Authority.test.js": ["f31b34d6c1fc1a88d31b60fa017b1223569b8aaf525fbd9d543662092bfcc4a7",
      "b4225813025630fc03e83dcdb9e28be453d7e9ced8b208813c05e71a23583e6a"],
    "worker/src/routes/catalogControlA6AuthorityControl.js": ["52fdd4cef5e158e3ac2c9e68a4cf3b647c91b689ef592ae765195e10b668866d",
      "22ac16ccde6f85b675bf1fc58372a8cc85d4cb018472ccec03f2b6651696aa6d"],
    "worker/src/routes/catalogControlA6AuthorityTestSupport.js": ["147479458e5ec7a8727dd9ab53b0268950e314d5708baa10cad29f5e8d7dd6ac",
      "89be3f3dde24f614869fdde9c2669d633d32aa5a977dd28f8bbabec1bff26117"],
    "worker/src/routes/catalogControlA6AuthorityWitness.js": ["6b162b1fa9c8a48f295562a261655f290287933239d0f522340065b48cd51f18",
      "7eb3a0c13ef3417ff7c5314eb23e2d1f520e1fec0ed1ddd39c9cf463aa36dd7d"],
    "worker/src/routes/catalogControlA6AuthorityWitness.test.js": ["4e148d8c3fbfdc38aa5ec75e55b6f82fe1e4af4d78953b1849931c1a98bd40ab",
      "f51fefb89b868736315c4d06d25f23c8eed554f29700ae8a540bcbaf65695d3d"],
    "worker/src/routes/catalogControlCaptureLiveness.js": ["dd6c81ef3dc756bc368430e83d6e225c14d1883b214fda2a2674ee8840c82b87",
      "deb1e28ca48b92d02b8f76ce65d3cf7885c0198f2d97d2111e1425da16cb7604"],
    "worker/src/routes/catalogControlScheduled.js": ["667efd5d19f5ec1ef650cb7c567a6c2b50b7b124cca54ff3ef6dcf27d66a4492",
      "ae0b0e11fca72c63907fe8e287e5a5c203d85a44b898c02b58cacc12a17d6081"],
    "worker/src/routes/catalogControlScheduled.test.js": ["d184ef4fd65711373c3f0d692c99eb5af2113dbe04141bc8f0818c0ffc2304ca",
      "87c73e53b66c53f5257c6511618dfd73526be56f743b73632b2b571462ae41a8"],
  };
  // PR62 integrated the exact stale-fixture boundary test. Admit only that exact test pair and the Worker operating-binding pairs above.
  // All other product and test bytes remain exact.
  pairs["src/modules/publicWelcomeBonusCatalog.test.js"] = [
    "fcb9599084ca1e83a6e85ab67fc23eae3eeb76682983c0ed91142a6f53416ccb",
    "448b1d0ce0dd1f5458201418dc9b54630dec070ddbb19a2ff45cdf38ec90554d",
  ];
  const isolatedPairs = {
    "shared/a6FreshnessCapacity.js": ["72edf9f1dfc55eff541146bcf76aeff6e065210a9007d7598eba90b997da873f",
      "18f603aab8225805cf194728cc4ab13971ab209688d429875cf5cc1ee7f2577b"],
    "worker/src/routes/catalogControlA6Authority.js": ["b5d34496b962b24a4cd8eb209f8bc8a61415c8be9238d030acb8fbb9a54880af",
      "95919459683a9ba5d62e21117a50735b65966ca63fa04a7f3db8ec769826a233"],
    "worker/src/routes/catalogControlA6AuthorityControl.js": ["52fdd4cef5e158e3ac2c9e68a4cf3b647c91b689ef592ae765195e10b668866d",
      "87530601383e72a7826751ffb209e6ea4f94eed924269a432597d0722d390f1d"],
    "worker/src/routes/catalogControlCaptureLiveness.js": ["dd6c81ef3dc756bc368430e83d6e225c14d1883b214fda2a2674ee8840c82b87",
      "32b848598f2599fd6b98e4aa3055f29615722e88a2811310896499e876788927"],
    "worker/src/routes/catalogControlCompilerDelivery.js": ["162f59bd9c9c3ac9523d0b91e9eabec6bbc498acb4a7fc069ccb34d88db76859",
      "9f47feaff0db76bae60653dd36d6c327addba6b0f7ec39a9fabd295825397484"],
    "worker/src/routes/catalogControlK1PilotPurpose.js": [null,
      "92bcc00fa67e50e68ae46803205a16bb2263d1339838a278fce6909c4aad5aab"],
    "worker/src/routes/catalogControlLiveReadiness.js": ["730cb7a9d91671dc618f02ae1b793966e8a97ffefef141a3f57985b68e2fb80f",
      "75b83d08bbe38d312c0dee1a8d066cfdfedce5a3e7f914b40ca38ae9c44e3875"],
    "worker/src/routes/catalogControlScheduled.js": ["667efd5d19f5ec1ef650cb7c567a6c2b50b7b124cca54ff3ef6dcf27d66a4492",
      "5fe618ff008a101331e66904eda525f72f53daa0d570f660091d293804949940"],
    "worker/src/routes/catalogControlScopedNotice.js": ["462108e14d9273e8b609b9579007650022ac33a60c9d3437e73cf7d8dbffabad",
      "b584cacb5da599caee2449305a5583f35d0b8452a207b67ad56af9e495f3f5c8"],
    "worker/src/routes/catalogControlScopedOccurrence.js": ["bc9d98b68e70796317330a7ccf29ba1cae8a0f007a8ff11db044844a5830b4ef",
      "29c0dc014e9765fcea98d16ea27987d0461f58018a315028d5fe3f9571fcefc8"],
    "worker/src/routes/catalogControlScopedOutbox.js": ["56306cb1006e6db31529ee3fc1296bbf94b309876da15a22018c163ed881605c",
      "9127d4fea81590fdaad89f0faba889fbf0f3f4144c2fbff0d28f32228862fcf2"],
    "worker/src/routes/catalogRoutes.js": ["e0f6e5eb36513f6faf4c4ec42cb2d1563330eeb698ad4c3069db6e39e93340cb",
      "f44af73a1128f4061960cf829690598d2eb751a41a453650994e0167fc7e6790"],
    "worker/src/routes/catalogRoutes.test.js": ["87607f4258cffc7e4e2bfe908113dae44ad7be15977586b447ccf867c163c304",
      "80984142a9f06104e8683c4b69b9ab4bf6ab8b84c9988928ab9a47b33aef6f9b"],
    "worker/src/routes/catalogRuntimeValidity.js": ["a1924bedf5d3ba5c3ff475e2c6bc81ee9949672d0f7327e181d01b20730c6da4",
      "2f173bcd21233ee19ad1b59fafbc024696e724aad3722cc86a9fe69ffe3b1bf4"],
    "worker/src/routes/catalogControlScheduled.test.js": ["d184ef4fd65711373c3f0d692c99eb5af2113dbe04141bc8f0818c0ffc2304ca",
      "2a8af672aaf1001347a1f1a14c752783caf7c72411ab5dfd093f8e6158336843"],
    "worker/src/routes/catalogControlRoutes.js": ["f269b20d7749557bc8b95599c142e07fd474beadc7bd5f39b18bdcef277db3b1",
      "16902b9f4777b7553bed4a2304767ee75135851a8a1aff8e8c907605c6583a6a"],
    "worker/src/routes/catalogControlScopedNotice.test.js": ["5ca4980ac07fd9ff71cafa218bebfc84758b3a496201616fe6b54f59614faeb9",
      "1a88c5caace2e4e031aa014ef565f1315871899fd8c70a9e7c8a7bc9e8979dbd"],
    "worker/src/routes/catalogControlScopedOccurrence.test.js": ["d6c3b70dbfa1b8ff6436ecd49c79ce78dfc986d27e45c4f472016f38a4d2f786",
      "d5ee4fbf1994a7fcd06ddd016b9f1512793360bea5355a50a1857cdfda7069ad"],
    "shared/a6AuthorityRevocation.js": ["952eda509e053e0f5eddc3a723ae6cf80310a0579d9b9410fe9bb55d2450e3a4",
      "d2eeea6a9dfa4ac08cb95ae65434bf0ce27bb20040b1723d444afdf6ca33e76f"],
    "shared/c341IsolatedPilotTarget.js": [null,
      "5f518b60ba5cbd4cb4edb6fab7788dc824b4c40f333ff3d4bb7554544b2c50ed"],
    "worker/pilot-migrations/0040_c341_isolated_pilot_identity_and_tick.sql": [null,
      "8c5047e9699ef5642e7a2ac65dcf0481ed02b3c2db4e866811b8f4d705e5f279"],
    "worker/src/c341Pilot.js": [null,
      "b9e443f0742c50c77b25556801ce6ba495caed25dbfa767586d55b7e151b6d2d"],
    "worker/src/c341PilotInert.js": [null,
      "2fa3c0c4b9d68af00a39609b532bfaa897ec151e7fa036bcb12d078ee2aa3ebd"],
    "worker/src/routes/catalogControlA6AuthorityWitness.js": ["6b162b1fa9c8a48f295562a261655f290287933239d0f522340065b48cd51f18",
      "6797cad8081462f0374dc624ac8a11306ec63fcbd03ca3fe259894d1f5905742"],
    "worker/src/routes/catalogControlA6AuthorityWitnessSchema.js": ["1452bedc364a29abc5fbaa4b9b89953d3367965220058d36d320dae461b882d2",
      "892d25b494ecdc33c59a98ddd8ff088293ba7a542bfdf43c905097da47c89a18"],
    "worker/src/routes/catalogControlC341PilotContext.js": [null,
      "523483698a86eee1b4d1eacf6ddd5aaf3548c64486d720fbd44e514967eef008"],
    "worker/src/routes/catalogControlC341PilotMonitor.js": [null,
      "85b354e03dd2d7bac3a612559bc94149c5866fd55bc2761176cdb9d221413c89"],
    "shared/a6BoundedPilotAuthority.js": ["9d2b389e2cf7b156c5b70429956a493d3f303603a2ef6c56a400d4c90e75552d",
      "b70cffbc0d515c0451519a6cae11425eabdcba1a67286e4742156ca118b64c6c"],
    "worker/src/routes/catalogControlC341PilotMonitor.test.js": [null,
      "2f2771e173b17ce125e553fcbc723f7088ab16bca625030ff1d3b1fe36bc7815"],
  };
  const pilot = Object.hasOwn(implementation, "worker/src/routes/catalogControlK1PilotPurpose.js");
  if (builder === CURRENT341_C341_ADMISSION_BUILDER) {
    if (!pilot) fail("ADMISSION_C341_PRODUCT_REQUIRED");
    for (const [name, pair] of Object.entries(isolatedPairs)) pairs[name] = pair;
  }
  const normalized = { ...implementation };
  for (const [name, [before, after]] of Object.entries(pairs)) {
    if (!(before === null ? app[name] === undefined : same(app[name], { mode: "100644", sha256: before }))
      || !same(implementation[name], { mode: "100644", sha256: after })) fail("ADMISSION_EXACT_PRODUCT_PAIR_CHANGED");
    if (before === null) delete normalized[name];
    else normalized[name] = app[name];
  }
  if (!same(app, normalized)) fail("ADMISSION_OTHER_PRODUCT_BYTES_CHANGED");
  return Object.keys(pairs).length;
}
/** Only an in-process receipt from complete genuine reconstruction permits these exact product pairs. */
export function verifyCurrent341ProductionCompatibility({ receipt, manifest, checkout, implementation }) {
  const bound = productionAdmissionReceipts.get(receipt);
  if (!bound || bound.manifestDigest !== manifest?.manifestDigest || bound.manifestCanonical !== sha256Canonical(manifest)
    || bound.applicationRoot !== checkout
    || implementation !== ROOT || manifest.testDerivation !== undefined) fail("ADMISSION_RECONSTRUCTION_RECEIPT_REQUIRED");
  verifyExactTuple({ tuple: bound.tuple, applicationRoot: checkout, implementationRoot: ROOT, runtimeRoot: bound.runtimeRoot });
  const exactAdmissionPairs = assertAdmissionProductCompatibility(bound.tuple, manifest.preparationQualification.builder);
  return Object.freeze({ productBytesCompatible: true, exactAdmissionPairs, operationalAuthorization: false });
}
function acceptedSourceCloseout(pin) {
  if (typeof pin.sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(pin.sha256)) fail("ADMISSION_SOURCE_CLOSEOUT_HELD");
  const proofBytes = admissionBytes(pin.file), adoptionBytes = admissionBytes(pin.adoptionFile);
  if (sha256Bytes(proofBytes) !== pin.sha256 || sha256Bytes(adoptionBytes) !== pin.adoptionSha256)
    fail("ADMISSION_SOURCE_CLOSEOUT_CHANGED");
  const proof = JSON.parse(proofBytes), adoption = JSON.parse(adoptionBytes);
  // Exact final public-safe root reconciliation shape is fixed at completion, never caller data.
  return { proof, proofBytes, adoptionBytes, records: adoption.records, pin };
}
async function currentSourceAccounting(ledgerPath, recordedBaseline, preparedAt) {
  const closeout = acceptedSourceCloseout(ACCEPTED_C237_SOURCE_CLOSEOUT);
  const ledger = admissionBytes(ledgerPath), journalPath = ledgerPath + ".prospective-integration-attempts.jsonl";
  const journal = admissionBytes(journalPath), rows = ledger.toString("utf8").trimEnd().split("\n").map(JSON.parse);
  const actual = closeout.proof.actualPrefix;
  if (!actual || !Number.isSafeInteger(actual.starts) || actual.starts < 913 || actual.starts > 1139
    || actual.programmeStarts !== 0 || actual.allRequestsSettled !== true
    || ledger.length !== actual.ledgerBytes || sha256Bytes(ledger) !== actual.ledgerSha256
    || journal.length !== actual.journalBytes || sha256Bytes(journal) !== actual.journalSha256
    || ledger.at(-1) !== 10 || rows.length !== actual.starts || rows.some(row => row.type !== "START")
    || (recordedBaseline !== null && recordedBaseline !== actual.starts)
    || typeof closeout.proof.completedAt !== "string" || !Number.isFinite(Date.parse(closeout.proof.completedAt)) || Date.parse(closeout.proof.completedAt) > Date.parse(preparedAt))
    fail("ADMISSION_SOURCE_CLOSEOUT_PREFIX_CHANGED");
  const { inspectSettledCapacitySourceHistory } = await import("./acquisition-prospective-integration.mjs");
  const settled = inspectSettledCapacitySourceHistory(closeout.records, ledger, journalPath);
  if (settled.recordSha256 !== closeout.pin.sourceRecordSha256 || settled.starts !== actual.starts
    || settled.programmeStarts !== 0 || actual.starts + 56 > A6_C237_CAPACITY.operatingCeiling)
    fail("ADMISSION_SOURCE_CLOSEOUT_HISTORY_CHANGED");
  return { closeout, ledger, journal, journalPath, rows, starts: actual.starts, settled };
}
async function currentCompletedSourceAccounting(ledgerPath, recordedBaseline, preparedAt, continuation, isolated) {
  const renewed = Boolean(ACCEPTED_C265_RENEWAL_CLOSEOUT);
  const closeout = acceptedSourceCloseout(ACCEPTED_C265_RENEWAL_CLOSEOUT ?? ACCEPTED_C265_SOURCE_CLOSEOUT);
  const { proof } = closeout, basis = proof.proof?.sourceBasis;
  const { C265_COMPLETION_CAPACITY } = await import("./acquisition-cancellation-completion-policy.mjs");
  const testProgramme = continuation?.testProgramme ?? null;
  const adopted = isolated ? testProgramme ?? readC341AdoptedProgramme() : null;
  if (isolated && (!adopted || !same(closeout.records, adopted.records.slice(0, 19))
    || proof.reconciledAtUTC !== "2026-11-23T02:22:30.609Z")) fail("ADMISSION_C341_ADOPTED_HISTORY_REQUIRED");
  const executionBasis = adopted?.records[19].sourceBasis ?? basis;
  const capacity = adopted ? a6C341FiniteCapacity(executionBasis)
    : renewed ? a6C265RenewedFiniteCapacity(basis) : C265_COMPLETION_CAPACITY;
  const initial = continuation?.windowZero ?? null;
  const subject = continuation?.authority ?? initial?.policy ?? null;
  // TEST records preserve the canonical ledger identity in their signatures.
  // Only this caller-owned copied path participates in TEST filesystem reads.
  const observedLedgerPath = testProgramme ? ledgerPath : subject?.ledgerPath ?? ledgerPath;
  const observedLedger = admissionBytes(observedLedgerPath);
  const journalPath = testProgramme ? path.join(testProgramme.renewalRoot, "TEST-integration-attempts.jsonl")
    : observedLedgerPath + ".prospective-integration-attempts.jsonl";
  const observedJournal = admissionBytes(journalPath);
  const ledger = continuation ? observedLedger.subarray(0, proof.ledgerBytes) : observedLedger;
  const journal = continuation ? observedJournal.subarray(0, proof.journalBytes) : observedJournal;
  if (proof.state !== "STRICT_137_CURRENT_HEALTHY_LEDGER_BOUND_UNION_PASS"
    || proof.oneCommandConsumed !== true || proof.currentAdmissibleStarts !== 0 || proof.programmeUsed !== 0
    || proof.unresolvedClaims !== 0 || proof.sourceGlobalSTOP !== false
    || (renewed && (!same(basis, { ...basis, recordSha256: closeout.pin.sourceRecordSha256,
      ledgerSha256: proof.ledgerSHA256, ledgerBytes: proof.ledgerBytes, journalSha256: proof.journalSHA256,
      journalBytes: proof.journalBytes, starts: proof.ledgerSTARTs, artifactSha256: proof.artifactSHA256 })
      || Date.parse(basis.lastSettledAt) > Date.parse(proof.reconciledAtUTC)))
    || proof.operatingCeiling !== capacity.operatingCeiling || proof.overallCeiling !== capacity.globalCeiling
    || proof.reservation !== capacity.reservationStarts || proof.futurePilotReservation !== 56
    || !isCanonicalIso(proof.reconciledAtUTC) || Date.parse(proof.reconciledAtUTC) > Date.parse(preparedAt)
    || (recordedBaseline !== null && recordedBaseline !== proof.ledgerSTARTs)
    || ledger.length !== proof.ledgerBytes || sha256Bytes(ledger) !== proof.ledgerSHA256
    || journal.length !== proof.journalBytes || sha256Bytes(journal) !== proof.journalSHA256
    || (!continuation?.restoreOnly && fs.lstatSync(observedLedgerPath + ".lock", { throwIfNoEntry: false })))
    fail("ADMISSION_SOURCE_CLOSEOUT_PREFIX_CHANGED");
  const artifact = read("catalog/evidence/cancellation-link-observations.json");
  const { verifySettledCancellationUnion, verifyC265ScopedRenewalUnion } = await import("./prospective-cancellation-refresh.mjs");
  let verified, settledAccounting = null;
  if (continuation) {
    const allocation = subject.allocation;
    validateA6PilotAllocation(allocation, subject.mode === "OFFLINE_QUALIFICATION"
      ? { ...subject, ledgerPath: allocation.ledgerPath } : subject);
    const windows = [...closeout.records, ...a6FinitePilotProgrammeWindows(allocation.acquisitionWindow)];
    const { assertC265FiniteAllocationPrefix, inspectC265FinitePilotAccounting } = await import("./acquisition-prospective-integration.mjs");
    const binding = { windows, window: initial ? allocation.acquisitionWindow : windows.at(-1) };
    const accounting = inspectC265FinitePilotAccounting(windows, observedLedger, journalPath);
    settledAccounting = accounting;
    assertC265FiniteAllocationPrefix(allocation, binding, observedLedger);
    if (allocation.acquisitionWindow.schemaVersion !== 15
      || (renewed ? !same(allocation.acquisitionWindow.sourceBasis, executionBasis) : allocation.acquisitionWindow.sourceBasis !== undefined)
      || Date.parse(accounting.lastEventAt) > (testProgramme?.testInstant ?? Date.now())
      || (!continuation.restoreOnly && (accounting.pending || accounting.stopped || accounting.unsettledClaims)))
      fail("ADMISSION_FINITE_ACCOUNTING_REQUIRES_RECONCILIATION");
    if (initial && (observedLedgerPath !== ledgerPath || accounting.ledgerSha256 !== initial.ledgerSha256
      || accounting.journalSha256 !== initial.journalSha256 || accounting.scopedStarts !== 0
      || allocation.acquisitionWindow.windowIndex !== 0))
      fail("ADMISSION_WINDOW_ZERO_ACCOUNTING_CHANGED");
    if (adopted) {
      if (!same(windows, adopted.records)) fail("ADMISSION_RECORDED_PROGRAMME_REQUIRED");
    } else if (initial || subject.mode === "SUPERVISED") {
      const { RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS } = await import("./acquisition-prospective-window.mjs");
      if (!same(windows, RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS)) fail("ADMISSION_RECORDED_PROGRAMME_REQUIRED");
    }
    // The accepted source receipt and both immutable prefixes prove the historical
    // source union. Its freshness was checked at preparation and initial cutover.
    // The independently signed allocation governs subsequent pilot accounting.
    verified = proof.proof;
  } else {
    const inputs = { records: closeout.records, ledgerBytes: ledger, journalPath,
      catalogBytes: read("public/data/catalog.json"), contractBytes: read("catalog/surface-contract.json") };
    verified = renewed ? verifyC265ScopedRenewalUnion({ ...inputs, replacementBytes: artifact,
      previousArtifactBytes: admissionBytes(closeout.pin.priorPublicObservationFile),
      ...(adopted ? { observedNow: Date.parse(proof.reconciledAtUTC) } : {}) })
      : verifySettledCancellationUnion({ ...inputs, artifactBytes: artifact });
  }
  if (!same(verified, proof.proof) || verified.recordSha256 !== closeout.pin.sourceRecordSha256
    || verified.artifactSha256 !== proof.artifactSHA256 || verified.baselineStarts !== proof.ledgerSTARTs
    || verified.targetCount !== 137 || verified.executionAuthority !== false
    || verified.baselineStarts + 56 > capacity.operatingCeiling
    || verified.baselineStarts + 36 > capacity.globalCeiling - capacity.reservationStarts)
    fail("ADMISSION_SOURCE_CLOSEOUT_HISTORY_CHANGED");
  return { closeout, ledger, journal, journalPath, observedLedgerPath, observedLedger, observedJournal, starts: verified.baselineStarts, capacity,
    settled: { recordSha256: verified.recordSha256, closure: adopted ? C341_HISTORY : proof.state,
      sourceStarts: verified.sourceStarts, settledTargets: verified.targetCount },
    adopted, settledAccounting,
    renewed, observationBinding: { file: path.join(ROOT, "catalog/evidence/cancellation-link-observations.json"), sha256: verified.artifactSha256 } };
}

async function rebuildCurrent341Admission({ basisManifestFile, applicationRoot, runtimeRoot, preparedAt },
  recordedBaseline = null, builder = CURRENT341_ADMISSION_PREPARATION_BUILDER, continuation = null) {
  if (!isCanonicalIso(preparedAt) || Date.parse(preparedAt) > Date.now()) fail("ADMISSION_TIME_REFUSED");
  const retainedBytes = admissionBytes(basisManifestFile, 256 * 1024), retained = JSON.parse(retainedBytes);
  if (sha256Bytes(retainedBytes) !== ACCEPTED_CURRENT341_BASIS.manifestSha256
    || retained.manifestDigest !== ACCEPTED_CURRENT341_BASIS.manifestDigest
    || retained.preparationQualification?.builder !== CURRENT341_OPERATIONAL_BASIS_BUILDER
    || retained.deliveryTarget !== "OFFLINE_QUALIFICATION_ONLY"
    || retained.authorityStatus !== "INACTIVE_NO_EXECUTION_AUTHORITY" || retained.operationallyReady !== false
    || retained.accounting?.grantedStarts !== 0 || Date.parse(preparedAt) < Date.parse(retained.preparedAt))
    fail("ADMISSION_ACCEPTED_BASIS_REQUIRED");
  const tuple = JSON.parse(admissionBytes(path.join(runtimeRoot, "lib/local-maintenance-inputs.json")));
  verifyExactTuple({ tuple, applicationRoot, implementationRoot: ROOT, runtimeRoot });
  if (tuple.application.commit !== ACCEPTED_CURRENT341_BASIS.commit
    || tuple.application.tree !== retained.applicationSnapshot.sourceTree
    || tuple.application.digest !== retained.applicationSnapshot.sourceDigest) fail("ADMISSION_APPLICATION_CHANGED");
  assertAdmissionProductCompatibility(tuple, builder);
  const { readK1ProductionFullPackage } = await import("./freshness-k1-production-full-package.mjs");
  const packaged = await readK1ProductionFullPackage(runtimeRoot, { exactTuple: tuple, applicationRoot });
  const { APPROVED_ACQUISITION_LEDGER } = await import("./acquisition-approved-extension.mjs");
  if (retained.accounting.ledgerPath !== APPROVED_ACQUISITION_LEDGER) fail("ADMISSION_LEDGER_SUBSTITUTED");
  const source = isCurrent341FiniteAdmissionBuilder(builder)
    ? await currentCompletedSourceAccounting(APPROVED_ACQUISITION_LEDGER, recordedBaseline, preparedAt, continuation,
      builder === CURRENT341_C341_ADMISSION_BUILDER)
    : await currentSourceAccounting(APPROVED_ACQUISITION_LEDGER, recordedBaseline, preparedAt);
  const capacity = source.capacity ?? A6_C237_CAPACITY;
  const { ledger, starts } = source;
  const observationBinding = source.observationBinding ?? source.closeout.proof.publicObservation;
  if (!observationBinding || typeof observationBinding.sha256 !== "string"
    || !/^[a-f0-9]{64}$/u.test(observationBinding.sha256)) fail("ADMISSION_SOURCE_OBSERVATION_BINDING_REQUIRED");
  const observationBytes = admissionBytes(observationBinding.file);
  if (sha256Bytes(observationBytes) !== observationBinding.sha256) fail("ADMISSION_SOURCE_OBSERVATION_CHANGED");
  const full884 = admissionPrefix(ledger, 884);
  if (full884.length !== retained.accounting.baselineLedgerBytes
    || sha256Bytes(full884) !== retained.accounting.baselineLedgerHash) fail("ADMISSION_FULL884_PREFIX_CHANGED");
  const prefix = admissionPrefix(ledger, starts);
  if (retained.accounting.maximumPilotStarts !== 10 || starts + retained.accounting.maximumPilotStarts > capacity.operatingCeiling)
    fail("ADMISSION_LEDGER_ENVELOPE_REFUSED");
  const catalogBytes = read("public/data/catalog.json"), plan = await buildCatalogRecordWatchPlan({ root: ROOT, generatedAt: preparedAt });
  if (sha256Bytes(catalogBytes) !== retained.inputs.catalogSha256) fail("ADMISSION_CATALOG_CHANGED");
  const catalog = JSON.parse(catalogBytes);
  const { validateObservationArtifact, groupCancellationLinks } = await import("./catalog-cancellation-link-audit.mjs");
  const observations = JSON.parse(observationBytes);
  const sourceOptions = { requireComplete: true };
  if (continuation?.windowZero && !source.adopted) {
    const contract = JSON.parse(read("catalog/surface-contract.json"));
    const freshnessSlaDays = contract.surfaces?.find(surface => surface.id === "CANCELLATION_LINKS")?.freshness?.tightDays;
    if (!Number.isFinite(freshnessSlaDays) || freshnessSlaDays <= 0) fail("ADMISSION_WINDOW_ZERO_CURRENTNESS_POLICY_MISSING");
    Object.assign(sourceOptions, { enforceFreshness: true, enforceHealth: true, freshnessSlaDays });
  }
  const sourceObservationShape = validateObservationArtifact(observations, catalog.CANCELLATION_LINKS,
    groupCancellationLinks(catalog.CANCELLATION_LINKS), sourceOptions);
  if (sourceObservationShape.errors.length) fail("ADMISSION_SOURCE_OBSERVATION_SHAPE_CHANGED");
  if (source.adopted && (sourceObservationShape.uniqueUrlCount !== 137 || sourceObservationShape.aliasCount !== 202
    || observations.observations.some(row => Date.parse(row.observedAt) + 7 * 86_400_000 >= Date.now()))) {
    fail("ADMISSION_C341_CANCELLATION_HISTORY_NOT_WITHHELD");
  }
  const reconciled = reconcileCurrent341Records({ catalog, plan, foundation: retained });
  const runtimeInputs = Object.fromEntries(Object.entries(EXECUTABLE_INPUTS).map(([runtimeFile, sourceFile]) => {
    const isolated = c341IsolatedRuntimeTrust(read(C341_ISOLATED_RUNTIME_SOURCE), read(EXECUTABLE_INPUTS["lib/catalog-signing-keys.mjs"]));
    const expected = sha256Bytes(productionExecutableInputSourceBytes(runtimeFile, read(sourceFile), isolated));
    if (sha256Bytes(admissionBytes(path.join(runtimeRoot, runtimeFile))) !== expected) fail("ADMISSION_RUNTIME_INPUT_CHANGED");
    return [sourceFile, expected];
  }));
  const { manifestDigest: _retainedDigest, ...body } = structuredClone(retained);
  Object.assign(body, {
    preparedAt, deliveryTarget: "LOCAL_SUPERVISED_PILOT_ADMISSION",
    selectedRecords: reconciled.selectedRecords, sourceGroups: reconciled.sourceGroups,
    sourceCloseout: { proofFile: source.closeout.pin.file, proofSha256: source.closeout.pin.sha256,
      adoptionFileSha256: source.closeout.pin.adoptionSha256, sourceRecordSha256: source.settled.recordSha256,
      ledgerSha256: sha256Bytes(ledger), ledgerBytes: ledger.length, journalSha256: sha256Bytes(source.journal),
      journalBytes: source.journal.length, closure: source.settled.closure,
      sourceStarts: source.settled.sourceStarts, settledTargets: source.settled.settledTargets,
      publicObservationFile: observationBinding.file, publicObservationSha256: observationBinding.sha256,
      ...(source.adopted ? { purposeCoreId: source.adopted.descriptor.purposeCoreId,
        purposeDescriptorSha256: source.adopted.descriptorSha256, cancellationStatus: C341_STATUS } : {}),
      sourceHttpHealthIsPilotPublicationProof: false },
    admissionBasis: { manifestFile: basisManifestFile, manifestSha256: ACCEPTED_CURRENT341_BASIS.manifestSha256,
      manifestDigest: ACCEPTED_CURRENT341_BASIS.manifestDigest, domain: "RETAINED_INACTIVE_RECONCILIATION_NOT_CURRENT_SOURCE_PROOF" },
    executionPreparation: { runtimeRootHash: packaged.runtimeRootHash, observationProtocolHash: packaged.observationProtocolHash,
      sourceRootHash: packaged.sourceRootHash, executionAuthority: false },
    preparationQualification: { ...body.preparationQualification, builder,
      currentSelectedRecordsHash: sha256Canonical(reconciled.selectedRecords), sourceGroupsHash: sha256Canonical(reconciled.sourceGroups) },
    accounting: { ...body.accounting, baselineStarts: starts, baselineLedgerHash: sha256Bytes(prefix), baselineLedgerBytes: prefix.length,
      fullCurrentUsage: { ...body.accounting.fullCurrentUsage, domain: "ACTUAL_LEDGER_PREFIX_AT_PREPARATION_NO_GRANT_RESOLUTION",
        starts, bytes: prefix.length, sha256: sha256Bytes(prefix) }, operatingCeiling: capacity.operatingCeiling,
      operatingCeilingStatus: source.renewed ? "INACTIVE_RENEWED_SOURCE_POLICY_NOT_ACTIVE_PILOT_PERMISSION"
        : source.capacity ? "INACTIVE_1514_POLICY_NOT_ACTIVE_PILOT_PERMISSION"
        : "INACTIVE_1278_POLICY_NOT_ACTIVE_PILOT_PERMISSION",
      inactiveFiniteProgrammeEnvelope: { schemaVersion: 1, state: "INACTIVE_NO_APPROVAL_OR_WINDOW_DATES",
        windows: 8, maximumStarts: 56, maximumGeneralStarts: 36, maximumScopedStarts: 20,
        maximumScopedGroupStarts: [10, 10], maximumPostProgrammeStarts: starts + 56,
        globalCeiling: capacity.globalCeiling, generalCeiling: capacity.globalCeiling - capacity.reservationStarts,
        reservationStarts: capacity.reservationStarts,
        programmeReservation: 72, safetyReservation: 31, authorizedStarts: 0 } },
    localMaintenanceTuple: exactTupleReference(tuple),
    inputs: { ...body.inputs, executableWatcherInputs: runtimeInputs,
      executableWatcherPatchSha256: sha256Bytes(read("scripts/runtime-patches/bounded-executable.patch")),
      builderSha256: sha256Bytes(read("scripts/option-b-current-inventory-operational.mjs")) },
  });
  verifyExactTuple({ tuple, applicationRoot, implementationRoot: ROOT, runtimeRoot });
  if (!admissionBytes(source.observedLedgerPath ?? APPROVED_ACQUISITION_LEDGER).equals(source.observedLedger ?? ledger)
    || !admissionBytes(source.journalPath).equals(source.observedJournal ?? source.journal)
    || !admissionBytes(source.closeout.pin.file).equals(source.closeout.proofBytes)
    || !admissionBytes(source.closeout.pin.adoptionFile).equals(source.closeout.adoptionBytes)
    || !admissionBytes(observationBinding.file).equals(observationBytes)
    || !admissionBytes(basisManifestFile).equals(retainedBytes) || !read("public/data/catalog.json").equals(catalogBytes))
    fail("ADMISSION_INPUT_CHANGED_DURING_BUILD");
  return serialize(body);
}
/** Inactive preparation only. The original independent A6/floor/source/signing gates remain required. */
export async function buildCurrent341AdmissionPreparation(input) {
  if (arguments.length !== 1) fail("ADMISSION_OWN_DATA_REQUIRED");
  const data = admissionParameters(input, ["basisManifestFile", "applicationRoot", "runtimeRoot", "preparedAt"]);
  const builder = readC341AdoptedProgramme() ? CURRENT341_C341_ADMISSION_BUILDER : CURRENT341_C265_ADMISSION_BUILDER;
  return rebuildCurrent341Admission(data, null, builder);
}
/** Exact reconstruction, including actual cumulative usage; never accepts a TEST derivative or a self-selected digest. */
export async function validateCurrent341AdmissionPreparation(input) {
  if (arguments.length !== 1) fail("ADMISSION_OWN_DATA_REQUIRED");
  const data = admissionParameters(input, ["bytes", "applicationRoot", "runtimeRoot"]);
  return validateAdmission(data, null);
}

/** Initial stage readback after registration. Accept only the fixed collector's one-use basis. */
export async function validateCurrent341WindowZeroAdmission(input) {
  if (arguments.length !== 1) fail("ADMISSION_OWN_DATA_REQUIRED");
  const data = admissionParameters(input, ["bytes", "applicationRoot", "runtimeRoot", "basis"]);
  if (!Buffer.isBuffer(data.bytes) || data.bytes.length > 256 * 1024) fail("ADMISSION_BYTES_REQUIRED");
  const { consumeWindowZeroStageBasis } = await import("./freshness-pilot-protected-context.mjs");
  const windowZero = consumeWindowZeroStageBasis(data.basis, data);
  if (!isCurrent341FiniteAdmissionBuilder(JSON.parse(data.bytes).preparationQualification?.builder))
    fail("ADMISSION_WINDOW_ZERO_STAGE_REQUIRED");
  return validateAdmission(data, { windowZero, restoreOnly: false });
}

/** Signed selected-state readback only. Initial preparation and cutover keep the fresh-source check. */
export async function validateCurrent341AdmissionContinuation(input) {
  if (arguments.length !== 1) fail("ADMISSION_OWN_DATA_REQUIRED");
  const data = admissionParameters(input, ["bytes", "applicationRoot", "runtimeRoot", "authorityFile", "restoreOnly"]);
  if (typeof data.restoreOnly !== "boolean" || !Buffer.isBuffer(data.bytes) || data.bytes.length > 256 * 1024)
    fail("ADMISSION_OWN_DATA_REQUIRED");
  const { readK1ProductionFullPackage } = await import("./freshness-k1-production-full-package.mjs");
  const tuple = JSON.parse(admissionBytes(path.join(data.runtimeRoot, "lib/local-maintenance-inputs.json")));
  await readK1ProductionFullPackage(data.runtimeRoot, { exactTuple: tuple, applicationRoot: data.applicationRoot });
  const authorityBytes = admissionBytes(data.authorityFile), authority = JSON.parse(authorityBytes);
  const offline = authority.mode === "OFFLINE_QUALIFICATION";
  const fixedAuthorityFile = path.join(os.homedir(), ".config/catalystcash/catalog-control-v19-identities/bounded-pilot-authorization.json");
  if (offline ? !data.authorityFile.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
      || !data.authorityFile.split(path.sep).some(part => part.startsWith("bounded-offline-"))
      || !authority.ledgerPath.startsWith(path.dirname(data.authorityFile) + path.sep)
    : authority.mode !== "SUPERVISED" || data.authorityFile !== fixedAuthorityFile)
    fail("ADMISSION_SIGNED_CONTINUATION_SCOPE_REQUIRED");
  // The verifier is loaded only from the canonical package just checked above.
  const verifier = await import(pathToFileURL(path.join(data.runtimeRoot, "lib/bounded-pilot-authorization.mjs")).href);
  await verifier.verifyBoundedPilotAuthorization(authority, { offline, restoreOnly: data.restoreOnly });
  const manifest = JSON.parse(data.bytes);
  if (!isCurrent341FiniteAdmissionBuilder(manifest.preparationQualification?.builder)
    || authority.manifestDigest !== manifest.manifestDigest || authority.runtimeRootHash !== manifest.executionPreparation.runtimeRootHash
    || authority.appSnapshotCommit !== manifest.applicationSnapshotCommit || authority.scope !== SCOPE
    || Date.parse(authority.validFrom) < Date.parse(manifest.preparedAt)
    || (offline ? authority.ledgerPath === manifest.accounting.ledgerPath : authority.ledgerPath !== manifest.accounting.ledgerPath)
    || !admissionBytes(data.authorityFile).equals(authorityBytes)) fail("ADMISSION_SIGNED_CONTINUATION_BINDING_CHANGED");
  const receipt = await validateAdmission(data, { authority, restoreOnly: data.restoreOnly });
  if (!admissionBytes(data.authorityFile).equals(authorityBytes)) fail("ADMISSION_SIGNED_CONTINUATION_BINDING_CHANGED");
  return receipt;
}

/** Exercise the real retained accounting validator with one signed disposable authority and fixed copied inputs. */
export async function inspectC341RetainedAccountingForTest(input) {
  if (!process.env.NODE_TEST_CONTEXT || arguments.length !== 1) fail("ADMISSION_C341_TEST_CONTEXT_REQUIRED");
  const { programme, root, pinnedKeys } = admissionParameters(input, ["programme", "root", "pinnedKeys"]);
  const testProgramme = inspectC341TestProgrammeOrigin(programme, root);
  const readFixed = name => admissionBytes(path.join(root, name));
  const authorityBytes = readFixed("scoped-admission.json"), policyBytes = readFixed("scoped-policy.json");
  const authority = JSON.parse(authorityBytes), policy = JSON.parse(policyBytes);
  const ledgerPath = path.join(root, "TEST-acquisition-ledger.jsonl");
  const signedWindow = testProgramme.records[19];
  if (!exactKeys(pinnedKeys, [ACTIVE_CATALOG_SIGNING_KEY_ID])
    || typeof pinnedKeys[ACTIVE_CATALOG_SIGNING_KEY_ID] !== "string"
    || pinnedKeys[ACTIVE_CATALOG_SIGNING_KEY_ID] === PINNED_CATALOG_PUBLIC_KEYS[ACTIVE_CATALOG_SIGNING_KEY_ID]
    || authority.ledgerPath !== signedWindow.ledgerPath || policy.ledgerPath !== signedWindow.ledgerPath
    || authority.stateRoot !== path.join(root, "scoped-admission-state") || authority.mode !== "SUPERVISED"
    || !same(authority.allocation?.acquisitionWindow ?? null, signedWindow)) {
    fail("ADMISSION_C341_TEST_BINDING_REQUIRED");
  }
  const now = new Date(testProgramme.testInstant);
  const { assertA6AuthorityNotRevoked } = await import("./a6-authority-revocation-floor.mjs");
  await assertA6AuthorityNotRevoked({ root: path.join(authority.stateRoot, "a6-authority-revocations"),
    authority, policy, now, pinnedKeys });
  const source = await currentCompletedSourceAccounting(ledgerPath, testProgramme.records[19].baselineStarts,
    now.toISOString(), { authority, restoreOnly: false, testProgramme }, true);
  inspectC341TestProgrammeOrigin(programme, root);
  if (!readFixed("scoped-admission.json").equals(authorityBytes) || !readFixed("scoped-policy.json").equals(policyBytes)
    || !admissionBytes(ledgerPath).equals(source.observedLedger) || !admissionBytes(source.journalPath).equals(source.observedJournal)
    || fs.lstatSync(ledgerPath + ".lock", { throwIfNoEntry: false })) fail("ADMISSION_C341_TEST_BINDING_CHANGED");
  return Object.freeze({ ...source.settledAccounting, prefixStarts: source.starts, executionAuthority: false, counted: false });
}

async function validateAdmission(data, continuation) {
  if (!Buffer.isBuffer(data.bytes) || data.bytes.length > 256 * 1024) fail("ADMISSION_BYTES_REQUIRED");
  const bytes = Buffer.from(data.bytes), manifest = JSON.parse(bytes);
  const builder = manifest.preparationQualification?.builder;
  if (!isCurrent341AdmissionBuilder(builder)
    || manifest.authorityStatus !== "INACTIVE_NO_EXECUTION_AUTHORITY" || manifest.operationallyReady !== false
    || manifest.accounting?.grantedStarts !== 0 || manifest.accounting.capacityStatus !== "EXPIRED"
    || manifest.admissionBasis?.manifestSha256 !== ACCEPTED_CURRENT341_BASIS.manifestSha256
    || manifest.testDerivation !== undefined) fail("ADMISSION_INACTIVE_NONTEST_REQUIRED");
  const rebuilt = await rebuildCurrent341Admission({ basisManifestFile: manifest.admissionBasis.manifestFile,
    applicationRoot: data.applicationRoot, runtimeRoot: data.runtimeRoot, preparedAt: manifest.preparedAt }, manifest.accounting.baselineStarts, builder, continuation);
  if (!rebuilt.equals(bytes)) fail("ADMISSION_RECONSTRUCTION_MISMATCH");
  const receipt = Object.freeze({ type: "verified-current341-inactive-admission-preparation", manifestDigest: manifest.manifestDigest,
    recordDenominator: 341, authorizedStarts: 0, operationalAuthorization: false, executionAuthority: false });
  const tuple = JSON.parse(admissionBytes(path.join(data.runtimeRoot, "lib/local-maintenance-inputs.json")));
  productionAdmissionReceipts.set(receipt, { manifestDigest: manifest.manifestDigest, manifestCanonical: sha256Canonical(manifest), applicationRoot: data.applicationRoot,
    runtimeRoot: data.runtimeRoot, tuple });
  return receipt;
}
