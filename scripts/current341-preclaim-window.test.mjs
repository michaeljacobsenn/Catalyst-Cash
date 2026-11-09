// Disposable window-copy provenance only; no actual ledger/source acquisition, grants or caller validators.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { prepareCurrent341PreclaimWindowForTest, readCurrent341PreclaimWindowForTest } from "./test-helpers/current341-preclaim-window.mjs";
import { RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS } from "./acquisition-prospective-window.mjs";
const roots = [], hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true }); });
async function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-current884-"))); roots.push(root); fs.chmodSync(root, 0o700);
  const ledgerPath = path.join(root, "shared-acquisition-ledger.jsonl");
  fs.copyFileSync(new URL("./test-fixtures/approved-ledger-prefix-884.jsonl", import.meta.url), ledgerPath); fs.chmodSync(ledgerPath, 0o600);
  const capability = await prepareCurrent341PreclaimWindowForTest(root, new Date(Date.now() - 1000).toISOString()); return { root, ledgerPath, capability };
}
it("authenticates actual TEST receipt/record hashes and untouched884 using original copied predicates; production stays empty", async () => {
  const f = await fixture(), before = fs.readFileSync(f.ledgerPath), result = readCurrent341PreclaimWindowForTest(f.capability, f);
  const recordBytes = fs.readFileSync(path.join(f.root, "preclaim-window-TEST-record.json"));
  const receiptBytes = fs.readFileSync(path.join(f.root, "preclaim-window-TEST-receipt.json"));
  expect(result.recordSha256).toBe(hash(recordBytes)); expect(result.record.approvalReceiptSha256).toBe(hash(receiptBytes));
  expect(result.history.starts).toBe(0); expect(result.status).toBe("CONFINED_TEST_CURRENT_WINDOW_METADATA_ONLY");
  expect(result.executionAuthority).toBe(false); expect(result.grantAvailable).toBe(false); expect(result.approvalAuthenticated).toBe(false);
  expect(fs.readFileSync(f.ledgerPath)).toEqual(before); expect(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS).toEqual([]);
  for (const cap of [{}, { ...f.capability }, new Proxy({}, { get() { throw Error("no traps"); } })])
    expect(() => readCurrent341PreclaimWindowForTest(cap, f)).toThrow("ORIGINAL_WINDOW_REQUIRED");
  expect(() => readCurrent341PreclaimWindowForTest(f.capability, { ledgerPath: path.join(f.root, "other") })).toThrow("ORIGINAL_WINDOW_REQUIRED");
});
it.each(["record", "receipt", "module", "hash-module", "canonical-module", "diagnostic-policy-module", "ledger"])("refuses altered original TEST window %s bytes", async kind => {
  const f = await fixture(), file = { record: path.join(f.root, "preclaim-window-TEST-record.json"), receipt: path.join(f.root, "preclaim-window-TEST-receipt.json"),
    module: path.join(f.root, "preclaim-window-code/shared/a6FreshnessCapacity.js"),
    "hash-module": path.join(f.root, "preclaim-window-code/shared/catalogValueHash.js"),
    "canonical-module": path.join(f.root, "preclaim-window-code/shared/catalogEnvelopeSignature.js"),
    "diagnostic-policy-module": path.join(f.root, "preclaim-window-code/scripts/acquisition-alltrails-diagnostic-policy.mjs"), ledger: f.ledgerPath }[kind];
  fs.appendFileSync(file, " "); expect(() => readCurrent341PreclaimWindowForTest(f.capability, f)).toThrow();
});
it("refuses replaced root identity even when all original files are moved intact", async () => {
  const f = await fixture(), retained = f.root + "-retained"; fs.renameSync(f.root, retained); roots.push(retained);
  fs.mkdirSync(f.root, { mode: 0o700 }); for (const name of fs.readdirSync(retained)) fs.renameSync(path.join(retained, name), path.join(f.root, name));
  expect(() => readCurrent341PreclaimWindowForTest(f.capability, f)).toThrow("ROOT_CHANGED");
});
