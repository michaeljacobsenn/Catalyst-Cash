// Fixed local TEST bootstrap. Only the qualification owner supplies pins; never request JSON.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildDisposableContract, buildDisposableSelector, canonicalHash, deriveDisposableManifest,
  sha256, verifyReviewedCandidate } from "../disposable-governed-tuple.mjs";
import { verifyExactTuple } from "../freshness-exact-tuple.mjs";
import { buildCurrent341TestDerivative, authenticateCurrent341TestDerivative } from "./current341-test-derivative.mjs";

const capabilities = new WeakMap();
const SELECTOR = "scripts/disposable-option-b-protected-selection.mjs";
const CONTRACT = "scripts/disposable-option-b-installation-contract.mjs";
const LOCAL = fileURLToPath(new URL("../../", import.meta.url));
const fail = code => { throw new Error(code); };
function directory(root) {
  if (typeof root !== "string" || path.resolve(root) !== root || fs.realpathSync(root) !== root
    || !fs.lstatSync(root).isDirectory()) fail("SCOPED_QUALIFICATION_PATH_ESCAPE");
}
function regular(root, name) {
  if (typeof name !== "string" || path.isAbsolute(name) || name.split(path.sep).includes("..")) fail("SCOPED_QUALIFICATION_PATH_ESCAPE");
  const file = path.join(root, name);
  if (!file.startsWith(root + path.sep) || fs.realpathSync(file) !== file) fail("SCOPED_QUALIFICATION_PATH_ESCAPE");
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid()) fail("SCOPED_QUALIFICATION_UNSAFE_FILE");
  return fs.readFileSync(file);
}
export async function bootstrapScopedQualification(pins, { moduleURL } = {}) {
  // Clone before any await. Neither adjacent receipts nor module exports establish trust.
  const pinned = structuredClone(pins);
  const { implementationRoot, applicationRoot, candidateRoot, runtimeRootHash, manifestDigest,
    originalManifest, manifestFile, exactTuple, ledgerPath = null, current341Test = null } = pinned ?? {};
  if (!exactTuple || !/^[a-f0-9]{64}$/.test(exactTuple.digest)
    || !/^[a-f0-9]{64}$/.test(runtimeRootHash) || !/^[a-f0-9]{64}$/.test(manifestDigest)) fail("SCOPED_QUALIFICATION_INDEPENDENT_PINS_REQUIRED");
  for (const root of [implementationRoot, applicationRoot, candidateRoot]) directory(root);
  const expectedURL = pathToFileURL(path.join(implementationRoot, SELECTOR)).href;
  if (moduleURL !== undefined && moduleURL !== expectedURL) fail("SCOPED_QUALIFICATION_MODULE_SUBSTITUTED");
  const verify = async () => {
    for (const root of [implementationRoot, applicationRoot, candidateRoot]) directory(root);
    // Reconstruction uses these trusted local functions, not executable code from
    // an unverified module. Refuse a stale qualification of their dependencies.
    for (const name of ["scripts/disposable-governed-tuple.mjs", "scripts/freshness-exact-tuple.mjs",
      "scripts/catalog-maintenance-adapter-contracts.mjs", ...(current341Test ? [
        "scripts/test-helpers/current341-test-derivative.mjs", "scripts/test-helpers/current884-test-data.mjs"] : [])]) {
      if (!regular(implementationRoot, name).equals(fs.readFileSync(path.join(LOCAL, name)))) fail("SCOPED_QUALIFICATION_BOOTSTRAP_SOURCE_CHANGED");
    }
    verifyExactTuple({ tuple: exactTuple, applicationRoot, implementationRoot, runtimeRoot: candidateRoot });
    const reviewed = await verifyReviewedCandidate({ candidateRoot, implementationRoot, applicationRoot, exactTuple });
    if (reviewed.rootHash !== runtimeRootHash) fail("SCOPED_QUALIFICATION_RUNTIME_CHANGED");
    const testOptions = current341Test === null ? null : { ...current341Test, applicationRoot,
      implementationRoot, candidateRoot, exactTuple };
    const built = testOptions ? await buildCurrent341TestDerivative(testOptions) : null;
    const manifest = built ? built.manifest : deriveDisposableManifest(originalManifest, reviewed, { ledgerPath });
    const current341TestCapability = built ? await authenticateCurrent341TestDerivative(built.bytes, testOptions) : null;
    if (manifest.manifestDigest !== manifestDigest || typeof manifestFile !== "string"
      || path.resolve(manifestFile) !== manifestFile) fail("SCOPED_QUALIFICATION_MANIFEST_CHANGED");
    const manifestBytes = regular(path.dirname(manifestFile), path.basename(manifestFile));
    if (canonicalHash(JSON.parse(manifestBytes)) !== canonicalHash(manifest)) fail("SCOPED_QUALIFICATION_MANIFEST_CHANGED");
    const selector = buildDisposableSelector({ source: path.join(implementationRoot, "scripts/option-b-protected-selection.mjs"),
      rootHash: runtimeRootHash, manifestDigest, exactTuple, current341TestCapability });
    const contract = buildDisposableContract({ source: path.join(implementationRoot, "scripts/option-b-installation-contract.mjs"),
      rootHash: runtimeRootHash, manifestDigest, exactTuple });
    // Generated files are intentionally excluded from the exact tracked inventory.
    if (!regular(implementationRoot, SELECTOR).equals(Buffer.from(selector.content))) fail("SCOPED_QUALIFICATION_SELECTOR_CHANGED");
    if (!regular(implementationRoot, CONTRACT).equals(Buffer.from(contract.content))) fail("SCOPED_QUALIFICATION_CONTRACT_CHANGED");
    return { selectorHash: selector.generatedHash, contractHash: contract.generatedHash,
      runtimeRootHash, manifestDigest, manifestFileHash: sha256(manifestBytes), tupleDigest: exactTuple.digest };
  };
  const evidence = await verify();
  // No data URL: preserve the qualified implementation's relative dependency graph.
  const selector = await import(expectedURL);
  await verify();
  const capability = Object.freeze({ evidence: Object.freeze(evidence) });
  capabilities.set(capability, { selector, verify, pins: pinned });
  return capability;
}
export async function verifiedScopedQualification(capability) {
  const value = capabilities.get(capability);
  if (!value) fail("SCOPED_QUALIFICATION_BOOTSTRAP_REQUIRED");
  await value.verify();
  const name = "scripts/freshness-maintenance-bridge.mjs";
  // The bridge's ROOT must be the qualification implementation, not this checkout.
  // A retained older bridge cannot claim the current SCOPED behavior.
  if (!regular(value.pins.implementationRoot, name).equals(fs.readFileSync(path.join(LOCAL, name)))) fail("SCOPED_QUALIFICATION_BRIDGE_STALE");
  const { simulatedMaintenanceBridge } = await import(pathToFileURL(path.join(value.pins.implementationRoot, name)).href);
  await value.verify();
  return { selector: value.selector, simulatedMaintenanceBridge };
}
export async function stageScopedQualification(capability, options) {
  const { selector } = await verifiedScopedQualification(capability);
  const { candidateRoot, manifestFile, applicationRoot } = capabilities.get(capability).pins;
  for (const [key, expected] of Object.entries({ candidateRoot, manifestFile, frozenApp: applicationRoot })) {
    if (Object.hasOwn(options, key) && options[key] !== expected) fail("SCOPED_QUALIFICATION_STAGE_SUBSTITUTED");
  }
  return selector.stageExecutableSelection({ ...options, candidateRoot, manifestFile, frozenApp: applicationRoot });
}
