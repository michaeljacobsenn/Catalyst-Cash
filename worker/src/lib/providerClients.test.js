import { afterEach, describe, expect, it, vi } from "vitest";

import { callClaude, callOpenAI } from "./providerClients.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("provider structured output contracts", () => {
  it("uses the merchant category schema for Best Card AI fallback requests", async () => {
    const fetchMock = vi.fn(async (_input, init) => {
      const body = JSON.parse(init.body);
      expect(body.max_completion_tokens).toBe(6500);
      expect(body.reasoning_effort).toBe("low");
      expect(body.prompt_cache_key).toBe("audit:actor_123");
      expect(body.response_format).toMatchObject({
        type: "json_schema",
        json_schema: {
          name: "catalyst_merchant_category",
          strict: true,
          schema: {
            required: ["category"],
            properties: {
              category: {
                enum: expect.arrayContaining(["dining", "catch-all"]),
              },
            },
          },
        },
      });

      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"category":"dining"}' } }],
          usage: {
            prompt_tokens: 20,
            completion_tokens: 5,
            prompt_tokens_details: { cached_tokens: 12 },
          },
        }),
        { status: 200 }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await callOpenAI("test-key", {
      snapshot: "Skolnik's Route 22",
      systemPrompt: "Classify the merchant.",
      history: [],
      model: "gpt-5.4-nano",
      stream: false,
      responseFormat: "json",
      structuredOutputVariant: "location-categorization",
      promptCacheKey: "audit:actor_123",
    });

    expect(result.text).toBe('{"category":"dining"}');
    expect(result.usage).toEqual({ promptTokens: 20, completionTokens: 5, cachedPromptTokens: 12 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("passes through and attests the exact GPT-5.6 eval reasoning effort", async () => {
    const fetchMock = vi.fn(async (_input, init) => {
      const body = JSON.parse(init.body);
      return new Response(JSON.stringify({
        model: `${body.model}-snapshot`,
        choices: [{ message: { content: "ok" } }],
        usage: {
          prompt_tokens: 40,
          completion_tokens: 8,
          prompt_tokens_details: { cached_tokens: 10 },
        },
      }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    for (const [model, reasoningEffort] of [
      ["gpt-5.6-luna", "none"],
      ["gpt-5.6-terra", "low"],
    ]) {
      const result = await callOpenAI("test-key", {
        snapshot: "fixed scenario",
        systemPrompt: "Return JSON.",
        history: [],
        model,
        reasoningEffort,
        stream: false,
        responseFormat: "json",
      });
      const requestBody = JSON.parse(fetchMock.mock.calls.at(-1)?.[1]?.body);
      expect(requestBody).toMatchObject({
        model,
        reasoning_effort: reasoningEffort,
      });
      expect(result.transport).toEqual({
        endpoint: "chat_completions",
        requestedModel: model,
        providerModel: `${model}-snapshot`,
        reasoningEffort,
      });
    }
  });

  it("rejects an unsupported reasoning effort before calling OpenAI", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(callOpenAI("test-key", {
      snapshot: "fixed scenario",
      systemPrompt: "Return JSON.",
      history: [],
      model: "gpt-5.6-luna",
      reasoningEffort: "turbo",
      stream: false,
      responseFormat: "json",
    })).rejects.toThrow("Unsupported OpenAI reasoning effort");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("passes the prompt cache key through the non-reasoning OpenAI branch", async () => {
    const fetchMock = vi.fn(async (_input, init) => {
      const body = JSON.parse(init.body);
      expect(body.max_tokens).toBe(1100);
      expect(body.prompt_cache_key).toBe("chat:actor_456");
      return new Response(JSON.stringify({
        choices: [{ message: { content: "ok" } }],
        usage: { prompt_tokens: 15, completion_tokens: 2 },
      }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await callOpenAI("test-key", {
      snapshot: "question",
      systemPrompt: "Answer briefly.",
      history: [],
      model: "gpt-4.1-mini",
      stream: false,
      responseFormat: "text",
      promptCacheKey: "chat:actor_456",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the financial audit schema as the default JSON contract", async () => {
    const fetchMock = vi.fn(async (_input, init) => {
      const body = JSON.parse(init.body);
      expect(body.max_completion_tokens).toBe(9000);
      expect(body.reasoning_effort).toBe("low");
      expect(body.response_format?.json_schema?.name).toBe("catalyst_audit");
      expect(body.response_format?.json_schema?.schema?.properties).toHaveProperty("headerCard");

      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "{}" } }],
          usage: { prompt_tokens: 20, completion_tokens: 1 },
        }),
        { status: 200 }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    await callOpenAI("test-key", {
      snapshot: "financial snapshot",
      systemPrompt: "Build an audit.",
      history: [],
      model: "gpt-5.4-mini",
      stream: false,
      responseFormat: "json",
    });
  });

  it("uses Sonnet 5 without unsupported custom sampling and joins text blocks", async () => {
    const fetchMock = vi.fn(async (input, init) => {
      expect(String(input)).toBe("https://api.anthropic.com/v1/messages");
      const body = JSON.parse(init.body);
      expect(body).toMatchObject({
        model: "claude-sonnet-5",
        max_tokens: 12000,
        stream: false,
      });
      expect(body).not.toHaveProperty("temperature");

      return new Response(JSON.stringify({
        content: [
          { type: "thinking", thinking: "private" },
          { type: "text", text: '{"headerCard":' },
          { type: "text", text: '{"status":"GREEN"}}' },
        ],
        usage: { input_tokens: 50, output_tokens: 12 },
      }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await callClaude("test-key", {
      snapshot: "financial snapshot",
      systemPrompt: "Build an audit.",
      history: [],
      model: "claude-sonnet-5",
      stream: false,
      responseFormat: "json",
    });

    expect(result).toEqual({
      text: '{"headerCard":{"status":"GREEN"}}',
      usage: { promptTokens: 50, completionTokens: 12 },
    });
  });
});
