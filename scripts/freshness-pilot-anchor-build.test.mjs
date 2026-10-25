// The anchor build's two production guards: that its capture was actually metered, and that
// evidence lifetime follows the surface's declared freshness rather than a constant.
//
// The build's happy path is qualified where it belongs — connected, through the fixture's real
// captures and role signatures and the accepted runtime's own reader
// (`freshness-pilot-record-release.test.mjs`, and the exact lane). What is tested here is the
// refusals, which that path by construction never reaches.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assertOriginalPilotAnchorReceipt, assertAnchorCaptureMetered, buildPilotAnchorReceiptBindings, surfaceEvidenceLifetimeMs, pilotAnchorReceipt, renewPilotAnchor,
  retainedPrefixBoundary, installChildAcquisitionAccounting, PILOT_ANCHOR_CAMPAIGN,
} from "./freshness-pilot-anchor-build.mjs";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const cleanups = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });

function ledgerFile(rows) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "anchor-metering-")));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "acquisition-ledger.jsonl");
  fs.writeFileSync(file, rows.map((row) => JSON.stringify(row) + "\n").join(""));
  return file;
}

const retained = Array.from({ length: 4 }, (_item, index) => ({
  host: "example.test", transport: "https.request", type: "START",
  at: "2026-09-20T0" + index + ":00:00.000Z", campaign: "earlier-work",
}));
const prefixSha = sha(Buffer.from(retained.map((row) => JSON.stringify(row) + "\n").join("")));
const anchorStart = (index, campaign = PILOT_ANCHOR_CAMPAIGN) => ({
  host: "issuer-" + index + ".test", transport: "https.request", type: "START",
  at: "2026-09-22T12:0" + index + ":00.000Z", campaign,
});

describe("an anchor capture that was not metered is refused", () => {
  it("accepts a capture that appended one start per source under its own campaign", () => {
    const file = ledgerFile([...retained, ...Array.from({ length: 10 }, (_item, index) => anchorStart(index % 10))]);
    expect(assertAnchorCaptureMetered({ ledgerPath: file, beforeBytesSha256: prefixSha, expectedSourceCount: 10 }))
      .toMatchObject({ campaign: PILOT_ANCHOR_CAMPAIGN, appendedStarts: 10, prefixLines: 4, totalStarts: 14 });
  });

  it("refuses when the ledger did not grow — the fetches happened outside the accounting", () => {
    // This is the real defect the guard exists for: FULL-mode runs admit nothing
    // (`lib/request-admission.mjs:78` is SCOPED-only), so an unguarded anchor build fetches
    // for real and records nothing at all.
    const file = ledgerFile(retained);
    expect(() => assertAnchorCaptureMetered({ ledgerPath: file, beforeBytesSha256: prefixSha, expectedSourceCount: 10 }))
      .toThrow(/ANCHOR_CAPTURE_NOT_METERED/);
  });

  it("refuses a partially metered capture", () => {
    const file = ledgerFile([...retained, anchorStart(0), anchorStart(1)]);
    expect(() => assertAnchorCaptureMetered({ ledgerPath: file, beforeBytesSha256: prefixSha, expectedSourceCount: 10 }))
      .toThrow(/ANCHOR_CAPTURE_NOT_METERED/);
  });

  it("refuses appended rows that belong to another campaign", () => {
    const file = ledgerFile([...retained,
      ...Array.from({ length: 9 }, (_item, index) => anchorStart(index)), anchorStart(9, "some-other-pass")]);
    expect(() => assertAnchorCaptureMetered({ ledgerPath: file, beforeBytesSha256: prefixSha, expectedSourceCount: 10 }))
      .toThrow(/ANCHOR_CAPTURE_CAMPAIGN_MISMATCH/);
  });

  it("refuses a ledger with blank lines injected into its retained region", () => {
    // The prefix used to be re-derived by re-joining parsed lines, which dropped blanks and let
    // a rewritten retained region hash the same. Byte slices cannot.
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "anchor-blank-")));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, "acquisition-ledger.jsonl");
    const rows = retained.map((row) => JSON.stringify(row) + "\n");
    rows.splice(2, 0, "\n");
    fs.writeFileSync(file, rows.join("") + Array.from({ length: 10 }, (_item, index) =>
      JSON.stringify(anchorStart(index)) + "\n").join(""));
    expect(() => assertAnchorCaptureMetered({ ledgerPath: file, beforeBytesSha256: prefixSha, expectedSourceCount: 10 }))
      .toThrow(/ANCHOR_LEDGER_PREFIX_NOT_RETAINED/);
  });

  it("finds the retained prefix only at the front of the file", () => {
    const bytes = Buffer.from("a\nb\nc\n");
    expect(retainedPrefixBoundary(bytes, sha(Buffer.from("a\nb\n")))).toBe(4);
    expect(retainedPrefixBoundary(bytes, sha(bytes))).toBe(bytes.length);
    expect(retainedPrefixBoundary(bytes, sha(Buffer.from("b\nc\n")))).toBe(-1);
  });

  it("refuses a rewritten ledger, even one that still ends with the right rows", () => {
    const file = ledgerFile([{ ...retained[0], campaign: "rewritten" }, ...retained.slice(1),
      ...Array.from({ length: 10 }, (_item, index) => anchorStart(index))]);
    expect(() => assertAnchorCaptureMetered({ ledgerPath: file, beforeBytesSha256: prefixSha, expectedSourceCount: 10 }))
      .toThrow(/ANCHOR_LEDGER_PREFIX_NOT_RETAINED/);
  });

  it("refuses a capture that spent more than its stated allowance", () => {
    const file = ledgerFile([...retained, ...Array.from({ length: 14 }, (_item, index) => anchorStart(index % 10))]);
    expect(() => assertAnchorCaptureMetered({ ledgerPath: file, beforeBytesSha256: prefixSha,
      expectedSourceCount: 10, maximumStarts: 12 })).toThrow(/ANCHOR_CAPTURE_EXCEEDED_ALLOWANCE/);
  });

  it("matches a cohort host written without the www. the ledger records", () => {
    const file = ledgerFile([...retained, ...Array.from({ length: 10 }, (_item, index) =>
      ({ ...anchorStart(index), host: "www.citi.com" }))]);
    expect(assertAnchorCaptureMetered({ ledgerPath: file, beforeBytesSha256: prefixSha,
      expectedSourceCount: 10, expectedHosts: ["citi.com"] }).observedHosts).toEqual(["citi.com"]);
  });

  it.each(["unrelated.test", "issuer-0.test.evil.test", "", null, 12])("refuses an extra unapproved or invalid host %s after full expected coverage", host => {
    const file = ledgerFile([...retained, anchorStart(0), anchorStart(1), { ...anchorStart(2), host }]);
    const before = fs.readFileSync(file);
    expect(() => assertAnchorCaptureMetered({ ledgerPath: file, beforeBytesSha256: prefixSha,
      expectedSourceCount: 2, expectedHosts: ["issuer-0.test", "issuer-1.test"], maximumStarts: 4 }))
      .toThrow(typeof host === "number" ? /ANCHOR_LEDGER_UNREADABLE/ : /ANCHOR_CAPTURE_UNEXPECTED_HOST/);
    expect(fs.readFileSync(file)).toEqual(before);
  });

  it.each([null, "issuer-0.test", [null], [12], [""], ["  "], ["www."]].map(value => [value]))("refuses a malformed explicit host policy %s", expectedHosts => {
    const file = ledgerFile([...retained, anchorStart(0)]);
    expect(() => assertAnchorCaptureMetered({ ledgerPath: file, beforeBytesSha256: prefixSha,
      expectedSourceCount: 1, expectedHosts })).toThrow(/ANCHOR_HOST_POLICY_INVALID/);
  });

  it("accepts repeated approved hosts for several sources and charged hops", () => {
    const file = ledgerFile([...retained, anchorStart(0), anchorStart(0), anchorStart(1), anchorStart(1)]);
    expect(assertAnchorCaptureMetered({ ledgerPath: file, beforeBytesSha256: prefixSha,
      expectedSourceCount: 2, expectedHosts: ["issuer-0.test", "issuer-0.test", "issuer-1.test"], maximumStarts: 4 }))
      .toMatchObject({ appendedStarts: 4, observedHosts: ["issuer-0.test", "issuer-1.test"] });
  });

  it("requires its own inputs rather than defaulting them", () => {
    const file = ledgerFile(retained);
    expect(() => assertAnchorCaptureMetered({ ledgerPath: file, beforeBytesSha256: "short", expectedSourceCount: 10 }))
      .toThrow(/ANCHOR_LEDGER_PREFIX_REQUIRED/);
    expect(() => assertAnchorCaptureMetered({ ledgerPath: file, beforeBytesSha256: prefixSha, expectedSourceCount: 0 }))
      .toThrow(/ANCHOR_SOURCE_COUNT_REQUIRED/);
  });
});

describe("evidence lifetime follows the surface, not a constant", () => {
  const plan = { surfaceSummaries: [
    { surfaceId: "REWARDS_CATALOG", freshnessSlaDays: 1 },
    { surfaceId: "SLOWER_SURFACE", freshnessSlaDays: 7 },
  ] };

  it("reads the declared freshness SLA of the record's own surface", () => {
    expect(surfaceEvidenceLifetimeMs(plan, "REWARDS_CATALOG")).toBe(86_400_000);
    expect(surfaceEvidenceLifetimeMs(plan, "SLOWER_SURFACE")).toBe(7 * 86_400_000);
  });

  it("refuses a surface that declares no usable freshness", () => {
    expect(() => surfaceEvidenceLifetimeMs(plan, "ABSENT")).toThrow(/ANCHOR_SURFACE_FRESHNESS_SLA_REQUIRED/);
    expect(() => surfaceEvidenceLifetimeMs({ surfaceSummaries: [{ surfaceId: "X", freshnessSlaDays: 0 }] }, "X"))
      .toThrow(/ANCHOR_SURFACE_FRESHNESS_SLA_REQUIRED/);
  });
});

describe("an anchor renewal cannot skip its own metering", () => {
  const anchorOf = (dir) => ({
    directory: path.join(dir, "release"), bindings: [{ expiresAt: "2026-09-23T06:00:00.000Z" }],
    verified: {}, release: { manifest: { releaseId: "pilot-anchor-1", appSnapshotCommit: "a".repeat(40),
      bundleCanonicalHash: "b".repeat(64), receiptBridgeBundleCanonicalHash: "c".repeat(64),
      rawEvidenceBreadth: { numerator: 10, denominator: 339, percent: 2.95, fullCurrent: false } } },
  });

  function renewal({ scoped = 0, anchor = 10, captureStatus = 0 } = {}) {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "anchor-renewal-")));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, "acquisition-ledger.jsonl");
    fs.writeFileSync(file, retained.map((row) => JSON.stringify(row) + "\n").join(""));
    const captureAttempt = vi.fn(async () => {
      // The capture appends whatever accounting saw — nothing at all if it was not installed.
      fs.appendFileSync(file, Array.from({ length: anchor }, (_item, index) =>
        JSON.stringify(anchorStart(index)) + "\n").join("")
        + Array.from({ length: scoped }, () => JSON.stringify(anchorStart(0, "other")) + "\n").join(""));
      return { status: captureStatus, stderr: captureStatus === 0 ? "" : "capture blew up" };
    });
    const assemble = vi.fn(async () => anchorOf(dir));
    return { file, captureAttempt, assemble, dir };
  }

  it("captures, proves the capture was metered, then assembles and describes", async () => {
    const { file, captureAttempt, assemble } = renewal();
    const result = await renewPilotAnchor({ ledgerPath: file, expectedSourceCount: 10,
      expectedHosts: Array.from({ length: 10 }, (_, index) => "issuer-" + index + ".test"), captureAttempt, assemble, stateRoot: "/pilot",
      generatedAt: "2026-09-22T12:00:00.000Z" });
    expect(captureAttempt).toHaveBeenCalledOnce();
    expect(assemble).toHaveBeenCalledOnce();
    expect(result.metering).toMatchObject({ campaign: PILOT_ANCHOR_CAMPAIGN, appendedStarts: 10 });
    expect(result.receipt.acquisition).toEqual(result.metering);
    // Metering is proven before anything is assembled.
    expect(captureAttempt.mock.invocationCallOrder[0]).toBeLessThan(assemble.mock.invocationCallOrder[0]);
  });

  it("refuses an unmetered capture BEFORE assembling anything", async () => {
    const { file, captureAttempt, assemble } = renewal({ anchor: 0 });
    await expect(renewPilotAnchor({ ledgerPath: file, expectedSourceCount: 10,
      expectedHosts: ["issuer-0.test"], captureAttempt, assemble, stateRoot: "/pilot",
      generatedAt: "2026-09-22T12:00:00.000Z" }))
      .rejects.toThrow(/ANCHOR_CAPTURE_NOT_METERED/);
    expect(captureAttempt).toHaveBeenCalledOnce();
    expect(assemble).not.toHaveBeenCalled();
  });

  it("refuses a capture whose rows belong to another campaign", async () => {
    const { file, captureAttempt, assemble } = renewal({ anchor: 9, scoped: 1 });
    await expect(renewPilotAnchor({ ledgerPath: file, expectedSourceCount: 10,
      expectedHosts: ["issuer-0.test"], captureAttempt, assemble, stateRoot: "/pilot",
      generatedAt: "2026-09-22T12:00:00.000Z" }))
      .rejects.toThrow(/ANCHOR_CAPTURE_CAMPAIGN_MISMATCH/);
    expect(assemble).not.toHaveBeenCalled();
  });

  it("refuses extra-host acquisition before assembly and preserves the spent ledger", async () => {
    const file = ledgerFile(retained), assemble = vi.fn();
    await expect(renewPilotAnchor({ ledgerPath: file, expectedSourceCount: 2,
      expectedHosts: ["issuer-0.test", "issuer-1.test"], maximumStarts: 4,
      captureAttempt: async () => {
        for (const index of [0, 1, 2]) fs.appendFileSync(file, JSON.stringify(anchorStart(index)) + "\n");
        return { status: 0 };
      }, assemble, stateRoot: path.dirname(file), generatedAt: "2026-09-22T12:00:00.000Z" })).rejects.toThrow(/ANCHOR_CAPTURE_UNEXPECTED_HOST/);
    expect(assemble).not.toHaveBeenCalled();
    expect(fs.readFileSync(file, "utf8").trim().split("\n")).toHaveLength(retained.length + 3);
  });

  it("refuses when the capture itself failed, and never assembles", async () => {
    const { file, captureAttempt, assemble } = renewal({ captureStatus: 1 });
    await expect(renewPilotAnchor({ ledgerPath: file, expectedSourceCount: 10,
      expectedHosts: ["issuer-0.test"], captureAttempt, assemble, stateRoot: "/pilot",
      generatedAt: "2026-09-22T12:00:00.000Z" }))
      .rejects.toThrow(/ANCHOR_CAPTURE_FAILED/);
    expect(assemble).not.toHaveBeenCalled();
  });

  it("requires the cohort's host list, so coverage cannot be silently skipped", async () => {
    const { file, captureAttempt, assemble } = renewal();
    await expect(renewPilotAnchor({ ledgerPath: file, expectedSourceCount: 10,
      captureAttempt, assemble, stateRoot: "/pilot", generatedAt: "2026-09-22T12:00:00.000Z" }))
      .rejects.toThrow(/ANCHOR_EXPECTED_HOSTS_REQUIRED/);
    await expect(renewPilotAnchor({ ledgerPath: file, expectedSourceCount: 10, expectedHosts: [],
      captureAttempt, assemble, stateRoot: "/pilot", generatedAt: "2026-09-22T12:00:00.000Z" }))
      .rejects.toThrow(/ANCHOR_EXPECTED_HOSTS_REQUIRED/);
    expect(captureAttempt).not.toHaveBeenCalled();
  });

  it("requires both of its steps", async () => {
    const { file, assemble } = renewal();
    await expect(renewPilotAnchor({ ledgerPath: file, expectedSourceCount: 10, assemble }))
      .rejects.toThrow(/ANCHOR_RENEWAL_STEPS_REQUIRED/);
  });
});

describe("the build receipt states when the anchor stops being usable", () => {
  it("reports the earliest binding expiry, not the latest", () => {
    const release = { manifest: { releaseId: "pilot-anchor-1", appSnapshotCommit: "a".repeat(40),
      bundleCanonicalHash: "b".repeat(64), receiptBridgeBundleCanonicalHash: "c".repeat(64),
      rawEvidenceBreadth: { numerator: 2, denominator: 339, percent: 0.59, fullCurrent: false } } };
    const receipt = pilotAnchorReceipt({
      release, verified: {}, stateRoot: "/pilot", directory: "/pilot/record-release/current",
      generatedAt: "2026-09-22T12:00:00.000Z",
      metering: { campaign: PILOT_ANCHOR_CAMPAIGN, appendedStarts: 10 },
      bindings: [
        { expiresAt: "2026-09-23T12:00:00.000Z" },
        { expiresAt: "2026-09-23T06:00:00.000Z" },
      ],
    });
    expect(receipt.evidenceUsableUntil).toBe("2026-09-23T06:00:00.000Z");
    expect(receipt.acquisition).toEqual({ campaign: PILOT_ANCHOR_CAMPAIGN, appendedStarts: 10 });
    expect(receipt.registration.command).toContain("--expected-app-commit");
    // The receipt describes a build; it must never read as a registration or a promotion.
    expect(receipt.registration.note).toMatch(/neither registers nor promotes/);
  });

  it("refuses to describe a build with no metering evidence", () => {
    const release = { manifest: { releaseId: "pilot-anchor-1", appSnapshotCommit: "a".repeat(40),
      bundleCanonicalHash: "b".repeat(64), receiptBridgeBundleCanonicalHash: "c".repeat(64),
      rawEvidenceBreadth: { numerator: 0, denominator: 339, percent: 0, fullCurrent: false } } };
    const base = { release, verified: {}, stateRoot: "/pilot", directory: "/pilot/current",
      generatedAt: "2026-09-22T12:00:00.000Z", bindings: [{ expiresAt: "2026-09-23T06:00:00.000Z" }] };
    expect(() => pilotAnchorReceipt({ ...base, metering: null }))
      .toThrow(/ANCHOR_RECEIPT_METERING_EVIDENCE_REQUIRED/);
    expect(() => pilotAnchorReceipt({ ...base, metering: { campaign: PILOT_ANCHOR_CAMPAIGN } }))
      .toThrow(/ANCHOR_RECEIPT_METERING_EVIDENCE_REQUIRED/);
  });
});

describe("the capturing child refuses to run unaccounted", () => {
  it("refuses when the ledger or the accounting module is not named", async () => {
    await expect(installChildAcquisitionAccounting({})).rejects.toThrow(/ANCHOR_CHILD_ACCOUNTING_UNCONFIGURED/);
    await expect(installChildAcquisitionAccounting({ CC_ACQUISITION_LEDGER: "/tmp/x" }))
      .rejects.toThrow(/ANCHOR_CHILD_ACCOUNTING_UNCONFIGURED/);
    await expect(installChildAcquisitionAccounting({
      CC_ACQUISITION_LEDGER: "/tmp/x", CATALYST_ANCHOR_ACCOUNTING_MODULE: "/nonexistent/accounting.mjs",
    })).rejects.toThrow(/ANCHOR_ACCOUNTING_MODULE_MISSING/);
  });

  it("refuses a module that does not export the accounting installer", async () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "anchor-preload-")));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const module = path.join(dir, "not-accounting.mjs");
    fs.writeFileSync(module, "export const nothing = 1;\n");
    await expect(installChildAcquisitionAccounting({
      CC_ACQUISITION_LEDGER: path.join(dir, "ledger.jsonl"), CATALYST_ANCHOR_ACCOUNTING_MODULE: module,
    })).rejects.toThrow(/ANCHOR_ACCOUNTING_MODULE_INVALID/);
  });
});

describe("each binding's observation instant is its own receipt's retrieval time", () => {
  // The accepted reader requires `source.observedAt === receipt.retrievedAt` exactly; the connected
  // path proves the happy case with staggered retrievals (freshness-pilot-anchor-renewal.test.mjs).
  // Here: a receipt whose retrieval time is not a canonical instant is refused before any proof is
  // resolved or anything is signed.
  const stubs = (retrievedAt) => ({
    html: { hashCatalogRecordHtmlProofContract: () => "c".repeat(64), deriveCatalogRecordHtmlProofExtract: () => Buffer.from("x") },
    hashJson: () => "h".repeat(64), plan: { records: [], surfaceSummaries: [] },
    records: [{ surfaceId: "REWARDS_CATALOG", recordId: "r", requiredAssertions: [] }],
    exported: { artifacts: [{ name: "captures/" + "a".repeat(64) + ".bin", bytes: Buffer.from("x") }] },
    receipts: [{ sourceId: "s", capture: { contentHash: "a".repeat(64) }, retrievedAt }],
    approvalSetBySourceId: new Map([["s", { approvalSetCanonicalHash: "b".repeat(64) }]]),
    sourceIdForRecord: () => "s", evidenceLifetimeMsFor: () => 60_000, proofSpec: { records: [] },
  });
  for (const retrievedAt of [undefined, "2026-09-22T12:00:00Z", "yesterday", 1_758_542_400_000]) {
    it(`refuses ${JSON.stringify(retrievedAt)}`, () => {
      expect(() => buildPilotAnchorReceiptBindings(stubs(retrievedAt)))
        .toThrow(expect.objectContaining({ code: "ANCHOR_RECEIPT_RETRIEVAL_TIME_INVALID" }));
    });
  }
});


describe("C188 original receipt identity also retains its original nested data",()=>{
  const receipt=()=>pilotAnchorReceipt({release:{manifest:{releaseId:"pilot-receipt-TEST",appSnapshotCommit:"a".repeat(40),
    bundleCanonicalHash:"b".repeat(64),receiptBridgeBundleCanonicalHash:"c".repeat(64),rawEvidenceBreadth:{numerator:2,denominator:341,percent:0.59,fullCurrent:false}}},
    verified:{},stateRoot:"/TEST-state",directory:"/TEST-state/pilot-anchors/staging/original",generatedAt:"2026-10-25T14:00:00.000Z",
    bindings:[{expiresAt:"2026-10-26T14:00:00.000Z"}],metering:{campaign:PILOT_ANCHOR_CAMPAIGN,appendedStarts:2}});
  it("accepts the original producer object but refuses cloned or caller-shaped receipt identities",()=>{
    const value=receipt();expect(assertOriginalPilotAnchorReceipt(value)).toEqual({originalReceiptDataUnchanged:true,executionAuthority:false});
    for(const fake of[{...value},JSON.parse(JSON.stringify(value)),{},null])expect(()=>assertOriginalPilotAnchorReceipt(fake)).toThrow();
  });
  it.each(["acquisition","rawEvidence","registration","getter","proxy"])("refuses nested %s mutation on the genuine producer receipt",kind=>{
    const value=receipt();let hooks=0;assertOriginalPilotAnchorReceipt(value);
    if(kind==="acquisition")value.acquisition.appendedStarts=0;
    if(kind==="rawEvidence")value.rawEvidence.numerator=341;
    if(kind==="registration")value.registration.command.push("--tampered");
    if(kind==="getter")Object.defineProperty(value.acquisition,"appendedStarts",{enumerable:true,get(){hooks++;throw Error("getter must not run");}});
    if(kind==="proxy")value.registration.command=new Proxy(value.registration.command,{get(){hooks++;throw Error("proxy must not run");}});
    expect(()=>assertOriginalPilotAnchorReceipt(value)).toThrow();expect(hooks).toBe(0);
  });
});
