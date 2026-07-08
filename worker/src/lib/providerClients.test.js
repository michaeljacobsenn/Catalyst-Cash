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
          usage: { prompt_tokens: 20, completion_tokens: 5 },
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
    });

    expect(result.text).toBe('{"category":"dining"}');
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
