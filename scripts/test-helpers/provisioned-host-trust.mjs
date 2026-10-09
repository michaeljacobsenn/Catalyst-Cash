// Official-host TEST trust provisioned the production way.
//
// The disposable fixture's own trust (`createOfficialHostTestTrust`) is a trust store and two
// in-memory keys. That is enough for the fixture to sign, but not for the runtime's production
// custody, which will only load a role key from the exact credential file beside its pinned trust
// store, under a provisioning receipt that pins both (`loadOfficialHostSigningContext`). This
// provisions disposable TEST trust with the runtime's own `provisionExternalCatalogTrust`, so the
// production record-judge custody can be qualified against real files, and hands the fixture the
// same shape its own trust has. The keys are generated here, live only in the disposable
// directory, and are never production keys.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

function privateKeyOf(credentialPath) {
  const credential = JSON.parse(fs.readFileSync(credentialPath, "utf8"));
  return crypto.createPrivateKey({ key: Buffer.from(credential.privateKeyPkcs8Base64, "base64"), format: "der", type: "pkcs8" });
}

function removeTree(root) {
  if (!fs.existsSync(root)) return;
  const writable = (target) => {
    const stat = fs.lstatSync(target);
    fs.chmodSync(target, stat.isDirectory() ? 0o700 : 0o600);
    if (stat.isDirectory()) for (const child of fs.readdirSync(target)) writable(path.join(target, child));
  };
  writable(root);
  fs.rmSync(root, { recursive: true, force: true });
}

/** A `hostTrustFactory` for `createDisposableNativeRewards`. */
export async function provisionedHostTrust({ native, root, stateRoot }) {
  const tooling = await native("lib/authenticated-role-tooling.mjs");
  const provisioned = tooling.provisionExternalCatalogTrust({ targetDirectory: root, stateRoot });
  const store = JSON.parse(fs.readFileSync(provisioned.officialHostTrustStorePath, "utf8"));
  return {
    root: provisioned.directoryPath,
    cleanup: () => removeTree(provisioned.directoryPath),
    trustPolicy: { trustStorePath: provisioned.officialHostTrustStorePath, expectedTrustStoreHash: provisioned.officialHostTrustStoreCanonicalHash },
    trustStoreCanonicalHash: provisioned.officialHostTrustStoreCanonicalHash,
    keys: store.keys,
    reviewerPrivateKey: privateKeyOf(provisioned.reviewerSigningCredentialPath),
    judgePrivateKey: privateKeyOf(provisioned.judgeSigningCredentialPath),
    provisioned,
  };
}
