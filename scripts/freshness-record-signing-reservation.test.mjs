import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readRecordSigningReservationWriterReceipt, reserveRecordJudgeSigning, snapshotRecordJudgeSigningRequest } from "./freshness-record-signing-reservation.mjs";
let root, days, claim, input;
const recordId = "rewards-card:onepay-cashrewards-world-mastercard";
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "record-signing-TEST-"))); fs.chmodSync(root, 0o700);
  days = path.join(root, "anchor-days"); fs.mkdirSync(days, { mode: 0o700 });
  input = { journalRoot: root, configSha256: "a".repeat(64), row: { civilDate: "2026-10-14",
    attemptId: "TEST-metered-full-1", surfaceId: "REWARDS_CATALOG", recordId, signingPath: "K1_SUPERVISED", supervisor: "TEST-only" },
  binding: { surfaceId: "REWARDS_CATALOG", recordId, sources: [{ provenanceReceiptHash: "b".repeat(64) }], claims: [] } };
  claim = path.join(days, input.row.civilDate + ".claim.json");
  fs.writeFileSync(claim, JSON.stringify({ schemaVersion: 1, type: "pilot-anchor-day-claim", civilDate: input.row.civilDate,
    pid: process.pid, configSha256: input.configSha256, signingPath: input.row.signingPath }) + "\n", { mode: 0o600 });
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });
const reserve = () => reserveRecordJudgeSigning(input);
const history = row => fs.writeFileSync(path.join(root, "record-judge-signing.jsonl"), JSON.stringify(row) + "\n", { mode: 0o600 });
describe("C99 durable per-record signing burn, without keys or signing authority", () => {
  it("durably burns the exact record and freezes the same binding before any async custody", async () => {
    const reservation = reserve();
    expect(reservation.executionAuthority).toBe(false); expect(fs.statSync(reservation.file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(fs.readFileSync(reservation.file))).toMatchObject({ type: "pilot-record-signing-reservation",
      civilDate: input.row.civilDate, attemptId: input.row.attemptId, recordId, executionAuthority: false,
      anchorClaimSha256: expect.stringMatching(/^[a-f0-9]{64}$/), bindingSha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
    input.binding.sources[0].provenanceReceiptHash = "c".repeat(64);
    expect(reservation.binding.sources[0].provenanceReceiptHash).toBe("b".repeat(64));
    expect(Object.isFrozen(reservation.binding.sources[0])).toBe(true);
    await Promise.resolve();
    expect(() => reserve()).toThrow(/already reserved/);
  });
  it("concurrent same-process requests produce one reservation and distinct records still reserve", async () => {
    const results = await Promise.allSettled([Promise.resolve().then(reserve), Promise.resolve().then(reserve)]);
    expect(results.map(result => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    input.row.recordId = "rewards-card:paypal-cashback-mastercard"; input.binding.recordId = input.row.recordId;
    expect(reserve().executionAuthority).toBe(false);
    expect(fs.readdirSync(path.join(root, "record-signing-reservations"))).toHaveLength(2);
  });
  it.each(["SIGNING_REQUESTED", "SIGNED"])("legacy %s closes same-record retries even under another attempt", type => {
    history({ ...input.row, type, attemptId: "TEST-older-attempt" });
    expect(() => reserve()).toThrow(/legacy signature/);
    expect(fs.existsSync(path.join(root, "record-signing-reservations"))).toBe(false);
  });
  it("an old REFUSED record can reserve; an ambiguous legacy record without identity cannot", () => {
    history({ ...input.row, type: "REFUSED" }); expect(reserve().executionAuthority).toBe(false);
    input.row.recordId = "rewards-card:paypal-cashback-mastercard"; input.binding.recordId = input.row.recordId;
    history({ civilDate: input.row.civilDate, type: "SIGNING_REQUESTED", attemptId: "TEST-unknown-record" });
    expect(() => reserve()).toThrow(/legacy signature/);
  });
  it.each(["missing-claim", "foreign-process", "changed-config", "foreign-day", "signing-path", "claim-type",
    "public-claim", "symlink-claim", "hardlink-claim", "public-root", "linked-directory", "torn-history",
    "malformed-history", "unknown-history", "bad-binding", "invalid-day", "getter", "proxy", "row-extra"])("refuses %s before a reservation", kind => {
      let hooks = 0;
      if (kind === "missing-claim") fs.unlinkSync(claim);
      if (["foreign-process", "changed-config", "foreign-day", "signing-path", "claim-type"].includes(kind)) {
        const value = JSON.parse(fs.readFileSync(claim));
        if (kind === "foreign-process") value.pid++;
        if (kind === "changed-config") value.configSha256 = "c".repeat(64);
        if (kind === "foreign-day") value.civilDate = "2026-10-13";
        if (kind === "signing-path") value.signingPath = "K2_DELEGATED";
        if (kind === "claim-type") value.type = "unclaimed";
        fs.writeFileSync(claim, JSON.stringify(value));
      }
      if (kind === "public-claim") fs.chmodSync(claim, 0o644);
      if (kind === "symlink-claim") { fs.renameSync(claim, claim + "-real"); fs.symlinkSync(claim + "-real", claim); }
      if (kind === "hardlink-claim") fs.linkSync(claim, claim + "-alias");
      if (kind === "public-root") fs.chmodSync(root, 0o755);
      if (kind === "linked-directory") { const outside = path.join(root, "other"); fs.mkdirSync(outside, { mode: 0o700 });
        fs.symlinkSync(outside, path.join(root, "record-signing-reservations")); }
      if (kind === "torn-history") fs.writeFileSync(path.join(root, "record-judge-signing.jsonl"), "{", { mode: 0o600 });
      if (kind === "malformed-history") fs.writeFileSync(path.join(root, "record-judge-signing.jsonl"), "{\n", { mode: 0o600 });
      if (kind === "unknown-history") history({ civilDate: input.row.civilDate, type: "IGNORED" });
      if (kind === "bad-binding") input.binding.recordId += "-other";
      if (kind === "invalid-day") input.row.civilDate = "2026-02-30";
      if (kind === "getter") Object.defineProperty(input.binding, "recordId",
        { enumerable: true, get() { hooks++; throw new Error("getter must not execute"); } });
      if (kind === "proxy") input.binding = new Proxy({}, { ownKeys() { hooks++; throw new Error("trap must not execute"); } });
      if (kind === "row-extra") input.row.type = "SIGNED";
      expect(() => reserve()).toThrow();
      expect(hooks).toBe(0);
      const reservations = path.join(root, "record-signing-reservations");
      if (fs.existsSync(reservations)) expect(fs.readdirSync(reservations)).toEqual([]);
    });
  it.each(["", "2026-2-14", "2026-02-30", "2026-14-01"])("legacy requested malformed date %j is unknown, not another day", civilDate => {
    history({ ...input.row, civilDate, type: "SIGNING_REQUESTED" });
    expect(() => reserve()).toThrow(/unknown signing history/);
  });
  it("a legacy signed impossible date cannot silently stand aside", () => {
    history({ ...input.row, civilDate: "2026-02-30", type: "SIGNED" });
    expect(() => reserve()).toThrow(/unknown signing history/);
  });
  it("valid older-day same-record and today's distinct-record history preserve an ordinary reservation", () => {
    const file = path.join(root, "record-judge-signing.jsonl");
    const older = { ...input.row, civilDate: "2026-10-13", type: "SIGNED" };
    const distinct = { ...input.row, recordId: "rewards-card:paypal-cashback-mastercard", type: "SIGNING_REQUESTED" };
    fs.writeFileSync(file, JSON.stringify(older) + "\n" + JSON.stringify(distinct) + "\n", { mode: 0o600 });
    expect(reserve().binding.recordId).toBe(recordId);
  });
  it.each([123, null, {}])("legacy ambiguous record identity %j cannot be treated as another record", recordId => {
    history({ ...input.row, recordId, type: "SIGNING_REQUESTED" });
    expect(() => reserve()).toThrow(/legacy signature/);
  });
  it("claim substitution after the exclusive burn refuses custody and retains the burned record", () => {
    const original = fs.writeSync; let changed = false;
    vi.spyOn(fs, "writeSync").mockImplementation((...args) => {
      const result = original(...args);
      if (!changed) { changed = true; const value = JSON.parse(fs.readFileSync(claim));
        value.configSha256 = "c".repeat(64); fs.writeFileSync(claim, JSON.stringify(value)); }
      return result;
    });
    expect(() => reserve()).toThrow(/claim changed after reservation/);
    vi.restoreAllMocks();
    expect(fs.readdirSync(path.join(root, "record-signing-reservations"))).toHaveLength(1);
  });
  it("a signer failure after reservation remains ambiguous and cannot reopen the record", async () => {
    reserve();
    await expect(Promise.reject(new Error("TEST signer acknowledgement lost"))).rejects.toThrow(/acknowledgement lost/);
    const files = fs.readdirSync(path.join(root, "record-signing-reservations"));
    input.row.attemptId = "TEST-new-attempt-must-not-retry";
    expect(() => reserve()).toThrow(/already reserved/);
    expect(fs.readdirSync(path.join(root, "record-signing-reservations"))).toEqual(files);
  });
  it("short writes preserve the entire reservation and a post-create fsync failure never clears it", () => {
    const original = fs.writeSync;
    vi.spyOn(fs, "writeSync").mockImplementation((fd, bytes, offset, length) => original(fd, bytes, offset, Math.min(length, 7)));
    const first = reserve(); expect(JSON.parse(fs.readFileSync(first.file)).recordId).toBe(recordId);
    vi.restoreAllMocks();
    input.row.recordId = "rewards-card:paypal-cashback-mastercard"; input.binding.recordId = input.row.recordId;
    const originalSync = fs.fsyncSync;
    vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
      if (fs.fstatSync(fd).isFile()) throw Object.assign(new Error("TEST durability failure"), { code: "EIO" });
      return originalSync(fd);
    });
    expect(() => reserve()).toThrow(/persistence failed/);
    vi.restoreAllMocks();
    expect(() => reserve()).toThrow(/already reserved/);
    expect(fs.readdirSync(path.join(root, "record-signing-reservations"))).toHaveLength(2);
  });
});


describe("C121 complete signing request across a custody/revocation await", () => {
  const request = () => ({ binding: { surfaceId: "REWARDS_CATALOG", recordId,
    sources: [{ provenanceReceiptHash: "b".repeat(64) }], claims: [] }, index: 0,
    recordContractHash: "c".repeat(64), approvedAt: "2026-10-16T14:00:00.000Z",
    resolution: { status: "ELIGIBLE", evidence: ["original"] },
    bridge: { document: { type: "TEST_ONLY", artifacts: [{ name: "proof.json", sha256: "d".repeat(64) }] },
      embedded: new Map([["proof.json", { name: "proof.json", sha256: "d".repeat(64), bytes: Buffer.from("original proof") }]]) } });
  it("uses only the original full request after every caller-owned field and embedded byte changes during an await", async () => {
    const original = request(), stable = snapshotRecordJudgeSigningRequest(original);
    const done = Promise.resolve().then(() => stable);
    original.binding.recordId = "foreign"; original.binding.sources[0].provenanceReceiptHash = "e".repeat(64);
    original.index = 4; original.recordContractHash = "f".repeat(64); original.approvedAt = "2026-10-17T14:00:00.000Z";
    original.resolution.evidence[0] = "foreign"; original.bridge.document.artifacts[0].sha256 = "0".repeat(64);
    original.bridge.embedded.get("proof.json").bytes.fill(120);
    original.bridge.embedded.get("proof.json").sha256 = "1".repeat(64); original.bridge.embedded.clear();
    original.bridge = null;
    const accepted = await done;
    expect(accepted).toEqual(request());
    expect(Object.isFrozen(accepted.binding.sources[0])).toBe(true);
    expect(Object.isFrozen(accepted.resolution.evidence)).toBe(true);
    expect(Object.isFrozen(accepted.bridge.document.artifacts[0])).toBe(true);
    expect(Object.isFrozen(accepted.bridge.embedded.get("proof.json"))).toBe(true);
  });
  it("copies intrinsic Buffer bytes without invoking caller length or coercion hooks", () => {
    const candidate = request(), bytes = candidate.bridge.embedded.get("proof.json").bytes;
    let hooks = 0;
    Object.defineProperty(bytes, "length", { get() { hooks++; throw Error("no length getter"); } });
    bytes.valueOf = () => { hooks++; throw Error("no Buffer coercion"); };
    const stable = snapshotRecordJudgeSigningRequest(candidate);
    expect(stable.bridge.embedded.get("proof.json").bytes.toString()).toBe("original proof");
    expect(hooks).toBe(0);
  });
  it.each(["top-getter", "top-proxy", "binding-getter", "bridge-getter", "map-proxy",
    "artifact-getter", "artifact-proxy", "bytes-proxy", "hash-coercion", "extra-field"])(
    "refuses %s before invoking caller hooks or crossing an await", kind => {
      let candidate = request(), hooks = 0;
      const getter = { enumerable: true, get() { hooks++; throw Error("must not invoke getter"); } };
      const proxy = value => new Proxy(value, { getPrototypeOf() { hooks++; throw Error("must not invoke proxy"); } });
      if (kind === "top-getter") Object.defineProperty(candidate, "binding", getter);
      if (kind === "top-proxy") candidate = proxy(candidate);
      if (kind === "binding-getter") Object.defineProperty(candidate.binding, "recordId", getter);
      if (kind === "bridge-getter") Object.defineProperty(candidate.bridge, "document", getter);
      if (kind === "map-proxy") candidate.bridge.embedded = proxy(candidate.bridge.embedded);
      if (kind === "artifact-getter") Object.defineProperty(candidate.bridge.embedded.get("proof.json"), "bytes", getter);
      if (kind === "artifact-proxy") candidate.bridge.embedded.set("proof.json", proxy(candidate.bridge.embedded.get("proof.json")));
      if (kind === "bytes-proxy") candidate.bridge.embedded.get("proof.json").bytes = proxy(Buffer.from("TEST"));
      if (kind === "hash-coercion") candidate.recordContractHash = { toString() { hooks++; throw Error("no coercion"); } };
      if (kind === "extra-field") candidate.proofAttemptId = "foreign attempt";
      expect(() => snapshotRecordJudgeSigningRequest(candidate)).toThrow(/record signing reservation/);
      expect(hooks).toBe(0);
    });
});


describe("C183 original reservation FD receipts, without owner continuation", () => {
  it("retains final original writer identity and rejects copied, wrong-path and wrong-hash receipts", () => {
    const reservation = reserve(), witness = readRecordSigningReservationWriterReceipt(reservation, reservation.file, reservation.sha256);
    const stat = fs.lstatSync(reservation.file, { bigint: true });
    expect(witness.identity).toEqual(["dev", "ino", "uid", "mode", "nlink", "size", "mtimeNs", "ctimeNs"].map(key => String(stat[key])));
    expect(witness.executionAuthority).toBe(false); expect(Object.isFrozen(witness.identity)).toBe(true);
    for (const fake of [null, {}, { ...reservation }])
      expect(() => readRecordSigningReservationWriterReceipt(fake, reservation.file, reservation.sha256)).toThrow(/original reservation writer receipt/);
    expect(() => readRecordSigningReservationWriterReceipt(reservation, reservation.file + ".other", reservation.sha256)).toThrow();
    expect(() => readRecordSigningReservationWriterReceipt(reservation, reservation.file, "f".repeat(64))).toThrow();
  });
  it("replacement after the original FD fsync never obtains a writer receipt and retains the burn", () => {
    const original = fs.fsyncSync; let switched = false;
    vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
      original(fd);
      if (!switched && fs.fstatSync(fd).isFile()) {
        switched = true;
        const directory = path.join(root, "record-signing-reservations"), file = path.join(directory, fs.readdirSync(directory)[0]);
        const bytes = fs.readFileSync(file); fs.renameSync(file, file + ".old"); fs.writeFileSync(file, bytes, { mode: 0o600 });
      }
    });
    expect(() => reserve()).toThrow(/writer identity changed/);
    vi.restoreAllMocks(); expect(() => reserve()).toThrow(/already reserved/);
  });
});
