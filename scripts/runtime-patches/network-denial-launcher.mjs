#!/usr/bin/env node
/**
 * Launch one command inside an independently enforced macOS network-denial
 * sandbox. This is a qualification boundary, not a JavaScript transport seam.
 *
 * Exit 78 means the boundary was unavailable or could not be proven; callers
 * must treat that result as unresolved and must not launch the candidate.
 */
import fs from "node:fs";
import crypto from "node:crypto";
import os from "node:os";
import net from "node:net";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const UNRESOLVED_EXIT = 78;
const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
const PROFILE = "(version 1)(allow default)(deny network*)";
const PROFILE_HASH = crypto.createHash("sha256").update(PROFILE).digest("hex");
const DENIAL_CODES = new Set([
  "EACCES", "EAFNOSUPPORT", "EHOSTUNREACH", "ENETUNREACH", "EPERM",
]);

function fail(message) {
  const error = new Error("network-denial-launcher: " + message);
  error.code = "NETWORK_DENIAL_LAUNCHER";
  throw error;
}

function valueAfter(args, flag, required = true) {
  const index = args.indexOf(flag);
  if (index < 0) return null;
  const value = args[index + 1];
  if (required && (!value || value === "--")) fail(`${flag} requires a value`);
  return value || null;
}

function parseArguments(argv) {
  const separator = argv.indexOf("--");
  if (separator < 0 || separator === argv.length - 1) {
    fail("usage: --candidate DIR --entry FILE [--log FILE] [--cwd DIR] -- COMMAND [ARGS...]");
  }
  const options = argv.slice(0, separator);
  const command = argv[separator + 1];
  const commandArgs = argv.slice(separator + 2);
  return {
    candidate: valueAfter(options, "--candidate"),
    entry: valueAfter(options, "--entry"),
    cwd: valueAfter(options, "--cwd"),
    log: valueAfter(options, "--log"),
    stdout: valueAfter(options, "--stdout"),
    stderr: valueAfter(options, "--stderr"),
    command,
    commandArgs,
  };
}

function realDirectory(directory, label) {
  if (!directory) fail(`${label} is required`);
  const resolved = path.resolve(directory);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    fail(`${label} must be a directory`);
  }
  const real = fs.realpathSync(resolved);
  if (real !== resolved) fail(`${label} must not be a symlink`);
  return real;
}

function realFile(file, label) {
  const resolved = path.resolve(file);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) fail(`${label} must be a file`);
  const real = fs.realpathSync(resolved);
  if (real !== resolved) fail(`${label} must not be a symlink`);
  return real;
}

function within(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative));
}

function validateOutputDestination(file, candidateRoot, label) {
  const resolved = path.resolve(file);
  let current = resolved;
  const missing = [];
  for (;;) {
    try {
      fs.lstatSync(current);
      break;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      missing.unshift(path.basename(current));
      current = path.dirname(current);
    }
  }
  // Resolve the existing ancestor before appending not-yet-created components.
  // lstat also detects dangling symlinks, whose realpath fails closed.
  const canonical = path.join(fs.realpathSync(current), ...missing);
  if (within(candidateRoot, resolved) || within(candidateRoot, canonical)) {
    fail(`${label} must be outside --candidate: ${resolved}`);
  }
  if (!missing.length) fail(`${label} already exists: ${resolved}`);
  if (!fs.statSync(current).isDirectory()) fail(`${label} parent must be a directory`);
  return canonical;
}

function prepareOutputs(candidateRoot, log, stdout, stderr) {
  const supplied = [log, stdout, stderr];
  const labels = ["--log", "--stdout", "--stderr"];
  // No mutation until every explicit destination and default base is validated.
  const destinations = supplied.map((file, index) => file == null ? null
    : validateOutputDestination(file, candidateRoot, labels[index]));
  const needsDefaults = destinations.includes(null);
  let runDirectory;
  if (needsDefaults) {
    const temporaryRoot = fs.realpathSync(os.tmpdir());
    if (within(candidateRoot, temporaryRoot)) fail("default output directory must be outside --candidate");
    runDirectory = path.join(temporaryRoot, `network-denial-output-${crypto.randomUUID()}`);
    const names = ["network-denial.jsonl", "network-denial.stdout", "network-denial.stderr"];
    for (let index = 0; index < destinations.length; index++) {
      destinations[index] ??= validateOutputDestination(path.join(runDirectory, names[index]), candidateRoot, labels[index]);
    }
  }
  if (new Set(destinations).size !== destinations.length) fail("output destinations must be distinct");
  for (const destination of destinations) {
    if (destinations.some((other) => other !== destination && within(other, destination))) {
      fail("output destinations must not be ancestors of one another");
    }
  }
  // Exclusive allocation: a concurrent run can never reuse this directory.
  if (runDirectory) fs.mkdirSync(runDirectory, { mode: 0o700 });
  for (const destination of destinations) fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  return destinations;
}

function cleanEnvironment() {
  const environment = { ...process.env };
  const removed = [];
  for (const name of ["ADMISSION_NETWORK_LOG", "NODE_OPTIONS"]) {
    if (Object.hasOwn(environment, name)) removed.push(name);
    delete environment[name];
  }
  return { environment, removed };
}

function preflightScript(port) {
  return `import net from "node:net";
const socket = net.createConnection({host: "127.0.0.1", port: ${port}});
let finished = false;
function done(code, detail) {
  if (finished) return;
  finished = true;
  if (detail) console.error(JSON.stringify(detail));
  socket.destroy();
  process.exit(code);
}
socket.once("connect", () => done(11, {type: "NETWORK_BOUNDARY_BYPASS", code: "CONNECTED"}));
socket.once("error", (error) => done(${JSON.stringify([...DENIAL_CODES])}.includes(error.code) ? 0 : 12,
  {type: "NETWORK_PREFLIGHT_ERROR", code: error.code || null, message: error.message}));
setTimeout(() => done(13, {type: "NETWORK_PREFLIGHT_TIMEOUT"}), 3000);`;
}

function runPreflight(environment, server) {
  if (process.platform !== "darwin" || !fs.existsSync(SANDBOX_EXEC)) {
    return { available: false, reason: "SANDBOX_EXEC_UNAVAILABLE", status: null, signal: null, stdout: "", stderr: "" };
  }
  const result = spawnSync(SANDBOX_EXEC, ["-p", PROFILE, process.execPath,
    "--input-type=module", "--eval", preflightScript(server.address().port)], {
    env: environment,
    encoding: "utf8",
    timeout: 5000,
  });
  const available = result.status === 0 && !result.error;
  return {
    available,
    reason: available ? "NETWORK_DENIAL_PROVEN" : "SANDBOX_PREFLIGHT_FAILED",
    status: result.status,
    signal: result.signal,
    error: result.error?.message || null,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
  };
}

function writeJsonLine(file, record) {
  fs.appendFileSync(file, JSON.stringify(record) + "\n", { mode: 0o600 });
}

export async function launchNetworkDenied({
  candidate,
  entry,
  cwd,
  log,
  stdout,
  stderr,
  command,
  commandArgs = [],
} = {}) {
  if (!command) fail("command is required");
  if (!Array.isArray(commandArgs) || commandArgs.some((argument) => typeof argument !== "string")) {
    fail("command arguments must be strings");
  }
  const candidateRoot = realDirectory(candidate, "--candidate");
  const entryPath = realFile(entry, "--entry");
  if (!within(candidateRoot, entryPath)) fail("--entry must be inside --candidate");
  const workingDirectory = realDirectory(cwd || candidateRoot, "--cwd");
  const commandPath = command.startsWith("/") ? realFile(command, "command") : command;
  if (!commandArgs.some((argument) => path.resolve(workingDirectory, argument) === entryPath)) {
    fail("command arguments must include the exact candidate entry");
  }
  if (commandPath && commandPath.startsWith("/") && !within(candidateRoot, commandPath)) {
    // Tooling such as the host Node binary is permitted; the candidate and cwd
    // remain the binding recorded in the qualification evidence.
  }
  const [logPath, stdoutPath, stderrPath] = prepareOutputs(candidateRoot, log, stdout, stderr);
  const { environment, removed } = cleanEnvironment();
  const events = {
    schemaVersion: 1,
    type: "network-denial-launch",
    mechanism: "macOS sandbox-exec",
    profile: PROFILE,
    profileHash: PROFILE_HASH,
    candidateRoot,
    entry: entryPath,
    cwd: workingDirectory,
    command: [command, ...commandArgs],
    removedEnvironment: removed,
  };
  const server = net.createServer((socket) => socket.destroy());
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen({host: "127.0.0.1", port: 0}, resolve);
  });
  const preflight = runPreflight(environment, server);
  events.preflight = preflight;
  writeJsonLine(logPath, events);
  if (!preflight.available) {
    server.close();
    return { exitCode: UNRESOLVED_EXIT, boundary: preflight, logPath, stdoutPath, stderrPath };
  }
  const output = fs.openSync(stdoutPath, "w", 0o600);
  const errorOutput = fs.openSync(stderrPath, "w", 0o600);
  const child = spawn(SANDBOX_EXEC, ["-p", PROFILE, command, ...commandArgs], {
    cwd: workingDirectory,
    env: environment,
    stdio: ["ignore", output, errorOutput],
  });
  const result = await new Promise((resolve) => {
    child.once("error", (error) => resolve({error: error.message, code: null, signal: null}));
    child.once("exit", (code, signal) => resolve({error: null, code, signal}));
  });
  fs.closeSync(output);
  fs.closeSync(errorOutput);
  server.close();
  writeJsonLine(logPath, {
    type: "network-denial-exit",
    ...result,
    stdoutPath,
    stderrPath,
  });
  const exitCode = result.error ? UNRESOLVED_EXIT : result.code ?? 128;
  return { exitCode, boundary: preflight, result, logPath, stdoutPath, stderrPath };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await launchNetworkDenied(parseArguments(process.argv.slice(2)));
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.exitCode;
  } catch (error) {
    console.error(error.message);
    process.exitCode = UNRESOLVED_EXIT;
  }
}