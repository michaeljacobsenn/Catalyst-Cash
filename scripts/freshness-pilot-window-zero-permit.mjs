// An initial Worker observation attests identity and absence only. This
// separately dated permit binds one anchor-only attempt to that observation's
// fixed basis. It cannot be consumed by the normal daily selector.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canonicalCatalogJson, verifyCatalogEnvelopeSignature } from "../shared/catalogEnvelopeSignature.js";
import { readK1PrivateReleaseFile } from "./worker-k1-release-permit.mjs";

export const WINDOW_ZERO_ANCHOR_PERMIT_FILE = "pilot-window-zero-anchor-permit.json";
// Live purpose-specific trust requires a separate reviewed adoption.
const WINDOW_ZERO_PERMIT_KEYS = Object.freeze({});
const OPERATIONS = Object.freeze(["CAPTURE_ONE_FULL_ANCHOR", "SIGN_TWO_ANCHOR_RECORDS", "POST_ONE_LIVENESS_REPORT"]);
const HASH = /^[a-f0-9]{64}$/u;
const exact = (object, keys) => object !== null && typeof object === "object"
  && Object.getPrototypeOf(object) === Object.prototype && Object.keys(object).length === keys.length
  && keys.every(key => Object.hasOwn(object, key));
const fail = code => { throw Object.assign(new Error("window-zero anchor permit: " + code), { code }); };

function time(value) {
  const milliseconds = Date.parse(value);
  if (typeof value !== "string" || !Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== value)
    fail("WINDOW_ZERO_PERMIT_TIME_INVALID");
  return milliseconds;
}

async function verifyPermit(packet, preflight, pins, now) {
  if (preflight?.type !== "window-zero-anchor-readonly-preflight" || preflight.executionAuthority !== false
    || !exact(packet, ["schemaVersion", "type", "basis", "approvalSha256", "operations", "maximumStarts",
      "effectiveFrom", "expiresAt", "signature"])
    || packet.schemaVersion !== 1 || packet.type !== "pilot-window-zero-anchor-permit"
    || packet.maximumStarts !== 4 || canonicalCatalogJson(packet.operations) !== canonicalCatalogJson(OPERATIONS)
    || !HASH.test(packet.approvalSha256 || "")) fail("WINDOW_ZERO_PERMIT_INVALID");
  const basis = { bindings: preflight.bindings, windowRecordSha256: preflight.windowRecordSha256,
    approvalReceiptSha256: preflight.approvalReceiptSha256, workerAdoptionSha256: preflight.workerAdoptionSha256 };
  if (!Object.values(basis).slice(1).every(value => HASH.test(value || ""))
    || canonicalCatalogJson(packet.basis) !== canonicalCatalogJson(basis)) fail("WINDOW_ZERO_PERMIT_BASIS_MISMATCH");
  const from = time(packet.effectiveFrom), until = time(packet.expiresAt);
  const checkTime = () => {
    const instant = now().getTime();
    if (!Number.isFinite(instant) || from < time(preflight.windowFrom) || until > time(preflight.windowUntil)
      || from > instant || until <= instant || until <= from) fail("WINDOW_ZERO_PERMIT_NOT_CURRENT");
  };
  checkTime();
  const signature = await verifyCatalogEnvelopeSignature(packet, { pinnedKeys: pins });
  if (!signature.valid) fail("WINDOW_ZERO_PERMIT_SIGNATURE_INVALID");
  checkTime();
  return Object.freeze({ type: "window-zero-anchor-permit-inspection", approvalSha256: packet.approvalSha256,
    effectiveFrom: packet.effectiveFrom, expiresAt: packet.expiresAt, maximumStarts: 4,
    executionAuthority: false, dayClaimAllowed: false, scopedAllowed: false });
}

/** Fixed production preflight. Literal empty trust holds before any I/O. */
export async function inspectWindowZeroAnchorPermit(input) {
  if (Object.keys(WINDOW_ZERO_PERMIT_KEYS).length === 0) fail("WINDOW_ZERO_PERMIT_NOT_ADOPTED");
  const { collectWindowZeroAnchorPreflight } = await import("./freshness-pilot-protected-context.mjs");
  const preflight = await collectWindowZeroAnchorPreflight(input);
  const file = path.join(preflight.bindings.renewalRoot, WINDOW_ZERO_ANCHOR_PERMIT_FILE);
  const bytes = readK1PrivateReleaseFile(file, 64 * 1024);
  const inspected = await verifyPermit(JSON.parse(bytes), preflight, WINDOW_ZERO_PERMIT_KEYS, () => new Date());
  if (!bytes.equals(readK1PrivateReleaseFile(file, 64 * 1024))) fail("WINDOW_ZERO_PERMIT_CHANGED");
  return inspected;
}

/** This TEST route can validate a disposable packet and never install trust. */
export async function inspectWindowZeroAnchorPermitForTest(input, pins) {
  const root = input?.preflight?.bindings?.renewalRoot;
  if (typeof root !== "string" || !root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
    || !path.basename(root).startsWith("window-zero-permit-TEST-") || fs.realpathSync(root) !== root)
    fail("WINDOW_ZERO_PERMIT_TEST_ROOT_REQUIRED");
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077))
    fail("WINDOW_ZERO_PERMIT_TEST_ROOT_REQUIRED");
  return verifyPermit(structuredClone(input.packet), structuredClone(input.preflight), structuredClone(pins), () => new Date());
}
