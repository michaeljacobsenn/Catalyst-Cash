// Existing historical public bytes only. These tests neither capture sources nor qualify a current host role.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "vitest";
import { verifyRetainedC149HostPackets as verify } from "./test-helpers/current884-retained-c149-host-packets.mjs";
const evidenceRoot = process.env.CURRENT884_C149_EVIDENCE_ROOT, runtimeRoot = process.env.CURRENT884_C149_RUNTIME_ROOT;
const temporary = [];
afterEach(() => { for (const root of temporary.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
it.each([null, undefined, {}, { evidenceRoot: "/never-open" }, { evidenceRoot: "/never-open", runtimeRoot: "/never-open", trusted: true }])(
  "refuses open or incomplete options %j", async options => { await assert.rejects(verify(options), /C149_HOST_PACKET_WITNESS_REFUSED/); });
it("refuses extra caller inputs without invoking a callback", async () => {
  let called = false; await assert.rejects(verify({ evidenceRoot: "/never-open", runtimeRoot: "/never-open" }, () => { called = true; }), /C149_HOST_PACKET_WITNESS_REFUSED/);
  assert.equal(called, false);
});
function copyEvidence() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "c149-host-packets-TEST-"))); fs.chmodSync(root, 0o700); temporary.push(root);
  const copy = relative => { const target = path.join(root, relative); fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 }); fs.copyFileSync(path.join(evidenceRoot, relative), target); };
  copy("C149-original-full-public-diagnostic-v8.json");
  const manifest = JSON.parse(fs.readFileSync(path.join(evidenceRoot, "C157-recovered-public-gateway/MANIFEST.json"), "utf8"));
  for (const entry of manifest.entries) copy("C157-recovered-public-gateway/" + entry.path);
  copy("C157-recovered-public-gateway/MANIFEST.json");
  copy("C149-public-witnesses-v8/public-trust/official-host.json");
  fs.mkdirSync(path.join(root, "C149-public-witnesses-v8/state"), { recursive: true, mode: 0o700 });
  fs.cpSync(path.join(evidenceRoot, "C149-public-witnesses-v8/state/untrusted/objects"), path.join(root, "C149-public-witnesses-v8/state/untrusted/objects"), { recursive: true });
  return { root, manifest };
}
describe.runIf(Boolean(evidenceRoot && runtimeRoot))("fixed recovered historical native host signatures", () => {
  it("verifies both distinct reviewer/judge pairs and all six evidence objects without current authority", async () => {
    const result = await verify({ evidenceRoot, runtimeRoot });
    assert.equal(result.packetsVerified, 4); assert.equal(result.uniqueCaptureObjectsVerified, 6); assert.equal(result.pairs.length, 2);
    assert.equal(new Set(result.pairs.map(row => row.sourceId)).size, 2);
    assert.ok(result.pairs.every(row => row.reviewerKeyFingerprint !== row.approverKeyFingerprint && row.referencesVerifiedPerPacket === 3));
    assert.equal(result.historicalAuthenticationOnly, true); assert.equal(result.currentSourceEligibilityQualified, false);
    assert.equal(result.completeSqlAndFiles, false); assert.equal(result.executionAuthority, false); assert.equal(result.captureAllowed, false); assert.equal(result.counted, false);
    assert.equal(Object.isFrozen(result.pairs[0]), true);
  });
  it.each(["HOST_ATTESTATION", "HOST_APPROVAL"])("refuses changed %s bytes before accepting registration or signature", async packetType => {
    const { root, manifest } = copyEvidence(), entry = manifest.entries.find(row => row.packetType === packetType);
    const file = path.join(root, "C157-recovered-public-gateway", entry.path); fs.chmodSync(file, 0o600); fs.appendFileSync(file, " ");
    await assert.rejects(verify({ evidenceRoot: root, runtimeRoot }));
  });
  it("refuses changed manifest pins rather than letting callers substitute recovered packets", async () => {
    const { root } = copyEvidence(), file = path.join(root, "C157-recovered-public-gateway/MANIFEST.json"); fs.chmodSync(file, 0o600); fs.appendFileSync(file, " ");
    await assert.rejects(verify({ evidenceRoot: root, runtimeRoot }));
  });
  it("refuses changed before-state bindings", async () => {
    const { root } = copyEvidence(), file = path.join(root, "C149-original-full-public-diagnostic-v8.json"); fs.chmodSync(file, 0o600); fs.appendFileSync(file, " ");
    await assert.rejects(verify({ evidenceRoot: root, runtimeRoot }));
  });
  it("refuses changed externally pinned public trust", async () => {
    const { root } = copyEvidence(), file = path.join(root, "C149-public-witnesses-v8/public-trust/official-host.json"); fs.chmodSync(file, 0o600); fs.appendFileSync(file, " ");
    await assert.rejects(verify({ evidenceRoot: root, runtimeRoot }));
  });
  it("refuses a symlinked recovered signature packet", async () => {
    const { root, manifest } = copyEvidence(), entry = manifest.entries[0], file = path.join(root, "C157-recovered-public-gateway", entry.path);
    fs.unlinkSync(file); fs.symlinkSync(path.join(evidenceRoot, "C157-recovered-public-gateway", entry.path), file);
    await assert.rejects(verify({ evidenceRoot: root, runtimeRoot }));
  });
  it("refuses missing evidence-object closure even when all four signature packets survive", async () => {
    const { root } = copyEvidence(), objects = path.join(root, "C149-public-witnesses-v8/state/untrusted/objects");
    for (const name of fs.readdirSync(objects)) fs.unlinkSync(path.join(objects, name));
    await assert.rejects(verify({ evidenceRoot: root, runtimeRoot }));
  });
});
