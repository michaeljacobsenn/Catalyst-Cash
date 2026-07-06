import { afterEach, describe, expect, it, vi } from "vitest";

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
  getOrCreateDeviceId: vi.fn(async () => "device-test"),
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
  vi.clearAllMocks();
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
    for await (const chunk of streamAudit("", "snapshot", "backend", "gpt-5.4-mini", "sys", [], "device-1")) {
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
    for await (const chunk of streamAudit("", "snapshot", "backend", "gpt-5.4-nano", "sys", [], "device-1")) {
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

    for await (const chunk of streamAudit("", "snapshot", "backend", "gpt-5.4-mini", "sys", [], "device-1")) {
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

    const generator = streamAudit("", "snapshot", "backend", "gpt-5.4-mini", "sys", [], "device-1", controller.signal);

    await expect((async () => {
      for await (const _chunk of generator) {
        // Abort is triggered by the reader mock before the next iteration.
      }
    })()).rejects.toThrow(/aborted/i);

    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe("streamAudit identity 401 self-heal", () => {
  function makeReader(chunks) {
    let i = 0;
    return {
      read: vi.fn(async () => {
        if (i >= chunks.length) return { done: true, value: undefined };
        return { done: false, value: chunks[i++] };
      }),
      cancel: vi.fn(async () => undefined),
    };
  }

  it("clears the session and retries once after a 401, then streams", async () => {
    const encoder = new TextEncoder();
    const reader = makeReader([
      encoder.encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n'),
    ]);
    const unauthorized = {
      status: 401,
      ok: false,
      headers: { get: () => null },
      json: async () => ({ error: "identity_session_required" }),
    };
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(unauthorized)
      .mockResolvedValueOnce(makeStreamingResponse(reader));
    vi.stubGlobal("fetch", fetchSpy);

    const chunks = [];
    for await (const chunk of streamAudit("", "snapshot", "backend", "gpt-5.4-mini", "sys", [], "device-1")) {
      chunks.push(chunk);
    }

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(chunks.join("")).toBe("ok");
  });

  it("does not retry when the first attempt succeeds", async () => {
    const encoder = new TextEncoder();
    const reader = makeReader([
      encoder.encode('data: {"choices":[{"delta":{"content":"hi"}}]}\n'),
    ]);
    const fetchSpy = vi.fn().mockResolvedValue(makeStreamingResponse(reader));
    vi.stubGlobal("fetch", fetchSpy);

    const chunks = [];
    for await (const chunk of streamAudit("", "snapshot", "backend", "gpt-5.4-mini", "sys", [], "device-1")) {
      chunks.push(chunk);
    }

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(chunks.join("")).toBe("hi");
  });

  it("surfaces the backend error when the retry also returns 401", async () => {
    const unauthorized = () => ({
      status: 401,
      ok: false,
      headers: { get: () => null },
      json: async () => ({ error: "identity_session_required" }),
    });
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(unauthorized());
    vi.stubGlobal("fetch", fetchSpy);

    await expect((async () => {
      for await (const _chunk of streamAudit("", "snapshot", "backend", "gpt-5.4-mini", "sys", [], "device-1")) {
        // no-op
      }
    })()).rejects.toThrow(/identity_session_required/i);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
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
      "gpt-5.4-mini",
      { variant: "core" },
      [],
      "device-1"
    );

    expect(result).toBe('{"ok":true}');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchWithRetry).not.toHaveBeenCalled();
  });
});

describe("merchant classification", () => {
  it("parses a dining result for a specific merchant through the AI fallback", async () => {
    vi.mocked(fetchWithRetry).mockResolvedValue({
      ok: true,
      headers: { get: () => null },
      json: async () => ({ result: '{"category":"dining"}' }),
    });

    await expect(classifyMerchant("Skolnik's Route 22")).resolves.toBe("dining");
    expect(fetchWithRetry).toHaveBeenCalledTimes(1);
    const [, requestInit] = vi.mocked(fetchWithRetry).mock.calls[0];
    expect(JSON.parse(requestInit.body)).toMatchObject({
      type: "chat",
      context: { variant: "location-categorization" },
      responseFormat: "json",
    });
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
