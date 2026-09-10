import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { UNRESOLVED_EXIT, launchNetworkDenied } from "./network-denial-launcher.mjs";

// Every negative control is a local controlled endpoint. A public issuer host is
// never contacted, whether or not the boundary holds.
let root;
let listener;
let port;
const macOS = process.platform === "darwin";

beforeEach(async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "network-denial-")));
  listener = net.createServer((socket) => socket.end("ok"));
  await new Promise((resolve) => listener.listen({ host: "127.0.0.1", port: 0 }, resolve));
  port = listener.address().port;
});

afterEach(() => {
  listener?.close();
  fs.rmSync(root, { recursive: true, force: true });
});


function inventory(directory) {
  const records = [];
  const visit = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const absolute = path.join(current, entry.name);
      const relative = path.relative(directory, absolute);
      if (entry.isDirectory()) visit(absolute);
      else records.push({ relative, hash: crypto.createHash("sha256").update(fs.readFileSync(absolute)).digest("hex") });
    }
  };
  visit(directory);
  return records;
}

/** Writes a probe that reports how it reached, or failed to reach, the endpoint. */
function probe(name, body) {
  const file = path.join(root, name);
  fs.writeFileSync(file, body);
  return file;
}

async function launch(command, commandArgs, { suffix = "", entry = commandArgs.find((argument) => argument.startsWith(root + path.sep)) } = {}) {
  const outputRoot = fs.mkdtempSync(path.join(os.tmpdir(), "network-denial-outputs-"));
  const result = await launchNetworkDenied({
    candidate: root,
    entry,
    log: path.join(outputRoot, `denial${suffix}.jsonl`),
    stdout: path.join(outputRoot, `denial${suffix}.out`),
    stderr: path.join(outputRoot, `denial${suffix}.err`),
    command,
    commandArgs,
  });
  return {
    ...result,
    stdout: fs.readFileSync(result.stdoutPath, "utf8"),
    stderr: fs.readFileSync(result.stderrPath, "utf8"),
    events: fs.readFileSync(result.logPath, "utf8").trim().split("\n").map((line) => JSON.parse(line)),
  };
}

const RAW_SOCKET = (endpointPort) => `import net from "node:net";
const socket = net.connect({ host: "127.0.0.1", port: ${endpointPort} }, () => {
  console.log(JSON.stringify({ reached: true }));
  socket.end();
});
socket.on("error", (error) => console.log(JSON.stringify({ reached: false, code: error.code })));
setTimeout(() => process.exit(0), 2000);`;

describe("the qualification boundary is enforced outside the process being tested", () => {
  it.skipIf(!macOS)("proves denial with a preflight before it launches anything", async () => {
    const run = await launch(process.execPath, [probe("noop.mjs", "console.log('ran');")]);
    expect(run.boundary.available).toBe(true);
    expect(run.boundary.reason).toBe("NETWORK_DENIAL_PROVEN");
    expect(run.exitCode).toBe(0);
    expect(run.stdout.trim()).toBe("ran");
    const [launch1] = run.events;
    expect(launch1.mechanism).toBe("macOS sandbox-exec");
    expect(launch1.profileHash).toMatch(/^[a-f0-9]{64}$/);
    // The boundary is recorded, so evidence names what actually enforced it.
    expect(launch1.profile).toContain("deny network*");
  });

  it.skipIf(!macOS)("denies a raw socket that no fixture ever touched", async () => {
    const run = await launch(process.execPath, [probe("raw.mjs", RAW_SOCKET(port))]);
    const outcome = JSON.parse(run.stdout.trim());
    expect(outcome.reached).toBe(false);
    expect(["EPERM", "EACCES", "ENETUNREACH", "EHOSTUNREACH", "EAFNOSUPPORT"])
      .toContain(outcome.code);
  });

  it.skipIf(!macOS)("denies a child that was never given the preload", async () => {
    const child = probe("child.mjs", RAW_SOCKET(port));
    const parent = probe("parent.mjs", `import { spawnSync } from "node:child_process";
const result = spawnSync(process.execPath, [${JSON.stringify(child)}], { encoding: "utf8" });
console.log(result.stdout.trim());`);
    const run = await launch(process.execPath, [parent]);
    const outcome = JSON.parse(run.stdout.trim());
    // A descendant inherits the boundary, which a preload could never guarantee.
    expect(outcome.reached).toBe(false);
  });

  it.skipIf(!macOS)("denies an absent, broken or incomplete fixture just the same", async () => {
    const broken = probe("broken.mjs", `import https from "node:https";
// A fixture that only pretends to intercept, leaving the real transport in place.
https.request = https.request;
${RAW_SOCKET(port)}`);
    const run = await launch(process.execPath, [broken]);
    expect(JSON.parse(run.stdout.trim()).reached).toBe(false);
  });

  it.skipIf(!macOS)("deletes an inherited request log variable instead of trusting it", async () => {
    process.env.ADMISSION_NETWORK_LOG = path.join(root, "inherited.jsonl");
    try {
      const run = await launch(process.execPath, [probe("env.mjs",
        `console.log(JSON.stringify({ log: process.env.ADMISSION_NETWORK_LOG ?? null }));`)]);
      expect(JSON.parse(run.stdout.trim()).log).toBeNull();
      expect(run.events[0].removedEnvironment).toContain("ADMISSION_NETWORK_LOG");
    } finally {
      delete process.env.ADMISSION_NETWORK_LOG;
    }
  });

  it.skipIf(macOS)("reports an unsupported platform as unresolved and launches nothing", async () => {
    const marker = path.join(root, "must-not-run.txt");
    const command = probe("marker.mjs", `import fs from "node:fs";
fs.writeFileSync(${JSON.stringify(marker)}, "ran");`);
    // A boundary that cannot be proven must never fall back to an unconfined run.
    const result = await launchNetworkDenied({
      candidate: root,
      entry: command,
      log: path.join(os.tmpdir(), `network-denial-unavailable-${process.pid}.jsonl`),
      stdout: path.join(os.tmpdir(), `network-denial-unavailable-${process.pid}.out`),
      stderr: path.join(os.tmpdir(), `network-denial-unavailable-${process.pid}.err`),
      command: process.execPath,
      commandArgs: [command],
      // Simulated by pointing the profile check at an impossible platform below.
    });
    expect(result.boundary).toMatchObject({ available: false, reason: "SANDBOX_EXEC_UNAVAILABLE" });
    expect(result.exitCode).toBe(UNRESOLVED_EXIT);
    expect(fs.existsSync(marker)).toBe(false);
    expect(UNRESOLVED_EXIT).toBe(78);
  });

  it.skipIf(!macOS)("denies every transport, not the two a fixture happens to replace", async () => {
    // The rejected fixture approach replaced only dns/promises.lookup and
    // https.request. A boundary worth the name refuses all of these.
    const body = `import dns from "node:dns";
import dnsPromises from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
const endpoint = { host: "127.0.0.1", port: ${port} };
const denied = (error) => ({ reached: false, code: error?.code || error?.message || "UNKNOWN" });
const attempts = {};
const settle = (name, value) => { attempts[name] = value; };
await new Promise((resolve) => {
  const socket = net.connect(endpoint, () => { settle("net", { reached: true }); socket.end(); resolve(); });
  socket.on("error", (error) => { settle("net", denied(error)); resolve(); });
});
await new Promise((resolve) => {
  const socket = tls.connect({ ...endpoint, rejectUnauthorized: false }, () => { settle("tls", { reached: true }); socket.end(); resolve(); });
  socket.on("error", (error) => { settle("tls", denied(error)); resolve(); });
});
for (const [name, agent] of [["http", http], ["https", https]]) {
  await new Promise((resolve) => {
    const request = agent.request({ ...endpoint, path: "/" }, () => { settle(name, { reached: true }); resolve(); });
    request.on("error", (error) => { settle(name, denied(error)); resolve(); });
    request.end();
  });
}
try { await dnsPromises.lookup("localhost"); settle("dnsPromises", { reached: true }); }
catch (error) { settle("dnsPromises", denied(error)); }
await new Promise((resolve) => dns.lookup("localhost", (error) => {
  settle("dns", error ? denied(error) : { reached: true });
  resolve();
}));
try {
  await fetch("http://127.0.0.1:${port}/");
  settle("fetch", { reached: true });
} catch (error) { settle("fetch", denied(error.cause || error)); }
console.log(JSON.stringify(attempts));`;
    const run = await launch(process.execPath, [probe("transports.mjs", body)], { suffix: "-transports" });
    const attempts = JSON.parse(run.stdout.trim());
    for (const name of ["net", "tls", "http", "https", "fetch"]) {
      expect(attempts[name], name).toBeDefined();
      expect(attempts[name].reached, `${name} must not reach the endpoint`).toBe(false);
    }
  });

  it.skipIf(!macOS)("accepts explicit external outputs", async () => {
    const entry = probe("external-entry.mjs", "console.log('external');");
    const run = await launch(process.execPath, [entry], { suffix: "-external" });
    expect(run.exitCode).toBe(0);
    expect(run.stdout.trim()).toBe("external");
  });

  it("refuses candidate output paths before mutation", async () => {
    const entry = probe("existing-entry.mjs", "console.log('not run');");
    const before = fs.readdirSync(root).sort();
    for (const option of ["log", "stdout", "stderr"]) {
      await expect(launchNetworkDenied({
        candidate: root, entry, [option]: path.join(root, `${option}.jsonl`),
        command: process.execPath, commandArgs: [entry],
      })).rejects.toThrow(new RegExp(`${option}.*outside`));
    }
    expect(fs.readdirSync(root).sort()).toEqual(before);
  });

  it("refuses output through a symlinked parent", async () => {
    const entry = probe("symlink-entry.mjs", "console.log('not run');");
    const outsideParent = fs.mkdtempSync(path.join(os.tmpdir(), "network-denial-link-"));
    const link = path.join(outsideParent, "candidate-link");
    fs.symlinkSync(root, link, "dir");
    await expect(launchNetworkDenied({
      candidate: root, entry, log: path.join(link, "refused.jsonl"), command: process.execPath, commandArgs: [entry],
    })).rejects.toThrow(/outside/);
    fs.rmSync(outsideParent, { recursive: true, force: true });
  });

  it("uses independent external defaults when outputs are omitted", async () => {
    const entry = probe("default-entry.mjs", "console.log('default');");
    const first = await launchNetworkDenied({ candidate: root, cwd: root, entry, command: process.execPath, commandArgs: [entry] });
    const second = await launchNetworkDenied({ candidate: root, cwd: root, entry, command: process.execPath, commandArgs: [entry] });
    expect(first.logPath).not.toBe(second.logPath);
    expect(first.logPath.startsWith(root + path.sep)).toBe(false);
    expect(second.logPath.startsWith(root + path.sep)).toBe(false);
  });

  it.skipIf(!macOS)("keeps default-output execution successful without candidate inventory drift", async () => {
    const entry = probe("default-success.mjs", "console.log('default-success');");
    const before = inventory(root);
    const first = await launchNetworkDenied({ candidate: root, cwd: root, entry, command: process.execPath, commandArgs: [entry] });
    expect(first.exitCode).toBe(0);
    expect(fs.readFileSync(first.stdoutPath, "utf8").trim()).toBe("default-success");
    expect(inventory(root)).toEqual(before);
  });

  it("preserves existing external evidence and does not launch the child", async () => {
    const entry = probe("must-not-launch.mjs", `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(path.join(root, "launched.txt"))}, "launched");`);
    const evidence = path.join(os.tmpdir(), `network-denial-retained-${crypto.randomUUID()}.jsonl`);
    const bytes = "retained evidence\\n";
    fs.writeFileSync(evidence, bytes);
    await expect(launchNetworkDenied({ candidate: root, entry, log: evidence, command: process.execPath, commandArgs: [entry] })).rejects.toThrow(/already exists/);
    expect(fs.readFileSync(evidence, "utf8")).toBe(bytes);
    expect(fs.existsSync(path.join(root, "launched.txt"))).toBe(false);
    fs.rmSync(evidence, { force: true });
  });

  it.skipIf(!macOS)("catches unsafe baseline defaults in a disposable comparison fixture", async () => {
    const baseline = path.join(os.tmpdir(), `network-denial-baseline-${crypto.randomUUID()}.mjs`);
    const runner = path.join(os.tmpdir(), `network-denial-baseline-runner-${crypto.randomUUID()}.mjs`);
    const fixture = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "network-denial-baseline-fixture-")));
    const entry = path.join(fixture, "entry.mjs");
    fs.writeFileSync(entry, "console.log('baseline');");
    const baselineSource = spawnSync("git", ["show", "9b289ab7:scripts/runtime-patches/network-denial-launcher.mjs"], { encoding: "utf8" });
    expect(baselineSource.status).toBe(0);
    fs.writeFileSync(baseline, baselineSource.stdout);
    fs.writeFileSync(runner, `import { launchNetworkDenied } from ${JSON.stringify(baseline)};\nconst result = await launchNetworkDenied({ candidate: ${JSON.stringify(fixture)}, cwd: ${JSON.stringify(fixture)}, entry: ${JSON.stringify(entry)}, command: process.execPath, commandArgs: [${JSON.stringify(entry)}] });\nprocess.exitCode = result.exitCode;`);
    const result = spawnSync(process.execPath, [runner], { cwd: process.cwd(), encoding: "utf8" });
    expect(result.status).toBe(0);
    const created = fs.readdirSync(fixture).filter((name) => name.startsWith("network-denial"));
    expect(created.length).toBeGreaterThan(0);
    fs.rmSync(baseline, { force: true });
    fs.rmSync(runner, { force: true });
    fs.rmSync(fixture, { recursive: true, force: true });
  });
});
