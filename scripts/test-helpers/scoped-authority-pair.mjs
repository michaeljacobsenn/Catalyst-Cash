// TEST harness prerequisite only; not an admission entrypoint or operational trust store.
import fs from "node:fs";
import path from "node:path";
import { canonicalCatalogJson, verifyCatalogEnvelopeSignature } from "../../shared/catalogEnvelopeSignature.js";
import { verifySignedA6Authority, a6UnsignedAuthorityHash } from "../../shared/a6AuthorityRevocation.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../shared/catalogSigningKeys.js";

const fail = code => { throw new Error(code); };
function ownedDirectory(root, directory) {
  if (typeof directory !== "string" || path.resolve(directory) !== directory
    || !directory.startsWith(root + path.sep) || fs.realpathSync(directory) !== directory) fail("SCOPED_PAIR_PATH_ESCAPE");
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) fail("SCOPED_PAIR_PATH_ESCAPE");
}
function common(authority) {
  // These are the ONLY permitted differences. Everything else, including the
  // allocation, policy hash, standing signatures and role authorizations, is exact.
  const { signature: _signature, mode: _mode, offlineTransport: _transport,
    qualificationPublicKey: _key, stateRoot: _state, roles, ...rest } = authority;
  const { appSignerKeyId: _signer, ...sharedRoles } = roles;
  return { ...rest, roles: sharedRoles };
}
export async function authenticateScopedAuthorityPair({ admission, execution, policy, admissionKeys,
  executionKeyId, executionPublicKey, offlineTransport, harnessRoot, now }) {
  if (typeof harnessRoot !== "string" || path.resolve(harnessRoot) !== harnessRoot
    || fs.realpathSync(harnessRoot) !== harnessRoot
    || !path.basename(harnessRoot).startsWith("bounded-offline-")) fail("SCOPED_PAIR_HARNESS_REQUIRED");
  const stat = fs.lstatSync(harnessRoot);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) fail("SCOPED_PAIR_HARNESS_REQUIRED");
  if (admission?.schemaVersion !== 3 || execution?.schemaVersion !== 3
    || admission.mode !== "SUPERVISED" || admission.offlineTransport !== null || admission.qualificationPublicKey !== null
    || execution.mode !== "OFFLINE_QUALIFICATION" || !executionKeyId?.startsWith("test-")
    || typeof executionPublicKey !== "string" || !executionPublicKey
    || execution.signature?.keyId !== executionKeyId || execution.roles?.appSignerKeyId !== executionKeyId
    || execution.qualificationPublicKey !== executionPublicKey
    || !offlineTransport || typeof offlineTransport !== "object" || Array.isArray(offlineTransport)
    || canonicalCatalogJson(execution.offlineTransport) !== canonicalCatalogJson(offlineTransport)) fail("SCOPED_PAIR_OFFLINE_BINDING_REQUIRED");
  ownedDirectory(harnessRoot, admission.stateRoot);
  ownedDirectory(harnessRoot, execution.stateRoot);
  if (admission.stateRoot === execution.stateRoot || admission.stateRoot.startsWith(execution.stateRoot + path.sep)
    || execution.stateRoot.startsWith(admission.stateRoot + path.sep)) fail("SCOPED_PAIR_FLOORS_OVERLAP");
  if (!admissionKeys || typeof admissionKeys[ACTIVE_CATALOG_SIGNING_KEY_ID] !== "string") fail("SCOPED_PAIR_ADMISSION_PIN_REQUIRED");
  await verifySignedA6Authority(admission, policy, { now, pinnedKeys: admissionKeys });
  // Never derive B's trust from its embedded key. The independent harness pin
  // authenticates B even though the offline runtime also checks its embedded key.
  const verified = await verifyCatalogEnvelopeSignature(execution, { pinnedKeys: { [executionKeyId]: executionPublicKey } });
  if (!verified.valid) fail("SCOPED_PAIR_EXECUTION_SIGNATURE_INVALID");
  if (canonicalCatalogJson(common(admission)) !== canonicalCatalogJson(common(execution))) fail("SCOPED_PAIR_MISMATCH");
  return Object.freeze({ admissionHash: await a6UnsignedAuthorityHash(admission),
    executionHash: await a6UnsignedAuthorityHash(execution) });
}
