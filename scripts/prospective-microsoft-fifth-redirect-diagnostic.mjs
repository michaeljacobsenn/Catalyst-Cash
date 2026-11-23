// Fixed C324 CLI. A separate dated decision and exact reviewed adoption are required.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProspectiveC324FifthRedirectCapture } from "./acquisition-grant-ledger.mjs";

export async function runRecordedMicrosoftFifthRedirectDiagnostic() {
  try {
    if (arguments.length) throw new Error("no overrides");
    const result = await (await createProspectiveC324FifthRedirectCapture()).run();
    return Object.freeze({ type: "C324_MICROSOFT_FIFTH_REDIRECT_PUBLIC_SUMMARY", method: result.method,
      status: result.status, startsAdmitted: result.startsAdmitted, approvedRedirectsFollowed: result.redirectCount,
      sixthDispatched: false, terminalLocationFollowed: false, actualSourceAuthority: result.actualSourceAuthority,
      diagnostic: result.diagnostic });
  } catch {
    throw Object.assign(new Error("C324 fifth redirect diagnostic held. Reconcile private accounting."),
      { code: "C324_MICROSOFT_FIFTH_REDIRECT_HELD" });
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) throw new Error("no overrides");
    console.log(JSON.stringify(await runRecordedMicrosoftFifthRedirectDiagnostic(), null, 2));
  } catch {
    console.error(JSON.stringify({ type: "C324_MICROSOFT_FIFTH_REDIRECT_PUBLIC_REFUSAL", code: "C324_MICROSOFT_FIFTH_REDIRECT_HELD" }));
    process.exitCode = 1;
  }
}
