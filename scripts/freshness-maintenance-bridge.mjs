// Local bridge: regular maintenance verifies selection first; scoped runs claim before selector/spawn. It never installs a timer.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { verifyExactTuple } from "./freshness-exact-tuple.mjs";
import { maintenanceCLI } from "./freshness-local-maintenance.mjs";
import { runScopedOccurrence } from "./freshness-scoped-occurrence.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Only the generated selector beside this committed bridge is eligible by default; the
// canonical production selector pins a different root. Harness callers inject the same
// bootstrapped selector explicitly. For scoped runs the generated module is imported only
// after admission has actually been proven, so an ordinary checkout refuses before any
// selector load; every injected callback is type-checked before that point.
async function defaultSelection({ executeSelection, verifySelection }) {
  if (executeSelection !== null && verifySelection !== null) return { executeSelection, verifySelection };
  const selector = await import(pathToFileURL(path.join(ROOT, "scripts/disposable-option-b-protected-selection.mjs")).href);
  return { executeSelection: executeSelection ?? selector.supervisedExecutableSelection, verifySelection: verifySelection ?? selector.verifyExecutableSelection };
}
function scopedInput(args) {
  if (!Array.isArray(args) || args.length !== 3 || args[0] !== "scoped-run" || args[1] !== "--scoped-input") throw new Error("SCOPED_INPUT_REQUIRED");
  const file = path.resolve(args[2]);
  if (!fs.lstatSync(file).isFile() || fs.realpathSync(file) !== file) throw new Error("UNSAFE_SCOPED_INPUT");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
async function verifySelectionBinding(stageDirectory, input, { verifySelection, verifyTuple = verifyExactTuple }) {
  const selection = await verifySelection(stageDirectory);
  if (input?.assignment?.selectionHash !== selection.selectionHash || input.assignment.stageDirectory !== selection.directory || typeof input.assignment.protectedRoot !== "string" || !path.isAbsolute(input.assignment.protectedRoot)) throw new Error("SCOPED_SELECTION_BINDING_REQUIRED");
  const manifest = JSON.parse(fs.readFileSync(selection.manifestFile, "utf8"));
  return verifyTuple({ tuple: manifest.localMaintenanceTuple, applicationRoot: selection.app.checkout, implementationRoot: ROOT, runtimeRoot: path.join(selection.directory, "runtime") });
}
export async function simulatedMaintenanceBridge({ stage, args, reportScoped = null, admitScoped = null, executeSelection = null, compileScoped = null, verifySelection = null, verifyTuple = verifyExactTuple }) {
  if (!Array.isArray(args) || !["status", "copy", "enqueue", "wake", "calendar-status", "calendar-missed-tick", "scoped-run"].includes(args[0])) throw new Error("SIMULATED_MAINTENANCE_COMMAND_REQUIRED");
  if (args[0] === "wake" && !args.includes("--fake-result")) throw new Error("SYNTHETIC_TRANSPORT_REQUIRED");
  for (const callback of [reportScoped, admitScoped, executeSelection, compileScoped, verifySelection]) {
    if (callback !== null && typeof callback !== "function") throw new Error("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
  }
  if (args[0] === "scoped-run") {
    if (reportScoped === null || admitScoped === null) throw new Error("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
    const input = scopedInput(args); let binding = null;
    const admitted = await admitScoped({ assignment: input.assignment, owner: input.owner, ownerEpoch: input.epoch, now: input.now });
    if (!admitted?.authority || typeof admitted.authority !== "object") throw new Error("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
    ({ executeSelection, verifySelection } = await defaultSelection({ executeSelection, verifySelection }));
    const outcome = await runScopedOccurrence({ root: input.root, owner: input.owner, epoch: input.epoch, now: input.now,
      completedAt: input.completedAt ?? input.now, assignment: { ...input.assignment, stageRoot: input.assignment.protectedRoot }, authority: admitted.authority, admissionAuthorityHash: admitted.authorityHash, authorityEvidence: admitted.authorityEvidence,
       report: reportScoped, execute: async (protectedRoot, claim, retainExecution) => {
      binding = await verifySelectionBinding(stage, input, { verifySelection, verifyTuple });
       const execution = await executeSelection(protectedRoot, { claim, authorityHash: admitted.authorityHash });
       retainExecution(execution);
       return compileScoped ? compileScoped({ execution, binding, claim, authorityHash: admitted.authorityHash, input: structuredClone(input), authority: structuredClone(admitted.authority) }) : execution;
    } });
    return { binding, outcome, authority: "NONE", enabled: false, operationalCredit: "NONE" };
  }
  ({ verifySelection } = await defaultSelection({ executeSelection, verifySelection }));
  const selection = await verifySelection(stage);
  const manifest = JSON.parse(fs.readFileSync(selection.manifestFile, "utf8"));
  const binding = verifyTuple({ tuple: manifest.localMaintenanceTuple, applicationRoot: selection.app.checkout, implementationRoot: ROOT, runtimeRoot: path.join(selection.directory, "runtime") });
  const outcome = await maintenanceCLI(args);
  return { binding, outcome, authority: "NONE", enabled: false, operationalCredit: "NONE" };
}
// Scheduled delivery is a second, narrower entrypoint rather than a relaxation
// of the first. The simulated bridge above can only ever drive a fixture
// transport, and that refusal is exactly what makes its evidence safe to produce
// without authority; removing it would turn every qualification run into a
// potential send. So the production notification path repeats the binding the
// simulated bridge does — verified selection, then the exact tuple over the same
// application/implementation/runtime triple — and mirrors the refusal in the
// other direction: a fixture result is no more acceptable here than a provider
// was acceptable there. It carries no authority and earns no operational credit;
// it delivers what the outbox already holds, and nothing else.
//
// Ownership, stated once. This entrypoint is the production dispatcher for the
// Mac's durable outbox (`<maintenance-root>/outbox.json` -> Resend). The
// Worker's alert outbox is dispatched by its own cron, over Discord. Neither
// sends the other's notifications.
const NOTIFICATION_COMMANDS = ["status", "copy", "resend", "wake"];
const FIXTURE_FLAGS = ["--fake-result", "--fake-provider-id", "--fake-retry-after-ms"];
// The tuple binds the code. It cannot bind the durable state, because neither the
// manifest nor the selection names a maintenance root — so the outbox this run
// dispatched is resolved here, exactly once, and reported. A caller that already
// knows which outbox it means pins it with `expectedRoot`; a cycle receipt that
// does not name an outbox is not evidence about any particular one.
function notificationOutboxRoot(args) {
  const index = args.indexOf("--root");
  if (index < 0 || typeof args[index + 1] !== "string" || args.indexOf("--root", index + 1) >= 0) throw new Error("PRODUCTION_OUTBOX_ROOT_REQUIRED");
  try { return fs.realpathSync(args[index + 1]); } catch { throw new Error("PRODUCTION_OUTBOX_ROOT_UNRESOLVED"); }
}
// The durable state the run touched, by its bytes. Owner and epoch come from the
// state as it stood before the command, so the receipt names what was dispatched
// rather than whatever a concurrent owner change left behind; the seal is read
// after, because sealing is what the run may have done.
function outboxState(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root, "outbox.json"), "utf8")); }
  catch { throw new Error("PRODUCTION_OUTBOX_NOT_INITIALIZED"); }
}
function outboxStateHash(root) {
  return createHash("sha256").update(fs.readFileSync(path.join(root, "outbox.json"))).digest("hex");
}
export async function productionNotificationBridge({ stage, args, expectedRoot = null, verifySelection = null, verifyTuple = verifyExactTuple, fetch = globalThis.fetch }) {
  if (!Array.isArray(args) || !NOTIFICATION_COMMANDS.includes(args[0])) throw new Error("PRODUCTION_NOTIFICATION_COMMAND_REQUIRED");
  if (args.some((value) => FIXTURE_FLAGS.includes(value))) throw new Error("PRODUCTION_TRANSPORT_REQUIRED");
  if (args[0] === "wake" && !args.includes("--transport")) throw new Error("PRODUCTION_TRANSPORT_REQUIRED");
  if (verifySelection !== null && typeof verifySelection !== "function") throw new Error("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
  if (typeof verifyTuple !== "function") throw new Error("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
  if (typeof fetch !== "function") throw new Error("PRODUCTION_TRANSPORT_REQUIRED");
  const outboxRoot = notificationOutboxRoot(args);
  if (expectedRoot !== null && path.resolve(expectedRoot) !== outboxRoot && fs.realpathSync(expectedRoot) !== outboxRoot) throw new Error("PRODUCTION_OUTBOX_ROOT_MISMATCH");
  const before = outboxState(outboxRoot);
  const stateBefore = outboxStateHash(outboxRoot);
  // An ordinary checkout has no generated selector, so it refuses here, before
  // any credential is read: only a qualified implementation can deliver.
  if (verifySelection === null) ({ verifySelection } = await defaultSelection({ executeSelection: null, verifySelection: null }));
  const selection = await verifySelection(stage);
  const manifest = JSON.parse(fs.readFileSync(selection.manifestFile, "utf8"));
  const binding = verifyTuple({ tuple: manifest.localMaintenanceTuple, applicationRoot: selection.app.checkout, implementationRoot: ROOT, runtimeRoot: path.join(selection.directory, "runtime") });
  const outcome = await maintenanceCLI(args, { fetch });
  const outbox = { root: outboxRoot, owner: before.owner, epoch: before.epoch,
    transportMode: outboxState(outboxRoot).transportMode ?? null, stateBefore, stateAfter: outboxStateHash(outboxRoot) };
  return { binding, outbox, outcome, mode: "PRODUCTION_NOTIFICATION", authority: "NONE", enabled: false, operationalCredit: "NONE" };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [flag, stage, ...rest] = process.argv.slice(2);
    if (!stage || !["--stage", "--notification-stage"].includes(flag)) throw new Error("EXACT_STAGE_REQUIRED");
    if (flag === "--stage") console.log(JSON.stringify(await simulatedMaintenanceBridge({ stage, args: rest })));
    else {
      // `--expect-root` is how the scheduled wrapper states which outbox it means;
      // without it the run still names the one it dispatched, but only afterwards.
      const pinned = rest[0] === "--expect-root";
      if (pinned && typeof rest[1] !== "string") throw new Error("PRODUCTION_OUTBOX_ROOT_REQUIRED");
      console.log(JSON.stringify(await productionNotificationBridge({
        stage, args: pinned ? rest.slice(2) : rest, expectedRoot: pinned ? rest[1] : null,
      })));
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
