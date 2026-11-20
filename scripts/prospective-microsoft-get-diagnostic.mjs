// One fixed GET, held until a separate dated decision and reviewed adoption.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProspectiveMicrosoftDiagnosticCapture } from "./acquisition-grant-ledger.mjs";

export async function runRecordedMicrosoftGetDiagnostic() {
  try {
    if (arguments.length) throw new Error("no overrides");
    const capture = await createProspectiveMicrosoftDiagnosticCapture();
    const result = await capture.run();
    return Object.freeze({ type: "MICROSOFT_GET_DIAGNOSTIC_PUBLIC_SUMMARY", method: result.method,
      status: result.status, startsAdmitted: result.startsAdmitted, followed: false, redirectCount: 0,
      actualSourceAuthority: result.actualSourceAuthority, diagnostic: result.diagnostic });
  } catch {
    throw Object.assign(new Error("Microsoft GET diagnostic held. Reconcile private accounting."),
      { code: "MICROSOFT_GET_DIAGNOSTIC_HELD" });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) throw new Error("no overrides");
    console.log(JSON.stringify(await runRecordedMicrosoftGetDiagnostic(), null, 2));
  } catch {
    console.error(JSON.stringify({ type: "MICROSOFT_GET_DIAGNOSTIC_PUBLIC_REFUSAL", code: "MICROSOFT_GET_DIAGNOSTIC_HELD" }));
    process.exitCode = 1;
  }
}
