// One fixed GET only, inactive until new explicit approval and exact adoption.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProspectiveAllTrailsDiagnosticCapture } from "./acquisition-grant-ledger.mjs";
export async function runRecordedAllTrailsGetDiagnostic() {
  try {
    if (arguments.length) throw new Error("no overrides");
    const capture = await createProspectiveAllTrailsDiagnosticCapture();
    const result = await capture.run();
    return Object.freeze({ type: "ALLTRAILS_GET_DIAGNOSTIC_PUBLIC_SUMMARY", method: result.method,
      status: result.status, startsAdmitted: result.startsAdmitted, followed: false,
      finalUrl: "https://www.alltrails.com/account", finalHost: "www.alltrails.com",
      redirectCount: 0, actualSourceAuthority: result.actualSourceAuthority, diagnostic: result.diagnostic });
  } catch {
    // Never attach raw network/header/filesystem errors to the public refusal.
    throw Object.assign(new Error("AllTrails GET diagnostic held; reconcile private accounting; no retry authorized"),
      { code: "ALLTRAILS_GET_DIAGNOSTIC_HELD" });
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) throw new Error("no overrides");
    console.log(JSON.stringify(await runRecordedAllTrailsGetDiagnostic(), null, 2));
  } catch {
    console.error(JSON.stringify({ type: "ALLTRAILS_GET_DIAGNOSTIC_PUBLIC_REFUSAL", code: "ALLTRAILS_GET_DIAGNOSTIC_HELD" }));
    process.exitCode = 1;
  }
}
