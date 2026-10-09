// Successor-grant expiry, qualified through both real admission paths.
//
// The resolver is the production one. The admission code is the production code: transport
// accounting (`installAcquisitionAccounting`, the anchor's metered path) and bounded scoped
// admission (`admitBoundedWatcherStart`). The only thing this file supplies is a disposable
// successor chain and a controllable clock, bound through the module's own
// `ceilingsForLedgerUnder` factory — the exact function the production binding is built from —
// while the production recorded successor remains separate. Nothing here touches the operational ledger.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const control = vi.hoisted(() => ({ grants: [], now: null, witnessFile: null }));
vi.mock("./acquisition-approved-extension.mjs", async (importOriginal) => {
  const real = await importOriginal();
  const clock = () => control.now ?? new Date();
  // The transport fixture resolves its disposable ledger to the approved path, so the production
  // witness location (beside the approved ledger) must never be used here: each fixture names
  // its own, and a test that forgets fails rather than writing beside the real ledger.
  const witnessFor = () => {
    if (!control.witnessFile) throw new Error("qualification witness file unset");
    return control.witnessFile;
  };
  return {
    ...real,
    acquisitionCeilingsForLedger: (ledgerPath, options = {}) =>
      real.ceilingsForLedgerUnder(control.grants, { lapseWitnessFileFor: witnessFor })(ledgerPath, { now: clock(), ...options }),
    resolveApprovedLedgerGrant: (bytes, options = {}) =>
      real.resolveApprovedLedgerGrant(bytes, { successors: control.grants, now: clock(), ...options }),
  };
});

const extension = await vi.importActual("./acquisition-approved-extension.mjs");
const { APPROVED_ACQUISITION_LEDGER, APPROVED_EXTENSION_GRANT_ID, RECORDED_SUCCESSOR_GRANTS, GRANT_LAPSE_WITNESS_SUFFIX,
  grantLapseWitnessFileFor, readGrantLapseWitness, resolveApprovedLedgerGrant, validateApprovedLedgerBaseline,
  validateSuccessorGrants } = extension;
const ledgerModule = await import("./acquisition-grant-ledger.mjs");
const { installAcquisitionAccounting, admitBoundedWatcherStart, readAcquisitionLedger } = ledgerModule;

const FIXTURE_431 = new URL("./test-fixtures/approved-ledger-prefix-431.jsonl", import.meta.url);
const DAY = 86_400_000;
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const iso = (ms) => new Date(ms).toISOString();
const linesOf = (bytes) => bytes.toString("utf8").split("\n").filter(Boolean).length;

const cleanups = [];
let accounting = null;
afterEach(() => {
  accounting?.restore();
  accounting = null;
  control.grants = [];
  control.now = null;
  control.witnessFile = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

/** A successor recorded against the bytes it was approved over. */
function successor(bytes, overrides = {}) {
  const T = Date.now();
  const baselineLines = overrides.baselineLines ?? linesOf(bytes);
  let end = 0;
  for (let index = 0; index < baselineLines; index += 1) end = bytes.indexOf(10, end) + 1;
  return {
    schemaVersion: 1, type: "acquisition-successor-grant", grantId: "successor-test-1",
    predecessorGrantId: APPROVED_EXTENSION_GRANT_ID, requestStarts: 605, browserSeconds: 1800,
    approvedAt: iso(T - 2 * DAY), effectiveFrom: iso(T - DAY), expiresAt: iso(T + 10 * DAY),
    baselineLines, baselineSha256: sha(bytes.subarray(0, end)),
    approvalReference: "disposable qualification grant; not an approval",
    ...overrides,
  };
}

const startRow = (at = iso(Date.now()), campaign = "offline-global") =>
  JSON.stringify({ type: "START", at, campaign, host: "www.citi.com", transport: "offline-test-consumption" }) + "\n";

describe("a disposable empty chain retains the approved predecessor ceiling", () => {
  it("keeps the production approved successor distinct from the disposable empty chain", () => {
    expect(RECORDED_SUCCESSOR_GRANTS).toMatchObject([{ grantId: "approved-catalog-refresh-1250-20261004", requestStarts: 1250 }]);
    const bytes = fs.readFileSync(FIXTURE_431);
    const grant = resolveApprovedLedgerGrant(bytes, { successors: [] });
    expect(grant).toMatchObject({ grantId: APPROVED_EXTENSION_GRANT_ID, expiresAt: null,
      ceilings: { requestStarts: 600, browserSeconds: 1800 }, lapsed: [] });
  });
});

describe("the resolver names which grant applies, before, at and after expiry", () => {
  const bytes = fs.readFileSync(FIXTURE_431);

  it("does not apply a successor before its window opens", () => {
    const grant = successor(bytes, { effectiveFrom: iso(Date.now() + DAY), approvedAt: iso(Date.now() - DAY) });
    expect(resolveApprovedLedgerGrant(bytes, { successors: [grant] }).grantId).toBe(APPROVED_EXTENSION_GRANT_ID);
  });

  it("applies it inside the window, including the last millisecond before expiry", () => {
    const grant = successor(bytes);
    expect(resolveApprovedLedgerGrant(bytes, { successors: [grant] }))
      .toMatchObject({ grantId: "successor-test-1", ceilings: { requestStarts: 605 },
        predecessorGrantId: APPROVED_EXTENSION_GRANT_ID });
    const lastMs = new Date(Date.parse(grant.expiresAt) - 1);
    expect(resolveApprovedLedgerGrant(bytes, { successors: [grant], now: lastMs }).grantId).toBe("successor-test-1");
  });

  it("at expiry and after it, applies the NAMED predecessor — 600, never 300", () => {
    const grant = successor(bytes);
    for (const now of [new Date(grant.expiresAt), new Date(Date.parse(grant.expiresAt) + 1), new Date(Date.parse(grant.expiresAt) + 30 * DAY)]) {
      const resolved = resolveApprovedLedgerGrant(bytes, { successors: [grant], now });
      expect(resolved).toMatchObject({ grantId: APPROVED_EXTENSION_GRANT_ID,
        ceilings: { requestStarts: 600, browserSeconds: 1800 },
        lapsed: [{ grantId: "successor-test-1", expiresAt: grant.expiresAt }] });
    }
  });

  it("does not let a clock set back re-open a grant the ledger has already written past", () => {
    const grant = successor(bytes);
    const later = Buffer.concat([bytes, Buffer.from(startRow(iso(Date.parse(grant.expiresAt) + 1000)))]);
    expect(resolveApprovedLedgerGrant(later, { successors: [grant], now: new Date() }).grantId).toBe(APPROVED_EXTENSION_GRANT_ID);
  });

  it("refuses rather than falling back when the predecessor itself cannot be validated", () => {
    const grant = successor(bytes);
    const changed = Buffer.from(bytes);
    changed[10] ^= 1;
    for (const now of [new Date(), new Date(Date.parse(grant.expiresAt) + 1)]) {
      expect(() => resolveApprovedLedgerGrant(changed, { successors: [grant], now }))
        .toThrow(expect.objectContaining({ code: "ACQUISITION_GRANT_CONTINUITY_FAILED" }));
    }
  });

  it("refuses an in-force successor whose own recorded baseline is no longer the ledger's prefix", () => {
    const grant = successor(bytes, { baselineSha256: "0".repeat(64) });
    expect(() => resolveApprovedLedgerGrant(bytes, { successors: [grant] }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_GRANT_CONTINUITY_FAILED" }));
    // Once lapsed it no longer grants anything, so its baseline no longer decides anything.
    expect(resolveApprovedLedgerGrant(bytes, { successors: [grant], now: new Date(Date.parse(grant.expiresAt) + 1) }).grantId)
      .toBe(APPROVED_EXTENSION_GRANT_ID);
  });

  it("walks a two-link chain back one link at a time, by name", () => {
    const first = successor(bytes, { expiresAt: iso(Date.now() + DAY) });
    const second = successor(bytes, { grantId: "successor-test-2", predecessorGrantId: "successor-test-1",
      requestStarts: 610, approvedAt: iso(Date.now()), effectiveFrom: iso(Date.now() + DAY), expiresAt: iso(Date.now() + 5 * DAY) });
    expect(resolveApprovedLedgerGrant(bytes, { successors: [first, second] }).grantId).toBe("successor-test-1");
    expect(resolveApprovedLedgerGrant(bytes, { successors: [first, second], now: new Date(Date.now() + 2 * DAY) }).grantId)
      .toBe("successor-test-2");
    expect(resolveApprovedLedgerGrant(bytes, { successors: [first, second], now: new Date(Date.now() + 6 * DAY) }).grantId)
      .toBe(APPROVED_EXTENSION_GRANT_ID);
  });
});

describe("the 45-day bound is exact", () => {
  it("accepts a window of exactly 45 days and refuses one millisecond more", () => {
    const bytes = fs.readFileSync(FIXTURE_431);
    const from = Date.now() - DAY;
    const exact = successor(bytes, { effectiveFrom: iso(from), expiresAt: iso(from + 45 * DAY) });
    expect(validateSuccessorGrants([exact])).toHaveLength(1);
    const over = successor(bytes, { effectiveFrom: iso(from), expiresAt: iso(from + 45 * DAY + 1) });
    expect(() => validateSuccessorGrants([over])).toThrow(expect.objectContaining({ code: "ACQUISITION_GRANT_INVALID" }));
  });
});

describe("a malformed grant refuses admission; it is never skipped", () => {
  const bytes = fs.readFileSync(FIXTURE_431);
  const cases = {
    "no expiry": { expiresAt: null },
    "a non-canonical expiry": { expiresAt: "2026-10-01" },
    "a window longer than 45 days": { expiresAt: iso(Date.now() + 46 * DAY) },
    "an inverted window": { expiresAt: iso(Date.now() - 2 * DAY) },
    "effective before approval": { approvedAt: iso(Date.now()) },
    "an unnamed predecessor": { predecessorGrantId: null },
    "the original 300 as predecessor": { predecessorGrantId: "original-300" },
    "a ceiling that does not raise its predecessor": { requestStarts: 600 },
    "a fractional ceiling": { requestStarts: 600.5 },
    "a moved browser ceiling": { browserSeconds: 3600 },
    "a baseline shorter than the approved one": { baselineLines: 300 },
    "a malformed baseline hash": { baselineSha256: "not-a-hash" },
    "no approval reference": { approvalReference: " " },
    "an unknown field": { note: "extra" },
    "a reused grant id": { grantId: APPROVED_EXTENSION_GRANT_ID },
    "a wrong type": { type: "acquisition-grant" },
  };
  for (const [name, overrides] of Object.entries(cases)) {
    it(name, () => {
      const grant = successor(bytes, overrides);
      expect(() => validateSuccessorGrants([grant])).toThrow(expect.objectContaining({ code: "ACQUISITION_GRANT_INVALID" }));
      expect(() => resolveApprovedLedgerGrant(bytes, { successors: [grant] }))
        .toThrow(expect.objectContaining({ code: "ACQUISITION_GRANT_INVALID" }));
    });
  }
  it("a missing field", () => {
    const { expiresAt: _expiresAt, ...grant } = successor(bytes);
    expect(() => validateSuccessorGrants([grant])).toThrow(expect.objectContaining({ code: "ACQUISITION_GRANT_INVALID" }));
  });
  it("overlapping links", () => {
    const first = successor(bytes);
    const second = successor(bytes, { grantId: "successor-test-2", predecessorGrantId: "successor-test-1",
      requestStarts: 610, effectiveFrom: iso(Date.now()) });
    expect(() => validateSuccessorGrants([first, second])).toThrow(expect.objectContaining({ code: "ACQUISITION_GRANT_INVALID" }));
  });
  it("an unreadable clock", () => {
    expect(() => resolveApprovedLedgerGrant(bytes, { successors: [], now: new Date(NaN) }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_GRANT_INVALID" }));
  });
});

/**
 * The anchor's metered transport path, on a disposable ledger that the approved-path identity
 * lookup resolves to. Same seam as `acquisition-approved-extension.test.mjs`.
 */
function transportFixture(extraStarts) {
  const retained = fs.readFileSync(FIXTURE_431);
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "successor-transport-")));
  cleanups.push(() => fs.rmSync(directory, { recursive: true, force: true }));
  const ledger = path.join(directory, "ledger.jsonl");
  fs.writeFileSync(ledger, Buffer.concat([retained, Buffer.from(Array.from({ length: extraStarts }, () => startRow()).join(""))]));
  control.witnessFile = grantLapseWitnessFileFor(ledger);
  const realpath = fs.realpathSync.bind(fs);
  const readFile = fs.readFileSync.bind(fs);
  let identityCalls = 0;
  vi.spyOn(fs, "realpathSync").mockImplementation((file, ...args) => {
    if (file === ledger) {
      identityCalls += 1;
      if (identityCalls > 1) return APPROVED_ACQUISITION_LEDGER;
    }
    return realpath(file, ...args);
  });
  vi.spyOn(fs, "readFileSync").mockImplementation((file, ...args) => readFile(file === APPROVED_ACQUISITION_LEDGER ? ledger : file, ...args));
  return { ledger, retained, resetIdentity: () => { identityCalls = 0; } };
}

describe("transport admission (the anchor's metered path) honours the grant in force", () => {
  it("admits past 600 while the successor is in force, refuses at its ceiling, and closes on lapse", async () => {
    const { ledger, retained, resetIdentity } = transportFixture(169); // 600 starts
    control.grants = [successor(retained)];
    let dispatched = 0;
    vi.stubGlobal("fetch", async () => { dispatched += 1; return { status: 200 }; });
    accounting = installAcquisitionAccounting({ ledgerPath: ledger, campaign: "offline-successor" });
    expect(accounting.state()).toMatchObject({ starts: 600, remainingStarts: 5, ceilings: { requestStarts: 605 } });
    for (let index = 0; index < 5; index += 1) await fetch("https://example.com", { redirect: "manual" });
    await expect(fetch("https://example.com", { redirect: "manual" })).rejects.toMatchObject({ code: "ACQUISITION_CEILING_REACHED" });
    expect(dispatched).toBe(5);

    // Lapse. Cumulative usage (605) is past the named predecessor's 600: the ledger is closed.
    control.now = new Date(Date.parse(control.grants[0].expiresAt));
    await expect(fetch("https://example.com", { redirect: "manual" })).rejects.toMatchObject({ code: "ACQUISITION_CEILING_REACHED" });
    expect(accounting.state()).toMatchObject({ starts: 605, remainingStarts: 0, ceilings: { requestStarts: 600 } });

    // Restart after the lapse: a fresh installation reads the same closed ledger.
    accounting.restore();
    resetIdentity();
    accounting = installAcquisitionAccounting({ ledgerPath: ledger, campaign: "offline-successor-restart" });
    await expect(fetch("https://example.com", { redirect: "manual" })).rejects.toMatchObject({ code: "ACQUISITION_CEILING_REACHED" });
    expect(dispatched).toBe(5);

    // History is kept exactly: the retained prefix is byte-identical and nothing was rebased.
    const after = fs.readFileSync(ledger);
    expect(after.subarray(0, retained.length).equals(retained)).toBe(true);
    expect(readAcquisitionLedger(ledger).starts).toBe(605);
  });

  it("after a lapse below 600, admits only up to the predecessor's ceiling", async () => {
    const { ledger, retained } = transportFixture(167); // 598 starts
    control.grants = [successor(retained)];
    control.now = new Date(Date.parse(control.grants[0].expiresAt) + 1);
    let dispatched = 0;
    vi.stubGlobal("fetch", async () => { dispatched += 1; return { status: 200 }; });
    accounting = installAcquisitionAccounting({ ledgerPath: ledger, campaign: "offline-successor" });
    await fetch("https://example.com", { redirect: "manual" });
    await fetch("https://example.com", { redirect: "manual" });
    await expect(fetch("https://example.com", { redirect: "manual" })).rejects.toMatchObject({ code: "ACQUISITION_CEILING_REACHED" });
    expect(dispatched).toBe(2);
  });

  it("refuses to install at all under a malformed recorded grant", () => {
    const { ledger, retained } = transportFixture(0);
    control.grants = [successor(retained, { expiresAt: null })];
    vi.stubGlobal("fetch", async () => ({ status: 200 }));
    expect(() => installAcquisitionAccounting({ ledgerPath: ledger, campaign: "offline-successor" }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_GRANT_INVALID" }));
  });
});

/** The scoped path's qualification stand-in for the approved ledger. */
function scopedFixture(extraStarts) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-successor-")));
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
  const ledgerPath = path.join(root, "acquisition-ledger.jsonl");
  const retained = fs.readFileSync(FIXTURE_431);
  fs.writeFileSync(ledgerPath, Buffer.concat([retained, Buffer.from(Array.from({ length: extraStarts }, () => startRow()).join(""))]));
  return { ledgerPath, retained };
}
const scopedRequest = (overrides = {}) => ({ requestId: crypto.randomUUID(), sourceId: "source-0",
  url: "https://www.citi.com/pilot", attemptId: "disposable-attempt", manifestDigest: "a".repeat(64),
  appSnapshotCommit: "b".repeat(40), ...overrides });

describe("scoped admission is bound to one approved scope and its own campaign namespace", () => {
  it("refuses a missing or unknown scope, and a group index outside the scope", () => {
    const { ledgerPath } = scopedFixture(0);
    for (const scope of [undefined, "EXACT_NINE_RECORD_CAPTURE"]) {
      expect(() => admitBoundedWatcherStart({ scope, ledgerPath, groupIndex: 0, qualification: true, request: scopedRequest() }))
        .toThrow(expect.objectContaining({ code: "ACQUISITION_PILOT_INPUT_INVALID" }));
    }
    expect(() => admitBoundedWatcherStart({ scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", ledgerPath, groupIndex: 2, qualification: true, request: scopedRequest() }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_PILOT_INPUT_INVALID" }));
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(431);
  });

  it("meters the two-record scope under its own namespace, never counting the ten-record groups", () => {
    const { ledgerPath } = scopedFixture(0);
    // Five ten-record group-0 starts must not exhaust the two-record group 0 (its own five-start allowance).
    for (let index = 0; index < 5; index += 1) admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath, groupIndex: 0, qualification: true, request: scopedRequest() });
    expect(() => admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath, groupIndex: 0, qualification: true, request: scopedRequest() }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_SOURCE_CEILING_REACHED" }));
    admitBoundedWatcherStart({ scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", ledgerPath, groupIndex: 0, qualification: true, request: scopedRequest() });
    const rows = fs.readFileSync(ledgerPath, "utf8").trim().split("\n").map((line) => JSON.parse(line)).slice(431);
    expect(rows.map((row) => row.campaign)).toEqual([...Array(5).fill("approved-option-b-supervised-pilot-20260912-group-0"),
      "approved-option-b-two-record-pilot-20260929-group-0"]);
  });
});

describe("scoped admission honours the grant in force too", () => {
  it("admits past 600 under the successor, closes on lapse, and a restart stays closed", () => {
    const { ledgerPath, retained } = scopedFixture(169); // 600 starts
    control.grants = [successor(retained)];
    admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath, groupIndex: 0, qualification: true, request: scopedRequest() });
    admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath, groupIndex: 1, qualification: true, request: scopedRequest() });
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(602);
    control.now = new Date(Date.parse(control.grants[0].expiresAt));
    for (const groupIndex of [2, 3]) {
      expect(() => admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath, groupIndex, qualification: true, request: scopedRequest() }))
        .toThrow(expect.objectContaining({ code: "ACQUISITION_CEILING_REACHED" }));
    }
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(602);
    expect(fs.readFileSync(ledgerPath).subarray(0, retained.length).equals(retained)).toBe(true);
  });

  it("without any successor, the scoped ceiling is the approved 600 exactly", () => {
    const { ledgerPath } = scopedFixture(168); // 599
    admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath, groupIndex: 0, qualification: true, request: scopedRequest() });
    expect(() => admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath, groupIndex: 1, qualification: true, request: scopedRequest() }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_CEILING_REACHED" }));
  });

  it("raising the grant does not raise an issued allocation: the lower of the two binds", () => {
    const { ledgerPath, retained } = scopedFixture(0);
    const allocation = { schemaVersion: 2, type: "a6-pilot-start-allocation", allocationId: "successor-allocation",
      appSnapshotCommit: "b".repeat(40), manifestDigest: "a".repeat(64), runtimeRootHash: "c".repeat(64),
      selectionHash: "d".repeat(64), sourceGroupsHash: "e".repeat(64), releaseBindingHash: "f".repeat(64),
      ledgerPath, ledgerPrefixSha256: sha(retained), ledgerPrefixRecords: 431, ledgerPrefixStarts: 431,
      globalConsumedStarts: 431, pilotConsumedStarts: 0, groupConsumedStarts: Array(10).fill(0),
      futurePilotStarts: 20, futureGroupStarts: Array(10).fill(2), choiceARemainingStarts: 118, reserveStarts: 31, globalCeiling: 600 };
    control.grants = [successor(retained)];
    admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath, groupIndex: 0, qualification: true, allocation, request: scopedRequest() });
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(432);
    fs.appendFileSync(ledgerPath, Array.from({ length: 168 }, () => startRow()).join("")); // 600
    // The successor (605) is in force, but the signed allocation says 600: it still refuses.
    expect(() => admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath, groupIndex: 1, qualification: true, allocation, request: scopedRequest() }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_ALLOCATION_INVALID" }));
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(600);
  });

  it("refuses scoped admission under a malformed recorded grant, before appending", () => {
    const { ledgerPath, retained } = scopedFixture(0);
    control.grants = [successor(retained, { predecessorGrantId: "original-300" })];
    expect(() => admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath, groupIndex: 0, qualification: true, request: scopedRequest() }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_GRANT_INVALID" }));
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(431);
  });

  it("refuses scoped admission when the approved extension's own continuity fails, never dropping to 300", () => {
    const { ledgerPath } = scopedFixture(0);
    const bytes = fs.readFileSync(ledgerPath);
    // Beyond the 429-line pilot baseline so only the grant path can notice; the pilot prefix
    // check covers lines 1-429 and the approved baseline covers 1-374, so corrupt line 1.
    const changed = Buffer.from(bytes);
    changed[10] ^= 1;
    fs.writeFileSync(ledgerPath, changed);
    expect(() => admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath, groupIndex: 0, qualification: true, request: scopedRequest() }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_GRANT_CONTINUITY_FAILED" }));
    expect(validateApprovedLedgerBaseline(bytes)).toBeGreaterThan(0);
  });
});

/**
 * Carried finding L1: a lapse observed while nothing was written to the ledger left no trace, so
 * a restart with the clock set back found the grant in force again. The witness beside the
 * ledger is that trace. Every case here sets the clock back to a moment inside the grant's own
 * window, with no ledger row after expiry — exactly the shape `max(clock, latest row)` misses.
 */
describe("a lapse once observed survives a clock set back and a restart (L1)", () => {
  const bytes = fs.readFileSync(FIXTURE_431);
  const witnessIn = () => {
    const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "grant-lapse-witness-")));
    cleanups.push(() => fs.rmSync(directory, { recursive: true, force: true }));
    return path.join(directory, "ledger.jsonl" + GRANT_LAPSE_WITNESS_SUFFIX);
  };

  it("without a witness the resolver alone re-opens the grant — the exposure the witness closes", () => {
    const grant = successor(bytes);
    const inside = new Date(Date.parse(grant.expiresAt) - DAY);
    expect(resolveApprovedLedgerGrant(bytes, { successors: [grant], now: new Date(grant.expiresAt) }).grantId).toBe(APPROVED_EXTENSION_GRANT_ID);
    expect(resolveApprovedLedgerGrant(bytes, { successors: [grant], now: inside }).grantId).toBe("successor-test-1");
  });

  it("the first resolution at expiry witnesses the lapse; every later one honours it whatever the clock says", () => {
    const grant = successor(bytes);
    const lapseWitnessFile = witnessIn();
    const inside = new Date(Date.parse(grant.expiresAt) - DAY);
    // Before expiry nothing is witnessed and nothing is written.
    expect(resolveApprovedLedgerGrant(bytes, { successors: [grant], now: inside, lapseWitnessFile }).grantId).toBe("successor-test-1");
    expect(fs.existsSync(lapseWitnessFile)).toBe(false);
    const atExpiry = resolveApprovedLedgerGrant(bytes, { successors: [grant], now: new Date(grant.expiresAt), lapseWitnessFile });
    expect(atExpiry).toMatchObject({ grantId: APPROVED_EXTENSION_GRANT_ID, lapsed: [{ grantId: "successor-test-1", witnessed: true }] });
    expect([...readGrantLapseWitness(lapseWitnessFile).keys()]).toEqual(["successor-test-1"]);
    expect(fs.statSync(lapseWitnessFile).mode & 0o777).toBe(0o600);
    for (const now of [inside, new Date(grant.effectiveFrom), new Date(Date.parse(grant.expiresAt) - 1)]) {
      expect(resolveApprovedLedgerGrant(bytes, { successors: [grant], now, lapseWitnessFile }))
        .toMatchObject({ grantId: APPROVED_EXTENSION_GRANT_ID, ceilings: { requestStarts: 600 } });
    }
    // Witnessed once: later resolutions read it and add nothing.
    expect(fs.readFileSync(lapseWitnessFile, "utf8").split("\n").filter(Boolean)).toHaveLength(1);
  });

  it("a witnessed first link does not stop a second link from coming into force on its own dates", () => {
    const first = successor(bytes, { expiresAt: iso(Date.now() + DAY) });
    const second = successor(bytes, { grantId: "successor-test-2", predecessorGrantId: "successor-test-1",
      requestStarts: 610, approvedAt: iso(Date.now()), effectiveFrom: iso(Date.now() + DAY), expiresAt: iso(Date.now() + 5 * DAY) });
    const lapseWitnessFile = witnessIn();
    const options = (now) => ({ successors: [first, second], now, lapseWitnessFile });
    expect(resolveApprovedLedgerGrant(bytes, options(new Date(Date.now() + 2 * DAY))).grantId).toBe("successor-test-2");
    // Set back into the first link's window: the first is witnessed lapsed, the second not yet
    // effective, so the approved 600 applies — never the first link again.
    expect(resolveApprovedLedgerGrant(bytes, options(new Date())).grantId).toBe(APPROVED_EXTENSION_GRANT_ID);
    expect(resolveApprovedLedgerGrant(bytes, options(new Date(Date.now() + 6 * DAY))).grantId).toBe(APPROVED_EXTENSION_GRANT_ID);
    expect([...readGrantLapseWitness(lapseWitnessFile).keys()].sort()).toEqual(["successor-test-1", "successor-test-2"]);
    expect(resolveApprovedLedgerGrant(bytes, options(new Date(Date.now() + 2 * DAY))).grantId).toBe(APPROVED_EXTENSION_GRANT_ID);
  });

  it("transport admission: observed by a refused start, then restart with the clock set back — still closed", async () => {
    const { ledger, retained, resetIdentity } = transportFixture(169); // 600 starts
    control.grants = [successor(retained)];
    let dispatched = 0;
    vi.stubGlobal("fetch", async () => { dispatched += 1; return { status: 200 }; });
    accounting = installAcquisitionAccounting({ ledgerPath: ledger, campaign: "offline-successor" });
    await fetch("https://example.com", { redirect: "manual" }); // 601, inside the window
    const beforeLapse = fs.readFileSync(ledger);
    control.now = new Date(Date.parse(control.grants[0].expiresAt) + 1000);
    await expect(fetch("https://example.com", { redirect: "manual" })).rejects.toMatchObject({ code: "ACQUISITION_CEILING_REACHED" });
    // The refusal wrote nothing to the ledger — the case `max(clock, latest row)` cannot see.
    expect(fs.readFileSync(ledger).equals(beforeLapse)).toBe(true);
    expect([...readGrantLapseWitness(control.witnessFile).keys()]).toEqual(["successor-test-1"]);

    accounting.restore();
    resetIdentity();
    control.now = new Date(Date.parse(control.grants[0].expiresAt) - DAY);
    accounting = installAcquisitionAccounting({ ledgerPath: ledger, campaign: "offline-successor-rolled-back" });
    expect(accounting.state()).toMatchObject({ starts: 601, remainingStarts: 0, ceilings: { requestStarts: 600 } });
    await expect(fetch("https://example.com", { redirect: "manual" })).rejects.toMatchObject({ code: "ACQUISITION_CEILING_REACHED" });
    expect(dispatched).toBe(1);
    // Cumulative accounting is exactly what was spent; the witness never touched it.
    expect(readAcquisitionLedger(ledger).starts).toBe(601);
    expect(fs.readFileSync(ledger).subarray(0, retained.length).equals(retained)).toBe(true);
  });

  it("transport admission below 600: after a witnessed lapse the rolled-back clock gets the predecessor's 600, not the successor's 605", async () => {
    const { ledger, retained, resetIdentity } = transportFixture(167); // 598 starts
    control.grants = [successor(retained)];
    vi.stubGlobal("fetch", async () => ({ status: 200 }));
    control.now = new Date(Date.parse(control.grants[0].expiresAt));
    // A status read is enough to observe the lapse.
    expect(installAcquisitionAccounting({ ledgerPath: ledger, campaign: "offline-observe" }).restore()).toBeUndefined();
    expect(fs.existsSync(control.witnessFile)).toBe(true);
    resetIdentity();
    control.now = new Date(Date.parse(control.grants[0].expiresAt) - DAY);
    accounting = installAcquisitionAccounting({ ledgerPath: ledger, campaign: "offline-successor-rolled-back" });
    await fetch("https://example.com", { redirect: "manual" });
    await fetch("https://example.com", { redirect: "manual" });
    await expect(fetch("https://example.com", { redirect: "manual" })).rejects.toMatchObject({ code: "ACQUISITION_CEILING_REACHED" });
    expect(readAcquisitionLedger(ledger).starts).toBe(600);
  });

  it("scoped admission: observed by a refused start, then a restart with the clock set back — still closed", () => {
    const { ledgerPath, retained } = scopedFixture(169); // 600
    control.grants = [successor(retained)];
    admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath, groupIndex: 0, qualification: true, request: scopedRequest() });
    control.now = new Date(Date.parse(control.grants[0].expiresAt) + 1000);
    const beforeLapse = fs.readFileSync(ledgerPath);
    expect(() => admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath, groupIndex: 1, qualification: true, request: scopedRequest() }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_CEILING_REACHED" }));
    expect(fs.readFileSync(ledgerPath).equals(beforeLapse)).toBe(true);
    const witness = grantLapseWitnessFileFor(ledgerPath);
    expect([...readGrantLapseWitness(witness).keys()]).toEqual(["successor-test-1"]);
    control.now = new Date(Date.parse(control.grants[0].expiresAt) - DAY);
    expect(() => admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath, groupIndex: 2, qualification: true, request: scopedRequest() }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_CEILING_REACHED" }));
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(601);
  });

  it("an unreadable witness refuses both admission paths, before anything is appended", async () => {
    const scoped = scopedFixture(0);
    control.grants = [successor(scoped.retained)];
    const witness = grantLapseWitnessFileFor(scoped.ledgerPath);
    for (const content of ["{\"type\":\"acquisition-grant-lapse\"}\n", "not json\n",
      // A row with an extra key (review F7: the key set is part of what makes a row a witness).
      JSON.stringify({ schemaVersion: 1, type: "acquisition-grant-lapse", grantId: "successor-test-1",
        expiresAt: control.grants[0].expiresAt, observedAt: control.grants[0].expiresAt, note: "extra" }) + "\n",
      JSON.stringify({ schemaVersion: 1, type: "acquisition-grant-lapse", grantId: "successor-test-1",
        expiresAt: control.grants[0].expiresAt, observedAt: control.grants[0].expiresAt })]) { // the last is torn
      fs.writeFileSync(witness, content, { mode: 0o600 });
      expect(() => admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath: scoped.ledgerPath, groupIndex: 0, qualification: true, request: scopedRequest() }))
        .toThrow(expect.objectContaining({ code: "ACQUISITION_GRANT_WITNESS_UNREADABLE" }));
    }
    fs.rmSync(witness);
    // A link to a perfectly valid, empty witness: followed, it would read as "nothing lapsed" (review F7).
    const decoy = path.join(path.dirname(scoped.ledgerPath), "decoy-witness.jsonl");
    fs.writeFileSync(decoy, "", { mode: 0o600 });
    fs.symlinkSync(decoy, witness);
    expect(() => admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath: scoped.ledgerPath, groupIndex: 0, qualification: true, request: scopedRequest() }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_GRANT_WITNESS_UNREADABLE" }));
    expect(readAcquisitionLedger(scoped.ledgerPath).starts).toBe(431);

    const transport = transportFixture(0);
    control.grants = [successor(transport.retained)];
    fs.writeFileSync(control.witnessFile, "not json\n", { mode: 0o600 });
    vi.stubGlobal("fetch", async () => ({ status: 200 }));
    expect(() => installAcquisitionAccounting({ ledgerPath: transport.ledger, campaign: "offline-successor" }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_GRANT_WITNESS_UNREADABLE" }));
  });

  it("a lapse that cannot be witnessed is refused, not answered in a way a restart could reverse", () => {
    const { ledgerPath, retained } = scopedFixture(0);
    control.grants = [successor(retained)];
    control.now = new Date(Date.parse(control.grants[0].expiresAt));
    // A directory where the witness file would go: the open for append fails.
    fs.mkdirSync(grantLapseWitnessFileFor(ledgerPath));
    expect(() => admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath, groupIndex: 0, qualification: true, request: scopedRequest() }))
      .toThrow(expect.objectContaining({ code: expect.stringMatching(/^ACQUISITION_GRANT_WITNESS_UN(READABLE|WRITABLE)$/u) }));
    fs.rmdirSync(grantLapseWitnessFileFor(ledgerPath));
    // A witness that can be read but not appended to: the lapse is new, so it must be written.
    fs.writeFileSync(grantLapseWitnessFileFor(ledgerPath), "", { mode: 0o400 });
    expect(() => admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath, groupIndex: 0, qualification: true, request: scopedRequest() }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_GRANT_WITNESS_UNWRITABLE" }));
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(431);
  });

  it("with no successor recorded, creates no fixture witness and preserves any approved-ledger witness", () => {
    const approvedWitness = grantLapseWitnessFileFor(APPROVED_ACQUISITION_LEDGER);
    const retained = fs.existsSync(approvedWitness) ? fs.readFileSync(approvedWitness) : null;
    const retainedStat = retained === null ? null : fs.statSync(approvedWitness);
    const { ledgerPath } = scopedFixture(0);
    admitBoundedWatcherStart({ scope: "EXACT_TEN_RECORD_CAPTURE", ledgerPath, groupIndex: 0, qualification: true, request: scopedRequest() });
    expect(fs.existsSync(grantLapseWitnessFileFor(ledgerPath))).toBe(false);
    // Preserve the real witness if present; never open or modify the approved ledger.
    expect(fs.existsSync(approvedWitness)).toBe(retained !== null);
    if (retained !== null) {
      expect(fs.readFileSync(approvedWitness)).toEqual(retained);
      expect(fs.statSync(approvedWitness)).toMatchObject(Object.fromEntries(
        ["dev", "ino", "mode", "nlink", "size", "mtimeMs", "ctimeMs"].map(key => [key, retainedStat[key]]),
      ));
    }
  });
});
