// Exact retained installation accounting, with only lapse-witness storage redirected to disposable TEST state.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ witness: null }));
vi.mock("./acquisition-approved-extension.mjs", async importOriginal => {
  const actual = await importOriginal();
  return { ...actual, grantLapseWitnessFileFor: ledgerPath =>
    ledgerPath === actual.APPROVED_ACQUISITION_LEDGER ? state.witness : actual.grantLapseWitnessFileFor(ledgerPath) };
});
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { A6_FRESHNESS_CAPACITY as capacity } from "../shared/a6FreshnessCapacity.js";
import { successorInstallationLedgerScope, assessInstallationReadiness } from "./option-b-installation-contract.mjs";
import { readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
const bytes884 = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-884.jsonl", import.meta.url));
const bytes431 = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-431.jsonl", import.meta.url));
const bytes453 = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-453.jsonl", import.meta.url));
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const activeTestTime = () => new Date("2026-10-06T15:00:00.000Z");
let root, ledger;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "installation-capacity-TEST-")));
  state.witness = path.join(root, "grant-lapses.jsonl");
  const file = path.join(root, "ledger.jsonl"); fs.writeFileSync(file, bytes884);
  ledger = { ...readAcquisitionLedger(file), accountingKnown: true, ceilings: { requestStarts: 600 } };
  const realOpen = fs.openSync, realRead = fs.readFileSync;
  const forbidden = file => typeof file === "string" && file.startsWith(APPROVED_ACQUISITION_LEDGER);
  vi.spyOn(fs, "openSync").mockImplementation((file, ...args) => {
    if (forbidden(file)) throw new Error("production ledger I/O prohibited");
    return realOpen(file, ...args);
  });
  vi.spyOn(fs, "readFileSync").mockImplementation((file, ...args) => {
    if (forbidden(file)) throw new Error("production ledger I/O prohibited");
    return realRead(file, ...args);
  });
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); state.witness = null; });
// Pure helper input, not an authenticated operational manifest or permission to install.
const manifest = () => ({ preparationQualification: { pilotScope: capacity.scope }, accounting: {
  ledgerPath: APPROVED_ACQUISITION_LEDGER, baselineStarts: 884, baselineLedgerHash: hash(bytes884),
  maximumPilotStarts: 10, capacity,
} });
const options = () => ({ bytes: bytes884, ledger, now: activeTestTime() });
it("recovers exact884 capacity accounting with366 remaining and unchanged canonical870 approval prefix", () => {
  expect(hash(bytes884)).toBe("05f66c364c09f01a2979220118b5c70ab20e0db82c65b569dbc87fd40f43aecd");
  expect(successorInstallationLedgerScope(manifest(), options())).toEqual({
    starts: 884, ceiling: 1250, remainingStarts: 366, pilotStartsConsumed: 0, pilotCeiling: 10,
  });
  expect(fs.existsSync(state.witness)).toBe(false);
  expect(() => assessInstallationReadiness({ ledger })).toThrow("verified inputs");
});
it("expiry600 and durable rollback remain closed using only a disposable witness", () => {
  expect(() => successorInstallationLedgerScope(manifest(), { ...options(), now: new Date(capacity.expiresAt) }))
    .toThrow("durable ledger baseline drift");
  expect(() => successorInstallationLedgerScope(manifest(), options())).toThrow("durable ledger baseline drift");
  expect(JSON.parse(fs.readFileSync(state.witness, "utf8").trim()).grantId).toBe(capacity.grantId);
});
it.each(["baseline", "hash", "scope", "capacity", "path"])("refuses a changed %s authority or baseline", field => {
  const input = structuredClone(manifest());
  if (field === "baseline") input.accounting.baselineStarts = 870;
  if (field === "hash") input.accounting.baselineLedgerHash = "0".repeat(64);
  if (field === "scope") input.preparationQualification.pilotScope = "EXACT_TEN_RECORD_CAPTURE";
  if (field === "capacity") input.accounting.capacity.globalCeiling = 1251;
  if (field === "path") input.accounting.ledgerPath = path.join(root, "alternate.jsonl");
  expect(() => successorInstallationLedgerScope(input, options())).toThrow();
});
it("refuses unknown accounting, mismatched parsed state and altered retained bytes", () => {
  expect(() => successorInstallationLedgerScope(manifest(), { ...options(), ledger: { ...ledger, accountingKnown: false } }))
    .toThrow("durable ledger baseline drift");
  expect(() => successorInstallationLedgerScope(manifest(), { ...options(), ledger: { ...ledger, starts: 883 } }))
    .toThrow("durable ledger baseline drift");
  expect(() => successorInstallationLedgerScope(manifest(), { ...options(), bytes: bytes884.subarray(0, -1) })).toThrow();
});
it("retains the legacy600 branch for an authentic431 baseline without capacity", () => {
  const file = path.join(root, "legacy.jsonl"); fs.writeFileSync(file, bytes431);
  const prior = { ...readAcquisitionLedger(file), accountingKnown: true, ceilings: { requestStarts: 600 } };
  const legacy = manifest(); delete legacy.accounting.capacity;
  Object.assign(legacy.accounting, { baselineStarts: 431, baselineLedgerHash: hash(bytes431) });
  expect(successorInstallationLedgerScope(legacy, { bytes: bytes431, ledger: prior })).toEqual({
    starts: 431, ceiling: 600, remainingStarts: 169, pilotStartsConsumed: 0, pilotCeiling: 10,
  });
  expect(() => successorInstallationLedgerScope(legacy, { bytes: bytes431, ledger: { ...prior, ceilings: { requestStarts: 1250 } } }))
    .toThrow("durable ledger baseline drift");
});
it("legacy600 cannot admit a consistent884 baseline by omitting capacity", () => {
  const legacy = manifest(); delete legacy.accounting.capacity;
  expect(() => successorInstallationLedgerScope(legacy, options())).toThrow("durable ledger baseline drift");
});
it.each([431, 453])("legacy600 preserves valid%s accounting and refuses an oversized requested envelope", starts => {
  const bytes = starts === 431 ? bytes431 : bytes453;
  const file = path.join(root, "historical.jsonl"); fs.writeFileSync(file, bytes);
  const prior = { ...readAcquisitionLedger(file), accountingKnown: true, ceilings: { requestStarts: 600 } };
  const legacy = manifest(); delete legacy.accounting.capacity;
  Object.assign(legacy.accounting, { baselineStarts: starts, baselineLedgerHash: hash(bytes) });
  expect(successorInstallationLedgerScope(legacy, { bytes, ledger: prior }).remainingStarts).toBe(600 - starts);
  legacy.accounting.maximumPilotStarts = 601 - starts;
  expect(() => successorInstallationLedgerScope(legacy, { bytes, ledger: prior })).toThrow("durable ledger baseline drift");
});
it.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])("refuses unsafe or nonpositive maximumPilotStarts%s", maximum => {
  const input = manifest(); input.accounting.maximumPilotStarts = maximum;
  expect(() => successorInstallationLedgerScope(input, options())).toThrow("durable ledger baseline drift");
});
it.each(["starts", "baseline"])("refuses an unsafe %s count", field => {
  const input = manifest(), provided = options();
  if (field === "starts") provided.ledger = { ...ledger, starts: Number.MAX_SAFE_INTEGER + 1 };
  else input.accounting.baselineStarts = Number.MAX_SAFE_INTEGER + 1;
  expect(() => successorInstallationLedgerScope(input, provided)).toThrow("durable ledger baseline drift");
});
it("current1250 refuses an envelope that exceeds its actual366 remaining", () => {
  const input = manifest(); input.accounting.maximumPilotStarts = 367;
  expect(() => successorInstallationLedgerScope(input, options())).toThrow("durable ledger baseline drift");
});
