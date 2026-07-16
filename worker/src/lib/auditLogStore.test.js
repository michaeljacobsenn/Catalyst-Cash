import { describe, expect, it } from "vitest";

import {
  buildUsage,
  captureStreamAuditLog,
  insertAuditLogRow,
  mergeUsage,
  updateAuditLogRow,
} from "./auditLogStore.js";

function createAuditLogDb() {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async run() {
              if (/INSERT INTO audit_log/i.test(sql)) {
                rows.set(args[0], {
                  id: args[0],
                  provider: args[1],
                  model: args[2],
                  user_id: args[3],
                  prompt_tokens: args[4],
                  completion_tokens: args[5],
                  parse_succeeded: args[6],
                  hit_degraded_fallback: args[7],
                  response_preview: args[8],
                  confidence: args[9],
                  drift_warning: args[10],
                  drift_details: args[11],
                });
              } else if (/UPDATE audit_log/i.test(sql)) {
                const id = args[8];
                rows.set(id, {
                  ...rows.get(id),
                  prompt_tokens: args[0],
                  completion_tokens: args[1],
                  parse_succeeded: args[2],
                  hit_degraded_fallback: args[3],
                  response_preview: args[4],
                  confidence: args[5],
                  drift_warning: args[6],
                  drift_details: args[7],
                });
              }
            },
            async all() {
              if (/SELECT \* FROM audit_log/i.test(sql)) return { results: rows.get(args[0]) ? [rows.get(args[0])] : [] };
              return { results: [] };
            },
            async first() {
              if (/SELECT \* FROM audit_log/i.test(sql)) return rows.get(args[0]) || null;
              return null;
            },
          };
        },
      };
    },
  };
}

describe("audit log store", () => {
  it("round-trips audit metadata while redacting previews and preserving unchanged fields", async () => {
    const db = createAuditLogDb();

    await insertAuditLogRow(db, {
      id: "log-1",
      provider: "openai",
      model: "gpt-test",
      userId: "user-1",
      promptTokens: 4,
      completionTokens: 2,
      parseSucceeded: false,
      hitDegradedFallback: false,
      responsePreview: "Balance $3,200.00 on account 123456789012",
      confidence: "medium",
      driftWarning: false,
      driftDetails: [],
    });

    expect(db.rows.get("log-1")).toMatchObject({
      prompt_tokens: 4,
      completion_tokens: 2,
      response_preview: "Balance $[amount] on account [redacted]",
    });

    await updateAuditLogRow(db, "log-1", {
      completionTokens: 9,
      parseSucceeded: true,
      responsePreview: "<thought_process>private</thought_process>Done with $150.00",
    });

    expect(db.rows.get("log-1")).toMatchObject({
      prompt_tokens: 4,
      completion_tokens: 9,
      parse_succeeded: 1,
      response_preview: "Done with $[amount]",
    });
  });

  it("merges cached prompt tokens from the final OpenAI usage chunk", () => {
    const usage = mergeUsage("openai", {
      usage: {
        prompt_tokens: 1200,
        completion_tokens: 80,
        prompt_tokens_details: { cached_tokens: 1024 },
      },
    }, buildUsage());

    expect(usage).toEqual({
      promptTokens: 1200,
      completionTokens: 80,
      cachedPromptTokens: 1024,
    });
  });

  it("returns cached prompt tokens after consuming a streamed OpenAI response", async () => {
    const db = createAuditLogDb();
    await insertAuditLogRow(db, {
      id: "log-stream",
      provider: "openai",
      model: "gpt-test",
      userId: "actor_123",
    });
    const response = new Response([
      'data: {"choices":[{"delta":{"content":"Hello"}}]}',
      'data: {"choices":[],"usage":{"prompt_tokens":1400,"completion_tokens":20,"prompt_tokens_details":{"cached_tokens":1152}}}',
      "data: [DONE]",
      "",
    ].join("\n"));

    const usage = await captureStreamAuditLog(db, "log-stream", "openai", response);

    expect(usage).toEqual({
      promptTokens: 1400,
      completionTokens: 20,
      cachedPromptTokens: 1152,
    });
    expect(db.rows.get("log-stream")).toMatchObject({
      prompt_tokens: 1400,
      completion_tokens: 20,
      response_preview: "Hello",
    });
  });
});
