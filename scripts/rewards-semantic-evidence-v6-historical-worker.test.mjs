import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORKER = "scripts/rewards-semantic-evidence-v6-historical-worker.mjs";
const ARTIFACT_PATH = path.join(ROOT, "catalog/evidence/rewards-evidence-observations.json");
const CATALOG_PATH = path.join(ROOT, "public/data/catalog.json");
const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
const NO_NETWORK_PROFILE = "(version 1) (allow default) (deny network*)";
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

function snapshot({ tamperArtifactDigest = false } = {}) {
  const artifact = fs.readFileSync(ARTIFACT_PATH);
  const catalog = fs.readFileSync(CATALOG_PATH);
  return JSON.stringify({ artifactBase64: artifact.toString("base64"), catalogBase64: catalog.toString("base64"), artifactSha256: tamperArtifactDigest ? "0".repeat(64) : sha256(artifact), catalogSha256: sha256(catalog) });
}

function openLoopbackFixture() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function closeServer(server) { return new Promise((resolve) => server.close(resolve)); }

describe("pinned rewards historical claim builder", () => {
  it("runs exact supplied snapshot bytes through only the fixed Git-object closure", () => {
    const result = spawnSync(process.execPath, ["--experimental-vm-modules", WORKER, "--stdin-snapshot"], { cwd: ROOT, encoding: "utf8", input: snapshot(), maxBuffer: 8 * 1024 * 1024, env: { PATH: process.env.PATH } });
    expect(result.status).toBe(0);
    const payload = JSON.parse(result.stdout);
    expect(payload.parentProfile).toMatchObject({
      commit: "0da71ba833ec17d86c64a435806c7f47625c2016", algorithmVersion: "rewards-semantic-evidence-v5",
      inputDigests: { artifactSha256: sha256(fs.readFileSync(ARTIFACT_PATH)), catalogSha256: sha256(fs.readFileSync(CATALOG_PATH)) },
      closure: { "scripts/catalog-rewards-evidence-audit.mjs": { blob: "531500f3163b800cdafb90ff04161f4b70c81261", sha256: "d8f857d50b2e2d256b62425dca3c3f1a6e3499de98ee011a7bb14bf2e6a07ec1" } },
      hostImportPolicy: { restrictedReadOnly: ["node:fs:public/data/catalog.json"], denied: ["node:child_process", "node:dns/promises", "node:http", "node:https", "node:os"], osLevelNetworkSandbox: false },
    });
    expect(payload.targets).toHaveLength(324);
  });

  it.runIf(process.platform === "darwin" && fs.existsSync(SANDBOX_EXEC))("runs the historical worker inside macOS deny-network sandbox-exec", () => {
    const result = spawnSync(SANDBOX_EXEC, ["-p", NO_NETWORK_PROFILE, process.execPath, "--experimental-vm-modules", WORKER, "--stdin-snapshot"], { cwd: ROOT, encoding: "utf8", input: snapshot(), maxBuffer: 8 * 1024 * 1024, env: { PATH: process.env.PATH, HISTORICAL_NETWORK_SANDBOX: "macos-sandbox-exec-deny-network" } });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).parentProfile.hostImportPolicy.osLevelNetworkSandbox).toBe(true);
  });

  it.runIf(process.platform === "darwin" && fs.existsSync(SANDBOX_EXEC))("denies a bounded synthetic localhost connection under the sandbox profile", async () => {
    const server = await openLoopbackFixture();
    try {
      const { port } = server.address();
      const probe = "const socket=require('node:net').connect({host:'127.0.0.1',port:Number(process.argv[1])});socket.once('connect',()=>process.exit(2));socket.once('error',()=>process.exit(0));setTimeout(()=>process.exit(3),1000);";
      const result = spawnSync(SANDBOX_EXEC, ["-p", NO_NETWORK_PROFILE, process.execPath, "-e", probe, String(port)], { cwd: ROOT, encoding: "utf8", timeout: 2_000, env: { PATH: process.env.PATH } });
      expect(result.status).toBe(0);
    } finally {
      await closeServer(server);
    }
  });

  it("rejects a rehashed or absent snapshot before historical evaluation", () => {
    const tampered = spawnSync(process.execPath, ["--experimental-vm-modules", WORKER, "--stdin-snapshot"], { cwd: ROOT, encoding: "utf8", input: snapshot({ tamperArtifactDigest: true }), env: { PATH: process.env.PATH } });
    expect(tampered.status).not.toBe(0); expect(tampered.stderr).toContain("HISTORICAL_WORKER_INPUT_DIGEST_INVALID");
    const absent = spawnSync(process.execPath, ["--experimental-vm-modules", WORKER], { cwd: ROOT, encoding: "utf8", env: { PATH: process.env.PATH } });
    expect(absent.status).not.toBe(0); expect(absent.stderr).toContain("HISTORICAL_WORKER_STDIN_SNAPSHOT_REQUIRED");
  });
});
