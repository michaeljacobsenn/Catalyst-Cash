// Fixed one-use CLI. A separately dated decision and independently reviewed adoption are required.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProspectiveFabFitFunDiagnosticCapture } from "./acquisition-grant-ledger.mjs";

export async function runRecordedFabFitFunHeadDiagnostic() {
  try {
    if (arguments.length) throw new Error("no overrides");
    const result = await (await createProspectiveFabFitFunDiagnosticCapture()).run();
    return Object.freeze({ type: "C326_FABFITFUN_HEAD_PUBLIC_SUMMARY", method: result.method,
      status: result.status, startsAdmitted: result.startsAdmitted, terminalLocationFollowed: false,
      actualSourceAuthority: result.actualSourceAuthority, diagnostic: result.diagnostic });
  } catch {
    throw Object.assign(new Error("C326 FabFitFun HEAD diagnostic held. Reconcile private accounting."),
      { code: "C326_FABFITFUN_HEAD_HELD" });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) throw new Error("no overrides");
    console.log(JSON.stringify(await runRecordedFabFitFunHeadDiagnostic(), null, 2));
  } catch {
    console.error(JSON.stringify({ type: "C326_FABFITFUN_HEAD_PUBLIC_REFUSAL", code: "C326_FABFITFUN_HEAD_HELD" }));
    process.exitCode = 1;
  }
}
