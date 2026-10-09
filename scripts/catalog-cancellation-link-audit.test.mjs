import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { installAcquisitionAccounting } from "./acquisition-grant-ledger.mjs";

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
});
