// Reconstruct an inactive TEST derivative from the independently accepted 0b15faef basis; no execution authority.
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
  commit: "0b15faef8fe9005d46d1fe034dc7ddc481ba1d17",
  manifestSha256: "bdd8e43dc98a114d6bbb0e7ebbef02ce17430a47c430c9158e5d314ba13c00fd",
  manifestDigest: "e85dc61c705f9611f443b6a9fd571062488254c8004f7db7503e7c632113be39",
  tupleSha256: "c3dd96860b168e0c8e84ba804a9b4c977ea1de7809a8f3c796f8d966094922fb",
  tupleDigest: "d106107a2c41e606a1f4d6f5afc47d62529b8b82896d512b217a1e8d462a6662",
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
  if (!same(app, implementation)) {
    // Exact reviewed admission-only TEST connection. The frozen product basis is unchanged;
    // every other product entry (including its mode and inventory) must still compare equal.
    const pairs = {
      "shared/a6FreshnessCapacity.js": ["72edf9f1dfc55eff541146bcf76aeff6e065210a9007d7598eba90b997da873f",
        "944faebe60222ea0f7fa3b97eae519a3e70b4a45cb55954a570c1e1c4893a0f2"],
      "shared/a6PilotAllocation.js": ["3c0a2d1a4750e073d2be5efd1d2f9c3f5d4c9452c9a47c46e6add898c5c9aba9",
        "05d8ec419088ec8bf12387d347816690a8bca4897ab86679d34d591a85ea9520"],
      "src/modules/publicWelcomeBonusCatalog.test.js": ["fcb9599084ca1e83a6e85ab67fc23eae3eeb76682983c0ed91142a6f53416ccb",
        "448b1d0ce0dd1f5458201418dc9b54630dec070ddbb19a2ff45cdf38ec90554d"],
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
    // The Worker test remains exact-byte pinned too; no test-path wildcard is admitted.
    const normalized = { ...implementation };
    for (const [name, [before, after]] of Object.entries(pairs)) {
      if (!same(app[name], { mode: "100644", sha256: before })
        || !same(implementation[name], { mode: "100644", sha256: after })) fail("IMPLEMENTATION_PRODUCT_BYTES_CHANGED");
      normalized[name] = app[name];
    }
    if (!same(app, normalized)) fail("IMPLEMENTATION_PRODUCT_BYTES_CHANGED");
  }
}
function normalizedOptions(options) {
  const profile = Object.hasOwn(options ?? {}, "retainedK2Calendar") ? ["retainedK2Calendar"] : [];
  if (!exact(options, ["applicationRoot", "implementationRoot", "candidateRoot", "basisManifestFile",
    "basisTupleFile", "root", "at", "exactTuple", ...profile]) || options.implementationRoot !== ROOT) fail("EXACT_OPTIONS_REQUIRED");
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
  const data = reconstructCurrent884TestDataAfterStarts({ sources, ledgerBytes, root: pinned.root, at: pinned.at,
    ...(Object.hasOwn(pinned, "retainedK2Calendar") ? { retainedK2Calendar: pinned.retainedK2Calendar } : {}) }, originalFullContext);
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
