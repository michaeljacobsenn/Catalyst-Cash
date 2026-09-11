// The accounting that stands between a bounded grant and an overspend.
//
// These cases run offline. That is not a limitation here, it is the point: the
// ledger records a start *before* the socket is opened, so a request that never
// connects still consumes the grant. Counting only successes would let a failing
// host be retried without limit, which is exactly how a ceiling is lost.
//
// The ceiling itself is asserted to be unreachable from outside — no argument,
// no environment variable, no option raises it — because a ceiling a caller can
// lift is not a ceiling.

import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  GRANT_CEILINGS,
  LEDGER_ENVIRONMENT_VARIABLE,
  acquisitionState,
  installAcquisitionAccounting,
  readAcquisitionLedger,
} from "./acquisition-grant-ledger.mjs";

let directory;
let ledgerPath;
let installed;

// An address nothing answers on, so every attempt fails fast without leaving the
// machine. What is being asserted is the accounting, not the transport.
const DEAD = "https://127.0.0.1:1/";

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "acquisition-ledger-"));
  ledgerPath = path.join(directory, "acquisition-ledger.jsonl");
  installed = null;
});

afterEach(() => {
  installed?.restore();
  fs.rmSync(directory, { recursive: true, force: true });
});

function install(overrides = {}) {
  installed = installAcquisitionAccounting({ ledgerPath, campaign: "test", ...overrides });
  return installed;
}

async function attempt(url = DEAD) {
  try {
    await fetch(url);
  } catch {
    // The connection failing is expected; the start is what matters.
  }
}

describe("the granted ceilings are fixed", () => {
  it("states the grant exactly and exposes no way to raise it", () => {
    expect(GRANT_CEILINGS).toEqual({ requestStarts: 300, browserSeconds: 1800 });
    expect(Object.isFrozen(GRANT_CEILINGS)).toBe(true);
    // No option is honoured for either ceiling.
    const ledger = install({ requestStarts: 5000, browserSeconds: 5000, ceilings: { requestStarts: 9 } });
    expect(ledger.state().ceilings).toEqual({ requestStarts: 300, browserSeconds: 1800 });
  });

  it("refuses to run at all without a cumulative ledger to count into", () => {
    const previous = process.env[LEDGER_ENVIRONMENT_VARIABLE];
    delete process.env[LEDGER_ENVIRONMENT_VARIABLE];
    try {
      expect(() => installAcquisitionAccounting({ ledgerPath: undefined }))
        .toThrow(/must name the cumulative grant ledger/);
    } finally {
      if (previous !== undefined) process.env[LEDGER_ENVIRONMENT_VARIABLE] = previous;
    }
  });
});

describe("every outbound request is counted once, before it is issued", () => {
  it("counts a fetch that never connects", async () => {
    const ledger = install();
    expect(ledger.state().starts).toBe(0);
    await attempt();
    expect(ledger.state().starts).toBe(1);
    expect(ledger.state().remainingStarts).toBe(GRANT_CEILINGS.requestStarts - 1);
  });

  it("counts https.request the same way", () => {
    const ledger = install();
    const request = https.request(DEAD, () => {});
    request.on("error", () => {});
    request.destroy();
    expect(ledger.state().starts).toBe(1);
  });

  it("counts each hop of a redirect chain a caller follows itself", async () => {
    const ledger = install();
    // Three hops is three starts, whoever is following the Location header.
    for (let hop = 0; hop < 3; hop += 1) await attempt(`${DEAD}hop-${hop}`);
    expect(ledger.state().starts).toBe(3);
    const hosts = readAcquisitionLedger(ledgerPath).records.map((record) => record.host);
    expect(hosts.filter(Boolean)).toEqual(["127.0.0.1", "127.0.0.1", "127.0.0.1"]);
  });

  it("records the start before the attempt, so a crash overcounts rather than undercounts", async () => {
    const ledger = install();
    await attempt();
    const records = readAcquisitionLedger(ledgerPath).records;
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ type: "START", campaign: "test", transport: "fetch" });
    expect(Number.isFinite(Date.parse(records[0].at))).toBe(true);
  });
});

describe("the ceiling stops acquisition rather than reporting it afterwards", () => {
  function fill(count) {
    const lines = Array.from({ length: count }, (_, index) =>
      JSON.stringify({ type: "START", at: new Date().toISOString(), campaign: "seed", host: `h${index}` }));
    fs.writeFileSync(ledgerPath, `${lines.join("\n")}\n`);
  }

  it("throws before opening a socket once the grant is exhausted", async () => {
    fill(GRANT_CEILINGS.requestStarts);
    const ledger = install();
    expect(ledger.state().remainingStarts).toBe(0);
    await expect(fetch(DEAD)).rejects.toThrow(/ceiling of 300 request starts is exhausted/);
    // Nothing was appended for the refused attempt.
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(GRANT_CEILINGS.requestStarts);
  });

  it("refuses a reservation whose worst case would cross the ceiling", () => {
    fill(GRANT_CEILINGS.requestStarts - 4);
    const ledger = install();
    expect(() => ledger.reserve(5, "a redirect chain")).toThrow(/would exceed the grant ceiling/);
    // Exactly what fits is allowed.
    expect(() => ledger.reserve(4, "a redirect chain").release()).not.toThrow();
  });

  it("holds outstanding reservations against later ones, and releases them", () => {
    fill(GRANT_CEILINGS.requestStarts - 10);
    const ledger = install();
    const held = ledger.reserve(6, "first acquisition");
    expect(() => ledger.reserve(6, "second acquisition")).toThrow(/would exceed the grant ceiling/);
    held.release();
    expect(() => ledger.reserve(6, "second acquisition").release()).not.toThrow();
    // Releasing twice must not hand the grant back twice.
    held.release();
    const second = ledger.reserve(4, "third acquisition");
    expect(() => ledger.reserve(7, "fourth acquisition")).toThrow(/would exceed the grant ceiling/);
    second.release();
  });
});

describe("the count is cumulative across restarts and unreadable when torn", () => {
  it("resumes from what the ledger already records", async () => {
    const first = install();
    await attempt();
    await attempt();
    first.restore();
    const second = install();
    expect(second.state().starts).toBe(2);
    await attempt();
    expect(second.state().starts).toBe(3);
    expect(acquisitionState(ledgerPath).starts).toBe(3);
  });

  it("refuses to resume against accounting it cannot read", () => {
    fs.writeFileSync(ledgerPath, `${JSON.stringify({ type: "START", at: "x", campaign: "seed" })}\n{"type":"START"\n`);
    expect(() => install()).toThrow(/unreadable lines; acquisition is refused/);
    expect(acquisitionState(ledgerPath).malformedLines).toBe(1);
  });
});

describe("browser time is held to the same grant", () => {
  it("accumulates active browser seconds in the same ledger", () => {
    const ledger = install();
    ledger.recordBrowserSeconds(90, { surface: "storefront" });
    ledger.recordBrowserSeconds(30, { surface: "pages" });
    expect(ledger.state().browserSeconds).toBe(120);
    expect(ledger.state().remainingBrowserSeconds).toBe(GRANT_CEILINGS.browserSeconds - 120);
  });

  it("refuses browser time that would cross the granted thirty minutes", () => {
    const ledger = install();
    ledger.recordBrowserSeconds(GRANT_CEILINGS.browserSeconds - 10);
    expect(() => ledger.recordBrowserSeconds(11)).toThrow(/granted 1800s of active browser time/);
    expect(ledger.state().browserSeconds).toBe(GRANT_CEILINGS.browserSeconds - 10);
  });

  it("rejects nonsense rather than recording it", () => {
    const ledger = install();
    for (const value of [Number.NaN, -1, "soon", Number.POSITIVE_INFINITY]) {
      expect(() => ledger.recordBrowserSeconds(value)).toThrow(/browser seconds must be/);
    }
    expect(ledger.state().browserSeconds).toBe(0);
  });
});
