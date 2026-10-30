// Reconstruct an inactive TEST derivative from the independently accepted 8dfe771b basis; no execution authority.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sha256Bytes, sha256Canonical } from "../catalog-maintenance-adapter-contracts.mjs";
import { captureExactInputs, verifyExactTuple, exactTupleReference, resolveExactTuple } from "../freshness-exact-tuple.mjs";
import { verifyReviewedCandidate } from "../disposable-governed-tuple.mjs";
import { buildCatalogRecordWatchPlan } from "../catalog-record-watch-plan.mjs";
import { reconcileCurrent341Records } from "../option-b-current-inventory-operational.mjs";
import { reconstructCurrent884TestDataAfterStarts, CURRENT884_TEST_DATA_PINS } from "./current884-test-data.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const CURRENT341_TEST_BASIS = Object.freeze({
  commit: "8dfe771bcfe8b668d4d7711d643a47dc6bd56a1c",
  manifestSha256: "451cfe0ba89d30194938511f979769525f2e36691a52dfbf3c3e0be350d9271d",
  manifestDigest: "ffad65af95b8637121d266ae03588ece044260f7899e216e957eaf336f36a10d",
  tupleSha256: "c982f150b5a5415886285b61f791d541bb24e800efc9b6ef08fc4d235ce23201",
  tupleDigest: "3eab693eecb8bbd96c532442e17c5e6f6a9555fc3f0f9a7f5bcae3ed830bae09",
  builder: "option-b-current-inventory-operational-basis/v2",
});
const fail = code => { throw new TypeError("current341 TEST derivative: " + code); };
const exact = (value, keys) => value && Object.getPrototypeOf(value) === Object.prototype
  && Object.keys(value).sort().join("\n") === [...keys].sort().join("\n");
const same = (a, b) => sha256Canonical(a) === sha256Canonical(b);
const capabilities = new WeakMap();
const REQUIRED = ["scripts/test-helpers/current341-test-derivative.mjs", "scripts/test-helpers/current884-test-data.mjs",
  "scripts/current341-test-derivative.test.mjs", "scripts/disposable-governed-tuple.mjs",
  "scripts/test-helpers/scoped-qualification-bootstrap.mjs", "scripts/option-b-current-inventory-operational.mjs",
  "scripts/test-helpers/current884-test-ledger-continuity.mjs"];
function privateBytes(file, expectedHash) {
  if (typeof file !== "string" || !path.isAbsolute(file) || path.resolve(file) !== file
    || fs.realpathSync(file) !== file) fail("BASIS_PATH_REFUSED");
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid()
    || (stat.mode & 0o077)) fail("BASIS_FILE_REFUSED");
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  let bytes;
  try {
    const opened = fs.fstatSync(fd);
    if (opened.dev !== stat.dev || opened.ino !== stat.ino) fail("BASIS_FILE_CHANGED");
    bytes = fs.readFileSync(fd);
    const after = fs.fstatSync(fd);
    if (after.size !== stat.size || after.nlink !== 1 || after.uid !== stat.uid || (after.mode & 0o077)) fail("BASIS_FILE_CHANGED");
  } finally { fs.closeSync(fd); }
  if (sha256Bytes(bytes) !== expectedHash) fail("ACCEPTED_BASIS_BYTES_REQUIRED");
  return bytes;
}
function acceptedBasis(options) {
  const pin = CURRENT341_TEST_BASIS;
  const bytes = privateBytes(options.basisManifestFile, pin.manifestSha256);
  const tupleBytes = privateBytes(options.basisTupleFile, pin.tupleSha256);
  const manifest = JSON.parse(bytes), tuple = JSON.parse(tupleBytes);
  const { manifestDigest, ...body } = manifest;
  if (manifestDigest !== pin.manifestDigest || sha256Canonical(body) !== manifestDigest
    || tuple.digest !== pin.tupleDigest || body.applicationSnapshotCommit !== pin.commit
    || body.preparationQualification.builder !== pin.builder || body.operationallyReady !== false
    || body.accounting.grantedStarts !== 0 || !same(body.localMaintenanceTuple, exactTupleReference(tuple))
    || !same(captureExactInputs(options.applicationRoot, pin.commit), tuple.application)) fail("ACCEPTED_BASIS_SOURCE_REQUIRED");
  return { bytes, tupleBytes, manifest, tuple };
}
function assertProductCompatibility(tuple) {
  const isProduct = name => /^(src|shared|worker)\//.test(name)
    || ["public/data/catalog.json", "catalog/maintenance-surface-registry.json",
      "catalog/surface-contract.json", "catalog/typed-record-adapter-pins.json"].includes(name);
  const app = Object.fromEntries(Object.entries(tuple.application.files).filter(([name]) => isProduct(name)));
  const implementation = Object.fromEntries(Object.entries(tuple.implementation.files).filter(([name]) => isProduct(name)));
  if (!same(app, implementation)) fail("IMPLEMENTATION_PRODUCT_BYTES_CHANGED");
}
function normalizedOptions(options) {
  if (!exact(options, ["applicationRoot", "implementationRoot", "candidateRoot", "basisManifestFile",
    "basisTupleFile", "root", "at", "exactTuple"]) || options.implementationRoot !== ROOT) fail("EXACT_OPTIONS_REQUIRED");
  return structuredClone(options);
}

/** Construct only; all writes/staging/authority must be handled by separately authenticated owners. */
export async function buildCurrent341TestDerivative(options, originalFullContext = null) {
  const pinned = normalizedOptions(options), basis = acceptedBasis(pinned), tuple = pinned.exactTuple;
  verifyExactTuple({ tuple, applicationRoot: pinned.applicationRoot, implementationRoot: ROOT, runtimeRoot: pinned.candidateRoot });
  for (const name of REQUIRED) if (!tuple.implementation.files[name]) fail("REQUIRED_TEST_INPUT_OMITTED");
  if (!same(tuple.application, basis.tuple.application)) fail("APPLICATION_BASIS_CHANGED");
  assertProductCompatibility(tuple);
  const catalogBytes = fs.readFileSync(path.join(pinned.applicationRoot, "public/data/catalog.json"));
  if (sha256Bytes(catalogBytes) !== basis.manifest.inputs.catalogSha256) fail("CATALOG_BASIS_CHANGED");
  const plan = await buildCatalogRecordWatchPlan({ root: pinned.applicationRoot, generatedAt: basis.manifest.preparedAt });
  const reconciled = reconcileCurrent341Records({ catalog: JSON.parse(catalogBytes), plan, foundation: basis.manifest });
  if (plan.planCanonicalHash !== basis.manifest.inputs.watchPlanCanonicalHash) fail("PLAN_BASIS_CHANGED");
  const reviewed = await verifyReviewedCandidate({ candidateRoot: pinned.candidateRoot, implementationRoot: ROOT,
    applicationRoot: pinned.applicationRoot, exactTuple: tuple });
  const sources = Object.fromEntries(Object.keys(CURRENT884_TEST_DATA_PINS).map(name => [name, fs.readFileSync(path.join(ROOT, name))]));
  const ledgerBytes = fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-884.jsonl"));
  // Revalidate the sealed full884 seed and every append without rebasing manifest identity or usage.
  const data = reconstructCurrent884TestDataAfterStarts({ sources, ledgerBytes, root: pinned.root, at: pinned.at }, originalFullContext);
  if (Date.now() >= Date.parse(data.descriptor.fixtureExpiresAt)) fail("TEST_WINDOW_EXPIRED");
  const { manifestDigest: _basisDigest, ...body } = structuredClone(basis.manifest);
  const originalAccounting = structuredClone(body.accounting), originalInputs = structuredClone(body.inputs);
  body.applicationSnapshot = { ...body.applicationSnapshot, overlayFiles: {},
    overlayDigest: sha256Canonical({ baseCommit: body.applicationSnapshotCommit, overlayFiles: {} }) };
  body.localMaintenanceTuple = exactTupleReference(tuple);
  body.selectedRecords = reconciled.selectedRecords; body.sourceGroups = reconciled.sourceGroups;
  body.accounting = { ...body.accounting, ledgerPath: data.descriptor.ledgerPath,
    fullCurrentUsage: { ...body.accounting.fullCurrentUsage, ledgerPath: data.descriptor.ledgerPath,
      domain: "TEST_LEDGER_WITH_SEALED_FULL884_HISTORY" },
    capacity: data.descriptor.testCapacity, testCapacityStatus: "TEST_ONLY",
    reservationStatus: "TEST_ONLY_NO_ACTIVE_PRODUCTION_PERMISSION" };
  body.inputs = { ...body.inputs, executableWatcherInputs: reviewed.executableWatcherInputs,
    executableWatcherPatchSha256: reviewed.executablePatchHash,
    boundedWatcherPatchSha256: sha256Bytes(fs.readFileSync(path.join(ROOT, "scripts/runtime-patches/bounded-pilot.patch"))) };
  body.testDerivation = { schemaVersion: 1, type: "current341-inactive-test-derivative",
    domain: "OFFLINE_QUALIFICATION_ONLY", operationalAuthorization: false, authorizedStarts: 0, counted: false,
    executionAdmission: "NOT_QUALIFIED", basis: { ...CURRENT341_TEST_BASIS, preparedAt: basis.manifest.preparedAt,
      originalAccounting, originalInputs }, context: data.descriptor,
    runtimeRootHash: reviewed.rootHash, tupleDigest: tuple.digest,
    helperSha256: sha256Bytes(fs.readFileSync(path.join(ROOT, REQUIRED[0]))) };
  const derivative = { ...body, manifestDigest: sha256Canonical(body) };
  const bytes = Buffer.from(JSON.stringify(derivative, null, 2) + "\n");
  verifyExactTuple({ tuple, applicationRoot: pinned.applicationRoot, implementationRoot: ROOT, runtimeRoot: pinned.candidateRoot });
  if (!privateBytes(pinned.basisManifestFile, CURRENT341_TEST_BASIS.manifestSha256).equals(basis.bytes)
    || !privateBytes(pinned.basisTupleFile, CURRENT341_TEST_BASIS.tupleSha256).equals(basis.tupleBytes)) fail("BASIS_CHANGED");
  return { manifest: derivative, bytes, data };
}
export async function authenticateCurrent341TestDerivative(bytes, options, originalFullContext = null) {
  if (!Buffer.isBuffer(bytes)) fail("DERIVATIVE_BYTES_REQUIRED");
  const pinned = normalizedOptions(options), rebuilt = await buildCurrent341TestDerivative(pinned, originalFullContext);
  if (!rebuilt.bytes.equals(bytes)) fail("COMPLETE_RECONSTRUCTION_REQUIRED");
  const capability = Object.freeze({ type: "current341-inactive-test-capability", operationalAuthorization: false,
    authorizedStarts: 0, counted: false, executionAdmission: "NOT_QUALIFIED" });
  capabilities.set(capability, { options: pinned, manifestDigest: rebuilt.manifest.manifestDigest,
    runtimeRootHash: rebuilt.manifest.testDerivation.runtimeRootHash, tupleDigest: pinned.exactTuple.digest });
  return capability;
}
export function current341TestDerivativeBinding(capability) {
  const binding = capabilities.get(capability);
  if (!binding) fail("AUTHENTICATED_TEST_CAPABILITY_REQUIRED");
  return structuredClone(binding);
}
/** Generated validator uses fixed emitted context; input fields never supply artifact locations or source pins. */
export async function validateGeneratedCurrent341TestDerivative(manifest, context) {
  const tuple = resolveExactTuple(manifest.localMaintenanceTuple, context.candidateRoot);
  const runtime = globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];
  const {readCurrent341ScopedChildReconstructionContext}=await import("./scoped-qualification-bootstrap.mjs");
  const originalFullContext = runtime?.anchor?.originalFullRegistrationTest === true
    && runtime.root === context.root && runtime.candidateRoot === context.candidateRoot
    && runtime.tuple?.digest === tuple.digest ? runtime : readCurrent341ScopedChildReconstructionContext({
      root:context.root,candidateRoot:context.candidateRoot,tupleDigest:tuple.digest});
  const result = await buildCurrent341TestDerivative({ ...context, exactTuple: tuple }, originalFullContext);
  if (!same(result.manifest, manifest)) fail("COMPLETE_RECONSTRUCTION_REQUIRED");
  return { operationalAuthorization: false, authorizedStarts: 0, counted: false, executionAdmission: "NOT_QUALIFIED" };
}
export function verifyCurrent341TestApplication({ checkout, manifest, implementation }) {
  if (implementation !== ROOT || manifest.testDerivation?.type !== "current341-inactive-test-derivative"
    || manifest.testDerivation.operationalAuthorization !== false || manifest.applicationSnapshotCommit !== CURRENT341_TEST_BASIS.commit) {
    fail("TEST_APPLICATION_REQUIRED");
  }
  const binding = captureExactInputs(checkout, CURRENT341_TEST_BASIS.commit);
  if (binding.digest !== manifest.applicationSnapshot.sourceDigest || binding.tree !== manifest.applicationSnapshot.sourceTree
    || Object.keys(manifest.applicationSnapshot.overlayFiles).length !== 0
    || manifest.applicationSnapshot.overlayDigest !== sha256Canonical({ baseCommit: CURRENT341_TEST_BASIS.commit, overlayFiles: {} })) {
    fail("TEST_APPLICATION_CHANGED");
  }
  return { checkout, applicationSnapshotCommit: binding.commit, productBytesCompatible: true, clean: true };
}
