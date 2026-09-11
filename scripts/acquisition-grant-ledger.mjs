#!/usr/bin/env node
// The single cumulative accounting authority for one bounded acquisition grant.
//
// The grant is a ceiling on *this pass as a whole* — 300 HTTP request starts and
// 30 active browser minutes, counted across restarts, across every helper and
// reviewer, with redirect hops and retries counted the same as first attempts.
// Nothing in this repository counted that before: the audit scripts have
// per-run `--limit` and `MAX_REDIRECTS` bounds, and the A5 freshness ledger
// reserves daily and monthly *occurrence* allowance, but neither is a cumulative
// start count for an acquisition pass.
//
// So this is not a second budget beside those. Every pre-existing bound still
// applies and none of them is raised here; this only refuses to let the pass as
// a whole exceed what was granted. The ceilings are constants on purpose and
// deliberately cannot be raised by argument or environment: a ceiling a caller
// can lift is not a ceiling.
//
// Counting happens at the transport, not at the caller. `https.request` and
// `fetch` are wrapped for the process, so a hop a helper performs internally —
// a redirect it follows, a retry it makes, a request a script this file has
// never heard of issues — is counted exactly once and cannot be missed by
// forgetting to thread an option through. A request that would cross the
// ceiling throws before the socket is opened, which is what "stop before an
// unknown count could overspend" has to mean in practice.
//
// The ledger is append-only and fsynced. A start is recorded *before* the
// request is issued, so a crash mid-request overcounts rather than undercounts.

import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The granted ceilings. Not configurable, by design. */
export const GRANT_CEILINGS = Object.freeze({
  requestStarts: 300,
  browserSeconds: 30 * 60,
});

export const LEDGER_ENVIRONMENT_VARIABLE = "CC_ACQUISITION_LEDGER";

const START = "START";
const BROWSER = "BROWSER";

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function appendRecord(ledgerPath, record) {
  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
  const descriptor = fs.openSync(ledgerPath, "a", 0o600);
  try {
    fs.writeSync(descriptor, `${JSON.stringify(record)}\n`);
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
}

export function readAcquisitionLedger(ledgerPath) {
  let text = "";
  try {
    text = fs.readFileSync(ledgerPath, "utf8");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const records = [];
  let malformed = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      records.push(JSON.parse(line));
    } catch {
      // A torn append is the one thing that must never be read as "cheaper than
      // it was". It is counted as an unreadable line and reported.
      malformed += 1;
    }
  }
  const starts = records.filter((record) => record.type === START).length;
  const browserSeconds = records
    .filter((record) => record.type === BROWSER)
    .reduce((total, record) => total + Number(record.seconds || 0), 0);
  return { records, malformed, starts, browserSeconds };
}

export function acquisitionState(ledgerPath) {
  const ledger = readAcquisitionLedger(ledgerPath);
  return {
    ledgerPath,
    starts: ledger.starts,
    remainingStarts: Math.max(0, GRANT_CEILINGS.requestStarts - ledger.starts),
    browserSeconds: ledger.browserSeconds,
    remainingBrowserSeconds: Math.max(0, GRANT_CEILINGS.browserSeconds - ledger.browserSeconds),
    malformedLines: ledger.malformed,
    ceilings: GRANT_CEILINGS,
  };
}

/**
 * Install cumulative accounting on this process's outbound HTTPS.
 *
 * `reserve` is what makes the ceiling safe rather than merely observed. A caller
 * about to perform one logical acquisition that may follow up to `worstCase`
 * hops holds that many starts before the first hop, so a redirect chain can
 * never discover halfway through that the grant is already spent. Unused
 * reservation is released when the caller closes the handle.
 */
export function installAcquisitionAccounting({
  ledgerPath = process.env[LEDGER_ENVIRONMENT_VARIABLE],
  campaign = "unnamed",
} = {}) {
  if (!ledgerPath) throw fail("ACQUISITION_LEDGER_UNSET", `${LEDGER_ENVIRONMENT_VARIABLE} must name the cumulative grant ledger`);
  const resolved = path.resolve(ledgerPath);
  const opening = readAcquisitionLedger(resolved);
  if (opening.malformed > 0) {
    // Accounting nobody can read is not accounting that says the grant is
    // unspent. Refuse rather than resume against an unknown count.
    throw fail("ACQUISITION_ACCOUNTING_UNREADABLE",
      `${resolved} carries ${opening.malformed} unreadable lines; acquisition is refused`);
  }
  let consumed = opening.starts;
  let outstanding = 0;
  const realRequest = https.request;
  const realFetch = globalThis.fetch;

  const admit = (detail) => {
    if (consumed >= GRANT_CEILINGS.requestStarts) {
      throw fail("ACQUISITION_CEILING_REACHED",
        `grant ceiling of ${GRANT_CEILINGS.requestStarts} request starts is exhausted`);
    }
    consumed += 1;
    appendRecord(resolved, { type: START, at: new Date().toISOString(), campaign, ...detail });
  };

  https.request = function countedRequest(input, options, callback) {
    const target = typeof input === "string" || input instanceof URL
      ? new URL(String(input))
      : null;
    admit({
      host: target?.hostname ?? (typeof options === "object" ? options?.hostname : null)
        ?? (typeof input === "object" ? input?.hostname : null) ?? null,
      transport: "https.request",
    });
    return realRequest.call(https, input, options, callback);
  };

  globalThis.fetch = async function countedFetch(input, init) {
    const target = input instanceof Request ? input.url : String(input);
    admit({ host: (() => {
      try {
        return new URL(target).hostname;
      } catch {
        return null;
      }
    })(), transport: "fetch" });
    return realFetch.call(globalThis, input, init);
  };

  return Object.freeze({
    ledgerPath: resolved,
    state: () => acquisitionState(resolved),
    /** Hold `worstCase` starts before a logical acquisition begins. */
    reserve(worstCase, reason) {
      if (!Number.isSafeInteger(worstCase) || worstCase < 1) {
        throw fail("ACQUISITION_RESERVATION_INVALID", "worst-case hop count must be a positive integer");
      }
      if (consumed + outstanding + worstCase > GRANT_CEILINGS.requestStarts) {
        throw fail("ACQUISITION_CEILING_REACHED",
          `reserving ${worstCase} starts for ${reason} would exceed the grant ceiling`
          + ` (${consumed} consumed, ${outstanding} outstanding, ${GRANT_CEILINGS.requestStarts} granted)`);
      }
      outstanding += worstCase;
      let open = true;
      return {
        release() {
          if (!open) return;
          open = false;
          outstanding -= worstCase;
        },
      };
    },
    /** Active browser time, recorded in the same ledger and under the same stop rule. */
    recordBrowserSeconds(seconds, detail = {}) {
      const value = Number(seconds);
      if (!Number.isFinite(value) || value < 0) {
        throw fail("ACQUISITION_BROWSER_TIME_INVALID", "browser seconds must be a finite non-negative number");
      }
      const current = readAcquisitionLedger(resolved).browserSeconds;
      if (current + value > GRANT_CEILINGS.browserSeconds) {
        throw fail("ACQUISITION_CEILING_REACHED",
          `recording ${value}s would exceed the granted ${GRANT_CEILINGS.browserSeconds}s of active browser time`);
      }
      appendRecord(resolved, { type: BROWSER, at: new Date().toISOString(), campaign, seconds: value, ...detail });
    },
    restore() {
      https.request = realRequest;
      globalThis.fetch = realFetch;
    },
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // `indexOf` returns -1 when the flag is absent, and argv[0] is the node
  // binary — reading that as the ledger reported an untouched grant for a
  // ledger that had already been spent. Under-reporting consumption is the one
  // failure this file exists to prevent, so the flag is read explicitly.
  const flagIndex = process.argv.indexOf("--ledger");
  const flagValue = flagIndex >= 0 ? process.argv[flagIndex + 1] : null;
  const ledgerPath = process.env[LEDGER_ENVIRONMENT_VARIABLE] || flagValue;
  if (!ledgerPath || ledgerPath.startsWith("--")) {
    process.stderr.write(`${LEDGER_ENVIRONMENT_VARIABLE} or --ledger is required\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(`${JSON.stringify(acquisitionState(path.resolve(ledgerPath)), null, 2)}\n`);
  }
}
