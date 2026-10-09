// The production Pages receipt has to be a measurement.
//
// The published-claims gate binds every page claim to a receipt asserting that
// the origin serves bytes identical to the canonical file in the checkout.
// These cases fix the one property that makes such a receipt worth anything:
// it reports what the origin actually returned, and it cannot be talked into
// reporting parity that does not hold.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { acquirePagesDeliveryProof, canonicalPageUrl } from "./acquire-pages-delivery-proof.mjs";
import {
  GRANT_CEILINGS,
  acquisitionState,
  installAcquisitionAccounting,
} from "./acquisition-grant-ledger.mjs";

let root;
let captures;
let realFetch;

const INDEX = "<!doctype html><html><body>index</body></html>\n";
const ABOUT = "<!doctype html><html><body>about</body></html>\n";

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

/** A ledger that records what was planned without enforcing a real grant. */
function stubLedger({ refuseAfter = Infinity } = {}) {
  const reservations = [];
  return {
    reservations,
    planLocalAllowance(worstCase, reason) {
      if (reservations.length >= refuseAfter) {
        throw Object.assign(new Error("grant ceiling reached"), { code: "ACQUISITION_CEILING_REACHED" });
      }
      const entry = { worstCase, reason, released: false };
      reservations.push(entry);
      return { release() { entry.released = true; } };
    },
  };
}

function respond(body, { status = 200, headers = {} } = {}) {
  return {
    status,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    arrayBuffer: async () => Buffer.from(body),
  };
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "pages-proof-root-"));
  captures = path.join(root, "captures");
  fs.mkdirSync(path.join(root, "site"), { recursive: true });
  fs.writeFileSync(path.join(root, "site", "index.html"), INDEX);
  fs.writeFileSync(path.join(root, "site", "about.html"), ABOUT);
  realFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  fs.rmSync(root, { recursive: true, force: true });
});

describe("the canonical URL mapping follows the validator's own rule", () => {
  it("maps the site index to the origin root and other pages to their route", () => {
    expect(canonicalPageUrl("site/index.html", "https://example.test")).toBe("https://example.test/");
    expect(canonicalPageUrl("site/about.html", "https://example.test")).toBe("https://example.test/about.html");
    expect(canonicalPageUrl("site/compare/maxrewards.html", "https://example.test"))
      .toBe("https://example.test/compare/maxrewards.html");
  });
});

describe("parity is reported as measured, never as intended", () => {
  it("issues a current receipt only when every page matches byte for byte", async () => {
    const bodies = { "/": INDEX, "/about.html": ABOUT };
    globalThis.fetch = async (url) => respond(bodies[new URL(url).pathname]);
    const result = await acquirePagesDeliveryProof({
      root, captureDirectory: captures, ledger: stubLedger(), baseUrl: "https://example.test",
    });
    expect(result.proof.status).toBe("current");
    expect(result.measured.byteParityCount).toBe(2);
    expect(result.measured.findings).toEqual([]);
    expect(result.proof.pages.map((page) => page.canonicalPath))
      .toEqual(["site/about.html", "site/index.html"]);
    for (const page of result.proof.pages) {
      expect(page.byteParity).toBe(true);
      expect(page.contentSha256).toBe(page.repoSha256);
      expect(page.httpStatus).toBe(200);
    }
  });

  it("refuses a current receipt when the origin serves anything else", async () => {
    const bodies = { "/": INDEX, "/about.html": `${ABOUT}<!-- edge injected -->` };
    globalThis.fetch = async (url) => respond(bodies[new URL(url).pathname]);
    const result = await acquirePagesDeliveryProof({
      root, captureDirectory: captures, ledger: stubLedger(), baseUrl: "https://example.test",
    });
    expect(result.proof.status).toBe("missing-production-receipt");
    expect(result.measured.byteParityCount).toBe(1);
    const finding = result.measured.findings.find((entry) => entry.canonicalPath === "site/about.html");
    expect(finding.code).toBe("BYTE_PARITY_ABSENT");
    expect(finding.liveBytes).toBeGreaterThan(finding.repoBytes);
    const row = result.proof.pages.find((page) => page.canonicalPath === "site/about.html");
    expect(row.byteParity).toBe(false);
    expect(row.contentSha256).not.toBe(row.repoSha256);
    // The digest it reports is the digest of the bytes it received.
    expect(row.contentSha256).toBe(sha256(`${ABOUT}<!-- edge injected -->`));
  });

  it("retains the received bytes so every digest can be recomputed", async () => {
    const live = `${ABOUT}<!-- edge injected -->`;
    const bodies = { "/": INDEX, "/about.html": live };
    globalThis.fetch = async (url) => respond(bodies[new URL(url).pathname]);
    const result = await acquirePagesDeliveryProof({
      root, captureDirectory: captures, ledger: stubLedger(), baseUrl: "https://example.test",
    });
    const finding = result.measured.findings.find((entry) => entry.canonicalPath === "site/about.html");
    const retained = fs.readFileSync(path.join(captures, finding.capture));
    expect(retained.toString("utf8")).toBe(live);
    expect(sha256(retained)).toBe(
      result.proof.pages.find((page) => page.canonicalPath === "site/about.html").contentSha256);
  });
});

describe("redirects and unsafe destinations", () => {
  it("follows a bounded redirect chain and reports the final bytes", async () => {
    let hops = 0;
    globalThis.fetch = async (url) => {
      const target = new URL(url);
      if (target.pathname === "/about.html" && hops === 0) {
        hops += 1;
        return respond("", { status: 308, headers: { location: "/about/" } });
      }
      return respond(target.pathname === "/" ? INDEX : ABOUT);
    };
    const result = await acquirePagesDeliveryProof({
      root, captureDirectory: captures, ledger: stubLedger(), baseUrl: "https://example.test",
    });
    expect(result.measured.findings).toEqual([]);
    expect(result.proof.pages.find((page) => page.canonicalPath === "site/about.html").byteParity).toBe(true);
  });

  it("records a finding rather than a pass when the redirect bound is exceeded", async () => {
    globalThis.fetch = async (url) => (new URL(url).pathname === "/"
      ? respond(INDEX)
      : respond("", { status: 302, headers: { location: "/loop.html" } }));
    const result = await acquirePagesDeliveryProof({
      root, captureDirectory: captures, ledger: stubLedger(), baseUrl: "https://example.test",
    });
    const finding = result.measured.findings.find((entry) => entry.canonicalPath === "site/about.html");
    expect(finding.code).toBe("REDIRECT_LIMIT");
    expect(result.proof.status).toBe("missing-production-receipt");
  });

  it("refuses a destination that is not credential-free https", async () => {
    globalThis.fetch = async (url) => (new URL(url).pathname === "/"
      ? respond(INDEX)
      : respond("", { status: 302, headers: { location: "https://user:pass@example.test/about.html" } }));
    const result = await acquirePagesDeliveryProof({
      root, captureDirectory: captures, ledger: stubLedger(), baseUrl: "https://example.test",
    });
    expect(result.measured.findings.find((entry) => entry.canonicalPath === "site/about.html").code)
      .toBe("SECURITY_BLOCKED");
  });
});

describe("the grant governs the acquisition", () => {
  it("plans each page's worst-case chain before its first hop and releases it after", async () => {
    const ledger = stubLedger();
    globalThis.fetch = async (url) => respond(new URL(url).pathname === "/" ? INDEX : ABOUT);
    await acquirePagesDeliveryProof({
      root, captureDirectory: captures, ledger, baseUrl: "https://example.test",
    });
    expect(ledger.reservations).toHaveLength(2);
    for (const reservation of ledger.reservations) {
      expect(reservation.worstCase).toBe(4);
      expect(reservation.released).toBe(true);
      expect(reservation.reason).toContain("pages delivery proof");
    }
  });

  it("propagates a refused local plan instead of returning a successful partial acquisition", async () => {
    const ledger = stubLedger({ refuseAfter: 1 });
    globalThis.fetch = async (url) => respond(new URL(url).pathname === "/" ? INDEX : ABOUT);
    await expect(acquirePagesDeliveryProof({
      root, captureDirectory: captures, ledger, baseUrl: "https://example.test",
    })).rejects.toThrow(/grant ceiling reached/);
    expect(ledger.reservations).toHaveLength(1);
    expect(ledger.reservations[0].released).toBe(true);
  });
});

describe("driven by the real grant ledger rather than a stub", () => {
  // The stub ledger above proves the acquisition logic. This proves the two
  // pieces actually fit: the real wrapper sees the real requests, counts them,
  // and stops the sweep when the grant runs out.
  let ledger;
  let ledgerPath;

  afterEach(() => {
    ledger?.restore();
    ledger = null;
  });

  function installReal(seedStarts = 0) {
    ledgerPath = path.join(root, "acquisition-ledger.jsonl");
    if (seedStarts > 0) {
      fs.writeFileSync(ledgerPath, `${Array.from({ length: seedStarts }, (_, index) =>
        JSON.stringify({ type: "START", at: new Date().toISOString(), campaign: "seed", host: `h${index}` }))
        .join("\n")}\n`);
    }
    // Stub the transport first, so the ledger wraps the stub exactly as it
    // would wrap the real one.
    globalThis.fetch = async (url, init) => {
      expect(init.redirect).toBe("manual");
      return respond(new URL(url).pathname === "/" ? INDEX : ABOUT);
    };
    ledger = installAcquisitionAccounting({ ledgerPath, campaign: "pages-integration" });
    return ledger;
  }

  it("counts one start per page against the real ledger", async () => {
    const real = installReal();
    const result = await acquirePagesDeliveryProof({
      root, captureDirectory: captures, ledger: real, baseUrl: "https://example.test",
    });
    expect(result.proof.status).toBe("current");
    expect(real.state().starts).toBe(2);
    expect(acquisitionState(ledgerPath).remainingStarts).toBe(GRANT_CEILINGS.requestStarts - 2);
  });

  it("refuses the sweep when the real ceiling cannot cover another page", async () => {
    // Room for one page's worst-case chain, not two.
    const real = installReal(GRANT_CEILINGS.requestStarts - 4);
    await expect(acquirePagesDeliveryProof({
      root, captureDirectory: captures, ledger: real, baseUrl: "https://example.test",
    })).rejects.toThrow(/would exceed the grant ceiling/);
    // The grant was not exceeded to discover that.
    expect(real.state().starts).toBeLessThanOrEqual(GRANT_CEILINGS.requestStarts);
  });

  it("propagates per-start refusal instead of returning a successful partial acquisition", async () => {
    const real = installReal(GRANT_CEILINGS.requestStarts - 1);
    const localPlanningOnly = {
      planLocalAllowance() {
        return { release() {} };
      },
    };
    await expect(acquirePagesDeliveryProof({
      root, captureDirectory: captures, ledger: localPlanningOnly, baseUrl: "https://example.test",
    })).rejects.toThrow(/ceiling of 300 request starts is exhausted/);
    expect(real.state()).toMatchObject({ starts: 300, remainingStarts: 0 });
  });

  it("propagates a native accounting synchronization failure", async () => {
    installReal();
    const originalFsync = fs.fsyncSync;
    fs.fsyncSync = () => {
      throw Object.assign(new Error("injected accounting sync failure"), { code: "EIO" });
    };
    try {
      await expect(acquirePagesDeliveryProof({
        root, captureDirectory: captures, ledger, baseUrl: "https://example.test",
      })).rejects.toMatchObject({
        code: "ACQUISITION_ACCOUNTING_IO_FAILED",
        nativeCode: "EIO",
      });
    } finally {
      fs.fsyncSync = originalFsync;
    }
  });
});
