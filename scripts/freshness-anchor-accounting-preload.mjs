// Preload for the anchor's capturing child. **Importing this module installs accounting**, which
// is the point: it exists to be passed as `node --import <this> <entry>`, where an `--import`
// module is evaluated to completion — including its top-level await — *before the entry module is
// loaded*. The transports are therefore wrapped before the child can have issued one request.
//
// Nothing else should import it. Everything reusable lives in `freshness-pilot-anchor-build.mjs`;
// what is here is only the side effect and the refusal.
import { isMainThread } from "node:worker_threads";
import fs from "node:fs";
import path from "node:path";
import { createProspectiveFullCapture, createProspectiveFullCaptureUnder, readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
import { installAnchorStartCap, installChildAcquisitionAccounting, writeAccountingProof, ACCOUNTING_PROOF_VARIABLE,
  MAXIMUM_STARTS_VARIABLE } from "./freshness-pilot-anchor-build.mjs";

// `--import` applies to worker threads and to `node` grandchildren as well as to the entry
// process, which is what we want — each of them can fetch, so each of them must count. The proof
// is claimed once: a worker skips it, and a grandchild (which is a main thread of its own) finds
// the file already there and treats that as the claim it is, not as a failure. The launcher
// refuses a pre-existing proof path before spawning, so a stale proof cannot reach this point.
//
// Failures are raised rather than exited: `process.exit` from a worker's top-level await
// terminated V8 with a native fatal error (exit 133) instead of a readable refusal. Throwing
// leaves a non-zero exit and a message the launcher can report.
function refuse(code, detail) {
  throw Object.assign(new Error("anchor accounting preload: " + code + (detail ? ": " + detail : "")), { code });
}

const productionFullEncoded = process.env.CC_K1_ORIGINAL_FULL_PRODUCTION;
if (productionFullEncoded !== undefined && (!isMainThread || !process.connected || process.env.NODE_OPTIONS
  || Object.keys(process.env).some(key => /(?:CC_CURRENT884|CC_PROSPECTIVE_FULL_TEST|CC_K1_ORIGINAL_.*TEST|CC_ANCHOR_PAGE)/.test(key))))
  refuse("ORIGINAL_PRODUCTION_FULL_PRELOAD_REFUSED");
if (process.env.CC_K1_ORIGINAL_STARTUP_TEST !== undefined) {
  const { installK1TestOriginalStartupProbe } = await import("./freshness-k1-original-startup-preload.mjs");
  await installK1TestOriginalStartupProbe();
}

let fullProbe = null, productionFullRequest = null;
if (productionFullEncoded !== undefined) {
  if (typeof productionFullEncoded !== "string" || Buffer.byteLength(productionFullEncoded) > 4096) refuse("ORIGINAL_PRODUCTION_FULL_PRELOAD_REFUSED");
  const request = JSON.parse(productionFullEncoded);
  if (request.domain !== "ORIGINAL_FULL_PRODUCTION_OBSERVATION_V1" || typeof request.runtimeRoot !== "string"
    || process.argv[1] !== path.join(request.runtimeRoot, "run.mjs")
    || process.env.CATALYST_ANCHOR_ACCOUNTING_MODULE !== path.join(request.runtimeRoot, "lib/acquisition-grant-ledger.mjs"))
    refuse("ORIGINAL_PRODUCTION_FULL_PRELOAD_REFUSED");
  const { readK1ProductionFullPackage } = await import("./freshness-k1-production-full-package.mjs");
  const packaged = await readK1ProductionFullPackage(request.runtimeRoot);
  if (packaged.runtimeRootHash !== request.runtimeRootHash || packaged.observationProtocolHash !== request.observationProtocolHash)
    refuse("ORIGINAL_PRODUCTION_FULL_PRELOAD_REFUSED");
  const { pathToFileURL } = await import("node:url");
  const { installK1ProductionOriginalFullProbe } = await import(pathToFileURL(path.join(request.runtimeRoot, "lib/k1-production-full-observer.mjs")).href);
  fullProbe = await installK1ProductionOriginalFullProbe();
  productionFullRequest = request;
}
if (process.env.CC_K1_ORIGINAL_FULL_TEST !== undefined) {
  const { installK1TestOriginalFullProbe } = await import("./freshness-k1-original-full-preload.mjs");
  fullProbe = await installK1TestOriginalFullProbe();
}
const proofPath = process.env[ACCOUNTING_PROOF_VARIABLE];
if (!proofPath) refuse("ANCHOR_ACCOUNTING_PROOF_PATH_REQUIRED", ACCOUNTING_PROOF_VARIABLE + " is unset");
// A failure below must stop the child: continuing would mean fetching outside the grant, which
// is the one outcome this file exists to prevent. An uncaught rejection here does exactly that.
const fullTestProfile = process.env.CC_PROSPECTIVE_FULL_TEST_PROFILE;
if (fullTestProfile) {
  const stat = fs.lstatSync(fullTestProfile);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid()
    || (stat.mode & 0o077) || fs.realpathSync(fullTestProfile) !== fullTestProfile) refuse("FULL_TEST_PROFILE_REFUSED");
  const profile = JSON.parse(fs.readFileSync(fullTestProfile, "utf8"));
  const packaged = Object.hasOwn(profile, "packagedRuntime");
  const expectedFields = packaged ? "at,attemptId,nativeRuntimeRoot,packagedRuntime,records,root" : "at,nativeRuntimeRoot,record,root";
  if (Object.keys(profile).sort().join() !== expectedFields
    || fullTestProfile !== path.join(profile.root, "full-window-TEST-profile.json")
    || process.env.CC_ACQUISITION_LEDGER !== path.join(profile.root, "TEST-acquisition-ledger.jsonl")
    || (packaged && (fullProbe !== null || profile.packagedRuntime !== path.join(profile.root, "production-package", "runtime")
      || proofPath !== path.join(profile.root, "child-accounting-proof.json")
      || process.env.CATALYST_ANCHOR_ACCOUNTING_MODULE !== path.join(profile.packagedRuntime, "lib/acquisition-grant-ledger.mjs")
      || !Array.isArray(profile.records) || profile.records.at(-1)?.schemaVersion !== 15))
    || process.env[MAXIMUM_STARTS_VARIABLE] !== "4" || !isMainThread) refuse("FULL_TEST_PROFILE_REFUSED");
  let time = Date.parse(profile.at);
  if (!Number.isSafeInteger(time) || new Date(time).toISOString() !== profile.at) refuse("FULL_TEST_CLOCK_REFUSED");
  const installation = await createProspectiveFullCaptureUnder({ root: profile.root,
    ...(packaged ? { records: profile.records, packagedRuntime: profile.packagedRuntime } : { record: profile.record }),
    ownedFull: packaged,
    initialUrl: "https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard",
    nativeRuntimeRoot: profile.nativeRuntimeRoot, clock: () => time, wait: async ms => { time += ms; } });
  if (packaged) {
    installation.bindOwnedFullAttempt(profile.attemptId);
    process.once("beforeExit", () => {
      installation.closeOwnedFullAttempt();
      process.stdout.write("C284_TEST_FULL_ACCOUNTING " + JSON.stringify(installation.ownedFullState()) + "\n");
    });
  }
  writeAccountingProof(proofPath, { ledgerPath: process.env.CC_ACQUISITION_LEDGER,
    campaign: "pilot-record-anchor-capture", accountingModule: process.env.CATALYST_ANCHOR_ACCOUNTING_MODULE,
    maximumStarts: 4, openingStarts: readAcquisitionLedger(process.env.CC_ACQUISITION_LEDGER).starts,
    prospectiveFullTest: true, producerRoot: installation.runtimeRootHash });
} else if (productionFullRequest !== null) {
  // The finite writer owns the durable START and body journal. No generic
  // HTTP wrapper can append a second charge after this before-DNS admission.
  const installation = await createProspectiveFullCapture({ request: productionFullRequest });
  if (process.env[MAXIMUM_STARTS_VARIABLE] !== "4"
    || readAcquisitionLedger(productionFullRequest.ledgerPath).starts !== productionFullRequest.openingStarts)
    refuse("ORIGINAL_PRODUCTION_FULL_PRELOAD_REFUSED");
  fullProbe.bindAccounting(installation);
  writeAccountingProof(proofPath, {
    ledgerPath: productionFullRequest.ledgerPath, campaign: "pilot-record-anchor-capture",
    accountingModule: process.env.CATALYST_ANCHOR_ACCOUNTING_MODULE,
    maximumStarts: 4, openingStarts: productionFullRequest.openingStarts,
  });
} else {
const installation = await installChildAcquisitionAccounting(process.env, { requireOwnedFullAttempt: fullProbe !== null });
// The start allowance (G3). The first process records the ledger's opening count in its proof; a
// worker or grandchild reads it back, so the whole child shares one allowance.
const maximumStarts = process.env[MAXIMUM_STARTS_VARIABLE];
if (maximumStarts === undefined) refuse("ANCHOR_MAXIMUM_STARTS_REQUIRED", MAXIMUM_STARTS_VARIABLE + " is unset");
let openingStarts = installation.state().starts;
let claimed = false;
if (isMainThread) {
  try {
    writeAccountingProof(proofPath, {
      ledgerPath: process.env.CC_ACQUISITION_LEDGER,
      campaign: process.env.CATALYST_ANCHOR_CAMPAIGN || null,
      accountingModule: process.env.CATALYST_ANCHOR_ACCOUNTING_MODULE,
      maximumStarts: Number(maximumStarts), openingStarts,
    });
    claimed = true;
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
  }
}
if (!claimed) {
  const proof = JSON.parse(fs.readFileSync(proofPath, "utf8"));
  if (!Number.isSafeInteger(proof?.openingStarts) || String(proof.maximumStarts) !== maximumStarts) {
    refuse("ANCHOR_START_CAP_PROOF_INVALID", "the child's proof does not carry this allowance");
  }
  openingStarts = proof.openingStarts;
}
installAnchorStartCap({ installation, maximumStarts, openingStarts, proofPath });
fullProbe?.bindAccounting(installation);
}
