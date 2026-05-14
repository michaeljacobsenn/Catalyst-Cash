import { afterEach, describe, expect, it, vi } from "vitest";
import { Capacitor } from "@capacitor/core";

vi.mock("./logger.js", () => ({
  log: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("./constants.js", () => ({
  APP_VERSION: "2.0.0-test",
}));

vi.mock("./subscription.js", () => ({
  isPro: vi.fn(async () => false),
  isGatingEnforced: vi.fn(() => false),
}));

vi.mock("./revenuecat.js", () => ({
  getRevenueCatAppUserId: vi.fn(async () => null),
}));

vi.mock("./fetchWithRetry.js", () => ({
  fetchWithRetry: vi.fn(),
}));

vi.mock("./utils.js", () => ({
  db: {
    get: vi.fn(async () => true),
    set: vi.fn(async () => undefined),
  },
}));

import {
  batchCategorizeTransactions,
  callAudit,
  classifyMerchant,
  fetchGatingConfig,
  getConfigDisplayCopy,
  getBackendUrl,
  getLastConfigMetadata,
  streamAudit,
} from "./api.js";
import { fetchWithRetry } from "./fetchWithRetry.js";
import { db } from "./utils.js";

function makeStreamingResponse(reader) {
  return {
    ok: true,
    headers: {
      get: () => null,
    },
    body: {
      getReader: () => reader,
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(db.get).mockResolvedValue(true);
  vi.mocked(db.set).mockResolvedValue(undefined);
});

describe("streamAudit stream cleanup", () => {
  it("cancels the reader after normal stream completion", async () => {
    const cancel = vi.fn(async () => undefined);
    const encoder = new TextEncoder();
    const reader = {
      read: vi
        .fn()
        .mockResolvedValueOnce({
          done: false,
          value: encoder.encode('data: {"choices":[{"delta":{"content":"hello"}}]}\n'),
        })
        .mockResolvedValueOnce({ done: true, value: undefined }),
      cancel,
    };

    vi.stubGlobal("fetch", vi.fn(async () => makeStreamingResponse(reader)));

    const chunks = [];
    for await (const chunk of streamAudit("", "snapshot", "backend", "gpt-4.1", "sys", [], "device-1")) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual(["hello"]);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("accepts worker-wrapped text chunks without falling back to an empty response", async () => {
    const cancel = vi.fn(async () => undefined);
    const encoder = new TextEncoder();
    const reader = {
      read: vi
        .fn()
        .mockResolvedValueOnce({
          done: false,
          value: encoder.encode('data: {"text":"Use checking for the dentist bill if it stays above your buffer."}\n'),
        })
        .mockResolvedValueOnce({
          done: false,
          value: encoder.encode('data: {"delta":" Keep savings protected unless checking drops below the floor."}\n'),
        })
        .mockResolvedValueOnce({ done: true, value: undefined }),
      cancel,
    };

    vi.stubGlobal("fetch", vi.fn(async () => makeStreamingResponse(reader)));

    const chunks = [];
    for await (const chunk of streamAudit("", "snapshot", "backend", "gpt-5-nano", "sys", [], "device-1")) {
      chunks.push(chunk);
    }

    expect(chunks.join("")).toBe(
      "Use checking for the dentist bill if it stays above your buffer. Keep savings protected unless checking drops below the floor."
    );
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("cancels the reader when the consumer exits early", async () => {
    const cancel = vi.fn(async () => undefined);
    const encoder = new TextEncoder();
    const reader = {
      read: vi
        .fn()
        .mockResolvedValueOnce({
          done: false,
          value: encoder.encode('data: {"choices":[{"delta":{"content":"partial"}}]}\n'),
        })
        .mockResolvedValueOnce({
          done: false,
          value: encoder.encode('data: {"choices":[{"delta":{"content":"ignored"}}]}\n'),
        }),
      cancel,
    };

    vi.stubGlobal("fetch", vi.fn(async () => makeStreamingResponse(reader)));

    for await (const chunk of streamAudit("", "snapshot", "backend", "gpt-4.1", "sys", [], "device-1")) {
      expect(chunk).toBe("partial");
      break;
    }

    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("cancels the reader when an abort interrupts the stream", async () => {
    const controller = new AbortController();
    const cancel = vi.fn(async () => undefined);
    const encoder = new TextEncoder();
    const abortError = new Error("The operation was aborted.");
    abortError.name = "AbortError";
    const reader = {
      read: vi.fn(async () => {
        if (controller.signal.aborted) throw abortError;
        controller.abort();
        return {
          done: false,
          value: encoder.encode('data: {"choices":[{"delta":{"content":"chunk"}}]}\n'),
        };
      }),
      cancel,
    };

    vi.stubGlobal("fetch", vi.fn(async () => makeStreamingResponse(reader)));

    const generator = streamAudit("", "snapshot", "backend", "gpt-4.1", "sys", [], "device-1", controller.signal);

    await expect((async () => {
      for await (const _chunk of generator) {
        // Abort is triggered by the reader mock before the next iteration.
      }
    })()).rejects.toThrow(/aborted/i);

    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe("backend URL selection", () => {
  it("uses the loopback-safe worker URL for /config on localhost and 127.0.0.1", async () => {
    vi.stubGlobal("window", {
      location: { hostname: "127.0.0.1" },
    });
    const fetchSpy = vi.fn(async () => ({
      ok: true,
      json: async () => ({ gatingMode: "soft", minVersion: "2.0.0" }),
    }));
    vi.stubGlobal("fetch", fetchSpy);

    const config = await fetchGatingConfig();

    expect(config).toEqual({ gatingMode: "soft", minVersion: "2.0.0" });
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://catalystcash-api.portfoliopro-app.workers.dev/config",
      expect.objectContaining({ method: "GET" })
    );
  });

  it("caches and exposes valid optional /config metadata without changing the gating shape", async () => {
    vi.stubGlobal("window", {
      location: { hostname: "127.0.0.1" },
    });
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({
        schemaVersion: 1,
        configVersion: "2026-05-13.1",
        generatedAt: "2026-05-13T13:00:00.000Z",
        ttlSeconds: 300,
        policyVersion: "worker-policy-v1",
        catalogVersion: "builtin-catalog",
        copyVersion: "builtin-copy",
        capabilities: {
          versionedConfig: true,
          remoteCopy: false,
        },
        displayCopy: {
          aiLimits: {
            auditLimitFallback: "Remote audit fallback copy.",
            chatRemainingToday: "Remote {remaining} {modelName} chats left.",
            unknownKey: "Ignored.",
          },
          plaidStatus: {
            reconnectRequired: "Remote reconnect copy.",
            cachedWaitingForLiveSync: "Remote cached sync copy.",
            unknownKey: "Ignored.",
          },
        },
        gatingMode: "live",
        minVersion: "2.0.0",
      }),
    })));

    const config = await fetchGatingConfig({ forceRefresh: true });

    expect(config).toEqual({ gatingMode: "live", minVersion: "2.0.0" });
    expect(Object.keys(config)).toEqual(["gatingMode", "minVersion"]);
    expect(getLastConfigMetadata()).toEqual({
      schemaVersion: 1,
      configVersion: "2026-05-13.1",
      generatedAt: "2026-05-13T13:00:00.000Z",
      ttlSeconds: 300,
      policyVersion: "worker-policy-v1",
      catalogVersion: "builtin-catalog",
      copyVersion: "builtin-copy",
      capabilities: {
        versionedConfig: true,
        remoteCopy: false,
      },
      displayCopy: {
        aiLimits: {
          auditLimitFallback: "Remote audit fallback copy.",
          chatRemainingToday: "Remote {remaining} {modelName} chats left.",
        },
        plaidStatus: {
          reconnectRequired: "Remote reconnect copy.",
          cachedWaitingForLiveSync: "Remote cached sync copy.",
        },
      },
    });
    expect(getConfigDisplayCopy().aiLimits.auditLimitFallback).toBe("Remote audit fallback copy.");
    expect(getConfigDisplayCopy().aiLimits.modelDailyLimitReached).toBe(
      "Daily {modelId} limit reached ({limit}/day). Try a different AI model."
    );
    expect(getConfigDisplayCopy().plaidStatus.reconnectRequired).toBe("Remote reconnect copy.");
    expect(getConfigDisplayCopy().plaidStatus.noBankConnections).toBe(
      "No bank connections. Connect via Settings > Bank Connections."
    );
  });

  it("sanitizes malformed optional /config metadata without changing gating fallback behavior", async () => {
    vi.stubGlobal("window", {
      location: { hostname: "127.0.0.1" },
    });
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({
        schemaVersion: "1",
        configVersion: "",
        generatedAt: "not-a-date",
        ttlSeconds: -1,
        policyVersion: null,
        catalogVersion: {},
        copyVersion: [],
        capabilities: {
          versionedConfig: "yes",
          remoteCopy: false,
        },
        displayCopy: {
          aiLimits: {
            auditLimitFallback: "",
            chatRemainingToday: 123,
            modelDailyLimitReached: "x".repeat(241),
          },
          plaidStatus: {
            reconnectRequired: "",
            cachedWaitingForLiveSync: "<script>alert(1)</script>",
            noBankConnections: 123,
          },
        },
        gatingMode: "soft",
        minVersion: "2.0.0",
      }),
    })));

    const config = await fetchGatingConfig({ forceRefresh: true });

    expect(config).toEqual({ gatingMode: "soft", minVersion: "2.0.0" });
    expect(Object.keys(config)).toEqual(["gatingMode", "minVersion"]);
    expect(getLastConfigMetadata()).toEqual({
      capabilities: {
        remoteCopy: false,
      },
    });
    expect(getConfigDisplayCopy().aiLimits.auditLimitFallback).toBe("Daily audit limit reached. Try again later.");
    expect(getConfigDisplayCopy().plaidStatus.reconnectRequired).toBe(
      "Your linked banks need to be reconnected in Settings > Bank Connections before balances can sync."
    );
  });

  it("honors valid server ttlSeconds for the config cache duration", async () => {
    vi.stubGlobal("window", {
      location: { hostname: "127.0.0.1" },
    });
    let now = 1_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          schemaVersion: 1,
          ttlSeconds: 1,
          gatingMode: "soft",
          minVersion: "2.0.0",
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          schemaVersion: 1,
          ttlSeconds: 1,
          gatingMode: "live",
          minVersion: "2.1.0",
        }),
      });
    vi.stubGlobal("fetch", fetchSpy);

    await expect(fetchGatingConfig({ forceRefresh: true })).resolves.toEqual({
      gatingMode: "soft",
      minVersion: "2.0.0",
    });

    now += 999;
    await expect(fetchGatingConfig()).resolves.toEqual({
      gatingMode: "soft",
      minVersion: "2.0.0",
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    now += 2;
    await expect(fetchGatingConfig()).resolves.toEqual({
      gatingMode: "live",
      minVersion: "2.1.0",
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("falls back to the existing cache duration when ttlSeconds is malformed", async () => {
    vi.stubGlobal("window", {
      location: { hostname: "127.0.0.1" },
    });
    let now = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const fetchSpy = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        schemaVersion: 1,
        ttlSeconds: "1",
        gatingMode: "soft",
        minVersion: "2.0.0",
      }),
    }));
    vi.stubGlobal("fetch", fetchSpy);

    await expect(fetchGatingConfig({ forceRefresh: true })).resolves.toEqual({
      gatingMode: "soft",
      minVersion: "2.0.0",
    });

    now += 14 * 60 * 1000;
    await expect(fetchGatingConfig()).resolves.toEqual({
      gatingMode: "soft",
      minVersion: "2.0.0",
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(getLastConfigMetadata()).toEqual({ schemaVersion: 1 });
  });

  it("falls back to bundled display copy when remote display copy is stale", async () => {
    vi.stubGlobal("window", {
      location: { hostname: "127.0.0.1" },
    });
    let now = 50_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({
        schemaVersion: 1,
        ttlSeconds: 1,
        displayCopy: {
          aiLimits: {
            auditRemaining: "Remote {remaining}/{limit} audits left.",
          },
          plaidStatus: {
            noBankConnections: "Remote connect a bank copy.",
          },
        },
        gatingMode: "soft",
        minVersion: "2.0.0",
      }),
    })));

    await fetchGatingConfig({ forceRefresh: true });
    expect(getConfigDisplayCopy().aiLimits.auditRemaining).toBe("Remote {remaining}/{limit} audits left.");
    expect(getConfigDisplayCopy().plaidStatus.noBankConnections).toBe("Remote connect a bank copy.");

    now += 1001;
    expect(getConfigDisplayCopy().aiLimits.auditRemaining).toBe("{remaining} of {limit} audits remaining");
    expect(getConfigDisplayCopy().plaidStatus.noBankConnections).toBe(
      "No bank connections. Connect via Settings > Bank Connections."
    );
  });

  it("uses the workers hostname on native builds", () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    vi.stubGlobal("window", {
      location: { hostname: "catalystcash.app" },
    });

    expect(getBackendUrl()).toBe("https://catalystcash-api.portfoliopro-app.workers.dev");
  });

  it("uses the custom API domain on production web hosts", () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);
    vi.stubGlobal("window", {
      location: { hostname: "catalystcash.app" },
    });

    expect(getBackendUrl()).toBe("https://api.catalystcash.app");
  });
});

describe("callAudit", () => {
  it("bypasses retry backoff for user-triggered audits", async () => {
    const fetchSpy = vi.fn(async () => ({
      ok: true,
      headers: {
        get: () => null,
      },
      json: async () => ({ result: '{"ok":true}' }),
    }));
    vi.stubGlobal("fetch", fetchSpy);

    const result = await callAudit(
      "",
      "snapshot",
      "backend",
      "gpt-4.1",
      { variant: "core" },
      [],
      "device-1"
    );

    expect(result).toBe('{"ok":true}');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchWithRetry).not.toHaveBeenCalled();
  });
});

describe("AI utility consent guard", () => {
  it("does not send merchant classification to the backend before AI consent", async () => {
    vi.mocked(db.get).mockResolvedValue(false);
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    await expect(classifyMerchant("Local cafe")).resolves.toBe("catch-all");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(fetchWithRetry).not.toHaveBeenCalled();
  });

  it("does not send batch transaction categorization to the backend before AI consent", async () => {
    vi.mocked(db.get).mockResolvedValue(false);
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    await expect(batchCategorizeTransactions(["Local cafe", "Market"])).resolves.toEqual({});
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(fetchWithRetry).not.toHaveBeenCalled();
  });
});
