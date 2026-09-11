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
// Counting happens at the transport, not at the caller. Every Node HTTP entry
// point is wrapped for the process — `https.request`, `https.get`,
// `http.request`, `http.get` and `fetch` — so a retry a helper makes, or a
// request from a script this file has never heard of, is counted exactly once
// and cannot be missed by forgetting to thread an option through. `https.get`
// and `http.get` are patched in their own right: Node's `get` closes over the
// module-local `request` binding, so patching `request` alone does not reach it.
//
// Redirects are the case worth being exact about, because getting it wrong
// under-reports. A redirect that `fetch` follows internally never re-enters
// `globalThis.fetch`, so those hops are invisible here — three round trips
// would record one start. Rather than quietly miscount, the wrapper refuses a
// request whose redirect mode it cannot account for: a caller must pass
// `redirect: "manual"` or `"error"` and follow the chain itself, where each hop
// is a fresh call and is counted. That is why every campaign in this pass
// follows redirects by hand.
//
// A request that would cross the ceiling throws before the socket is opened,
// which is what "stop before an unknown count could overspend" has to mean.
//
// Two limits are stated rather than implied. The ceiling governs *the ledger it
// is given*: pointing at a different path yields a different count, so pinning
// the path for a pass is the operator's responsibility, not something this file
// can enforce. And browser minutes are recorded only when a caller reports
// them; nothing here instruments a browser, so a zero is the absence of a
// report rather than proof that no browser ran.
//
// The ledger is append-only and fsynced. A start is recorded *before* the
// request is issued, so a crash mid-request overcounts rather than undercounts.

import fs from "node:fs";
import http from "node:http";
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

// One installation per process. Installing twice would wrap the wrapper, so a
// single request would append two starts — over-reporting, which is safer than
// the reverse but still a false count. Refusing keeps the number exact.
let activeInstallation = null;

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
  if (activeInstallation !== null) {
    throw fail("ACQUISITION_ACCOUNTING_ALREADY_INSTALLED",
      `accounting is already installed for ${activeInstallation}; restore it before installing again`);
  }
  const resolved = path.resolve(ledgerPath);
  const opening = readAcquisitionLedger(resolved);
  if (opening.malformed > 0) {
    // Accounting nobody can read is not accounting that says the grant is
    // unspent. Refuse rather than resume against an unknown count.
    throw fail("ACQUISITION_ACCOUNTING_UNREADABLE",
      `${resolved} carries ${opening.malformed} unreadable lines; acquisition is refused`);
  }
  activeInstallation = resolved;
  let outstanding = 0;
  const realRequest = { https: https.request, http: http.request };
  const realGet = { https: https.get, http: http.get };
  const realFetch = globalThis.fetch;

  /**
   * Admit one start, or refuse.
   *
   * The committed count is re-read from the ledger every time rather than kept
   * in a variable. Holding it in memory made two processes sharing one ledger
   * each believe the opening count was still current, so between them they
   * could pass the ceiling while both thought they were inside it. Re-reading
   * costs a bounded file read per request and closes that.
   */
  const admit = (detail) => {
    const committed = readAcquisitionLedger(resolved);
    if (committed.malformed > 0) {
      throw fail("ACQUISITION_ACCOUNTING_UNREADABLE",
        `${resolved} became unreadable mid-pass; acquisition is refused`);
    }
    if (committed.starts >= GRANT_CEILINGS.requestStarts) {
      throw fail("ACQUISITION_CEILING_REACHED",
        `grant ceiling of ${GRANT_CEILINGS.requestStarts} request starts is exhausted`);
    }
    appendRecord(resolved, { type: START, at: new Date().toISOString(), campaign, ...detail });
  };

  const hostOf = (input, options) => {
    if (typeof input === "string" || input instanceof URL) {
      try {
        return new URL(String(input)).hostname;
      } catch {
        return null;
      }
    }
    return (typeof options === "object" ? options?.hostname : null)
      ?? (typeof input === "object" ? input?.hostname : null) ?? null;
  };

  for (const [scheme, module] of [["https", https], ["http", http]]) {
    module.request = function countedRequest(input, options, callback) {
      admit({ host: hostOf(input, options), transport: `${scheme}.request` });
      return realRequest[scheme].call(module, input, options, callback);
    };
    // Node's `get` calls the module-local `request`, not the exported property,
    // so patching `request` alone leaves `get` uncounted.
    module.get = function countedGet(input, options, callback) {
      admit({ host: hostOf(input, options), transport: `${scheme}.get` });
      return realGet[scheme].call(module, input, options, callback);
    };
  }

  globalThis.fetch = async function countedFetch(input, init) {
    const redirect = init?.redirect ?? (input instanceof Request ? input.redirect : undefined) ?? "follow";
    if (redirect !== "manual" && redirect !== "error") {
      // Undici follows redirects below this wrapper, so those hops would never
      // be counted. Refusing is the only honest option that keeps the ceiling
      // meaningful; a caller that wants the chain follows it a hop at a time.
      throw fail("ACQUISITION_REDIRECT_MODE_UNCOUNTABLE",
        "fetch must use redirect \"manual\" or \"error\" so every hop is counted against the grant");
    }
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
      const committed = readAcquisitionLedger(resolved).starts;
      if (committed + outstanding + worstCase > GRANT_CEILINGS.requestStarts) {
        throw fail("ACQUISITION_CEILING_REACHED",
          `reserving ${worstCase} starts for ${reason} would exceed the grant ceiling`
          + ` (${committed} consumed, ${outstanding} outstanding, ${GRANT_CEILINGS.requestStarts} granted)`);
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
    /**
     * Return the process to uncounted transports.
     *
     * Deliberately public, because a long-lived process must be able to stop
     * counting when its campaign ends — and deliberately explicit, because any
     * traffic after it is outside the grant's accounting.
     */
    restore() {
      if (activeInstallation === null) return;
      activeInstallation = null;
      https.request = realRequest.https;
      http.request = realRequest.http;
      https.get = realGet.https;
      http.get = realGet.http;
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
  // The explicit flag wins. A stale environment variable silently overriding
  // an operator's `--ledger` is the same class of mistake as reading argv[0]:
  // it reports one ledger's count while another is being spent.
  const ledgerPath = flagValue || process.env[LEDGER_ENVIRONMENT_VARIABLE];
  if (!ledgerPath || ledgerPath.startsWith("--")) {
    process.stderr.write(`${LEDGER_ENVIRONMENT_VARIABLE} or --ledger is required\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(`${JSON.stringify(acquisitionState(path.resolve(ledgerPath)), null, 2)}\n`);
  }
}
