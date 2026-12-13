// Held registration-only complete-body adapter. The original issuer owns every permission.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bindProspectiveCapture, testProspectiveConfiguration } from "./acquisition-prospective-integration.mjs";
import { inspectRecordedProspectiveWindow, resolveRecordedProspectiveWindow } from "./acquisition-prospective-window.mjs";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { isC341FinitePilotWindow } from "../shared/a6FreshnessCapacity.js";
import { isExactA6PilotScope } from "../shared/a6PilotScopes.js";
import { C341_SCOPE, readC341AdoptedProgramme } from "./freshness-k1-pilot-purpose.mjs";
import { applyRecordProofRenderedPatch } from "./runtime-patches/record-proof-rendered.mjs";
import { applySourceVisibleHtmlLayer } from "./runtime-patches/source-visible-html-layer.mjs";
import { applyPilotRealPageRegistrationPatch } from "./runtime-patches/pilot-real-page-registration-package.mjs";
import { registrationWindowTransport } from "./runtime-patches/registration-window-transport.mjs";
import { derivePilotRegistrationTemplate, completePilotRegistrationSource, readPilotRegistrationPolicy,
  pilotRegistrationSourceId, PILOT_REGISTRATION_POLICY_SHA256 } from "./freshness-pilot-registration-source.mjs";
import { readK1PrivateReleaseFile } from "./worker-k1-release-permit.mjs";
import { canonicalCatalogJson } from "../shared/catalogEnvelopeSignature.js";

export const RECORDED_PROSPECTIVE_REGISTRATION_ADOPTIONS = Object.freeze([]);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = "runtime-package-manifest-v19.1.json";
const ARCHIVE = "scripts/runtime-patches/base-runtime.json.gz";
const IMPLEMENTATION_PINS = Object.freeze({
  "scripts/freshness-k1-pilot-purpose.mjs": "07511d58245cb03e1b6e7c1e95e295ec7a6c6b3df9765258b0c402dc617b276a",
  "scripts/acquisition-c326-fabfitfun-diagnostic-policy.mjs": "e6f9ee2b0748617ffde059a8f0377e8bef216bb775d3d1e3f56c0221fbeb7b2b",
  "scripts/acquisition-c324-fifth-redirect-policy.mjs": "e19f11d76eafaf7d4466b11171ad1f9de856d57266bfead4a7d153a4178fb8d4",
  "scripts/acquisition-c323-source-successor-policy.mjs": "0c96a79a8f7f371046aac9853b50a27ed8dcf8e86a7514f7cfe15f6a443375d9",
  "scripts/acquisition-microsoft-diagnostic-policy.mjs": "20fada316586ae35902944811466411a30d1f5190c5280ab142298db327f7f70",
  "catalog/option-b-pilot-manifest.json": "5d30e45cf448ab8bf514e9e5e603f79c0fb821b13ca86581effcd07fdbfda69a",
  "catalog/pilot-real-page-registration.json": "6b3d95ce0986bf74ccaf742a8d2518de43ecfa0342b77faabd40d2ce02c22ebf",
  "catalog/pilot-record-proof-spec.json": "95fb85bc4253ddd1b037111341e138cbf9a7279f751a89c2068d3d0b9d6bf5e2",
  "scripts/a6-bounded-watcher-admission.mjs": "b3d01a942d1cf9a6782a82b5b3edf0b9e99a74409a9c0e43bcc1b0f1575e4d32",
  "scripts/acquisition-alltrails-diagnostic-policy.mjs": "f75e8e2f6e6e4631c4d1b91f974acada741c1e98ecd164863de269c35d6c553f",
  "scripts/acquisition-accounted-consumers.mjs": "8847573b8c354a4cce26d6317314c5d36509b5f413ceb7be95ddf856fe25bf34",
  "scripts/acquisition-approved-extension.mjs": "cc02e9c12d4b2a688408ecd930d3c2e6e545d1b81c17db7e41277d499696829f",
  "scripts/acquisition-freshness-reservation.mjs": "8719b04013577d2df56520d3633750ee9a5500522761529ab9fa5a6621e9da52",
  "scripts/acquisition-grant-ledger.mjs": "a98db0d5b12705b5a6a5e4cbbfd1844ed9ad0b6e4431d0f88b1bf5c41d5cc2b2",
  "scripts/acquisition-prospective-body.mjs": "dcfbd69aa45ea965e4b2717bab6783ff9b42b9801cdfdb1f8922a01e632b062f",
  "scripts/acquisition-c265-renewal-policy.mjs": "210e58be668ea47e5a7e87afed0414fdf961c84dd39b4ee4cb773ca6d3563e15",
  "scripts/cancellation-source-renewal.mjs": "f625debb79a1391b0837d2aa1402f7a80a40f4e1be58d57769fd33a2166c9cff",
  "scripts/acquisition-prospective-integration.mjs": "bacf4c22e73cdc976f6d96eed1a4df9c5133b1fc3d79279e897f3281c901a1ab",
  "scripts/acquisition-prospective-transport-policy.mjs": "8c652d10568433fb934fe0167f6e42a082f3e7ab4c400843794f1ca84b08438d",
  "scripts/acquisition-prospective-window.mjs": "cf639632067b09e452fcb40e46a4cd3ed30f1a1eace46ee7027d8c496f83d835",
  "scripts/catalog-cancellation-link-audit.mjs": "a70f06d74df79d1c7378134e73bfda0a082c318de42a7295173235ae86818d40",
  "scripts/catalog-refresh-grant-policy.mjs": "f74387624e7ef910f6da68d93734a25a1e90a87d88471aadab097ac41cc276b5",
  "scripts/freshness-pilot-proof-spec.mjs": "f1110e1a2c2df016a2612925eddd06249cebd2855e607288d8442998b55c9f86",
  "scripts/freshness-pilot-registration-source.mjs": "4b4fc408edb2ef965e003aa4d55c8554b906c33667741542b44c8056b61c8d33",
  "scripts/runtime-patches/pilot-real-page-candidate-capture.mjs": "7949f6b3524112ff0fbdebeae027fb4290b3310d7134cf028f327e1ac6abb9a8",
  "scripts/runtime-patches/pilot-real-page-registration-package.mjs": "987ae2646fafedcef5478c47200e6f27a6edec24666211bf1341746c44bf1399",
  "scripts/runtime-patches/pilot-real-page-registration.mjs": "b8f1e792c275322e2cd347c965de85f40c1cf9e59dcfbdbeaf277536a3db172a",
  "scripts/runtime-patches/pilot-real-page-registration.patch": "a48174bd5dbf736048ad0f7fca34caff31a343d4b20b2b059fa2972c2360e4b4",
  "scripts/runtime-patches/record-proof-rendered.mjs": "d33a864479eabc37e9aa3a37ad3f22642fcbd9fff0a085f68634750a60b0151d",
  "scripts/runtime-patches/record-proof-rendered.patch": "0a30e3c3f5bde3b6fac00dfcc8640f70b2fcec5a670d78e3e84ab0d9c4f5b8ff",
  "scripts/runtime-patches/record-proof-rendered.pins.json": "feaf651dda65f24ad50448f716da00b9687760d4ec912ed7e0a5a04e37fe0e6b",
  "scripts/runtime-patches/registration-window-context.mjs": "846fd28c557b379dfbddc65a429552f7147465591c89e5f09f14463810a377b5",
  "scripts/runtime-patches/registration-window-transport.mjs": "5479c0c687a608429fdde817d287bfc87a25d9acbd7ca340d3106c12afbb028c",
  "scripts/runtime-patches/source-visible-html-layer.mjs": "48c5fb377578ffdc90bac808ea467de672e2b45b18f0ae4f3851258129457180",
  "scripts/runtime-patches/source-visible-html.closure.json": "82c88c4a1ac87773159ef74a06e8b0889b2be95962abe4e502a522cd8d883917",
  "scripts/runtime-patches/source-visible-html.mjs": "6f6ea327d95bd10e3f0da1fe11fcdfb47b43dca9515c0c023057d8a27ed7be29",
  "scripts/runtime-patches/source-visible-html.patch": "07ef86e404da49f129d74d9cd47ca95a8b7468c581321b6d7b1d41352dcc073a",
  "scripts/runtime-patches/source-visible-html.pins.json": "b81d7b8094dc144dcda72fae9a05ebc055eb6c717fc828be4ff9e2638c9942a8",
  "shared/a6FreshnessCapacity.js": "18f603aab8225805cf194728cc4ab13971ab209688d429875cf5cc1ee7f2577b",
  "shared/a6PilotAllocation.js": "05d8ec419088ec8bf12387d347816690a8bca4897ab86679d34d591a85ea9520",
  "shared/a6PilotScopes.js": "7300ebeab288fe518e1879ba1a72ff88b34010dcbf06358576d50e9bb3d9102a",
  "shared/catalogEnvelopeSignature.js": "4121e815bdcc48b37f59bdd3ee26f46bc9078b8f5aee5e3d7540e1cc56a69692",
  "shared/catalogValueHash.js": "a055bf22753ee4c1a2ccde8722b7a2cce8668ad321741213e6656a2aae5575c5",
  "scripts/freshness-pilot-protected-context.mjs": "261b8cbd07d92d01f7193fef6b3358f445401f9d590bd43fcc5822c965a275d9",
  "scripts/worker-k1-release-permit.mjs": "27db0f7ef0f4ed4fe00247dc14127376ba118a5bb0e84f76766f3306287dc331",
  "shared/c341IsolatedPilotTarget.js": "5f518b60ba5cbd4cb4edb6fab7788dc824b4c40f333ff3d4bb7554544b2c50ed",
  "shared/catalogSigningKeys.js": "f1124009dd273baacfbcfa1656ffd6ebf3f37f2f8624834ee012e9431b806ca1",
});
const SELF_SHA256 = "29eab9d99168c2eb088f07d787d99a2bb29f628bcd03f4408d49069f1dbe3fbd";
const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const refuse = detail => { throw Object.assign(new Error("prospective registration: " + detail),
  { code: "ACQUISITION_WINDOW_REFUSED" }); };
const originalFile = file => {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || fs.realpathSync(file) !== file)
    refuse("canonical regular implementation/package file required");
  return fs.readFileSync(file);
};
function privateStateTree(directory) {
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700
    || fs.realpathSync(directory) !== directory) refuse("private canonical TEST state directory required");
  for (const name of fs.readdirSync(directory)) {
    const file = path.join(directory, name), child = fs.lstatSync(file);
    if (child.isDirectory()) privateStateTree(file);
    else if (!child.isFile() || child.isSymbolicLink() || child.nlink !== 1 || child.uid !== process.getuid()
      || (child.mode & 0o077) !== 0 || fs.realpathSync(file) !== file) refuse("private canonical TEST state file required");
  }
}
function implementation() {
  for (const [name, expected] of Object.entries(IMPLEMENTATION_PINS))
    if (digest(originalFile(path.join(ROOT, name))) !== expected) refuse("implementation closure drift: " + name);
  const self = originalFile(fileURLToPath(import.meta.url)).toString("utf8")
    .replace(/const SELF_SHA256 = "[a-f0-9A-Z]+";/u, () => 'const SELF_SHA256 = "' + 'SELF";').trimEnd() + "\n";
  if (digest(self) !== SELF_SHA256) refuse("registration issuer drift");
}
function packageExpected(archive) {
  const expected = new Map(archive.map(([name, encoded]) => [name, digest(Buffer.from(encoded, "base64"))]));
  expected.delete(MANIFEST);
  const source = JSON.parse(originalFile(path.join(ROOT, "scripts/runtime-patches/source-visible-html.pins.json")));
  expected.set("lib/catalog-record-html-proof.mjs", source.reader.after);
  expected.set("lib/record-control.mjs", source.recordControl.after);
  const copy = (from, to) => expected.set(to, digest(originalFile(path.join(ROOT, from))));
  copy("scripts/runtime-patches/source-visible-html.mjs", "lib/source-visible-html.mjs");
  const closure = JSON.parse(originalFile(path.join(ROOT, "scripts/runtime-patches/source-visible-html.closure.json")));
  for (const row of closure.files) expected.set("node_modules/" + row.path, row.sha256);
  expected.set("lib/proposal-gateway.mjs", "97122b0450d783307d67f5a72e9c84d4590b06cda86b39cfc531df2db5b40050");
  for (const [from, to] of [
    ["scripts/runtime-patches/pilot-real-page-candidate-capture.mjs", "lib/candidate-capture.mjs"],
    ["scripts/runtime-patches/pilot-real-page-registration.mjs", "lib/pilot-real-page-registration.mjs"],
    ["catalog/pilot-real-page-registration.json", "lib/pilot-registration-policy.json"],
    ["catalog/pilot-record-proof-spec.json", "lib/pilot-record-proof-spec.json"],
    ["catalog/option-b-pilot-manifest.json", "lib/pilot-manifest.json"],
    ["scripts/runtime-patches/registration-window-context.mjs", "lib/registration-window-context.mjs"],
  ]) copy(from, to);
  expected.set("lib/pilot-proof-spec.mjs", IMPLEMENTATION_PINS["scripts/freshness-pilot-proof-spec.mjs"]);
  const producer = Buffer.from(archive.find(([name]) => name === "lib/secure-transport.mjs")[1], "base64");
  // Verify the original before any extraction or patch mutates the package.
  expected.set("lib/secure-transport.mjs", digest(registrationWindowTransport(producer)));
  return expected;
}
async function stage(root, checkIdentity) {
  implementation(); checkIdentity();
  const archiveBytes = originalFile(path.join(ROOT, ARCHIVE));
  if (digest(archiveBytes) !== "760ec279a8f5ced002c702966ac9a220cdaef84d2705a11942d8bc0c799f8988")
    refuse("original archive drift");
  const archive = JSON.parse(zlib.gunzipSync(archiveBytes)), expected = packageExpected(archive);
  const runtime = path.join(root, "registration-window-package");
  if (!fs.existsSync(runtime)) {
    fs.mkdirSync(runtime, { mode: 0o700 });
    for (const [name, encoded] of archive) {
      const target = path.join(runtime, name);
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.writeFileSync(target, Buffer.from(encoded, "base64"), { flag: "wx", mode: 0o600 });
    }
    applyRecordProofRenderedPatch(runtime);
    await applySourceVisibleHtmlLayer(runtime);
    await applyPilotRealPageRegistrationPatch(runtime, { registrationWindow: true });
  }
  const runtimeIdentity = fs.lstatSync(runtime);
  const verify = () => {
    implementation(); checkIdentity();
    const current = fs.lstatSync(runtime);
    if (!current.isDirectory() || current.dev !== runtimeIdentity.dev || current.ino !== runtimeIdentity.ino
      || current.uid !== process.getuid() || (current.mode & 0o777) !== 0o700 || fs.realpathSync(runtime) !== runtime)
      refuse("registration package identity changed");
    const inventory = [];
    const walk = directory => {
      for (const name of fs.readdirSync(directory).sort()) {
        const file = path.join(directory, name), stat = fs.lstatSync(file), relative = path.relative(runtime, file);
        if (stat.isSymbolicLink() || fs.realpathSync(file) !== file) refuse("registration package alias");
        if (stat.isDirectory()) { walk(file); continue; }
        if (relative === MANIFEST) continue;
        const bytes = originalFile(file);
        if (expected.get(relative) !== digest(bytes)) refuse("pinned registration inventory drift: " + relative);
        inventory.push({ path: relative, byteLength: bytes.length, sha256: digest(bytes) });
      }
    };
    walk(runtime); inventory.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
    if (inventory.length !== expected.size) refuse("registration inventory incomplete");
    const manifest = { schemaVersion: 1, runtimeVersion: "19.1.0", hashAlgorithm: "SHA-256",
      fileCount: inventory.length, files: inventory, rootHash: digest(JSON.stringify(inventory)) };
    if (!originalFile(path.join(runtime, MANIFEST)).equals(Buffer.from(JSON.stringify(manifest, null, 2) + "\n")))
      refuse("registration manifest/root drift");
    return manifest.rootHash;
  };
  verify();
  // Canonical internally derived URLs only, after complete source and package closure verification.
  const native = async name => { verify(); return import(pathToFileURL(path.join(runtime, name)).href); };
  const hook = await native("lib/registration-window-context.mjs");
  const producer = await native("lib/candidate-capture.mjs");
  const control = await native("lib/control-plane.mjs");
  return { verify, hook, producer, control, runtime };
}
export async function createRecordedRegistrationCapture(services, input) {
  const programme = readC341AdoptedProgramme();
  if (!programme) {
    throw Object.assign(new Error("prospective registration: explicit authenticated adoption not recorded"),
      { code: "ACQUISITION_WINDOW_NOT_AUTHORIZED" });
  }
  if (!input || Object.getPrototypeOf(input) !== Object.prototype || Object.keys(input).join() !== "recordId"
    || !isExactA6PilotScope(C341_SCOPE, programme.descriptor.core.recordIds)
    || !programme.descriptor.core.recordIds.includes(input.recordId)) refuse("exact C341 registration record required");
  const approvedWindow = programme.records[19];
  const ledgerPath = APPROVED_ACQUISITION_LEDGER;
  const { readC341RegistrationBasis } = await import("./freshness-pilot-protected-context.mjs");
  const basis = await readC341RegistrationBasis(programme.renewalRoot);
  const root = path.join(programme.renewalRoot, "c341-bootstrap-registration");
  const parent = fs.lstatSync(programme.renewalRoot);
  if (!parent.isDirectory() || parent.uid !== process.getuid() || (parent.mode & 0o077)
    || fs.realpathSync(programme.renewalRoot) !== programme.renewalRoot) refuse("canonical private C341 renewal root required");
  const verifyBinding = (window) => {
    if (!isC341FinitePilotWindow(window) || window.windowIndex !== 0
      || window.windowId !== approvedWindow.windowId
      || window.sourceBasis.purposeCoreId !== programme.descriptor.purposeCoreId
      || nowOutside(window)) refuse("current C341 bootstrap window required");
  };
  const checkIdentity = () => {
    basis.verify();
    const current = readC341AdoptedProgramme();
    const stat = fs.lstatSync(programme.renewalRoot);
    if (current?.descriptorSha256 !== programme.descriptorSha256 || current.renewalRoot !== programme.renewalRoot
      || parent.dev !== stat.dev || parent.ino !== stat.ino || parent.mode !== stat.mode || parent.uid !== stat.uid) {
      refuse("C341 registration basis changed");
    }
    verifyBinding(approvedWindow);
  };
  const observed = inspectRecordedProspectiveWindow(originalFile(ledgerPath), { ledgerPath });
  if (observed.status !== "RECORDED_WINDOW_BOUND_METADATA" || observed.lapseWitnessed || observed.lapseRecordingRequired) {
    refuse("current C341 bootstrap inspection required");
  }
  verifyBinding(observed.window);
  const policy = readPilotRegistrationPolicy();
  const reviewed = policy.records.find(row => row.recordId === input.recordId);
  if (!reviewed) refuse("fixed registration target required");
  const configuration = {
    ledgerPath, journalPath: ledgerPath + ".prospective-integration-attempts.jsonl",
    resolve: resolveRecordedProspectiveWindow, now: Date.now,
    wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
    qualification: false, finite: true, checkIdentity, verifyBinding,
  };
  checkIdentity();
  if (!fs.existsSync(root)) fs.mkdirSync(root, { mode: 0o700 });
  privateStateTree(root);
  const destination = boundPilotDestination(programme.renewalRoot, basis.descriptor.stateRoot, basis.releaseId, reviewed);
  return prepareRegistrationCapture(services, configuration, reviewed.sourceUrl, root, destination);
}

function nowOutside(window) {
  const now = Date.now();
  return now < Date.parse(window.effectiveFrom) || now >= Date.parse(window.expiresAt);
}

export async function createTestRegistrationCapture(services, input) {
  const { pilotState, ...request } = input;
  const { configuration, initialUrl } = testProspectiveConfiguration(request);
  const root = path.dirname(configuration.ledgerPath);
  let destination;
  if (pilotState) {
    if (!request.records?.some(isC341FinitePilotWindow) || Object.keys(pilotState).sort().join() !== "releaseId,renewalRoot,stateRoot"
      || [pilotState.renewalRoot, pilotState.stateRoot].some(dir => typeof dir !== "string"
        || !dir.startsWith(root + path.sep))) refuse("disposable C341 registration state required");
    const reviewed = readPilotRegistrationPolicy().records.find(row => row.sourceUrl === initialUrl);
    if (!reviewed) refuse("fixed registration target required");
    destination = boundPilotDestination(pilotState.renewalRoot, pilotState.stateRoot, pilotState.releaseId, reviewed);
  }
  return prepareRegistrationCapture(services, configuration, initialUrl, root, destination);
}

function boundPilotDestination(renewalRoot, stateRoot, releaseId, reviewed) {
  const dir = fs.lstatSync(stateRoot);
  const dbFile = path.join(stateRoot, "catalog-control.sqlite");
  const database = fs.lstatSync(dbFile);
  if (!dir.isDirectory() || !database.isFile() || database.nlink !== 1 || !releaseId
    || [dir, database].some(stat => stat.uid !== process.getuid() || (stat.mode & 0o077))
    || fs.realpathSync(dbFile) !== dbFile) refuse("protected registration database required");
  const sourceId = pilotRegistrationSourceId(reviewed);
  const templateFile = path.join(renewalRoot, "registration-templates", sourceId.replace(/[^a-z0-9-]/giu, "_") + ".template.json");
  const templateBytes = readK1PrivateReleaseFile(templateFile, 64 * 1024);
  const entry = JSON.parse(templateBytes);
  const verifiedAt = entry.template?.metadata?.officialHostAttestations?.[0]?.verifiedAt;
  const template = derivePilotRegistrationTemplate({ policy: readPilotRegistrationPolicy(), cohortRecord: reviewed, verifiedAt });
  if (entry.schemaVersion !== 1 || entry.type !== "pilot-registration-template" || entry.recordId !== reviewed.recordId
    || entry.templateSha256 !== digest(canonicalCatalogJson(template))
    || canonicalCatalogJson(entry.template) !== canonicalCatalogJson(template)) refuse("exact G1 registration template required");
  const verify = () => {
    if (fs.realpathSync(dbFile) !== dbFile || fs.existsSync(path.join(stateRoot, ".run-lock"))
      || !readK1PrivateReleaseFile(templateFile, 64 * 1024).equals(templateBytes)) refuse("registration destination changed");
    for (const [file, identity] of [[stateRoot, dir], [dbFile, database]]) {
      const current = fs.lstatSync(file);
      if (current.dev !== identity.dev || current.ino !== identity.ino || current.uid !== identity.uid
        || current.mode !== identity.mode || (file === dbFile && current.nlink !== 1)) refuse("registration destination replaced");
    }
  };
  verify();
  return Object.freeze({ stateRoot, releaseId, template, verify });
}

async function prepareRegistrationCapture(services, configuration, initialUrl, root, destination) {
  const policy = readPilotRegistrationPolicy(), reviewed = policy.records.find(row => row.sourceUrl === initialUrl);
  if (!reviewed) refuse("fixed registration target required");
  const phase = reviewed.sourceUrl === "https://www.onepay.com/credit-card" ? "registrationOnePay" : "registrationPayPal";
  const staged = await stage(root, configuration.checkIdentity);
  let checkState = null;
  return bindProspectiveCapture(services, configuration, initialUrl, {
    phase, verify: () => { staged.verify(); checkState?.(); },
    contextMatches: identity => staged.hook.currentRegistrationIdentity() === identity,
    async run(identity, requestScheduler) {
      staged.verify();
      const state = destination?.stateRoot ?? path.join(root, "registration-window-state");
      if (!destination && !fs.existsSync(state)) fs.mkdirSync(state, { mode: 0o700 });
      const stat = fs.lstatSync(state);
      if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700
        || fs.realpathSync(state) !== state) refuse("private TEST state required");
      const stateIdentity = { dev: stat.dev, ino: stat.ino };
      checkState = () => {
        configuration.checkIdentity();
        if (destination) destination.verify();
        else privateStateTree(state);
        const current = fs.lstatSync(state);
        if (stateIdentity.dev !== current.dev || stateIdentity.ino !== current.ino) refuse("TEST state replaced");
      };
      checkState();
      const ledger = new staged.control.CatalogLedger(path.join(state, "catalog-control.sqlite"),
        { officialHostTrustPolicy: null, watcherTransportTrustPolicy: null });
      try {
        if (destination && ledger.getMeta("governed_release_id") !== destination.releaseId) refuse("governed registration base changed");
        const source = destination?.template ?? derivePilotRegistrationTemplate({ policy, cohortRecord: reviewed,
          verifiedAt: new Date(configuration.now()).toISOString() });
        const citation = await staged.hook.withRegistrationIdentity(identity, () =>
          staged.producer.captureCandidateSource(ledger, source, { role: "PRIMARY", url: initialUrl,
            registrationPolicyHash: PILOT_REGISTRATION_POLICY_SHA256, requestScheduler }));
        const verified = staged.producer.readVerifiedCandidateCapture(ledger,
          completePilotRegistrationSource(source, citation.objectHash), citation);
        if (digest(verified.bytes) !== citation.contentHash || verified.receiptHash !== citation.receiptHash
          || verified.receipt.receiptType !== "CANDIDATE_PINNED_FETCH") refuse("genuine original receipt required");
        return citation;
      } finally { ledger.close(); }
    },
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== "--register-c341") refuse("exact C341 registration operation required");
    const { createProspectiveRegistrationCapture } = await import("./acquisition-grant-ledger.mjs");
    const capture = await createProspectiveRegistrationCapture({ recordId: process.argv[3] });
    const result = await capture.run();
    console.log(JSON.stringify({ kind: "C341_REGISTRATION_SETTLED", receiptHash: result.citation.receiptHash, counted: false }));
  } catch (error) {
    console.error(error.code ?? "C341_REGISTRATION_HELD");
    process.exitCode = 1;
  }
}
