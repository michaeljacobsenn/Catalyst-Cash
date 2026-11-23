import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { inspectWindowZeroAnchorPermit, inspectWindowZeroAnchorPermitForTest, openWindowZeroLivenessReconciliation,
  WINDOW_ZERO_PERMIT_KEYS } from "./freshness-pilot-window-zero-permit.mjs";

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

async function fixture() {
  const renewalRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "window-zero-permit-TEST-")));
  roots.push(renewalRoot);
  const now = Date.now();
  const at = offset => new Date(now + offset).toISOString();
  const basis = { bindings: { renewalRoot, scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY" },
    windowRecordSha256: "1".repeat(64), approvalReceiptSha256: "2".repeat(64), workerAdoptionSha256: "3".repeat(64) };
  const preflight = { ...basis, type: "window-zero-anchor-readonly-preflight", executionAuthority: false,
    windowFrom: at(-60_000), windowUntil: at(60_000) };
  const unsigned = { schemaVersion: 1, type: "pilot-window-zero-anchor-permit", basis,
    approvalSha256: "4".repeat(64), maximumStarts: 4, effectiveFrom: at(-30_000), expiresAt: at(30_000),
    operations: ["PREPARE_ONE_G2_ROOT", "CAPTURE_ONE_FULL_ANCHOR", "SIGN_TWO_ANCHOR_RECORDS", "POST_ONE_LIVENESS_REPORT"] };
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const keyId = "TEST-window-zero";
  const pins = { [keyId]: publicKey.export({ type: "spki", format: "der" }).toString("base64url") };
  const sign = value => signCatalogEnvelope(value, { keyId,
    privateKeyPkcs8: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64url") });
  return { preflight, unsigned, sign, pins, at };
}

it("adopts the exact approved public bytes and holds both production entries before I/O while source is unrecorded", async () => {
  expect(Object.keys(WINDOW_ZERO_PERMIT_KEYS)).toEqual(["catalystcash-worker-expected-adoption-v1"]);
  const publicKey = Buffer.from(WINDOW_ZERO_PERMIT_KEYS["catalystcash-worker-expected-adoption-v1"], "base64url");
  expect(crypto.createHash("sha256").update(publicKey).digest("hex"))
    .toBe("dd31df9dd3ae36f994af88a8bd5e1b936cee4f815ba51d657cd4c601494967f0");
  await expect(inspectWindowZeroAnchorPermit({ root: "/missing", stageDirectory: "/missing" }))
    .rejects.toThrow("WINDOW_ZERO_PROGRAMME_NOT_RECORDED");
  await expect(openWindowZeroLivenessReconciliation("/missing")).rejects.toThrow("WINDOW_ZERO_PROGRAMME_NOT_RECORDED");
});

it("binds the signed TEST permit to just one anchor window and never grants a day or SCOPED", async () => {
  const f = await fixture(), packet = await f.sign(f.unsigned);
  await expect(inspectWindowZeroAnchorPermitForTest({ packet, preflight: f.preflight }, f.pins))
    .resolves.toMatchObject({ maximumStarts: 4, approvalSha256: f.unsigned.approvalSha256,
      executionAuthority: false, dayClaimAllowed: false, scopedAllowed: false });
});

it.each(["daily type", "SCOPED", "starts", "expiry", "source approval", "Worker adoption", "untrusted signer"])(
  "refuses a window-zero packet with %s outside the exact purpose", async fault => {
    const f = await fixture(), candidate = structuredClone(f.unsigned);
    if (fault === "daily type") candidate.type = "governed-bounded-pilot-authorization";
    if (fault === "SCOPED") candidate.operations.push("SCOPED");
    if (fault === "starts") candidate.maximumStarts++;
    if (fault === "expiry") candidate.expiresAt = f.at(60_001);
    if (fault === "source approval") candidate.basis.approvalReceiptSha256 = "5".repeat(64);
    if (fault === "Worker adoption") candidate.basis.workerAdoptionSha256 = "5".repeat(64);
    const packet = await f.sign(candidate);
    await expect(inspectWindowZeroAnchorPermitForTest({ packet, preflight: f.preflight },
      fault === "untrusted signer" ? {} : f.pins)).rejects.toThrow();
  },
);
