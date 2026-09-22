// Preload for the anchor's capturing child. **Importing this module installs accounting**, which
// is the point: it exists to be passed as `node --import <this> <entry>`, where an `--import`
// module is evaluated to completion — including its top-level await — *before the entry module is
// loaded*. The transports are therefore wrapped before the child can have issued one request.
//
// Nothing else should import it. Everything reusable lives in `freshness-pilot-anchor-build.mjs`;
// what is here is only the side effect and the refusal.
import { isMainThread } from "node:worker_threads";
import { installChildAcquisitionAccounting, writeAccountingProof, ACCOUNTING_PROOF_VARIABLE }
  from "./freshness-pilot-anchor-build.mjs";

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

const proofPath = process.env[ACCOUNTING_PROOF_VARIABLE];
if (!proofPath) refuse("ANCHOR_ACCOUNTING_PROOF_PATH_REQUIRED", ACCOUNTING_PROOF_VARIABLE + " is unset");
// A failure below must stop the child: continuing would mean fetching outside the grant, which
// is the one outcome this file exists to prevent. An uncaught rejection here does exactly that.
await installChildAcquisitionAccounting(process.env);
if (isMainThread) {
  try {
    writeAccountingProof(proofPath, {
      ledgerPath: process.env.CC_ACQUISITION_LEDGER,
      campaign: process.env.CATALYST_ANCHOR_CAMPAIGN || null,
      accountingModule: process.env.CATALYST_ANCHOR_ACCOUNTING_MODULE,
    });
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
  }
}
