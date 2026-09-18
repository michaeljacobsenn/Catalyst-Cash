// Synthetic local bridge: selection verification precedes every maintenance command.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { verifyExactTuple } from "./freshness-exact-tuple.mjs";
import { maintenanceCLI } from "./freshness-local-maintenance.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export async function simulatedMaintenanceBridge({ stage, args }) {
  // Only the generated selector beside this committed bridge is eligible.
  const selector = await import(pathToFileURL(path.join(ROOT, "scripts/disposable-option-b-protected-selection.mjs")).href);
  const selection = await selector.verifyExecutableSelection(stage);
  const manifest = JSON.parse(fs.readFileSync(selection.manifestFile, "utf8"));
  const binding = verifyExactTuple({ tuple: manifest.localMaintenanceTuple, applicationRoot: selection.app.checkout, implementationRoot: ROOT, runtimeRoot: path.join(stage, "runtime") });
  if (!Array.isArray(args) || !["status", "copy", "enqueue", "wake", "calendar-status", "calendar-missed-tick"].includes(args[0])) throw new Error("SIMULATED_MAINTENANCE_COMMAND_REQUIRED");
  if (args[0] === "wake" && !args.includes("--fake-result")) throw new Error("SYNTHETIC_TRANSPORT_REQUIRED");
  const outcome = await maintenanceCLI(args);
  return { binding, outcome, authority: "NONE", enabled: false, operationalCredit: "NONE" };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [flag, stage, ...args] = process.argv.slice(2);
    if (flag !== "--stage" || !stage) throw new Error("EXACT_STAGE_REQUIRED");
    console.log(JSON.stringify(await simulatedMaintenanceBridge({ stage, args })));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
