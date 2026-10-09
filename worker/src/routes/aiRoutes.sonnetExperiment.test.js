import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_SONNET_TREATMENT_MODEL_ID } from "../lib/aiRouting.js";
import { FREE_MODEL_ID, PRO_PRIMARY_MODEL_ID } from "../lib/quota.js";
import { handleAuditRoute } from "./aiRoutes.js";

function makeCtx() {
  const tasks = [];
  return {
    waitUntil(task) {
      tasks.push(task);
    },
    async flush() {
      await Promise.all(tasks);
    },
  };
}

function makeEnv(overrides = {}) {
  return {
    NODE_ENV: "test",
    OPENAI_API_KEY: "openai-test-key",
    ...overrides,
  };
}

function makeRequest({
  tier = "pro",
  revenueCatAppUserId = "rc-sonnet-experiment",
  body = {},
} = {}) {
  return new Request("https://api.catalystcash.app/audit", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Catalyst-Testing": "1",
      "X-Subscription-Tier": tier,
      "X-RC-App-User-ID": revenueCatAppUserId,
    },
    body: JSON.stringify({
      snapshot: "financial snapshot",
      systemPrompt: "Return JSON only.",
      history: [],
      type: "audit",
      provider: "openai",
      stream: false,
      responseFormat: "json",
      ...body,
    }),
  });
}

async function runRoute(request, env) {
  const ctx = makeCtx();
  const response = await handleAuditRoute({
    request,
    url: new URL(request.url),
    env,
    ctx,
    cors: {},
  });
  await ctx.flush();
  return response;
}

function installProviderMock() {
  const calls = [];
  const fetchMock = vi.fn(async (input, init) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body || "{}"));
    calls.push({ url, body });
    if (url === "https://api.anthropic.com/v1/messages") {
      return new Response(JSON.stringify({
        content: [{ type: "text", text: '{"ok":true}' }],
        usage: { input_tokens: 40, output_tokens: 8 },
      }), { status: 200 });
    }
    if (url === "https://api.openai.com/v1/chat/completions") {
      return new Response(JSON.stringify({
        choices: [{ message: { content: body.response_format ? '{"ok":true}' : "chat ok" } }],
        usage: { prompt_tokens: 30, completion_tokens: 6 },
      }), { status: 200 });
    }
    throw new Error(`Unexpected provider URL: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

const enabledExperimentEnv = {
  SONNET_AB_ENABLED: "true",
  ANTHROPIC_API_KEY: "anthropic-test-key",
  AI_ROUTING_JSON: JSON.stringify({
    sonnetExperiment: {
      treatmentModel: DEFAULT_SONNET_TREATMENT_MODEL_ID,
      treatmentRatio: 1,
    },
  }),
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("isolated GPT-5.6 audit eval transport", () => {
  it("rejects eval controls unless the authenticated testing bypass is active", async () => {
    const { fetchMock } = installProviderMock();
    const response = await runRoute(makeRequest({
      tier: "free",
      body: {
        systemPrompt: undefined,
        context: {},
        model: "gpt-5.6-luna",
        reasoningEffort: "none",
        auditEval: { runId: "eval-run-001", maxProviderAttempts: 3 },
      },
    }), makeEnv({
      NODE_ENV: "development",
      REQUIRE_AUDIT_IDENTITY: "false",
    }));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error: "Authenticated testing bypass missing for audit eval.",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("routes and attests the exact candidate model and reasoning effort", async () => {
    const { calls } = installProviderMock();
    const response = await runRoute(makeRequest({
      tier: "free",
      body: {
        model: "gpt-5.6-luna",
        reasoningEffort: "none",
        auditEval: { runId: "eval-run-001", maxProviderAttempts: 3 },
      },
    }), makeEnv());

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: "https://api.openai.com/v1/chat/completions",
      body: {
        model: "gpt-5.6-luna",
        reasoning_effort: "none",
      },
    });
    expect(response.headers.get("X-Audit-Eval-Run-ID")).toBe("eval-run-001");
    expect(response.headers.get("X-Audit-Eval-Requested-Model")).toBe("gpt-5.6-luna");
    expect(response.headers.get("X-Audit-Eval-Provider-Model")).toBe("gpt-5.6-luna");
    expect(response.headers.get("X-Audit-Eval-Applied-Reasoning-Effort")).toBe("none");
    expect(response.headers.get("X-Audit-Eval-Provider-Attempts")).toBe("1");
    expect(response.headers.get("X-Audit-Eval-Prompt-Tokens")).toBe("30");
    expect(response.headers.get("X-Audit-Eval-Completion-Tokens")).toBe("6");
  });

  it("aggregates usage across every provider retry", async () => {
    let attempt = 0;
    const fetchMock = vi.fn(async (_input, init) => {
      attempt += 1;
      const body = JSON.parse(String(init?.body || "{}"));
      return new Response(JSON.stringify({
        model: body.model,
        choices: [{ message: { content: attempt === 1 ? "not json" : '{"ok":true}' } }],
        usage: {
          prompt_tokens: attempt === 1 ? 30 : 31,
          completion_tokens: attempt === 1 ? 6 : 7,
          prompt_tokens_details: { cached_tokens: attempt === 1 ? 4 : 5 },
        },
      }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await runRoute(makeRequest({
      tier: "pro",
      body: {
        model: "gpt-5.6-terra",
        reasoningEffort: "low",
        auditEval: { runId: "eval-run-002", maxProviderAttempts: 3 },
      },
    }), makeEnv());

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(response.headers.get("X-Audit-Eval-Provider-Attempts")).toBe("2");
    expect(response.headers.get("X-Audit-Eval-Prompt-Tokens")).toBe("61");
    expect(response.headers.get("X-Audit-Eval-Completion-Tokens")).toBe("13");
    expect(response.headers.get("X-Audit-Eval-Cached-Prompt-Tokens")).toBe("9");
    expect(response.headers.get("X-Audit-Eval-Usage-Complete")).toBe("1");
  });

  it("stops retries at the per-request provider-attempt ceiling", async () => {
    const fetchMock = vi.fn(async (_input, init) => {
      const body = JSON.parse(String(init?.body || "{}"));
      return new Response(JSON.stringify({
        model: body.model,
        choices: [{ message: { content: "not json" } }],
        usage: { prompt_tokens: 30, completion_tokens: 6 },
      }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await runRoute(makeRequest({
      tier: "free",
      body: {
        model: "gpt-5.6-luna",
        reasoningEffort: "low",
        auditEval: { runId: "eval-run-003", maxProviderAttempts: 1 },
      },
    }), makeEnv());

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(response.headers.get("X-Catalyst-Degraded")).toBe("1");
    expect(response.headers.get("X-Audit-Eval-Provider-Attempts")).toBe("1");
    expect(response.headers.get("X-Audit-Eval-Max-Provider-Attempts")).toBe("1");
  });
});

describe("Sonnet A/B dark routing", () => {
  it("keeps the current Sonnet model unavailable while the gate is off", async () => {
    const { fetchMock } = installProviderMock();
    const response = await runRoute(makeRequest({
      body: {
        model: DEFAULT_SONNET_TREATMENT_MODEL_ID,
        provider: "anthropic",
      },
    }), makeEnv({ ANTHROPIC_API_KEY: "anthropic-test-key" }));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error: `Model ${DEFAULT_SONNET_TREATMENT_MODEL_ID} is not currently available.`,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails closed to OpenAI when the flag is on but the Anthropic key is missing", async () => {
    const { calls } = installProviderMock();
    const response = await runRoute(makeRequest(), makeEnv({
      SONNET_AB_ENABLED: "true",
      AI_ROUTING_JSON: enabledExperimentEnv.AI_ROUTING_JSON,
    }));

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: "https://api.openai.com/v1/chat/completions",
      body: { model: PRO_PRIMARY_MODEL_ID },
    });
  });

  it("fails closed to OpenAI when the key is present but the flag is off", async () => {
    const { calls } = installProviderMock();
    const response = await runRoute(makeRequest(), makeEnv({
      ANTHROPIC_API_KEY: "anthropic-test-key",
      AI_ROUTING_JSON: enabledExperimentEnv.AI_ROUTING_JSON,
    }));

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: "https://api.openai.com/v1/chat/completions",
      body: { model: PRO_PRIMARY_MODEL_ID },
    });
  });

  it("routes an assigned pro structured audit through the existing Anthropic handler", async () => {
    const { calls } = installProviderMock();
    const response = await runRoute(makeRequest(), makeEnv(enabledExperimentEnv));

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: "https://api.anthropic.com/v1/messages",
      body: { model: DEFAULT_SONNET_TREATMENT_MODEL_ID },
    });
  });

  it("keeps ratio-zero actors on the OpenAI control", async () => {
    const { calls } = installProviderMock();
    const response = await runRoute(makeRequest(), makeEnv({
      ...enabledExperimentEnv,
      AI_ROUTING_JSON: JSON.stringify({
        sonnetExperiment: {
          treatmentModel: DEFAULT_SONNET_TREATMENT_MODEL_ID,
          treatmentRatio: 0,
        },
      }),
    }));

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: "https://api.openai.com/v1/chat/completions",
      body: { model: PRO_PRIMARY_MODEL_ID },
    });
  });

  it("allows the treatment model explicitly only on the gated pro structured-audit path", async () => {
    const { calls } = installProviderMock();
    const response = await runRoute(makeRequest({
      body: {
        model: DEFAULT_SONNET_TREATMENT_MODEL_ID,
        provider: "anthropic",
      },
    }), makeEnv(enabledExperimentEnv));

    expect(response.status).toBe(200);
    expect(calls[0]).toMatchObject({
      url: "https://api.anthropic.com/v1/messages",
      body: { model: DEFAULT_SONNET_TREATMENT_MODEL_ID },
    });
  });

  it("leaves pro chat on OpenAI even when every audit actor is assigned to treatment", async () => {
    const { calls } = installProviderMock();
    const response = await runRoute(makeRequest({
      body: {
        type: "chat",
        responseFormat: "text",
        systemPrompt: "Answer briefly.",
      },
    }), makeEnv(enabledExperimentEnv));

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: "https://api.openai.com/v1/chat/completions",
      body: { model: PRO_PRIMARY_MODEL_ID },
    });
  });

  it("leaves free audits and utility categorization on the free OpenAI model", async () => {
    const freeMock = installProviderMock();
    const freeResponse = await runRoute(makeRequest({ tier: "free" }), makeEnv(enabledExperimentEnv));
    expect(freeResponse.status).toBe(200);
    expect(freeMock.calls[0]).toMatchObject({
      url: "https://api.openai.com/v1/chat/completions",
      body: { model: FREE_MODEL_ID },
    });

    const utilityResponse = await runRoute(makeRequest({
      body: {
        snapshot: "Skolnik's Route 22",
        systemPrompt: undefined,
        context: { variant: "location-categorization" },
        type: "chat",
        responseFormat: "json",
      },
    }), makeEnv(enabledExperimentEnv));
    expect(utilityResponse.status).toBe(200);
    expect(freeMock.calls.at(-1)).toMatchObject({
      url: "https://api.openai.com/v1/chat/completions",
      body: { model: FREE_MODEL_ID },
    });
  });
});
