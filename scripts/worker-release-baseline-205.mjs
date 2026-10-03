// The Worker release baseline that succeeds the rejected September 15 record: live version
// 205 of `catalystcash-api`, accepted by Michael on 2026-10-03 ONLY as evidence class
// LOCAL_RECEIPT_REPRODUCED_BUILD and ONLY for successor preparation, review and local
// qualification. It is not deployment authority.
//
// What the class means, and what it does not: the August 2 production Wrangler receipt names
// version 5734ee19…, and our own unsigned deploy wrapper's retained binding (written by the
// same run, three seconds later) records the module it handed Wrangler (b10a0023…) and the
// exact 182-file source and 2-file overlay inventories that module was built from. An offline
// rebuild with the pinned Wrangler reproduces that module byte for byte. No independent
// Cloudflare source attestation or version-pinned content export exists.
//
// Everything here is pinned. The large inventories live in one data file at a fixed path
// beside this module, and that file is admitted only when its bytes hash to the pin below and
// every component hashes to its own pin. No caller object, path or flag can stand in for any
// of it. Source compatibility is not inferred from counts: the exact 182-baseline vs FINAL
// diff is recomputed from the checkout at check time and must equal the reviewed diff, and the
// named review and qualification artifacts are recorded beside it. A successor qualification
// of the reviewed bytes is still required.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPTS, "..");
const INVENTORY_FILE = "scripts/release-baselines/worker-205-recovery-inventory.json";

function deepFreeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const hashCanonical = (value) => sha256(canonicalJson(value));
const byCodePoint = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

export const WORKER_205_RECOVERY_BASELINE = deepFreeze({
  schemaVersion: 3,
  type: "worker-release-recovery-baseline",
  acceptance: {
    class: "LOCAL_RECEIPT_REPRODUCED_BUILD",
    // Preparation, independent review and local qualification only. Reserving or publishing a
    // release against this baseline is refused until a reviewed change records deployment
    // approval here.
    scope: "SUCCESSOR_PREPARATION_AND_REVIEW",
    deploymentApproved: false,
    decision: "Accept the local receipt and reproduced-build evidence for successor preparation and review; don't deploy yet.",
    decidedBy: "Michael",
    recordedAt: "2026-10-03T02:20:11Z",
    approvalRecordSha256: "41476b132f42a4112de88b7f73f67516babcc0f7ad9990393a8d9e51697c7a27",
    limitation: "Unsigned retained local wrapper links the production Wrangler receipt to module b10a0023; the exact reproduced build matches. No independent Cloudflare source attestation or version-pinned content export.",
  },
  worker: {
    name: "catalystcash-api",
    accountId: "3dd82966616ac69a088bd19f7f96eb3d",
    versionId: "5734ee19-7784-4b29-b3ea-2450aca55561",
    versionNumber: 205,
    originalDeploymentId: "a993e761-a1b7-41c1-823b-0c9b2b8b7021",
    activeDeploymentId: "873fcf49-3ce5-467c-a9ac-ec83c6858759",
    // An observation of Cloudflare's script etag, compared as an opaque value. Never derived
    // from, or compared against, module bytes.
    etagObservation: "3f096acd81b3d9627bba57bad47b5e2d40085eb9914bbd8197a3b5f3b42a5cd6",
    handlers: ["fetch", "scheduled"],
    compatibilityDate: "2024-12-01",
  },
  retainedProof: {
    wranglerVersion: "4.114.0",
    appSnapshotCommit: "764b0b00475b8d644c08b888cc823a4969291d1a",
    deployReceiptBytesHash: "8d0263da7fc2fd706db6976bbe139dbe5eaa0b91359747976ab400061a4381ea",
    deploymentsListBytesHash: "5be5767fcbc516d1fa44b54394957e798967967b8893988ba5b1ada700e17707",
    deploymentBindingBytesHash: "5c9e1fc740b41c14aeaa9185e2c0e9376ec250a6429761a0e2247b5f20ad17a9",
    deploymentBindingCanonicalHash: "bca443977f83783cd028c109956041519b30a66561230afec5d65c8fa7a026f1",
  },
  inventory: {
    file: INVENTORY_FILE,
    bytesHash: "127c64ba5bf5eaba44163dedcef30f0b73bb0f3e26ec7d35550c2a15f544ed7c",
    roots: ["public/data/catalog.json", "shared", "worker/src"],
    sourceManifestCanonicalHash: "2f46987186926379200c424bd2ba60c613e3c4aadd31ffa714572e2fbafb3ab1",
    sourceFileCount: 182,
    overlayManifestCanonicalHash: "a74647d08ad4a87463cdb1ddc14e25b1d01ecb1b569b61577942bff87c9276f8",
    overlayFileCount: 2,
    configBytesHash: "3d6bc0e09f02e40ed2ac17459acc8f8ef37e55f1ae575156edaae2d531114286",
    moduleManifestCanonicalHash: "79ef1688644e2e849f14dbfbb47c9bbc3ca7583c1af652421c6deeb58a82110e",
    module: { path: "worker-build/index.js", byteLength: 1758469, bytesHash: "b10a0023132d3288d526b3711e5f76344dbd7d42bf39e65f8777b2132a57bd3c" },
    plainValuesCanonicalHash: "88e9351d35000f5823ace0fdb555835805f8c0825b2992d8c7c4608ed43762e0",
    plainValueCount: 51,
    secretNameCount: 25,
    bindingInventoryCanonicalHash: "f1c7fea0f1dc4a741dac7e7a35e7d874f53bc238156d3fd7c4a847d8fbebc4de",
  },
  // Exact identities of the Controller predecessor the live plain values point at. Valid only
  // as of its recorded August 2 time: expired and BLOCKED today, never currentness.
  controllerPredecessor: {
    currentness: "HISTORICAL_ONLY_EXPIRED",
    plainValues: {
      CATALOG_CONTROL_RELEASE_ID: "catalog-20260802T034055Z-764b0b00",
      CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH: "495b97532135bacb3c9e9b9e0b79c3948a836fb2abbf55bdec2f6cadcab27b7b",
      CATALOG_CONTROL_RELEASE_VERIFIED_AT: "2026-08-02T03:40:55.000Z",
      CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: "764b0b00475b8d644c08b888cc823a4969291d1a",
      CATALOG_CONTROL_ARTIFACT_COUNT: "90",
      CATALOG_CONTROL_ARTIFACT_INDEX_CANONICAL_HASH: "846a443b322bcd8e605fbfba9afd719765e89451c700b32f4cac5e8830b97639",
      CATALOG_CONTROL_ADAPTER_STATUS: "BLOCKED",
      CATALOG_CONTROL_ADAPTER_CURRENT: "false",
      CATALOG_CONTROL_ADAPTER_RESOLUTION_BYTES_HASH: "72b91bb2118ccc666fcbd05dc1dc1839a4b8e0c49d902826329e1483d6690017",
      CATALOG_CONTROL_LEDGER_RESOLUTION_BYTES_HASH: "cc6e9f166db848271861057bdb8f36bb86124cd0de845048e022c0807d4a5951",
      CATALOG_RECORD_CONTROL_RELEASE_ID: "catalog-record-bootstrap-20260802T122540Z-764b0b00",
      CATALOG_RECORD_CONTROL_BUNDLE_CANONICAL_HASH: "27c07a0971f549750491f6f948c85d358e01aa9f66c39bf11b12440c007b352f",
      CATALOG_RECORD_CONTROL_MANIFEST_BYTES_HASH: "b1fbd5f696d03ae352df81cb8012eaf5dfe7fe9a5b9aa4da4ad1e53205c82d23",
      CATALOG_PUBLIC_SOURCE_CANONICAL_HASH: "e18addf777bf15b96b30a554064269558ceac92bc5ae805bf4a364ef8ea122a0",
      CATALOG_SIGNING_KEY_ID: "catalog-p256-2026-07-30",
    },
  },
  // The reviewed source delta: the 182-file baseline against the qualified FINAL's files under
  // the same roots. Recomputed from the checkout at every check and compared exactly.
  candidate: {
    reviewedCommit: "8eb023a943d8b5a85ec5bd740b611060daf726a1",
    filesCanonicalHash: "86e13caa7051c06a1e6a192ffa5b0c9bf4ce42d5a8d02e8b430084d4106c2bd4",
    fileCount: 240,
    exactDiffCanonicalHash: "a066073ad4c34af3fa44e02e24021359419f357953c8dca9ad7036ea36e48f7e",
  },
  // Where the compatibility of that delta was judged. Recorded, not read: they are evidence for
  // a reviewer. A successor qualification of the reviewed bytes is still required.
  compatibilityEvidence: [
    { name: "G0 port independent review r1 (b97a04a1; ACCEPT WITH FINDINGS, F1/F2/F5 fixed at 368bfcd0)", file: "review-g0-r1.md",
      sha256: "9a59231ad551cffda8d5e90d6c2710c96e4424ef0e6896c9e2edbba9b85b0552" },
    { name: "G0 port notes (review fixes 368bfcd0 and intentional deviations)", file: "G0-PORT-NOTES.md",
      sha256: "b662bf311cf827b33ed4b267705164f103352db7fb8c3f7b5e5dc4d0d6be215d" },
    { name: "FINAL delta review (grants b7fc9f0d, then b7fc9f0d to 8eb023a9: ACCEPT)", file: "final-delta-review-b7fc9f0d.md",
      sha256: "e5934c9a3996f706bc60892007b9e187301eacb49fd451f5d805eef61bbf1230" },
    { name: "FINAL 8eb023a9 qualification progress (two-record 73/73, ten-record 71 + 2 skips)", file: "gates-8eb023a9.progress",
      sha256: "be151f533c2cbcfe8cc483918c53cf6621b5b4282206cb03005861fa41f709f3" },
    { name: "FINAL 8eb023a9 attest log (code 10/10, worker-release 5/5; no attestation: missing bundle step)", file: "attest-8eb023a9.log",
      sha256: "c6fbdb8d21c4a5b9cda71ce2ae50111b4a7e47d16a27e4181f3efaff8809100a" },
  ],
});

/**
 * Whether the pinned baseline's scope allows a reservation or a publish. Only the pinned object
 * is ever consulted: any other value, including a clone, is refused rather than read.
 */
export function workerBaselinePublishProblems(baseline = WORKER_205_RECOVERY_BASELINE) {
  if (baseline !== WORKER_205_RECOVERY_BASELINE) return ["BASELINE_NOT_AUTHENTICATED_PRODUCTION_RECORD"];
  return WORKER_205_RECOVERY_BASELINE.acceptance.deploymentApproved === true ? [] : ["WORKER_BASELINE_SCOPE_PREPARATION_ONLY"];
}

/**
 * The pinned inventory, read only from its fixed path and admitted only if its bytes and every
 * component match their pins. Any baseline but the pinned object is refused rather than read.
 */
export function loadRecoveryInventory({ baseline = WORKER_205_RECOVERY_BASELINE } = {}) {
  if (baseline !== WORKER_205_RECOVERY_BASELINE) return { problems: ["BASELINE_NOT_AUTHENTICATED_PRODUCTION_RECORD"], inventory: null };
  let bytes;
  try { bytes = fs.readFileSync(path.join(ROOT, INVENTORY_FILE)); } catch { return { problems: ["WORKER_BASELINE_INVENTORY_MISSING"], inventory: null }; }
  if (sha256(bytes) !== baseline.inventory.bytesHash) return { problems: ["WORKER_BASELINE_INVENTORY_BYTES_MISMATCH"], inventory: null };
  const inventory = JSON.parse(bytes.toString("utf8"));
  const pins = baseline.inventory;
  const problems = [];
  const manifestHash = ({ canonicalHash: _claimed, ...base }) => hashCanonical(base);
  if (manifestHash(inventory.sourceManifest) !== pins.sourceManifestCanonicalHash
    || inventory.sourceManifest.canonicalHash !== pins.sourceManifestCanonicalHash
    || inventory.sourceManifest.files.length !== pins.sourceFileCount) problems.push("WORKER_BASELINE_SOURCE_INVENTORY_MISMATCH");
  const overlay = inventory.overlayManifest;
  if (manifestHash(overlay) !== pins.overlayManifestCanonicalHash || overlay.files.length !== pins.overlayFileCount
    || overlay.files.find((file) => file.path === "worker/wrangler.toml")?.bytesHash !== pins.configBytesHash) {
    problems.push("WORKER_BASELINE_OVERLAY_INVENTORY_MISMATCH");
  }
  const modules = inventory.moduleManifest;
  if (manifestHash(modules) !== pins.moduleManifestCanonicalHash || canonicalJson(modules.files) !== canonicalJson([pins.module])) {
    problems.push("WORKER_BASELINE_MODULE_INVENTORY_MISMATCH");
  }
  if (hashCanonical(inventory.plainValues) !== pins.plainValuesCanonicalHash
    || Object.keys(inventory.plainValues).length !== pins.plainValueCount) problems.push("WORKER_BASELINE_PLAIN_VALUES_MISMATCH");
  const bindings = inventory.bindingInventory;
  if (hashCanonical(bindings) !== pins.bindingInventoryCanonicalHash || bindings.secretNames.length !== pins.secretNameCount
    || canonicalJson(bindings.plainTextNames) !== canonicalJson(Object.keys(inventory.plainValues).sort(byCodePoint))) {
    problems.push("WORKER_BASELINE_BINDING_INVENTORY_MISMATCH");
  }
  for (const [name, value] of Object.entries(baseline.controllerPredecessor.plainValues)) {
    if (inventory.plainValues[name] !== value) { problems.push("WORKER_BASELINE_CONTROLLER_PREDECESSOR_MISMATCH"); break; }
  }
  return { problems, inventory: problems.length ? null : deepFreeze(inventory) };
}

function listFiles(root, relative) {
  const full = path.join(root, relative);
  const stat = fs.lstatSync(full);
  if (stat.isFile()) return [relative];
  if (!stat.isDirectory()) return [`${relative}\0UNSUPPORTED`];
  return fs.readdirSync(full).flatMap((name) => listFiles(root, path.posix.join(relative, name)));
}

function candidateDiff(root, inventory) {
  const files = [];
  for (const rootPath of WORKER_205_RECOVERY_BASELINE.inventory.roots) {
    let paths;
    try { paths = listFiles(root, rootPath); } catch { return { problems: ["WORKER_CANDIDATE_SOURCE_UNREADABLE"] }; }
    for (const relative of paths) {
      if (relative.includes("\0")) return { problems: ["WORKER_CANDIDATE_SOURCE_UNSUPPORTED_ENTRY"] };
      let bytes;
      try { bytes = fs.readFileSync(path.join(root, relative)); } catch { return { problems: ["WORKER_CANDIDATE_SOURCE_UNREADABLE"] }; }
      files.push({ path: relative, byteLength: bytes.length, bytesHash: sha256(bytes) });
    }
  }
  files.sort((left, right) => byCodePoint(left.path, right.path));
  const before = new Map(inventory.sourceManifest.files.map((file) => [file.path, file]));
  const after = new Map(files.map((file) => [file.path, file]));
  const diff = [];
  for (const filePath of [...new Set([...before.keys(), ...after.keys()])].sort(byCodePoint)) {
    const prior = before.get(filePath) || null;
    const next = after.get(filePath) || null;
    if (prior && next && prior.bytesHash === next.bytesHash && prior.byteLength === next.byteLength) continue;
    diff.push({ path: filePath, before: prior, after: next, kind: prior && next ? "CHANGED" : next ? "ADDED" : "REMOVED" });
  }
  return { problems: [], files, filesCanonicalHash: hashCanonical(files), diff, diffCanonicalHash: hashCanonical(diff) };
}

/**
 * The candidate's files under the baseline roots and their exact diff against the pinned
 * baseline inventory, computed now. Never throws: an unreadable entry is a refusal.
 */
export function computeCandidateSourceDiff({ root = ROOT } = {}) {
  const loaded = loadRecoveryInventory();
  if (!loaded.inventory) return { problems: loaded.problems };
  return candidateDiff(root, loaded.inventory);
}

/** Every offline check of the successor baseline against the checkout at `root`. */
export function validateRecoveryBaseline({ root = ROOT, baseline = WORKER_205_RECOVERY_BASELINE } = {}) {
  if (baseline !== WORKER_205_RECOVERY_BASELINE) return ["BASELINE_NOT_AUTHENTICATED_PRODUCTION_RECORD"];
  const { acceptance } = baseline;
  const problems = [];
  if (acceptance.class !== "LOCAL_RECEIPT_REPRODUCED_BUILD" || acceptance.scope !== "SUCCESSOR_PREPARATION_AND_REVIEW") {
    problems.push("WORKER_BASELINE_ACCEPTANCE_CLASS_INVALID");
  }
  const loaded = loadRecoveryInventory({ baseline });
  problems.push(...loaded.problems);
  if (!loaded.inventory) return problems;
  const candidate = candidateDiff(root, loaded.inventory);
  problems.push(...candidate.problems);
  if (candidate.problems.length) return problems;
  if (candidate.diffCanonicalHash !== baseline.candidate.exactDiffCanonicalHash) problems.push("WORKER_SOURCE_DIFF_NOT_REVIEWED");
  if (candidate.filesCanonicalHash !== baseline.candidate.filesCanonicalHash
    || candidate.files.length !== baseline.candidate.fileCount) problems.push("WORKER_SOURCE_INVENTORY_NOT_REVIEWED");
  return problems;
}
