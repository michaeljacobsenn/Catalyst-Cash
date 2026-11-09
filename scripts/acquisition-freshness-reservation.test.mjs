import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { A6_FRESHNESS_CAPACITY as capacity } from "../shared/a6FreshnessCapacity.js";
import { validateSuccessorGrants } from "./acquisition-approved-extension.mjs";
import { FRESHNESS_SUCCESSOR_GRANT } from "./acquisition-freshness-reservation.mjs";

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const sha = b => crypto.createHash("sha256").update(b).digest("hex");
const row = (campaign = "other", extra = {}) => ({ type: "START", at: "2026-10-05T21:00:00.000Z", campaign,
  host: "www.onepay.com", transport: "offline", ...extra });
const prefix = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-431.jsonl", import.meta.url));
const prefix453 = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-453.jsonl", import.meta.url));
function fixture(extraRows = [], mode = "partition") {
  const historical = mode === "combined" ? prefix453 : prefix;
  const historicalCount = mode === "combined" ? 453 : 431;
  // Historical431 fixture plus synthetic rows. Production bytes/constants are transformed only in this disposable copy.
  const rows = [...historical.toString().trim().split("\n").map(line => JSON.parse(line)), ...Array.from({ length: 870 - historicalCount }, () => row("other", mode === "combined" ? {host:"synthetic.invalid"} : {}))];
  const baseline = Buffer.from(rows.map(r => JSON.stringify(r)).join("\n") + "\n");
  // Preserve the authentic431 prefix formatting for the existing continuity verifier.
  const baselineBytes = Buffer.concat([historical, Buffer.from(rows.slice(historicalCount).map(r => JSON.stringify(r)).join("\n") + "\n")]);
  const all = [...rows, ...extraRows];
  return { baseline, baselineBytes, rows: all, bytes: Buffer.concat([baselineBytes, Buffer.from(extraRows.map(r => JSON.stringify(r)).join("\n") + (extraRows.length ? "\n" : ""))]) };
}

function disposable(extraRows = [], mode = "partition") {
  const f = fixture(extraRows, mode);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-reservation-")));
  roots.push(root);
  for (const dir of ["scripts", "shared"]) fs.mkdirSync(path.join(root, dir));
  const ledger = path.join(root, "ledger.jsonl");
  fs.writeFileSync(ledger, f.bytes);
  const binding = { ...capacity, ledgerPath: ledger, baselineSha256: sha(f.baselineBytes) };
  for (const file of ["scripts/acquisition-grant-ledger.mjs", "scripts/a6-bounded-watcher-admission.mjs",
    "scripts/acquisition-freshness-reservation.mjs", "scripts/acquisition-approved-extension.mjs",
    "scripts/catalog-refresh-grant-policy.mjs",
    "shared/a6FreshnessCapacity.js", "shared/catalogValueHash.js", "shared/catalogEnvelopeSignature.js",
    "shared/a6PilotAllocation.js", "shared/a6PilotScopes.js"]) {
    let text = fs.readFileSync(new URL("../" + file, import.meta.url), "utf8");
    if (file === "shared/a6FreshnessCapacity.js") text = text.replace(JSON.stringify(capacity, null, 2), JSON.stringify(binding, null, 2));
    if (file === "scripts/acquisition-approved-extension.mjs") {
      text = text.replace(capacity.ledgerPath, ledger);
      const grant = { ...FRESHNESS_SUCCESSOR_GRANT, grantId: "TEST:existing-capacity", baselineSha256: binding.baselineSha256 };
      if (mode !== "combined") text = text.replace(/export const RECORDED_SUCCESSOR_GRANTS = Object.freeze\(\[[\s\S]*?\]\);/u,
        `export const RECORDED_SUCCESSOR_GRANTS = Object.freeze([${JSON.stringify(grant)}]);`);
    }
    fs.writeFileSync(path.join(root, file), text);
  }
  fs.writeFileSync(path.join(root, "package.json"), '{"type":"module"}');
  return { ...f, root, ledger, binding };
}
async function child(f, mode = "transport", campaign = "other", now = new Date(Date.parse(capacity.effectiveFrom) + 60_000).toISOString()) {
  const script = `import { mock } from "node:test";
    import { installAcquisitionAccounting, createAccountedRequestScheduler } from ${JSON.stringify(path.join(f.root, "scripts/acquisition-grant-ledger.mjs"))};
    // Fixture time only. The production resolver, policy and durable ledger stay real.
    mock.timers.enable({ apis: ["Date"], now: Date.parse(${JSON.stringify(now)}) });
    globalThis.fetch = async () => new Response("offline");
    let handle;
    try {
      if (${JSON.stringify(mode)} === "transport") {
        handle = installAcquisitionAccounting({ ledgerPath: ${JSON.stringify(f.ledger)}, campaign: ${JSON.stringify(campaign)} });
        await fetch("https://www.onepay.com", {redirect:"manual"});
      } else {
        handle = createAccountedRequestScheduler({ ledgerPath: ${JSON.stringify(f.ledger)}, campaign: ${JSON.stringify(campaign)}, attemptId: "a".repeat(32), maximumStarts: 1 });
        await handle("www.onepay.com", async () => null);
      }
      console.log("ADMITTED");
    } catch (e) { console.log(e.code); } finally { handle?.restore?.(); handle?.close?.(); }`;
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ["--input-type=module", "-e", script]);
    let out = "", err = ""; p.stdout.on("data", b => { out += b; }); p.stderr.on("data", b => { err += b; });
    p.on("error", reject); p.on("close", code => code === 0 ? resolve(out.trim()) : reject(new Error(err)));
  });
}

describe("shared103 reservation through durable admission", () => {
  // Hosted macOS run 38140780957 timed out both real child-process races at 5 seconds.
  // This is an execution budget; the one-admitted/one-refused and exact-byte assertions remain unchanged.
  it.each(["transport", "scheduler"])("serializes competing %s processes at the partition boundary", async mode => {
    const f = disposable(Array.from({ length: 276 }, () => row()));
    const before = fs.readFileSync(f.ledger);
    const outcomes = await Promise.all([child(f, mode), child(f, mode)]);
    expect(outcomes.sort()).toEqual(["ACQUISITION_RESERVATION_HELD", "ADMITTED"].sort());
    const after = fs.readFileSync(f.ledger);
    expect(after.subarray(0, before.length).equals(before)).toBe(true);
    expect(after.toString().trim().split("\n")).toHaveLength(1147);
  }, 30_000);
  it.each(["transport", "scheduler"])("preserves the stricter913 operational boundary under racing %s admissions", async mode => {
    const f = disposable(Array.from({length:42},()=>row("other",{host:"synthetic.invalid"})),"combined");
    const before=fs.readFileSync(f.ledger);const outcomes=await Promise.all([child(f,mode),child(f,mode)]);
    expect(outcomes.sort()).toEqual(["ACQUISITION_BATCH_CEILING_REACHED","ADMITTED"].sort());
    const after=fs.readFileSync(f.ledger);expect(after.subarray(0,before.length).equals(before)).toBe(true);
    expect(after.toString().trim().split("\n")).toHaveLength(913);
  });
  it.each(["transport", "scheduler"])("a forged programme campaign cannot unlock %s admission", async mode => {
    const f = disposable();
    expect(await child(f, mode, "approved-option-b-two-record-pilot-20260929-group-0")).toBe("ACQUISITION_RESERVATION_ATTRIBUTION_INVALID");
    expect(fs.readFileSync(f.ledger).equals(f.bytes)).toBe(true);
  });
  it.each(["transport", "scheduler"])("expired %s admission remains closed after clock rollback without appending", async mode => {
    const f = disposable(), expected = mode === "transport" ? "ACQUISITION_CEILING_REACHED" : "ACQUISITION_ALLOWANCE_UNAVAILABLE";
    expect(await child(f, mode, "other", capacity.expiresAt)).toBe(expected);
    expect(await child(f, mode)).toBe(expected);
    expect(fs.readFileSync(f.ledger).equals(f.bytes)).toBe(true);
  });
  it("counts exact programme attribution and refuses ambiguous attribution, torn prefix and rewritten bytes", async () => {
    const programme = row("approved-option-b-two-record-pilot-20260929-group-0", { transport: "watcher-pinned-https:" + "a".repeat(64) });
    const f = disposable([programme]);
    const helper = await import(path.join(f.root, "scripts/acquisition-freshness-reservation.mjs"));
    expect(helper.freshnessReservationState(f.bytes, f.rows)).toMatchObject({ programmeStarts: 1, nonProgrammeStarts: 870, generalCeiling: 1147 });
    const ambiguous = disposable([row(programme.campaign)]);
    const badHelper = await import(path.join(ambiguous.root, "scripts/acquisition-freshness-reservation.mjs"));
    expect(() => badHelper.freshnessReservationState(ambiguous.bytes, ambiguous.rows)).toThrow("ambiguous");
    const altered = Buffer.from(f.bytes); altered[100] ^= 1;
    expect(() => helper.freshnessReservationState(altered, f.rows)).toThrow("altered");
    expect(() => helper.freshnessReservationState(f.bytes.subarray(0, -1), f.rows)).toThrow("complete");
  });
  // Signed watcher admission is qualified separately in the owning freshness checkout.

  it("does not append an overlapping same-ceiling grant to the retained chain", () => {
    expect(() => validateSuccessorGrants([FRESHNESS_SUCCESSOR_GRANT, { ...FRESHNESS_SUCCESSOR_GRANT, grantId: "different",
      predecessorGrantId: FRESHNESS_SUCCESSOR_GRANT.grantId }])).toThrow("raise");
  });
  it("lapses durably at the existing expiry and stays closed after clock rollback", async () => {
    const f = disposable();
    const helper = await import(path.join(f.root, "scripts/acquisition-freshness-reservation.mjs"));
    expect(helper.resolveFreshnessLedgerGrant(f.bytes, { ledgerPath: f.ledger, now: new Date(capacity.expiresAt) }).ceilings.requestStarts).toBe(600);
    expect(helper.resolveFreshnessLedgerGrant(f.bytes, { ledgerPath: f.ledger, now: new Date(capacity.effectiveFrom) }).ceilings.requestStarts).toBe(600);
    expect(fs.readFileSync(f.ledger).equals(f.bytes)).toBe(true);
  });
});
