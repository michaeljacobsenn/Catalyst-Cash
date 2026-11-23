// Opt-in qualification against the pinned local source, copied into disposable TEST state only.
import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { A6_C265_FINITE_SOURCE as source, A6_C265_FINITE_CAPACITY as capacity,
  A6_C265_FINITE_CAPACITY_SHA256, A6_C265_FINITE_PILOT_DECISION,
  a6FinitePilotProgrammeWindows, validateA6AcquisitionWindow } from "../shared/a6FreshnessCapacity.js";
import { validateA6PilotAllocation } from "../shared/a6PilotAllocation.js";
import { a6PilotScopeCampaign } from "../shared/a6PilotScopes.js";
import { finitePilotWindowsForTest } from "./test-helpers/finite-pilot-window-fixture.mjs";
import { C267_FINITE_TRANSPORT_POLICY, C267_FINITE_TRANSPORT_POLICY_SHA256 as policyHash,
  prospectiveWindowTransportTarget } from "./acquisition-prospective-transport-policy.mjs";
import { validateProspectiveWindowRecords, inspectProspectiveWindowStartHistory,
  prospectiveWindowResolverUnder, resolveRecordedProspectiveWindow } from "./acquisition-prospective-window.mjs";
import { assertC265FiniteAllocationPrefix, inspectC265FinitePilotAccounting } from "./acquisition-prospective-integration.mjs";
import { assertFiniteAccountingObservation, assertFiniteJournalContinuation, finiteProgrammeMatchesAllocation } from "./freshness-pilot-protected-context.mjs";
import { assertK1OriginalFiniteFullStartSuffix, assertK1OriginalFiniteStart, assertK1OriginalFullStartSuffix } from "./freshness-k1-full-starts.mjs";
import { createProspectiveRegistrationCaptureUnder, createProspectiveRegistrationCapture,
  createProspectiveFullCapture, createProspectiveFullCaptureUnder, createProspectiveScopedCapture } from "./acquisition-grant-ledger.mjs";
import { createDisposableNativeRewards, prepareDisposableNativeRegistry } from "./test-helpers/disposable-native-rewards.mjs";
import { buildCurrentPilotTestPlan } from "./test-helpers/current-pilot-test-cohort.mjs";
import { layGovernedRegistrationBase } from "./test-helpers/governed-pilot-release.mjs";
import { readK1ProductionFullPackage } from "./freshness-k1-production-full-package.mjs";
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const canonical = value => JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const Q = "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/automated-freshness-resume-20261011";
const ledgerPath = capacity.ledgerPath, actualJournal = ledgerPath + ".prospective-integration-attempts.jsonl";
function programme() {
  const starts = Array.from({ length: 8 }, (_value, index) => `2026-11-${14 + index}T14:00:00.000Z`);
  const value = finitePilotWindowsForTest({ starts, baselineLines: 1367, baselineStarts: 1367,
    baselineSha256: source.ledgerSha256 })[0];
  return a6FinitePilotProgrammeWindows({ ...value, schemaVersion: 15, approvalDecision: A6_C265_FINITE_PILOT_DECISION,
    transportPolicySha256: policyHash, baselineLines: 1367, baselineStarts: 1367, baselineSha256: source.ledgerSha256,
    operatingCeilingBefore: 1431, operatingCeiling: 1423, globalCeiling: 1514,
    sourceRecordSha256: source.recordSha256, capacityPolicySha256: A6_C265_FINITE_CAPACITY_SHA256 });
}
const target = phase => C267_FINITE_TRANSPORT_POLICY.targets.find(row => row.phase === phase);
function start(record, phase = "registrationOnePay", ordinal = 1, groupIndex = 0) {
  const item = C267_FINITE_TRANSPORT_POLICY.targets.find(row => row.phase === phase && row.groupIndex === groupIndex);
  return { type: "START", at: record.effectiveFrom, campaign: phase === "scoped" ? a6PilotScopeCampaign(record.scope, groupIndex) : "C267-TEST-GENERAL",
    host: new URL(item.initialUrl).hostname, transport: phase === "scoped" ? "watcher-pinned-https:" + "b".repeat(64) : "accounted:" + sha(record.windowId + phase + groupIndex).slice(0, 32) + ":" + ordinal,
    acquisition: { schemaVersion: 1, windowId: record.windowId, recordSha256: sha(canonical(record)), policySha256: policyHash,
      phase, initialUrl: item.initialUrl, url: item.initialUrl, method: item.method, ordinal,
      attemptId: sha(record.windowId + phase + groupIndex).slice(0, 32) } };
}
describe("C267 exact finite metadata remains inactive", () => {
  it("retains legacy-v9 refusal, exact capacities and pilot-only targets", () => {
    const records = programme();
    expect(records).toHaveLength(8); expect(capacity).toMatchObject({ globalCeiling: 1514, operatingCeiling: 1431, reservationStarts: 103 });
    expect(() => validateA6AcquisitionWindow({ ...records[0], schemaVersion: 9 })).toThrow();
    expect(C267_FINITE_TRANSPORT_POLICY.targets).toHaveLength(6);
    expect(() => prospectiveWindowTransportTarget(records[0], { phase: "integration", initialUrl: "https://www.ymca.org/" })).toThrow();
    expect(resolveRecordedProspectiveWindow(null).status).toBe("HELD_NOT_RECORDED");
  });
  it("binds the current recorded window to the exact signed allocation chain", () => {
    const windows = programme(), allocation = { schemaVersion: 6, acquisitionWindow: windows[0] };
    const observation = { status: "RECORDED_WINDOW_BOUND_METADATA", window: windows[4], windows };
    expect(finiteProgrammeMatchesAllocation(observation, allocation)).toBe(true);
    expect(finiteProgrammeMatchesAllocation({ ...observation, status: "EXPIRED" }, allocation)).toBe(false);
    expect(finiteProgrammeMatchesAllocation({ ...observation, windows: windows.slice(1) }, allocation)).toBe(false);
    expect(finiteProgrammeMatchesAllocation({ ...observation, window: { ...observation.window, windowId: "foreign" } }, allocation)).toBe(false);
    const changed = { ...allocation, acquisitionWindow: { ...windows[0], approvalReference: windows[0].approvalReference + " changed" } };
    expect(finiteProgrammeMatchesAllocation(observation, changed)).toBe(false);
    expect(finiteProgrammeMatchesAllocation(observation, { ...allocation, schemaVersion: 5 })).toBe(false);
  });
  it.each(["baseline", "source", "capacity", "programme", "global", "phase"])("refuses %s metadata substitution", fault => {
    const record = structuredClone(programme()[0]);
    if (fault === "baseline") record.baselineStarts++;
    if (fault === "source") record.sourceRecordSha256 = "f".repeat(64);
    if (fault === "capacity") record.capacityPolicySha256 = "f".repeat(64);
    if (fault === "programme") record.programme.baselineSha256 = "f".repeat(64);
    if (fault === "global") record.globalCeiling++;
    if (fault === "phase") record.phaseMaxima.scoped = 4;
    expect(() => validateA6AcquisitionWindow(record)).toThrow();
  });
});

describe("the original FULL parent reconciles its finite ledger suffix", () => {
  const window = programme()[1], recordSha256 = sha(canonical(window));
  const row = (group, ordinal = 1) => ({ ...start(window, "anchor", ordinal, group), campaign: "pilot-record-anchor-capture" });
  const encode = rows => Buffer.from(rows.map(value => JSON.stringify(value) + "\n").join(""));
  const check = (suffix, changes = {}) => {
    const beforeBytes = encode([start(programme()[0])]);
    const input = { beforeBytes, afterBytes: Buffer.concat([beforeBytes, encode(suffix)]),
      attemptId: "full-00000000-0000-4000-8000-000000000001", startedAt: window.effectiveFrom,
      completedAt: new Date(Date.parse(window.effectiveFrom) + 60000).toISOString(),
      expectedHosts: ["onepay.com", "paypal.com"],
      expectedSources: [0, 1].map(group => ({ sourceId: "source-" + group, url: row(group).acquisition.initialUrl })),
      recordedWindow: { status: "RECORDED_WINDOW_BOUND_METADATA", window, recordSha256 }, ...changes };
    return { input, starts: () => assertK1OriginalFiniteFullStartSuffix(input) };
  };
  it("preserves the exact two-source attribution, including native confirmation", () => {
    const suffix = [row(0), row(0, 2), row(1), row(1, 2)];
    const { input, starts } = check(suffix);
    expect(starts()).toEqual(suffix);
    expect(() => assertK1OriginalFullStartSuffix(input)).toThrow("K1_FULL_START_SUFFIX_REFUSED");
  });
  it("recognizes the SCOPED record without treating another phase or window as an owned dispatch", () => {
    const recordedWindow = { status: "RECORDED_WINDOW_BOUND_METADATA", window, recordSha256 };
    const scoped = start(window, "scoped"), initialUrl = scoped.acquisition.initialUrl;
    const options = { recordedWindow, phase: "scoped", initialUrl };
    expect(assertK1OriginalFiniteStart(scoped, options)).toEqual(scoped.acquisition);
    expect(() => assertK1OriginalFiniteStart(scoped, { ...options, phase: "anchor" })).toThrow("K1_FULL_START_SUFFIX_REFUSED");
    expect(() => assertK1OriginalFiniteStart(scoped, { ...options, recordedWindow: { ...recordedWindow, window: programme()[2] } }))
      .toThrow("K1_FULL_START_SUFFIX_REFUSED");
  });
  it.each(["record", "policy", "phase", "unrecorded", "mixed", "ordinal", "attribution", "missing-source", "host", "limit"])(
    "refuses %s without accepting the suffix as native proof", fault => {
      const suffix = [row(0), row(1)];
      const second = suffix[1], changes = {};
      if (fault === "record") second.acquisition.recordSha256 = "e".repeat(64);
      if (fault === "policy") second.acquisition.policySha256 = "e".repeat(64);
      if (fault === "phase") second.acquisition.phase = "scoped";
      if (fault === "unrecorded") changes.recordedWindow = { status: "HELD_NOT_RECORDED" };
      if (fault === "mixed") delete second.acquisition;
      if (fault === "ordinal") suffix[1] = row(1, 2);
      if (fault === "attribution") second.transport = suffix[0].transport;
      if (fault === "missing-source") changes.expectedSources = [{ sourceId: "only-one", url: suffix[0].acquisition.initialUrl }];
      if (fault === "host") second.host = "paypal.com";
      if (fault === "limit") suffix.push(row(0, 2), row(1, 2), row(1, 3));
      expect(check(suffix, changes).starts).toThrow("K1_FULL_START_SUFFIX_REFUSED");
    });
});
const retainedPage = name => Buffer.from(JSON.parse(fs.readFileSync(new URL("./test-fixtures/retained-evidence/" + name, import.meta.url))).captures[0].bodyBase64, "base64");
const issuerBody = retainedPage("paypal-cashback-diagnostic-v2-round-1-5.json");
let root, historical, records, baseline, journalBytes, ledger, journal, time, seen, status, bodyForHost;
const enabled = process.env.C267_FINITE_TEST_SOURCE === "1";
describe.skipIf(!enabled)("C267 pinned actual source with disposable finite suffix", () => {
  beforeEach(() => {
    const adopted = fs.readFileSync(path.join(Q, "C265-EXACT-POPULATED-SOURCE-ADOPTION.json"));
    expect(sha(adopted)).toBe(source.adoptionSha256); historical = JSON.parse(adopted).records;
    baseline = fs.readFileSync(ledgerPath); journalBytes = fs.readFileSync(actualJournal);
    expect(baseline.length).toBe(source.ledgerBytes); expect(sha(baseline)).toBe(source.ledgerSha256);
    expect(journalBytes.length).toBe(source.journalBytes); expect(sha(journalBytes)).toBe(source.journalSha256);
    records = [...historical, ...programme()];
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prospective-integration-TEST-C267-"))); fs.chmodSync(root, 0o700);
    ledger = path.join(root, "TEST-acquisition-ledger.jsonl"); journal = path.join(root, "TEST-integration-attempts.jsonl");
    fs.writeFileSync(ledger, baseline, { mode: 0o600 }); fs.writeFileSync(journal, journalBytes, { mode: 0o600 });
    for (const suffix of [".max-location-private.json", ".alltrails-get-location-private.json", ".barkbox-location-private.json", ".wix-terminal-location-private.json"])
      if (fs.existsSync(actualJournal + suffix)) fs.writeFileSync(journal + suffix, fs.readFileSync(actualJournal + suffix), { mode: 0o600 });
    time = Date.parse(records[11].effectiveFrom) + 60000; seen = []; status = 200; bodyForHost = () => issuerBody;
    vi.spyOn(dns.promises, "lookup").mockImplementation(async hostname => { seen.push({ hostname, starts: fs.readFileSync(ledger, "utf8").trimEnd().split("\n").length }); return [{ address: "8.8.8.8", family: 4 }]; });
    vi.spyOn(https, "request").mockImplementation((options, callback) => {
      const request = new EventEmitter(); request.destroy = error => queueMicrotask(() => request.emit("error", error));
      request.end = () => queueMicrotask(() => { const response = new PassThrough(); response.statusCode = status;
        response.headers = { "content-type": "text/html" }; response.setTimeout = () => {}; callback(response);
        queueMicrotask(() => response.end(bodyForHost(options.hostname))); });
      return request;
    });
  });
  afterEach(() => { vi.restoreAllMocks(); expect(fs.readFileSync(ledgerPath)).toEqual(baseline);
    expect(fs.readFileSync(actualJournal)).toEqual(journalBytes); fs.rmSync(root, { recursive: true, force: true }); });
  const append = rows => Buffer.concat([baseline, Buffer.from(rows.map(row => JSON.stringify(row) + "\n").join(""))]);
  const inspect = bytes => inspectProspectiveWindowStartHistory(records.at(-1), bytes, ledgerPath, records);
  it("reconciles all eleven source records and exact zero finite usage", () => {
    expect(validateProspectiveWindowRecords(records)).toHaveLength(19);
    const observation = inspectC265FinitePilotAccounting(records, baseline, journal);
    expect(observation).toMatchObject({ sourceStarts: 1367, sourceRequests: 483,
      programmeStarts: 0, scopedStarts: 0, pending: false, stopped: false, executionAuthority: false,
      lastEventAt: JSON.parse(journalBytes.toString("utf8").trimEnd().split("\n").at(-1)).at });
    expect(() => assertFiniteAccountingObservation(ledger, observation, new Date(observation.lastEventAt))).not.toThrow();
    expect(() => assertFiniteAccountingObservation(ledger, observation, new Date(Date.parse(observation.lastEventAt) - 1)))
      .toThrow("FINITE_ACCOUNTING_CLOCK_ROLLBACK");
    fs.mkdirSync(ledger + ".lock");
    expect(() => assertFiniteAccountingObservation(ledger, observation, new Date())).toThrow("FINITE_ACCOUNTING_LOCK_HELD");
  });
  it.each(["missing", "order", "source", "chain", "approval"])("refuses %s retained-chain drift", fault => {
    const value = structuredClone(records);
    if (fault === "missing") value.splice(8, 1);
    if (fault === "order") [value[2], value[3]] = [value[3], value[2]];
    if (fault === "source") value[10].approvalReference += " changed";
    if (fault === "chain") value[13].predecessorRecordSha256 = "f".repeat(64);
    if (fault === "approval") value[12].approvedAt = value[12].effectiveFrom;
    expect(() => validateProspectiveWindowRecords(value)).toThrow();
  });
  it("retains exact56 with36GENERAL/20SCOPED/group10 and refuses21st scoped", () => {
    const rows = records.slice(11).flatMap((record, index) => [
      ...(index ? [] : [start(record), start(record, "registrationOnePay", 2), start(record, "registrationPayPal", 1, 1), start(record, "registrationPayPal", 2, 1)]),
      ...[0, 1].flatMap(group => [start(record, "anchor", 1, group), start(record, "anchor", 2, group)]),
      ...(index && index <= 5 ? [0, 1].flatMap(group => [start(record, "scoped", 1, group), start(record, "scoped", 2, group)]) : [])]);
    expect(rows).toHaveLength(56); expect(inspect(append(rows))).toMatchObject({ cumulativeScopedStarts: 20, cumulativeScopedGroups: [10, 10] });
    expect(() => inspect(append([...rows, start(records.at(-1), "scoped")]))).toThrow();
  });
  it("selects finite after source expiry, carries first START and witnesses rollover rollback", () => {
    const witnessDirectory = path.join(root, "prospective-window-TEST-witness"); fs.mkdirSync(witnessDirectory, { mode: 0o700 });
    const resolve = prospectiveWindowResolverUnder(records, { witnessDirectory }); const bytes = append([start(records[11])]);
    expect(resolve(bytes, { ledgerPath, now: new Date(time) }).window.schemaVersion).toBe(15);
    expect(resolve(bytes, { ledgerPath, now: new Date(records[12].effectiveFrom) }).window.windowIndex).toBe(1);
    expect(resolve(bytes, { ledgerPath, now: new Date(time) }).status).toBe("CLOCK_ROLLBACK");
    expect(inspect(bytes).windows[11].starts).toBe(1);
  });
  it("validates exact signed programme allocation metadata without granting a signature", () => {
    const value = { schemaVersion: 6, type: "a6-pilot-start-allocation", allocationId: "C267-TEST",
      appSnapshotCommit: "a".repeat(40), manifestDigest: "0".repeat(64), runtimeRootHash: "1".repeat(64),
      selectionHash: "2".repeat(64), sourceGroupsHash: "3".repeat(64), releaseBindingHash: "4".repeat(64),
      ledgerPath, ledgerPrefixSha256: source.ledgerSha256, ledgerPrefixRecords: 1367, ledgerPrefixStarts: 1367,
      globalConsumedStarts: 1367, pilotConsumedStarts: 0, groupConsumedStarts: [0, 0], futurePilotStarts: 20,
      futureGroupStarts: [10, 10], choiceARemainingStarts: 44, reserveStarts: 31, globalCeiling: 1514,
      capacity, acquisitionWindow: records[11] };
    expect(validateA6PilotAllocation(value).globalCeiling).toBe(1514);
    const binding = { window: records[12], windows: records };
    expect(() => assertC265FiniteAllocationPrefix(value, binding, baseline)).not.toThrow();
    for (const drift of [{ ledgerPrefixSha256: "e".repeat(64) }, { ledgerPrefixRecords: 1368 },
      { globalConsumedStarts: 1368 }, { pilotConsumedStarts: 1 }, { groupConsumedStarts: [0, 1] }])
      expect(() => assertC265FiniteAllocationPrefix({ ...value, ...drift }, binding, baseline)).toThrow();
    const suffix = append([start(records[11])]);
    const later = { ...value, globalConsumedStarts: 1368, ledgerPrefixRecords: 1368, ledgerPrefixStarts: 1368,
      ledgerPrefixSha256: sha(suffix) };
    expect(() => assertC265FiniteAllocationPrefix(later, binding, suffix)).not.toThrow();
    expect(() => validateA6PilotAllocation({ ...value, globalCeiling: 1500 })).toThrow();
  });
  it.each(["ledger", "journal", "unbacked-start", "source-suffix"])("refuses %s accounting substitution", fault => {
    let bytes = Buffer.from(baseline);
    if (fault === "ledger") bytes[200] ^= 1;
    if (fault === "journal") { const changed = Buffer.from(journalBytes); changed[200] ^= 1; fs.writeFileSync(journal, changed); }
    if (fault === "unbacked-start") bytes = append([start(records[11])]);
    if (fault === "source-suffix") fs.appendFileSync(journal, JSON.stringify(JSON.parse(journalBytes.toString("utf8").trimEnd().split("\n").at(-1))) + "\n");
    expect(() => inspectC265FinitePilotAccounting(records, bytes, journal)).toThrow(); expect(seen).toHaveLength(0);
  });
  it("original registration appends before DNS and remains reconcilable after first START", { timeout: 30000 }, async () => {
    const capture = await createProspectiveRegistrationCaptureUnder({ root, records, initialUrl: target("registrationPayPal").initialUrl,
      clock: () => time, wait: async ms => { time += ms; } });
    await capture.run(); expect(seen[0].starts).toBe(1368);
    expect(inspectC265FinitePilotAccounting(records, fs.readFileSync(ledger), journal)).toMatchObject({ programmeStarts: 1, pending: false, unsettledClaims: 0 });
  });
  it("one original FULL source writes a schema-15 START and settles its native body receipt", { timeout: 60000 }, async () => {
    const ids = ["rewards-card:paypal-cashback-mastercard", "rewards-card:onepay-cashrewards-world-mastercard"];
    const urls = [target("registrationPayPal").initialUrl, target("registrationOnePay").initialUrl];
    const registered = [issuerBody, retainedPage("onepay-cashrewards-diagnostic-v2-round-1-3.json")];
    const observed = [retainedPage("paypal-cashback-diagnostic-v2-round-2-5.json"), retainedPage("onepay-cashrewards-diagnostic-v2-round-2-3.json")];
    const map = values => Object.fromEntries(ids.map((id, index) => [id, values[index]]));
    const now = new Date(Date.now() - 15000).toISOString();
    const pins = JSON.parse(fs.readFileSync(new URL("./runtime-patches/full-window-run.pins.json", import.meta.url)));
    const retainedPackage = process.env.C282_TEST_PACKAGED_RUNTIME;
    const packagedRuntime = retainedPackage === undefined ? undefined : path.join(root, "production-package", "runtime");
    let producerHash = pins.outputRootHash;
    if (packagedRuntime !== undefined) {
      fs.mkdirSync(path.dirname(packagedRuntime), { mode: 0o700 });
      fs.cpSync(retainedPackage, packagedRuntime, { recursive: true, errorOnExist: true, force: false });
      fs.chmodSync(packagedRuntime, 0o700);
      producerHash = (await readK1ProductionFullPackage(packagedRuntime)).runtimeRootHash;
    }
    const native = await createDisposableNativeRewards({ now, selected: ids, sourceOverrides: map(urls), registrationPages: map(registered),
      realPages: map(observed), parent: root, watcherRuntimePackageRootHash: producerHash, testReplayVerifier: false,
      planFactory: ({ hashJson }) => buildCurrentPilotTestPlan({ generatedAt: now, hashJson }),
      proofSpecRecords: JSON.parse(fs.readFileSync("catalog/pilot-record-proof-spec.json")).records });
    let prepared;
    try {
      const base = await layGovernedRegistrationBase(native, { snapshot: "a".repeat(40), now });
      const candidate = await native.native("lib/candidate-capture.mjs");
      bodyForHost = host => registered[urls.findIndex(url => new URL(url).hostname === host)];
      await prepareDisposableNativeRegistry(native, now, { registrationIngress: ({ source, sourceUrl, registrationPolicyHash }) => {
        const release = base.governance.readGovernedReleaseBundle({ bundleRoot: base.release.bundle,
          bindingReceiptPath: base.release.binding, expectedAppCommit: "a".repeat(40), maxBundleAgeMs: 600000, trustedNow: new Date() });
        base.governance.registerGovernedRelease(native.ledger, release);
        return candidate.captureCandidateSource(native.ledger, source, { role: sourceUrl.role, url: sourceUrl.url,
          registrationPolicyHash, requestScheduler: async (_host, operation) => operation() });
      } });
      bodyForHost = host => observed[urls.findIndex(url => new URL(url).hostname === host)];
      seen.length = 0;
      const attempt = native.ledger.beginAttempt({ runKind: "FULL", epoch: now.slice(0, 10), sourceIds: native.sources.map(source => source.sourceId) });
      const publisher = new native.control.AttemptPublisher(path.join(native.stateRoot, "artifacts"), native.ledger);
      publisher.begin(attempt.attemptId);
      const selected = native.sources[0];
      const namespace = path.join(native.stateRoot, "artifacts", "inflight", attempt.attemptId);
      let result;
      if (packagedRuntime !== undefined) {
        const profile = path.join(root, "full-window-TEST-profile.json"), descriptor = path.join(root, "child.json");
        const proof = path.join(root, "child-accounting-proof.json");
        const { signingCredential, trustStore } = native.transport.context;
        fs.writeFileSync(profile, JSON.stringify({ root, records, packagedRuntime, nativeRuntimeRoot: native.runtimeRoot,
          attemptId: attempt.attemptId, at: new Date(time).toISOString() }), { flag: "wx", mode: 0o600 });
        fs.writeFileSync(descriptor, JSON.stringify({ nativeRoot: native.runtimeRoot, runtimeRoot: packagedRuntime,
          producerRoot: producerHash, stateRoot: native.stateRoot, ledgerPath: ledger, namespace, attemptId: attempt.attemptId,
          registryHash: attempt.registryHash, sourceIds: [selected.sourceId],
          ledgerOptions: { officialHostTrustPolicy: native.trust.trustPolicy, ...native.transport.ledgerOptions },
          environment: { CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: trustStore.trustStorePath,
            CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: trustStore.canonicalHash,
            CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: signingCredential.signingKeyPath } }), { flag: "wx", mode: 0o600 });
        const helper = new URL("./test-helpers/prospective-full-child.mjs", import.meta.url);
        const child = spawnSync(process.execPath, ["--import", helper.href, "--import",
          new URL("./freshness-anchor-accounting-preload.mjs", import.meta.url).href, "--input-type=module", "--eval",
          'import { runChild } from ' + JSON.stringify(helper.href) + '; await runChild();'], { encoding: "utf8", timeout: 40000,
          env: { PATH: process.env.PATH, TMPDIR: path.dirname(root), CC_PROSPECTIVE_FULL_TEST_PROFILE: profile, C103_FULL_CHILD_DESCRIPTOR: descriptor,
            CC_ACQUISITION_LEDGER: ledger, CATALYST_ANCHOR_ACCOUNTING_PROOF: proof, CATALYST_ANCHOR_MAXIMUM_STARTS: "4",
            CATALYST_ANCHOR_ACCOUNTING_MODULE: path.join(packagedRuntime, "lib/acquisition-grant-ledger.mjs") } });
        expect(child.status, child.stderr.slice(-3000)).toBe(0);
        const summary = JSON.parse(child.stdout.split("\n").find(line => line.startsWith("C103_CHILD_FULL ")).slice("C103_CHILD_FULL ".length));
        const ownership = JSON.parse(child.stdout.split("\n").find(line => line.startsWith("C284_TEST_FULL_ACCOUNTING ")).slice("C284_TEST_FULL_ACCOUNTING ".length));
        expect(ownership).toEqual({ phase: "CLOSED", fullAttemptId: attempt.attemptId, appendedStarts: 1,
          attributionId: attempt.attemptId.slice(5).replaceAll("-", ""), executionAuthority: false });
        expect(summary.requests.map(row => [row.type, row.starts])).toEqual([["DNS", 1368], ["HTTPS", 1368]]);
        expect(summary.scheduler.requests).toBe(1);
        expect(JSON.parse(fs.readFileSync(proof))).toMatchObject({ prospectiveFullTest: true, openingStarts: 1367, producerRoot: producerHash });
        seen = summary.requests.filter(row => row.type === "DNS").map(({ hostname, starts }) => ({ hostname, starts }));
        [result] = summary.results;
      } else {
        prepared = await createProspectiveFullCaptureUnder({ root, records, initialUrl: urls[0],
          nativeRuntimeRoot: native.runtimeRoot, clock: () => time, wait: async ms => { time += ms; } });
        expect(prepared.runtimeRootHash).toBe(producerHash);
        const load = name => import(pathToFileURL(path.join(prepared.runtimeRoot, name)).href);
        const { createRequestAdmissionControl } = await load("lib/request-admission.mjs");
        const { createHostRequestScheduler } = await load("lib/secure-transport.mjs");
        const admission = createRequestAdmissionControl(namespace, { kind: "FULL", requestLimit: 4 });
        result = await admission.source(selected.sourceId, () => prepared.observeSource(native.ledger, attempt.attemptId,
          attempt.registryHash, selected, createHostRequestScheduler(), null, native.transport.context));
      }
      expect(seen).toEqual([{ hostname: new URL(selected.urls[0].url).hostname, starts: 1368 }]);
      const events = fs.readFileSync(journal).subarray(journalBytes.length).toString().trimEnd().split("\n").map(JSON.parse);
      expect(events.map(event => event.type)).toEqual(["ANCHOR_CLAIM", "REQUEST", "HEADERS", "RESPONSE_BODY", "ANCHOR_OUTCOME"]);
      expect(events[1].record.acquisition).toMatchObject({ windowId: records[11].windowId, phase: "anchor", ordinal: 1 });
      expect(events.at(-1)).toMatchObject({ runAttemptId: attempt.attemptId, sourceId: selected.sourceId, error: null,
        documents: result.provenanceDocuments.map(doc => ({ phase: doc.phase, bodySha256: doc.rawContentHash,
          byteLength: doc.rawByteLength, receiptSha256: doc.receiptCanonicalHash })) });
      expect(events.at(-1).documents).toHaveLength(1);
      expect(inspectC265FinitePilotAccounting(records, fs.readFileSync(ledger), journal)).toMatchObject({
        programmeStarts: 1, pending: false, unsettledClaims: 0 });
    } finally {
      prepared?.close();
      native.cleanup();
    }
  });
  it("pending finite START stays charged and prevents rollover admission before DNS", async () => {
    const row = start(records[11]), meta = row.acquisition;
    row.campaign = "prospective-registration/v1:" + meta.windowId + ":" + sha(meta.phase + "\\n" + meta.initialUrl);
    fs.writeFileSync(ledger, append([row]));
    const base = { at: row.at, windowId: meta.windowId, recordSha256: meta.recordSha256 };
    fs.appendFileSync(journal, [
      { type: "REGISTRATION_CLAIM", ...base, attemptId: meta.attemptId, initialUrl: meta.initialUrl, phase: meta.phase, schemaVersion: 1 },
      { type: "REQUEST", ...base, record: row },
    ].map(event => JSON.stringify(event) + "\n").join(""));
    expect(inspectC265FinitePilotAccounting(records, fs.readFileSync(ledger), journal)).toMatchObject({ programmeStarts: 1, pending: true, unsettledClaims: 1 });
    time = Date.parse(records[12].effectiveFrom) + 60000;
    await expect(createProspectiveRegistrationCaptureUnder({ root, records, initialUrl: target("registrationPayPal").initialUrl,
      clock: () => time, wait: async ms => { time += ms; } })).rejects.toThrow(/unresolved/);
    expect(seen).toHaveLength(0);
  });
  it("a programme403 STOP survives later windows and prevents the other registration before DNS", { timeout: 30000 }, async () => {
    status = 403;
    const capture = await createProspectiveRegistrationCaptureUnder({ root, records, initialUrl: target("registrationPayPal").initialUrl,
      clock: () => time, wait: async ms => { time += ms; } });
    await expect(capture.run()).rejects.toThrow();
    const before = fs.readFileSync(ledger), calls = seen.length;
    expect(inspectC265FinitePilotAccounting(records, before, journal)).toMatchObject({ programmeStarts: 1, stopped: true });
    time = Date.parse(records[12].effectiveFrom) + 60000;
    const next = await createProspectiveRegistrationCaptureUnder({ root, records, initialUrl: target("registrationOnePay").initialUrl,
      clock: () => time, wait: async ms => { time += ms; } });
    await expect(next.run()).rejects.toThrow(/failed closed/);
    expect(fs.readFileSync(ledger)).toEqual(before); expect(seen).toHaveLength(calls);
  });
  it("production factories remain unconditionally held without recorded adoption", async () => {
    for (const factory of [createProspectiveRegistrationCapture, createProspectiveFullCapture, createProspectiveScopedCapture])
      await expect(factory({})).rejects.toThrow(/adoption not recorded/);
    expect(seen).toHaveLength(0);
  });
});

describe("finite journal continuity across original owner handoffs", () => {
  const initial = Buffer.from('{"prior":true}\n');
  const observed = (bytes, identity = "1|2|3|4|5|6|7|8") => ({
    path: "/fixture/attempts.jsonl", bytes, sha256: sha(bytes), identity,
  });
  const before = observed(initial);
  const at = "2026-11-14T14:00:10.000Z";
  const claim = { type: "ANCHOR_CLAIM", windowId: "daily", at, attemptId: "source-attempt",
    sourceId: "source", initialUrl: "https://example.test/", runAttemptId: "owned-native-attempt" };
  const start = { type: "START", at, acquisition: { attemptId: claim.attemptId } };
  const request = { type: "REQUEST", windowId: claim.windowId, at, record: start };
  const outcome = { type: "ANCHOR_OUTCOME", windowId: claim.windowId, at, attemptId: claim.attemptId };
  const expected = { phase: "anchor", windowId: claim.windowId, pausedAt: at, attemptId: claim.runAttemptId,
    sources: [{ sourceId: claim.sourceId, url: claim.initialUrl }], starts: [start] };
  const appended = (...events) => Buffer.concat([initial, Buffer.from(events.map(event => JSON.stringify(event) + "\n").join(""))]);
  const after = observed(appended(claim, request, outcome), "1|2|9|9|9|6|7|8");

  it("requires exact bytes and file identity when no START is expected", () => {
    expect(() => assertFiniteJournalContinuation(before, observed(initial))).not.toThrow();
    expect(() => assertFiniteJournalContinuation(before, observed(initial, "1|9|3|4|5|6|7|8"))).toThrow();
    expect(() => assertFiniteJournalContinuation(before, after)).toThrow();
  });
  it("allows only the original attempt's new starts and settled outcomes", () => {
    expect(() => assertFiniteJournalContinuation(before, after, expected)).not.toThrow();
    expect(() => assertFiniteJournalContinuation(before, after, { ...expected, starts: [] })).toThrow();
    expect(() => assertFiniteJournalContinuation(before, after, { ...expected, attemptId: "different" })).toThrow();
    expect(() => assertFiniteJournalContinuation(before, after, { ...expected, pausedAt: "2026-11-14T14:00:09.000Z" })).toThrow();
    expect(() => assertFiniteJournalContinuation(before, observed(appended(claim, request)), expected)).toThrow();
    expect(() => assertFiniteJournalContinuation(before, observed(after.bytes, "1|9|9|9|9|6|7|8"), expected)).toThrow();
    expect(() => assertFiniteJournalContinuation(before, observed(Buffer.from(after.bytes.toString().replace("prior", "other"))), expected)).toThrow();
  });
  it("requires the native body and receipt to match the durable journal before ACK", () => {
    const document = { phase: "FIRST_PASS", bodySha256: "a".repeat(64), byteLength: 125, receiptSha256: "b".repeat(64) };
    const body = { type: "RESPONSE_BODY", windowId: claim.windowId, at, attemptId: claim.attemptId,
      status: 200, complete: true, nextUrl: null, bytesSha256: document.bodySha256, byteLength: document.byteLength };
    const completed = { ...outcome, documents: [document] };
    const journal = observed(appended(claim, request, body, completed), "1|2|9|9|9|6|7|8");
    const input = { ...expected, nativeDocuments: [{ sourceId: claim.sourceId, documents: [document] }] };
    expect(() => assertFiniteJournalContinuation(before, journal, input)).not.toThrow();
    for (const change of [
      { bodySha256: "c".repeat(64) }, { byteLength: 124 }, { receiptSha256: "c".repeat(64) }, { phase: "CONFIRMATION_PASS" },
    ]) {
      const changed = { ...input, nativeDocuments: [{ sourceId: claim.sourceId, documents: [{ ...document, ...change }] }] };
      expect(() => assertFiniteJournalContinuation(before, journal, changed)).toThrow("FINITE_JOURNAL_BODY_ASSOCIATION_REFUSED");
    }
    const unmatched = observed(appended(claim, request, { ...body, complete: false }, completed), "1|2|9|9|9|6|7|8");
    expect(() => assertFiniteJournalContinuation(before, unmatched, input)).toThrow("FINITE_JOURNAL_BODY_ASSOCIATION_REFUSED");
  });
});
