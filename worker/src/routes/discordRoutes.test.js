import { describe, expect, it, vi } from "vitest";
import { handleDiscordRoute } from "./discordRoutes.js";

class FakeSuggestionDb {
  constructor(existing = []) {
    this.rows = [...existing];
  }

  prepare(sql) {
    const db = this;
    return {
      bind(...params) {
        return {
          async first() {
            if (!sql.includes("COUNT(*) AS count")) return null;
            const [discordUserId] = params;
            return {
              count: db.rows.filter((row) => row.discord_user_id === discordUserId).length,
            };
          },
          async run() {
            if (!sql.includes("INSERT INTO discord_suggestions")) return { success: true };
            const [
              discord_user_id,
              discord_username,
              guild_id,
              channel_id,
              area,
              suggestion,
            ] = params;
            db.rows.push({
              id: db.rows.length + 1,
              discord_user_id,
              discord_username,
              guild_id,
              channel_id,
              area,
              suggestion,
            });
            return { success: true, meta: { last_row_id: db.rows.length } };
          },
        };
      },
    };
  }
}

function interactionRequest(body) {
  return new Request("https://api.catalystcash.app/discord/interactions", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

function bytesToHex(bytes) {
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function signedInteractionRequest(body, privateKey) {
  const rawBody = JSON.stringify(body);
  const timestamp = "1780000000";
  const signature = await crypto.subtle.sign("Ed25519", privateKey, new TextEncoder().encode(`${timestamp}${rawBody}`));
  return new Request("https://api.catalystcash.app/discord/interactions", {
    method: "POST",
    headers: {
      "X-Signature-Ed25519": bytesToHex(signature),
      "X-Signature-Timestamp": timestamp,
    },
    body: rawBody,
  });
}

describe("discord suggestion interactions", () => {
  it("responds to Discord pings", async () => {
    const response = await handleDiscordRoute({
      request: interactionRequest({ type: 1 }),
      url: new URL("https://api.catalystcash.app/discord/interactions"),
      env: { DISCORD_SKIP_SIGNATURE_VERIFY: "true" },
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ type: 1 });
  });

  it("accepts real Discord-style Ed25519 signatures", async () => {
    const keyPair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const publicKeyBytes = await crypto.subtle.exportKey("raw", keyPair.publicKey);
    const response = await handleDiscordRoute({
      request: await signedInteractionRequest({ type: 1 }, keyPair.privateKey),
      url: new URL("https://api.catalystcash.app/discord/interactions"),
      env: { DISCORD_PUBLIC_KEY: bytesToHex(publicKeyBytes) },
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ type: 1 });
  });

  it("rejects unsigned Discord interactions when verification is enabled", async () => {
    const response = await handleDiscordRoute({
      request: interactionRequest({ type: 1 }),
      url: new URL("https://api.catalystcash.app/discord/interactions"),
      env: { DISCORD_PUBLIC_KEY: "00".repeat(32) },
    });

    expect(response.status).toBe(401);
  });

  it("stores a slash-command suggestion and publishes it publicly", async () => {
    const db = new FakeSuggestionDb();
    const waitUntil = vi.fn();
    const response = await handleDiscordRoute({
      request: interactionRequest({
        type: 2,
        application_id: "app-1",
        token: "interaction-token",
        guild_id: "guild-1",
        channel_id: "channel-1",
        data: {
          name: "suggest",
          options: [
            { name: "idea", value: "Add a family-safe roadmap vote board for future releases." },
            { name: "area", value: "community" },
          ],
        },
        member: {
          nick: "Michael",
          user: { id: "user-1", username: "jacobsen" },
        },
      }),
      url: new URL("https://api.catalystcash.app/discord/interactions"),
      env: { DB: db, DISCORD_SKIP_SIGNATURE_VERIFY: "true" },
      ctx: { waitUntil },
    });

    const json = await response.json();
    expect(response.status).toBe(200);
    expect(json.type).toBe(4);
    expect(json.data.embeds[0].title).toBe("Suggestion #1");
    expect(json.data.embeds[0].description).toBe("Add a family-safe roadmap vote board for future releases.");
    expect(json.data.flags).toBeUndefined();
    expect(waitUntil).toHaveBeenCalledTimes(1);
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0]).toMatchObject({
      discord_user_id: "user-1",
      discord_username: "Michael",
      area: "community",
    });
  });

  it("enforces a per-user cooldown", async () => {
    const db = new FakeSuggestionDb([{ discord_user_id: "user-1" }]);
    const response = await handleDiscordRoute({
      request: interactionRequest({
        type: 2,
        data: {
          name: "suggest",
          options: [{ name: "idea", value: "Add a cleaner public roadmap for customers." }],
        },
        user: { id: "user-1", username: "jacobsen" },
      }),
      url: new URL("https://api.catalystcash.app/discord/interactions"),
      env: { DB: db, DISCORD_SKIP_SIGNATURE_VERIFY: "true" },
    });

    const json = await response.json();
    expect(json.data.content).toContain("limited to one every 6 hours");
    expect(db.rows).toHaveLength(1);
  });
});
