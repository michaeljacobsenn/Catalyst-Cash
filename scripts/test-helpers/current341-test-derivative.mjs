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
    if (pilot) {
      for (const [name, pair] of Object.entries(isolatedPairs)) pairs[name] = pair;
    }
    const normalized = { ...implementation };
    for (const [name, [before, after]] of Object.entries(pairs)) {
      if (!(before === null ? app[name] === undefined : same(app[name], { mode: "100644", sha256: before }))
        || !same(implementation[name], { mode: "100644", sha256: after })) fail("IMPLEMENTATION_PRODUCT_BYTES_CHANGED");
      if (before === null) delete normalized[name];
      else normalized[name] = app[name];
    }
    if (!same(app, normalized)) fail("IMPLEMENTATION_PRODUCT_BYTES_CHANGED");
  }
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
