// Launcher for the anchor's capturing child.
//
// This is the piece that actually starts a process which reaches the network, so it is where
// "the capture was accounted for" has to be made true rather than assumed. Three things are
// arranged here and nowhere else:
//
//   1. the accounting preload is injected with `--import`, so the transports are wrapped before
//      the child's entry module is evaluated;
//   2. the child is required to leave a proof that the install happened, and a capture with no
//      proof is refused even if it appears to have succeeded;
//   3. the ledger's own admission does the refusing when the grant runs out, and the capture's
//      own start allowance (`maximumStarts`, G3) is refused in the child before the start is
//      admitted — this file can lower what a capture may spend but never raise the real ceiling.
//
// It performs no acquisition itself and holds no credentials. The entry it launches is the
// candidate runtime's `run.mjs` in production; qualification launches a workload that makes real
// loopback requests, which exercises this file's own path rather than a stand-in for it.
import { spawn } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PILOT_ANCHOR_CAMPAIGN, ACCOUNTING_PROOF_VARIABLE, MAXIMUM_STARTS_VARIABLE, capLockPath, capRefusalPath, parseAnchorMaximumStarts }
  from "./freshness-pilot-anchor-build.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ACCOUNTING_PRELOAD = path.join(HERE, "freshness-anchor-accounting-preload.mjs");
const fail = (code, detail) => {
  throw Object.assign(new TypeError("anchor launcher: " + code + (detail ? ": " + detail : "")), { code });
};

/**
 * The accounting module the child installs. The runtime bundles its own copy, and using that one
 * rather than the repo's keeps the child counting with the same bytes it was qualified against.
 */
export function resolveChildAccountingModule(runtimeRoot) {
  const candidate = path.join(path.resolve(runtimeRoot), "lib/acquisition-grant-ledger.mjs");
  if (!fs.existsSync(candidate) || !fs.lstatSync(candidate).isFile()) {
    fail("ANCHOR_ACCOUNTING_MODULE_UNRESOLVED", candidate);
  }
  return candidate;
}

/**
 * Assemble the child's environment. Separated from the spawn so a caller can inspect exactly
 * what the child will be given — including that the preload is present and that no inherited
 * `NODE_OPTIONS` can displace it.
 */
export function anchorChildEnvironment({
  runtimeRoot, stateRoot, ledgerPath, proofPath, campaign = PILOT_ANCHOR_CAMPAIGN,
  watcherEnvironment = {}, inherited = process.env, maximumStarts, preloadByArgument = false,
}) {
  if (typeof ledgerPath !== "string" || !ledgerPath) fail("ANCHOR_LEDGER_PATH_REQUIRED");
  let allowance;
  try { allowance = parseAnchorMaximumStarts(Number.isSafeInteger(maximumStarts) ? maximumStarts : NaN); }
  catch { fail("ANCHOR_MAXIMUM_STARTS_INVALID", String(maximumStarts)); }
  if (typeof proofPath !== "string" || !proofPath) fail("ANCHOR_ACCOUNTING_PROOF_PATH_REQUIRED");
  if (typeof stateRoot !== "string" || !stateRoot) fail("ANCHOR_STATE_ROOT_REQUIRED");
  const accountingModule = resolveChildAccountingModule(runtimeRoot);
  // An inherited NODE_OPTIONS could carry its own `--import`, and ours must still be the one that
  // runs: appending keeps any operator setting while guaranteeing the preload is applied.
  const inheritedOptions = typeof inherited.NODE_OPTIONS === "string" ? inherited.NODE_OPTIONS.trim() : "";
  const preloadOption = `--import ${JSON.stringify(ACCOUNTING_PRELOAD)}`;
  // `preloadByArgument` puts the preload in the child's argv instead (`launchAnchorCapture`), for a
  // boundary that strips NODE_OPTIONS (the network-denial launcher). The entry process is then
  // still accounted and capped; a `node` grandchild would not inherit it, which production avoids
  // by keeping NODE_OPTIONS.
  const nodeOptions = preloadByArgument ? inheritedOptions : `${inheritedOptions ? inheritedOptions + " " : ""}${preloadOption}`;
  const environment = {
    ...inherited,
    ...watcherEnvironment,
    WATCHER_STATE_DIR: stateRoot,
    CC_ACQUISITION_LEDGER: ledgerPath,
    CATALYST_ANCHOR_ACCOUNTING_MODULE: accountingModule,
    CATALYST_ANCHOR_CAMPAIGN: campaign,
    [ACCOUNTING_PROOF_VARIABLE]: proofPath,
    [MAXIMUM_STARTS_VARIABLE]: String(allowance),
    NODE_OPTIONS: nodeOptions,
  };
  if (!nodeOptions) delete environment.NODE_OPTIONS;
  return environment;
}

/**
 * Read back the proof the preload left. Absence is a refusal, not a warning: a child that ran
 * without accounting and fetched nothing is indistinguishable, from the ledger alone, from one
 * that ran without accounting and fetched everything.
 */
export function readAccountingProof(proofPath) {
  if (!fs.existsSync(proofPath)) fail("ANCHOR_ACCOUNTING_PROOF_ABSENT", proofPath);
  let proof;
  try { proof = JSON.parse(fs.readFileSync(proofPath, "utf8")); }
  catch { return fail("ANCHOR_ACCOUNTING_PROOF_INVALID", proofPath); }
  if (proof?.type !== "anchor-child-accounting-proof" || !Number.isSafeInteger(proof.pid)) {
    fail("ANCHOR_ACCOUNTING_PROOF_INVALID", proofPath);
  }
  // The allowance the child enforced, and every start it refused for it.
  const refusals = capRefusalPath(proofPath);
  const capRefusals = fs.existsSync(refusals)
    ? fs.readFileSync(refusals, "utf8").split("\n").filter(Boolean).map((line) => {
      try { return JSON.parse(line); } catch { return fail("ANCHOR_ACCOUNTING_PROOF_INVALID", refusals); }
    })
    : [];
  return { ...proof, capRefusals };
}

/**
 * Launch one capturing child and wait for it.
 *
 * The proof is read **after** the child exits and before the result is returned, so every caller
 * gets a result that already carries evidence the transports were wrapped. `renewPilotAnchor`
 * then proves the ledger actually grew; the two checks answer different questions and both are
 * needed — the proof says accounting was installed, the ledger says it counted.
 */

// Confined original-startup TEST channel only. No callback, caller-selected workload, retry or permission response.
function launchOriginalStartupChild({ request, runtimeRoot, stateRoot, ledgerPath, proofPath, entry, env, cwd, nodeArgs, execPath,
  commandPrefix, preloadByArgument, maximumStarts }) {
  if (!request || request.domain !== "ORIGINAL_FAILED_STARTUP_TEST_ONLY" || request.schemaVersion !== 1
    || request.runtimeRoot !== runtimeRoot || request.stateRoot !== stateRoot || request.ledgerPath !== ledgerPath
    || request.proofPath !== proofPath || entry !== path.join(runtimeRoot, "run.mjs") || cwd !== runtimeRoot
    || !preloadByArgument || commandPrefix.length || maximumStarts !== 4 || env.NODE_OPTIONS)
    fail("ORIGINAL_STARTUP_LAUNCH_REFUSED");
  const encoded = JSON.stringify(request);
  if (Buffer.byteLength(encoded) > 4096) fail("ORIGINAL_STARTUP_LAUNCH_REFUSED");
  env.CC_K1_ORIGINAL_STARTUP_TEST = encoded;
  return new Promise(resolve => {
    const child = spawn(execPath, nodeArgs, { cwd, env, stdio: ["ignore", "pipe", "pipe", "ipc"] });
    let stdout = "", stderr = "", outputBytes = 0, count = 0, frame = null, protocolError = null;
    let timedOut = false, settled = false, cleanupTimer = null;
    const settle = value => {
      if (settled) return; settled = true; clearTimeout(timer); clearTimeout(cleanupTimer);
      resolve({ ...value, stdout, stderr, pid: child.pid, timedOut, startupFrame: frame,
        startupFrameCount: count, startupProtocolError: protocolError });
    };
    const stop = reason => {
      protocolError ??= reason;
      child.kill("SIGKILL");
      cleanupTimer ??= setTimeout(() => settle({ status: null, signal: null, proof: null,
        proofError: "ORIGINAL_STARTUP_TERMINAL_UNKNOWN", settlementUnknown: true }), 2000);
    };
    const timer = setTimeout(() => { timedOut = true; stop("ORIGINAL_STARTUP_TIMEOUT"); }, 30_000);
    for (const [stream, name] of [[child.stdout, "stdout"], [child.stderr, "stderr"]]) stream.on("data", chunk => {
      outputBytes += Buffer.byteLength(chunk);
      if (outputBytes > 4096) { stop("ORIGINAL_STARTUP_OUTPUT_LIMIT"); return; }
      if (name === "stdout") stdout += chunk; else stderr += chunk;
    });
    child.on("message", (message, handle) => {
      count++;
      let bytes = Infinity;
      try { bytes = Buffer.byteLength(JSON.stringify(message)); } catch { /* Refuse an unencodable frame. */ }
      if (handle || count !== 1 || bytes > 4096) { handle?.destroy?.(); stop("ORIGINAL_STARTUP_FRAME_REFUSED"); return; }
      frame = message;
    });
    child.on("error", () => stop("ORIGINAL_STARTUP_SPAWN_FAILED"));
    child.on("close", (status, signal) => {
      if (settled) return;
      let proof = null, proofError = null;
      try { proof = readAccountingProof(proofPath); } catch (error) { proofError = error?.code || "ANCHOR_ACCOUNTING_PROOF_ABSENT"; }
      settle({ status, signal, proof, proofError, settlementUnknown: false });
    });
  });
}

// Separate fixed FULL TEST exchange; preserves the terminal-only failed-startup protocol above.
async function launchOriginalFullChild({ request, runtimeRoot, stateRoot, ledgerPath, proofPath, entry, env, cwd, nodeArgs,
  execPath, commandPrefix, preloadByArgument, maximumStarts, timeoutMs, production = false, windowZero = false }) {
  if (!request || request.schemaVersion !== 1 || request.domain !== (production ? "ORIGINAL_FULL_PRODUCTION_OBSERVATION_V1" : "ORIGINAL_FULL_DIAGNOSTIC_TEST_ONLY")
    || request.runtimeRoot !== runtimeRoot || request.stateRoot !== stateRoot || request.ledgerPath !== ledgerPath
    || request.proofPath !== proofPath || entry !== path.join(runtimeRoot, "run.mjs") || cwd !== runtimeRoot
    || !preloadByArgument || commandPrefix.length || maximumStarts !== 4 || env.NODE_OPTIONS
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 600000) fail("ORIGINAL_FULL_LAUNCH_REFUSED");
  const encoded = JSON.stringify(request);
  if (Buffer.byteLength(encoded) > 4096) fail("ORIGINAL_FULL_LAUNCH_REFUSED");
  const owner = windowZero ? await import("./freshness-pilot-window-zero-anchor.mjs") : await import("./freshness-pilot-day-state.mjs");
  if (production) {
    if (execPath !== process.execPath || Object.keys(env).some(key => /(?:CC_CURRENT884|CC_PROSPECTIVE_FULL_TEST|CC_K1_ORIGINAL_.*TEST|CC_ANCHOR_PAGE)/.test(key))) fail("ORIGINAL_PRODUCTION_FULL_LAUNCH_REFUSED");
    const childClaim = await owner.revalidatePilotK1OriginalFullProductionLaunch(request);
    env.CC_K1_ORIGINAL_FULL_PRODUCTION = encoded;
    if (windowZero) env.CC_K1_WINDOW_ZERO_ANCHOR_CLAIM = childClaim;
  } else { owner.assertPilotK1OriginalFullLaunch(request); env.CC_K1_ORIGINAL_FULL_TEST = encoded; }
  const pauseType = production ? "K1_ORIGINAL_FULL_RETENTION_PAUSE_PRODUCTION" : "K1_ORIGINAL_FULL_RETENTION_PAUSE_TEST";
  const ackType = production ? "K1_ORIGINAL_FULL_RETENTION_OBSERVED_PRODUCTION" : "K1_ORIGINAL_FULL_RETENTION_OBSERVED_TEST";
  const terminalType = production ? "K1_ORIGINAL_FULL_OBSERVATION_PRODUCTION" : "K1_ORIGINAL_FULL_DIAGNOSTIC_TEST";
  return new Promise(resolve => {
    if (production) owner.assertPilotK1OriginalFullProductionLaunch(request);
    const child = spawn(execPath, nodeArgs, { cwd, env, stdio: ["ignore", "pipe", "pipe", "ipc"] });
    let stdout = "", stderr = "", outputBytes = 0, pauseCount = 0, frameCount = 0, frame = null;
    let protocolError = null, timedOut = false, settled = false, killed = false, cleanupTimer = null, unqualifiedTerminal = null;
    let phase = "WAITING_PAUSE", ackSent = false, pauseTask = null, pauseFinished = false, closed = false, spawnFailed = false;
    const settle = value => {
      if (settled) return; settled = true; clearTimeout(timer); clearTimeout(cleanupTimer);
      resolve({ ...value, stdout, stderr, pid: child.pid, timedOut, spawnFailed, fullFrame: frame,
        fullPauseCount: pauseCount, fullFrameCount: frameCount, fullProtocolError: protocolError, unqualifiedTerminal });
    };
    // Failed IPC is private evidence only. It never becomes an accepted terminal frame.
    const retainRejectedTerminal = (message, reason) => {
      const file = proofPath + ".full-unqualified-terminal.json";
      const bytes = Buffer.from(JSON.stringify({ schemaVersion: 1, type: "ORIGINAL_FULL_REJECTED_TERMINAL_TEST_ONLY",
        qualification: "UNQUALIFIED_REJECTED_NOT_EXECUTION_PROOF", reason, message,
        executionAuthority: false, captureAllowed: false, counted: false }) + "\n");
      let fd;
      try {
        fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
        const safe = () => { const s = fs.fstatSync(fd); if (!s.isFile() || s.nlink !== 1 || s.uid !== process.getuid() || (s.mode & 0o777) !== 0o600) throw new Error("PRIVATE_DIAGNOSTIC_REFUSED"); };
        safe();
        for (let offset = 0; offset < bytes.length;) { const count = fs.writeSync(fd, bytes, offset, bytes.length - offset);
          if (!Number.isSafeInteger(count) || count < 1) throw new Error("PRIVATE_DIAGNOSTIC_REFUSED"); offset += count; }
        fs.fsyncSync(fd); safe();
        unqualifiedTerminal = Object.freeze({ path: file, bytes: bytes.length,
          sha256: crypto.createHash("sha256").update(bytes).digest("hex"), qualification: "UNQUALIFIED_REJECTED_NOT_EXECUTION_PROOF" });
      } catch { unqualifiedTerminal = Object.freeze({ retained: false, qualification: "UNQUALIFIED_REJECTED_NOT_EXECUTION_PROOF" }); }
      finally { if (fd !== undefined) { try { fs.closeSync(fd); } catch { unqualifiedTerminal = Object.freeze({ retained: false, qualification: "UNQUALIFIED_REJECTED_NOT_EXECUTION_PROOF" }); } } }
    };
    const stop = reason => {
      protocolError ??= reason;
      if (!killed && !closed) { killed = true; child.kill("SIGKILL"); }
      cleanupTimer ??= setTimeout(() => settle({ status: null, signal: null, proof: null,
        proofError: "ORIGINAL_FULL_TERMINAL_UNKNOWN", settlementUnknown: true }), 2000);
    };
    const timer = setTimeout(() => { timedOut = true; stop("ORIGINAL_FULL_TIMEOUT"); }, timeoutMs);
    for (const [stream, name] of [[child.stdout, "stdout"], [child.stderr, "stderr"]]) stream.on("data", chunk => {
      outputBytes += Buffer.byteLength(chunk);
      if (outputBytes > 1024 * 1024) { stop("ORIGINAL_FULL_OUTPUT_LIMIT"); return; }
      if (name === "stdout") stdout += chunk; else stderr += chunk;
    });
    child.on("message", (message, handle) => {
      let bytes = Infinity;
      try { bytes = Buffer.byteLength(JSON.stringify(message)); } catch { /* Unencodable input refuses. */ }
      if (handle || settled || closed || protocolError || bytes > 4 * 1024 * 1024) {
        handle?.destroy?.(); if (!settled) stop("ORIGINAL_FULL_FRAME_REFUSED"); return;
      }
      if (message?.type === pauseType) {
        pauseCount++;
        if (phase !== "WAITING_PAUSE" || pauseCount !== 1 || bytes > (production ? 2 * 1024 * 1024 : 4096)) { stop("ORIGINAL_FULL_PAUSE_REFUSED"); return; }
        phase = "OBSERVING";
        pauseTask = owner.observePilotK1OriginalFullRetention(request, message, child.pid).then(() => {
          pauseFinished = true;
          if (closed || settled || protocolError) return;
          if (production) owner.assertPilotK1OriginalFullProductionRetentionAck(request);
          phase = "OBSERVED";
          const ack = { schemaVersion: 1, type: ackType, nonce: request.nonce, attemptId: message.attemptId };
          child.send(ack, error => { if (error) stop("ORIGINAL_FULL_ACK_FAILED"); else ackSent = true; });
        }).catch(() => { pauseFinished = true; stop("ORIGINAL_FULL_OBSERVATION_REFUSED"); });
      } else if (message?.type === terminalType) {
        frameCount++;
        if (phase !== "OBSERVED" || !ackSent || !pauseFinished || frameCount !== 1 || message.nonce !== request.nonce
          || message.pid !== child.pid || message.ppid !== process.pid) {
          if (frameCount === 1) retainRejectedTerminal(message, "ORIGINAL_FULL_TERMINAL_REFUSED");
          stop("ORIGINAL_FULL_TERMINAL_REFUSED"); return; }
        frame = message; phase = "TERMINAL";
      } else stop("ORIGINAL_FULL_FRAME_REFUSED");
    });
    child.on("error", () => { spawnFailed = true; stop("ORIGINAL_FULL_SPAWN_FAILED"); });
    child.on("close", async (status, signal) => {
      closed = true;
      if (settled) return;
      if (pauseTask) await pauseTask;
      if (settled) return;
      let proof = null, proofError = null;
      try { proof = readAccountingProof(proofPath); } catch (error) { proofError = error?.code || "ANCHOR_ACCOUNTING_PROOF_ABSENT"; }
      if (phase !== "TERMINAL") protocolError ??= "ORIGINAL_FULL_FRAME_MISSING";
      settle({ status, signal, proof, proofError, settlementUnknown: !pauseFinished });
    });
  });
}

export function launchAnchorCapture({
  runtimeRoot, stateRoot, ledgerPath, proofPath, entry, args = [],
  campaign = PILOT_ANCHOR_CAMPAIGN, watcherEnvironment = {}, cwd = runtimeRoot,
  timeoutMs = 600_000, execPath = process.execPath, inherited = process.env,
  maximumStarts, preloadByArgument = false, commandPrefix = [], originalStartupTest = null, originalFullTest = null, originalFullProduction = null,
  originalWindowZero = null,
}) {
  if (typeof entry !== "string" || !entry) fail("ANCHOR_CHILD_ENTRY_REQUIRED");
  if (fs.existsSync(proofPath) || fs.existsSync(capRefusalPath(proofPath)) || fs.existsSync(capLockPath(proofPath))) {
    fail("ANCHOR_ACCOUNTING_PROOF_EXISTS", proofPath);
  }
  if (!Array.isArray(commandPrefix) || commandPrefix.some((part) => typeof part !== "string" || !part)) fail("ANCHOR_COMMAND_PREFIX_INVALID");
  const env = anchorChildEnvironment({ runtimeRoot, stateRoot, ledgerPath, proofPath, campaign, watcherEnvironment, inherited,
    maximumStarts, preloadByArgument });
  // A qualification boundary (the network-denial launcher) may wrap the node command; the child it
  // runs is the same `node [--import preload] entry args`.
  const nodeArgs = preloadByArgument ? ["--import", ACCOUNTING_PRELOAD, entry, ...args] : [entry, ...args];
  delete env.CC_K1_ORIGINAL_STARTUP_TEST;
  delete env.CC_K1_ORIGINAL_FULL_TEST;
  delete env.CC_K1_ORIGINAL_FULL_PRODUCTION;
  delete env.CC_K1_WINDOW_ZERO_ANCHOR_CLAIM;
  if ([originalStartupTest, originalFullTest, originalFullProduction, originalWindowZero].filter(value => value !== null).length > 1) fail("ORIGINAL_FULL_LAUNCH_REFUSED");
  if (originalWindowZero !== null) return launchOriginalFullChild({ request: originalWindowZero, production: true, windowZero: true,
    runtimeRoot, stateRoot, ledgerPath, proofPath, entry, env, cwd, nodeArgs, execPath, commandPrefix, preloadByArgument, maximumStarts, timeoutMs });
  if (originalFullProduction !== null) return launchOriginalFullChild({ request: originalFullProduction, production: true, runtimeRoot, stateRoot, ledgerPath,
    proofPath, entry, env, cwd, nodeArgs, execPath, commandPrefix, preloadByArgument, maximumStarts, timeoutMs });
  if (originalFullTest !== null) return launchOriginalFullChild({ request: originalFullTest, runtimeRoot, stateRoot, ledgerPath,
    proofPath, entry, env, cwd, nodeArgs, execPath, commandPrefix, preloadByArgument, maximumStarts, timeoutMs });
  if (originalStartupTest !== null) return launchOriginalStartupChild({ request: originalStartupTest, runtimeRoot, stateRoot, ledgerPath,
    proofPath, entry, env, cwd, nodeArgs, execPath, commandPrefix, preloadByArgument, maximumStarts });
  const [command, ...commandArgs] = commandPrefix.length ? [...commandPrefix, execPath, ...nodeArgs] : [execPath, ...nodeArgs];
  return new Promise((resolve) => {
    const child = spawn(command, commandArgs, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "", timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, timeoutMs);
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ status: null, signal: null, stdout, stderr: String(error?.message || error),
        proof: null, proofError: "ANCHOR_CHILD_SPAWN_FAILED", spawnFailed: true });
    });
    child.on("close", (status, signal) => {
      clearTimeout(timer);
      // The proof is read even when the child failed: an interrupted capture still consumed
      // whatever it had already been admitted for, and that has to be visible.
      let proof = null, proofError = null;
      try { proof = readAccountingProof(proofPath); }
      catch (error) { proofError = error?.code || "ANCHOR_ACCOUNTING_PROOF_ABSENT"; }
      resolve({ status, signal, timedOut, stdout, stderr, proof, proofError, pid: child.pid });
    });
  });
}

/**
 * The capture step `renewPilotAnchor` expects: launches the child and refuses a run whose
 * accounting cannot be proven, so an unaccounted capture never reaches the metering check with
 * an ambiguous zero.
 */
export function anchorCaptureAttempt(options) {
  return async () => {
    const result = await launchAnchorCapture(options);
    if (result.proofError) {
      // Appended, never substituted: the child's own stderr is usually the real explanation, and
      // overwriting it with "did not install accounting" asserted a cause that may be wrong.
      const detail = result.proofError === "ANCHOR_CHILD_SPAWN_FAILED"
        ? "the capturing child could not be started, so nothing was captured or counted"
        : result.proofError === "ANCHOR_ACCOUNTING_PROOF_ABSENT"
          ? "the capturing child left no proof that acquisition accounting was installed"
          : "the capturing child's accounting proof could not be read";
      return { status: result.status === 0 ? 70 : (result.status ?? 70), signal: result.signal,
        stdout: result.stdout, proof: null, proofError: result.proofError,
        stderr: [String(result.stderr || "").trim(), `${result.proofError}: ${detail}`].filter(Boolean).join("\n") };
    }
    return result;
  };
}
