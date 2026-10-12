import fs from "node:fs";
import { EventEmitter } from "node:events";
import https from "node:https";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { installAcquisitionAccounting, readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";

import {
  cancellationLinksHash,
  classifyHttpStatus,
  createPinnedLookup,
  fetchCancellationLinkObservation,
  groupCancellationLinks,
  isPublicNetworkAddress,
  parseCancellationLinkAuditArgs,
  selectCancellationLinkAuditCandidates,
  validateObservationArtifact,
} from "./catalog-cancellation-link-audit.mjs";

describe("catalog cancellation-link audit", () => {
  it("defaults to a bounded, low-concurrency batch", () => {
    expect(parseCancellationLinkAuditArgs([])).toEqual({
      mode: "check",
      limit: 25,
      only: null,
      concurrency: 4,
      timeoutMs: 8_000,
    });
  });

  it("parses an explicit bounded write", () => {
    expect(parseCancellationLinkAuditArgs([
      "--write",
      "--limit", "8",
      "--only", "netflix",
      "--concurrency", "2",
      "--timeout-ms", "5000",
    ])).toEqual({
      mode: "write",
      limit: 8,
      only: "netflix",
      concurrency: 2,
      timeoutMs: 5_000,
    });
  });

  it("supports non-blocking partial status and keeps execution modes exclusive", () => {
    expect(parseCancellationLinkAuditArgs(["--status"]).mode).toBe("status");
    expect(() => parseCancellationLinkAuditArgs(["--status", "--write"])).toThrow(/mutually exclusive/);
  });

  it("deduplicates aliases by canonical URL without losing coverage", () => {
    expect(groupCancellationLinks({
      "Example": "https://example.com/account",
      "example alias": "https://example.com/account",
      Other: "https://other.example/cancel",
    })).toEqual([
      {
        url: "https://example.com/account",
        aliases: ["Example", "example alias"],
      },
      {
        url: "https://other.example/cancel",
        aliases: ["Other"],
      },
    ]);
  });

  it("does not treat an unresolved redirect as a reachable cancellation destination", () => {
    expect(classifyHttpStatus(200)).toBe("REACHABLE");
    expect(classifyHttpStatus(302)).toBe("UNEXPECTED_STATUS");
    expect(classifyHttpStatus(403)).toBe("ACCESS_RESTRICTED");
    expect(classifyHttpStatus(404)).toBe("BROKEN");
  });

  it("hashes the same link map identically regardless of object insertion order", () => {
    expect(cancellationLinksHash({
      b: "https://b.example/cancel",
      a: "https://a.example/cancel",
    })).toBe(cancellationLinksHash({
      a: "https://a.example/cancel",
      b: "https://b.example/cancel",
    }));
  });

  it("rejects insecure and credential-bearing destinations", () => {
    expect(() => groupCancellationLinks({ bad: "http://example.com" })).toThrow(/https URL/);
    expect(() => groupCancellationLinks({ bad: "https://user:pass@example.com" })).toThrow(/credential-free/);
  });

  it("rejects private, local, documentation, and loopback network addresses", () => {
    expect(isPublicNetworkAddress("8.8.8.8")).toBe(true);
    expect(isPublicNetworkAddress("10.0.0.1")).toBe(false);
    expect(isPublicNetworkAddress("127.0.0.1")).toBe(false);
    expect(isPublicNetworkAddress("169.254.169.254")).toBe(false);
    expect(isPublicNetworkAddress("192.0.2.10")).toBe(false);
    expect(isPublicNetworkAddress("::1")).toBe(false);
    expect(isPublicNetworkAddress("2001:4860:4860::8888")).toBe(true);
  });

  it("pins each request to the reviewed public DNS result instead of resolving again", async () => {
    const lookup = createPinnedLookup([{ address: "8.8.8.8", family: 4 }]);
    const single = await new Promise((resolve, reject) => {
      lookup("public.example", { family: 4 }, (error, address, family) => {
        if (error) reject(error);
        else resolve({ address, family });
      });
    });
    const all = await new Promise((resolve, reject) => {
      lookup("public.example", { all: true }, (error, addresses) => {
        if (error) reject(error);
        else resolve(addresses);
      });
    });

    expect(single).toEqual({ address: "8.8.8.8", family: 4 });
    expect(all).toEqual([{ address: "8.8.8.8", family: 4 }]);
    expect(() => createPinnedLookup([{ address: "127.0.0.1", family: 4 }])).toThrow(/no reviewed public address/);
  });

  it("audits pending URLs before rotating through the oldest prior observations", () => {
    const groups = [
      { url: "https://a.example/cancel", aliases: ["a"] },
      { url: "https://b.example/cancel", aliases: ["b"] },
      { url: "https://c.example/cancel", aliases: ["c"] },
    ];
    const previous = new Map([
      [groups[0].url, { observedAt: "2026-07-25T00:00:00.000Z" }],
      [groups[1].url, { observedAt: "2026-07-24T00:00:00.000Z" }],
    ]);
    expect(selectCancellationLinkAuditCandidates(groups, previous, { only: null, limit: 2 }))
      .toEqual([groups[2], groups[1]]);
  });

  it("blocks a redirect to a private host and never treats reachability as flow proof", async () => {
    const fetchImpl = async () => new Response(null, {
      status: 302,
      headers: { location: "https://private.example/cancel" },
    });
    const resolver = async (hostname) => [{
      address: hostname === "private.example" ? "10.0.0.1" : "8.8.8.8",
      family: 4,
    }];
    const observation = await fetchCancellationLinkObservation(
      { url: "https://public.example/cancel", aliases: ["public"] },
      5_000,
      {
        fetchImpl,
        resolver,
        now: () => new Date("2026-07-26T12:00:00.000Z"),
      },
    );
    expect(observation).toMatchObject({
      reachability: "SECURITY_BLOCKED",
      cancellationFlowProof: "NOT_REVIEWED",
      httpStatus: null,
    });
  });

  it("records bounded redirects separately from semantic cancellation proof", async () => {
    const responses = [
      new Response(null, { status: 302, headers: { location: "https://login.example/account?locale=en#top" } }),
      new Response(null, { status: 200 }),
    ];
    const observation = await fetchCancellationLinkObservation(
      { url: "https://public.example/cancel", aliases: ["public"] },
      5_000,
      {
        fetchImpl: async () => responses.shift(),
        resolver: async () => [{ address: "8.8.8.8", family: 4 }],
        now: () => new Date("2026-07-26T12:00:00.000Z"),
      },
    );
    expect(observation).toMatchObject({
      reachability: "REACHABLE",
      cancellationFlowProof: "NOT_REVIEWED",
      redirectCount: 1,
      redirectHosts: ["public.example", "login.example"],
      finalUrl: "https://login.example/account",
    });
  });

  it("propagates accounting refusal instead of storing it as a network observation", async () => {
    const refused = Object.assign(new Error("grant exhausted"), { code: "ACQUISITION_CEILING_REACHED" });
    await expect(fetchCancellationLinkObservation(
      { url: "https://public.example/cancel", aliases: ["public"] },
      5_000,
      {
        fetchImpl: async () => { throw refused; },
        resolver: async () => [{ address: "8.8.8.8", family: 4 }],
      },
    )).rejects.toBe(refused);
  });

  it("propagates native ledger I/O failure before cancellation transport dispatch", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cancellation-accounting-"));
    const originalRequest = https.request;
    const originalFsync = fs.fsyncSync;
    let dispatches = 0;
    https.request = () => {
      dispatches += 1;
      return {};
    };
    const grant = installAcquisitionAccounting({
      ledgerPath: path.join(directory, "ledger.jsonl"),
      campaign: "cancellation-native-failure",
    });
    fs.fsyncSync = () => {
      throw Object.assign(new Error("injected accounting sync failure"), { code: "EIO" });
    };
    try {
      await expect(fetchCancellationLinkObservation(
        { url: "https://public.example/cancel", aliases: ["public"] },
        5_000,
        { resolver: async () => [{ address: "8.8.8.8", family: 4 }] },
      )).rejects.toMatchObject({ code: "ACQUISITION_ACCOUNTING_IO_FAILED", nativeCode: "EIO" });
      expect(dispatches).toBe(0);
    } finally {
      fs.fsyncSync = originalFsync;
      grant.restore();
      https.request = originalRequest;
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("fails a completion gate for missing, stale, and unhealthy observations with exact debt URLs", () => {
    const links = {
      Current: "https://current.example/cancel",
      Broken: "https://broken.example/cancel",
      Missing: "https://missing.example/cancel",
    };
    const groups = groupCancellationLinks(links);
    const artifact = {
      schemaVersion: 1,
      cancellationLinksHash: cancellationLinksHash(links),
      observations: [
        {
          ...groups[0],
          observedAt: "2026-07-01T00:00:00.000Z",
          reachability: "BROKEN",
          cancellationFlowProof: "NOT_REVIEWED",
        },
        {
          ...groups[1],
          observedAt: "2026-07-26T00:00:00.000Z",
          reachability: "REACHABLE",
          cancellationFlowProof: "NOT_REVIEWED",
        },
      ],
    };
    const result = validateObservationArtifact(artifact, links, groups, {
      now: new Date("2026-07-26T12:00:00.000Z"),
      freshnessSlaDays: 7,
      requireComplete: true,
      enforceFreshness: true,
      enforceHealth: true,
    });
    expect(result).toMatchObject({
      remainingUniqueUrlCount: 1,
      staleUniqueUrlCount: 1,
      healthDebtUniqueUrlCount: 1,
      healthDebtByReachability: {
        BROKEN: {
          count: 1,
          urls: ["https://broken.example/cancel"],
        },
      },
    });
    expect(result.errors).toEqual(expect.arrayContaining([
      expect.stringContaining("coverage incomplete"),
      expect.stringContaining("freshness exceeded"),
      "unhealthy BROKEN observations (1): https://broken.example/cancel",
    ]));
  });

  it("accepts access-restricted endpoints as current reachability without claiming flow proof", () => {
    const links = { Restricted: "https://restricted.example/cancel" };
    const groups = groupCancellationLinks(links);
    const result = validateObservationArtifact({
      schemaVersion: 1,
      cancellationLinksHash: cancellationLinksHash(links),
      observations: [{
        ...groups[0],
        observedAt: "2026-07-26T00:00:00.000Z",
        reachability: "ACCESS_RESTRICTED",
        cancellationFlowProof: "NOT_REVIEWED",
      }],
    }, links, groups, {
      now: new Date("2026-07-26T12:00:00.000Z"),
      freshnessSlaDays: 7,
      requireComplete: true,
      enforceFreshness: true,
      enforceHealth: true,
    });
    expect(result.errors).toEqual([]);
    expect(result.healthDebtUniqueUrlCount).toBe(0);
  });

  const group = { url: "https://public.example/cancel", aliases: ["public"] };
  const now = () => new Date("2026-10-12T12:00:00.000Z");
  const priorGet = () => ({ ...group, aliases: [...group.aliases], method: "GET", httpStatus: 200,
    reachability: "REACHABLE", cancellationFlowProof: "NOT_REVIEWED", observedAt: "2026-10-04T12:00:00.000Z",
    finalUrl: group.url, finalHost: "public.example", redirectCount: 0, redirectHosts: ["public.example"] });
  const resolver = async () => [{ address: "8.8.8.8", family: 4 }];

  it.each([404, 405, 410, 501])("keeps the default HEAD%s fallback to one bounded GET", async status => {
    const calls = [];
    const result = await fetchCancellationLinkObservation(group, 5_000, { resolver, now,
      fetchImpl: async (_url, request) => { calls.push(request); return new Response(null, { status: request.method === "HEAD" ? status : 200 }); } });
    expect(calls.map(call => call.method)).toEqual(["HEAD", "GET"]);
    expect(calls[1].headers.range).toBe("bytes=0-4095");
    expect(result).toMatchObject({ method: "GET", cancellationFlowProof: "NOT_REVIEWED" });
  });

  it("uses valid sameURL retained GET knowledge only as a fresh bounded request method", async () => {
    const calls = [], prior = priorGet();
    const before = JSON.stringify(prior);
    const result = await fetchCancellationLinkObservation(group, 5_000, { resolver, now, priorObservation: prior,
      fetchImpl: async (_url, request) => { calls.push(request); return new Response(null, { status: 206 }); } });
    expect(calls.map(call => call.method)).toEqual(["GET"]);
    expect(calls[0]).toMatchObject({ redirect: "manual", headers: { range: "bytes=0-4095" } });
    expect(result).toMatchObject({ method: "GET", observedAt: now().toISOString(), httpStatus: 206,
      reachability: "REACHABLE", cancellationFlowProof: "NOT_REVIEWED" });
    expect(JSON.stringify(prior)).toBe(before);
  });

  it.each([
    ["foreignURL", { url: "https://foreign.example/cancel" }],
    ["foreignAlias", { aliases: ["another"] }], ["duplicateAlias", { aliases: ["public", "public"] }],
    ["HEAD", { method: "HEAD" }], ["failedGET", { httpStatus: 403 }],
    ["statusString", { httpStatus: "200" }], ["restricted", { reachability: "ACCESS_RESTRICTED" }],
    ["claimedFlow", { cancellationFlowProof: "REVIEWED" }],
    ["future", { observedAt: "2026-10-12T12:00:01.000Z" }], ["invalidTime", { observedAt: "unknown" }],
    ["objectTime", { observedAt: { toString: null } }],
    ["privateFinal", { finalUrl: "https://127.0.0.1/cancel", finalHost: "127.0.0.1" }],
    ["foreignFinalHost", { finalHost: "another.example" }], ["tooManyRedirects", { redirectCount: 6 }],
    ["foreignInitialHost", { redirectHosts: ["another.example"] }],
    ["unredactedFinal", { finalUrl: group.url + "?token=fixture" }],
  ])("does not select directGET from invalid %s metadata", async (_name, change) => {
    const calls = [];
    const result = await fetchCancellationLinkObservation(group, 5_000, { resolver, now,
      priorObservation: { ...priorGet(), ...change },
      fetchImpl: async (_url, request) => { calls.push(request.method); return new Response(null, { status: 200 }); } });
    expect(calls).toEqual(["HEAD"]);
    expect(result.cancellationFlowProof).toBe("NOT_REVIEWED");
  });

  it("does not repeat a direct GET failure or reuse prior success as fresh health", async () => {
    let calls = 0;
    const result = await fetchCancellationLinkObservation(group, 5_000, { resolver, now, priorObservation: priorGet(),
      fetchImpl: async () => { calls += 1; return new Response(null, { status: 404 }); } });
    expect(calls).toBe(1);
    expect(result).toMatchObject({ method: "GET", reachability: "BROKEN", httpStatus: 404,
      cancellationFlowProof: "NOT_REVIEWED" });
  });

  it("reports GET on direct and fallback GET errors without claiming flow proof", async () => {
    for (const priorObservation of [undefined, priorGet()]) {
      const result = await fetchCancellationLinkObservation(group, 5_000, { resolver, now, priorObservation,
        fetchImpl: async (_url, request) => {
          if (request.method === "HEAD") return new Response(null, { status: 405 });
          throw new Error("offline transport refusal");
        } });
      expect(result).toMatchObject({ method: "GET", reachability: "NETWORK_ERROR", httpStatus: null,
        cancellationFlowProof: "NOT_REVIEWED" });
    }
  });

  it("fresh DNS review still blocks cachedGET knowledge before any transport", async () => {
    let calls = 0;
    const result = await fetchCancellationLinkObservation(group, 5_000, { now, priorObservation: priorGet(),
      resolver: async () => [{ address: "10.0.0.1", family: 4 }],
      fetchImpl: async () => { calls += 1; return new Response(null, { status: 200 }); } });
    expect(calls).toBe(0);
    expect(result).toMatchObject({ method: "GET", reachability: "SECURITY_BLOCKED",
      cancellationFlowProof: "NOT_REVIEWED" });
  });

  it("counts every native redirect before transport and reduces HEAD-toGET four calls to two", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cancellation-efficiency-"));
    const ledgerPath = path.join(directory, "ledger.jsonl"), calls = [];
    const originalRequest = https.request;
    https.request = (url, request, callback) => {
      calls.push({ method: request.method, url: String(url), starts: readAcquisitionLedger(ledgerPath).starts, range: request.headers.range });
      const outgoing = new EventEmitter();
      outgoing.end = () => callback({ statusCode: new URL(url).pathname === "/cancel" ? 302 : request.method === "HEAD" ? 405 : 206,
        headers: { location: "/final" }, destroy() {} });
      return outgoing;
    };
    const grant = installAcquisitionAccounting({ ledgerPath, campaign: "cancellation-TEST-efficiency" });
    try {
      const first = await fetchCancellationLinkObservation(group, 5_000, { resolver, now });
      expect(calls.map(call => call.method)).toEqual(["HEAD", "HEAD", "GET", "GET"]);
      expect(readAcquisitionLedger(ledgerPath).starts).toBe(4);
      const second = await fetchCancellationLinkObservation(group, 5_000, { resolver, now, priorObservation: first });
      expect(calls.slice(4).map(call => call.method)).toEqual(["GET", "GET"]);
      expect(calls.map(call => call.starts)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(calls.slice(2).every(call => call.range === "bytes=0-4095")).toBe(true);
      expect(readAcquisitionLedger(ledgerPath).starts).toBe(6);
      expect(second).toMatchObject({ redirectCount: 1, method: "GET", cancellationFlowProof: "NOT_REVIEWED" });
    } finally { grant.restore(); https.request = originalRequest; fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it("directGET cannot conceal accounting refusal or dispatch before ledger I/O succeeds", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cancellation-GET-accounting-"));
    const originalRequest = https.request, originalFsync = fs.fsyncSync;
    let calls = 0;
    https.request = () => { calls += 1; return {}; };
    const grant = installAcquisitionAccounting({ ledgerPath: path.join(directory, "ledger.jsonl"), campaign: "cancellation-TEST-GET-refusal" });
    fs.fsyncSync = () => { throw Object.assign(new Error("offline sync failure"), { code: "EIO" }); };
    try {
      await expect(fetchCancellationLinkObservation(group, 5_000, { resolver, now, priorObservation: priorGet() }))
        .rejects.toMatchObject({ code: "ACQUISITION_ACCOUNTING_IO_FAILED", nativeCode: "EIO" });
      expect(calls).toBe(0);
    } finally { fs.fsyncSync = originalFsync; grant.restore(); https.request = originalRequest;
      fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it("directGET still stops at the existing six-request redirect bound", async () => {
    let calls = 0;
    const result = await fetchCancellationLinkObservation(group, 5_000, { resolver, now, priorObservation: priorGet(),
      fetchImpl: async () => { calls += 1; return new Response(null, { status: 302, headers: { location: "/loop" } }); } });
    expect(calls).toBe(6);
    expect(result).toMatchObject({ method: "GET", reachability: "REDIRECT_LIMIT", cancellationFlowProof: "NOT_REVIEWED" });
  });
});
