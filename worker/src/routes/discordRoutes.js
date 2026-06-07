const DISCORD_INTERACTION_PING = 1;
const DISCORD_INTERACTION_APPLICATION_COMMAND = 2;
const DISCORD_RESPONSE_PONG = 1;
const DISCORD_RESPONSE_CHANNEL_MESSAGE = 4;
const DISCORD_EPHEMERAL_FLAG = 1 << 6;
const DEFAULT_SUGGESTION_COOLDOWN_SECONDS = 6 * 60 * 60;
const MAX_SUGGESTION_LENGTH = 900;
const MAX_AREA_LENGTH = 48;
const VOTE_REACTIONS = ["✅", "🛑"];

const encoder = new TextEncoder();

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function normalizeText(value, maxLength) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function hexToBytes(hex) {
  const normalized = String(hex || "").trim();
  if (!normalized || normalized.length % 2 !== 0 || /[^a-f0-9]/i.test(normalized)) {
    return null;
  }
  const bytes = new Uint8Array(normalized.length / 2);
  for (let index = 0; index < normalized.length; index += 2) {
    bytes[index / 2] = Number.parseInt(normalized.slice(index, index + 2), 16);
  }
  return bytes;
}

async function verifyDiscordRequest(request, rawBody, env) {
  if (env.DISCORD_SKIP_SIGNATURE_VERIFY === "true") return true;
  const publicKeyBytes = hexToBytes(env.DISCORD_PUBLIC_KEY);
  const signatureBytes = hexToBytes(request.headers.get("X-Signature-Ed25519"));
  const timestamp = request.headers.get("X-Signature-Timestamp") || "";
  if (!publicKeyBytes || !signatureBytes || !timestamp) return false;

  try {
    const publicKey = await crypto.subtle.importKey(
      "raw",
      publicKeyBytes,
      { name: "Ed25519" },
      false,
      ["verify"]
    );
    const signedPayload = encoder.encode(`${timestamp}${rawBody}`);
    return crypto.subtle.verify("Ed25519", publicKey, signatureBytes, signedPayload);
  } catch {
    return false;
  }
}

function getCommandOption(interaction, name) {
  const options = Array.isArray(interaction?.data?.options) ? interaction.data.options : [];
  return options.find((option) => option?.name === name)?.value;
}

function getSuggestionCooldownSeconds(env) {
  const configured = Number(env.DISCORD_SUGGESTION_COOLDOWN_SECONDS);
  if (Number.isFinite(configured) && configured >= 60) return Math.floor(configured);
  return DEFAULT_SUGGESTION_COOLDOWN_SECONDS;
}

async function loadRecentSuggestionCount(db, discordUserId, cooldownSeconds) {
  if (!db) return 0;
  const row = await db.prepare(
    "SELECT COUNT(*) AS count FROM discord_suggestions WHERE discord_user_id = ? AND created_at > datetime('now', ?)"
  ).bind(discordUserId, `-${cooldownSeconds} seconds`).first();
  return Number(row?.count || 0);
}

async function insertSuggestion(db, suggestion) {
  if (!db) return null;
  const result = await db.prepare(
    `INSERT INTO discord_suggestions (
      discord_user_id,
      discord_username,
      guild_id,
      channel_id,
      area,
      suggestion
    ) VALUES (?, ?, ?, ?, ?, ?)`
  ).bind(
    suggestion.discordUserId,
    suggestion.discordUsername,
    suggestion.guildId,
    suggestion.channelId,
    suggestion.area,
    suggestion.text
  ).run();
  return result?.meta?.last_row_id || null;
}

function formatDiscordUsername(member, user) {
  return normalizeText(
    member?.nick ||
      user?.global_name ||
      user?.username ||
      user?.id ||
      "Discord user",
    80
  );
}

function buildStaffSuggestionPayload(suggestion) {
  return {
    username: "Catalyst Cash",
    embeds: [
      {
        title: "New product suggestion",
        description: suggestion.text,
        color: 7175897,
        fields: [
          { name: "Area", value: suggestion.area, inline: true },
          { name: "From", value: `${suggestion.discordUsername} (${suggestion.discordUserId})`, inline: true },
          { name: "Source", value: `<#${suggestion.channelId}>`, inline: true },
        ],
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

function buildPublicSuggestionPayload(suggestion) {
  const suggestionLabel = suggestion.id ? `Suggestion #${suggestion.id}` : "New suggestion";
  return {
    username: "Catalyst Cash",
    embeds: [
      {
        title: suggestionLabel,
        description: suggestion.text,
        color: 7175897,
        fields: [
          { name: "Area", value: suggestion.area, inline: true },
          { name: "Submitted by", value: suggestion.discordUsername, inline: true },
          { name: "Vote", value: "React with ✅ if you want this, or 🛑 if it should wait.", inline: false },
        ],
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

async function postSuggestionWebhook(env, suggestion) {
  const webhook = String(env.DISCORD_SUGGESTIONS_WEBHOOK || "").trim();
  if (!webhook) return;
  await fetch(webhook, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildStaffSuggestionPayload(suggestion)),
  });
}

function interactionMessage(content, options = {}) {
  return jsonResponse({
    type: DISCORD_RESPONSE_CHANNEL_MESSAGE,
    data: {
      content,
      ...(options.ephemeral === false ? {} : { flags: DISCORD_EPHEMERAL_FLAG }),
    },
  });
}

function interactionEmbed(payload, options = {}) {
  return jsonResponse({
    type: DISCORD_RESPONSE_CHANNEL_MESSAGE,
    data: {
      ...payload,
      ...(options.ephemeral ? { flags: DISCORD_EPHEMERAL_FLAG } : {}),
    },
  });
}

async function getOriginalInteractionMessage(interaction) {
  const applicationId = String(interaction?.application_id || "").trim();
  const token = String(interaction?.token || "").trim();
  if (!applicationId || !token) return null;
  const response = await fetch(
    `https://discord.com/api/v10/webhooks/${applicationId}/${token}/messages/@original`,
    {
      method: "GET",
    }
  );
  if (!response.ok) {
    throw new Error(`Discord original message lookup failed (${response.status}): ${await response.text().catch(() => "")}`);
  }
  return response.json();
}

async function addVoteReactions(env, channelId, messageId) {
  const token = String(env.DISCORD_BOT_TOKEN || "").trim();
  if (!token || !channelId || !messageId) return;
  for (const reaction of VOTE_REACTIONS) {
    const response = await fetch(
      `https://discord.com/api/v10/channels/${channelId}/messages/${messageId}/reactions/${encodeURIComponent(reaction)}/@me`,
      {
        method: "PUT",
        headers: { Authorization: `Bot ${token}` },
      }
    );
    if (!response.ok) {
      throw new Error(`Discord reaction ${reaction} failed (${response.status}): ${await response.text().catch(() => "")}`);
    }
  }
}

async function finalizeSuggestionMessage(interaction, env, suggestion, workerLog) {
  const posted = await getOriginalInteractionMessage(interaction);
  const channelId = posted?.channel_id || suggestion.channelId;
  const messageId = posted?.id || "";
  try {
    await addVoteReactions(env, channelId, messageId);
  } catch (error) {
    workerLog?.(env, "warn", "discord-suggestions", "Suggestion vote reactions failed.", { error });
  }
  await postSuggestionWebhook(env, suggestion);
}

export async function handleDiscordRoute({ request, url, env, ctx, workerLog }) {
  if (url.pathname !== "/discord/interactions") return null;
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const rawBody = await request.text();
  const verified = await verifyDiscordRequest(request, rawBody, env);
  if (!verified) {
    return jsonResponse({ error: "Invalid Discord signature" }, 401);
  }

  let interaction;
  try {
    interaction = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ error: "Invalid JSON" }, 400);
  }

  if (interaction?.type === DISCORD_INTERACTION_PING) {
    return jsonResponse({ type: DISCORD_RESPONSE_PONG });
  }

  if (interaction?.type !== DISCORD_INTERACTION_APPLICATION_COMMAND) {
    return interactionMessage("This Discord action is not supported yet.");
  }

  const commandName = String(interaction?.data?.name || "").toLowerCase();
  if (commandName !== "suggest") {
    return interactionMessage("Unknown Catalyst Cash command.");
  }

  const user = interaction.member?.user || interaction.user || {};
  const discordUserId = normalizeText(user.id, 80);
  const suggestionText = normalizeText(getCommandOption(interaction, "idea"), MAX_SUGGESTION_LENGTH);
  const area = normalizeText(getCommandOption(interaction, "area") || "general", MAX_AREA_LENGTH).toLowerCase();
  if (!discordUserId) {
    return interactionMessage("I could not read your Discord user ID. Please try again in a moment.");
  }
  if (suggestionText.length < 12) {
    return interactionMessage("Please add a little more detail so the team can understand the suggestion.");
  }

  const cooldownSeconds = getSuggestionCooldownSeconds(env);
  const recentCount = await loadRecentSuggestionCount(env.DB, discordUserId, cooldownSeconds);
  if (recentCount > 0) {
    const hours = Math.max(1, Math.ceil(cooldownSeconds / 3600));
    return interactionMessage(`Thanks for helping shape Catalyst Cash. Suggestions are limited to one every ${hours} hours so the list stays useful.`);
  }

  const suggestion = {
    discordUserId,
    discordUsername: formatDiscordUsername(interaction.member, user),
    guildId: normalizeText(interaction.guild_id, 80),
    channelId: normalizeText(interaction.channel_id, 80),
    area,
    text: suggestionText,
  };

  try {
    const suggestionId = await insertSuggestion(env.DB, suggestion);
    suggestion.id = suggestionId;
    if (ctx?.waitUntil) {
      ctx.waitUntil(finalizeSuggestionMessage(interaction, env, suggestion, workerLog).catch((error) => {
        workerLog?.(env, "warn", "discord-suggestions", "Suggestion finalization failed.", { error });
      }));
    } else {
      await postSuggestionWebhook(env, suggestion);
    }
    return interactionEmbed(buildPublicSuggestionPayload(suggestion), { ephemeral: false });
  } catch (error) {
    workerLog?.(env, "error", "discord-suggestions", "Suggestion submission failed.", { error });
    return interactionMessage("I could not save that suggestion right now. Please try again later.");
  }
}

export const discordRouteTestInternals = {
  buildPublicSuggestionPayload,
  buildStaffSuggestionPayload,
  getSuggestionCooldownSeconds,
  normalizeText,
};
