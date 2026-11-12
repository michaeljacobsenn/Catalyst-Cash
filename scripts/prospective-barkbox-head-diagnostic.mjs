// One fixed HEAD, held until a new explicit approval and a reviewed adoption.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProspectiveBarkBoxDiagnosticCapture } from "./acquisition-grant-ledger.mjs";

export async function runRecordedBarkBoxHeadDiagnostic() {
  try {
    if (arguments.length) throw new Error("no overrides");
    const capture = await createProspectiveBarkBoxDiagnosticCapture();
    const result = await capture.run();
    return Object.freeze({ type: "BARKBOX_HEAD_DIAGNOSTIC_PUBLIC_SUMMARY", method: result.method,
      status: result.status, startsAdmitted: result.startsAdmitted, followed: false,
      redirectCount: 0, actualSourceAuthority: result.actualSourceAuthority, diagnostic: result.diagnostic });
  } catch {
    throw Object.assign(new Error("BarkBox HEAD diagnostic held. Reconcile private accounting."),
      { code: "BARKBOX_HEAD_DIAGNOSTIC_HELD" });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) throw new Error("no overrides");
    console.log(JSON.stringify(await runRecordedBarkBoxHeadDiagnostic(), null, 2));
  } catch {
    console.error(JSON.stringify({ type: "BARKBOX_HEAD_DIAGNOSTIC_PUBLIC_REFUSAL", code: "BARKBOX_HEAD_DIAGNOSTIC_HELD" }));
    process.exitCode = 1;
  }
}
