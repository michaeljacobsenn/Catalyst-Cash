// One additional recorded HEAD only. Raw Location remains in a private local receipt.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProspectiveMaxDiagnosticCapture } from "./acquisition-grant-ledger.mjs";
export async function runRecordedMaxLocationDiagnostic() {
  if (arguments.length) throw new Error("Max diagnostic accepts no overrides");
  try {
    const capture = await createProspectiveMaxDiagnosticCapture();
    const result = await capture.run();
    return Object.freeze({ type: "MAX_LOCATION_DIAGNOSTIC_PUBLIC_SUMMARY", status: result.status,
    method: result.method, startsAdmitted: result.startsAdmitted, followed: false,
    actualSourceAuthority: result.actualSourceAuthority, diagnostic: result.diagnostic });
  } catch (error) {
    // Filesystem errors can contain the private receipt path; do not export them.
    throw Object.assign(new Error("Max diagnostic refused or stopped; no retry authorized"), {
      code: error.code === "ACQUISITION_WINDOW_NOT_AUTHORIZED" ? error.code : "MAX_DIAGNOSTIC_REFUSED_OR_UNCERTAIN" });
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 2) throw new Error("Max diagnostic accepts no CLI overrides");
  try { console.log(JSON.stringify(await runRecordedMaxLocationDiagnostic(), null, 2)); }
  catch (error) {
    console.error(JSON.stringify({ type: "MAX_LOCATION_DIAGNOSTIC_PUBLIC_REFUSAL", code: error.code }));
    process.exitCode = 1;
  }
}
